// modules/events — server-only event reads (invariant 8: no fat route handlers).
// Maps Prisma rows to DTOs whose shapes are byte-compatible with what the public
// UI already expects (the MockEventDate / MockMealSlot / MockCenter shapes), so
// RegistrationForm needs no changes when the pages switch from mock to DB.

import { prisma } from "@/lib/db";
import type { Prisma } from "@/generated/prisma";
import type { AdminContext } from "@/modules/auth";
import type { EventCreateWithRelationsInput, EventUpdateInput } from "@/lib/validation";
import { logAuditEvent } from "@/lib/audit";
import {
  formatPragueDateTimeLocal,
  pragueLocalToUtc,
  pragueOffsetMinutes,
} from "@/lib/utils/pragueTime";
import {
  isoDayMinus,
  mealDeadlineConfigOf,
  withMealDeadlines,
  type MealDeadlineModeValue,
} from "@/lib/utils/mealDeadline";

// Re-exported: callers imported them from here before they moved to lib/utils.
export { formatPragueDateTimeLocal, pragueLocalToUtc };

// ─── DTO types (kept structurally identical to the mock scaffolding) ──────────

export type EventStatusValue = "DRAFT" | "PUBLISHED" | "CLOSED" | "ARCHIVED";
export type MealTypeValue = "BREAKFAST" | "LUNCH" | "DINNER";

export type EventDateDTO = {
  id: string;
  date: string; // ISO yyyy-mm-dd (UTC calendar day, displayed Europe/Prague)
  label_cs: string;
  label_en: string;
  sortOrder: number;
  // This day's meal-ordering deadline as a UTC ISO string, already RESOLVED from
  // the event's deadline mode (lib/utils/mealDeadline) — null = none. Readers
  // compare it with `now`; none of them re-derives it. Optional only because
  // the stay helpers also take bare date lists; every event read fills it.
  mealDeadline?: string | null;
  // The day's programme session prices (M64), whole CZK; null = no session.
  // Public data, like the price list. Optional only because the stay helpers
  // also take bare date lists; every event read fills them.
  programMorningPrice?: number | null;
  programAfternoonPrice?: number | null;
  programEveningPrice?: number | null;
};

export type EventMealDTO = {
  id: string;
  eventDateId: string;
  mealType: MealTypeValue;
  price: number; // whole CZK (invariant 10)
  isClosed: boolean;
};

export type CenterDTO = {
  id: string;
  name_cs: string;
  name_en: string;
};

export type PricingRuleDTO = {
  id: string;
  ageCategory: string;
  pricingType: string;
  dailyRate: number;
  nightRate: number;
  morningArrivalDiscount: number;
  afternoonArrivalDiscount: number;
  eveningArrivalDiscount: number;
  earlyDepartureDiscount: number;
};

// One cell of the event's meal price list: what `mealType` costs a participant of
// this age category on this pricing tier (invariant 21).
export type MealPricingRuleDTO = {
  id: string;
  mealType: MealTypeValue;
  ageCategory: string;
  pricingType: string;
  price: number; // whole CZK (invariant 10)
};

export type PublishedEventDTO = {
  id: string;
  title_cs: string;
  title_en: string;
  subtitle_cs: string | null;
  subtitle_en: string | null;
  description_cs: string | null;
  description_en: string | null;
  startDate: string; // ISO yyyy-mm-dd
  endDate: string; // ISO yyyy-mm-dd
  status: EventStatusValue;
  center: CenterDTO;
};

export type EventDetailDTO = PublishedEventDTO & {
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  // Meal-ordering cut-off as a UTC ISO string (or null = no deadline). The public
  // form compares it against `now` to close meal selection; the admin edit form
  // converts it to a Prague wall-clock datetime-local for display.
  mealRegistrationDeadline: string | null;
  // How the deadline is defined (M63a) — SINGLE uses mealRegistrationDeadline,
  // PER_DAY each date's own value, RELATIVE the two fields below. The resolved
  // per-day result is on each date (EventDateDTO.mealDeadline).
  mealDeadlineMode: MealDeadlineModeValue;
  mealDeadlineDaysBefore: number | null;
  mealDeadlineTime: string | null;
  // Whether registrants are offered, per meal, "I'll help prepare / I'll cook"
  // (M63b) — the public form shows the block only when this is true.
  mealHelpOffer: boolean;
  // The two independent tier sets this event offers (M40): which tiers a person
  // may pick for their stay, and which for their meals. Both always contain
  // STANDARD; an event predating M40 offers all three in both, which is what it
  // has always offered. Carried on the DTO so the admin form can prefill them and
  // the public form can offer exactly these — neither is wired up yet (M40b/M40c).
  participationPricingTypes: string[];
  mealPricingTypes: string[];
  // The pricing switches (M64) — the wizard's state; the prices themselves
  // already say what is charged (a day rate switched off is stored as 0) — and
  // the ages that pay the programme.
  dailyRateEnabled: boolean;
  programEnabled: boolean;
  programPayingAges: string[];
  dates: EventDateDTO[];
  meals: EventMealDTO[];
  pricingRules: PricingRuleDTO[];
  mealPricingRules: MealPricingRuleDTO[];
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

// ISO calendar-day string from a stored UTC datetime (we store event days as UTC
// midnight; the calendar day is the UTC day — invariant 11).
function toIsoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

// The UTC instant for a Prague wall-clock time. A single offset-correction pass
// is exact at 20:00 because DST switches happen at night (~03:00), never at 20:00.
// (Every lifecycle instant in this file goes through here; if an edge DST case
// ever matters, swap the pragmatic Intl math for a tz library in one place.)
function pragueWallClockToUtc(year: number, month: number, day: number, hour: number): Date {
  const naive = Date.UTC(year, month - 1, day, hour, 0, 0);
  const offset = pragueOffsetMinutes(new Date(naive));
  return new Date(naive - offset * 60000);
}

// The two instants that bound a published event's life, both 20:00 Europe/Prague:
// it closes at 20:00 on its end day and archives at 20:00 three days later. Both
// are anchored to a Prague wall clock rather than "close + 72 hours", so a DST
// switch inside those three days cannot move the archive moment by an hour.
// isPubliclyVisible reads the first; deriveLifecycleTransition reads both — one
// definition, two readers, never a third.
function closeInstant(endDate: Date): Date {
  return pragueWallClockToUtc(
    endDate.getUTCFullYear(),
    endDate.getUTCMonth() + 1,
    endDate.getUTCDate(),
    20,
  );
}

function lifecycleInstants(endDate: Date): { closeAt: Date; archiveAt: Date } {
  // Date.UTC normalises the day overflow (the 30th + 3 rolls into the next
  // month, or the next year) — and it is UTC arithmetic, so the machine's own
  // time zone never enters it.
  const plus3 = new Date(
    Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate() + 3),
  );
  return { closeAt: closeInstant(endDate), archiveAt: closeInstant(plus3) };
}

// Lifecycle derive-on-read for the PUBLIC side: a PUBLISHED event is visible
// until 20:00 Europe/Prague on its endDate, whatever the status column says. The
// column itself is brought into line by runEventLifecycle (a daily Vercel Cron),
// so the public list never waits for the job and the admin list never lies for
// more than a day.
export function isPubliclyVisible(
  event: { status: EventStatusValue; endDate: Date },
  now: Date = new Date(),
): boolean {
  if (event.status !== "PUBLISHED") return false;
  // Only the close instant — the public list calls this per event, and the
  // archive instant would be a second Intl pass thrown away.
  return now.getTime() < closeInstant(event.endDate).getTime();
}

