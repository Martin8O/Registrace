import { z } from "zod";
import { isPhoneOrEmpty } from "./events";
import { formatCzechAccount, parseCzechAccount } from "@/lib/utils/czechPayment";

// Year-round accommodation booking (M65) — the public submit payload. Client-safe
// (no Prisma import): the booking form validates with the same schema. Anything
// that needs the centre's data (types exist and are active, the stay fits the
// window and maxNights, counts match the guests' ages, capacity) is checked in
// modules/lodging, the only layer that has it loaded.

const ageCategoryValues = ["AGE_0_3", "AGE_4_7", "AGE_8_14", "AGE_15_PLUS"] as const;
// A real calendar day between 2000 and 2099. The shape alone let "2027-13-01"
// (a crash further on) and "9999-12-31" through — the day after the latter is not
// a four-digit year, so a closure to it would be stored and close nothing.
const dateString = z
  .string()
  .regex(/^20\d{2}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "date");

const lodgingItemSchema = z.object({
  unitTypeId: z.string().min(1).max(64),
  adults: z.number().int().min(0).max(10),
  children: z.number().int().min(0).max(10),
});

const lodgingGuestSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  ageCategory: z.enum(ageCategoryValues),
});

export const lodgingSubmitSchema = z
  .object({
    centerId: z.string().min(1).max(64),
    checkIn: dateString,
    checkOut: dateString,
    items: z.array(lodgingItemSchema).min(1).max(10),
    guests: z.array(lodgingGuestSchema).min(1).max(10),
    email: z.string().email().max(254),
    phone: z.string().max(50).refine(isPhoneOrEmpty, { message: "phone" }).optional(),
    guestNote: z.string().max(1000).optional(),
    gdprConsent: z.literal(true),
    idempotencyKey: z.string().uuid(),
    honeypot: z.string().max(200).optional(),
    // The page's language: the e-mails to the guest follow it.
    locale: z.enum(["cs", "en"]).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.honeypot !== undefined && data.honeypot !== "") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Bot detected", path: ["honeypot"] });
    }
  });

export type LodgingSubmitInput = z.infer<typeof lodgingSubmitSchema>;

// The price preview: the stay, the items and the guests' ages — no contact data.
export const lodgingQuoteSchema = z.object({
  centerId: z.string().min(1).max(64),
  checkIn: dateString,
  checkOut: dateString,
  items: z.array(lodgingItemSchema).min(1).max(10),
  guests: z.array(z.object({ ageCategory: z.enum(ageCategoryValues) })).min(1).max(10),
});
export type LodgingQuoteInput = z.infer<typeof lodgingQuoteSchema>;

export const lodgingResendSchema = z.object({ bookingId: z.string().min(1).max(64) });

// The token from the e-mail link: 32 random bytes, base64url (43 chars).
export const lodgingVerifyTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

// An admin's decision on a booking. `updatedAt` is the version the admin saw:
// the write lands only if nobody changed the booking since (S2).
export const lodgingDecisionSchema = z.object({
  action: z.enum(["CONFIRM", "REJECT", "CANCEL"]),
  updatedAt: z.string().datetime(),
  reason: z.string().trim().max(1000).optional(),
});

export type LodgingDecisionInput = z.infer<typeof lodgingDecisionSchema>;

// ─── Admin settings (M65c) ───────────────────────────────────────────────────

const money = z.number().int().min(0).max(100_000);
const optionalText = (max: number) => z.string().trim().max(max).optional();

// A centre's lodging switch and texts. Turning it on is refused in the service
// while the centre has no active type with a complete price list.
export const lodgingSettingsSchema = z.object({
  enabled: z.boolean(),
  maxNights: z.number().int().min(1).max(60),
  info_cs: optionalText(2000),
  info_en: optionalText(2000),
  // The centre's account for transfers, Czech form; null = none. Checked with the
  // national mod-11 rule and stored canonical, so the QR code is never built on a
  // mistyped account. Absent (an older client) keeps what is stored.
  paymentAccount: z
    .string()
    .max(40)
    .refine((v) => parseCzechAccount(v) !== null, { message: "payment_account" })
    .transform((v) => formatCzechAccount(parseCzechAccount(v)!))
    .nullable()
    .optional(),
});
export type LodgingSettingsInput = z.infer<typeof lodgingSettingsSchema>;

