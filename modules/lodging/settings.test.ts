import { describe, it, expect, vi, beforeEach } from "vitest";
import type { AdminContext } from "@/modules/auth";
import type { LodgingTypeInput } from "@/lib/validation/lodging";

// The admin set-up services against a mocked Prisma. What matters here: the
// centre scope, and that no write which shrinks capacity can take a live
// booking's place on a night from today on — decided after the centre lock.

const h = vi.hoisted(() => {
  const prisma = {
    center: { findUnique: vi.fn(), findMany: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn() },
    centerLodging: { upsert: vi.fn(), findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn() },
    lodgingUnitType: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    lodgingOccupancyPrice: { deleteMany: vi.fn() },
    lodgingClosure: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    lodgingBooking: { findMany: vi.fn() },
    lodgingNotifyOptOut: { findMany: vi.fn(), deleteMany: vi.fn(), upsert: vi.fn() },
    userCenter: { findMany: vi.fn(), findFirst: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  return { prisma, logAuditEvent: vi.fn() };
});

vi.mock("@/lib/db", () => ({ prisma: h.prisma }));
vi.mock("@/lib/audit", () => ({ logAuditEvent: h.logAuditEvent }));
vi.mock("@/lib/email/lodging", () => ({}));

import {
  addLodgingClosure,
  createLodgingType,
  getLodgingSettings,
  getOccupancyGrid,
  listLodgingCentres,
  LodgingRuleError,
  removeLodgingClosure,
  setLodgingNotify,
  setLodgingTypeActive,
  updateLodgingSettings,
  updateLodgingType,
} from "./settings";
import { LodgingForbiddenError } from "./index";

const NOW = new Date("2027-03-01T10:00:00Z"); // Prague today = 2027-03-01
const D = (s: string) => new Date(`${s}T00:00:00Z`);
const ME = "00000000-0000-0000-0000-000000000001";
const OTHER = "00000000-0000-0000-0000-000000000002";

const admin = (over: Partial<AdminContext> = {}): AdminContext => ({
  userId: ME,
  email: "a@example.invalid",
  role: "ADMIN",
  isOwner: false,
  centerIds: ["c1"],
  ip: null,
  ...over,
});

const dormRow = {
  id: "dorm",
  centerId: "c1",
  name_cs: "Dormitory",
  name_en: "Dormitory",
  sellMode: "PER_BED",
  quantity: 4,
  maxPersons: null,
  priceAdult: 300,
  priceChild: 150,
  isActive: true,
  occupancyPrices: [],
  bookingItems: [],
};
const cabinRow = {
  id: "cabin",
  centerId: "c1",
  name_cs: "Chatka",
  name_en: "Cabin",
  sellMode: "WHOLE_UNIT",
  quantity: 2,
  maxPersons: 4,
  priceAdult: null,
  priceChild: 200,
  isActive: true,
  occupancyPrices: [1, 2, 3, 4].map((a) => ({ adults: a, pricePerNight: 800 + a * 100 })),
  bookingItems: [],
};

const hold = (over: Record<string, unknown> = {}) => ({
  status: "CONFIRMED",
  holdExpiresAt: null,
  deletedAt: null,
  checkIn: D("2027-03-10"),
  checkOut: D("2027-03-12"),
  items: [{ unitTypeId: "dorm", adults: 3, children: 0 }],
  ...over,
});

const dormInput = (over: Partial<LodgingTypeInput> = {}): LodgingTypeInput => ({
  name_cs: "Dormitory",
  name_en: "Dormitory",
  sellMode: "PER_BED",
  quantity: 4,
  maxPersons: null,
  priceAdult: 300,
  priceChild: 150,
  occupancyPrices: [],
  ...over,
});

function givenCentreState(holds: unknown[] = [], types: unknown[] = [dormRow, cabinRow], closures: unknown[] = []) {
  h.prisma.centerLodging.findUnique.mockResolvedValue({ enabled: true, maxNights: 14, center: { isActive: true } });
  h.prisma.lodgingUnitType.findMany.mockResolvedValue(types);
  h.prisma.lodgingClosure.findMany.mockResolvedValue(closures);
  h.prisma.lodgingBooking.findMany.mockResolvedValue(holds);
}

const firstCall = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0] ?? -1;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  h.prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(h.prisma));
  h.prisma.$queryRaw.mockResolvedValue([{ centerId: "c1" }]);
  h.prisma.center.findUnique.mockResolvedValue({ id: "c1", name_cs: "C", name_en: "C", isActive: true });
  h.prisma.center.findUniqueOrThrow.mockResolvedValue({ paymentAccount: null });
  h.prisma.centerLodging.upsert.mockResolvedValue({});
  h.prisma.centerLodging.findUniqueOrThrow.mockResolvedValue({ enabled: false, maxNights: 14 });
  h.prisma.lodgingUnitType.findUnique.mockResolvedValue({ centerId: "c1", quantity: 4 });
  h.prisma.lodgingClosure.create.mockResolvedValue({ id: "cl1" });
  h.prisma.lodgingUnitType.create.mockResolvedValue({ id: "new" });
  h.prisma.lodgingUnitType.count.mockResolvedValue(2);
  givenCentreState();
});

