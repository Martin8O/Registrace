// modules/lodging/engine — the pure rules of year-round accommodation booking
// (M65): the booking window, stay validation, price, and per-night occupancy.
// No database, no clock: every caller passes `now` / `today` in, so the same
// instant decides both "is this hold still live" and "is there room", and the
// rules are unit-testable without mocks (same stance as modules/pricing).
//
// Dates are calendar dates carried as "YYYY-MM-DD" strings. Nights are half-open:
// a stay [checkIn, checkOut) sleeps the nights checkIn … checkOut−1, and a
// closure [fromNight, toNight) closes the same way. Converting to and from the
// database's DATE columns happens only through toDbDate / fromDbDate.

import { pragueDate } from "@/lib/utils/pragueTime";

export type DateStr = string; // "YYYY-MM-DD"
export type SellMode = "PER_BED" | "WHOLE_UNIT";
export type AgeCategory = "AGE_0_3" | "AGE_4_7" | "AGE_8_14" | "AGE_15_PLUS";
export type BookingStatus =
  | "UNVERIFIED"
  | "PENDING"
  | "CONFIRMED"
  | "REJECTED"
  | "CANCELLED"
  | "EXPIRED";

// Who pays the child rate. Data, not an age branch: the client decided that
// lodging prices children (0–14) at the type's child rate, adults (15+) at the
// adult rate. Event pricing does not read this.
export const CHILD_AGE_CATEGORIES: readonly AgeCategory[] = ["AGE_0_3", "AGE_4_7", "AGE_8_14"];
export const isChild = (c: AgeCategory): boolean => CHILD_AGE_CATEGORIES.includes(c);

export const MAX_GUESTS = 10; // invariant 19, reused
export const HOLD_HOURS = 24; // a verified request holds capacity this long
export const VERIFY_LINK_HOURS = 24; // the e-mail link stays valid this long
export const ADMIN_MAX_NIGHTS = 60; // sanity cap on an admin's edit (no window there)

// ─── Calendar dates ─────────────────────────────────────────────────────────

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDateStr(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function addDays(date: DateStr, n: number): DateStr {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: DateStr, to: DateStr): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000,
  );
}

// The nights a half-open range sleeps, in order.
export function nightsOf(from: DateStr, to: DateStr): DateStr[] {
  const out: DateStr[] = [];
  for (let d = from; d < to; d = addDays(d, 1)) out.push(d);
  return out;
}

// Lodging days are Prague days ("from tomorrow" at 23:30 Prague already means
// the day after); the one definition lives with the other Prague helpers.
export { pragueDate };

// DATE column ⇄ string. The pg adapter writes a Date's UTC parts and reads a
// DATE back as UTC midnight, so UTC midnight is the only safe carrier — a
// local-time Date built on a Prague machine lands on the previous day.
export const toDbDate = (s: DateStr): Date => new Date(`${s}T00:00:00Z`);
export const fromDbDate = (d: Date): DateStr => d.toISOString().slice(0, 10);

// ─── Booking window and stay ────────────────────────────────────────────────

// First and last night a guest may book, from the Prague date of today.
// Client rule: from tomorrow; until 31 Dec of this year while the month is
// January–June, and until 31 Dec of next year from 1 July.
// The end of what a request may make the database read, before its stay has been
// checked: a range far beyond any allowed stay is cut, and then refused.
export function loadableEnd(checkIn: DateStr, checkOut: DateStr): DateStr {
  const cap = addDays(checkIn, ADMIN_MAX_NIGHTS + 1);
  return checkOut < cap ? checkOut : cap;
}

export function bookingWindow(today: DateStr): { firstNight: DateStr; lastNight: DateStr } {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const endYear = month <= 6 ? year : year + 1;
  return { firstNight: addDays(today, 1), lastNight: `${endYear}-12-31` };
}

export type StayProblem = "invalid_date" | "order" | "too_long" | "too_early" | "too_late";

// A guest's stay: a valid range, at most maxNights, entirely inside the window.
export function checkGuestStay(
  checkIn: DateStr,
  checkOut: DateStr,
  today: DateStr,
  maxNights: number,
): { ok: true; nights: number } | { ok: false; problem: StayProblem } {
  if (!isDateStr(checkIn) || !isDateStr(checkOut)) return { ok: false, problem: "invalid_date" };
  const nights = daysBetween(checkIn, checkOut);
  if (nights < 1) return { ok: false, problem: "order" };
  if (nights > maxNights) return { ok: false, problem: "too_long" };
  const w = bookingWindow(today);
  if (checkIn < w.firstNight) return { ok: false, problem: "too_early" };
  if (addDays(checkOut, -1) > w.lastNight) return { ok: false, problem: "too_late" };
  return { ok: true, nights };
}

// ─── Unit types and price ───────────────────────────────────────────────────

