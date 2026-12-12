import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHash } from "node:crypto";

// The public reads of year-round accommodation against a mocked Prisma: what a
// visitor is offered, how far the calendar reads, what the page behind the
// e-mail link shows WITHOUT changing anything, and the "send it again" link.

const h = vi.hoisted(() => {
  const prisma = {
    center: { findMany: vi.fn() },
    centerLodging: { findUnique: vi.fn() },
    lodgingUnitType: { findMany: vi.fn() },
    lodgingClosure: { findMany: vi.fn() },
    lodgingBooking: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  };
  return { prisma, sendLodgingMail: vi.fn() };
});

vi.mock("@/lib/db", () => ({ prisma: h.prisma }));
vi.mock("@/lib/audit", () => ({ logAuditEvent: vi.fn() }));
vi.mock("@/lib/email/lodging", async (orig) => ({
  ...(await orig<typeof import("@/lib/email/lodging")>()),
  sendLodgingMail: h.sendLodgingMail,
}));

import {
  getPublicAvailability,
  getPublicLodgingOffer,
  listPublicCentres,
  peekLodgingVerification,
  quoteLodging,
  resendLodgingLink,
} from "./public";
import { LodgingInvalidError } from "./index";

const NOW = new Date("2027-03-01T10:00:00Z");
const D = (s: string) => new Date(`${s}T00:00:00Z`);

const dorm = {
  id: "dorm",
  name_cs: "Dormitory",
  name_en: "Dormitory",
  description_cs: null,
  description_en: null,
  sellMode: "PER_BED",
  quantity: 4,
  maxPersons: null,
  priceAdult: 300,
  priceChild: 150,
  isActive: true,
  occupancyPrices: [],
};
const gappyCabin = {
  ...dorm,
  id: "cabin",
  sellMode: "WHOLE_UNIT",
  quantity: 2,
  maxPersons: 3,
  priceAdult: null,
  occupancyPrices: [{ adults: 1, pricePerNight: 900 }], // 2 and 3 adults missing
};

function offerRow(over: Record<string, unknown> = {}, types: unknown[] = [dorm, gappyCabin]) {
  return {
    enabled: true,
    maxNights: 14,
    info_cs: "Info",
    info_en: null,
    center: { id: "c1", name_cs: "Centrum", name_en: "Centre", isActive: true, lodgingTypes: types },
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.sendLodgingMail.mockResolvedValue({ sent: true });
});

describe("the public offer", () => {
  it("offers only active types with a complete price list, and the booking window", async () => {
    h.prisma.centerLodging.findUnique.mockResolvedValue(offerRow());
    const offer = await getPublicLodgingOffer("c1", NOW);
    expect(offer?.types.map((t) => t.id)).toEqual(["dorm"]);
    expect(offer?.window).toEqual({ firstNight: "2027-03-02", lastNight: "2027-12-31" });
  });

  it("offers nothing when switched off, for an inactive centre, or with no bookable type", async () => {
    h.prisma.centerLodging.findUnique.mockResolvedValue(offerRow({ enabled: false }));
    expect(await getPublicLodgingOffer("c1", NOW)).toBeNull();
    h.prisma.centerLodging.findUnique.mockResolvedValue({ ...offerRow(), center: { ...offerRow().center, isActive: false } });
    expect(await getPublicLodgingOffer("c1", NOW)).toBeNull();
    h.prisma.centerLodging.findUnique.mockResolvedValue(offerRow({}, [gappyCabin]));
    expect(await getPublicLodgingOffer("c1", NOW)).toBeNull();
  });
});

