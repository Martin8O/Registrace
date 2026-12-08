// modules/pricing — the pricing engine.
//
// PURE + SERVER-ONLY, with NO DB access (invariant 2). The output shape is the
// contract every call site already reads (RegistrationForm + the calculate-price
// handler + the submit service). B7 wired the seam (zeros); P5 fills in the real
// arithmetic in place — no call-site change (decision 14). Prices are always
// recomputed here server-side before any DB write (invariants 3–4). Discounts
// are SUBTRACTED, accommodation adds nightRate × (days − 1), and participation is
// floored at 0 (SESSION_BOOTSTRAP §D.7). All values are whole-CZK integers
// (invariant 10); inputs are already integers, so no rounding is introduced.
//
// BOTH halves of a participant's price are DATA-DRIVEN by (ageCategory, tier) —
// no age and no tier is hard-coded anywhere in this file. Since M40 the two halves
// read TWO INDEPENDENT tiers: participation uses pricingType, meals use
// mealPricingType, and neither is derived from the other:
//
//  • Participation comes from the matching PricingRule (revised invariant 15,
//    M30). Young children (0–3/4–7) carry a 0-rate rule → 0; ages 8–14 follow the
//    event's configured rate (0 in most events, but real BDC courses charge them,
//    e.g. 100 CZK/day); 15+ uses the tier rate. Arrival/early-departure discounts
//    apply only to 15+ purely because child rules carry 0 discounts — not via any
//    age branch here.
//
//  • Meals come from the matching MealPricingRule (invariant 21, M37). Before it,
//    a meal cost the same for everyone, so a child's lunch could not be cheaper
//    and the supported/surplus tiers priced only participation. The tier now
//    applies at every age (revised invariant 15 again), which is why the lookup
//    keys on both fields for meals exactly as it does for participation — with
//    the participant's MEAL tier, which M40 made a separate choice from the one
//    that prices their stay.
//
// An event with NO meal price list at all falls back to the flat EventMeal.price
// (invariant 21) — that is what every event charged before M37, so a row the
// backfill somehow missed keeps billing today's price instead of silently
// dropping to 0. The fallback is per-event, not per-combination: a configured
// event whose 8–14/SURPLUS breakfast is deliberately 0 has a rule saying 0, and
// that 0 is honoured rather than being read as "unpriced".
//
// Participation also carries the PROGRAMME (M64): the sessions the stay covers,
// priced per event day and part of the day, paid by the ages the event lists in
// programPayingAges, the same for every tier. It is added after the floor, and
// whether or not a PricingRule matches — a missing rule must not make the
// programme free. An event without a day rate simply stores 0 in it (the service
// zeroes it on save), so nothing here reads the event's switches.

import { resolveMealPrice } from "@/lib/utils/mealPrice";
import { programPriceFor, sessionsCovered } from "@/lib/utils/programSessions";

export type PricingParticipantInput = {
  ageCategory: string;
  // The PARTICIPATION / accommodation tier.
  pricingType?: string;
  // The MEAL tier, independent of the one above (M40). The engine uses it
  // literally — deciding what an absent meal tier means is the caller's job, and
  // every caller that takes an outside payload substitutes that participant's
  // participation tier before calling in (see lib/utils/mealPrice).
  mealPricingType?: string;
  mealIds: string[];
};

export type PricingRuleInput = {
  ageCategory: string;
  pricingType: string;
  dailyRate: number;
  nightRate: number;
  morningArrivalDiscount: number;
  afternoonArrivalDiscount: number;
  eveningArrivalDiscount: number;
  earlyDepartureDiscount: number;
};

export type PricingMealInput = {
  id: string;
  eventDateId: string;
  mealType: string;
  // Legacy flat price — only consulted for an event with no meal price list.
  price: number;
  isClosed: boolean;
};

export type PricingMealRuleInput = {
  mealType: string;
  ageCategory: string;
  pricingType: string;
  price: number;
};

export type PricingEventDateInput = {
  id: string;
  date: string;
  sortOrder: number;
  // The day's programme session prices (M64); null = no session. Required, so no
  // caller can forget to load them and price the programme at 0.
  programMorningPrice: number | null;
  programAfternoonPrice: number | null;
  programEveningPrice: number | null;
};

