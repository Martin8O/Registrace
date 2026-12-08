import { describe, it, expect } from "vitest";
import { eventCreateWithRelationsSchema, eventUpdateSchema, MAX_EVENT_DAYS, MAX_PRICE_CZK } from "./events";

// The two independent tier sets an event offers (M40): one for participation /
// accommodation, one for meals. Both are optional — a payload that omits them
// leaves the column default of all three tiers, which is what every event offered
// before M40 — but a set that IS sent has to be usable.

const pricingRule = (pricingType: string) => ({
  ageCategory: "AGE_15_PLUS",
  pricingType,
  dailyRate: 100,
  nightRate: 50,
  morningArrivalDiscount: 0,
  afternoonArrivalDiscount: 0,
  eveningArrivalDiscount: 0,
  earlyDepartureDiscount: 0,
});

const mealRule = (pricingType: string) => ({
  mealType: "BREAKFAST",
  ageCategory: "AGE_15_PLUS",
  pricingType,
  price: 80,
});

const validCreate = {
  centerId: "c1",
  title_cs: "Akce",
  title_en: "Event",
  status: "DRAFT",
  startDate: "2026-05-01",
  endDate: "2026-05-03",
  dates: [{ date: "2026-05-01", label_cs: "Pá", label_en: "Fri", sortOrder: 0 }],
  pricingRules: [pricingRule("STANDARD")],
  mealPricingRules: [mealRule("STANDARD")],
  meals: [{ date: "2026-05-01", mealType: "BREAKFAST", price: 80, isClosed: false }],
};

const parse = (over: Record<string, unknown>) =>
  eventCreateWithRelationsSchema.safeParse({ ...validCreate, ...over });

