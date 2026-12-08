// Parsing and formatting for the admin's own date and time fields.
//
// The browser's built-in date/time pickers follow the BROWSER's language, not the
// page's: an admin with an English browser got an American calendar (Sunday first,
// month/day/year, AM/PM) on the Czech admin. These helpers back the fields that
// replace them. Values stay in the forms' existing shapes — "YYYY-MM-DD",
// "HH:mm" and "YYYY-MM-DDTHH:mm" — so nothing downstream changes.
//
// Everything here works on calendar dates as plain numbers (UTC Date objects only
// for arithmetic), never on the machine's time zone.

export type DateLocale = 'cs' | 'en'

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

function isRealDate(y: number, m: number, d: number): boolean {
  if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1) return false
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate()
}

function toIso(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

export function splitIsoDate(iso: string): { y: number; m: number; d: number } | null {
  const match = ISO_DATE.exec(iso)
  if (!match) return null
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
  return isRealDate(y, m, d) ? { y, m, d } : null
}

// What the admin typed → "YYYY-MM-DD", or null when it is not a real date.
// Day first, as written in Czech ("8. 12. 2026", "8.12.2026", "8/12/2026",
// "8-12-2026"), or ISO ("2026-12-08").
export function parseDateText(text: string): string | null {
  const s = text.trim()
  if (ISO_DATE.test(s)) return splitIsoDate(s) ? s : null
  const match = /^(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{4})$/.exec(s)
  if (!match) return null
  const [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])]
  return isRealDate(y, m, d) ? toIso(y, m, d) : null
}

// "YYYY-MM-DD" → "8. 12. 2026" (cs) / "8/12/2026" (en). Anything else is
// returned unchanged, so a half-typed value is never lost.
export function formatIsoDate(iso: string, locale: DateLocale): string {
  const p = splitIsoDate(iso)
  if (!p) return iso
  return locale === 'cs' ? `${p.d}. ${p.m}. ${p.y}` : `${p.d}/${p.m}/${p.y}`
}

// What the admin typed → "HH:mm" (24-hour), or null. Accepts "14:00", "14.00",
// "9:05", "1400", "930" and a bare hour ("9" → "09:00").
export function parseTimeText(text: string): string | null {
  const s = text.trim()
  let h: number
  let min: number
  let match = /^(\d{1,2})\s*[:.]\s*(\d{2})$/.exec(s)
  if (match) {
    h = Number(match[1])
    min = Number(match[2])
  } else if ((match = /^(\d{3,4})$/.exec(s))) {
    h = Number(match[1]!.slice(0, -2))
    min = Number(match[1]!.slice(-2))
  } else if ((match = /^(\d{1,2})$/.exec(s))) {
    h = Number(match[1])
    min = 0
  } else {
    return null
  }
  if (h > 23 || min > 59) return null
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

// "YYYY-MM-DDTHH:mm" → "8. 12. 2026 14:00" (cs) / "8/12/2026 14:00" (en).
export function formatIsoDateTime(value: string, locale: DateLocale): string {
  const [date = '', time = ''] = value.split('T')
  return time ? `${formatIsoDate(date, locale)} ${time}` : formatIsoDate(date, locale)
}

export function addDaysIso(iso: string, days: number): string {
  const p = splitIsoDate(iso)
  if (!p) return iso
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d + days))
  return toIso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())
}

export function addMonths(year: number, month: number, delta: number): { year: number; month: number } {
  const i = year * 12 + (month - 1) + delta
  return { year: Math.floor(i / 12), month: (i % 12) + 1 }
}

// The days to draw for one month, in weeks that start on MONDAY (as in Czech),
// padded with the neighbouring months' days so every row has seven.
export function monthGrid(year: number, month: number): { iso: string; inMonth: boolean }[][] {
  const first = new Date(Date.UTC(year, month - 1, 1))
  const lead = (first.getUTCDay() + 6) % 7 // Monday = 0 … Sunday = 6
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const cells = Math.ceil((lead + daysInMonth) / 7) * 7
  const weeks: { iso: string; inMonth: boolean }[][] = []
  for (let i = 0; i < cells; i++) {
    const t = new Date(Date.UTC(year, month - 1, 1 - lead + i))
    if (i % 7 === 0) weeks.push([])
    weeks[weeks.length - 1]!.push({
      iso: toIso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()),
      inMonth: t.getUTCMonth() === month - 1,
    })
  }
  return weeks
}

// "prosinec 2026" / "December 2026".
export function monthTitle(year: number, month: number, locale: DateLocale): string {
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, 1)),
  )
}

// Short weekday names Monday → Sunday: "po út st čt pá so ne" / "Mon … Sun".
export function weekdayNames(locale: DateLocale, style: 'short' | 'long' = 'short'): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: style, timeZone: 'UTC' })
  // 2024-01-01 was a Monday.
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2024, 0, 1 + i))))
}

// The full spoken date for a day's button: "úterý 8. prosince 2026".
export function longDate(iso: string, locale: DateLocale): string {
  const p = splitIsoDate(iso)
  if (!p) return iso
  return new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(p.y, p.m - 1, p.d)))
}

export function isWithin(iso: string, min?: string, max?: string): boolean {
  return (!min || iso >= min) && (!max || iso <= max)
}
