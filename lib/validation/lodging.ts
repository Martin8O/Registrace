import { z } from "zod";
import { isPhoneOrEmpty } from "./events";

// Year-round accommodation booking (M65) — the public submit payload. Client-safe
// (no Prisma import): the booking form validates with the same schema. Anything
// that needs the centre's data (types exist and are active, the stay fits the
// window and maxNights, counts match the guests' ages, capacity) is checked in
// modules/lodging, the only layer that has it loaded.

const ageCategoryValues = ["AGE_0_3", "AGE_4_7", "AGE_8_14", "AGE_15_PLUS"] as const;
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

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
  })
  .superRefine((data, ctx) => {
    if (data.honeypot !== undefined && data.honeypot !== "") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Bot detected", path: ["honeypot"] });
    }
  });

export type LodgingSubmitInput = z.infer<typeof lodgingSubmitSchema>;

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
