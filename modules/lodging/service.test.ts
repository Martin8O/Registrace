import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHash } from "node:crypto";
import type { LodgingSubmitInput } from "@/lib/validation/lodging";
import type { AdminContext } from "@/modules/auth";

// Services against a mocked Prisma (there is no test database). The engine runs
// for real. What these tests CAN prove: control flow, which status a write
// expects, and that every capacity decision is read AFTER the centre lock is
// issued. What they cannot: that Postgres serialises two lock holders — that is
// proven by a scripted parallel run against a real database.

const h = vi.hoisted(() => {
  const prisma = {
    centerLodging: { findUnique: vi.fn() },
    lodgingUnitType: { findMany: vi.fn() },
    lodgingClosure: { findMany: vi.fn() },
    lodgingBooking: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    lodgingCounter: { upsert: vi.fn() },
    lodgingNotifyOptOut: { findMany: vi.fn() },
    userCenter: { findMany: vi.fn() },
    user: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  const sendLodgingMail = vi.fn();
  const logAuditEvent = vi.fn();
  return { prisma, sendLodgingMail, logAuditEvent };
});

// When a mock was FIRST called, in the global order of all mock calls.
const firstCall = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0] ?? -1;
const lockCall = () => firstCall(h.prisma.$queryRaw);

vi.mock("@/lib/db", () => ({ prisma: h.prisma }));
vi.mock("@/lib/audit", () => ({ logAuditEvent: h.logAuditEvent }));
vi.mock("@/lib/email/lodging", async (orig) => ({
  ...(await orig<typeof import("@/lib/email/lodging")>()),
  sendLodgingMail: h.sendLodgingMail,
}));

import {
  decideLodgingBooking,
  LodgingConflictError,
  LodgingForbiddenError,
  LodgingInvalidError,
  LodgingNoCapacityError,
  LodgingUnavailableError,
  resolveLodgingRecipients,
  runLodgingDailyJob,
  submitLodgingBooking,
  verifyLodgingBooking,
} from "./index";

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const NOW = new Date("2027-03-01T10:00:00Z"); // Prague 1 Mar → window to 31 Dec 2027
const D = (s: string) => new Date(`${s}T00:00:00Z`);

const dormRow = {
  id: "dorm",
  name_cs: "Dormitory",
  name_en: "Dormitory",
  sellMode: "PER_BED",
  quantity: 2,
  maxPersons: null,
  priceAdult: 300,
  priceChild: 150,
  isActive: true,
  occupancyPrices: [],
};

const lodgingRow = { enabled: true, maxNights: 14, center: { isActive: true } };

const input = (over: Partial<LodgingSubmitInput> = {}): LodgingSubmitInput => ({
  centerId: "c1",
  checkIn: "2027-04-01",
  checkOut: "2027-04-03",
  items: [{ unitTypeId: "dorm", adults: 1, children: 1 }],
  guests: [
    { fullName: "Jana Nováková", ageCategory: "AGE_15_PLUS" },
    { fullName: "Petr Novák", ageCategory: "AGE_8_14" },
  ],
  email: "jana@example.com",
  gdprConsent: true,
  idempotencyKey: "0b7f6c1e-5d0a-4b8e-9a63-2a1f1f8f2c11",
  ...over,
});

const pendingRow = (over: Record<string, unknown> = {}) => ({
  id: "b1",
  centerId: "c1",
  bookingNumber: "927000001",
  status: "PENDING",
  email: "jana@example.com",
  locale: "cs",
  checkIn: D("2027-04-01"),
  checkOut: D("2027-04-03"),
  holdExpiresAt: new Date(NOW.getTime() + 3_600_000),
  verifyExpiresAt: new Date(NOW.getTime() + 3_600_000),
  verifiedAt: new Date(NOW.getTime() - 3_600_000),
  updatedAt: new Date("2027-03-01T09:00:00.123Z"),
  deletedAt: null,
  rejectReason: null,
  items: [{ unitTypeId: "dorm", adults: 1, children: 1 }],
  guests: [{ ageCategory: "AGE_15_PLUS" }, { ageCategory: "AGE_8_14" }],
  ...over,
});