describe("centre scope", () => {
  it("an ADMIN of another centre can change nothing here", async () => {
    const other = admin({ centerIds: ["c2"] });
    await expect(updateLodgingSettings("c1", { enabled: false, maxNights: 14 }, other)).rejects.toBeInstanceOf(LodgingForbiddenError);
    await expect(createLodgingType("c1", dormInput(), other)).rejects.toBeInstanceOf(LodgingForbiddenError);
    await expect(
      addLodgingClosure("c1", { unitTypeId: null, firstNight: "2027-04-01", lastNight: "2027-04-02", quantity: null }, other, NOW),
    ).rejects.toBeInstanceOf(LodgingForbiddenError);
    expect(h.prisma.centerLodging.update).not.toHaveBeenCalled();
    expect(h.prisma.lodgingUnitType.create).not.toHaveBeenCalled();
    expect(h.prisma.lodgingClosure.create).not.toHaveBeenCalled();
  });

  it("…nor read it, nor touch its types or closures through their own ids", async () => {
    const other = admin({ centerIds: ["c2"] });
    await expect(getLodgingSettings("c1", other)).rejects.toBeInstanceOf(LodgingForbiddenError);
    await expect(getOccupancyGrid("c1", "2027-03-01", 7, other)).rejects.toBeInstanceOf(LodgingForbiddenError);
    // The type and the closure belong to c1: their ids lead to c1's scope check.
    h.prisma.lodgingUnitType.findUnique.mockResolvedValue({ centerId: "c1" });
    await expect(updateLodgingType("dorm", dormInput(), other, NOW)).rejects.toBeInstanceOf(LodgingForbiddenError);
    await expect(setLodgingTypeActive("dorm", false, other, NOW)).rejects.toBeInstanceOf(LodgingForbiddenError);
    h.prisma.lodgingClosure.findUnique.mockResolvedValue({ centerId: "c1", deletedAt: null });
    await expect(removeLodgingClosure("cl1", other)).rejects.toBeInstanceOf(LodgingForbiddenError);
    expect(h.prisma.lodgingUnitType.update).not.toHaveBeenCalled();
    expect(h.prisma.lodgingClosure.updateMany).not.toHaveBeenCalled();
  });

  it("an ADMIN's list holds only his centres; a SUPER_ADMIN's all", async () => {
    h.prisma.center.findMany.mockResolvedValue([]);
    await listLodgingCentres(admin({ centerIds: ["c1", "c3"] }));
    expect(h.prisma.center.findMany.mock.calls[0]![0].where).toEqual({ isActive: true, id: { in: ["c1", "c3"] } });
    await listLodgingCentres(admin({ role: "SUPER_ADMIN", centerIds: [] }));
    expect(h.prisma.center.findMany.mock.calls[1]![0].where).toEqual({ isActive: true });
  });

  it("a SUPER_ADMIN may set up any centre", async () => {
    await expect(createLodgingType("c1", dormInput(), admin({ role: "SUPER_ADMIN", centerIds: [] }))).resolves.toEqual({ id: "new" });
  });
});

