import { describe, it, expect, vi, beforeEach } from "vitest";
import type { RegistrationSubmitInput } from "@/lib/validation";

// ─── Mock the I/O boundary, keep the real pricing engine ──────────────────────
// We test submitRegistration's CONTROL FLOW (idempotency / honeypot / capacity /
// not-found / stay-mismatch) against a mocked Prisma — no live DB exists for tests
// (Supabase is the only instance). The pricing engine runs FOR REAL so the
// persisted totalPrice reflects real arithmetic end-to-end. vi.hoisted gives the
// vi.mock factories access to the shared mock objects (factories run before imports).

const h = vi.hoisted(() => {
  const registration = {
    findUnique: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  };
  const event = { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() };
  const center = { findFirst: vi.fn() };
  const participant = { create: vi.fn() };
  const participantMeal = { createMany: vi.fn() };
  const participantMealHelp = { createMany: vi.fn() };
  const prisma = {
    registration,
    event,
    center,
    participant,
    participantMeal,
    participantMealHelp,
    // Run the transaction callback against the same mocked delegates.
    $transaction: vi.fn(),
  };
  const sendRegistrationConfirmation = vi.fn();
  return { prisma, sendRegistrationConfirmation };
});

vi.mock("@/lib/db", () => ({ prisma: h.prisma }));
vi.mock("@/lib/email", () => ({ sendRegistrationConfirmation: h.sendRegistrationConfirmation }));
vi.mock("@/modules/events", () => ({ isPubliclyVisible: () => true }));
vi.mock("@/lib/audit", () => ({ logAuditEvent: vi.fn() }));

import {
  submitRegistration,
  isEventFull,
  RegistrationCapacityError,
  RegistrationEventNotFoundError,
  RegistrationStayMismatchError,
  RegistrationPricingTypeUnavailableError,
} from "./index";

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const fakeEvent = {
  id: "evt1",
  status: "PUBLISHED",
  endDate: new Date("2030-01-01"),
  maxRegistrations: null as number | null,
  mealRegistrationDeadline: null as Date | null,
  title_cs: "Akce",
  title_en: "Event",
  startDate: new Date("2026-05-01"),
  contactName: null,
  contactPhone: null,
  contactEmail: null,
  dates: [
    { id: "d_fri", date: new Date("2026-05-01"), label_cs: "Pá", label_en: "Fri", sortOrder: 0 },
    { id: "d_sun", date: new Date("2026-05-03"), label_cs: "Ne", label_en: "Sun", sortOrder: 2 },
  ],
  meals: [
    { id: "m_b", eventDateId: "d_fri", mealType: "BREAKFAST", price: 80, isClosed: false, label_cs: "Snídaně", label_en: "Breakfast" },
  ],
  pricingRules: [
    {
      ageCategory: "AGE_15_PLUS",
      pricingType: "STANDARD",
      dailyRate: 100,
      nightRate: 50,
      morningArrivalDiscount: 0,
      afternoonArrivalDiscount: 50,
      eveningArrivalDiscount: 100,
      earlyDepartureDiscount: 80,
    },
    { ageCategory: "AGE_15_PLUS", pricingType: "SUPPORTED", dailyRate: 30, nightRate: 50, morningArrivalDiscount: 0, afternoonArrivalDiscount: 50, eveningArrivalDiscount: 100, earlyDepartureDiscount: 80 },
    { ageCategory: "AGE_15_PLUS", pricingType: "SURPLUS", dailyRate: 200, nightRate: 50, morningArrivalDiscount: 0, afternoonArrivalDiscount: 50, eveningArrivalDiscount: 100, earlyDepartureDiscount: 80 },
  ],
  // Both tier sets, all three each — the column default every event carries (M40).
  participationPricingTypes: ["STANDARD", "SUPPORTED", "SURPLUS"],
  mealPricingTypes: ["STANDARD", "SUPPORTED", "SURPLUS"],
  // Who pays the programme — the column default (M64); no day here holds a session.
  programPayingAges: ["AGE_15_PLUS"],
};

