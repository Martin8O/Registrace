// The "help in the kitchen" offer (M63b): per participant and per meal slot, two
// independent ticks — "I'll help prepare" (PREP) and "I'll cook" (COOK). It never
// changes a price and is never derived from what the person ordered: someone may
// cook a dinner they do not eat. Pure and client-safe.

export type MealHelpKindValue = 'PREP' | 'COOK'

export type MealHelpIds = { helpPrepMealIds: string[]; cookMealIds: string[] }

/**
 * The offers that may be stored: only slots in `allowed` (this event's open
 * meals inside the participant's stay), each at most once, in the order sent.
 * An event that does not offer help keeps nothing.
 */
export function sanitizeMealHelp(
  input: Partial<MealHelpIds>,
  allowed: ReadonlySet<string>,
  offered: boolean,
): MealHelpIds {
  const keep = (ids: readonly string[] | undefined) =>
    offered ? [...new Set(ids ?? [])].filter((id) => allowed.has(id)) : []
  return { helpPrepMealIds: keep(input.helpPrepMealIds), cookMealIds: keep(input.cookMealIds) }
}

/** The rows to write for one participant. */
export function mealHelpRows(ids: MealHelpIds): { eventMealId: string; kind: MealHelpKindValue }[] {
  return [
    ...ids.helpPrepMealIds.map((eventMealId) => ({ eventMealId, kind: 'PREP' as const })),
    ...ids.cookMealIds.map((eventMealId) => ({ eventMealId, kind: 'COOK' as const })),
  ]
}

/** Stored rows back into the two id lists the forms work with. */
export function mealHelpIdsOf(rows: readonly { eventMealId: string; kind: string }[]): MealHelpIds {
  return {
    helpPrepMealIds: rows.filter((r) => r.kind === 'PREP').map((r) => r.eventMealId),
    cookMealIds: rows.filter((r) => r.kind === 'COOK').map((r) => r.eventMealId),
  }
}