describe("the occupancy grid", () => {
  it("names who holds a place each night — only bookings that hold one — and every closure", async () => {
    const detail = (over: Record<string, unknown>) => ({
      id: "b1",
      bookingNumber: "927000001",
      status: "CONFIRMED",
      holdExpiresAt: null,
      deletedAt: null,
      checkIn: D("2027-03-02"),
      checkOut: D("2027-03-04"),
      items: [
        { unitTypeId: "dorm", adults: 2, children: 1 },
        { unitTypeId: "cabin", adults: 2, children: 0 },
      ],
      guests: [{ fullName: "Jana" }, { fullName: "Petr" }, { fullName: "Anička" }],
      ...over,
    });
    h.prisma.lodgingBooking.findMany.mockImplementation((args: { select?: { bookingNumber?: boolean } }) =>
      Promise.resolve(
        args.select?.bookingNumber
          ? [
              detail({}),
              // a waiting request whose hold has lapsed holds nothing: not listed
              detail({ id: "b2", bookingNumber: "927000002", status: "PENDING", holdExpiresAt: new Date(NOW.getTime() - 1) }),
            ]
          : [],
      ),
    );
    h.prisma.lodgingClosure.findMany.mockResolvedValue([
      { unitTypeId: null, fromNight: D("2027-03-05"), toNight: D("2027-03-07"), quantity: null, note: "Kurz", deletedAt: null },
    ]);
    const grid = await getOccupancyGrid("c1", "2027-03-01", 7, admin(), NOW);
    expect(grid.bookings).toEqual([
      {
        id: "b1",
        bookingNumber: "927000001",
        status: "CONFIRMED",
        firstGuest: "Jana",
        guests: 3,
        checkIn: "2027-03-02",
        checkOut: "2027-03-04",
        perType: { dorm: 3, cabin: 1 }, // beds by the bed, units for a whole unit
      },
    ]);
    // the stored end is exclusive; the grid names the last closed night
    expect(grid.closures).toEqual([
      { unitTypeId: null, firstNight: "2027-03-05", lastNight: "2027-03-06", quantity: null, note: "Kurz" },
    ]);
  });
});

describe("the centre's account", () => {
  it("is the centre's own: written to the centre when given, left alone when absent — and audited", async () => {
    await updateLodgingSettings("c1", { enabled: false, maxNights: 14, paymentAccount: "19-2000145399/0800" }, admin());
    expect(h.prisma.center.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { paymentAccount: "19-2000145399/0800" } });
    expect(h.logAuditEvent.mock.calls[0]![0].newData).toMatchObject({ paymentAccount: "19-2000145399/0800" });
    vi.clearAllMocks();
    h.prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(h.prisma));
    h.prisma.center.findUniqueOrThrow.mockResolvedValue({ paymentAccount: "19-2000145399/0800" });
    await updateLodgingSettings("c1", { enabled: false, maxNights: 14 }, admin());
    expect(h.prisma.center.update).not.toHaveBeenCalled();
  });
});

describe("the switch", () => {
  it("cannot be switched on without an active, fully priced type", async () => {
    h.prisma.lodgingUnitType.findMany.mockResolvedValue([{ ...cabinRow, occupancyPrices: cabinRow.occupancyPrices.slice(0, 2) }]);
    await expect(updateLodgingSettings("c1", { enabled: true, maxNights: 14 }, admin())).rejects.toMatchObject({
      code: "no_bookable_type",
    });
    expect(h.prisma.centerLodging.update).not.toHaveBeenCalled();
  });

  it("switches on with one, under the lock, and audits", async () => {
    await updateLodgingSettings("c1", { enabled: true, maxNights: 10, info_cs: " Klíče u vchodu " }, admin());
    expect(h.prisma.centerLodging.update).toHaveBeenCalledWith({
      where: { centerId: "c1" },
      data: { enabled: true, maxNights: 10, info_cs: "Klíče u vchodu", info_en: null },
    });
    expect(firstCall(h.prisma.lodgingUnitType.findMany)).toBeGreaterThan(firstCall(h.prisma.$queryRaw));
    expect(h.logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "lodging.settings" }));
  });

  it("saving the texts of a centre already on does not re-check its types", async () => {
    h.prisma.centerLodging.findUniqueOrThrow.mockResolvedValue({ enabled: true, maxNights: 14 });
    h.prisma.lodgingUnitType.findMany.mockResolvedValue([]);
    await updateLodgingSettings("c1", { enabled: true, maxNights: 14, info_cs: "Nový text" }, admin());
    expect(h.prisma.centerLodging.update).toHaveBeenCalled();
  });

  it("switching off is always allowed — existing bookings stay", async () => {
    await updateLodgingSettings("c1", { enabled: false, maxNights: 14 }, admin());
    expect(h.prisma.centerLodging.update).toHaveBeenCalled();
  });
});

