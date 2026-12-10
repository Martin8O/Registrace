import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { validationError } from "@/app/api/_lib/http";
import { lodgingErrorResponse } from "@/app/api/_lib/lodging";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { lodgingVerifyTokenSchema } from "@/lib/validation/lodging";
import { verifyLodgingBooking } from "@/modules/lodging";

const bodySchema = z.object({ token: lodgingVerifyTokenSchema });

// POST /api/lodging/verify — the guest's click on "Complete booking" on the
// page behind the e-mail link. Only a POST holds anything: mail scanners open
// links (GET) by themselves.
export async function POST(req: NextRequest) {
  const limited = enforceRateLimit(req, { bucket: "lodging-verify", limit: 30, windowMs: 3_600_000 });
  if (limited) return limited;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  try {
    const outcome = await verifyLodgingBooking(parsed.data.token);
    return NextResponse.json({ data: outcome });
  } catch (err) {
    return lodgingErrorResponse(err);
  }
}