// A meal price list where the tier actually moves the price, so a test can tell
// which of the two tiers priced the breakfast.
const TIERED_MEAL_RULES = [
  { mealType: "BREAKFAST", ageCategory: "AGE_15_PLUS", pricingType: "STANDARD", price: 80 },
  { mealType: "BREAKFAST", ageCategory: "AGE_15_PLUS", pricingType: "SUPPORTED", price: 50 },
  { mealType: "BREAKFAST", ageCategory: "AGE_15_PLUS", pricingType: "SURPLUS", price: 110 },
];

const fakeCenter = { id: "c1", name_cs: "Praha", name_en: "Prague" };

const validInput: RegistrationSubmitInput = {
  eventId: "evt1",
  arrivalDateId: "d_fri",
  arrivalTime: "MORNING",
  departureDateId: "d_sun",
  earlyDeparture: "NONE",
  hasAccommodation: false,
  honeypot: "",
  idempotencyKey: "123e4567-e89b-42d3-a456-426614174000",
  centerId: "c1",
  email: "jan@example.cz",
  gdprConsent: true,
  participants: [{ fullName: "Jan Novák", ageCategory: "AGE_15_PLUS", pricingType: "STANDARD", mealType: "MEAT", mealIds: ["m_b"] }],
};

const meta = { ipAddress: "127.0.0.1", lang: "cs" as const };

// Re-establish a clean happy-path mock state before each test.
beforeEach(() => {
  vi.resetAllMocks();
  h.prisma.registration.findUnique.mockResolvedValue(null);
  h.prisma.event.findFirst.mockResolvedValue({ ...fakeEvent, maxRegistrations: null });
  h.prisma.center.findFirst.mockResolvedValue(fakeCenter);
  h.prisma.registration.count.mockResolvedValue(0);
  h.prisma.registration.create.mockResolvedValue({ id: "reg1" });
  h.prisma.registration.update.mockResolvedValue({ id: "reg1" });
  // Atomic per-event registrant counter consumed by the number allocator.
  h.prisma.event.update.mockResolvedValue({ registrationSeq: 1, numberPrefix: "26002" });
  h.prisma.participant.create.mockResolvedValue({ id: "p1" });
  h.prisma.participantMeal.createMany.mockResolvedValue({ count: 1 });
  h.prisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) =>
    cb({
      registration: h.prisma.registration,
      participant: h.prisma.participant,
      participantMeal: h.prisma.participantMeal,
      participantMealHelp: h.prisma.participantMealHelp,
      event: h.prisma.event,
    }),
  );
  h.sendRegistrationConfirmation.mockResolvedValue({ sent: true });
});