describe("the homepage centre picker", () => {
  const centre = (id: string, enabled: boolean | null, types: unknown[]) => ({
    id,
    name_cs: `C-${id}`,
    name_en: `E-${id}`,
    lodging: enabled === null ? null : { enabled },
    lodgingTypes: types,
  });

  it("asks only for active centres with a visible event or lodging switched on", async () => {
    h.prisma.center.findMany.mockResolvedValue([]);
    await listPublicCentres(["e1", "e1"]);
    const where = h.prisma.center.findMany.mock.calls[0]![0].where;
    expect(where.isActive).toBe(true);
    expect(where.OR).toEqual([{ id: { in: ["e1"] } }, { lodging: { is: { enabled: true } } }]);
  });

  it("marks lodging only where a guest could book, and drops a centre with nothing to offer", async () => {
    h.prisma.center.findMany.mockResolvedValue([
      centre("both", true, [dorm]),
      centre("eventsOnly", null, []),
      centre("off", false, [dorm]), // switched off for now, fully priced
      centre("pricing", true, [gappyCabin]), // switched on, no type complete (defensive)
      centre("lodgingOnly", true, [gappyCabin, dorm]),
    ]);
    const list = await listPublicCentres(["both", "eventsOnly", "off"]);
    expect(list.map((c) => [c.id, c.lodging, c.events])).toEqual([
      ["both", true, true],
      ["eventsOnly", false, true],
      ["off", false, true],
      ["lodgingOnly", true, false],
    ]);
  });
});

describe("free places", () => {
  beforeEach(() => {
    h.prisma.centerLodging.findUnique.mockResolvedValue({ ...offerRow(), center: { ...offerRow().center } });
    h.prisma.lodgingUnitType.findMany.mockResolvedValue([dorm, gappyCabin]);
    h.prisma.lodgingClosure.findMany.mockResolvedValue([]);
    h.prisma.lodgingBooking.findMany.mockResolvedValue([
      {
        status: "CONFIRMED",
        holdExpiresAt: null,
        deletedAt: null,
        checkIn: D("2027-03-03"),
        checkOut: D("2027-03-04"),
        items: [{ unitTypeId: "dorm", adults: 3, children: 0 }],
      },
    ]);
  });

  it("are counts per offered type, from tomorrow on — never the type still being priced", async () => {
    // The page asks from today; the window starts tomorrow.
    h.prisma.centerLodging.findUnique
      .mockResolvedValueOnce(offerRow())
      .mockResolvedValueOnce({ enabled: true, maxNights: 14, center: { isActive: true } });
    const a = await getPublicAvailability("c1", "2027-03-01", "2027-03-05", NOW);
    expect(a).toEqual({ from: "2027-03-02", to: "2027-03-05", free: { dorm: [4, 1, 4] } });
  });

  it("stop at the window's end, and read nothing for an empty range", async () => {
    h.prisma.centerLodging.findUnique
      .mockResolvedValueOnce(offerRow())
      .mockResolvedValueOnce({ enabled: true, maxNights: 14, center: { isActive: true } });
    expect((await getPublicAvailability("c1", "2027-12-20", "2028-02-01", NOW))?.to).toBe("2028-01-01");
    h.prisma.centerLodging.findUnique.mockResolvedValueOnce(offerRow());
    expect(await getPublicAvailability("c1", "2027-03-05", "2027-03-05", NOW)).toEqual({ from: "2027-03-05", to: "2027-03-05", free: {} });
  });

  it("read at most 62 nights, and nothing for a malformed date", async () => {
    h.prisma.centerLodging.findUnique
      .mockResolvedValueOnce(offerRow())
      .mockResolvedValueOnce({ enabled: true, maxNights: 14, center: { isActive: true } });
    const a = await getPublicAvailability("c1", "2027-03-02", "2027-12-31", NOW);
    expect(a?.to).toBe("2027-05-03");
    expect(await getPublicAvailability("c1", "2027-13-01", "2027-03-05", NOW)).toBeNull();
  });
});

