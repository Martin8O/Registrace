import { z } from "zod";

// ─── Enum value tuples (mirror Prisma enums; client-safe, no generated import) ──

const eventStatusValues = ["DRAFT", "PUBLISHED", "CLOSED", "ARCHIVED"] as const;
const ageCategoryValues = ["AGE_0_3", "AGE_4_7", "AGE_8_14", "AGE_15_PLUS"] as const;
const pricingTypeValues = ["STANDARD", "SUPPORTED", "SURPLUS"] as const;
const mealTypeValues = ["BREAKFAST", "LUNCH", "DINNER"] as const;
const mealDeadlineModeValues = ["SINGLE", "PER_DAY", "RELATIVE"] as const;
// "HH:MM" 00:00–23:59 (mirrors lib/utils/mealDeadline; kept literal here so this
// file stays dependency-free).
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// One of the event's two tier sets (M40). Must be non-empty, and must contain
// STANDARD: it is the DB default for a participant's tier and the fallback in
// several lookups, so an event that does not offer it is unrepresentable rather
// than merely unusual.
const pricingTypeSetSchema = z
  .array(z.enum(pricingTypeValues))
  .min(1)
  .max(pricingTypeValues.length)
  .refine((set) => set.includes("STANDARD"), {
    message: "STANDARD must always be offered",
  });

// ─── Base shape ───────────────────────────────────────────────────────────────

// String length caps (P8 item 7) — bound every free-text/id input.
export function isPhoneOrEmpty(value: string): boolean {
  const v = value.trim();
  // Digits, then the separators Czech numbers are written with — spaces, "-",
  // "/", "." and brackets — and an optional leading "+". Refusing the separators
  // made every older event stored as "603-123-456" unsavable until retyped.
  // At most 15 digits, the international maximum: two numbers typed into the one
  // field ("724 051 765 / 603 123 456") would be dialled as one.
  const digits = v.replace(/\D/g, "").length;
  return v === "" || (/^\+?[0-9\s\-/.()]+$/.test(v) && digits >= 9 && digits <= 15);
}

const eventFields = {
  centerId: z.string().min(1).max(64),
  title_cs: z.string().min(1).max(200),
  title_en: z.string().min(1).max(200),
  subtitle_cs: z.string().max(300).optional(),
  subtitle_en: z.string().max(300).optional(),
  description_cs: z.string().max(5000).optional(),
  description_en: z.string().max(5000).optional(),
  contactName: z.string().max(200).optional(),
  // Shown on the public page and dialled from it, so it must be a number: an
  // optional leading "+", then digits with the usual separators (a number pasted
  // from a web page carries non-breaking spaces), at least 9 of them. Empty
  // means "no phone". Free text (a name instead of a number) used to pass.
  contactPhone: z.string().max(50).refine(isPhoneOrEmpty, { message: "phone" }).optional(),
  // '' = no e-mail, like the phone above: the wizard holds an empty field as ''
  // until its input has been rendered, so an edit opened straight on a later
  // step (?step=4) and saved used to fail on a field nobody had touched.
  contactEmail: z.union([z.string().email().max(254), z.literal("")]).optional(),
  status: z.enum(eventStatusValues),
  maxRegistrations: z.number().int().positive().optional(),
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
  // Optional meal-ordering cut-off as a Europe/Prague wall-clock "YYYY-MM-DDTHH:mm"
  // string (a <input type="datetime-local"> value). Converted to a UTC instant in
  // the service (createEvent/updateEvent). Window enforced by requireDeadlineInWindow.
  // An empty string is accepted as an explicit "clear" signal on update (the
  // service stores null); an absent key on update means "leave unchanged".
  mealRegistrationDeadline: z
    .union([
      z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Invalid datetime"),
      z.literal(""),
    ])
    .optional(),
  // How the meal deadline is defined (M63a): SINGLE = mealRegistrationDeadline
  // above (the pre-M63 behaviour); PER_DAY = mealDeadlinesPerDay; RELATIVE =
  // mealDeadlineDaysBefore + mealDeadlineTime. Absent on update = unchanged.
  mealDeadlineMode: z.enum(mealDeadlineModeValues).optional(),
  // RELATIVE: 0–7 days before each event day (7 = the same "a week before the
  // start" floor the single deadline has), at a Prague wall-clock "HH:MM".
  mealDeadlineDaysBefore: z.number().int().min(0).max(7).optional(),
  // '' = not set (the wizard's empty time box), as for the single deadline.
  mealDeadlineTime: z.union([z.string().regex(HHMM_RE, "Invalid time"), z.literal("")]).optional(),
  // PER_DAY: one entry per event day that HAS a deadline (a day left out has
  // none). Prague wall-clock "YYYY-MM-DDTHH:mm", like the single deadline.
  mealDeadlinesPerDay: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Invalid datetime"),
      }),
    )
    .max(400)
    .optional(),
  // Offer registrants "I'll help prepare / I'll cook" for each meal (M63b).
  // Optional — absent on create = off, absent on update = unchanged.
  mealHelpOffer: z.boolean().optional(),
  // Door PINs (M63c): whether the confirmation e-mail carries them, and the PIN
  // of each event day that has one (a day left out has none). Digits, letters,
  // "#", "*", "-" and spaces, up to 20 — a keypad code, not free text.
  doorPinEnabled: z.boolean().optional(),
  doorPinsPerDay: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        pin: z.string().trim().regex(/^[0-9A-Za-z#*\- ]{1,20}$/, "Invalid PIN"),
      }),
    )
    .max(400)
    .optional(),
  // The two independent tier sets this event offers (M40): one for
  // participation/accommodation, one for meals. Optional — a payload that omits
  // them (anything written before M40) leaves the DB default of all three tiers,
  // which is exactly what every event offered before. Only an editable draft
  // actually writes them; see replaceDraftEventRelations.
  participationPricingTypes: pricingTypeSetSchema.optional(),
  mealPricingTypes: pricingTypeSetSchema.optional(),
  // Whether the event charges a day rate, and whether it charges for its
  // programme sessions (M64). Optional — absent on create = day rate on, no
  // programme (what every older event does); absent on update = unchanged. Like
  // the price lists, only an editable event's switches are written. Off means
  // the service stores the day rate + discounts as 0 / the session prices as null.
  dailyRateEnabled: z.boolean().optional(),
  programEnabled: z.boolean().optional(),
};