export type PricingInput = {
  participants: PricingParticipantInput[];
  pricingRules: PricingRuleInput[];
  // The event's meal price list. Optional so a caller that predates M37 (and any
  // event without one) still prices meals at the flat PricingMealInput.price.
  mealPricingRules?: PricingMealRuleInput[];
  meals: PricingMealInput[];
  eventDates: PricingEventDateInput[];
  arrivalDateId: string;
  arrivalTime: string;
  departureDateId: string;
  earlyDeparture: string;
  hasAccommodation: boolean;
  // The age categories that pay the programme (Event.programPayingAges, M64).
  programPayingAges: string[];
};

export type PricingResultParticipant = {
  participationPrice: number;
  mealPrice: number;
  subtotal: number;
};

export type PricingResult = {
  participants: PricingResultParticipant[];
  totalPrice: number;
};

// Inclusive day count between the arrival and departure event-dates, by their
// sortOrder. Returns 0 when either id is unknown or the order is degenerate
// (departure before arrival) — calculate-price calls us mid-edit, where the stay
// can be transiently invalid, so the engine must never produce nonsense.
function participationDays(
  arrivalDateId: string,
  departureDateId: string,
  eventDates: PricingEventDateInput[],
): number {
  const order = new Map(eventDates.map((d) => [d.id, d.sortOrder]));
  const a = order.get(arrivalDateId);
  const d = order.get(departureDateId);
  if (a === undefined || d === undefined) return 0;
  const days = d - a + 1;
  return days > 0 ? days : 0;
}

// Participation price for one participant, DATA-DRIVEN by the matching PricingRule
// (revised invariant 15 — see header). The rule's dailyRate decides who pays:
// young children (0–3/4–7) carry a 0-rate rule → 0; ages 8–14 follow the event's
// configured rate (0 in most events, but e.g. 100 in a course that charges them);
// 15+ uses the tier rate. Arrival/early-departure discounts and night rate also
// come from the rule, so a category meant to have no discounts simply carries 0s.
// A missing rule or a degenerate stay yields 0 — graceful, never throws.
function participationPriceFor(
  participant: PricingParticipantInput,
  input: PricingInput,
): number {
  const days = participationDays(input.arrivalDateId, input.departureDateId, input.eventDates);
  if (days <= 0) return 0;

  const program = programPriceFor(
    participant.ageCategory,
    input.programPayingAges,
    input,
    input.eventDates,
  );

  const pricingType = participant.pricingType ?? "STANDARD";
  const rule = input.pricingRules.find(
    (r) => r.ageCategory === participant.ageCategory && r.pricingType === pricingType,
  );
  if (!rule) return program;

  let price = rule.dailyRate * days;

  // *Discount fields are SUBTRACTED (invariant note).
  if (input.arrivalTime === "MORNING") price -= rule.morningArrivalDiscount;
  else if (input.arrivalTime === "AFTERNOON") price -= rule.afternoonArrivalDiscount;
  else if (input.arrivalTime === "EVENING") price -= rule.eveningArrivalDiscount;

  if (input.earlyDeparture === "AFTER_BREAKFAST") price -= rule.earlyDepartureDiscount;

  // Accommodation adds nights, which is one fewer than the inclusive day count.
  if (input.hasAccommodation) price += rule.nightRate * (days - 1);

  // The floor covers the day rate, its discounts and the nights; the programme
  // comes after it, so an over-large discount can never eat programme money.
  return Math.max(0, price) + program;
}

// Meal price for one participant: sum of each UNIQUE selected meal's price, but
// only for meals that exist on this event and are open. Unknown / closed ids
// contribute 0 (mirrors the submit service, which drops them before persisting).
//
// Each slot is priced for THIS participant's (ageCategory, MEAL tier) from the
// event's meal price list — so a child's lunch and an adult's lunch on the same
// day cost different amounts (invariant 21). Applies to every age: children pay
// for meals even when their participation is 0. Since M40 the meal tier is the
// participant's own second choice, so someone in a surplus room may still eat at
// the supported price; nothing here reads the participation tier.
function mealPriceFor(participant: PricingParticipantInput, input: PricingInput): number {
  const mealById = new Map(input.meals.map((m) => [m.id, m]));
  let total = 0;
  for (const id of new Set(participant.mealIds)) {
    const meal = mealById.get(id);
    if (meal && !meal.isClosed) {
      total += resolveMealPrice(meal.mealType, participant, input.mealPricingRules, meal.price);
    }
  }
  return total;
}

