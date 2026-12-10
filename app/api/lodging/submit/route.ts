import { NextRequest, NextResponse } from "next/server";
import { validationError } from "@/app/api/_lib/http";
import { lodgingErrorResponse } from "@/app/api/_lib/lodging";
import { clientIp, enforceRateLimit } from "@/lib/security/rate-limit";
import { lodgingSubmitSchema } from "@/lib/validation/lodging";
import { LODGING_HONEYPOT_SENTINEL, submitLodgingBooking } from "@/modules/lodging";

// POST /api/lodging/submit — a guest's accommodation request. Public (outside
// the proxy matcher), so it limits itself: each request mails a link to the
// address given, and this is the brake on mailing someone else's address.
export async function POST(req: NextRequest) {
  const limited = enforceRateLimit(req, { bucket: "lodging-submit", limit: 10, windowMs: 3_600_000 });
  if (limited) return limited;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  // Honeypot on the raw body, before Zod: a bot gets the same 200 a person gets.
  if (typeof body === "object" && body !== null && "honeypot" in body) {
    const hp = (body as { honeypot: unknown }).honeypot;
    if (typeof hp === "string" && hp !== "") {
      console.warn(`[lodging/submit] honeypot triggered (ip: ${clientIp(req) ?? "unknown"})`);
      return NextResponse.json({ bookingId: LODGING_HONEYPOT_SENTINEL, bookingNumber: null, verificationSent: false });
    }
  }
  const parsed = lodgingSubmitSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const d = parsed.data;
  try {
    const result = await submitLodgingBooking(
      {
        centerId: d.centerId,
        checkIn: d.checkIn,
        checkOut: d.checkOut,
        items: d.items.map((i) => ({ unitTypeId: i.unitTypeId, adults: i.adults, children: i.children })),
        guests: d.guests.map((g) => ({ fullName: g.fullName, ageCategory: g.ageCategory })),
        email: d.email,
        phone: d.phone,
        guestNote: d.guestNote,
        gdprConsent: d.gdprConsent,
        idempotencyKey: d.idempotencyKey,
      },
      { ipAddress: clientIp(req), lang: d.locale ?? "cs" },
    );
    return NextResponse.json(result);
  } catch (err) {
    return lodgingErrorResponse(err);
  }
}
