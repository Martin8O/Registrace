import { describe, it, expect } from "vitest";
import {
  addDays,
  bookingNumber,
  bookingWindow,
  checkGuestStay,
  checkItems,
  fromDbDate,
  holdsCapacity,
  LodgingPriceMissingError,
  nightsOf,
  occupancy,
  pragueDate,
  priceBooking,
  priceListGap,
  shortages,
  toDbDate,
  type HoldInput,
  type UnitTypeInput,
  loadableEnd,
} from "./engine";

const dorm: UnitTypeInput = {
  id: "dorm",
  sellMode: "PER_BED",
  quantity: 8,
  maxPersons: null,
  priceAdult: 300,
  priceChild: 150,
  isActive: true,
  occupancyPrices: [],
};
const cabin: UnitTypeInput = {
  id: "cabin",
  sellMode: "WHOLE_UNIT",
  quantity: 3,
  maxPersons: 4,
  priceAdult: null,
  priceChild: 200,
  isActive: true,
  occupancyPrices: [
    { adults: 1, pricePerNight: 900 },
    { adults: 2, pricePerNight: 1200 },
    { adults: 3, pricePerNight: 1500 },
    { adults: 4, pricePerNight: 1700 },
  ],
};
const types = new Map([dorm, cabin].map((t) => [t.id, t]));
const NOW = new Date("2027-03-01T10:00:00Z");
const adult = { ageCategory: "AGE_15_PLUS" as const };
const child = { ageCategory: "AGE_4_7" as const };

const hold = (over: Partial<HoldInput>): HoldInput => ({
  status: "CONFIRMED",
  holdExpiresAt: null,
  deletedAt: null,
  checkIn: "2027-04-01",
  checkOut: "2027-04-03",
  items: [{ unitTypeId: "dorm", adults: 1, children: 0 }],
  ...over,
});