const admin = (over: Partial<AdminContext> = {}): AdminContext => ({
  userId: "00000000-0000-0000-0000-000000000001",
  email: "a@example.com",
  role: "ADMIN",
  isOwner: false,
  centerIds: ["c1"],
  ip: null,
  ...over,
});

// The centre's state as loadCentreState reads it.
function givenCentre(holds: unknown[] = [], lodging: unknown = lodgingRow) {
  h.prisma.centerLodging.findUnique.mockResolvedValue(lodging);
  h.prisma.lodgingUnitType.findMany.mockResolvedValue([dormRow]);
  h.prisma.lodgingClosure.findMany.mockResolvedValue([]);
  // loadCentreState's booking read; other findMany calls are set per test.
  h.prisma.lodgingBooking.findMany.mockResolvedValue(holds);
}

beforeEach(() => {
  vi.clearAllMocks();
  h.prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(h.prisma));
  h.prisma.$queryRaw.mockResolvedValue([{ centerId: "c1" }]);
  h.sendLodgingMail.mockResolvedValue({ sent: true });
  h.prisma.userCenter.findMany.mockResolvedValue([{ user: { id: "u1", email: "admin1@example.com" } }]);
  h.prisma.lodgingNotifyOptOut.findMany.mockResolvedValue([]);
  h.prisma.user.findMany.mockResolvedValue([]);
});

// ─── Submit ───────────────────────────────────────────────────────────────────

