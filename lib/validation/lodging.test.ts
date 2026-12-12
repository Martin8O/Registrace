import { describe, it, expect } from "vitest";
import { lodgingClosureSchema, lodgingSettingsSchema, lodgingTypeSchema } from "./lodging";

describe("lodging admin validation", () => {
  const closure = { unitTypeId: null, firstNight: "2027-04-01", lastNight: "2027-04-03", quantity: null };

  it("takes only real days between 2000 and 2099", () => {
    expect(lodgingClosureSchema.safeParse(closure).success).toBe(true);
    // The day after 31.12.9999 is no four-digit year: such a closure would close nothing.
    expect(lodgingClosureSchema.safeParse({ ...closure, lastNight: "9999-12-31" }).success).toBe(false);
    expect(lodgingClosureSchema.safeParse({ ...closure, lastNight: "2027-13-01" }).success).toBe(false);
    expect(lodgingClosureSchema.safeParse({ ...closure, lastNight: "2027-02-30" }).success).toBe(false);
  });

  it("a closure ends no earlier than it starts, and only a type can be closed in part", () => {
    expect(lodgingClosureSchema.safeParse({ ...closure, lastNight: "2027-03-31" }).success).toBe(false);
    expect(lodgingClosureSchema.safeParse({ ...closure, quantity: 2 }).success).toBe(false);
    expect(lodgingClosureSchema.safeParse({ ...closure, unitTypeId: "dorm", quantity: 2 }).success).toBe(true);
  });

  it("a whole unit needs a price for every number of adults up to its size", () => {
    const cabin = {
      name_cs: "Chatka",
      name_en: "Cabin",
      sellMode: "WHOLE_UNIT" as const,
      quantity: 2,
      maxPersons: 3,
      priceAdult: null,
      priceChild: 200,
      occupancyPrices: [1, 2, 3].map((a) => ({ adults: a, pricePerNight: 900 })),
    };
    expect(lodgingTypeSchema.safeParse(cabin).success).toBe(true);
    expect(lodgingTypeSchema.safeParse({ ...cabin, occupancyPrices: cabin.occupancyPrices.slice(0, 2) }).success).toBe(false);
    expect(lodgingTypeSchema.safeParse({ ...cabin, sellMode: "PER_BED" }).success).toBe(false); // no adult price
  });

  it("the centre's account: checked by mod 11, stored canonical, null for none, absent kept", () => {
    const base = { enabled: true, maxNights: 14 };
    expect(lodgingSettingsSchema.parse({ ...base, paymentAccount: " 000019-2000145399 / 0800 " }).paymentAccount).toBe("19-2000145399/0800");
    expect(lodgingSettingsSchema.safeParse({ ...base, paymentAccount: "19-2000145398/0800" }).success).toBe(false);
    expect(lodgingSettingsSchema.parse({ ...base, paymentAccount: null }).paymentAccount).toBeNull();
    expect(lodgingSettingsSchema.parse(base).paymentAccount).toBeUndefined();
  });
});