describe("the price quote", () => {
  it("prices the request and reports where it does not fit, writing nothing", async () => {
    h.prisma.centerLodging.findUnique.mockResolvedValue({ enabled: true, maxNights: 14, center: { isActive: true } });
    h.prisma.lodgingUnitType.findMany.mockResolvedValue([dorm]);
    h.prisma.lodgingClosure.findMany.mockResolvedValue([]);
    h.prisma.lodgingBooking.findMany.mockResolvedValue([
      { status: "CONFIRMED", holdExpiresAt: null, deletedAt: null, checkIn: D("2027-03-03"), checkOut: D("2027-03-04"), items: [{ unitTypeId: "dorm", adults: 3, children: 0 }] },
    ]);
    const q = await quoteLodging(
      {
        centerId: "c1",
        checkIn: "2027-03-02",
        checkOut: "2027-03-04",
        items: [{ unitTypeId: "dorm", adults: 1, children: 1 }],
        guests: [{ ageCategory: "AGE_15_PLUS" }, { ageCategory: "AGE_4_7" }],
      },
      NOW,
    );
    expect(q.totalPrice).toBe(900);
    expect(q.shortages).toEqual([{ unitTypeId: "dorm", night: "2027-03-03", requested: 2, free: 1 }]);
    expect(h.prisma.lodgingBooking.updateMany).not.toHaveBeenCalled();
  });

  it("refuses children alone", async () => {
    h.prisma.centerLodging.findUnique.mockResolvedValue({ enabled: true, maxNights: 14, center: { isActive: true } });
    h.prisma.lodgingUnitType.findMany.mockResolvedValue([dorm]);
    h.prisma.lodgingClosure.findMany.mockResolvedValue([]);
    h.prisma.lodgingBooking.findMany.mockResolvedValue([]);
    await expect(
      quoteLodging(
        { centerId: "c1", checkIn: "2027-03-02", checkOut: "2027-03-03", items: [{ unitTypeId: "dorm", adults: 0, children: 1 }], guests: [{ ageCategory: "AGE_8_14" }] },
        NOW,
      ),
    ).rejects.toBeInstanceOf(LodgingInvalidError);
  });
});

describe("the page behind the e-mail link", () => {
  const TOKEN = "b".repeat(43);
  const row = (over: Record<string, unknown> = {}) => ({
    bookingNumber: "927000001",
    status: "UNVERIFIED",
    verifyExpiresAt: new Date(NOW.getTime() + 1000),
    deletedAt: null,
    checkIn: D("2027-03-10"),
    checkOut: D("2027-03-12"),
    totalPrice: 900,
    center: { id: "c1", name_cs: "Centrum", name_en: "Centre" },
    _count: { guests: 2 },
    ...over,
  });

  it("shows the request and asks for the click — opening it changes nothing", async () => {
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(row());
    const peek = await peekLodgingVerification(TOKEN, NOW);
    expect(peek).toMatchObject({ state: "ready", bookingNumber: "927000001", nights: 2, guests: 2 });
    expect(h.prisma.lodgingBooking.findUnique.mock.calls[0]![0].where).toEqual({
      verifyTokenHash: createHash("sha256").update(TOKEN).digest("hex"),
    });
    expect(h.prisma.lodgingBooking.updateMany).not.toHaveBeenCalled();
  });

  it("says done, expired or not found as the request stands", async () => {
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(row({ status: "PENDING" }));
    expect((await peekLodgingVerification(TOKEN, NOW)).state).toBe("done");
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(row({ verifyExpiresAt: NOW }));
    expect((await peekLodgingVerification(TOKEN, NOW)).state).toBe("expired");
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(row({ status: "EXPIRED" }));
    expect((await peekLodgingVerification(TOKEN, NOW)).state).toBe("expired");
    h.prisma.lodgingBooking.findUnique.mockResolvedValue(null);
    expect(await peekLodgingVerification(TOKEN, NOW)).toEqual({ state: "not_found" });
  });
});

