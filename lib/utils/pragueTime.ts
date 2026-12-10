// Europe/Prague wall-clock <-> UTC conversions (invariant 11: UTC in the DB,
// Prague on screen). Pure and client-safe, so the browser and the server convert
// with the same arithmetic; moved here from modules/events (M63a), which
// re-exports the two public ones.

// Minutes that Europe/Prague is ahead of UTC at a given instant. Uses Intl to
// read the zone's wall-clock components for that instant and diffs them against
// the instant's UTC ms. Accurate for any fixed instant.
export function pragueOffsetMinutes(instant: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Prague",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  let hour = get("hour");
  if (hour === 24) hour = 0; // Intl can emit "24" for midnight
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), hour, get("minute"), get("second"));
  return Math.round((asUtc - instant.getTime()) / 60000);
}

// Convert a Europe/Prague wall-clock "YYYY-MM-DDTHH:mm" (a <input
// type="datetime-local"> value) into the matching UTC instant — handles SELČ/SEČ
// automatically by reading the zone offset at that instant. Returns null for a
// malformed string.
export function pragueLocalToUtc(local: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number) as [number, number, number, number, number, number];
  const naive = Date.UTC(y, mo - 1, d, h, mi, 0);
  // Two passes: the first guesses the offset at the naive instant, the second
  // re-reads it at the corrected one. One pass is exact except within the hour
  // around a DST switch (e.g. 01:30 on the October change day came out an hour
  // late); a per-day deadline at any HH:MM on every day of a course can land
  // there, so the second pass is not optional (M63a).
  const first = naive - pragueOffsetMinutes(new Date(naive)) * 60000;
  return new Date(naive - pragueOffsetMinutes(new Date(first)) * 60000);
}

// Inverse: a UTC instant → Europe/Prague wall-clock "YYYY-MM-DDTHH:mm" (for
// prefilling the datetime-local input in the edit form).
export function formatPragueDateTimeLocal(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Prague",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  let hour = get("hour");
  if (hour === "24") hour = "00";
  return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}`;
}

// The Europe/Prague calendar date ("YYYY-MM-DD") at an instant. A day that
// starts at Prague midnight: at 23:30 Prague (21:30/22:30 UTC) it is already
// the next day here while UTC still says today.
export function pragueDate(instant: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Prague",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