describe("submitRegistration", () => {
  it("valid payload → persists with real price and returns registrationId", async () => {
    const res = await submitRegistration(validInput, meta);

    // The HUMAN-readable number rides back out too: it is what the success
    // screen shows and what the registrant is asked to quote — the cuid says
    // nothing to them, and until M42 the screen had neither.
    expect(res).toEqual({
      registrationId: "reg1",
      registrationNumber: "260020001",
      confirmationSent: true,
      mealsDropped: false,
    });
    // Real engine: STANDARD, 3 days (sortOrder 0→2), morning (disc 0), + meal 80 = 380.
    expect(h.prisma.registration.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ totalPrice: 380 }) }),
    );
    expect(h.prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it("allocates a human-readable registration number from the event's atomic counter", async () => {
    h.prisma.event.update.mockResolvedValue({ registrationSeq: 108, numberPrefix: "26002" });

    await submitRegistration(validInput, meta);

    expect(h.prisma.event.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { registrationSeq: { increment: 1 } } }),
    );
    expect(h.prisma.registration.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ registrationNumber: "260020108" }) }),
    );
  });

  it("persists the visitor's locale so a later resend mails in their language (P6)", async () => {
    await submitRegistration(validInput, { ipAddress: "127.0.0.1", lang: "en" });

    expect(h.prisma.registration.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ locale: "en" }) }),
    );
  });

  it("duplicate idempotencyKey → returns existing row, no new insert", async () => {
    h.prisma.registration.findUnique.mockResolvedValue({ id: "existing", confirmationSentAt: new Date() });

    const res = await submitRegistration(validInput, meta);

    expect(res).toEqual({ registrationId: "existing", confirmationSent: true });
    expect(h.prisma.event.findFirst).not.toHaveBeenCalled();
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("honeypot filled → bot sentinel, nothing touches the DB", async () => {
    const res = await submitRegistration({ ...validInput, honeypot: "spam" }, meta);

    // No row exists, so there is no number to hand back — and the success panel
    // renders nothing extra without one, keeping the bot's view unchanged.
    expect(res).toEqual({
      registrationId: "bot-detected",
      registrationNumber: null,
      confirmationSent: false,
    });
    expect(h.prisma.registration.findUnique).not.toHaveBeenCalled();
  });

  it("missing event → RegistrationEventNotFoundError", async () => {
    h.prisma.event.findFirst.mockResolvedValue(null);
    await expect(submitRegistration(validInput, meta)).rejects.toBeInstanceOf(RegistrationEventNotFoundError);
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("capacity reached → RegistrationCapacityError (checked inside the transaction)", async () => {
    h.prisma.event.findFirst.mockResolvedValue({ ...fakeEvent, maxRegistrations: 1 });
    h.prisma.registration.count.mockResolvedValue(1);
    await expect(submitRegistration(validInput, meta)).rejects.toBeInstanceOf(RegistrationCapacityError);
    expect(h.prisma.registration.create).not.toHaveBeenCalled();
  });

  it("stay id not on the event → RegistrationStayMismatchError", async () => {
    await expect(
      submitRegistration({ ...validInput, arrivalDateId: "ghost" }, meta),
    ).rejects.toBeInstanceOf(RegistrationStayMismatchError);
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  // The three stay-ORDER rules (M50 moved them into lib/utils/stayRules, shared
  // with the admin full edit). Pinned here so the move provably changed nothing
  // the public submit does: same error class, nothing written.
  it.each([
    // `as const` per row, not on the array — the README counter reads the literal.
    ["departure before arrival", { arrivalDateId: "d_sun", departureDateId: "d_fri" }] as const,
    ["same-day evening arrival", { departureDateId: "d_fri", arrivalTime: "EVENING" }] as const,
    [
      "same-day after-breakfast departure without a morning arrival",
      { departureDateId: "d_fri", arrivalTime: "AFTERNOON", earlyDeparture: "AFTER_BREAKFAST" },
    ] as const,
  ])("%s → RegistrationStayMismatchError, nothing written", async (_label, stay) => {
    await expect(submitRegistration({ ...validInput, ...stay }, meta)).rejects.toBeInstanceOf(
      RegistrationStayMismatchError,
    );
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  // The form does not ask about accommodation on a one-day event; a payload that
  // still claims it (an old tab, a crafted request) must not store a bed.
  it("a one-day event stores no accommodation, whatever the payload says", async () => {
    h.prisma.event.findFirst.mockResolvedValue({ ...fakeEvent, dates: [fakeEvent.dates[0]] });
    await submitRegistration(
      { ...validInput, departureDateId: "d_fri", hasAccommodation: true },
      meta,
    );
    expect(h.prisma.registration.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ hasAccommodation: false }) }),
    );
  });

  it("a longer event keeps the accommodation the registrant chose", async () => {
    await submitRegistration({ ...validInput, hasAccommodation: true }, meta);
    expect(h.prisma.registration.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ hasAccommodation: true }) }),
    );
  });

  it("a same-day morning visit leaving after breakfast is accepted", async () => {
    const res = await submitRegistration(
      { ...validInput, departureDateId: "d_fri", arrivalTime: "MORNING", earlyDeparture: "AFTER_BREAKFAST" },
      meta,
    );
    expect(res.registrationId).toBe("reg1");
  });

  it("a failed confirmation email does not block the registration", async () => {
    h.sendRegistrationConfirmation.mockResolvedValue({ sent: false, error: "test mode" });

    const res = await submitRegistration(validInput, meta);

    // The number still comes back: invariant 6 keeps the registration, so the
    // screen must be able to show what to quote AND that no email went out.
    expect(res).toEqual({
      registrationId: "reg1",
      registrationNumber: "260020001",
      confirmationSent: false,
      mealsDropped: false,
    });
    // confirmationSentAt is only written on success → no update call here.
    expect(h.prisma.registration.update).not.toHaveBeenCalled();
  });
});

