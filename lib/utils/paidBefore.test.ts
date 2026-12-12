import { describe, it, expect } from "vitest";
import { receivedBefore } from "./paidBefore";

const move = (from: string, to: string, oldTotal?: number, newTotal?: number) => ({
  oldData: { status: from, totalPrice: oldTotal },
  newData: { status: to, totalPrice: newTotal },
});

describe("receivedBefore — what an unpaid registration has already paid", () => {
  it("is nothing without history", () => {
    expect(receivedBefore([])).toBe(0);
  });

  it("is the old price when a price change took the paid mark off", () => {
    expect(receivedBefore([move("REGISTERED", "PAID"), move("PAID", "REGISTERED", 2000, 2600)])).toBe(2000);
  });

  it("is nothing when an admin undid the mark", () => {
    expect(receivedBefore([move("REGISTERED", "PAID"), move("PAID", "REGISTERED")])).toBe(0);
    expect(receivedBefore([move("REGISTERED", "PAID"), move("PAID", "REGISTERED", 2000, 2000)])).toBe(0);
  });

  it("is nothing when the admin took the mark off themselves in the same save as a price change", () => {
    const row = move("PAID", "REGISTERED", 2000, 2300);
    expect(receivedBefore([{ ...row, newData: { ...row.newData, paidUndone: true } }])).toBe(0);
  });

  it("keeps the first payment when marking the difference was undone", () => {
    const rows = [move("PAID", "REGISTERED", 2000, 2600), move("REGISTERED", "PAID"), move("PAID", "REGISTERED")];
    expect(receivedBefore(rows)).toBe(2000);
  });

  it("is the latest paid total after the difference was paid and the price moved again", () => {
    const rows = [move("PAID", "REGISTERED", 2000, 2600), move("REGISTERED", "PAID"), move("PAID", "REGISTERED", 2600, 3000)];
    expect(receivedBefore(rows)).toBe(2600);
  });

  it("ignores edits that stay unpaid, and resets on cancelling", () => {
    const paid = move("PAID", "REGISTERED", 2000, 2600);
    expect(receivedBefore([paid, move("REGISTERED", "REGISTERED", 2600, 2700)])).toBe(2000);
    expect(receivedBefore([paid, move("REGISTERED", "PAID"), move("PAID", "CANCELLED", 2600, 2600)])).toBe(0);
    expect(receivedBefore([paid, move("REGISTERED", "CANCELLED"), move("CANCELLED", "REGISTERED")])).toBe(0);
  });
});
