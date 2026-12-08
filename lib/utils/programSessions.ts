// Which programme sessions a stay covers, and what they cost one person (M64).
// Pure and client-safe: the pricing engine, the settlement split and the public
// price popup all import it, so there is one definition of "the sessions you pay".
//
// An event may price each event day's morning, afternoon and evening session
// (EventDate.program*Price; null = no session then). A participant pays the
// sessions their stay covers — the form asks nothing extra:
//  - days from arrival to departure inclusive (by sortOrder);
//  - arrival day: MORNING → all three · AFTERNOON → afternoon + evening ·
//    EVENING → evening only — the same gate as the meals (breakfast / lunch /
//    dinner, lib/utils/mealAvailability);
//  - departure day: NONE → all its sessions · AFTER_BREAKFAST → none (unlike the
//    meals, where breakfast is still eaten: leaving after breakfast means leaving
//    before the morning session);
//  - a single-day stay: both gates.
// An admin models a programme that ends at lunch by pricing only that day's
// morning session.
//
// Who pays is data (Event.programPayingAges), never an age written here
// (invariant 15); the tiers do not change a session's price.

export const PROGRAM_PARTS = ['MORNING', 'AFTERNOON', 'EVENING'] as const
export type ProgramPart = (typeof PROGRAM_PARTS)[number]

export type ProgramDay = {
  id: string
  sortOrder: number
  programMorningPrice: number | null
  programAfternoonPrice: number | null
  programEveningPrice: number | null
}

export type ProgramStay = {
  arrivalDateId: string
  arrivalTime: string
  departureDateId: string
  earlyDeparture: string
}

export function programPrice(day: ProgramDay, part: ProgramPart): number | null {
  return part === 'MORNING'
    ? day.programMorningPrice
    : part === 'AFTERNOON'
      ? day.programAfternoonPrice
      : day.programEveningPrice
}

function passesArrival(arrivalTime: string, part: ProgramPart): boolean {
  if (arrivalTime === 'AFTERNOON') return part !== 'MORNING'
  if (arrivalTime === 'EVENING') return part === 'EVENING'
  return true
}

function passesDeparture(earlyDeparture: string): boolean {
  return earlyDeparture !== 'AFTER_BREAKFAST'
}

export type HeldSession = { dateId: string; part: ProgramPart; price: number }

// Every priced session the stay covers, in calendar order. An unknown or
// backwards stay covers nothing — the price quote runs mid-edit, where the stay
// can be transiently invalid.
export function sessionsCovered(stay: ProgramStay, days: ProgramDay[]): HeldSession[] {
  const order = new Map(days.map((d) => [d.id, d.sortOrder]))
  const a = order.get(stay.arrivalDateId)
  const d = order.get(stay.departureDateId)
  if (a === undefined || d === undefined || d < a) return []
  const held: HeldSession[] = []
  for (const day of [...days].sort((x, y) => x.sortOrder - y.sortOrder)) {
    if (day.sortOrder < a || day.sortOrder > d) continue
    for (const part of PROGRAM_PARTS) {
      const price = programPrice(day, part)
      if (price === null || price === undefined) continue
      if (day.sortOrder === a && !passesArrival(stay.arrivalTime, part)) continue
      if (day.sortOrder === d && !passesDeparture(stay.earlyDeparture)) continue
      held.push({ dateId: day.id, part, price })
    }
  }
  return held
}

export function paysProgram(ageCategory: string, payingAges: readonly string[]): boolean {
  return payingAges.includes(ageCategory)
}

// What one person pays for the programme of their stay.
export function programPriceFor(
  ageCategory: string,
  payingAges: readonly string[],
  stay: ProgramStay,
  days: ProgramDay[],
): number {
  if (!paysProgram(ageCategory, payingAges)) return 0
  return sessionsCovered(stay, days).reduce((sum, s) => sum + s.price, 0)
}

// Who pays the programme on an event that has not been saved yet: the column's
// default (prisma/schema.prisma, Event.programPayingAges). A stored event always
// carries its own list, which is what a display must read.
export const DEFAULT_PROGRAM_PAYING_AGES: readonly string[] = ['AGE_15_PLUS']

// Whether an event prices any session at all.
export function hasProgram(days: ProgramDay[]): boolean {
  return days.some((d) => PROGRAM_PARTS.some((p) => programPrice(d, p) !== null))
}

// A day's three session prices, with absent read as "no session" — for callers
// mapping a stored or DTO day onto the engine's input.
export function programPricesOf(day: {
  programMorningPrice?: number | null
  programAfternoonPrice?: number | null
  programEveningPrice?: number | null
}): Pick<ProgramDay, 'programMorningPrice' | 'programAfternoonPrice' | 'programEveningPrice'> {
  return {
    programMorningPrice: day.programMorningPrice ?? null,
    programAfternoonPrice: day.programAfternoonPrice ?? null,
    programEveningPrice: day.programEveningPrice ?? null,
  }
}
