import { describe, it, expect, vi, beforeEach } from "vitest";
import type { AdminContext } from "@/modules/auth";
import type { LodgingUpdateInput } from "@/lib/validation/lodging";

// How admins handle accommodation requests, against a mocked Prisma: the
// list's scope and derived states, the full edit (lock and clock first, price
// moved only by a change of stay or accommodation, a paid total never moved),
// payment, the e-mail sent again, the export, and the centre switch-off guard.

const h = vi.hoisted(() => {
  const prisma = {
    center: { findUnique: vi.fn(), update: vi.fn() },
    centerLodging: { findUnique: vi.fn() },
    lodgingUnitType: { findMany: vi.fn() },
    lodgingClosure: { findMany: vi.fn() },
    lodgingBooking: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    lodgingBookingItem: { deleteMany: vi.fn(), createMany: vi.fn() },
    lodgingGuest: { updateMany: vi.fn(), createMany: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  return { prisma, sendLodgingMail: vi.fn(), logAuditEvent: vi.fn() };
});

vi.mock("@/lib/db", () => ({ prisma: h.prisma }));
vi.mock("@/lib/audit", () => ({ logAuditEvent: h.logAuditEvent }));
vi.mock("@/lib/email/lodging", async (orig) => ({
  ...(await orig<typeof import("@/lib/email/lodging")>()),
  sendLodgingMail: h.sendLodgingMail,
}));

import {
  buildLodgingExport,
  countLiveLodgingBookings,
  displayStatus,
  listLodgingBookings,
  previewLodgingUpdate,
  resendLodgingGuestMail,
  setLodgingPayment,
  updateLodgingBooking,
} from "./admin";
import { LodgingConflictError, LodgingForbiddenError, LodgingNoCapacityError } from "./index";
import { CenterHasLiveLodgingError, setCenterActive } from "@/modules/centers";

const NOW = new Date("2027-03-01T10:00:00Z");
const D = (s: string) => new Date(`${s}T00:00:00Z`);
const SEEN = "2027-03-01T09:00:00.123Z";

const admin = (over: Partial<AdminContext> = {}): AdminContext => ({
  userId: "00000000-0000-0000-0000-000000000001",
  email: "a@example.invalid",
  role: "ADMIN",
  isOwner: false,
  centerIds: ["c1"],
  ip: null,
  ...over,
});

const dorm = {
  id: "dorm",
  name_cs: "D",
  name_en: "D",
  sellMode: "PER_BED",
  quantity: 2,
  maxPersons: null,
  priceAdult: 300,
  priceChild: 150,
  isActive: true,
  occupancyPrices: [],
};

const stored = (over: Record<string, unknown> = {}) => ({
  id: "b1",
  centerId: "c1",
  status: "CONFIRMED",
  holdExpiresAt: null,
  deletedAt: null,
  verifiedAt: new Date("2027-02-20T10:00:00Z"),
  updatedAt: new Date(SEEN),
  checkIn: D("2027-03-10"),
  checkOut: D("2027-03-12"),
  email: "guest@example.invalid",
  locale: "cs",
  totalPrice: 600,
  paymentStatus: "UNPAID",
  items: [{ unitTypeId: "dorm", adults: 1, children: 0, pricePerNight: 300, totalPrice: 600 }],
  guests: [{ fullName: "Jana", ageCategory: "AGE_15_PLUS" }],
  ...over,
});

const edit = (over: Partial<LodgingUpdateInput> = {}): LodgingUpdateInput => ({
  updatedAt: SEEN,
  checkIn: "2027-03-10",
  checkOut: "2027-03-12",
  items: [{ unitTypeId: "dorm", adults: 1, children: 0 }],
  guests: [{ fullName: "Jana", ageCategory: "AGE_15_PLUS" }],
  confirm: false,
  ...over,
});

const summaryRow = {
  bookingNumber: "927000001",
  checkIn: D("2027-03-10"),
  checkOut: D("2027-03-12"),
  totalPrice: 600,
  center: { name_cs: "C", name_en: "C", lodging: null },
  items: [{ adults: 1, children: 0, totalPrice: 600, unitType: { name_cs: "D", name_en: "D" } }],
  guests: [{ fullName: "Jana" }],
};

// The booking read under the lock, and the mail's summary read after the commit.
function givenBooking(row: Record<string, unknown>) {
  h.prisma.lodgingBooking.findUnique.mockImplementation((args: { select?: { bookingNumber?: boolean } }) =>
    Promise.resolve(args.select?.bookingNumber ? summaryRow : row),
  );
}

function givenCentre(holds: unknown[] = [], types: unknown[] = [dorm]) {
  h.prisma.centerLodging.findUnique.mockResolvedValue({ enabled: true, maxNights: 14, center: { isActive: true } });
  h.prisma.lodgingUnitType.findMany.mockResolvedValue(types);
  h.prisma.lodgingClosure.findMany.mockResolvedValue([]);
  h.prisma.lodgingBooking.findMany.mockResolvedValue(holds);
}

const firstCall = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0] ?? -1;

beforeEach(() => {
  vi.clearAllMocks();
  h.prisma.lodgingBooking.findUnique.mockReset();
  h.prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(h.prisma));
  h.prisma.$queryRaw.mockResolvedValue([{ centerId: "c1" }]);
  h.prisma.lodgingBooking.findFirst.mockResolvedValue({ centerId: "c1" });
  h.prisma.lodgingBooking.updateMany.mockResolvedValue({ count: 1 });
  h.prisma.lodgingBooking.findUniqueOrThrow.mockResolvedValue({ updatedAt: NOW, status: "CONFIRMED" });
  h.sendLodgingMail.mockResolvedValue({ sent: true });
  givenCentre();
});