describe("types", () => {
  it("stores no price that does not belong to the way the type is sold", async () => {
    await createLodgingType(
      "c1",
      {
        name_cs: "Chatka",
        name_en: "Cabin",
        sellMode: "WHOLE_UNIT",
        quantity: 2,
        maxPersons: 2,
        priceAdult: 999, // ignored for a whole unit
        priceChild: 200,
        occupancyPrices: [
          { adults: 1, pricePerNight: 900 },
          { adults: 2, pricePerNight: 1000 },
          { adults: 3, pricePerNight: 1100 }, // beyond maxPersons — dropped
        ],
      },
      admin(),
    );
    const data = h.prisma.lodgingUnitType.create.mock.calls[0]![0].data;
    expect(data.priceAdult).toBeNull();
    expect(data.occupancyPrices.createMany.data).toEqual([
      { adults: 1, pricePerNight: 900 },
      { adults: 2, pricePerNight: 1000 },
    ]);
  });

  it("the way of selling is locked once the type was booked", async () => {
    h.prisma.lodgingUnitType.findUniqueOrThrow.mockResolvedValue({ ...dormRow, bookingItems: [{ id: "i1" }] });
    await expect(
      updateLodgingType(
        "dorm",
        { ...dormInput(), sellMode: "WHOLE_UNIT", maxPersons: 1, priceAdult: null, occupancyPrices: [{ adults: 1, pricePerNight: 500 }] },
        admin(),
        NOW,
      ),
    ).rejects.toMatchObject({ code: "mode_locked" });
  });

  it("fewer beds than live bookings hold on a future night is refused, with the nights", async () => {
    h.prisma.lodgingUnitType.findUniqueOrThrow.mockResolvedValue(dormRow);
    givenCentreState([hold()]); // 3 of 4 beds held on 10–11 March
    const err = await updateLodgingType("dorm", dormInput({ quantity: 2 }), admin(), NOW).catch((e) => e);
    expect(err).toBeInstanceOf(LodgingRuleError);
    expect(err.code).toBe("capacity_in_use");
    expect(err.nights.map((n: { night: string }) => n.night)).toEqual(["2027-03-10", "2027-03-11"]);
    expect(h.prisma.lodgingUnitType.update).not.toHaveBeenCalled();
    // The bookings were read under the lock, from today on.
    expect(firstCall(h.prisma.lodgingBooking.findMany)).toBeGreaterThan(firstCall(h.prisma.$queryRaw));
    expect(h.prisma.lodgingBooking.findMany.mock.calls[0]![0].where.checkOut).toEqual({ gt: D("2027-03-01") });
  });

  it("as many beds as are held is fine; a lapsed request holds nothing", async () => {
    h.prisma.lodgingUnitType.findUniqueOrThrow.mockResolvedValue(dormRow);
    givenCentreState([hold(), hold({ status: "PENDING", holdExpiresAt: NOW, items: [{ unitTypeId: "dorm", adults: 1, children: 0 }] })]);
    await updateLodgingType("dorm", dormInput({ quantity: 3 }), admin(), NOW);
    expect(h.prisma.lodgingUnitType.update).toHaveBeenCalled();
  });

  it("a smaller unit than a live booking already fills is refused", async () => {
    h.prisma.lodgingUnitType.findUniqueOrThrow.mockResolvedValue(cabinRow);
    givenCentreState([hold({ items: [{ unitTypeId: "cabin", adults: 2, children: 2 }] })]);
    await expect(
      updateLodgingType(
        "cabin",
        {
          name_cs: "Chatka",
          name_en: "Cabin",
          sellMode: "WHOLE_UNIT",
          quantity: 2,
          maxPersons: 3,
          priceAdult: null,
          priceChild: 200,
          occupancyPrices: [1, 2, 3].map((a) => ({ adults: a, pricePerNight: 900 })),
        },
        admin(),
        NOW,
      ),
    ).rejects.toMatchObject({ code: "unit_too_small" });
  });

  it("taking a type out of the offer is refused while it is booked from today on", async () => {
    h.prisma.lodgingUnitType.findUniqueOrThrow.mockResolvedValue(dormRow);
    givenCentreState([hold()]);
    await expect(setLodgingTypeActive("dorm", false, admin(), NOW)).rejects.toMatchObject({ code: "capacity_in_use" });
    givenCentreState([]);
    await setLodgingTypeActive("dorm", false, admin(), NOW);
    expect(h.prisma.lodgingUnitType.update).toHaveBeenCalledWith({ where: { id: "dorm" }, data: { isActive: false } });
  });

  it("the last bookable type of a centre that is on cannot be withdrawn", async () => {
    h.prisma.lodgingUnitType.findUniqueOrThrow.mockResolvedValue(dormRow);
    h.prisma.centerLodging.findUniqueOrThrow.mockResolvedValue({ enabled: true });
    givenCentreState([]);
    // The only other active type has a gap in its price list.
    h.prisma.lodgingUnitType.findMany.mockResolvedValue([{ ...cabinRow, occupancyPrices: [] }]);
    await expect(setLodgingTypeActive("dorm", false, admin(), NOW)).rejects.toMatchObject({ code: "last_bookable_type" });
    // With the offer off, it can go.
    h.prisma.centerLodging.findUniqueOrThrow.mockResolvedValue({ enabled: false });
    h.prisma.lodgingUnitType.findMany.mockResolvedValue([dormRow, cabinRow]);
    await setLodgingTypeActive("dorm", false, admin(), NOW);
    expect(h.prisma.lodgingUnitType.update).toHaveBeenCalled();
    expect(firstCall(h.prisma.centerLodging.findUniqueOrThrow)).toBeGreaterThan(firstCall(h.prisma.$queryRaw));
  });

  it("a stay that began before today counts only from today on", async () => {
    // 3 of 4 beds held 27 Feb – 2 Mar; today is 1 Mar. Cutting to 2 beds is
    // refused for the nights still ahead (1 Mar), never for the past ones.
    h.prisma.lodgingUnitType.findUniqueOrThrow.mockResolvedValue(dormRow);
    givenCentreState([hold({ checkIn: D("2027-02-27"), checkOut: D("2027-03-02") })]);
    const err = await updateLodgingType("dorm", dormInput({ quantity: 2 }), admin(), NOW).catch((e) => e);
    expect(err.code).toBe("capacity_in_use");
    expect(err.nights.map((n: { night: string }) => n.night)).toEqual(["2027-03-01"]);
  });

  it("a stay entirely in the past is no obstacle to a closure over it", async () => {
    givenCentreState([hold({ checkIn: D("2027-02-20"), checkOut: D("2027-02-25") })]);
    await addLodgingClosure("c1", { unitTypeId: null, firstNight: "2027-02-20", lastNight: "2027-03-05", quantity: null }, admin(), NOW);
    expect(h.prisma.lodgingClosure.create).toHaveBeenCalled();
    expect(firstCall(h.prisma.lodgingBooking.findMany)).toBeGreaterThan(firstCall(h.prisma.$queryRaw));
  });

  it("a type goes back on offer only with a complete price list", async () => {
    h.prisma.lodgingUnitType.findUniqueOrThrow.mockResolvedValue({ ...cabinRow, isActive: false, occupancyPrices: [] });
    await expect(setLodgingTypeActive("cabin", true, admin(), NOW)).rejects.toMatchObject({ code: "price_list_incomplete" });
  });
});