describe("submitLodgingBooking", () => {
  beforeEach(() => {
    givenCentre();
    h.prisma.lodgingBooking.findUnique.mockImplementation((args: { where: { idempotencyKey?: string }; select?: unknown }) =>
      args.where.idempotencyKey
        ? Promise.resolve(null)
        : Promise.resolve({
            bookingNumber: "927000001",
            checkIn: D("2027-04-01"),
            checkOut: D("2027-04-03"),
            totalPrice: 900,
            center: { name_cs: "Těnovice", name_en: "Těnovice", lodging: null },
            items: [{ adults: 1, children: 1, totalPrice: 900, unitType: { name_cs: "Dormitory", name_en: "Dormitory" } }],
            guests: [{ fullName: "Jana Nováková" }, { fullName: "Petr Novák" }],
          }),
    );
    h.prisma.lodgingBooking.count.mockResolvedValue(0);
    h.prisma.lodgingCounter.upsert.mockResolvedValue({ seq: 1 });
    h.prisma.lodgingBooking.create.mockResolvedValue({ id: "b1", bookingNumber: "927000001" });
  });

  it("stores an UNVERIFIED request at the server's price, holding nothing, and mails the link", async () => {
    const r = await submitLodgingBooking(input(), { ipAddress: "1.2.3.4", lang: "cs", now: NOW });
    expect(r).toEqual({ bookingId: "b1", bookingNumber: "927000001", verificationSent: true });

    const data = h.prisma.lodgingBooking.create.mock.calls[0]![0].data;
    expect(data.status).toBe("UNVERIFIED");
    expect(data.holdExpiresAt).toBeUndefined(); // nothing held before the click
    expect(data.totalPrice).toBe(2 * (300 + 150)); // adult + child bed, 2 nights
    expect(data.bookingNumber).toBe("927000001");
    expect(data.checkIn.toISOString()).toBe("2027-04-01T00:00:00.000Z");

    // The mail carries the raw token; the row stores only its hash.
    const html: string = h.sendLodgingMail.mock.calls[0]![1].html;
    const token = /token=([A-Za-z0-9_-]{43})/.exec(html)![1]!;
    expect(data.verifyTokenHash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(data.verifyTokenHash).not.toContain(token);
    expect(h.sendLodgingMail.mock.calls[0]![0]).toBe("jana@example.com");
    expect(h.prisma.$queryRaw).not.toHaveBeenCalled(); // a submit takes no capacity → no centre lock
  });

  it("is idempotent: the same key returns the stored request without a second write", async () => {
    h.prisma.lodgingBooking.findUnique.mockResolvedValueOnce({ id: "b0", bookingNumber: "927000009" });
    const r = await submitLodgingBooking(input(), { ipAddress: null, lang: "cs", now: NOW });
    expect(r.bookingId).toBe("b0");
    expect(h.prisma.lodgingBooking.create).not.toHaveBeenCalled();
  });

  it("returns the winner when a twin request loses the unique race", async () => {
    h.prisma.$transaction.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "P2002" }));
    h.prisma.lodgingBooking.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "bw", bookingNumber: "927000002" });
    const r = await submitLodgingBooking(input(), { ipAddress: null, lang: "cs", now: NOW });
    expect(r.bookingId).toBe("bw");
  });

  it("swallows a honeypot hit without writing", async () => {
    const r = await submitLodgingBooking(input({ honeypot: "x" }), { ipAddress: null, lang: "cs", now: NOW });
    expect(r.bookingNumber).toBeNull();
    expect(h.prisma.lodgingBooking.create).not.toHaveBeenCalled();
  });

  it("refuses a centre with lodging switched off, or an inactive centre", async () => {
    givenCentre([], { ...lodgingRow, enabled: false });
    await expect(submitLodgingBooking(input(), { ipAddress: null, lang: "cs", now: NOW })).rejects.toBeInstanceOf(LodgingUnavailableError);
    givenCentre([], { ...lodgingRow, center: { isActive: false } });
    await expect(submitLodgingBooking(input(), { ipAddress: null, lang: "cs", now: NOW })).rejects.toBeInstanceOf(LodgingUnavailableError);
  });

  it("refuses a stay outside the rules and counts that do not match the guests", async () => {
    await expect(
      submitLodgingBooking(input({ checkIn: "2027-03-01", checkOut: "2027-03-02" }), { ipAddress: null, lang: "cs", now: NOW }),
    ).rejects.toMatchObject({ problem: "too_early" });
    await expect(
      submitLodgingBooking(input({ items: [{ unitTypeId: "dorm", adults: 2, children: 0 }] }), { ipAddress: null, lang: "cs", now: NOW }),
    ).rejects.toBeInstanceOf(LodgingInvalidError);
  });

  it("tells the guest at once when it is already full", async () => {
    givenCentre([
      { status: "CONFIRMED", holdExpiresAt: null, deletedAt: null, checkIn: D("2027-04-01"), checkOut: D("2027-04-02"), items: [{ unitTypeId: "dorm", adults: 2, children: 0 }] },
    ]);
    await expect(submitLodgingBooking(input(), { ipAddress: null, lang: "cs", now: NOW })).rejects.toBeInstanceOf(LodgingNoCapacityError);
  });

  it("a failed e-mail never fails a stored request", async () => {
    h.sendLodgingMail.mockResolvedValue({ sent: false, error: "down" });
    const r = await submitLodgingBooking(input(), { ipAddress: null, lang: "en", now: NOW });
    expect(r).toMatchObject({ bookingId: "b1", verificationSent: false });
  });

  it("stores the e-mail lower-cased, so later comparisons are plain equality", async () => {
    await submitLodgingBooking(input({ email: "Jana.Nova_K@Example.com" }), { ipAddress: null, lang: "cs", now: NOW });
    expect(h.prisma.lodgingBooking.create.mock.calls[0]![0].data.email).toBe("jana.nova_k@example.com");
  });
});

// ─── The click ────────────────────────────────────────────────────────────────

