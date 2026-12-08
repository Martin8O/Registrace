// The meal-ordering deadline of ONE event day (M63a) — the single definition every
// reader goes through: the event DTO (which hands each day its resolved deadline to
// the public form, the event page and the admin editor) and the submit service
// (which strips meals of a closed day). Pure and client-safe.
//
// An event picks one of three definitions:
//   SINGLE   — one instant for the whole event (Event.mealRegistrationDeadline),
//              the behaviour of every event created before M63;
//   PER_DAY  — each day its own instant (EventDate.mealDeadline), empty = none;
//   RELATIVE — "N days before each day at HH:MM", Prague wall-clock, so a day in
//              summer time and a day in winter time both close at the same local
//              hour (the conversion reads the zone offset of that very instant).
// A meal belongs to the day it is served on, so a day's deadline closes all of
// that day's meals at once.

import { pragueLocalToUtc } from './pragueTime'

export type MealDeadlineModeValue = 'SINGLE' | 'PER_DAY' | 'RELATIVE'
export const MEAL_DEADLINE_MODES: readonly MealDeadlineModeValue[] = ['SINGLE', 'PER_DAY', 'RELATIVE']

export type MealDeadlineConfig = {
  mode: MealDeadlineModeValue | undefined
  // SINGLE
  single: Date | null
  // RELATIVE
  daysBefore: number | null
  time: string | null // "HH:MM", Prague wall-clock
}

// An event row's deadline definition, in the shape the resolver takes. A row
// read without the mode columns (an older fixture) resolves as SINGLE.
export function mealDeadlineConfigOf(event: {
  mealDeadlineMode?: MealDeadlineModeValue
  mealRegistrationDeadline: Date | null
  mealDeadlineDaysBefore?: number | null
  mealDeadlineTime?: string | null
}): MealDeadlineConfig {
  return {
    mode: event.mealDeadlineMode,
    single: event.mealRegistrationDeadline,
    daysBefore: event.mealDeadlineDaysBefore ?? null,
    time: event.mealDeadlineTime ?? null,
  }
}

// "YYYY-MM-DD" minus n calendar days (UTC arithmetic — the machine's own time
// zone never enters it).
export function isoDayMinus(isoDay: string, n: number): string {
  const d = new Date(`${isoDay}T00:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() - n)
  return d.toISOString().slice(0, 10)
}

export const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/

/**
 * The instant (UTC) after which meals of this day can no longer be ordered, or
 * null when the day has no deadline. `day.date` is the event day as "YYYY-MM-DD"
 * (or its stored UTC-midnight Date); `day.mealDeadline` is the PER_DAY value.
 */
export function dayMealDeadline(
  config: MealDeadlineConfig,
  day: { date: string | Date; mealDeadline: Date | null },
): Date | null {
  switch (config.mode) {
    case 'PER_DAY':
      return day.mealDeadline
    case 'RELATIVE': {
      if (config.daysBefore === null || config.time === null || !HHMM_RE.test(config.time)) return null
      const iso = typeof day.date === 'string' ? day.date.slice(0, 10) : day.date.toISOString().slice(0, 10)
      return pragueLocalToUtc(`${isoDayMinus(iso, config.daysBefore)}T${config.time}`)
    }
    default:
      // SINGLE — and any row read without a mode (an older test fixture or a
      // query that did not select it), which is what every pre-M63 event is.
      return config.single
  }
}

/**
 * The event's days, each with its resolved deadline as a UTC ISO string — the
 * ONE builder of a day's `mealDeadline` for every DTO that carries days (the
 * public/admin event read and the admin registration detail).
 */
export function withMealDeadlines<T extends { date: string | Date; mealDeadline: Date | null }>(
  config: MealDeadlineConfig,
  days: T[],
): (Omit<T, 'mealDeadline'> & { mealDeadline: string | null })[] {
  return days.map((d) => ({ ...d, mealDeadline: dayMealDeadline(config, d)?.toISOString() ?? null }))
}

/** Whether a day with this resolved deadline is closed at `now` — the one rule
 *  ("at or after the deadline") every reader applies, server and browser alike. */
export function isDeadlinePassed(deadline: Date | null, now: number = Date.now()): boolean {
  return deadline !== null && now >= deadline.getTime()
}

/** The same, for a deadline carried as a UTC ISO string (the DTOs). */
export function isMealDayClosed(deadlineIso: string | null, now: number = Date.now()): boolean {
  return isDeadlinePassed(deadlineIso === null ? null : new Date(deadlineIso), now)
}