describe("event pricing tier sets", () => {
  it("accepts a payload that omits both sets (pre-M40 shape → all three tiers)", () => {
    expect(parse({}).success).toBe(true);
  });

  it("accepts two different sets — the two are independent", () => {
    expect(
      parse({
        participationPricingTypes: ["STANDARD", "SURPLUS"],
        mealPricingTypes: ["STANDARD"],
        pricingRules: [pricingRule("STANDARD"), pricingRule("SURPLUS")],
      }).success,
    ).toBe(true);
  });

  it("rejects a set without STANDARD", () => {
    // STANDARD is the stored default for a participant's tier and the fallback in
    // several lookups, so an event that does not offer it is unrepresentable.
    expect(parse({ participationPricingTypes: ["SUPPORTED", "SURPLUS"] }).success).toBe(false);
    expect(parse({ mealPricingTypes: ["SUPPORTED"] }).success).toBe(false);
  });

  it("rejects an empty set", () => {
    expect(parse({ participationPricingTypes: [] }).success).toBe(false);
    expect(parse({ mealPricingTypes: [] }).success).toBe(false);
  });

  it("rejects a participation rule quoting a tier the event does not offer", () => {
    const result = parse({
      participationPricingTypes: ["STANDARD"],
      pricingRules: [pricingRule("STANDARD"), pricingRule("SURPLUS")],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["pricingRules", 1, "pricingType"]);
  });

  it("rejects a meal rule quoting a tier the event does not offer", () => {
    const result = parse({
      mealPricingTypes: ["STANDARD"],
      mealPricingRules: [mealRule("STANDARD"), mealRule("SUPPORTED")],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["mealPricingRules", 1, "pricingType"]);
  });

  it("checks each price list against its OWN set, not the other one", () => {
    // Meals tiered, room not: a surplus MEAL rule is fine even though the
    // participation set is STANDARD-only. Nothing crosses between the two.
    expect(
      parse({
        participationPricingTypes: ["STANDARD"],
        mealPricingTypes: ["STANDARD", "SURPLUS"],
        pricingRules: [pricingRule("STANDARD")],
        mealPricingRules: [mealRule("STANDARD"), mealRule("SURPLUS")],
      }).success,
    ).toBe(true);
  });

  it("applies the same rule to an update payload", () => {
    expect(
      eventUpdateSchema.safeParse({
        mealPricingTypes: ["STANDARD"],
        mealPricingRules: [mealRule("SUPPORTED")],
      }).success,
    ).toBe(false);
  });
});

// The event's contact phone is shown on the public page; free text such as
// "vladikuv telefon" used to be stored as if it were a number.
describe("event contact phone", () => {
  const withPhone = (contactPhone: string) =>
    eventCreateWithRelationsSchema.safeParse({ ...validCreate, contactPhone }).success;

  it("accepts the shapes live events use, and none at all", () => {
    expect(withPhone("+420 724 051 765")).toBe(true);
    expect(withPhone("777711083")).toBe(true);
    expect(withPhone("")).toBe(true);
    expect(eventCreateWithRelationsSchema.safeParse(validCreate).success).toBe(true);
  });

  it("rejects letters, other symbols and a number too short to dial", () => {
    expect(withPhone("vladikuv telefon")).toBe(false);
    expect(withPhone("+420 72x 051 765")).toBe(false);
    expect(withPhone("12345")).toBe(false);
    expect(withPhone("420+724051765")).toBe(false);
  });

  // Dashes, slashes and brackets are how Czech numbers are often written; refusing
  // them made an older event stored that way unsavable until the phone was retyped.
  it("accepts the separators Czech numbers are written with", () => {
    expect(withPhone("724-051-765")).toBe(true);
    expect(withPhone("777/123 456")).toBe(true);
    expect(withPhone("+420 (724) 051.765")).toBe(true);
    expect(withPhone("724-05")).toBe(false);
    expect(withPhone("724 051 765 (Jana)")).toBe(false);
    // Two numbers in the one field would be dialled as a single 18-digit one.
    expect(withPhone("724 051 765 / 603 123 456")).toBe(false);
  });

  it("holds on an update too", () => {
    expect(eventUpdateSchema.safeParse({ contactPhone: "vladikuv telefon" }).success).toBe(false);
    expect(eventUpdateSchema.safeParse({ contactPhone: "+420 724 051 765" }).success).toBe(true);
  });
});

describe("event contact phone, as pasted", () => {
  // A number copied from a web page or a document carries non-breaking spaces.
  it("accepts non-breaking spaces between the digits", () => {
    expect(eventUpdateSchema.safeParse({ contactPhone: "+420\u00a0724\u00a0051\u00a0765" }).success).toBe(true);
  });
});

// ─── Meal deadline modes (M63a) ───────────────────────────────────────────────
describe("meal deadline modes", () => {
  it("SINGLE without a mode keeps today's payloads valid", () => {
    expect(parse({ mealRegistrationDeadline: "2026-04-28T23:59" }).success).toBe(true);
  });

  it("RELATIVE needs both its days and its time", () => {
    expect(parse({ mealDeadlineMode: "RELATIVE", mealDeadlineDaysBefore: 2, mealDeadlineTime: "14:00" }).success).toBe(true);
    expect(parse({ mealDeadlineMode: "RELATIVE", mealDeadlineDaysBefore: 2 }).success).toBe(false);
    expect(parse({ mealDeadlineMode: "RELATIVE", mealDeadlineDaysBefore: 2, mealDeadlineTime: "" }).success).toBe(false);
    expect(parse({ mealDeadlineMode: "RELATIVE", mealDeadlineTime: "14:00" }).success).toBe(false);
    expect(parse({ mealDeadlineMode: "RELATIVE", mealDeadlineDaysBefore: 8, mealDeadlineTime: "14:00" }).success).toBe(false);
    expect(parse({ mealDeadlineMode: "RELATIVE", mealDeadlineDaysBefore: 2, mealDeadlineTime: "24:00" }).success).toBe(false);
  });

  it("an empty time box is fine while it is not used", () => {
    expect(parse({ mealDeadlineMode: "SINGLE", mealDeadlineTime: "" }).success).toBe(true);
  });

  it("a stale single value does not block the other modes", () => {
    // 2026-01-01 is far outside the single deadline's window.
    expect(
      parse({ mealDeadlineMode: "RELATIVE", mealDeadlineDaysBefore: 1, mealDeadlineTime: "10:00", mealRegistrationDeadline: "2026-01-01T10:00" }).success,
    ).toBe(true);
    expect(parse({ mealDeadlineMode: "SINGLE", mealRegistrationDeadline: "2026-01-01T10:00" }).success).toBe(false);
  });

  it("PER_DAY: each day's deadline between a week before the start and its own day", () => {
    const perDay = (entries: { date: string; deadline: string }[]) =>
      parse({ mealDeadlineMode: "PER_DAY", mealDeadlinesPerDay: entries }).success;
    expect(perDay([{ date: "2026-05-02", deadline: "2026-05-01T14:00" }])).toBe(true);
    expect(perDay([{ date: "2026-05-02", deadline: "2026-05-02T08:00" }])).toBe(true);
    expect(perDay([{ date: "2026-05-02", deadline: "2026-04-24T08:00" }])).toBe(true);
    expect(perDay([{ date: "2026-05-02", deadline: "2026-05-03T08:00" }])).toBe(false); // after its day
    expect(perDay([{ date: "2026-05-02", deadline: "2026-04-23T08:00" }])).toBe(false); // > a week before start
    expect(perDay([{ date: "2026-05-09", deadline: "2026-05-01T08:00" }])).toBe(false); // not an event day
    expect(
      perDay([
        { date: "2026-05-02", deadline: "2026-05-01T08:00" },
        { date: "2026-05-02", deadline: "2026-05-01T09:00" },
      ]),
    ).toBe(false); // the same day twice
  });
});

// ─── Door PINs (M63c) ─────────────────────────────────────────────────────────
describe("door PINs", () => {
  const pins = (entries: { date: string; pin: string }[]) => parse({ doorPinEnabled: true, doorPinsPerDay: entries });
  it("a keypad code per event day", () => {
    expect(pins([{ date: "2026-05-01", pin: " 1234# " }]).success).toBe(true);
    expect(pins([{ date: "2026-05-01", pin: "" }]).success).toBe(false);
    expect(pins([{ date: "2026-05-01", pin: "<script>" }]).success).toBe(false);
    expect(pins([{ date: "2026-05-09", pin: "1" }]).success).toBe(false); // not an event day
    expect(pins([{ date: "2026-05-01", pin: "1" }, { date: "2026-05-01", pin: "2" }]).success).toBe(false); // twice
  });
});

describe("the contact e-mail", () => {
  it("empty means none; anything else must be an address", () => {
    expect(parse({ contactEmail: "" }).success).toBe(true);
    expect(parse({ contactEmail: "info@example.cz" }).success).toBe(true);
    expect(parse({ contactEmail: "ne-e-mail" }).success).toBe(false);
  });
});

// M64: what the event charges — a day rate and/or its programme sessions.
describe("the pricing switches and programme sessions", () => {
  const day = (program: Record<string, unknown>) => [
    { date: "2026-05-01", label_cs: "Pá", label_en: "Fri", sortOrder: 0, ...program },
  ];

  it("leaves both switches optional — an older payload stays valid", () => {
    expect(parse({}).success).toBe(true);
  });

  it("takes a day's session prices, and null for a session not held", () => {
    const r = parse({ programEnabled: true, dates: day({ programMorningPrice: 100, programEveningPrice: null }) });
    expect(r.success).toBe(true);
  });

  it("refuses a programme that holds no session at all", () => {
    const r = parse({ programEnabled: true, dates: day({}) });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["programEnabled"]);
  });

  it("does not ask for a session while the programme is off", () => {
    expect(parse({ programEnabled: false, dates: day({}) }).success).toBe(true);
  });

  it("refuses a negative or fractional price", () => {
    expect(parse({ programEnabled: true, dates: day({ programMorningPrice: -1 }) }).success).toBe(false);
    expect(parse({ programEnabled: true, dates: day({ programMorningPrice: 99.5 }) }).success).toBe(false);
  });

  it("an update without dates does not trip the session rule", () => {
    expect(eventUpdateSchema.safeParse({ programEnabled: true }).success).toBe(true);
  });
});

// Every price an admin types has a ceiling, and an event has a longest length:
// without them a typo could overflow the 32-bit price columns and fail every
// registration for the event.
describe("price ceilings and the longest event", () => {
  const atMost = (n: number) => ({ ...pricingRule("STANDARD"), dailyRate: n });

  it("takes a price up to the ceiling and refuses one above it", () => {
    expect(parse({ pricingRules: [atMost(MAX_PRICE_CZK)] }).success).toBe(true);
    expect(parse({ pricingRules: [atMost(MAX_PRICE_CZK + 1)] }).success).toBe(false);
  });

  it("caps the night rate, every discount and both kinds of meal price", () => {
    for (const field of ["nightRate", "morningArrivalDiscount", "afternoonArrivalDiscount", "eveningArrivalDiscount", "earlyDepartureDiscount"]) {
      expect(parse({ pricingRules: [{ ...pricingRule("STANDARD"), [field]: MAX_PRICE_CZK + 1 }] }).success).toBe(false);
    }
    expect(parse({ mealPricingRules: [{ ...mealRule("STANDARD"), price: MAX_PRICE_CZK + 1 }] }).success).toBe(false);
    expect(
      parse({ meals: [{ date: "2026-05-01", mealType: "BREAKFAST", price: MAX_PRICE_CZK + 1, isClosed: false }] }).success,
    ).toBe(false);
    expect(
      parse({ programEnabled: true, dates: [{ date: "2026-05-01", label_cs: "Pá", label_en: "Fri", sortOrder: 0, programMorningPrice: MAX_PRICE_CZK + 1 }] }).success,
    ).toBe(false);
  });

  it("refuses more days than the longest event, on create and on update", () => {
    const days = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ date: `d${i}`, label_cs: "Den", label_en: "Day", sortOrder: i }));
    expect(parse({ dates: days(MAX_EVENT_DAYS) }).success).toBe(true);
    expect(parse({ dates: days(MAX_EVENT_DAYS + 1) }).success).toBe(false);
    expect(eventUpdateSchema.safeParse({ dates: days(MAX_EVENT_DAYS + 1) }).success).toBe(false);
  });
});
