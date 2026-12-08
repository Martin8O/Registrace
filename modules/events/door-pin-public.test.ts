// Door PINs (M63c) are admin-only data. The public event page renders from
// getPublicEventForDetail, and every field of its DTO is serialized into the
// page's HTML (server → client props) whether or not anything renders it — so
// the guard is that the DTO never carries a PIN, pinned here on a row that has
// one on every day.

import { describe, it, expect, vi } from "vitest";

const row = {
  id: "e1", title_cs: "Kurz", title_en: "Course", subtitle_cs: null, subtitle_en: null,
  description_cs: null, description_en: null, contactName: null, contactPhone: null, contactEmail: null,
  status: "PUBLISHED", startDate: new Date("2099-01-01T00:00:00.000Z"), endDate: new Date("2099-01-02T00:00:00.000Z"),
  mealRegistrationDeadline: null, mealDeadlineMode: "SINGLE", mealDeadlineDaysBefore: null, mealDeadlineTime: null,
  mealHelpOffer: false, doorPinEnabled: true,
  participationPricingTypes: ["STANDARD"], mealPricingTypes: ["STANDARD"],
  center: { id: "c1", name_cs: "Praha", name_en: "Prague" },
  dates: [
    { id: "d1", date: new Date("2099-01-01T00:00:00.000Z"), label_cs: "Čt", label_en: "Thu", sortOrder: 1, mealDeadline: null, doorPin: "4826#" },
    { id: "d2", date: new Date("2099-01-02T00:00:00.000Z"), label_cs: "Pá", label_en: "Fri", sortOrder: 2, mealDeadline: null, doorPin: "4826#" },
  ],
  meals: [], pricingRules: [], mealPricingRules: [],
};

vi.mock("@/lib/db", () => ({ prisma: { event: { findFirst: async () => row } } }));
vi.mock("@/lib/audit", () => ({ logAuditEvent: vi.fn() }));

import { getPublicEventForDetail } from "./index";

describe("the public event read", () => {
  it("carries neither the PINs nor the PIN switch", async () => {
    const dto = await getPublicEventForDetail("e1", new Date("2098-12-01T00:00:00.000Z"));
    expect(dto).not.toBeNull();
    const json = JSON.stringify(dto);
    expect(json).not.toContain("4826");
    expect(json).not.toContain("doorPin");
  });
});
