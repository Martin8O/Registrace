// One person's meal card (the registration overview): the event's days in date
// order, and for each day whether breakfast, lunch and dinner were ordered.
// A meal the event does not serve that day counts as not ordered — the card
// shows it crossed out, the same as one the person left out.

export const MEAL_ROWS = ["BREAKFAST", "LUNCH", "DINNER"] as const;
export type MealRow = (typeof MEAL_ROWS)[number];

export type MealCardDay = { id: string; date: string; ordered: Record<MealRow, boolean> };

export function mealCard(
  days: { id: string; date: string }[],
  meals: { id: string; eventDateId: string; mealType: string }[],
  orderedMealIds: readonly string[],
): MealCardDay[] {
  const ordered = new Set(orderedMealIds);
  return [...days]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => {
      const has = (row: MealRow) =>
        meals.some((m) => m.eventDateId === d.id && m.mealType === row && ordered.has(m.id));
      return { id: d.id, date: d.date, ordered: { BREAKFAST: has("BREAKFAST"), LUNCH: has("LUNCH"), DINNER: has("DINNER") } };
    });
}