describe("calendar dates", () => {
  it("adds days across months, years and the DST switch", () => {
    expect(addDays("2027-01-31", 1)).toBe("2027-02-01");
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
    expect(addDays("2027-03-28", 1)).toBe("2027-03-29"); // spring-forward day
    expect(nightsOf("2027-10-30", "2027-11-01")).toEqual(["2027-10-30", "2027-10-31"]);
  });

  it("reads the Prague date, not the UTC one, around midnight", () => {
    // 23:30 UTC on 31 Dec is already 1 Jan in Prague (winter, +1).
    expect(pragueDate(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
    // 22:30 UTC on 30 Jun is 00:30 on 1 Jul in Prague (summer, +2).
    expect(pragueDate(new Date("2027-06-30T22:30:00Z"))).toBe("2027-07-01");
    expect(pragueDate(new Date("2027-06-30T21:30:00Z"))).toBe("2027-06-30");
  });

  it("carries DATE columns as UTC midnight both ways", () => {
    expect(toDbDate("2027-01-05").toISOString()).toBe("2027-01-05T00:00:00.000Z");
    expect(fromDbDate(new Date("2027-01-05T00:00:00Z"))).toBe("2027-01-05");
  });
});

describe("booking window (client rule)", () => {
  it("runs to the end of this year in January–June", () => {
    expect(bookingWindow("2027-01-01")).toEqual({ firstNight: "2027-01-02", lastNight: "2027-12-31" });
    expect(bookingWindow("2027-06-30").lastNight).toBe("2027-12-31");
  });
  it("runs to the end of next year from 1 July", () => {
    expect(bookingWindow("2027-07-01").lastNight).toBe("2028-12-31");
    expect(bookingWindow("2026-12-10").lastNight).toBe("2027-12-31");
  });
});

describe("guest stay", () => {
  const today = "2026-12-10";
  it("accepts from tomorrow, up to max nights", () => {
    expect(checkGuestStay("2026-12-11", "2026-12-25", today, 14)).toEqual({ ok: true, nights: 14 });
  });
  it("refuses today, reversed or empty ranges, and too long stays", () => {
    expect(checkGuestStay("2026-12-10", "2026-12-12", today, 14)).toEqual({ ok: false, problem: "too_early" });
    expect(checkGuestStay("2026-12-12", "2026-12-12", today, 14)).toEqual({ ok: false, problem: "order" });
    expect(checkGuestStay("2026-12-13", "2026-12-12", today, 14)).toEqual({ ok: false, problem: "order" });
    expect(checkGuestStay("2026-12-11", "2026-12-26", today, 14)).toEqual({ ok: false, problem: "too_long" });
    expect(checkGuestStay("2026-02-30", "2026-03-02", today, 14)).toEqual({ ok: false, problem: "invalid_date" });
  });
  it("allows the last night on 31 Dec of the window, not one past it", () => {
    expect(checkGuestStay("2027-12-30", "2028-01-01", today, 14).ok).toBe(true);
    expect(checkGuestStay("2027-12-31", "2028-01-02", today, 14)).toEqual({ ok: false, problem: "too_late" });
  });
});

describe("items against types and guests", () => {
  it("accepts a cabin for 2 adults + 1 child and a child's dorm bed", () => {
    expect(
      checkItems(
        [
          { unitTypeId: "cabin", adults: 2, children: 1 },
          { unitTypeId: "dorm", adults: 0, children: 1 },
        ],
        types,
        [adult, adult, child, child],
      ),
    ).toBeNull();
  });
  it("refuses a booking of children alone, even in dormitory beds", () => {
    expect(checkItems([{ unitTypeId: "dorm", adults: 0, children: 2 }], types, [child, child])).toBe("no_adult");
  });
  it("refuses a whole unit without an adult or over its size", () => {
    expect(checkItems([{ unitTypeId: "cabin", adults: 0, children: 2 }], types, [child, child])).toBe("no_adult_in_unit");
    expect(checkItems([{ unitTypeId: "cabin", adults: 3, children: 2 }], types, [adult, adult, adult, child, child])).toBe("over_unit_capacity");
  });
  it("refuses counts that do not match the guest list's ages", () => {
    expect(checkItems([{ unitTypeId: "dorm", adults: 2, children: 0 }], types, [adult, child])).toBe("guest_count_mismatch");
  });
  it("refuses unknown, inactive and empty items, and more than 10 guests", () => {
    expect(checkItems([{ unitTypeId: "x", adults: 1, children: 0 }], types, [adult])).toBe("unknown_type");
    const off = new Map(types).set("dorm", { ...dorm, isActive: false });
    expect(checkItems([{ unitTypeId: "dorm", adults: 1, children: 0 }], off, [adult])).toBe("inactive_type");
    expect(checkItems([{ unitTypeId: "dorm", adults: 0, children: 0 }], types, [adult])).toBe("empty");
    expect(checkItems([{ unitTypeId: "dorm", adults: 11, children: 0 }], types, Array(11).fill(adult))).toBe("too_many_guests");
  });
});

describe("price (variant C)", () => {
  it("prices dorm beds per adult and per child per night", () => {
    const p = priceBooking([{ unitTypeId: "dorm", adults: 2, children: 1 }], types, 3);
    expect(p.items[0]).toEqual({ pricePerNight: 750, totalPrice: 2250 });
    expect(p.totalPrice).toBe(2250);
  });
  it("prices a whole unit by its adults plus the child rate per child", () => {
    const p = priceBooking(
      [
        { unitTypeId: "cabin", adults: 2, children: 2 },
        { unitTypeId: "cabin", adults: 1, children: 0 },
      ],
      types,
      2,
    );
    expect(p.items).toEqual([
      { pricePerNight: 1600, totalPrice: 3200 },
      { pricePerNight: 900, totalPrice: 1800 },
    ]);
    expect(p.totalPrice).toBe(5000);
  });
  it("throws instead of pricing a gap as free", () => {
    const gappy = new Map(types).set("cabin", { ...cabin, occupancyPrices: cabin.occupancyPrices.slice(0, 1) });
    expect(() => priceBooking([{ unitTypeId: "cabin", adults: 2, children: 0 }], gappy, 1)).toThrow(LodgingPriceMissingError);
  });
  it("names the first gap in a price list", () => {
    expect(priceListGap(cabin)).toBeNull();
    expect(priceListGap(dorm)).toBeNull();
    expect(priceListGap({ ...cabin, occupancyPrices: cabin.occupancyPrices.filter((p) => p.adults !== 3) })).toBe("occupancy_3");
    expect(priceListGap({ ...dorm, priceAdult: null })).toBe("adult_price");
  });
});

describe("holds", () => {
  it("CONFIRMED holds; a PENDING holds until the instant it lapses", () => {
    expect(holdsCapacity({ status: "CONFIRMED", holdExpiresAt: null, deletedAt: null }, NOW)).toBe(true);
    const at = new Date(NOW.getTime());
    expect(holdsCapacity({ status: "PENDING", holdExpiresAt: new Date(NOW.getTime() + 1), deletedAt: null }, NOW)).toBe(true);
    expect(holdsCapacity({ status: "PENDING", holdExpiresAt: at, deletedAt: null }, NOW)).toBe(false);
  });
  it("nothing else holds: unverified, closed-out statuses, deleted rows", () => {
    for (const status of ["UNVERIFIED", "REJECTED", "CANCELLED", "EXPIRED"] as const) {
      expect(holdsCapacity({ status, holdExpiresAt: new Date(NOW.getTime() + 1e9), deletedAt: null }, NOW)).toBe(false);
    }
    expect(holdsCapacity({ status: "CONFIRMED", holdExpiresAt: null, deletedAt: NOW }, NOW)).toBe(false);
  });
});

describe("occupancy and shortages", () => {
  const range = { from: "2027-04-01", to: "2027-04-04", types: [dorm, cabin], now: NOW };

  it("counts dorm beds per person and whole units per item, night by night", () => {
    const occ = occupancy({
      ...range,
      bookings: [
        hold({ items: [{ unitTypeId: "dorm", adults: 2, children: 1 }] }), // 1st–2nd
        hold({ checkIn: "2027-04-02", checkOut: "2027-04-04", items: [{ unitTypeId: "cabin", adults: 1, children: 3 }] }),
      ],
      closures: [],
    });
    expect(occ.get("dorm")!.get("2027-04-01")).toEqual({ capacity: 8, held: 3, closed: 0, free: 5 });
    expect(occ.get("dorm")!.get("2027-04-03")!.held).toBe(0); // checkOut night not slept
    expect(occ.get("cabin")!.get("2027-04-01")!.held).toBe(0);
    expect(occ.get("cabin")!.get("2027-04-02")!.held).toBe(1);
  });

  it("ignores lapsed and deleted holds", () => {
    const occ = occupancy({
      ...range,
      bookings: [
        hold({ status: "PENDING", holdExpiresAt: NOW }),
        hold({ deletedAt: NOW }),
      ],
      closures: [],
    });
    expect(occ.get("dorm")!.get("2027-04-01")!.held).toBe(0);
  });

  it("applies closures half-open, sums overlaps and caps them at the type's size", () => {
    const occ = occupancy({
      ...range,
      bookings: [],
      closures: [
        { unitTypeId: "dorm", fromNight: "2027-04-02", toNight: "2027-04-03", quantity: 5, deletedAt: null },
        { unitTypeId: "dorm", fromNight: "2027-04-02", toNight: "2027-04-04", quantity: 5, deletedAt: null },
        { unitTypeId: null, fromNight: "2027-04-01", toNight: "2027-04-02", quantity: null, deletedAt: null },
        { unitTypeId: "cabin", fromNight: "2027-04-03", toNight: "2027-04-04", quantity: null, deletedAt: NOW },
      ],
    });
    expect(occ.get("dorm")!.get("2027-04-01")!.free).toBe(0); // whole centre closed
    expect(occ.get("cabin")!.get("2027-04-01")!.free).toBe(0);
    expect(occ.get("cabin")!.get("2027-04-02")!.free).toBe(3); // its toNight is open again
    expect(occ.get("dorm")!.get("2027-04-02")!.closed).toBe(8); // 5 + 5 capped at 8
    expect(occ.get("dorm")!.get("2027-04-03")!.free).toBe(3);
    expect(occ.get("cabin")!.get("2027-04-03")!.free).toBe(3); // deleted closure ignored
  });

  it("reports every night and type a request falls short on", () => {
    const occ = occupancy({
      ...range,
      bookings: [hold({ items: [{ unitTypeId: "dorm", adults: 7, children: 0 }] })],
      closures: [],
    });
    const items = [{ unitTypeId: "dorm", adults: 2, children: 0 }];
    expect(shortages(items, types, "2027-04-01", "2027-04-04", occ)).toEqual([
      { unitTypeId: "dorm", night: "2027-04-01", requested: 2, free: 1 },
      { unitTypeId: "dorm", night: "2027-04-02", requested: 2, free: 1 },
    ]);
    expect(shortages(items, types, "2027-04-03", "2027-04-04", occ)).toEqual([]);
  });

  it("the last bed: one more than free never fits, exactly free fits", () => {
    const occ = occupancy({
      ...range,
      bookings: [hold({ items: [{ unitTypeId: "dorm", adults: 7, children: 0 }] })],
      closures: [],
    });
    expect(shortages([{ unitTypeId: "dorm", adults: 1, children: 0 }], types, "2027-04-01", "2027-04-02", occ)).toEqual([]);
    expect(shortages([{ unitTypeId: "dorm", adults: 1, children: 1 }], types, "2027-04-01", "2027-04-02", occ)).toHaveLength(1);
  });
});

describe("booking number", () => {
  it("is 9 + YY + six digits", () => {
    expect(bookingNumber(2027, 123)).toBe("927000123");
    expect(bookingNumber(2030, 1)).toBe("930000001");
  });
});

describe("loadableEnd — what an unchecked request may read", () => {
  it("cuts a range far beyond any stay and leaves a real one alone", () => {
    expect(loadableEnd("2027-03-01", "2027-03-04")).toBe("2027-03-04");
    expect(loadableEnd("2027-03-01", "2099-12-31")).toBe("2027-05-01");
  });
});