// Whether the admin may still edit the event itself (its registrations are
// always editable — this is about the event). A draft always; anything that went
// public only until its close moment, whatever the status column says: after
// 20:00 Prague on the end day the event is over and read-only, even if the
// daily job has not written CLOSED yet. Before that moment even a manually
// CLOSED or ARCHIVED event stays editable, so an admin who closed it by mistake
// can publish it again. A third READER of the one close instant, not a third
// definition of it.
export function isEventEditable(
  event: { status: EventStatusValue; endDate: Date },
  now: Date = new Date(),
): boolean {
  if (event.status === "DRAFT") return true;
  return now.getTime() < closeInstant(event.endDate).getTime();
}

export type LifecycleTransition = "CLOSED" | "ARCHIVED";

// What the scheduled job should write for one event at `now`, or null when the
// stored status already says what the calendar says. This is reconciliation,
// not a step: an event whose close was missed (the job runs once a day, and
// Vercel's delivery is best-effort) goes straight to ARCHIVED once its archive
// moment has passed, and deriving twice yields nothing the second time — which
// is what lets the job be re-invoked, or invoked twice, without harm. DRAFT is
// never touched (it was never live) and ARCHIVED is final.
export function deriveLifecycleTransition(
  event: { status: EventStatusValue; endDate: Date },
  now: Date = new Date(),
): LifecycleTransition | null {
  if (event.status !== "PUBLISHED" && event.status !== "CLOSED") return null;
  const { closeAt, archiveAt } = lifecycleInstants(event.endDate);
  if (now.getTime() >= archiveAt.getTime()) return "ARCHIVED";
  if (event.status === "PUBLISHED" && now.getTime() >= closeAt.getTime()) return "CLOSED";
  return null;
}

// ─── Reads ──────────────────────────────────────────────────────────────────

export async function getPublishedEvents(now: Date = new Date()): Promise<PublishedEventDTO[]> {
  const events = await prisma.event.findMany({
    where: { status: "PUBLISHED", deletedAt: null },
    include: { center: true },
    orderBy: { startDate: "asc" },
  });

  return events
    .filter((e) => isPubliclyVisible({ status: e.status, endDate: e.endDate }, now))
    .map((e) => ({
      id: e.id,
      title_cs: e.title_cs,
      title_en: e.title_en,
      subtitle_cs: e.subtitle_cs,
      subtitle_en: e.subtitle_en,
      description_cs: e.description_cs,
      description_en: e.description_en,
      startDate: toIsoDay(e.startDate),
      endDate: toIsoDay(e.endDate),
      status: e.status,
      center: { id: e.center.id, name_cs: e.center.name_cs, name_en: e.center.name_en },
    }));
}

// One include shape reused by the public detail read and the admin edit load,
// so both map identically (the edit DTO just adds a couple of admin-only fields).
const eventDetailInclude = {
  center: true,
  dates: { orderBy: { sortOrder: "asc" } },
  // Enum order = breakfast, lunch, dinner; unordered rows once listed a day's
  // meals as lunch, dinner, breakfast.
  meals: { orderBy: { mealType: "asc" } },
  pricingRules: true,
  mealPricingRules: true,
} satisfies Prisma.EventInclude;

type EventDetailRow = Prisma.EventGetPayload<{ include: typeof eventDetailInclude }>;

// Prisma row → EventDetailDTO (the shared mapper for both reads).
function toEventDetailDTO(event: EventDetailRow): EventDetailDTO {
  const deadlineConfig = mealDeadlineConfigOf(event);
  return {
    id: event.id,
    title_cs: event.title_cs,
    title_en: event.title_en,
    subtitle_cs: event.subtitle_cs,
    subtitle_en: event.subtitle_en,
    description_cs: event.description_cs,
    description_en: event.description_en,
    contactName: event.contactName,
    contactPhone: event.contactPhone,
    contactEmail: event.contactEmail,
    mealRegistrationDeadline: event.mealRegistrationDeadline
      ? event.mealRegistrationDeadline.toISOString()
      : null,
    mealDeadlineMode: event.mealDeadlineMode,
    mealDeadlineDaysBefore: event.mealDeadlineDaysBefore,
    mealDeadlineTime: event.mealDeadlineTime,
    mealHelpOffer: event.mealHelpOffer,
    participationPricingTypes: event.participationPricingTypes,
    mealPricingTypes: event.mealPricingTypes,
    dailyRateEnabled: event.dailyRateEnabled,
    programEnabled: event.programEnabled,
    programPayingAges: event.programPayingAges,
    startDate: toIsoDay(event.startDate),
    endDate: toIsoDay(event.endDate),
    status: event.status,
    center: { id: event.center.id, name_cs: event.center.name_cs, name_en: event.center.name_en },
    dates: withMealDeadlines(deadlineConfig, event.dates.map((d) => ({
      id: d.id,
      date: toIsoDay(d.date),
      label_cs: d.label_cs,
      label_en: d.label_en,
      sortOrder: d.sortOrder,
      mealDeadline: d.mealDeadline,
      programMorningPrice: d.programMorningPrice,
      programAfternoonPrice: d.programAfternoonPrice,
      programEveningPrice: d.programEveningPrice,
    }))),
    meals: event.meals.map((m) => ({
      id: m.id,
      eventDateId: m.eventDateId,
      mealType: m.mealType,
      price: m.price,
      isClosed: m.isClosed,
    })),
    pricingRules: event.pricingRules.map((r) => ({
      id: r.id,
      ageCategory: r.ageCategory,
      pricingType: r.pricingType,
      dailyRate: r.dailyRate,
      nightRate: r.nightRate,
      morningArrivalDiscount: r.morningArrivalDiscount,
      afternoonArrivalDiscount: r.afternoonArrivalDiscount,
      eveningArrivalDiscount: r.eveningArrivalDiscount,
      earlyDepartureDiscount: r.earlyDepartureDiscount,
    })),
    mealPricingRules: event.mealPricingRules.map((r) => ({
      id: r.id,
      mealType: r.mealType,
      ageCategory: r.ageCategory,
      pricingType: r.pricingType,
      price: r.price,
    })),
  };
}

export async function getEventForDetail(id: string): Promise<EventDetailDTO | null> {
  const event = await prisma.event.findFirst({
    where: { id, deletedAt: null },
    include: eventDetailInclude,
  });
  return event ? toEventDetailDTO(event) : null;
}

// PUBLIC detail read (P1 audit H1): same as getEventForDetail but enforces the
// public-visibility rule used by the list + submit, so non-PUBLISHED / past events
// (incl. DRAFT contact PII) never leak. Returns null when not publicly visible.
export async function getPublicEventForDetail(
  id: string,
  now: Date = new Date(),
): Promise<EventDetailDTO | null> {
  const event = await getEventForDetail(id);
  if (!event) return null;
  // getEventForDetail returns endDate as an ISO yyyy-mm-dd (UTC) string; rebuild a
  // Date for the predicate (parses as UTC midnight — same calendar day, invariant 11).
  if (!isPubliclyVisible({ status: event.status, endDate: new Date(event.endDate) }, now)) {
    return null;
  }
  return event;
}