// ─── Relation child shapes (the full create payload) ────────────────────────────

// The ceiling on any one price or discount an admin types, whole CZK. Far above
// any real rate (the largest stored is a few hundred), and low enough that no
// stay of MAX_EVENT_DAYS, for ten people, can overflow a 32-bit price column.
export const MAX_PRICE_CZK = 100000;
// The longest event the wizard can create (its days are generated from the range).
export const MAX_EVENT_DAYS = 60;
const priceSchema = z.number().int().min(0).max(MAX_PRICE_CZK);

// One programme session's price (M64), whole CZK; null or absent = no session.
const programPriceSchema = priceSchema.nullable().optional();

const eventDateInputSchema = z.object({
  date: z.string().min(1).max(40), // ISO yyyy-mm-dd
  label_cs: z.string().min(1).max(100),
  label_en: z.string().min(1).max(100),
  sortOrder: z.number().int(),
  // The day's programme sessions (M64). Carried on the day itself, so a draft
  // whose days are re-created can never keep prices for a day it no longer has.
  programMorningPrice: programPriceSchema,
  programAfternoonPrice: programPriceSchema,
  programEveningPrice: programPriceSchema,
});

const pricingRuleInputSchema = z.object({
  ageCategory: z.enum(ageCategoryValues),
  pricingType: z.enum(pricingTypeValues),
  dailyRate: priceSchema,
  nightRate: priceSchema,
  morningArrivalDiscount: priceSchema,
  afternoonArrivalDiscount: priceSchema,
  eveningArrivalDiscount: priceSchema,
  earlyDepartureDiscount: priceSchema,
});

const eventMealInputSchema = z.object({
  date: z.string().min(1).max(40), // ISO yyyy-mm-dd — matched to the created EventDate
  mealType: z.enum(mealTypeValues),
  // Legacy flat price, kept in sync with the 15+/STANDARD meal rule (invariant 21).
  price: priceSchema,
  isClosed: z.boolean(),
});

// One cell of the event's meal price list: mealType × ageCategory × tier → price.
// A list covering all three tiers is 3 × 4 × 3 = 36 rows, which is what every
// event carried before M40; an event that offers fewer meal tiers sends only the
// cells for the tiers it offers, and requireRuleTiersInSets below is what keeps a
// list from quoting a tier its own set does not contain.
const mealPricingRuleInputSchema = z.object({
  mealType: z.enum(mealTypeValues),
  ageCategory: z.enum(ageCategoryValues),
  pricingType: z.enum(pricingTypeValues),
  price: priceSchema,
});

// ─── Date order refinement ────────────────────────────────────────────────────

function requireEndAfterStart(
  data: { startDate?: Date; endDate?: Date },
  ctx: z.RefinementCtx
): void {
  if (
    data.startDate !== undefined &&
    data.endDate !== undefined &&
    data.endDate < data.startDate
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "endDate must be on or after startDate",
      path: ["endDate"],
    });
  }
}

