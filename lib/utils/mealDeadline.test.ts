import { describe, it, expect } from 'vitest'
import { dayMealDeadline, isMealDayClosed, isoDayMinus, mealDeadlineConfigOf, withMealDeadlines } from './mealDeadline'
import { pragueLocalToUtc } from './pragueTime'

const base = { single: null, daysBefore: null, time: null }

describe('dayMealDeadline', () => {
  it('SINGLE: every day shares the event deadline', () => {
    const single = new Date('2026-11-10T13:00:00.000Z')
    const cfg = { ...base, mode: 'SINGLE' as const, single }
    expect(dayMealDeadline(cfg, { date: '2026-11-13', mealDeadline: null })).toEqual(single)
    expect(dayMealDeadline(cfg, { date: '2026-11-14', mealDeadline: new Date() })).toEqual(single)
  })

  it('a row read without a mode resolves as SINGLE (every pre-M63 event)', () => {
    const single = new Date('2026-11-10T13:00:00.000Z')
    const cfg = mealDeadlineConfigOf({ mealRegistrationDeadline: single })
    expect(dayMealDeadline(cfg, { date: '2026-11-13', mealDeadline: null })).toEqual(single)
  })

  it("PER_DAY: each day's own value; an empty day has none", () => {
    const cfg = { ...base, mode: 'PER_DAY' as const, single: new Date('2020-01-01') }
    const own = new Date('2026-11-12T13:00:00.000Z')
    expect(dayMealDeadline(cfg, { date: '2026-11-13', mealDeadline: own })).toEqual(own)
    expect(dayMealDeadline(cfg, { date: '2026-11-14', mealDeadline: null })).toBeNull()
  })

  it('RELATIVE: N days before at a Prague wall-clock time, summer and winter alike', () => {
    const cfg = { ...base, mode: 'RELATIVE' as const, daysBefore: 2, time: '14:00' }
    // summer time (UTC+2): 14:00 Prague = 12:00 UTC
    expect(dayMealDeadline(cfg, { date: '2026-07-10', mealDeadline: null })?.toISOString()).toBe('2026-07-08T12:00:00.000Z')
    // winter time (UTC+1): 14:00 Prague = 13:00 UTC; crosses a month boundary
    expect(dayMealDeadline(cfg, { date: '2026-12-01', mealDeadline: null })?.toISOString()).toBe('2026-11-29T13:00:00.000Z')
    // stored UTC-midnight Date works the same as the ISO day
    expect(dayMealDeadline(cfg, { date: new Date('2026-12-01T00:00:00.000Z'), mealDeadline: null })?.toISOString()).toBe('2026-11-29T13:00:00.000Z')
  })

  it('RELATIVE: 0 days = the same day', () => {
    const cfg = { ...base, mode: 'RELATIVE' as const, daysBefore: 0, time: '09:30' }
    expect(dayMealDeadline(cfg, { date: '2026-11-13', mealDeadline: null })?.toISOString()).toBe('2026-11-13T08:30:00.000Z')
  })

  it('RELATIVE: exact inside the hour around both DST switches', () => {
    const cfg = (time: string) => ({ ...base, mode: 'RELATIVE' as const, daysBefore: 0, time })
    // 25 Oct 2026, clocks go back at 03:00 CEST: 01:30 is still CEST (UTC+2)
    expect(dayMealDeadline(cfg('01:30'), { date: '2026-10-25', mealDeadline: null })?.toISOString()).toBe('2026-10-24T23:30:00.000Z')
    // 29 Mar 2026, clocks go forward at 02:00 CET: 03:30 is CEST (UTC+2)
    expect(dayMealDeadline(cfg('03:30'), { date: '2026-03-29', mealDeadline: null })?.toISOString()).toBe('2026-03-29T01:30:00.000Z')
    // and 01:30 that morning is still CET (UTC+1)
    expect(dayMealDeadline(cfg('01:30'), { date: '2026-03-29', mealDeadline: null })?.toISOString()).toBe('2026-03-29T00:30:00.000Z')
  })

  it('RELATIVE without its number or time has no deadline', () => {
    expect(dayMealDeadline({ ...base, mode: 'RELATIVE', daysBefore: 2 }, { date: '2026-11-13', mealDeadline: null })).toBeNull()
    expect(dayMealDeadline({ ...base, mode: 'RELATIVE', time: '14:00' }, { date: '2026-11-13', mealDeadline: null })).toBeNull()
  })
})

describe('helpers', () => {
  it('isoDayMinus crosses months and years', () => {
    expect(isoDayMinus('2027-01-01', 2)).toBe('2026-12-30')
  })
  it('isMealDayClosed', () => {
    expect(isMealDayClosed(null, Date.now())).toBe(false)
    expect(isMealDayClosed('2020-01-01T00:00:00.000Z')).toBe(true)
    expect(isMealDayClosed('2099-01-01T00:00:00.000Z')).toBe(false)
  })
  it('withMealDeadlines stamps every day with its resolved ISO deadline', () => {
    const out = withMealDeadlines({ ...base, mode: 'RELATIVE', daysBefore: 1, time: '18:00' }, [
      { id: 'a', date: '2026-11-13', mealDeadline: null },
    ])
    expect(out).toEqual([{ id: 'a', date: '2026-11-13', mealDeadline: '2026-11-12T17:00:00.000Z' }])
  })
  it('pragueLocalToUtc keeps the single deadline exactly where it was (Kolíňáci 23:59)', () => {
    expect(pragueLocalToUtc('2026-09-16T23:59')?.toISOString()).toBe('2026-09-16T21:59:00.000Z')
  })
})