// One type of accommodation. PER_BED: beds sold singly, an adult and a child
// rate per night. WHOLE_UNIT: rooms/cabins sold whole — maxPersons, a price per
// number of adults (1..maxPersons, every one required) plus the child rate.
export const lodgingTypeSchema = z
  .object({
    name_cs: z.string().trim().min(1).max(100),
    name_en: z.string().trim().min(1).max(100),
    description_cs: optionalText(1000),
    description_en: optionalText(1000),
    sellMode: z.enum(["PER_BED", "WHOLE_UNIT"]),
    quantity: z.number().int().min(1).max(500),
    maxPersons: z.number().int().min(1).max(20).nullable(),
    priceAdult: money.nullable(),
    priceChild: money,
    occupancyPrices: z.array(z.object({ adults: z.number().int().min(1).max(20), pricePerNight: money })).max(20),
  })
  .superRefine((t, ctx) => {
    if (t.sellMode === "PER_BED") {
      if (t.priceAdult === null) ctx.addIssue({ code: "custom", message: "adult_price", path: ["priceAdult"] });
      return;
    }
    if (t.maxPersons === null) {
      ctx.addIssue({ code: "custom", message: "max_persons", path: ["maxPersons"] });
      return;
    }
    for (let a = 1; a <= t.maxPersons; a++) {
      if (!t.occupancyPrices.some((p) => p.adults === a)) {
        ctx.addIssue({ code: "custom", message: `occupancy_${a}`, path: ["occupancyPrices"] });
      }
    }
    if (new Set(t.occupancyPrices.map((p) => p.adults)).size !== t.occupancyPrices.length) {
      ctx.addIssue({ code: "custom", message: "occupancy_duplicate", path: ["occupancyPrices"] });
    }
  });
export type LodgingTypeInput = z.infer<typeof lodgingTypeSchema>;

// A closed period, as the admin enters it: first and LAST night, both inclusive
// (the service stores it half-open). unitTypeId null = the whole centre.
export const lodgingClosureSchema = z
  .object({
    unitTypeId: z.string().min(1).max(64).nullable(),
    firstNight: dateString,
    lastNight: dateString,
    quantity: z.number().int().min(1).max(500).nullable(),
    note: optionalText(500),
  })
  .refine((c) => c.lastNight >= c.firstNight, { message: "order", path: ["lastNight"] })
  .refine((c) => c.unitTypeId !== null || c.quantity === null, { message: "quantity_needs_type", path: ["quantity"] });
export type LodgingClosureInput = z.infer<typeof lodgingClosureSchema>;

// Taking a type out of the offer, or putting it back.
export const lodgingTypeActiveSchema = z.object({ isActive: z.boolean() });

// Whether one admin of the centre gets its new-request e-mails.
export const lodgingNotifySchema = z.object({
  userId: z.string().uuid(),
  receive: z.boolean(),
});
export type LodgingNotifyInput = z.infer<typeof lodgingNotifySchema>;

// ─── Admin handling of requests (M65e) ───────────────────────────────────────

const paymentMethodValues = ["CASH", "CARD"] as const;

// The admin's edit of a stored request: the stay (not bound by the public window
// — a guest may arrive early or stay longer; the service caps it at 60 nights),
// what is booked, who comes, the phone and the admin's own note. `confirm`
// turns a waiting request into a confirmed one in the same save. `updatedAt` is
// the version the admin saw (S2).
export const lodgingUpdateSchema = z.object({
  updatedAt: z.string().datetime(),
  checkIn: dateString,
  checkOut: dateString,
  items: z.array(lodgingItemSchema).min(1).max(10),
  guests: z.array(lodgingGuestSchema).min(1).max(10),
  phone: z.string().max(50).refine(isPhoneOrEmpty, { message: "phone" }).optional(),
  adminNote: z.string().trim().max(2000).optional(),
  confirm: z.boolean().default(false),
});
export type LodgingUpdateInput = z.infer<typeof lodgingUpdateSchema>;

// Paid / not paid, and how. Only a confirmed booking can be paid.
export const lodgingPaymentSchema = z
  .object({
    updatedAt: z.string().datetime(),
    paid: z.boolean(),
    method: z.enum(paymentMethodValues).nullable(),
  })
  .refine((p) => !p.paid || p.method !== null, { message: "method", path: ["method"] });
export type LodgingPaymentInput = z.infer<typeof lodgingPaymentSchema>;

// The bookings export: one centre, the stays overlapping [from, to] (both
// inclusive days), in the admin's language. POST body (invariant 17).
export const lodgingExportSchema = z
  .object({
    centerId: z.string().min(1).max(64),
    from: dateString,
    to: dateString,
    lang: z.enum(["cs", "en"]).default("cs"),
  })
  .refine((e) => e.to >= e.from, { message: "order", path: ["to"] });
export type LodgingExportInput = z.infer<typeof lodgingExportSchema>;