describe("verifyLodgingBooking", () => {
  const TOKEN = "a".repeat(43);

  function givenBooking(row: Record<string, unknown>) {
    h.prisma.lodgingBooking.findUnique.mockImplementation((args: { where: { verifyTokenHash?: string; id?: string }; select?: unknown }) => {
      if (args.where.verifyTokenHash) return Promise.resolve({ id: "b1", centerId: "c1", deletedAt: null });
      // notifyHeld / loadSummary reads — not under test here.
      if (args.select) return Promise.resolve(null);
      return Promise.resolve(row);
    });
  }

  it("holds for 24 h — and reads every input of the decision only after the lock", async () => {
    givenCentre();
    givenBooking(pendingRow({ status: "UNVERIFIED", holdExpiresAt: null }));
    h.prisma.lodgingBooking.updateMany.mockResolvedValue({ count: 1 });

    const r = await verifyLodgingBooking(TOKEN, () => NOW);
    expect(r.outcome).toBe("held");
    expect(h.prisma.lodgingBooking.updateMany).toHaveBeenCalledWith({
      where: { id: "b1", status: "UNVERIFIED" },
      data: { status: "PENDING", verifiedAt: NOW, holdExpiresAt: new Date(NOW.getTime() + 24 * 3_600_000) },
    });

    const lock = lockCall();
    expect(lock).toBeGreaterThan(0);
    for (const read of [
      h.prisma.centerLodging.findUnique,
      h.prisma.lodgingUnitType.findMany,
      h.prisma.lodgingClosure.findMany,
      h.prisma.lodgingBooking.findMany,
    ]) {
      expect(firstCall(read)).toBeGreaterThan(lock);
    }
  });

  it("the last bed: a request that no longer fits is closed, not held", async () => {
    const otherGuestsHold = {
      status: "PENDING",
      holdExpiresAt: new Date(NOW.getTime() + 1),
      deletedAt: null,
      checkIn: D("2027-04-01"),
      checkOut: D("2027-04-03"),
      items: [{ unitTypeId: "dorm", adults: 1, children: 0 }],
    };
    givenCentre();
    h.prisma.lodgingBooking.findMany
      .mockResolvedValueOnce([otherGuestsHold]) // the holds under the lock: 1 of 2 beds taken
      .mockResolvedValueOnce([]); // no waiting request of the same e-mail
    givenBooking(pendingRow({ status: "UNVERIFIED", holdExpiresAt: null })); // wants 2 beds
    h.prisma.lodgingBooking.updateMany.mockResolvedValue({ count: 1 });

    const r = await verifyLodgingBooking(TOKEN, () => NOW);
    expect(r.outcome).toBe("no_capacity");
    expect(h.prisma.lodgingBooking.updateMany).toHaveBeenCalledWith({
      where: { id: "b1", status: "UNVERIFIED" },
      data: { status: "EXPIRED" },
    });
    expect(h.sendLodgingMail).not.toHaveBeenCalled(); // nobody told about a hold that never was
  });

  it("a lapsed hold of someone else no longer counts", async () => {
    givenCentre([
      { status: "PENDING", holdExpiresAt: NOW, deletedAt: null, checkIn: D("2027-04-01"), checkOut: D("2027-04-03"), items: [{ unitTypeId: "dorm", adults: 2, children: 0 }] },
    ]);
    givenBooking(pendingRow({ status: "UNVERIFIED", holdExpiresAt: null }));
    h.prisma.lodgingBooking.updateMany.mockResolvedValue({ count: 1 });
    expect((await verifyLodgingBooking(TOKEN, () => NOW)).outcome).toBe("held");
  });

  it("a stay that has already begun is not held, however the link survived", async () => {
    givenCentre();
    givenBooking(pendingRow({ status: "UNVERIFIED", holdExpiresAt: null, checkIn: D("2027-02-28"), checkOut: D("2027-03-03") }));
    h.prisma.lodgingBooking.updateMany.mockResolvedValue({ count: 1 });
    expect((await verifyLodgingBooking(TOKEN, () => NOW)).outcome).toBe("link_expired");
  });

  it("an expired link closes the request", async () => {
    givenCentre();
    givenBooking(pendingRow({ status: "UNVERIFIED", verifyExpiresAt: NOW }));
    h.prisma.lodgingBooking.updateMany.mockResolvedValue({ count: 1 });
    expect((await verifyLodgingBooking(TOKEN, () => NOW)).outcome).toBe("link_expired");
  });

  it("a second click reports the state instead of holding twice", async () => {
    givenCentre();
    givenBooking(pendingRow({ status: "PENDING" }));
    const r = await verifyLodgingBooking(TOKEN, () => NOW);
    expect(r).toMatchObject({ outcome: "already", status: "PENDING" });
    expect(h.prisma.lodgingBooking.updateMany).not.toHaveBeenCalled();
  });

  it("one live waiting request per e-mail and centre", async () => {
    givenCentre();
    givenBooking(pendingRow({ status: "UNVERIFIED", holdExpiresAt: null }));
    h.prisma.lodgingBooking.findMany
      .mockResolvedValueOnce([]) // loadCentreState's holds
      .mockResolvedValueOnce([{ status: "PENDING", holdExpiresAt: new Date(NOW.getTime() + 1), deletedAt: null }]);
    expect((await verifyLodgingBooking(TOKEN, () => NOW)).outcome).toBe("duplicate_pending");
  });

  it("reads the clock after the lock and audits the start of the hold", async () => {
    givenCentre();
    givenBooking(pendingRow({ status: "UNVERIFIED", holdExpiresAt: null, verifiedAt: null }));
    h.prisma.lodgingBooking.updateMany.mockResolvedValue({ count: 1 });
    const clock = vi.fn(() => NOW);
    await verifyLodgingBooking(TOKEN, clock);
    expect(firstCall(clock)).toBeGreaterThan(lockCall());
    expect(h.logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "lodging.verify", userId: null }));
  });

  it("the lock must find the centre's row: zero rows locks nothing and is refused", async () => {
    givenCentre();
    givenBooking(pendingRow({ status: "UNVERIFIED", holdExpiresAt: null }));
    h.prisma.$queryRaw.mockResolvedValue([]);
    await expect(verifyLodgingBooking(TOKEN, () => NOW)).rejects.toBeInstanceOf(LodgingUnavailableError);
    expect(h.prisma.lodgingBooking.updateMany).not.toHaveBeenCalled();
  });

  it("losing the write to the stale-link sweep reports the row's real status", async () => {
    givenCentre();
    let reads = 0;
    h.prisma.lodgingBooking.findUnique.mockImplementation((args: { where: { verifyTokenHash?: string }; select?: { status?: boolean } }) => {
      if (args.where.verifyTokenHash) return Promise.resolve({ id: "b1", centerId: "c1", deletedAt: null });
      if (args.select?.status) return Promise.resolve({ status: "EXPIRED" });
      reads++;
      return Promise.resolve(pendingRow({ status: "UNVERIFIED", holdExpiresAt: null }));
    });
    h.prisma.lodgingBooking.updateMany.mockResolvedValue({ count: 0 });
    expect(await verifyLodgingBooking(TOKEN, () => NOW)).toMatchObject({ outcome: "already", status: "EXPIRED" });
    expect(reads).toBe(1);
  });

  it("an unknown token is not found", async () => {
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(null);
    expect(await verifyLodgingBooking(TOKEN, () => NOW)).toEqual({ outcome: "not_found" });
  });
});