// "Jiné" / "Mimo ČR" are pinned to the end of every picker via a deliberately
// high sortOrder (≥ this threshold, set in the seed). Everything else — including
// admin-created centres, which get a normal-band sortOrder (see createCenter) —
// is shown in Czech alphabetical order by name, so new centres slot in correctly
// instead of landing after the specials.
const SPECIAL_SORT_ORDER_MIN = 240;

export async function getCentersForSelect(): Promise<CenterDTO[]> {
  const centers = await prisma.center.findMany({
    where: { isActive: true },
    select: { id: true, name_cs: true, name_en: true, sortOrder: true },
  });
  return centers
    .slice()
    .sort((a, b) => {
      const aSpecial = a.sortOrder >= SPECIAL_SORT_ORDER_MIN;
      const bSpecial = b.sortOrder >= SPECIAL_SORT_ORDER_MIN;
      if (aSpecial !== bSpecial) return aSpecial ? 1 : -1; // specials last
      if (aSpecial && bSpecial) return a.sortOrder - b.sortOrder; // keep Jiné before Mimo ČR
      return a.name_cs.localeCompare(b.name_cs, "cs"); // normals: alphabetical
    })
    .map(({ id, name_cs, name_en }) => ({ id, name_cs, name_en }));
}

// Centres the caller may CREATE an event for (the event-create dropdown). ADMIN
// sees only their assigned centres (matches the createEvent ownership guard:
// createEvent throws EventOwnershipError if an ADMIN picks a non-assigned
// centre); SUPER_ADMIN sees all. Returns [] for an ADMIN with no centres — the
// form then shows a "no assigned centre" notice instead of an empty picker.
export async function getCentersForAdminSelect(ctx: AdminContext): Promise<CenterDTO[]> {
  const all = await getCentersForSelect();
  if (ctx.role === "SUPER_ADMIN") return all;
  return all.filter((c) => ctx.centerIds.includes(c.id));
}

// ─── Admin writes / scoped reads (ownership — invariant 20) ────────────────────

// Thrown when an ADMIN tries to create an event for a centre they don't
// administer. Handlers map it to HTTP 403.
export class EventOwnershipError extends Error {
  constructor(message = "Center not assigned to this admin") {
    super(message);
    this.name = "EventOwnershipError";
  }
}

// Thrown when an edit/status write targets an event that doesn't exist (or is
// soft-deleted). Handlers map it to HTTP 404. (Ownership failures throw
// EventOwnershipError → 403; a not-found never reveals another admin's event.)
export class EventNotFoundError extends Error {
  constructor(message = "Event not found") {
    super(message);
    this.name = "EventNotFoundError";
  }
}

// Thrown when a manual status change would hide a live event from people who
// already hold its public link — un-publishing (→ DRAFT) an event that already
// has registrations. Handlers map it to HTTP 409. (Other transitions stay open;
// public visibility is otherwise time-bounded by isPubliclyVisible.)
export class EventStatusTransitionError extends Error {
  constructor(message = "Cannot unpublish an event that already has registrations") {
    super(message);
    this.name = "EventStatusTransitionError";
  }
}

// Thrown when an edit/status write targets an event that is already over (see
// isEventEditable). Handlers map it to HTTP 409.
export class EventEndedError extends Error {
  constructor(message = "The event has ended and can no longer be edited") {
    super(message);
    this.name = "EventEndedError";
  }
}

// Thrown when a per-day meal deadline names a day the event does not have, or
// sits outside its window. On a draft the schema checks this against the dates
// in the payload; a locked event's save carries no dates, so the service checks
// against the stored days instead. Handlers map it to HTTP 422.
export class EventMealDeadlineInvalidError extends Error {
  constructor(message = "Invalid per-day meal deadline") {
    super(message);
    this.name = "EventMealDeadlineInvalidError";
  }
}

type DeadlineInput = Pick<
  EventUpdateInput,
  "mealRegistrationDeadline" | "mealDeadlineMode" | "mealDeadlineDaysBefore" | "mealDeadlineTime" | "mealDeadlinesPerDay"
>;

type MealDeadlinePlan = {
  // Event columns to write (only the keys present are written).
  event: {
    mealDeadlineMode?: MealDeadlineModeValue;
    mealDeadlineDaysBefore?: number | null;
    mealDeadlineTime?: string | null;
    mealRegistrationDeadline?: Date | null;
  };
  // Per event day ("YYYY-MM-DD") → its PER_DAY deadline; null = leave day rows.
  perDay: Map<string, Date | null> | null;
};

// What a save writes for the meal deadline (M63a), from the payload and what is
// stored. One mode is live at a time: switching mode clears the other modes'
// values, so a dormant one can never come back. A payload without a mode (a tab
// opened before M63) may only touch the single deadline, and only while the
// event is still in the SINGLE mode — otherwise it would plant a value the
// current mode ignores.
function planMealDeadline(
  input: DeadlineInput,
  storedMode: MealDeadlineModeValue,
  eventDays: string[],
  startIso: string,
): MealDeadlinePlan {
  const single = (): Date | null | undefined =>
    input.mealRegistrationDeadline === undefined
      ? undefined
      : input.mealRegistrationDeadline
        ? pragueLocalToUtc(input.mealRegistrationDeadline)
        : null;
  const mode = input.mealDeadlineMode;
  if (mode === undefined) {
    const value = single();
    return {
      event: value !== undefined && storedMode === "SINGLE" ? { mealRegistrationDeadline: value } : {},
      perDay: null,
    };
  }
  const clearedDays = new Map(eventDays.map((d) => [d, null as Date | null]));
  if (mode === "SINGLE") {
    const value = single();
    return {
      event: {
        mealDeadlineMode: "SINGLE",
        mealDeadlineDaysBefore: null,
        mealDeadlineTime: null,
        ...(value !== undefined ? { mealRegistrationDeadline: value } : {}),
      },
      perDay: clearedDays,
    };
  }
  if (mode === "RELATIVE") {
    return {
      event: {
        mealDeadlineMode: "RELATIVE",
        mealDeadlineDaysBefore: input.mealDeadlineDaysBefore ?? null,
        mealDeadlineTime: input.mealDeadlineTime || null,
        mealRegistrationDeadline: null,
      },
      perDay: clearedDays,
    };
  }
  // PER_DAY: every entry must be a day of this event, once, its deadline no
  // earlier than a week before the start and no later than its own day.
  const minIso = isoDayMinus(startIso, 7);
  const days = new Set(eventDays);
  const perDay = new Map(clearedDays);
  const seen = new Set<string>();
  for (const entry of input.mealDeadlinesPerDay ?? []) {
    const deadlineDay = entry.deadline.slice(0, 10);
    const instant = pragueLocalToUtc(entry.deadline);
    if (!days.has(entry.date) || seen.has(entry.date) || deadlineDay > entry.date || deadlineDay < minIso || !instant) {
      throw new EventMealDeadlineInvalidError();
    }
    seen.add(entry.date);
    perDay.set(entry.date, instant);
  }
  return {
    event: {
      mealDeadlineMode: "PER_DAY",
      mealDeadlineDaysBefore: null,
      mealDeadlineTime: null,
      mealRegistrationDeadline: null,
    },
    perDay,
  };
}

