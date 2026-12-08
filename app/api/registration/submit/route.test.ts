// POST /api/registration/submit — the route copies only known fields from the
// validated body into the service input (anti-tampering), so a field the form
// sends but the copy forgets is dropped without a word. The kitchen-help offer
// (M63b) was exactly that: ticked, sent, valid — and never stored. The service is
// mocked; this pins what the route hands it.

import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ service: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/modules/registrations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/registrations")>()),
  submitRegistration: h.service,
}));

import { POST } from "./route";

describe("POST /api/registration/submit", () => {
  it("hands the service every participant field the form sends, the help offers included", async () => {
    h.service.mockResolvedValue({ registrationId: "r1", registrationNumber: "1", confirmationSent: true, mealsDropped: false });
    const participant = {
      fullName: "Jan Novák", ageCategory: "AGE_15_PLUS", pricingType: "STANDARD", mealPricingType: "STANDARD",
      mealType: "MEAT", mealIds: ["m1"], helpPrepMealIds: ["m2"], cookMealIds: ["m3"],
    };
    const res = await POST(
      new NextRequest("http://localhost:3000/api/registration/submit", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7" },
        body: JSON.stringify({
          eventId: "e1", arrivalDateId: "d1", arrivalTime: "MORNING", departureDateId: "d2", earlyDeparture: "NONE",
          hasAccommodation: false, honeypot: "", idempotencyKey: "123e4567-e89b-42d3-a456-426614174000",
          centerId: "c1", email: "jan@example.cz", gdprConsent: true, participants: [participant],
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(h.service.mock.calls[0]![0].participants[0]).toEqual(participant);
    expect((await res.json()).mealsDropped).toBe(false);
  });
});
