import { describe, it, expect } from "vitest";
import { mealCard } from "./mealCard";

// The meal card the registration team serves food by.

describe("a person's meal card", () => {
  const days = [
    { id: "sun", date: "2027-01-10" },
    { id: "fri", date: "2027-01-08" },
    { id: "sat", date: "2027-01-09" },
  ];
  const meals = [
    { id: "f-d", eventDateId: "fri", mealType: "DINNER" },
    { id: "s-b", eventDateId: "sat", mealType: "BREAKFAST" },
    { id: "s-l", eventDateId: "sat", mealType: "LUNCH" },
    { id: "s-d", eventDateId: "sat", mealType: "DINNER" },
    { id: "n-b", eventDateId: "sun", mealType: "BREAKFAST" },
    { id: "n-l", eventDateId: "sun", mealType: "LUNCH" },
  ];

  it("lists the days in date order, whatever order they arrive in", () => {
    expect(mealCard(days, meals, []).map((d) => d.id)).toEqual(["fri", "sat", "sun"]);
  });

  it("marks exactly the ordered meals; a meal not served that day is not ordered", () => {
    const card = mealCard(days, meals, ["f-d", "s-b", "s-d", "n-l"]);
    expect(card.map((d) => d.ordered)).toEqual([
      { BREAKFAST: false, LUNCH: false, DINNER: true }, // Friday serves dinner only
      { BREAKFAST: true, LUNCH: false, DINNER: true },
      { BREAKFAST: false, LUNCH: true, DINNER: false }, // no dinner on Sunday at all
    ]);
  });
});
