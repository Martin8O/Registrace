import { NextRequest, NextResponse } from "next/server";
import { validationError } from "@/app/api/_lib/http";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { lodgingResendSchema } from "@/lib/validation/lodging";
import { resendLodgingLink } from "@/modules/lodging/public";

// POST /api/lodging/resend — "send the link again" from the success panel. The
// link goes only to the address stored with the request, never to one sent here.
export async function POST(req: NextRequest) {
  const limited = enforceRateLimit(req, { bucket: "lodging-resend", limit: 5, windowMs: 3_600_000 });
  if (limited) return limited;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = lodgingResendSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  return NextResponse.json({ data: await resendLodgingLink(parsed.data.bookingId) });
}