// The per-day map as a plain object for the audit row.
function perDayForAudit(perDay: Map<string, Date | null> | null) {
  if (!perDay) return undefined;
  return Object.fromEntries([...perDay].map(([d, v]) => [d, v ? v.toISOString() : null]));
}

// Thrown when a door PIN names a day the event does not have (M63c) — on a
// locked event, whose save carries no dates, the service checks the stored
// days. Handlers map it to HTTP 422.
export class EventDoorPinInvalidError extends Error {
  constructor(message = "Invalid door PIN day") {
    super(message);
    this.name = "EventDoorPinInvalidError";
  }
}

// What an editable save writes for the two pricing switches (M64). The switches
// are the wizard's state; what prices is the DATA, so a switch turned off is
// enforced here, on the server: no day rate → the day rate and the four
// arrival/departure discounts are stored as 0 (the night rate stays), no
// programme → every session price is stored as null. The engine then reads only
// the data and every display that already hides a 0 rate or discount needs no
// switch. Only an explicit `false` turns a part off — a payload without the
// switches (an older tab) keeps the prices it carries.
type StoredProgramDay = {
  iso: string;
  programMorningPrice: number | null;
  programAfternoonPrice: number | null;
  programEveningPrice: number | null;
};

// `stored` = the days a draft had before this save. A payload that says nothing
// about the programme at all — no switch and no session field on a day (a tab
// opened before M64) — keeps each day's stored sessions rather than wiping them
// under a programme switch that stays on.
function planPricingSwitches(
  input: Pick<EventUpdateInput, "dailyRateEnabled" | "programEnabled">,
  stored: StoredProgramDay[] = [],
) {
  const event: { dailyRateEnabled?: boolean; programEnabled?: boolean } = {};
  if (input.dailyRateEnabled !== undefined) event.dailyRateEnabled = input.dailyRateEnabled;
  if (input.programEnabled !== undefined) event.programEnabled = input.programEnabled;
  const rule = <R extends {
    dailyRate: number;
    morningArrivalDiscount: number;
    afternoonArrivalDiscount: number;
    eveningArrivalDiscount: number;
    earlyDepartureDiscount: number;
  }>(r: R): R =>
    input.dailyRateEnabled === false
      ? {
          ...r,
          dailyRate: 0,
          morningArrivalDiscount: 0,
          afternoonArrivalDiscount: 0,
          eveningArrivalDiscount: 0,
          earlyDepartureDiscount: 0,
        }
      : r;
  const storedByIso = new Map(stored.map((d) => [d.iso, d]));
  const program = (d: {
    date: string;
    programMorningPrice?: number | null;
    programAfternoonPrice?: number | null;
    programEveningPrice?: number | null;
  }) => {
    const silent =
      input.programEnabled === undefined &&
      d.programMorningPrice === undefined &&
      d.programAfternoonPrice === undefined &&
      d.programEveningPrice === undefined;
    const kept = silent ? storedByIso.get(d.date) : undefined;
    if (kept) {
      return {
        programMorningPrice: kept.programMorningPrice,
        programAfternoonPrice: kept.programAfternoonPrice,
        programEveningPrice: kept.programEveningPrice,
      };
    }
    return input.programEnabled === false
      ? { programMorningPrice: null, programAfternoonPrice: null, programEveningPrice: null }
      : {
          programMorningPrice: d.programMorningPrice ?? null,
          programAfternoonPrice: d.programAfternoonPrice ?? null,
          programEveningPrice: d.programEveningPrice ?? null,
        };
  };
  return { event, rule, program };
}

// What a save writes for the door PINs (M63c). Two independent parts: the flag
// only decides whether the confirmation e-mail carries PINs — switching it off
// keeps the PINs, so an accidental untick destroys nothing — and the per-day
// list, when sent, is the whole truth for every event day (a day left out has
// none). Absent list = the stored days keep theirs (perDay null) — except on a
// draft whose days are recreated wholesale, where it means none (the wizard
// always sends the list).
function planDoorPins(
  input: Pick<EventUpdateInput, "doorPinEnabled" | "doorPinsPerDay">,
  eventDays: string[],
): { event: { doorPinEnabled?: boolean }; perDay: Map<string, string | null> | null } {
  const event = input.doorPinEnabled !== undefined ? { doorPinEnabled: input.doorPinEnabled } : {};
  if (input.doorPinsPerDay === undefined) return { event, perDay: null };
  const perDay = new Map(eventDays.map((d) => [d, null as string | null]));
  const days = new Set(eventDays);
  const seen = new Set<string>();
  for (const entry of input.doorPinsPerDay) {
    if (!days.has(entry.date) || seen.has(entry.date)) throw new EventDoorPinInvalidError();
    seen.add(entry.date);
    perDay.set(entry.date, entry.pin.trim());
  }
  return { event, perDay };
}

// For the audit: the days that HAVE a PIN — never the PINs themselves (the audit
// log is read by more admins than the event's own, and outlives the PINs).
function doorPinDaysForAudit(perDay: Map<string, string | null> | null): string[] | undefined {
  return perDay ? [...perDay].filter(([, pin]) => pin !== null).map(([d]) => d) : undefined;
}

// The one manual transition that harms registrants: un-publishing a live event
// (PUBLISHED/CLOSED/ARCHIVED → DRAFT) that already has registrations would hide
// it from everyone holding its public link. Shared by the wizard's save and the
// status endpoint, so neither door stays open. `registrationCount` counts every
// registration ever made (cancelled and soft-deleted included).
function assertStatusChangeAllowed(
  from: EventStatusValue,
  to: EventStatusValue,
  registrationCount: number,
): void {
  if (to === "DRAFT" && from !== "DRAFT" && registrationCount > 0) {
    throw new EventStatusTransitionError();
  }
}

export type AdminEventListItem = {
  id: string;
  title_cs: string;
  title_en: string;
  status: EventStatusValue;
  startDate: string;
  endDate: string;
  center: CenterDTO;
  // isEventEditable, decided on the server (the list is a client component and
  // the close instant is a server helper).
  editable: boolean;
};

// Localized meal-type words for the auto-derived EventMeal labels (server-side;
// email/DB labels are outside the next-intl request scope — mirrors the seed).
const MEAL_LABEL_CS: Record<string, string> = { BREAKFAST: "snídaně", LUNCH: "oběd", DINNER: "večeře" };
const MEAL_LABEL_EN: Record<string, string> = { BREAKFAST: "breakfast", LUNCH: "lunch", DINNER: "dinner" };

// YY of a registration-number prefix ("26" for 2026).
function yearPrefix(year: number): string {
  return String(year).slice(-2);
}

// Next frozen `YYEEE` prefix for an event starting in `year`, given the highest
// prefix already issued for that year (null = none yet). The ordinal is fixed at
// three digits, which is also what keeps the string ordering of `numberPrefix`
// equal to the numeric one for the "highest" read.
export function nextNumberPrefix(year: number, highest: string | null): string {
  const ordinal = highest ? Number(highest.slice(2)) + 1 : 1;
  return `${yearPrefix(year)}${String(ordinal).padStart(3, "0")}`;
}