export function calculatePricing(input: PricingInput): PricingResult {
  const participants = input.participants.map((p) => {
    // Both halves are fully data-driven by (ageCategory, pricingType): the
    // PricingRule's dailyRate for participation, the MealPricingRule's price for
    // each meal. No age and no tier is hard-coded here (invariants 15 + 21).
    const participationPrice = participationPriceFor(p, input);
    const mealPrice = mealPriceFor(p, input);
    return {
      participationPrice,
      mealPrice,
      subtotal: participationPrice + mealPrice,
    };
  });

  return {
    participants,
    totalPrice: participants.reduce((sum, p) => sum + p.subtotal, 0),
  };
}

// ─── The stay price, day by day (the export's settlement sheet) ───────────────
// participationPriceFor's arithmetic spread over the event days the stay covers,
// so a settlement can show how much of the money falls on which day:
//   • the day rate on every day of the stay, less the arrival discount on the
//     arrival day and the early-departure discount on the departure day;
//   • the night rate on every day followed by a night on site — every day of the
//     stay but the last, and only with accommodation;
//   • the programme sessions the stay covers that day (M64), for a paying age —
//     with or without a matching PricingRule.
// The shares add up to participationPriceFor exactly, except where that floors a
// negative price at 0 (discounts larger than the stay); the all-shapes test in
// index.test.ts holds the two together. They are deliberately not one function:
// the price counts days by the distance between the two sortOrders, the split
// walks the event days that exist, and the two differ only on an event whose
// day numbering has gaps — none does, but the price must not move to find out.
// A caller settling stored registrations reconciles against the stored price,
// which is the authority.
export type StayDayShare = { dateId: string; dayRate: number; night: number; program: number };

export function participationByDay(
  participant: Pick<PricingParticipantInput, "ageCategory" | "pricingType">,
  input: Omit<PricingInput, "participants" | "meals" | "mealPricingRules">,
): StayDayShare[] {
  const pricingType = participant.pricingType ?? "STANDARD";
  const rule = input.pricingRules.find(
    (r) => r.ageCategory === participant.ageCategory && r.pricingType === pricingType,
  );
  const order = new Map(input.eventDates.map((d) => [d.id, d.sortOrder]));
  const a = order.get(input.arrivalDateId);
  const d = order.get(input.departureDateId);
  if (a === undefined || d === undefined || d < a) return [];

  const programByDay = new Map<string, number>();
  if (input.programPayingAges.includes(participant.ageCategory)) {
    for (const s of sessionsCovered(input, input.eventDates)) {
      programByDay.set(s.dateId, (programByDay.get(s.dateId) ?? 0) + s.price);
    }
  }
  // No rule: no day rate and no night, but the programme is still owed.
  if (!rule) {
    return [...input.eventDates]
      .filter((day) => day.sortOrder >= a && day.sortOrder <= d)
      .sort((x, y) => x.sortOrder - y.sortOrder)
      .map((day) => ({ dateId: day.id, dayRate: 0, night: 0, program: programByDay.get(day.id) ?? 0 }))
      .filter((share) => share.program > 0);
  }

  const arrivalDiscount =
    input.arrivalTime === "MORNING"
      ? rule.morningArrivalDiscount
      : input.arrivalTime === "AFTERNOON"
        ? rule.afternoonArrivalDiscount
        : input.arrivalTime === "EVENING"
          ? rule.eveningArrivalDiscount
          : 0;
  const departureDiscount =
    input.earlyDeparture === "AFTER_BREAKFAST" ? rule.earlyDepartureDiscount : 0;

  return [...input.eventDates]
    .filter((day) => day.sortOrder >= a && day.sortOrder <= d)
    .sort((x, y) => x.sortOrder - y.sortOrder)
    .map((day) => ({
      dateId: day.id,
      dayRate:
        rule.dailyRate -
        (day.sortOrder === a ? arrivalDiscount : 0) -
        (day.sortOrder === d ? departureDiscount : 0),
      night: input.hasAccommodation && day.sortOrder < d ? rule.nightRate : 0,
      program: programByDay.get(day.id) ?? 0,
    }));
}
