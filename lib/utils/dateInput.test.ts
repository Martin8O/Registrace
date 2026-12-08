import { describe, expect, it } from 'vitest'
import {
  addDaysIso,
  addMonths,
  formatIsoDate,
  formatIsoDateTime,
  longDate,
  monthGrid,
  monthTitle,
  parseDateText,
  parseTimeText,
  weekdayNames,
} from './dateInput'

describe('parseDateText', () => {
  it('reads a Czech date, day first, in every usual spelling', () => {
    for (const text of ['8. 12. 2026', '8.12.2026', ' 08.12.2026 ', '8/12/2026', '8-12-2026', '2026-12-08']) {
      expect(parseDateText(text)).toBe('2026-12-08')
    }
  })

  it('refuses what is not a real date instead of rolling it over', () => {
    for (const text of ['31. 2. 2026', '29. 2. 2026', '0. 1. 2026', '1. 13. 2026', '12/8', '2026-02-30', 'zítra', '']) {
      expect(parseDateText(text)).toBeNull()
    }
    expect(parseDateText('29. 2. 2028')).toBe('2028-02-29')
  })
})

describe('parseTimeText', () => {
  it('reads 24-hour times, with or without the colon', () => {
    expect(parseTimeText('14:00')).toBe('14:00')
    expect(parseTimeText('9:05')).toBe('09:05')
    expect(parseTimeText('14.30')).toBe('14:30')
    expect(parseTimeText('1400')).toBe('14:00')
    expect(parseTimeText('930')).toBe('09:30')
    expect(parseTimeText('9')).toBe('09:00')
    expect(parseTimeText('0:00')).toBe('00:00')
  })

  it('refuses AM/PM and out-of-range times', () => {
    for (const text of ['2:00 PM', '24:00', '12:60', '25', 'x', '']) expect(parseTimeText(text)).toBeNull()
  })
})

describe('formatting', () => {
  it('writes dates the Czech way and leaves a non-date alone', () => {
    expect(formatIsoDate('2026-12-08', 'cs')).toBe('8. 12. 2026')
    expect(formatIsoDate('2026-12-08', 'en')).toBe('8/12/2026')
    expect(formatIsoDate('', 'cs')).toBe('')
    expect(formatIsoDateTime('2026-09-18T14:00', 'cs')).toBe('18. 9. 2026 14:00')
  })

  it('names months and weekdays in the page language, weeks from Monday', () => {
    expect(monthTitle(2026, 12, 'cs')).toBe('prosinec 2026')
    expect(weekdayNames('cs')).toEqual(['po', 'út', 'st', 'čt', 'pá', 'so', 'ne'])
    expect(weekdayNames('en')[0]).toBe('Mon')
    expect(longDate('2026-12-08', 'cs')).toBe('úterý 8. prosince 2026')
  })
})

describe('monthGrid', () => {
  it('starts every week on Monday and pads with the neighbouring months', () => {
    // 1 December 2026 is a Tuesday.
    const weeks = monthGrid(2026, 12)
    expect(weeks[0]![0]).toEqual({ iso: '2026-11-30', inMonth: false })
    expect(weeks[0]![1]).toEqual({ iso: '2026-12-01', inMonth: true })
    expect(weeks.every((w) => w.length === 7)).toBe(true)
    expect(weeks.at(-1)!.at(-1)).toEqual({ iso: '2027-01-03', inMonth: false })
  })

  it('needs no padding for a month that starts on Monday', () => {
    expect(monthGrid(2026, 6)[0]![0]).toEqual({ iso: '2026-06-01', inMonth: true })
  })
})

describe('date arithmetic', () => {
  it('crosses months and years', () => {
    expect(addDaysIso('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDaysIso('2026-03-01', -1)).toBe('2026-02-28')
    expect(addMonths(2026, 12, 1)).toEqual({ year: 2027, month: 1 })
    expect(addMonths(2026, 1, -1)).toEqual({ year: 2025, month: 12 })
  })
})