// Duck-typed P2002 check — avoids importing generated-client error classes
// (same as modules/registrations).
function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code: unknown }).code === "P2002"
  );
}

// Create an event + its dates, pricing rules and meals in ONE transaction.
// `createdBy` comes only from the session context (never the request body —
// memory b7-createdby-from-session). ADMIN may only create for an assigned
// centre; SUPER_ADMIN may use any centre (invariant 20).
export async function createEvent(
  input: EventCreateWithRelationsInput,
  ctx: AdminContext,
): Promise<{ id: string }> {
  if (ctx.role === "ADMIN" && !ctx.centerIds.includes(input.centerId)) {
    throw new EventOwnershipError();
  }

  // Day label lookup for deriving meal labels.
  const dayLabels = new Map(input.dates.map((d) => [d.date, { cs: d.label_cs, en: d.label_en }]));
  const deadline = planMealDeadline(
    input,
    "SINGLE",
    input.dates.map((d) => d.date),
    input.startDate.toISOString().slice(0, 10),
  );
  const doorPins = planDoorPins(input, input.dates.map((d) => d.date));
  const switches = planPricingSwitches(input);

  // The @unique on numberPrefix is the real guard; a collision (two admins
  // creating in the same year at the same moment) re-reads the highest prefix
  // and tries once more instead of surfacing as a 500 (audit 2026-09-06 S3).
  const create = () => prisma.$transaction(async (tx) => {
    // Freeze the registration-number prefix: YY (event's year) + one past the
    // highest ordinal already issued for that year. Derived from the MAXIMUM
    // prefix, not a count of this year's events: a draft's start date can move
    // to another year after its prefix is frozen, which lowered the count and
    // made the next create re-issue a taken prefix forever (audit S3). Soft-
    // deleted events keep their prefix, so numbers are never reused.
    // Year basis = UTC, matching the backfill.
    const year = input.startDate.getUTCFullYear();
    const highest = await tx.event.findFirst({
      where: { numberPrefix: { startsWith: yearPrefix(year) } },
      orderBy: { numberPrefix: "desc" },
      select: { numberPrefix: true },
    });
    const numberPrefix = nextNumberPrefix(year, highest?.numberPrefix ?? null);

    const event = await tx.event.create({
      data: {
        numberPrefix,
        title_cs: input.title_cs,
        title_en: input.title_en,
        subtitle_cs: input.subtitle_cs ?? null,
        subtitle_en: input.subtitle_en ?? null,
        description_cs: input.description_cs || null,
        description_en: input.description_en || null,
        contactName: input.contactName || null,
        contactPhone: input.contactPhone || null,
        contactEmail: input.contactEmail || null,
        status: input.status,
        maxRegistrations: input.maxRegistrations ?? null,
        mealRegistrationDeadline: null,
        ...deadline.event,
        mealHelpOffer: input.mealHelpOffer ?? false,
        doorPinEnabled: input.doorPinEnabled ?? false,
        dailyRateEnabled: input.dailyRateEnabled ?? true,
        programEnabled: input.programEnabled ?? false,
        centerId: input.centerId,
        createdBy: ctx.userId,
        startDate: input.startDate,
        endDate: input.endDate,
        // Omitted when the payload doesn't carry them, so the column default
        // (all three tiers) applies — the pre-M40 behaviour (M40b sends them).
        ...(input.participationPricingTypes
          ? { participationPricingTypes: input.participationPricingTypes }
          : {}),
        ...(input.mealPricingTypes ? { mealPricingTypes: input.mealPricingTypes } : {}),
      },
    });

    // Dates first — capture each created id keyed by its ISO date.
    const dateIdByIso = new Map<string, string>();
    for (const d of input.dates) {
      const created = await tx.eventDate.create({
        data: {
          eventId: event.id,
          date: new Date(d.date),
          label_cs: d.label_cs,
          label_en: d.label_en,
          sortOrder: d.sortOrder,
          mealDeadline: deadline.perDay?.get(d.date) ?? null,
          doorPin: doorPins.perDay?.get(d.date) ?? null,
          ...switches.program(d),
        },
      });
      dateIdByIso.set(d.date, created.id);
    }

    if (input.pricingRules.length > 0) {
      await tx.pricingRule.createMany({
        data: input.pricingRules.map((r) => ({ eventId: event.id, ...switches.rule(r) })),
      });
    }

    if (input.mealPricingRules.length > 0) {
      await tx.mealPricingRule.createMany({
        data: input.mealPricingRules.map((r) => ({ eventId: event.id, ...r })),
      });
    }

    // Batch the meals into one INSERT (P1 audit M5 — was a per-meal create loop).
    // Meals whose date isn't an event day are skipped.
    const mealData = input.meals.flatMap((m) => {
      const eventDateId = dateIdByIso.get(m.date);
      if (!eventDateId) return [];
      const label = dayLabels.get(m.date);
      return [
        {
          eventId: event.id,
          eventDateId,
          mealType: m.mealType,
          price: m.price,
          isClosed: m.isClosed,
          label_cs: `${label?.cs ?? ""} – ${MEAL_LABEL_CS[m.mealType] ?? m.mealType}`,
          label_en: `${label?.en ?? ""} – ${MEAL_LABEL_EN[m.mealType] ?? m.mealType}`,
        },
      ];
    });
    if (mealData.length > 0) {
      await tx.eventMeal.createMany({ data: mealData });
    }

    return {
      id: event.id,
      snapshot: {
        title_cs: event.title_cs,
        title_en: event.title_en,
        centerId: event.centerId,
        status: event.status,
        maxRegistrations: event.maxRegistrations,
        startDate: event.startDate.toISOString(),
        endDate: event.endDate.toISOString(),
        mealDeadlineMode: event.mealDeadlineMode,
        mealRegistrationDeadline: event.mealRegistrationDeadline?.toISOString() ?? null,
        mealDeadlineDaysBefore: event.mealDeadlineDaysBefore,
        mealDeadlineTime: event.mealDeadlineTime,
        mealDeadlinesPerDay: perDayForAudit(deadline.perDay),
        mealHelpOffer: event.mealHelpOffer,
        doorPinEnabled: event.doorPinEnabled,
        doorPinDays: doorPinDaysForAudit(doorPins.perDay),
        dailyRateEnabled: event.dailyRateEnabled,
        programEnabled: event.programEnabled,
      },
    };
  });

  let created: Awaited<ReturnType<typeof create>>;
  try {
    created = await create();
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    created = await create();
  }

  // Audit AFTER the transaction commits — best-effort, never blocks the write (P4).
  await logAuditEvent({
    userId: ctx.userId,
    ip: ctx.ip,
    action: "event.create",
    entityType: "Event",
    entityId: created.id,
    newData: created.snapshot,
  });

  return { id: created.id };
}

