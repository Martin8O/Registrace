import { NextRequest, NextResponse } from "next/server";
import { validationError } from "@/app/api/_lib/http";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { calculatePriceSchema } from "@/lib/validation";
import { effectiveMealPricingType } from "@/lib/utils/mealPrice";
import { getPublicEventForDetail } from "@/modules/events";
import { calculatePricing } from "@/modules/pricing";
import { programPricesOf } from "@/lib/utils/programSessions";

// POST /api/registration/calculate-price — validate, load the event's pricing
// inputs from the DB (public-visible only — P1 audit H1), and recompute
// server-side via the pricing seam (zeros until P5). Prices are always
// server-authoritative (invariants 3–4). Thin wrapper — no pricing math (inv. 2).
export async function POST(req: NextRequest) {
  // Rate limit (P4): 60 price calcs / IP / minute (the form debounces, so a real
  // user stays well under; this caps scripted enumeration).
  const limited = enforceRateLimit(req, { bucket: "price", limit: 60, windowMs: 60_000 });
  if (limited) return limited;

  // Tolerate a malformed/truncated body with a clean 400 (mirrors submit) rather
  // than letting req.json() throw an unhandled 500.
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const result = calculatePriceSchema.safeParse(body);
  if (!result.success) {
    return validationError(result.error);
  }

  const event = await getPublicEventForDetail(result.data.eventId);
  if (!event) {
    return NextResponse.json({ error: "Event not found" }, { status: 404 });
  }

  const pricing = calculatePricing({
    participants: result.data.participants.map((p) => ({
      ageCategory: p.ageCategory,
      pricingType: p.pricingType,
      // A payload with no meal tier comes from a client written before M40, when
      // one tier priced both halves — so it falls back to that person's own
      // participation tier, never to STANDARD, and the quoted price stays exactly
      // what it is today. Informational only; submit recomputes authoritatively.
      mealPricingType: effectiveMealPricingType(p),
      mealIds: p.mealIds,
    })),
    pricingRules: event.pricingRules,
    mealPricingRules: event.mealPricingRules,
    meals: event.meals,
    eventDates: event.dates.map((d) => ({
      id: d.id,
      date: d.date,
      sortOrder: d.sortOrder,
      ...programPricesOf(d),
    })),
    programPayingAges: event.programPayingAges,
    arrivalDateId: result.data.arrivalDateId,
    arrivalTime: result.data.arrivalTime,
    departureDateId: result.data.departureDateId,
    earlyDeparture: result.data.earlyDeparture,
    hasAccommodation: result.data.hasAccommodation,
  });

  return NextResponse.json(pricing);
}