// ─── Admin decisions ──────────────────────────────────────────────────────────

describe("decideLodgingBooking", () => {
  const seen = "2027-03-01T09:00:00.123Z";

  beforeEach(() => {
    h.prisma.lodgingBooking.findFirst.mockResolvedValue({ centerId: "c1" });
    h.prisma.lodgingBooking.findUniqueOrThrow.mockResolvedValue({ status: "CONFIRMED", updatedAt: NOW, rejectReason: null });
    h.prisma.lodgingBooking.updateMany.mockResolvedValue({ count: 1 });
  });

  it("an admin of another centre is refused", async () => {
    await expect(
      decideLodgingBooking("b1", { action: "CONFIRM", updatedAt: seen }, admin({ centerIds: ["c2"] }), () => NOW),
    ).rejects.toBeInstanceOf(LodgingForbiddenError);
  });

  it("confirms a live hold under the version the admin saw, then audits and mails", async () => {
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(pendingRow());
    const r = await decideLodgingBooking("b1", { action: "CONFIRM", updatedAt: seen }, admin(), () => NOW);
    expect(r.status).toBe("CONFIRMED");
    expect(h.prisma.lodgingBooking.updateMany.mock.calls[0]![0].where).toEqual({
      id: "b1",
      status: { in: ["PENDING", "EXPIRED"] },
      updatedAt: new Date(seen),
      verifiedAt: { not: null },
    });
    expect(h.logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "lodging.confirm" }));
    // The booking itself is (re)read after the lock, too.
    const lock = lockCall();
    expect(lock).toBeGreaterThan(0);
    expect(h.prisma.lodgingBooking.findUnique.mock.invocationCallOrder.some((n) => n > lock)).toBe(true);
  });

  it("a stale version is a conflict: two admins cannot both decide", async () => {
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(pendingRow({ updatedAt: new Date("2027-03-01T09:30:00Z") }));
    await expect(
      decideLodgingBooking("b1", { action: "REJECT", updatedAt: seen }, admin(), () => NOW),
    ).rejects.toBeInstanceOf(LodgingConflictError);
    expect(h.prisma.lodgingBooking.updateMany).not.toHaveBeenCalled();
  });

  it("losing the conditional write (the daily job got there first) is a conflict", async () => {
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(pendingRow());
    h.prisma.lodgingBooking.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      decideLodgingBooking("b1", { action: "CONFIRM", updatedAt: seen }, admin(), () => NOW),
    ).rejects.toBeInstanceOf(LodgingConflictError);
    expect(h.sendLodgingMail).not.toHaveBeenCalled();
  });

  it("an action that does not apply to the state is refused", async () => {
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(pendingRow({ status: "CONFIRMED" }));
    await expect(
      decideLodgingBooking("b1", { action: "REJECT", updatedAt: seen }, admin(), () => NOW),
    ).rejects.toBeInstanceOf(LodgingConflictError);
  });

  it("confirming a lapsed request re-checks capacity, and refuses when it is gone", async () => {
    givenCentre([
      { status: "CONFIRMED", holdExpiresAt: null, deletedAt: null, checkIn: D("2027-04-01"), checkOut: D("2027-04-03"), items: [{ unitTypeId: "dorm", adults: 1, children: 0 }] },
    ]);
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(pendingRow({ status: "EXPIRED", holdExpiresAt: NOW }));
    await expect(
      decideLodgingBooking("b1", { action: "CONFIRM", updatedAt: seen }, admin(), () => NOW),
    ).rejects.toBeInstanceOf(LodgingNoCapacityError);
  });

  it("confirming a lapsed request on a type deactivated since is refused", async () => {
    givenCentre();
    h.prisma.lodgingUnitType.findMany.mockResolvedValue([{ ...dormRow, isActive: false }]);
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(pendingRow({ status: "EXPIRED", holdExpiresAt: NOW }));
    await expect(
      decideLodgingBooking("b1", { action: "CONFIRM", updatedAt: seen }, admin(), () => NOW),
    ).rejects.toThrow("type_gone");
  });

  it("confirms a lapsed request that still fits", async () => {
    givenCentre();
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(pendingRow({ status: "EXPIRED", holdExpiresAt: NOW }));
    await expect(
      decideLodgingBooking("b1", { action: "CONFIRM", updatedAt: seen }, admin(), () => NOW),
    ).resolves.toMatchObject({ status: "CONFIRMED" });
    expect(h.prisma.lodgingUnitType.findMany).toHaveBeenCalled(); // capacity was re-checked
  });

  it("never confirms a request whose link was never clicked", async () => {
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(pendingRow({ status: "EXPIRED", verifiedAt: null }));
    await expect(
      decideLodgingBooking("b1", { action: "CONFIRM", updatedAt: seen }, admin(), () => NOW),
    ).rejects.toThrow("never_verified");
    expect(h.prisma.lodgingBooking.updateMany).not.toHaveBeenCalled();
  });

  it("never confirms a stay that is already over", async () => {
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(
      pendingRow({ status: "EXPIRED", checkIn: D("2027-02-26"), checkOut: D("2027-03-01") }),
    );
    await expect(
      decideLodgingBooking("b1", { action: "CONFIRM", updatedAt: seen }, admin(), () => NOW),
    ).rejects.toThrow("stay_over");
  });

  it("reads the clock only after the lock: a stale instant would keep a lapsed hold alive", async () => {
    // The admin clicked a second before the hold lapsed; the call then waited on
    // the lock while another guest took the bed. The clock read under the lock
    // says the hold has lapsed, so capacity is re-checked — and is gone.
    const lapseAt = new Date(NOW.getTime());
    givenCentre([
      { status: "CONFIRMED", holdExpiresAt: null, deletedAt: null, checkIn: D("2027-04-01"), checkOut: D("2027-04-03"), items: [{ unitTypeId: "dorm", adults: 1, children: 0 }] },
    ]);
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(pendingRow({ holdExpiresAt: lapseAt }));
    const clock = vi.fn(() => new Date(lapseAt.getTime() + 100));
    await expect(
      decideLodgingBooking("b1", { action: "CONFIRM", updatedAt: seen }, admin(), clock),
    ).rejects.toBeInstanceOf(LodgingNoCapacityError);
    expect(firstCall(clock)).toBeGreaterThan(lockCall());
  });

  it("cancels a confirmed booking and refuses to cancel a pending one", async () => {
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(pendingRow({ status: "CONFIRMED" }));
    await decideLodgingBooking("b1", { action: "CANCEL", updatedAt: seen, reason: "oprava" }, admin(), () => NOW);
    expect(h.prisma.lodgingBooking.updateMany.mock.calls[0]![0].data).toMatchObject({ status: "CANCELLED", rejectReason: "oprava" });
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(pendingRow());
    await expect(
      decideLodgingBooking("b1", { action: "CANCEL", updatedAt: seen }, admin(), () => NOW),
    ).rejects.toBeInstanceOf(LodgingConflictError);
  });

  it("a decision that committed is reported as done even when its e-mail cannot be built — and says the mail did not go", async () => {
    h.prisma.lodgingBooking.findUnique.mockImplementation((args: { select?: unknown }) =>
      args.select ? Promise.reject(new Error("db hiccup")) : Promise.resolve(pendingRow()),
    );
    await expect(
      decideLodgingBooking("b1", { action: "CONFIRM", updatedAt: seen }, admin(), () => NOW),
    ).resolves.toMatchObject({ status: "CONFIRMED", mailSent: false });
    h.prisma.lodgingBooking.findUnique.mockReset();
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(pendingRow());
    h.sendLodgingMail.mockResolvedValue({ sent: false, error: "down" });
    await expect(
      decideLodgingBooking("b1", { action: "CONFIRM", updatedAt: seen }, admin(), () => NOW),
    ).resolves.toMatchObject({ status: "CONFIRMED", mailSent: false });
  });

  it("rejecting stores the reason and takes no lock", async () => {
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(pendingRow());
    await decideLodgingBooking("b1", { action: "REJECT", updatedAt: seen, reason: " Plno " }, admin(), () => NOW);
    expect(h.prisma.lodgingBooking.updateMany.mock.calls[0]![0].data).toMatchObject({ status: "REJECTED", rejectReason: "Plno" });
    expect(h.prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it("a super-admin may decide for any centre", async () => {
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(pendingRow());
    await expect(
      decideLodgingBooking("b1", { action: "CONFIRM", updatedAt: seen }, admin({ role: "SUPER_ADMIN", centerIds: [] }), () => NOW),
    ).resolves.toMatchObject({ status: "CONFIRMED" });
  });
});

// ─── Daily job ────────────────────────────────────────────────────────────────

describe("runLodgingDailyJob", () => {
  it("flips lapsed requests one by one and mails only the rows it flipped", async () => {
    h.prisma.lodgingBooking.findMany
      .mockResolvedValueOnce([
        { id: "b1", bookingNumber: "927000001", email: "a@example.invalid", locale: "cs" },
        { id: "b2", bookingNumber: "927000002", email: "b@example.invalid", locale: "en" },
      ])
      .mockResolvedValueOnce([]); // nothing left waiting → no digest
    h.prisma.lodgingBooking.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 }) // an admin confirmed b2 meanwhile
      .mockResolvedValueOnce({ count: 4 }); // stale unverified
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(null); // summary not needed here

    const r = await runLodgingDailyJob(NOW);
    expect(r.expired).toEqual(["927000001"]);
    expect(r.unverifiedExpired).toBe(4);
    expect(h.prisma.lodgingBooking.updateMany.mock.calls[0]![0].where).toEqual({
      id: "b1",
      status: "PENDING",
      holdExpiresAt: { lte: NOW },
    });
  });

  it("one failing row is reported and the rest of the run goes on", async () => {
    h.prisma.lodgingBooking.findMany
      .mockResolvedValueOnce([
        { id: "b1", bookingNumber: "927000001", email: "a@example.invalid", locale: "cs" },
        { id: "b2", bookingNumber: "927000002", email: "b@example.invalid", locale: "cs" },
      ])
      .mockResolvedValueOnce([]);
    h.prisma.lodgingBooking.updateMany
      .mockRejectedValueOnce(new Error("connection reset"))
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(null);
    const r = await runLodgingDailyJob(NOW);
    expect(r.failed).toEqual(["927000001"]);
    expect(r.expired).toEqual(["927000002"]);
    expect(h.logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "lodging.expire", entityId: "b2" }));
  });

  it("dry run writes nothing", async () => {
    h.prisma.lodgingBooking.findMany
      .mockResolvedValueOnce([{ id: "b1", bookingNumber: "927000001", email: "a@example.invalid", locale: "cs" }])
      .mockResolvedValueOnce([]);
    h.prisma.lodgingBooking.count.mockResolvedValue(2);
    const r = await runLodgingDailyJob(NOW, { dryRun: true });
    expect(r).toMatchObject({ expired: ["927000001"], unverifiedExpired: 2 });
    expect(h.prisma.lodgingBooking.updateMany).not.toHaveBeenCalled();
    expect(h.sendLodgingMail).not.toHaveBeenCalled();
  });

  it("reminds each centre's recipients of what still waits", async () => {
    h.prisma.lodgingBooking.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        centerId: "c1",
        bookingNumber: "927000003",
        checkIn: D("2027-04-01"),
        checkOut: D("2027-04-03"),
        holdExpiresAt: new Date(NOW.getTime() + 3_600_000),
        center: { name_cs: "Těnovice" },
        _count: { guests: 2 },
      },
    ]);
    h.prisma.lodgingBooking.updateMany.mockResolvedValue({ count: 0 });
    const r = await runLodgingDailyJob(NOW);
    expect(r.digests).toEqual([{ centerId: "c1", pending: 1, sent: true }]);
    expect(h.sendLodgingMail.mock.calls[0]![0]).toEqual(["admin1@example.com"]);
    // Czech counts its nouns: one request is "1 nevyřízenou žádost", not "1 … žádostí".
    expect(h.sendLodgingMail.mock.calls[0]![1].html).toContain("má 1 nevyřízenou žádost:");
  });
});