describe("closed periods", () => {
  it("the admin's last night is inclusive; it is stored half-open", async () => {
    await addLodgingClosure("c1", { unitTypeId: "dorm", firstNight: "2027-04-01", lastNight: "2027-04-03", quantity: 2 }, admin(), NOW);
    expect(h.prisma.lodgingClosure.create.mock.calls[0]![0].data).toMatchObject({
      fromNight: D("2027-04-01"),
      toNight: D("2027-04-04"),
      quantity: 2,
    });
  });

  it("closing beds a live booking holds is refused; closing the free ones is fine", async () => {
    givenCentreState([hold()]); // 3 of 4 held on 10–11 March
    await expect(
      addLodgingClosure("c1", { unitTypeId: "dorm", firstNight: "2027-03-11", lastNight: "2027-03-11", quantity: 2 }, admin(), NOW),
    ).rejects.toMatchObject({ code: "capacity_in_use", nights: [expect.objectContaining({ night: "2027-03-11" })] });
    await addLodgingClosure("c1", { unitTypeId: "dorm", firstNight: "2027-03-11", lastNight: "2027-03-11", quantity: 1 }, admin(), NOW);
    expect(h.prisma.lodgingClosure.create).toHaveBeenCalledTimes(1);
  });

  it("closing the whole centre checks every type; a booking ending before it is no obstacle", async () => {
    givenCentreState([hold({ items: [{ unitTypeId: "cabin", adults: 1, children: 0 }] })]);
    await expect(
      addLodgingClosure("c1", { unitTypeId: null, firstNight: "2027-03-11", lastNight: "2027-03-15", quantity: null }, admin(), NOW),
    ).rejects.toMatchObject({ code: "capacity_in_use" });
    // The booking leaves on the 12th: closing from the 12th takes nobody's place.
    await addLodgingClosure("c1", { unitTypeId: null, firstNight: "2027-03-12", lastNight: "2027-03-15", quantity: null }, admin(), NOW);
    expect(h.prisma.lodgingClosure.create).toHaveBeenCalledTimes(1);
  });

  it("refuses a period wholly in the past, more than the type has, and another centre's type", async () => {
    await expect(
      addLodgingClosure("c1", { unitTypeId: null, firstNight: "2027-02-01", lastNight: "2027-02-28", quantity: null }, admin(), NOW),
    ).rejects.toMatchObject({ code: "closure_in_past" });
    await expect(
      addLodgingClosure("c1", { unitTypeId: "dorm", firstNight: "2027-04-01", lastNight: "2027-04-01", quantity: 5 }, admin(), NOW),
    ).rejects.toMatchObject({ code: "closure_too_large" });
    h.prisma.lodgingUnitType.findUnique.mockResolvedValue({ centerId: "c2", quantity: 4 });
    await expect(
      addLodgingClosure("c1", { unitTypeId: "x", firstNight: "2027-04-01", lastNight: "2027-04-01", quantity: null }, admin(), NOW),
    ).rejects.toMatchObject({ code: "type_of_other_centre" });
  });

  it("re-opening is a soft delete within the admin's own centre", async () => {
    h.prisma.lodgingClosure.findUnique.mockResolvedValue({ centerId: "c2", deletedAt: null });
    await expect(removeLodgingClosure("cl1", admin())).rejects.toBeInstanceOf(LodgingForbiddenError);
    h.prisma.lodgingClosure.findUnique.mockResolvedValue({ centerId: "c1", deletedAt: null });
    h.prisma.lodgingClosure.updateMany.mockResolvedValue({ count: 1 });
    await removeLodgingClosure("cl1", admin());
    expect(h.prisma.lodgingClosure.updateMany).toHaveBeenCalledWith({
      where: { id: "cl1", deletedAt: null },
      data: { deletedAt: NOW },
    });
    expect(h.logAuditEvent).toHaveBeenCalledTimes(1);
    // A second, simultaneous click changes and audits nothing.
    h.prisma.lodgingClosure.updateMany.mockResolvedValue({ count: 0 });
    await removeLodgingClosure("cl1", admin());
    expect(h.logAuditEvent).toHaveBeenCalledTimes(1);
  });
});

describe("new-request e-mails", () => {
  beforeEach(() => h.prisma.userCenter.findFirst.mockResolvedValue({ id: "uc" }));

  it("an admin switches them for himself, not for a colleague", async () => {
    await setLodgingNotify("c1", { userId: ME, receive: false }, admin());
    expect(h.prisma.lodgingNotifyOptOut.upsert).toHaveBeenCalled();
    await expect(setLodgingNotify("c1", { userId: OTHER, receive: false }, admin())).rejects.toBeInstanceOf(LodgingForbiddenError);
  });

  it("a super-admin may switch anyone's; switching on removes the opt-out", async () => {
    await setLodgingNotify("c1", { userId: OTHER, receive: true }, admin({ role: "SUPER_ADMIN", centerIds: [] }));
    expect(h.prisma.lodgingNotifyOptOut.deleteMany).toHaveBeenCalledWith({ where: { centerId: "c1", userId: OTHER } });
  });

  it("only a current ADMIN of the centre can be a recipient", async () => {
    h.prisma.userCenter.findFirst.mockResolvedValue(null);
    await expect(setLodgingNotify("c1", { userId: ME, receive: false }, admin())).rejects.toMatchObject({
      code: "not_an_admin_of_centre",
    });
  });
});