// Dashboard counts, role-scoped (invariant 20). ADMIN: only events they created
// + the registrations on those events; SUPER_ADMIN: all. Soft-deleted rows
// (deletedAt) are excluded on both entities.
export async function getAdminDashboardCounts(
  ctx: AdminContext,
): Promise<{ events: number; registrations: number }> {
  // ADMIN is scoped to the events of their assigned centres (not by who created
  // them — a centre can have several admins; invariant 20). SUPER_ADMIN: all.
  const ownEvents = ctx.role === "ADMIN" ? { centerId: { in: ctx.centerIds } } : {};
  const [events, registrations] = await Promise.all([
    prisma.event.count({ where: { deletedAt: null, ...ownEvents } }),
    prisma.registration.count({
      where: {
        deletedAt: null,
        // A registration belongs to an admin iff its event is theirs.
        event: { deletedAt: null, ...ownEvents },
      },
    }),
  ]);
  return { events, registrations };
}

// ADMIN sees all events of their assigned centres; SUPER_ADMIN sees all
// (invariant 20). Scope is by centre, not by creator — a centre may have several
// admins who all manage its events.
export async function listAdminEvents(ctx: AdminContext): Promise<AdminEventListItem[]> {
  const now = new Date();
  const events = await prisma.event.findMany({
    where: {
      deletedAt: null,
      ...(ctx.role === "ADMIN" ? { centerId: { in: ctx.centerIds } } : {}),
    },
    include: { center: true },
    orderBy: { startDate: "desc" },
  });

  return events.map((e) => ({
    id: e.id,
    title_cs: e.title_cs,
    title_en: e.title_en,
    status: e.status,
    startDate: toIsoDay(e.startDate),
    endDate: toIsoDay(e.endDate),
    center: { id: e.center.id, name_cs: e.center.name_cs, name_en: e.center.name_en },
    editable: isEventEditable({ status: e.status, endDate: e.endDate }, now),
  }));
}

// ─── Admin event edit (P2.5 — scalar fields + status only, §0 decision 1) ──────

// The edit form needs everything the detail DTO has plus a couple of admin-only
// scalars (centerId for the read-only display, maxRegistrations for the form).
export type EventEditDTO = EventDetailDTO & {
  centerId: string;
  maxRegistrations: number | null;
  // How many registrations reference this event (any status, incl. soft-deleted).
  // A DRAFT with zero is fully editable (centre/dates/pricing/meals); otherwise
  // those are locked because existing rows depend on the EventDate/EventMeal ids.
  registrationCount: number;
  // isEventEditable — false once the event is over; the edit page then shows a
  // read-only notice instead of the wizard.
  editable: boolean;
  // Door PINs (M63c) — admin-only, so ONLY here, never on EventDetailDTO (which
  // also serves the public page, where a field is serialized into the HTML
  // whether or not it is rendered). Day "YYYY-MM-DD" → PIN.
  doorPinEnabled: boolean;
  doorPins: Record<string, string>;
};

// Load an event for editing, ownership-scoped. Returns null when the event is
// missing OR (for an ADMIN) owned by someone else — the edit page maps null to
// notFound(), which also avoids confirming another admin's event exists.
export async function getEventForEdit(
  id: string,
  ctx: AdminContext,
): Promise<EventEditDTO | null> {
  const event = await prisma.event.findFirst({
    where: { id, deletedAt: null },
    include: eventDetailInclude,
  });
  if (!event) return null;
  if (ctx.role === "ADMIN" && !ctx.centerIds.includes(event.centerId)) return null;
  // Count ALL registrations (any status, incl. soft-deleted): even a soft-deleted
  // row's ParticipantMeal references this event's EventMeal ids, so the relations
  // can only be wiped/replaced when truly nothing points at them.
  const registrationCount = await prisma.registration.count({ where: { eventId: id } });
  return {
    ...toEventDetailDTO(event),
    centerId: event.centerId,
    maxRegistrations: event.maxRegistrations,
    registrationCount,
    editable: isEventEditable({ status: event.status, endDate: event.endDate }),
    doorPinEnabled: event.doorPinEnabled,
    doorPins: Object.fromEntries(
      event.dates.flatMap((d) => (d.doorPin ? [[toIsoDay(d.date), d.doorPin]] : [])),
    ),
  };
}

// Load an event for an update + assert the caller may touch it, returning the
// scalar pre-image (audit oldData), its status, and how many registrations
// reference it. Missing → 404; ADMIN-not-owner → 403.
async function loadEventForUpdate(id: string, ctx: AdminContext) {
  const event = await prisma.event.findFirst({
    where: { id, deletedAt: null },
    select: {
      centerId: true,
      title_cs: true,
      title_en: true,
      subtitle_cs: true,
      subtitle_en: true,
      description_cs: true,
      description_en: true,
      contactName: true,
      contactPhone: true,
      contactEmail: true,
      maxRegistrations: true,
      status: true,
      endDate: true,
      startDate: true,
      mealRegistrationDeadline: true,
      mealDeadlineMode: true,
      mealDeadlineDaysBefore: true,
      mealDeadlineTime: true,
      mealHelpOffer: true,
      doorPinEnabled: true,
      // In the audit pre-image, so a draft save records what the pricing
      // switches were as well as what they became (M64).
      dailyRateEnabled: true,
      programEnabled: true,
      dates: {
        select: {
          id: true,
          date: true,
          mealDeadline: true,
          doorPin: true,
          programMorningPrice: true,
          programAfternoonPrice: true,
          programEveningPrice: true,
        },
      },
      _count: { select: { registrations: true } },
    },
  });
  if (!event) throw new EventNotFoundError();
  if (ctx.role === "ADMIN" && !ctx.centerIds.includes(event.centerId)) throw new EventOwnershipError();
  const { _count, endDate, startDate, dates, ...before } = event;
  // An event that is over is read-only for every write that loads it here.
  if (!isEventEditable({ status: event.status, endDate })) throw new EventEndedError();
  return {
    before: {
      ...before,
      // The audit pre-image carries the deadline too (M63a), per-day included.
      mealDeadlinesPerDay: Object.fromEntries(
        dates.map((d) => [toIsoDay(d.date), d.mealDeadline?.toISOString() ?? null]),
      ),
      // Which days had a PIN — never the PINs (M63c).
      doorPinDays: dates.filter((d) => d.doorPin).map((d) => toIsoDay(d.date)),
    },
    status: event.status,
    registrationCount: _count.registrations,
    storedMode: event.mealDeadlineMode,
    storedDays: dates.map((d) => ({
      id: d.id,
      iso: toIsoDay(d.date),
      mealDeadline: d.mealDeadline,
      doorPin: d.doorPin,
      programMorningPrice: d.programMorningPrice,
      programAfternoonPrice: d.programAfternoonPrice,
      programEveningPrice: d.programEveningPrice,
    })),
    startIso: toIsoDay(startDate),
  };
}