describe("send the link again", () => {
  const waiting = {
    email: "guest@example.invalid",
    locale: "en",
    status: "UNVERIFIED",
    deletedAt: null,
    verifyExpiresAt: new Date(NOW.getTime() + 3_600_000),
    checkIn: D("2027-03-10"),
  };
  const summaryRow = {
    bookingNumber: "927000001",
    checkIn: D("2027-03-10"),
    checkOut: D("2027-03-12"),
    totalPrice: 900,
    center: { name_cs: "Centrum", name_en: "Centre", lodging: null },
    items: [{ adults: 1, children: 0, totalPrice: 900, unitType: { name_cs: "D", name_en: "D" } }],
    guests: [{ fullName: "Guest" }],
  };
  // Queued answers left over by a test that stopped early must not leak into the next.
  beforeEach(() => h.prisma.lodgingBooking.findUnique.mockReset())
  // First read: the request; second read: the mail's summary.
  const given = (row: Record<string, unknown>) =>
    h.prisma.lodgingBooking.findUnique.mockResolvedValueOnce(row).mockResolvedValueOnce(summaryRow);

  it("mails a NEW token — the one whose hash it stores — with a fresh 24 h", async () => {
    given(waiting);
    h.prisma.lodgingBooking.updateMany.mockResolvedValue({ count: 1 });
    expect(await resendLodgingLink("b1", NOW)).toEqual({ sent: true });
    const call = h.prisma.lodgingBooking.updateMany.mock.calls[0]![0];
    expect(call.where).toEqual({ id: "b1", status: "UNVERIFIED", deletedAt: null, verifyExpiresAt: { gt: NOW } });
    expect(call.data.verifyExpiresAt).toEqual(new Date(NOW.getTime() + 24 * 3_600_000));
    const html: string = h.sendLodgingMail.mock.calls[0]![1].html;
    const token = /token=([A-Za-z0-9_-]{43})/.exec(html)![1]!;
    expect(call.data.verifyTokenHash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(h.sendLodgingMail.mock.calls[0]![0]).toBe("guest@example.invalid");
  });

  it("does not re-arm an expired link, nor one for a stay starting today or earlier", async () => {
    // These stop at the first read: queue only that one.
    h.prisma.lodgingBooking.findUnique.mockResolvedValueOnce({ ...waiting, verifyExpiresAt: NOW });
    expect(await resendLodgingLink("b1", NOW)).toEqual({ sent: false, reason: "too_late" });
    h.prisma.lodgingBooking.findUnique.mockResolvedValueOnce({ ...waiting, checkIn: D("2027-03-01") });
    expect(await resendLodgingLink("b1", NOW)).toEqual({ sent: false, reason: "too_late" });
    expect(h.prisma.lodgingBooking.updateMany).not.toHaveBeenCalled();
  });

  it("does nothing for a request already confirmed or decided", async () => {
    h.prisma.lodgingBooking.findUnique.mockResolvedValueOnce({ ...waiting, status: "PENDING" });
    expect(await resendLodgingLink("b1", NOW)).toEqual({ sent: false, reason: "not_waiting" });
    expect(h.prisma.lodgingBooking.updateMany).not.toHaveBeenCalled();
    expect(h.sendLodgingMail).not.toHaveBeenCalled();
  });

  it("puts the old link back when the new mail is refused", async () => {
    given({ ...waiting, verifyTokenHash: "old-hash" });
    h.prisma.lodgingBooking.updateMany.mockResolvedValue({ count: 1 });
    h.sendLodgingMail.mockResolvedValueOnce({ sent: false, error: "quota" });
    expect(await resendLodgingLink("b1", NOW)).toEqual({ sent: false, reason: "failed" });
    const [rotate, restore] = h.prisma.lodgingBooking.updateMany.mock.calls.map((c) => c[0]);
    expect(restore!.where).toEqual({ id: "b1", status: "UNVERIFIED", verifyTokenHash: rotate!.data.verifyTokenHash });
    expect(restore!.data).toEqual({ verifyTokenHash: "old-hash", verifyExpiresAt: waiting.verifyExpiresAt });
  });

  it("keeps the old link alive when the new mail cannot even be built", async () => {
    h.prisma.lodgingBooking.findUnique.mockResolvedValueOnce(waiting).mockResolvedValueOnce(null);
    expect(await resendLodgingLink("b1", NOW)).toEqual({ sent: false, reason: "failed" });
    expect(h.prisma.lodgingBooking.updateMany).not.toHaveBeenCalled();
  });
});
