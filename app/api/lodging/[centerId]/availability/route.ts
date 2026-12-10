import { NextRequest, NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { getPublicAvailability } from "@/modules/lodging/public";

// GET /api/lodging/<centre>/availability?from=YYYY-MM-DD&to=YYYY-MM-DD — free
// beds / units per offered type and night (counts only), at most 62 nights,
// clipped to the booking window. Never cached: it changes with every booking.
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ centerId: string }> }) {
  const limited = enforceRateLimit(req, { bucket: "lodging-availability", limit: 300, windowMs: 3_600_000 });
  if (limited) return limited;
  const { centerId } = await params;
  const from = req.nextUrl.searchParams.get("from") ?? "";
  const to = req.nextUrl.searchParams.get("to") ?? "";
  const data = await getPublicAvailability(centerId, from, to);
  if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ data }, { headers: { "Cache-Control": "no-store" } });
}