// Update an existing event. A DRAFT with zero registrations is fully editable —
// centre, dates, pricing and meals are replaced wholesale (nothing depends on
// them yet) — see replaceDraftEventRelations. Otherwise only the scalar fields
// are writable (§0 decision 1): centre/startDate/endDate/relations are immutable
// because existing registrations reference those EventDate/EventMeal ids.
export async function updateEvent(
  id: string,
  input: EventUpdateInput,
  ctx: AdminContext,
): Promise<{ id: string }> {
  const { before, status, registrationCount, storedMode, storedDays, startIso } =
    await loadEventForUpdate(id, ctx);
  if (input.status !== undefined) assertStatusChangeAllowed(status, input.status, registrationCount);

  // The full payload (with relation arrays) only takes effect for an editable
  // draft; a locked event ignores centre/dates/relations even if they're sent.
  const relationsEditable = status === "DRAFT" && registrationCount === 0;
  const hasRelations =
    input.dates !== undefined &&
    input.pricingRules !== undefined &&
    input.mealPricingRules !== undefined &&
    input.meals !== undefined;
  if (relationsEditable && hasRelations) {
    return replaceDraftEventRelations(id, input, before, storedMode, ctx, storedDays);
  }

  // Whitelist: only these scalar columns are writable. Anything else in the
  // validated payload (centerId/startDate/endDate) is deliberately ignored.
  const data: Prisma.EventUpdateInput = {};
  if (input.title_cs !== undefined) data.title_cs = input.title_cs;
  if (input.title_en !== undefined) data.title_en = input.title_en;
  if (input.subtitle_cs !== undefined) data.subtitle_cs = input.subtitle_cs || null;
  if (input.subtitle_en !== undefined) data.subtitle_en = input.subtitle_en || null;
  if (input.description_cs !== undefined) data.description_cs = input.description_cs || null;
  if (input.description_en !== undefined) data.description_en = input.description_en || null;
  if (input.contactName !== undefined) data.contactName = input.contactName || null;
  if (input.contactPhone !== undefined) data.contactPhone = input.contactPhone || null;
  if (input.contactEmail !== undefined) data.contactEmail = input.contactEmail || null;
  if (input.maxRegistrations !== undefined) data.maxRegistrations = input.maxRegistrations;
  // The meal deadline stays editable on a locked event (as it always was). Its
  // days are the STORED ones — a locked save carries no dates to check against.
  const deadline = planMealDeadline(
    input,
    storedMode,
    storedDays.map((d) => d.iso),
    startIso,
  );
  Object.assign(data, deadline.event);
  // The help offer changes no price and no stored row, so it stays editable on
  // a live event like the deadline (M63b).
  if (input.mealHelpOffer !== undefined) data.mealHelpOffer = input.mealHelpOffer;
  // Door PINs (M63c): editable on a live event too — that is when they are
  // known — and checked against the stored days.
  const doorPins = planDoorPins(input, storedDays.map((d) => d.iso));
  Object.assign(data, doorPins.event);
  if (input.status !== undefined) data.status = input.status;

  // Only the days whose deadline or PIN actually changes are written, each in
  // one statement.
  const dayWrites = storedDays.flatMap((day) => {
    const patch: { mealDeadline?: Date | null; doorPin?: string | null } = {};
    if (deadline.perDay?.has(day.iso)) {
      const next = deadline.perDay.get(day.iso) ?? null;
      if ((next?.getTime() ?? null) !== (day.mealDeadline?.getTime() ?? null)) patch.mealDeadline = next;
    }
    if (doorPins.perDay?.has(day.iso)) {
      const next = doorPins.perDay.get(day.iso) ?? null;
      if (next !== day.doorPin) patch.doorPin = next;
    }
    return Object.keys(patch).length > 0 ? [{ id: day.id, ...patch }] : [];
  });

  // No writable field present (e.g. a payload of only immutable centerId/dates):
  // skip the no-op DB write AND the misleading empty-newData audit row.
  if (Object.keys(data).length === 0 && dayWrites.length === 0) return { id };

  if (dayWrites.length === 0) {
    await prisma.event.update({ where: { id }, data });
  } else {
    // The event row and its days' deadlines change together or not at all.
    await prisma.$transaction(async (tx) => {
      if (Object.keys(data).length > 0) await tx.event.update({ where: { id }, data });
      for (const { id: dayId, ...patch } of dayWrites) {
        await tx.eventDate.update({ where: { id: dayId }, data: patch });
      }
    });
  }

  await logAuditEvent({
    userId: ctx.userId,
    ip: ctx.ip,
    action: "event.update",
    entityType: "Event",
    entityId: id,
    oldData: before, // pre-image of the editable scalars (+ createdBy/status)
    // Only the fields actually changed (+ the per-day deadlines when written).
    newData: {
      ...data,
      ...(deadline.perDay ? { mealDeadlinesPerDay: perDayForAudit(deadline.perDay) } : {}),
      // The days whose PIN actually changed (a new PIN on the same days is a
      // change too) — the values stay out of the audit.
      ...(dayWrites.some((w) => "doorPin" in w)
        ? { doorPinDaysChanged: dayWrites.filter((w) => "doorPin" in w).map((w) => storedDays.find((d) => d.id === w.id)!.iso) }
        : {}),
    },
  });

  return { id };
}