export type UnitTypeInput = {
  id: string;
  sellMode: SellMode;
  quantity: number;
  maxPersons: number | null;
  priceAdult: number | null;
  priceChild: number;
  isActive: boolean;
  occupancyPrices: { adults: number; pricePerNight: number }[];
};

// One requested item. WHOLE_UNIT: exactly one room/cabin. PER_BED: that many
// beds of the type (adults + children).
export type ItemInput = { unitTypeId: string; adults: number; children: number };

export type ItemProblem =
  | "empty"
  | "unknown_type"
  | "inactive_type"
  | "no_adult_in_unit"
  | "over_unit_capacity"
  | "guest_count_mismatch"
  | "no_adult"
  | "too_many_guests";

// Items against the types they name and against the guest list's ages.
export function checkItems(
  items: ItemInput[],
  types: Map<string, UnitTypeInput>,
  guests: { ageCategory: AgeCategory }[],
): ItemProblem | null {
  if (items.length === 0 || guests.length === 0) return "empty";
  if (guests.length > MAX_GUESTS) return "too_many_guests";
  let adults = 0;
  let children = 0;
  for (const item of items) {
    const t = types.get(item.unitTypeId);
    if (!t) return "unknown_type";
    if (!t.isActive) return "inactive_type";
    if (!Number.isInteger(item.adults) || !Number.isInteger(item.children)) return "empty";
    if (item.adults < 0 || item.children < 0 || item.adults + item.children < 1) return "empty";
    if (t.sellMode === "WHOLE_UNIT") {
      // A unit is priced by its number of adults; "0 adults" has no price.
      if (item.adults < 1) return "no_adult_in_unit";
      if (item.adults + item.children > (t.maxPersons ?? 0)) return "over_unit_capacity";
    }
    adults += item.adults;
    children += item.children;
  }
  // Children do not travel alone: a dormitory bed for a child alone is refused
  // the same way a cabin without an adult is.
  if (adults < 1) return "no_adult";
  const guestChildren = guests.filter((g) => isChild(g.ageCategory)).length;
  if (adults !== guests.length - guestChildren || children !== guestChildren) {
    return "guest_count_mismatch";
  }
  return null;
}

// A price the admin was required to set is missing. A type cannot be saved
// with a gap, so this is a bug or a stale read, never "free".
export class LodgingPriceMissingError extends Error {
  constructor(public readonly unitTypeId: string) {
    super(`No price for unit type ${unitTypeId}`);
    this.name = "LodgingPriceMissingError";
  }
}

export function itemPricePerNight(item: ItemInput, t: UnitTypeInput): number {
  if (t.sellMode === "PER_BED") {
    if (t.priceAdult === null) throw new LodgingPriceMissingError(t.id);
    return t.priceAdult * item.adults + t.priceChild * item.children;
  }
  const row = t.occupancyPrices.find((p) => p.adults === item.adults);
  if (!row) throw new LodgingPriceMissingError(t.id);
  return row.pricePerNight + t.priceChild * item.children;
}

export function priceBooking(
  items: ItemInput[],
  types: Map<string, UnitTypeInput>,
  nights: number,
): { items: { pricePerNight: number; totalPrice: number }[]; totalPrice: number } {
  const priced = items.map((item) => {
    const t = types.get(item.unitTypeId);
    if (!t) throw new LodgingPriceMissingError(item.unitTypeId);
    const pricePerNight = itemPricePerNight(item, t);
    return { pricePerNight, totalPrice: pricePerNight * nights };
  });
  return { items: priced, totalPrice: priced.reduce((s, p) => s + p.totalPrice, 0) };
}

// Whether a type's price list is complete: what an admin save must enforce.
export function priceListGap(t: UnitTypeInput): string | null {
  if (t.priceChild < 0 || !Number.isInteger(t.priceChild)) return "child_price";
  if (t.sellMode === "PER_BED") {
    if (t.priceAdult === null || t.priceAdult < 0 || !Number.isInteger(t.priceAdult)) {
      return "adult_price";
    }
    return null;
  }
  if (t.maxPersons === null || t.maxPersons < 1) return "max_persons";
  for (let a = 1; a <= t.maxPersons; a++) {
    const row = t.occupancyPrices.find((p) => p.adults === a);
    if (!row || row.pricePerNight < 0 || !Number.isInteger(row.pricePerNight)) {
      return `occupancy_${a}`;
    }
  }
  return null;
}

// ─── Holds and occupancy ────────────────────────────────────────────────────

export type HoldInput = {
  status: BookingStatus;
  holdExpiresAt: Date | null;
  deletedAt: Date | null;
  checkIn: DateStr;
  checkOut: DateStr;
  items: ItemInput[];
};