// The meal-ordering deadline must sit in a sensible window: not after the event's
// end date, and not more than a week before its start (both make no sense). Date
// granularity (the day component of the deadline vs the event days, all UTC).
function requireDeadlineInWindow(
  data: { startDate?: Date; endDate?: Date; mealRegistrationDeadline?: string; mealDeadlineMode?: string },
  ctx: z.RefinementCtx
): void {
  if (!data.mealRegistrationDeadline || !data.startDate || !data.endDate) return;
  // Only the SINGLE mode uses this value; the others ignore (and clear) it, so a
  // leftover in the form must not block their save.
  if (data.mealDeadlineMode !== undefined && data.mealDeadlineMode !== "SINGLE") return;
  const deadlineDay = new Date(`${data.mealRegistrationDeadline.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(deadlineDay.getTime())) return;
  const minDay = new Date(data.startDate);
  minDay.setUTCDate(minDay.getUTCDate() - 7);
  const endDay = new Date(
    `${data.endDate.toISOString().slice(0, 10)}T00:00:00.000Z`,
  );
  if (deadlineDay < new Date(`${minDay.toISOString().slice(0, 10)}T00:00:00.000Z`) || deadlineDay > endDay) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Meal deadline must be within a week before the start and no later than the end",
      path: ["mealRegistrationDeadline"],
    });
  }
}

// The two newer deadline modes (M63a). RELATIVE needs both its number of days and
// its time. PER_DAY: each entry must name a day of the event, at most once, and
// its deadline must sit between a week before the start and the end of that very
// day — a deadline after the day it closes would close nothing. Date granularity,
// as for the single deadline.
function requireDeadlineModeFields(
  data: {
    startDate?: Date;
    endDate?: Date;
    mealDeadlineMode?: string;
    mealDeadlineDaysBefore?: number;
    mealDeadlineTime?: string;
    mealDeadlinesPerDay?: { date: string; deadline: string }[];
  },
  ctx: z.RefinementCtx
): void {
  if (data.mealDeadlineMode === "RELATIVE") {
    if (data.mealDeadlineDaysBefore === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Days before required", path: ["mealDeadlineDaysBefore"] });
    }
    if (!data.mealDeadlineTime) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Time required", path: ["mealDeadlineTime"] });
    }
  }
  if (data.mealDeadlineMode !== "PER_DAY" || !data.mealDeadlinesPerDay) return;
  const startIso = data.startDate ? data.startDate.toISOString().slice(0, 10) : undefined;
  const endIso = data.endDate ? data.endDate.toISOString().slice(0, 10) : undefined;
  const minIso = data.startDate
    ? new Date(data.startDate.getTime() - 7 * 86_400_000).toISOString().slice(0, 10)
    : undefined;
  const seen = new Set<string>();
  data.mealDeadlinesPerDay.forEach((entry, i) => {
    const deadlineDay = entry.deadline.slice(0, 10);
    const outsideEvent =
      (startIso !== undefined && entry.date < startIso) || (endIso !== undefined && entry.date > endIso);
    const outsideWindow = deadlineDay > entry.date || (minIso !== undefined && deadlineDay < minIso);
    if (seen.has(entry.date) || outsideEvent || outsideWindow) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Day deadline must be within a week before the start and no later than its own day",
        path: ["mealDeadlinesPerDay", i, "deadline"],
      });
    }
    seen.add(entry.date);
  });
}

// Each door PIN entry names a day of the event, at most once (M63c). Dates are
// checked against the range when the payload carries it; a locked save carries
// none, and the service checks against the stored days instead.
function requireDoorPinDays(
  data: { startDate?: Date; endDate?: Date; doorPinsPerDay?: { date: string }[] },
  ctx: z.RefinementCtx
): void {
  if (!data.doorPinsPerDay) return;
  const startIso = data.startDate?.toISOString().slice(0, 10);
  const endIso = data.endDate?.toISOString().slice(0, 10);
  const seen = new Set<string>();
  data.doorPinsPerDay.forEach((entry, i) => {
    const outside =
      (startIso !== undefined && entry.date < startIso) || (endIso !== undefined && entry.date > endIso);
    if (seen.has(entry.date) || outside) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Door PIN day must be an event day, once", path: ["doorPinsPerDay", i, "date"] });
    }
    seen.add(entry.date);
  });
}

// A price list may only quote tiers the event actually offers, and each list is
// checked against its OWN set — participation rules against the participation
// set, meal rules against the meal set. A rule outside its set would be a price
// nobody can ever pick, and (worse) would make the two sets look wider than they
// are to anything that reads the rules instead of the sets. Skipped when a set is
// absent from the payload, because the event then keeps offering all three.
function requireRuleTiersInSets(
  data: {
    participationPricingTypes?: string[];
    mealPricingTypes?: string[];
    pricingRules?: { pricingType: string }[];
    mealPricingRules?: { pricingType: string }[];
  },
  ctx: z.RefinementCtx
): void {
  const check = (
    rules: { pricingType: string }[] | undefined,
    offered: string[] | undefined,
    path: string
  ): void => {
    if (rules === undefined || offered === undefined) return;
    rules.forEach((rule, i) => {
      if (!offered.includes(rule.pricingType)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Pricing tier ${rule.pricingType} is not offered by this event`,
          path: [path, i, "pricingType"],
        });
      }
    });
  };
  check(data.pricingRules, data.participationPricingTypes, "pricingRules");
  check(data.mealPricingRules, data.mealPricingTypes, "mealPricingRules");
}