// ─── Recipients ───────────────────────────────────────────────────────────────

describe("resolveLodgingRecipients", () => {
  const admins = [
    { user: { id: "u1", email: "one@example.invalid" } },
    { user: { id: "u2", email: "two@example.invalid" } },
  ];

  it("every admin of the centre except those who opted out", async () => {
    h.prisma.userCenter.findMany.mockResolvedValue(admins);
    h.prisma.lodgingNotifyOptOut.findMany.mockResolvedValue([{ userId: "u2" }]);
    expect(await resolveLodgingRecipients("c1")).toEqual(["one@example.invalid"]);
  });

  it("never nobody: all opted out → every admin; no admin → the super-admins", async () => {
    h.prisma.userCenter.findMany.mockResolvedValue(admins);
    h.prisma.lodgingNotifyOptOut.findMany.mockResolvedValue([{ userId: "u1" }, { userId: "u2" }]);
    expect(await resolveLodgingRecipients("c1")).toEqual(["one@example.invalid", "two@example.invalid"]);

    h.prisma.userCenter.findMany.mockResolvedValue([]);
    h.prisma.lodgingNotifyOptOut.findMany.mockResolvedValue([]);
    h.prisma.user.findMany.mockResolvedValue([{ email: "boss@example.invalid" }]);
    expect(await resolveLodgingRecipients("c1")).toEqual(["boss@example.invalid"]);
  });

  it("only current ADMINs of the centre are asked for", async () => {
    await resolveLodgingRecipients("c1");
    expect(h.prisma.userCenter.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { centerId: "c1", user: { role: "ADMIN" } } }),
    );
  });
});
