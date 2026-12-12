import { describe, it, expect } from "vitest";
import { czechHoliday, easterSunday } from "./czechHolidays";

// The days the admin's occupancy calendar marks as public holidays.

describe("Czech public holidays", () => {
  it("finds Easter Sunday, from which Good Friday and Easter Monday move", () => {
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
    expect(easterSunday(2028)).toBe("2028-04-16");
  });

  it("names the fixed and the moving holidays, in both languages", () => {
    expect(czechHoliday("2026-12-24", "cs")).toBe("Štědrý den");
    expect(czechHoliday("2027-01-01", "en")).toContain("New Year");
    expect(czechHoliday("2027-03-26", "cs")).toBe("Velký pátek");
    expect(czechHoliday("2027-03-29", "en")).toBe("Easter Monday");
    expect(czechHoliday("2027-09-28", "cs")).toBe("Den české státnosti");
  });

  it("an ordinary day — Easter Sunday itself included — is no holiday", () => {
    expect(czechHoliday("2026-12-23", "cs")).toBeNull();
    expect(czechHoliday("2027-03-28", "cs")).toBeNull();
  });
});