// An event that charges for its programme must hold at least one session —
// otherwise the switch promises a charge that can never be made.
function requireProgramSession(
  data: {
    programEnabled?: boolean;
    dates?: {
      programMorningPrice?: number | null;
      programAfternoonPrice?: number | null;
      programEveningPrice?: number | null;
    }[];
  },
  ctx: z.RefinementCtx,
) {
  if (data.programEnabled !== true || !data.dates) return;
  const any = data.dates.some(
    (d) =>
      (d.programMorningPrice ?? null) !== null ||
      (d.programAfternoonPrice ?? null) !== null ||
      (d.programEveningPrice ?? null) !== null,
  );
  if (!any) ctx.addIssue({ code: "custom", path: ["programEnabled"], message: "programSession" });
}

// ─── Public schemas ───────────────────────────────────────────────────────────

export const eventCreateSchema = z
  .object(eventFields)
  .superRefine((data, ctx) => {
    requireEndAfterStart(data, ctx);
    requireDeadlineInWindow(data, ctx);
    requireDeadlineModeFields(data, ctx);
    requireDoorPinDays(data, ctx);
  });

// Full create payload = the scalar fields (one shared definition) composed with
// the relation arrays. Used by both the admin form and the POST handler.
export const eventCreateWithRelationsSchema = z
  .object({
    ...eventFields,
    dates: z.array(eventDateInputSchema).min(1).max(MAX_EVENT_DAYS),
    pricingRules: z.array(pricingRuleInputSchema),
    mealPricingRules: z.array(mealPricingRuleInputSchema),
    meals: z.array(eventMealInputSchema),
  })
  .superRefine((data, ctx) => {
    requireEndAfterStart(data, ctx);
    requireDeadlineInWindow(data, ctx);
    requireDeadlineModeFields(data, ctx);
    requireDoorPinDays(data, ctx);
    requireRuleTiersInSets(data, ctx);
    requireProgramSession(data, ctx);
  });

// Update accepts the scalar fields (all optional) AND, for a fully-editable
// DRAFT, the same relation arrays as create — the service replaces them only
// when the event is a draft with no registrations; a locked event ignores them.
export const eventUpdateSchema = z
  .object({
    ...eventFields,
    dates: z.array(eventDateInputSchema).max(MAX_EVENT_DAYS).optional(),
    pricingRules: z.array(pricingRuleInputSchema).optional(),
    mealPricingRules: z.array(mealPricingRuleInputSchema).optional(),
    meals: z.array(eventMealInputSchema).optional(),
  })
  .partial()
  .superRefine((data, ctx) => {
    requireEndAfterStart(data, ctx);
    requireDeadlineInWindow(data, ctx);
    requireDeadlineModeFields(data, ctx);
    requireDoorPinDays(data, ctx);
    requireRuleTiersInSets(data, ctx);
    requireProgramSession(data, ctx);
  });

export const eventStatusSchema = z.object({
  status: z.enum(eventStatusValues),
});

// ─── Centre schema (admin) — moved here from the centers route (P2 item 3: no
// Zod schemas defined outside lib/validation) ───────────────────────────────────
export const centerCreateSchema = z.object({
  name_cs: z.string().min(1).max(200),
  name_en: z.string().min(1).max(200),
  sortOrder: z.number().int().optional(),
});

// Centre rename (P2.5) — SUPER_ADMIN only. Names are the only editable fields
// (isActive/sortOrder are not exposed in the admin UI).
export const centerUpdateSchema = z.object({
  name_cs: z.string().min(1).max(200),
  name_en: z.string().min(1).max(200),
});

// ─── Inferred types ───────────────────────────────────────────────────────────

export type EventCreateInput = z.infer<typeof eventCreateSchema>;
export type EventCreateWithRelationsInput = z.infer<typeof eventCreateWithRelationsSchema>;
export type EventUpdateInput = z.infer<typeof eventUpdateSchema>;
export type EventStatusInput = z.infer<typeof eventStatusSchema>;
export type CenterCreateInput = z.infer<typeof centerCreateSchema>;
export type CenterUpdateInput = z.infer<typeof centerUpdateSchema>;
