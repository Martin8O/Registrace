// Short date range for public display: day.month, no leading zeros, no year —
// e.g. "5.9.–12.9." (dates are stored UTC; these are calendar-day labels). A
// one-day event is its single date, not "7.11.–7.11."
export function formatDateRangeShort(startDate: string, endDate: string): string {
  const fmt = (iso: string): string => {
    const [, month = '', day = ''] = iso.split('-')
    return `${Number(day)}.${Number(month)}.`
  }
  if (startDate === endDate) return fmt(startDate)
  return `${fmt(startDate)}–${fmt(endDate)}`
}

// Europe/Prague wall clock for the meal-ordering cut-off — "16. 9. 2026 23:59".
//
// The DTO carries the deadline as a UTC ISO string (invariant 11), and Kolíňáci
// stores 2026-09-16T21:59Z, which IS 23:59 in Prague. Printed in UTC that reads
// two hours early — on the one number whose whole purpose is a cut-off.
//
// Built from Intl parts by hand rather than from a locale's own datetime format,
// for the same reason formatDateRangeShort is: the public page shows one numeric
// style in both languages, and a locale-formatted string would silently change
// shape (and separator) between cs and en.
//
// ONE formatter, deliberately: this string is rendered twice — under the contact
// block on the event page and inside the link-preview description — and two
// renderings of one deadline that can disagree is a bug waiting for the day
// somebody edits one of them.
export function formatDeadlineDateTime(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Prague',
    hour12: false,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(iso))
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? ''
  // Intl can emit "24" for midnight in hour12:false.
  const hour = get('hour') === '24' ? '00' : get('hour')
  return `${Number(get('day'))}. ${Number(get('month'))}. ${get('year')} ${hour}:${get('minute')}`
}

// An event's dates WITH the year, for places read away from the site — the
// export's sheet titles ("Praha — Letní kurz (13.–15. 11. 2026)"). Numeric in
// both languages, like formatDateRangeShort, and only as long as it has to be:
// the month and year are not repeated when both days share them.
export function formatDateRangeWithYear(startDate: string, endDate: string): string {
  const parts = (iso: string) => {
    const [y = '', m = '', d = ''] = iso.split('-')
    return { y: Number(y), m: Number(m), d: Number(d) }
  }
  const s = parts(startDate)
  const e = parts(endDate)
  if (startDate === endDate) return `${s.d}. ${s.m}. ${s.y}`
  if (s.y === e.y && s.m === e.m) return `${s.d}.–${e.d}. ${e.m}. ${e.y}`
  if (s.y === e.y) return `${s.d}. ${s.m}. – ${e.d}. ${e.m}. ${e.y}`
  return `${s.d}. ${s.m}. ${s.y} – ${e.d}. ${e.m}. ${e.y}`
}