// THE rule for "does this booking take capacity now". One definition, used by
// the public calendar, the submit, the admin and the daily job alike. A
// PENDING past holdExpiresAt stops holding at that instant — it does not wait
// for the job that later stores EXPIRED. `>` here and `<=` in the job are the
// two halves of the same boundary.
export function holdsCapacity(
  b: { status: BookingStatus; holdExpiresAt: Date | null; deletedAt: Date | null },
  now: Date,
): boolean {
  if (b.deletedAt !== null) return false;
  if (b.status === "CONFIRMED") return true;
  if (b.status === "PENDING") return b.holdExpiresAt !== null && b.holdExpiresAt > now;
  return false;
}

// What one item takes from its type: a bed per person, or one whole unit.
export function itemUsage(item: ItemInput, mode: SellMode): number {
  return mode === "PER_BED" ? item.adults + item.children : 1;
}

export type ClosureInput = {
  unitTypeId: string | null; // null = whole centre
  fromNight: DateStr;
  toNight: DateStr; // exclusive
  quantity: number | null; // null = all
  deletedAt: Date | null;
};

export type NightOccupancy = { capacity: number; held: number; closed: number; free: number };

// Per type, per night: capacity, held, closed and free over [from, to).
// Inactive types are included with their numbers (the admin grid shows them);
// the public side filters them out.
export function occupancy(args: {
  from: DateStr;
  to: DateStr;
  types: UnitTypeInput[];
  bookings: HoldInput[];
  closures: ClosureInput[];
  now: Date;
}): Map<string, Map<DateStr, NightOccupancy>> {
  const nights = nightsOf(args.from, args.to);
  const byType = new Map<string, UnitTypeInput>(args.types.map((t) => [t.id, t]));
  const held = new Map<string, Map<DateStr, number>>();
  const closed = new Map<string, Map<DateStr, number>>();
  for (const t of args.types) {
    held.set(t.id, new Map());
    closed.set(t.id, new Map());
  }
  const bump = (m: Map<string, Map<DateStr, number>>, typeId: string, night: DateStr, n: number) => {
    const row = m.get(typeId);
    if (row) row.set(night, (row.get(night) ?? 0) + n);
  };

  for (const b of args.bookings) {
    if (!holdsCapacity(b, args.now)) continue;
    for (const night of nightsOf(b.checkIn, b.checkOut)) {
      if (night < args.from || night >= args.to) continue;
      for (const item of b.items) {
        const t = byType.get(item.unitTypeId);
        if (t) bump(held, t.id, night, itemUsage(item, t.sellMode));
      }
    }
  }

  for (const c of args.closures) {
    if (c.deletedAt !== null) continue;
    for (const night of nightsOf(c.fromNight, c.toNight)) {
      if (night < args.from || night >= args.to) continue;
      for (const t of args.types) {
        if (c.unitTypeId === null) bump(closed, t.id, night, t.quantity);
        else if (c.unitTypeId === t.id) bump(closed, t.id, night, c.quantity ?? t.quantity);
      }
    }
  }

  const out = new Map<string, Map<DateStr, NightOccupancy>>();
  for (const t of args.types) {
    const row = new Map<DateStr, NightOccupancy>();
    for (const night of nights) {
      const h = held.get(t.id)?.get(night) ?? 0;
      // Overlapping closures add up, but never past the type's size.
      const c = Math.min(t.quantity, closed.get(t.id)?.get(night) ?? 0);
      row.set(night, { capacity: t.quantity, held: h, closed: c, free: Math.max(0, t.quantity - h - c) });
    }
    out.set(t.id, row);
  }
  return out;
}

export type Shortage = { unitTypeId: string; night: DateStr; requested: number; free: number };

// Whether a request fits, and if not, every night and type it falls short on.
export function shortages(
  items: ItemInput[],
  types: Map<string, UnitTypeInput>,
  checkIn: DateStr,
  checkOut: DateStr,
  occ: Map<string, Map<DateStr, NightOccupancy>>,
): Shortage[] {
  const demand = new Map<string, number>();
  for (const item of items) {
    const t = types.get(item.unitTypeId);
    if (!t) continue;
    demand.set(t.id, (demand.get(t.id) ?? 0) + itemUsage(item, t.sellMode));
  }
  const out: Shortage[] = [];
  for (const [typeId, requested] of demand) {
    for (const night of nightsOf(checkIn, checkOut)) {
      const free = occ.get(typeId)?.get(night)?.free ?? 0;
      if (requested > free) out.push({ unitTypeId: typeId, night, requested, free });
    }
  }
  return out;
}

// ─── Numbering ──────────────────────────────────────────────────────────────

// "9" + YY + 6-digit sequence: digits only, so it can later be a bank-transfer
// reference; event registration numbers start with the year (26…) and never
// begin with 9 before the 2090s.
export function bookingNumber(year: number, seq: number): string {
  return `9${String(year % 100).padStart(2, "0")}${String(seq).padStart(6, "0")}`;
}
