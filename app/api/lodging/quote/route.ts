import { NextRequest, NextResponse } from "next/server";
import { validationError } from "@/app/api/_lib/http";
import { lodgingErrorResponse } from "@/app/api/_lib/lodging";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { lodgingQuoteSchema } from "@/lib/validation/lodging";
import { quoteLodging } from "@/modules/lodging/public";

// POST /api/lodging/quote — the form's live price and fit. Writes nothing; the
// submit prices again on the server (invariant 3).
export async function POST(req: NextRequest) {
  const limited = enforceRateLimit(req, { bucket: "lodging-quote", limit: 300, windowMs: 3_600_000 });
  if (limited) return limited;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = lodgingQuoteSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  try {
    return NextResponse.json({ data: await quoteLodging(parsed.data) });
  } catch (err) {
    return lodgingErrorResponse(err);
  }
}