// ─── Two independent pricing tiers (M40) ──────────────────────────────────────
// The stay and the meals are priced by two separate choices. This is the boundary
// where an incoming payload's missing meal tier is filled in — and where a tier
// the event does not offer is refused.

describe("submitRegistration — the two pricing tiers", () => {
  const participant = (over: Record<string, unknown> = {}) => ({
    ...validInput,
    participants: [{ ...validInput.participants[0]!, mealIds: ["m_b"], ...over }],
  });
  const tieredEvent = (over: Record<string, unknown> = {}) => {
    h.prisma.event.findFirst.mockResolvedValue({
      ...fakeEvent,
      mealPricingRules: TIERED_MEAL_RULES,
      ...over,
    });
  };
  const participantData = () => h.prisma.participant.create.mock.calls[0]?.[0]?.data;
  const mealSnapshotPrices = () =>
    h.prisma.participantMeal.createMany.mock.calls[0]?.[0]?.data.map(
      (r: { price: number }) => r.price,
    );

  it("prices the stay and the meals from the two tiers independently", async () => {
    tieredEvent();

    await submitRegistration(
      participant({ pricingType: "SURPLUS", mealPricingType: "SUPPORTED" }),
      meta,
    );

    // Surplus room over 3 days = 600; supported breakfast = 50.
    expect(participantData()).toMatchObject({
      participationPrice: 600,
      mealPrice: 50,
      totalPrice: 650,
    });
  });

  it("persists both tiers on the participant", async () => {
    tieredEvent();

    await submitRegistration(
      participant({ pricingType: "SURPLUS", mealPricingType: "SUPPORTED" }),
      meta,
    );

    expect(participantData()).toMatchObject({
      pricingType: "SURPLUS",
      mealPricingType: "SUPPORTED",
    });
  });

  it("snapshots each meal at the MEAL tier's price, not the stay tier's", async () => {
    tieredEvent();

    await submitRegistration(
      participant({ pricingType: "SURPLUS", mealPricingType: "SUPPORTED" }),
      meta,
    );

    expect(mealSnapshotPrices()).toEqual([50]);
  });

  it("an omitted meal tier falls back to the participant's OWN tier, not STANDARD", async () => {
    // A client written before M40 sends one tier, and that tier priced its meals
    // too. Falling back to STANDARD would re-price this supported person's
    // breakfast from 50 up to 80 the moment M40a shipped.
    tieredEvent();

    await submitRegistration(participant({ pricingType: "SUPPORTED" }), meta);

    expect(participantData()).toMatchObject({ mealPrice: 50, mealPricingType: "SUPPORTED" });
    expect(mealSnapshotPrices()).toEqual([50]);
  });

  it("rejects a stay tier the event does not offer, writing nothing", async () => {
    tieredEvent({ participationPricingTypes: ["STANDARD"] });

    await expect(
      submitRegistration(participant({ pricingType: "SUPPORTED" }), meta),
    ).rejects.toBeInstanceOf(RegistrationPricingTypeUnavailableError);
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects a meal tier the event does not offer, writing nothing", async () => {
    tieredEvent({ mealPricingTypes: ["STANDARD"] });

    await expect(
      submitRegistration(
        participant({ pricingType: "STANDARD", mealPricingType: "SURPLUS" }),
        meta,
      ),
    ).rejects.toBeInstanceOf(RegistrationPricingTypeUnavailableError);
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("accepts a stay tier the event offers for meals only in the other set", async () => {
    // The two sets are independent: an event may tier its meals while charging one
    // price for the room. Nothing is propagated between them.
    tieredEvent({ participationPricingTypes: ["STANDARD"] });

    await submitRegistration(
      participant({ pricingType: "STANDARD", mealPricingType: "SURPLUS" }),
      meta,
    );

    expect(participantData()).toMatchObject({
      participationPrice: 300,
      mealPrice: 110,
      pricingType: "STANDARD",
      mealPricingType: "SURPLUS",
    });
  });
});
// ─── The confirmation email's meals carry their DAY (M43) ────────────────
// They used to arrive as ready-made sentences ("Pátek 18.9. – večeře") and were
// printed as one comma-separated run. The template groups them by day now, which
// it cannot do from a sentence — so each slot carries the day's label and that
// day's sortOrder, and the grouping keys on the order, because a label is human
// text and does not sort.

describe("submitRegistration — the meals the confirmation is given", () => {
  const mailedMeals = () =>
    h.sendRegistrationConfirmation.mock.calls[0]?.[0]?.participants[0]?.meals;

  const withMeals = (mealIds: string[]) => ({
    ...validInput,
    participants: [{ ...validInput.participants[0]!, mealIds }],
  });

  it("hands over each slot with its day, that day's order, and the meal", async () => {
    await submitRegistration(withMeals(["m_b"]), meta);
    expect(mailedMeals()).toEqual([{ day: "Pá", order: 0, mealType: "BREAKFAST" }]);
  });

  it("uses the day label of the caller's language, not the other one", async () => {
    await submitRegistration(withMeals(["m_b"]), { ...meta, lang: "en" });
    expect(mailedMeals()).toEqual([{ day: "Fri", order: 0, mealType: "BREAKFAST" }]);
  });

  it("hands over nothing for someone who ordered no meal", async () => {
    await submitRegistration(withMeals([]), meta);
    expect(mailedMeals()).toEqual([]);
  });
});

// ─── The confirmation email carries both tiers, at every age (M40c) ───────────
// The mail used to print ONE tier and blank it out under 15 — the pre-M37
// invariant 15, from when tiers were a 15+ concept. The engine never had that age
// branch, so a parent of a supported child was mailed a dash where the tier that
// produced their amount should have been.

describe("submitRegistration — the confirmation email's tiers", () => {
  const emailData = () => h.sendRegistrationConfirmation.mock.calls[0]?.[0];

  const twoPeople = (over: Record<string, unknown> = {}): RegistrationSubmitInput => ({
    ...validInput,
    participants: [
      {
        fullName: "Jan Novák",
        ageCategory: "AGE_15_PLUS",
        pricingType: "SURPLUS",
        mealPricingType: "SUPPORTED",
        mealType: "MEAT",
        mealIds: ["m_b"],
      },
      {
        // A child on a non-standard tier — the case that used to render "—".
        fullName: "Eva Malá",
        ageCategory: "AGE_8_14",
        pricingType: "SUPPORTED",
        mealPricingType: "STANDARD",
        mealType: "VEGETARIAN",
        mealIds: [],
      },
    ],
    ...over,
  });

  it("mails both tiers for an adult AND for a child", async () => {
    h.prisma.event.findFirst.mockResolvedValue({
      ...fakeEvent,
      mealPricingRules: TIERED_MEAL_RULES,
    });

    await submitRegistration(twoPeople(), meta);

    expect(emailData().participants).toEqual([
      expect.objectContaining({
        fullName: "Jan Novák",
        pricingType: "SURPLUS",
        mealPricingType: "SUPPORTED",
      }),
      expect.objectContaining({
        fullName: "Eva Malá",
        ageCategory: "AGE_8_14",
        pricingType: "SUPPORTED",
        mealPricingType: "STANDARD",
      }),
    ]);
  });

  it("mails the meal tier a missing one was filled in from, never STANDARD", async () => {
    // A pre-M40 client sends one tier; the service fills the meal tier from that
    // person's own tier. The mail must state what they were actually charged at.
    h.prisma.event.findFirst.mockResolvedValue({
      ...fakeEvent,
      mealPricingRules: TIERED_MEAL_RULES,
    });

    await submitRegistration(
      {
        ...validInput,
        participants: [
          {
            fullName: "Jan Novák",
            ageCategory: "AGE_15_PLUS",
            pricingType: "SUPPORTED",
            mealType: "MEAT",
            mealIds: ["m_b"],
          },
        ],
      },
      meta,
    );

    expect(emailData().participants[0]).toMatchObject({
      pricingType: "SUPPORTED",
      mealPricingType: "SUPPORTED",
    });
  });
});

// The event page shows "fully booked" instead of a form when this says so. It
// must count exactly what the submit counts, or the page would offer a form the
// submit refuses (or hide one it would accept).
describe("isEventFull", () => {
  it("is false without a cap, true once live registrations reach it", async () => {
    h.prisma.event.findUnique.mockResolvedValueOnce({ maxRegistrations: null });
    expect(await isEventFull("e1")).toBe(false);

    h.prisma.event.findUnique.mockResolvedValueOnce({ maxRegistrations: 2 });
    h.prisma.registration.count.mockResolvedValueOnce(1);
    expect(await isEventFull("e1")).toBe(false);

    h.prisma.event.findUnique.mockResolvedValueOnce({ maxRegistrations: 2 });
    h.prisma.registration.count.mockResolvedValueOnce(2);
    expect(await isEventFull("e1")).toBe(true);
  });

  it("counts live registrations only — a cancelled one frees its seat", async () => {
    h.prisma.event.findUnique.mockResolvedValueOnce({ maxRegistrations: 2 });
    h.prisma.registration.count.mockResolvedValueOnce(0);
    await isEventFull("e1");
    expect(h.prisma.registration.count).toHaveBeenLastCalledWith({
      where: { eventId: "e1", deletedAt: null, status: { in: ["REGISTERED", "PAID"] } },
    });
  });
});

// ─── Meal deadline per day (M63a) ─────────────────────────────────────────────
// Two meals on two days; the Friday one's day has closed, the Sunday one's not.
describe("submitRegistration — meal deadline per day", () => {
  const twoDayMeals = [
    { id: "m_b", eventDateId: "d_fri", mealType: "BREAKFAST", price: 80, isClosed: false, label_cs: "Snídaně", label_en: "Breakfast" },
    { id: "m_s", eventDateId: "d_sun", mealType: "BREAKFAST", price: 80, isClosed: false, label_cs: "Snídaně", label_en: "Breakfast" },
  ];
  const past = new Date("2020-01-01T00:00:00.000Z");
  const future = new Date("2099-01-01T00:00:00.000Z");
  const bothMeals = { ...validInput, participants: [{ ...validInput.participants[0]!, mealIds: ["m_b", "m_s"] }] };
  const storedMealIds = () =>
    (h.prisma.participantMeal.createMany.mock.calls[0]?.[0]?.data ?? []).map((r: { eventMealId: string }) => r.eventMealId);

  it("PER_DAY: strips only the closed day's meals and says so", async () => {
    h.prisma.event.findFirst.mockResolvedValue({
      ...fakeEvent,
      meals: twoDayMeals,
      mealDeadlineMode: "PER_DAY",
      dates: [
        { ...fakeEvent.dates[0]!, mealDeadline: past },
        { ...fakeEvent.dates[1]!, mealDeadline: future },
      ],
    });
    const res = await submitRegistration(bothMeals, meta);
    expect(res.mealsDropped).toBe(true);
    expect(storedMealIds()).toEqual(["m_s"]);
  });

  it("PER_DAY: a day without a deadline stays orderable", async () => {
    h.prisma.event.findFirst.mockResolvedValue({
      ...fakeEvent,
      meals: twoDayMeals,
      mealDeadlineMode: "PER_DAY",
      dates: [
        { ...fakeEvent.dates[0]!, mealDeadline: null },
        { ...fakeEvent.dates[1]!, mealDeadline: null },
      ],
    });
    const res = await submitRegistration(bothMeals, meta);
    expect(res.mealsDropped).toBe(false);
    expect(storedMealIds()).toEqual(["m_b", "m_s"]);
  });

  it("RELATIVE: a day whose 'N days before' moment has passed is closed, a far one is not", async () => {
    h.prisma.event.findFirst.mockResolvedValue({
      ...fakeEvent,
      meals: twoDayMeals,
      mealDeadlineMode: "RELATIVE",
      mealDeadlineDaysBefore: 2,
      mealDeadlineTime: "14:00",
      dates: [
        { ...fakeEvent.dates[0]!, date: new Date("2020-05-01"), mealDeadline: null },
        { ...fakeEvent.dates[1]!, date: new Date("2099-05-03"), mealDeadline: null },
      ],
    });
    const res = await submitRegistration(bothMeals, meta);
    expect(res.mealsDropped).toBe(true);
    expect(storedMealIds()).toEqual(["m_s"]);
  });

  it("SINGLE: a passed deadline still strips every meal, as before M63", async () => {
    h.prisma.event.findFirst.mockResolvedValue({
      ...fakeEvent,
      meals: twoDayMeals,
      mealDeadlineMode: "SINGLE",
      mealRegistrationDeadline: past,
    });
    const res = await submitRegistration(bothMeals, meta);
    expect(res.mealsDropped).toBe(true);
    expect(h.prisma.participantMeal.createMany).not.toHaveBeenCalled();
  });
});

// ─── Kitchen-help offer (M63b) ────────────────────────────────────────────────
describe("submitRegistration — kitchen-help offer", () => {
  const meals = [
    { id: "m_b", eventDateId: "d_fri", mealType: "BREAKFAST", price: 80, isClosed: false, label_cs: "Snídaně", label_en: "Breakfast" },
    { id: "m_l", eventDateId: "d_fri", mealType: "LUNCH", price: 80, isClosed: true, label_cs: "Oběd", label_en: "Lunch" },
  ];
  const offering = {
    ...validInput,
    participants: [{ ...validInput.participants[0]!, mealIds: [], helpPrepMealIds: ["m_b", "m_l", "bogus", "m_b"], cookMealIds: ["m_b"] }],
  };
  const helpRows = () => h.prisma.participantMealHelp.createMany.mock.calls[0]?.[0]?.data;

  it("stores only the event's served slots in the stay, once each, both kinds independently", async () => {
    h.prisma.event.findFirst.mockResolvedValue({ ...fakeEvent, meals, mealHelpOffer: true });
    await submitRegistration(offering, meta);
    expect(helpRows()).toEqual([
      { participantId: "p1", eventMealId: "m_b", kind: "PREP" },
      { participantId: "p1", eventMealId: "m_b", kind: "COOK" },
    ]);
    // …and the confirmation carries them, with their day.
    expect(h.sendRegistrationConfirmation.mock.calls[0]![0].participants[0].mealHelp).toEqual([
      { day: "Pá", order: 0, mealType: "BREAKFAST", kind: "PREP" },
      { day: "Pá", order: 0, mealType: "BREAKFAST", kind: "COOK" },
    ]);
  });

  it("an event that does not ask for help stores nothing", async () => {
    h.prisma.event.findFirst.mockResolvedValue({ ...fakeEvent, meals, mealHelpOffer: false });
    await submitRegistration(offering, meta);
    expect(h.prisma.participantMealHelp.createMany).not.toHaveBeenCalled();
    expect(h.sendRegistrationConfirmation.mock.calls[0]![0].participants[0].mealHelp).toEqual([]);
  });

  it("an offer does not order the meal — the price stays the stay's alone", async () => {
    h.prisma.event.findFirst.mockResolvedValue({ ...fakeEvent, meals, mealHelpOffer: true });
    await submitRegistration(offering, meta);
    expect(h.prisma.participantMeal.createMany).not.toHaveBeenCalled();
  });
});

// ─── Door PINs (M63c) ─────────────────────────────────────────────────────────
describe("submitRegistration — door PINs in the confirmation", () => {
  const pinned = (enabled: boolean) => ({
    ...fakeEvent,
    doorPinEnabled: enabled,
    dates: [
      { ...fakeEvent.dates[0]!, doorPin: "1111" },
      { id: "d_sat", date: new Date("2026-05-02"), label_cs: "So", label_en: "Sat", sortOrder: 1, doorPin: "2222" },
      { ...fakeEvent.dates[1]!, doorPin: "2222" },
    ],
  });

  it("mails the PINs of the stay's days, grouped, in the registrant's language", async () => {
    h.prisma.event.findFirst.mockResolvedValue(pinned(true));
    await submitRegistration(validInput, meta);
    expect(h.sendRegistrationConfirmation.mock.calls[0]![0].doorPins).toEqual([
      { pin: "1111", firstDay: "Pá", lastDay: "Pá" },
      { pin: "2222", firstDay: "So", lastDay: "Ne" },
    ]);
  });

  it("an event that does not hand out PINs mails none, even with PINs stored", async () => {
    h.prisma.event.findFirst.mockResolvedValue(pinned(false));
    await submitRegistration(validInput, meta);
    expect(h.sendRegistrationConfirmation.mock.calls[0]![0].doorPins).toEqual([]);
  });
});