// Full replace for an editable DRAFT (no registrations): updates scalars +
// centre + start/end dates, then wipes and recreates the event's dates, pricing
// rules and meals in one transaction. Safe because nothing references the old
// EventDate/EventMeal/PricingRule ids yet. numberPrefix is intentionally left
// frozen (set at create) — a draft has no registration numbers to keep in sync.
async function replaceDraftEventRelations(
  id: string,
  input: EventUpdateInput,
  before: { centerId: string },
  storedMode: MealDeadlineModeValue,
  ctx: AdminContext,
  storedDays: StoredProgramDay[] = [],
): Promise<{ id: string }> {
  // An ADMIN may only move a draft to one of their own centres (SUPER_ADMIN: any).
  if (input.centerId && ctx.role === "ADMIN" && !ctx.centerIds.includes(input.centerId)) {
    throw new EventOwnershipError();
  }

  const dates = input.dates ?? [];
  const pricingRules = input.pricingRules ?? [];
  const mealPricingRules = input.mealPricingRules ?? [];
  const meals = input.meals ?? [];
  const dayLabels = new Map(dates.map((d) => [d.date, { cs: d.label_cs, en: d.label_en }]));
  // The draft's days are about to be recreated from the payload, so the per-day
  // deadlines are checked against — and written onto — those new days.
  const deadline = planMealDeadline(
    input,
    storedMode,
    dates.map((d) => d.date),
    // The window floor is the start date; a hand-made payload without one falls
    // back to its earliest day (the wizard always sends it).
    input.startDate
      ? input.startDate.toISOString().slice(0, 10)
      : (dates.map((d) => d.date).sort()[0] ?? "1970-01-01"),
  );

  const doorPins = planDoorPins(input, dates.map((d) => d.date));
  const switches = planPricingSwitches(input, storedDays);

  await prisma.$transaction(async (tx) => {
    // 1) Scalars + centre + dates + deadline.
    const data: Prisma.EventUpdateInput = {};
    if (input.title_cs !== undefined) data.title_cs = input.title_cs;
    if (input.title_en !== undefined) data.title_en = input.title_en;
    if (input.subtitle_cs !== undefined) data.subtitle_cs = input.subtitle_cs || null;
    if (input.subtitle_en !== undefined) data.subtitle_en = input.subtitle_en || null;
    if (input.description_cs !== undefined) data.description_cs = input.description_cs || null;
    if (input.description_en !== undefined) data.description_en = input.description_en || null;
    if (input.contactName !== undefined) data.contactName = input.contactName || null;
    if (input.contactPhone !== undefined) data.contactPhone = input.contactPhone || null;
    if (input.contactEmail !== undefined) data.contactEmail = input.contactEmail || null;
    if (input.maxRegistrations !== undefined) data.maxRegistrations = input.maxRegistrations;
    if (input.status !== undefined) data.status = input.status;
    if (input.centerId !== undefined) data.center = { connect: { id: input.centerId } };
    if (input.startDate !== undefined) data.startDate = input.startDate;
    if (input.endDate !== undefined) data.endDate = input.endDate;
    Object.assign(data, deadline.event);
    if (input.mealHelpOffer !== undefined) data.mealHelpOffer = input.mealHelpOffer;
    Object.assign(data, doorPins.event);
    // The two tier sets travel with the price lists they govern, so they are
    // writable exactly where those are: an editable draft with no registrations.
    // They deliberately do NOT appear in the scalar-only whitelist above — once
    // people have registered against a set of tiers, narrowing it would orphan
    // the tier they chose.
    if (input.participationPricingTypes !== undefined) {
      data.participationPricingTypes = input.participationPricingTypes;
    }
    if (input.mealPricingTypes !== undefined) {
      data.mealPricingTypes = input.mealPricingTypes;
    }
    // The pricing switches travel with the prices too (M64) — never in the
    // locked-event path, where a changed price would re-price live registrations.
    Object.assign(data, switches.event);
    await tx.event.update({ where: { id }, data });

    // 2) Wipe old relations (EventMeal first — it references EventDate).
    await tx.eventMeal.deleteMany({ where: { eventId: id } });
    await tx.pricingRule.deleteMany({ where: { eventId: id } });
    await tx.mealPricingRule.deleteMany({ where: { eventId: id } });
    await tx.eventDate.deleteMany({ where: { eventId: id } });

    // 3) Recreate them (mirrors createEvent's relation writes).
    const dateIdByIso = new Map<string, string>();
    for (const d of dates) {
      const created = await tx.eventDate.create({
        data: {
          eventId: id,
          date: new Date(d.date),
          label_cs: d.label_cs,
          label_en: d.label_en,
          sortOrder: d.sortOrder,
          mealDeadline: deadline.perDay?.get(d.date) ?? null,
          doorPin: doorPins.perDay?.get(d.date) ?? null,
          ...switches.program(d),
        },
      });
      dateIdByIso.set(d.date, created.id);
    }
    if (pricingRules.length > 0) {
      await tx.pricingRule.createMany({
        data: pricingRules.map((r) => ({ eventId: id, ...switches.rule(r) })),
      });
    }
    if (mealPricingRules.length > 0) {
      await tx.mealPricingRule.createMany({
        data: mealPricingRules.map((r) => ({ eventId: id, ...r })),
      });
    }
    const mealData = meals.flatMap((m) => {
      const eventDateId = dateIdByIso.get(m.date);
      if (!eventDateId) return [];
      const label = dayLabels.get(m.date);
      return [
        {
          eventId: id,
          eventDateId,
          mealType: m.mealType,
          price: m.price,
          isClosed: m.isClosed,
          label_cs: `${label?.cs ?? ""} – ${MEAL_LABEL_CS[m.mealType] ?? m.mealType}`,
          label_en: `${label?.en ?? ""} – ${MEAL_LABEL_EN[m.mealType] ?? m.mealType}`,
        },
      ];
    });
    if (mealData.length > 0) {
      await tx.eventMeal.createMany({ data: mealData });
    }
  });

  await logAuditEvent({
    userId: ctx.userId,
    ip: ctx.ip,
    action: "event.update",
    entityType: "Event",
    entityId: id,
    oldData: before,
    newData: {
      centerId: input.centerId,
      startDate: input.startDate?.toISOString(),
      endDate: input.endDate?.toISOString(),
      status: input.status,
      ...deadline.event,
      mealRegistrationDeadline: deadline.event.mealRegistrationDeadline?.toISOString(),
      mealDeadlinesPerDay: perDayForAudit(deadline.perDay),
      mealHelpOffer: input.mealHelpOffer,
      doorPinEnabled: input.doorPinEnabled,
      doorPinDays: doorPinDaysForAudit(doorPins.perDay),
      dailyRateEnabled: input.dailyRateEnabled,
      programEnabled: input.programEnabled,
      replacedRelations: true,
    },
  });

  return { id };
}

// Change only the event's lifecycle status (the PATCH endpoint). Same ownership
// rules as updateEvent. The MANUAL transition; the automatic ones (close at 20:00
// on the end day, archive three days later) are written by runEventLifecycle.
export async function setEventStatus(
  id: string,
  status: EventStatusValue,
  ctx: AdminContext,
): Promise<{ id: string }> {
  const { before, registrationCount } = await loadEventForUpdate(id, ctx);

  assertStatusChangeAllowed(before.status, status, registrationCount);

  await prisma.event.update({ where: { id }, data: { status } });

  await logAuditEvent({
    userId: ctx.userId,
    ip: ctx.ip,
    action: "event.status_change",
    entityType: "Event",
    entityId: id,
    oldData: { status: before.status },
    newData: { status },
  });

  return { id };
}

export type LifecycleRunResult = {
  checked: number;
  closed: { id: string; title: string }[];
  archived: { id: string; title: string }[];
  dryRun: boolean;
};

// The scheduled job behind /api/cron/event-lifecycle: write the status the
// calendar already implies. Until this existed the column was only ever set by
// hand, and the admin list showed "Publikováno" on events months past — the
// public side was unaffected, because it derives visibility on read
// (isPubliclyVisible) and still does; this only brings the STORED status into
// line, so the admin list, its status filter and the registrations' archived
// filter tell the truth too.
//
// Idempotent by construction: each write is guarded by the status it expects to
// replace (an admin who archived the event a second earlier wins, and the row is
// simply skipped — no write, no audit entry), and a second run finds nothing to
// do. `dryRun` reports what would change without writing; the first production
// run is checked with it before the schedule is trusted. Audit entries carry a
// null actor — there is no admin behind a system write, and the Logs page shows
// such a row as "systém" — with the same before/after shape as a manual change.
export async function runEventLifecycle(
  now: Date = new Date(),
  opts: { dryRun?: boolean } = {},
): Promise<LifecycleRunResult> {
  const dryRun = opts.dryRun === true;
  // Any live event whose end day has begun could be due; the derivation decides.
  // endDate is UTC midnight of the calendar day and both instants fall later than
  // that, so `endDate <= now` is a cheap superset of what can transition.
  const candidates = await prisma.event.findMany({
    where: { deletedAt: null, status: { in: ["PUBLISHED", "CLOSED"] }, endDate: { lte: now } },
    select: { id: true, title_cs: true, status: true, endDate: true },
    orderBy: { endDate: "asc" },
  });

  const result: LifecycleRunResult = { checked: candidates.length, closed: [], archived: [], dryRun };
  for (const event of candidates) {
    const target = deriveLifecycleTransition(event, now);
    if (!target) continue;
    if (!dryRun) {
      const { count } = await prisma.event.updateMany({
        where: { id: event.id, status: event.status, deletedAt: null },
        data: { status: target },
      });
      if (count === 0) continue;
      await logAuditEvent({
        userId: null,
        ip: null,
        action: "event.status_change",
        entityType: "Event",
        entityId: event.id,
        oldData: { status: event.status },
        newData: { status: target },
      });
    }
    (target === "CLOSED" ? result.closed : result.archived).push({ id: event.id, title: event.title_cs });
  }
  return result;
}
