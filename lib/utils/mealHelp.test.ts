import { describe, it, expect } from 'vitest'
import { mealHelpIdsOf, mealHelpRows, sanitizeMealHelp } from './mealHelp'

describe('sanitizeMealHelp', () => {
  const allowed = new Set(['m1', 'm2'])

  it('keeps only allowed slots, once each, in the order sent', () => {
    expect(
      sanitizeMealHelp({ helpPrepMealIds: ['m2', 'x', 'm2', 'm1'], cookMealIds: ['m1'] }, allowed, true),
    ).toEqual({ helpPrepMealIds: ['m2', 'm1'], cookMealIds: ['m1'] })
  })

  it('an event that does not offer help keeps nothing', () => {
    expect(sanitizeMealHelp({ helpPrepMealIds: ['m1'], cookMealIds: ['m2'] }, allowed, false)).toEqual({
      helpPrepMealIds: [],
      cookMealIds: [],
    })
  })

  it('absent lists are empty', () => {
    expect(sanitizeMealHelp({}, allowed, true)).toEqual({ helpPrepMealIds: [], cookMealIds: [] })
  })
})

describe('rows ↔ ids', () => {
  it('round-trips, the two kinds independent of each other', () => {
    const ids = { helpPrepMealIds: ['m1', 'm2'], cookMealIds: ['m2'] }
    const rows = mealHelpRows(ids)
    expect(rows).toEqual([
      { eventMealId: 'm1', kind: 'PREP' },
      { eventMealId: 'm2', kind: 'PREP' },
      { eventMealId: 'm2', kind: 'COOK' },
    ])
    expect(mealHelpIdsOf(rows)).toEqual(ids)
  })
})