describe("what the admin sees", () => {
  it("a lapsed PENDING reads as expired at once", () => {
    expect(displayStatus({ status: "PENDING", holdExpiresAt: NOW }, NOW)).toBe("EXPIRED");
    expect(displayStatus({ status: "PENDING", holdExpiresAt: new Date(NOW.getTime() + 1) }, NOW)).toBe("PENDING");
  });

  it("the list holds only clicked requests of the admin's centres; 'waiting' only live holds", async () => {
    h.prisma.lodgingBooking.findMany.mockResolvedValue([]);
    await listLodgingBookings(admin({ centerIds: ["c1", "c2"] }), { view: "waiting" }, NOW);
    const where = h.prisma.lodgingBooking.findMany.mock.calls[0]![0].where.AND;
    expect(where).toContainEqual({ centerId: { in: ["c1", "c2"] } });
    expect(where).toContainEqual({ deletedAt: null, verifiedAt: { not: null } });
    expect(where).toContainEqual({ status: "PENDING", holdExpiresAt: { gt: NOW } });
  });
});

describe("the full edit", () => {
  it("is refused for another centre's booking", async () => {
    await expect(updateLodgingBooking("b1", edit(), admin({ centerIds: ["c2"] }), () => NOW)).rejects.toBeInstanceOf(LodgingForbiddenError);
  });

  it("a name fix moves no price and rewrites no item — but the guest list is replaced softly", async () => {
    givenBooking(stored());
    const clock = vi.fn(() => NOW);
    const r = await updateLodgingBooking("b1", edit({ guests: [{ fullName: "Jana Nová", ageCategory: "AGE_15_PLUS" }] }), admin(), clock);
    expect(r.totalPrice).toBe(600);
    expect(h.prisma.lodgingBookingItem.deleteMany).not.toHaveBeenCalled();
    expect(h.prisma.lodgingGuest.updateMany).toHaveBeenCalledWith({ where: { bookingId: "b1", deletedAt: null }, data: { deletedAt: NOW } });
    expect(h.prisma.lodgingGuest.createMany).toHaveBeenCalled();
    // Lock first, then the clock, then every read.
    expect(firstCall(clock)).toBeGreaterThan(firstCall(h.prisma.$queryRaw));
    expect(firstCall(h.prisma.lodgingBooking.findUnique)).toBeGreaterThan(firstCall(h.prisma.$queryRaw));
    expect(h.sendLodgingMail).toHaveBeenCalled(); // the guest list changed: the guest is told
  });

  it("only the admin's note changed: nothing is mailed", async () => {
    givenBooking(stored());
    const r = await updateLodgingBooking("b1", edit({ adminNote: "volá v pondělí" }), admin(), () => NOW);
    expect(h.sendLodgingMail).not.toHaveBeenCalled();
    expect(r.mailSent).toBeNull(); // no mail was due, so none can have failed
    expect(h.prisma.lodgingGuest.createMany).not.toHaveBeenCalled();
  });

  it("a longer stay re-prices from the current list and is checked against capacity", async () => {
    givenBooking(stored());
    const r = await updateLodgingBooking("b1", edit({ checkOut: "2027-03-13" }), admin(), () => NOW);
    expect(r.totalPrice).toBe(900);
    expect(h.prisma.lodgingBookingItem.createMany.mock.calls[0]![0].data).toEqual([
      { bookingId: "b1", unitTypeId: "dorm", adults: 1, children: 0, pricePerNight: 300, totalPrice: 900 },
    ]);
    givenCentre([
      { status: "CONFIRMED", holdExpiresAt: null, deletedAt: null, checkIn: D("2027-03-12"), checkOut: D("2027-03-13"), items: [{ unitTypeId: "dorm", adults: 2, children: 0 }] },
    ]);
    await expect(updateLodgingBooking("b1", edit({ checkOut: "2027-03-13" }), admin(), () => NOW)).rejects.toBeInstanceOf(LodgingNoCapacityError);
  });

  it("never moves a paid booking's total", async () => {
    givenBooking(stored({ paymentStatus: "PAID" }));
    await expect(updateLodgingBooking("b1", edit({ checkOut: "2027-03-13" }), admin(), () => NOW)).rejects.toThrow("paid_total_change");
  });

  it("edit-and-confirm confirms a waiting request in the same write and mails 'confirmed'", async () => {
    givenBooking(stored({ status: "PENDING", holdExpiresAt: new Date(NOW.getTime() + 1) }));
    const r = await updateLodgingBooking("b1", edit({ confirm: true }), admin(), () => NOW);
    expect(h.prisma.lodgingBooking.updateMany.mock.calls[0]![0].data).toMatchObject({ status: "CONFIRMED", decidedAt: NOW });
    expect(h.sendLodgingMail.mock.calls[0]![1].subject).toContain("potvrzeno");
    expect(r.mailSent).toBe(true);
    // Czech counts its nouns: two nights are "2 noci", one adult "1 dospělý".
    const html: string = h.sendLodgingMail.mock.calls[0]![1].html;
    expect(html).toContain("(2 noci)");
    expect(html).toContain("D (1 dospělý)");
  });

  it("a type withdrawn since may stay on the booking that has it", async () => {
    givenCentre([], [{ ...dorm, isActive: false }]);
    givenBooking(stored());
    await expect(updateLodgingBooking("b1", edit({ adminNote: "x" }), admin(), () => NOW)).resolves.toMatchObject({ id: "b1" });
  });

  it("edit-and-confirm never confirms a stay that is over", async () => {
    givenBooking(stored({ status: "EXPIRED", checkIn: D("2027-02-20"), checkOut: D("2027-02-22") }));
    await expect(
      updateLodgingBooking("b1", edit({ checkIn: "2027-02-20", checkOut: "2027-02-22", confirm: true }), admin(), () => NOW),
    ).rejects.toThrow("stay_over");
  });

  it("edit-and-confirm never brings back a withdrawn type", async () => {
    givenCentre([], [{ ...dorm, isActive: false }]);
    givenBooking(stored({ status: "EXPIRED" }));
    await expect(updateLodgingBooking("b1", edit({ confirm: true }), admin(), () => NOW)).rejects.toThrow("type_gone");
  });

  it("a booking that holds a withdrawn type keeps it, but cannot take more of it", async () => {
    givenCentre([], [{ ...dorm, isActive: false }]);
    givenBooking(stored());
    await expect(
      updateLodgingBooking("b1", edit({ items: [{ unitTypeId: "dorm", adults: 2, children: 0 }], guests: [{ fullName: "Jana", ageCategory: "AGE_15_PLUS" }, { fullName: "Petr", ageCategory: "AGE_15_PLUS" }] }), admin(), () => NOW),
    ).rejects.toThrow("type_gone");
  });

  it("a lapsed hold is not saved as 'changed' — only confirmed with the edit", async () => {
    givenBooking(stored({ status: "PENDING", holdExpiresAt: NOW }));
    await expect(updateLodgingBooking("b1", edit({ adminNote: "x" }), admin(), () => NOW)).rejects.toThrow("not_applicable");
    expect(h.sendLodgingMail).not.toHaveBeenCalled();
  });

  it("past nights overbooked by a later reduction never block a name fix", async () => {
    // Today 1 Mar; the stay began 27 Feb. Past nights are full; nothing about capacity changes.
    givenCentre([
      { status: "CONFIRMED", holdExpiresAt: null, deletedAt: null, checkIn: D("2027-02-27"), checkOut: D("2027-03-01"), items: [{ unitTypeId: "dorm", adults: 2, children: 0 }] },
    ]);
    givenBooking(stored({ checkIn: D("2027-02-27"), checkOut: D("2027-03-03") }));
    await expect(
      updateLodgingBooking("b1", edit({ checkIn: "2027-02-27", checkOut: "2027-03-03", guests: [{ fullName: "Jana N.", ageCategory: "AGE_15_PLUS" }] }), admin(), () => NOW),
    ).resolves.toMatchObject({ id: "b1" });
  });

  it("a phone or note left out of the request is kept, not cleared", async () => {
    givenBooking(stored());
    await updateLodgingBooking("b1", edit(), admin(), () => NOW);
    const data = h.prisma.lodgingBooking.updateMany.mock.calls[0]![0].data;
    expect(data).not.toHaveProperty("phone");
    expect(data).not.toHaveProperty("adminNote");
  });

  it("losing the guarded write is a conflict, and nothing else is written", async () => {
    givenBooking(stored());
    h.prisma.lodgingBooking.updateMany.mockResolvedValue({ count: 0 });
    await expect(updateLodgingBooking("b1", edit({ checkOut: "2027-03-13" }), admin(), () => NOW)).rejects.toThrow("changed_meanwhile");
    expect(h.prisma.lodgingBookingItem.deleteMany).not.toHaveBeenCalled();
  });

  it("the preview shows the new total and writes nothing", async () => {
    givenBooking(stored());
    const p = await previewLodgingUpdate("b1", edit({ checkOut: "2027-03-13" }), admin(), NOW);
    expect(p).toEqual({ oldTotal: 600, newTotal: 900, shortages: [], repriced: true });
    expect(h.prisma.lodgingBooking.updateMany).not.toHaveBeenCalled();
    expect(h.prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it("a stale version or a closed booking is a conflict", async () => {
    givenBooking(stored({ updatedAt: NOW }));
    await expect(updateLodgingBooking("b1", edit(), admin(), () => NOW)).rejects.toBeInstanceOf(LodgingConflictError);
    givenBooking(stored({ status: "REJECTED" }));
    await expect(updateLodgingBooking("b1", edit(), admin(), () => NOW)).rejects.toBeInstanceOf(LodgingConflictError);
  });
});

describe("payment", () => {
  it("only a confirmed booking is paid, and how is recorded", async () => {
    h.prisma.lodgingBooking.findFirst.mockResolvedValue({ centerId: "c1", status: "PENDING", paymentStatus: "UNPAID", paymentMethod: null });
    await expect(setLodgingPayment("b1", { updatedAt: SEEN, paid: true, method: "CASH" }, admin(), NOW)).rejects.toBeInstanceOf(LodgingConflictError);
    h.prisma.lodgingBooking.findFirst.mockResolvedValue({ centerId: "c1", status: "CONFIRMED", paymentStatus: "UNPAID", paymentMethod: null });
    await setLodgingPayment("b1", { updatedAt: SEEN, paid: true, method: "CARD" }, admin(), NOW);
    expect(h.prisma.lodgingBooking.updateMany).toHaveBeenCalledWith({
      where: { id: "b1", updatedAt: new Date(SEEN) },
      data: { paymentStatus: "PAID", paymentMethod: "CARD", paidAt: NOW },
    });
  });
});

describe("the guest's e-mail again", () => {
  it("matches the state now; an expired one records its notice as sent", async () => {
    h.prisma.lodgingBooking.findFirst.mockResolvedValue({ centerId: "c1", status: "EXPIRED", holdExpiresAt: NOW, email: "g@example.invalid", locale: "cs" });
    h.prisma.lodgingBooking.findUnique.mockResolvedValue({
      bookingNumber: "927000001",
      checkIn: D("2027-03-10"),
      checkOut: D("2027-03-12"),
      totalPrice: 600,
      center: { name_cs: "C", name_en: "C", lodging: null },
      items: [{ adults: 1, children: 0, totalPrice: 600, unitType: { name_cs: "D", name_en: "D" } }],
      guests: [{ fullName: "Jana" }],
    });
    const r = await resendLodgingGuestMail("b1", admin(), NOW);
    expect(r).toEqual({ sent: true, kind: "expired" });
    expect(h.prisma.lodgingBooking.update).toHaveBeenCalledWith({ where: { id: "b1" }, data: { expiryNoticeSentAt: NOW } });
  });
});

describe("the guest's e-mail again for a lapsed hold", () => {
  it("stores EXPIRED the job's way before telling the guest, so they are not told twice", async () => {
    h.prisma.lodgingBooking.findFirst.mockResolvedValue({ centerId: "c1", status: "PENDING", holdExpiresAt: NOW, email: "g@example.invalid", locale: "cs" });
    givenBooking(stored());
    const r = await resendLodgingGuestMail("b1", admin(), NOW);
    expect(r.kind).toBe("expired");
    expect(h.prisma.lodgingBooking.updateMany).toHaveBeenCalledWith({
      where: { id: "b1", status: "PENDING", holdExpiresAt: { lte: NOW } },
      data: { status: "EXPIRED" },
    });
    expect(h.prisma.lodgingBooking.update).toHaveBeenCalledWith({ where: { id: "b1" }, data: { expiryNoticeSentAt: NOW } });
  });
});

describe("the guest's e-mail again when the job got there first", () => {
  it("refuses as changed meanwhile and mails nothing", async () => {
    h.prisma.lodgingBooking.findFirst.mockResolvedValue({ centerId: "c1", status: "PENDING", holdExpiresAt: NOW, email: "g@example.invalid", locale: "cs" });
    h.prisma.lodgingBooking.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(resendLodgingGuestMail("b1", admin(), NOW)).rejects.toMatchObject({ message: "changed_meanwhile" });
    expect(h.prisma.lodgingBooking.update).not.toHaveBeenCalled();
  });
});

describe("export", () => {
  it("one centre's clicked requests overlapping the period, scoped to the admin", async () => {
    await expect(
      buildLodgingExport({ centerId: "c2", from: "2027-03-01", to: "2027-03-31", lang: "cs" }, admin(), NOW),
    ).rejects.toBeInstanceOf(LodgingForbiddenError);
    h.prisma.center.findUnique.mockResolvedValue({ name_cs: "Centrum", name_en: "Centre" });
    h.prisma.lodgingBooking.findMany.mockResolvedValue([
      {
        ...stored(),
        bookingNumber: "927000001",
        phone: null,
        guestNote: null,
        adminNote: null,
        paymentMethod: null,
        createdAt: NOW,
        items: [{ adults: 1, children: 0, unitType: { name_cs: "D", name_en: "D" } }],
        guests: [{ fullName: "Jana", ageCategory: "AGE_15_PLUS" }, { fullName: "Petr", ageCategory: "AGE_4_7" }],
      },
    ]);
    const r = await buildLodgingExport({ centerId: "c1", from: "2027-03-01", to: "2027-03-31", lang: "cs" }, admin(), NOW);
    const where = h.prisma.lodgingBooking.findMany.mock.calls[0]![0].where;
    expect(where).toMatchObject({ centerId: "c1", verifiedAt: { not: null }, checkIn: { lte: D("2027-03-31") }, checkOut: { gte: D("2027-03-01") } });
    expect(r.sheets[0]!.rows[0]!.slice(0, 6)).toEqual(["927000001", "Potvrzeno", "2027-03-10", "2027-03-12", 2, 2]);
    expect(r.sheets[1]!.rows.map((row) => row[4])).toEqual(["Jana", "Petr"]);
  });
});

describe("switching a centre off", () => {
  it("counts live bookings: confirmed stays not over, and holds still live", async () => {
    h.prisma.lodgingBooking.count.mockResolvedValue(0);
    await countLiveLodgingBookings("c1", NOW);
    expect(h.prisma.lodgingBooking.count.mock.calls[0]![0].where.OR).toEqual([
      { status: "CONFIRMED", checkOut: { gt: D("2027-03-01") } },
      { status: "PENDING", holdExpiresAt: { gt: NOW } },
    ]);
  });

  it("is refused while live accommodation bookings remain", async () => {
    h.prisma.lodgingBooking.count.mockResolvedValue(2);
    await expect(setCenterActive("c1", false, admin({ role: "SUPER_ADMIN", centerIds: [] }))).rejects.toBeInstanceOf(CenterHasLiveLodgingError);
    expect(h.prisma.center.update).not.toHaveBeenCalled();
  });
});
