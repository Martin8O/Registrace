// What a save writes for the two pricing switches (M64): "charge a day rate"
// and "charge for the programme".
//
// The switches are the wizard's state; what prices is the DATA. So a switch
// turned off is enforced here, on the server: no day rate → the day rate and the
// four arrival/departure discounts are stored as 0 while the night rate stays;
// no programme → every session price is stored as null. And, like every other
// price, the programme is written only where the price lists are: on create and
// on a draft nobody has registered for — never on a live event, where a changed
// price would re-price registrations already made.
//
// Prisma is mocked at the I/O boundary (same strategy as create-prefix.test.ts).

import { describe, it, expect, vi, beforeEach } from "vitest";
import type { AdminContext } from "@/modules/auth";
import type { EventCreateWithRelationsInput } from "@/lib/validation";

const h = vi.hoisted(() => ({
  eventCreate: vi.fn(),
  eventUpdate: vi.fn(),
  eventFindFirst: vi.fn(),
  dateCreate: vi.fn(),
  ruleCreateMany: vi.fn(),
  auditCreate: vi.fn(),
  txEventUpdate: vi.fn(),
}));

vi.mock("@/lib/db", () => {
  const tx = {
    event: { findFirst: () => Promise.resolve(null), create: h.eventCreate, update: h.txEventUpdate },
    eventDate: { create: h.dateCreate, deleteMany: vi.fn(), update: vi.fn() },
    pricingRule: { createMany: h.ruleCreateMany, deleteMany: vi.fn() },
    mealPricingRule: { createMany: vi.fn(), deleteMany: vi.fn() },
    eventMeal: { createMany: vi.fn(), deleteMany: vi.fn() },
  };
  return {
    prisma: {
      $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
      event: { findFirst: h.eventFindFirst, update: h.eventUpdate },
      eventDate: { update: vi.fn() },
    },
  };
});
vi.mock("@/lib/audit", () => ({ logAuditEvent: h.auditCreate }));

import { createEvent, updateEvent } from "./index";

const ctx = { role: "SUPER_ADMIN", userId: "u1", ip: null, centerIds: [] } as unknown as AdminContext;

const rule = {
  ageCategory: "AGE_15_PLUS",
  pricingType: "STANDARD",
  dailyRate: 200,
  nightRate: 150,
  morningArrivalDiscount: 30,
  afternoonArrivalDiscount: 50,
  eveningArrivalDiscount: 80,
  earlyDepartureDiscount: 50,
};
const day = (date: string, sortOrder: number, program: Record<string, number | null> = {}) => ({
  date,
  label_cs: "Den",
  label_en: "Day",
  sortOrder,
  ...program,
});

function payload(extra: Record<string, unknown>) {
  return {
    title_cs: "Akce",
    title_en: "Event",
    centerId: "c1",
    status: "DRAFT",
    startDate: new Date("2099-05-01T00:00:00Z"),
    endDate: new Date("2099-05-02T00:00:00Z"),
    dates: [
      day("2099-05-01", 1, { programAfternoonPrice: 100, programEveningPrice: 120 }),
      day("2099-05-02", 2, { programMorningPrice: 80 }),
    ],
    pricingRules: [rule],
    mealPricingRules: [],
    meals: [],
    ...extra,
  } as unknown as EventCreateWithRelationsInput;
}

const createdEvent = () => h.eventCreate.mock.calls[0]![0].data as Record<string, unknown>;
const createdDays = () => h.dateCreate.mock.calls.map((c) => c[0].data as Record<string, unknown>);
const createdRules = () => h.ruleCreateMany.mock.calls[0]![0].data as Record<string, unknown>[];

beforeEach(() => {
  vi.clearAllMocks();
  h.eventCreate.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
    Promise.resolve({ id: "e1", ...data, startDate: new Date(), endDate: new Date() }),
  );
  h.dateCreate.mockImplementation(({ data }: { data: { date: Date } }) =>
    Promise.resolve({ id: `d-${data.date.toISOString().slice(0, 10)}` }),
  );
  h.auditCreate.mockResolvedValue(undefined);
});

describe("creating an event", () => {
  it("without the switches: day rate on, no programme — what every older event does", async () => {
    await createEvent(payload({}), ctx);
    expect(createdEvent()).toMatchObject({ dailyRateEnabled: true, programEnabled: false });
    expect(createdRules()[0]).toMatchObject({ dailyRate: 200, eveningArrivalDiscount: 80 });
  });

  it("with the programme on, stores each day's sessions as sent", async () => {
    await createEvent(payload({ programEnabled: true }), ctx);
    expect(createdEvent()).toMatchObject({ programEnabled: true });
    expect(createdDays().map((d) => [d.programMorningPrice, d.programAfternoonPrice, d.programEveningPrice])).toEqual([
      [null, 100, 120],
      [80, null, null],
    ]);
  });

  it("with the programme off, stores no session whatever the days carry", async () => {
    await createEvent(payload({ programEnabled: false }), ctx);
    for (const d of createdDays()) {
      expect([d.programMorningPrice, d.programAfternoonPrice, d.programEveningPrice]).toEqual([null, null, null]);
    }
  });

  it("with the day rate off, stores the rate and its discounts as 0 and keeps the night rate", async () => {
    await createEvent(payload({ dailyRateEnabled: false }), ctx);
    expect(createdEvent()).toMatchObject({ dailyRateEnabled: false });
    expect(createdRules()[0]).toEqual({
      eventId: "e1",
      ageCategory: "AGE_15_PLUS",
      pricingType: "STANDARD",
      dailyRate: 0,
      nightRate: 150,
      morningArrivalDiscount: 0,
      afternoonArrivalDiscount: 0,
      eveningArrivalDiscount: 0,
      earlyDepartureDiscount: 0,
    });
  });

  it("records both switches in the audit", async () => {
    await createEvent(payload({ dailyRateEnabled: false, programEnabled: true }), ctx);
    expect(h.auditCreate.mock.calls[0]![0].newData).toMatchObject({ dailyRateEnabled: false, programEnabled: true });
  });
});

function stored(status: string, registrations: number) {
  return {
    centerId: "c1",
    title_cs: "Akce",
    title_en: "Event",
    subtitle_cs: null,
    subtitle_en: null,
    description_cs: null,
    description_en: null,
    contactName: null,
    contactPhone: null,
    contactEmail: null,
    maxRegistrations: null,
    status,
    startDate: new Date("2099-05-01T00:00:00Z"),
    endDate: new Date("2099-05-02T00:00:00Z"),
    mealRegistrationDeadline: null,
    mealDeadlineMode: "SINGLE",
    mealDeadlineDaysBefore: null,
    mealDeadlineTime: null,
    dates: [],
    _count: { registrations },
  };
}

describe("editing a draft nobody has registered for", () => {
  it("writes the switches and zeroes what they turn off", async () => {
    h.eventFindFirst.mockResolvedValue(stored("DRAFT", 0));
    await updateEvent("e1", payload({ dailyRateEnabled: false, programEnabled: true }), ctx);
    expect(h.txEventUpdate.mock.calls[0]![0].data).toMatchObject({ dailyRateEnabled: false, programEnabled: true });
    expect(createdRules()[0]).toMatchObject({ dailyRate: 0, nightRate: 150, earlyDepartureDiscount: 0 });
    expect(createdDays()[0]).toMatchObject({ programAfternoonPrice: 100, programEveningPrice: 120 });
  });

  it("audits what the switches were as well as what they became", async () => {
    h.eventFindFirst.mockResolvedValue({ ...stored("DRAFT", 0), dailyRateEnabled: true, programEnabled: false });
    await updateEvent("e1", payload({ dailyRateEnabled: false, programEnabled: true }), ctx);
    expect(h.eventFindFirst.mock.calls[0]![0].select).toMatchObject({ dailyRateEnabled: true, programEnabled: true });
    const audit = h.auditCreate.mock.calls[0]![0];
    expect(audit.oldData).toMatchObject({ dailyRateEnabled: true, programEnabled: false });
    expect(audit.newData).toMatchObject({ dailyRateEnabled: false, programEnabled: true });
  });
});

describe("editing a live event", () => {
  it.each([
    ["PUBLISHED", 0],
    ["DRAFT", 1],
  ])("%s with %i registrations: neither switch nor any session price is written", async (status, count) => {
    h.eventFindFirst.mockResolvedValue(stored(status, count));
    await updateEvent("e1", payload({ dailyRateEnabled: false, programEnabled: true }), ctx);
    const data = h.eventUpdate.mock.calls[0]![0].data as Record<string, unknown>;
    expect(data).not.toHaveProperty("dailyRateEnabled");
    expect(data).not.toHaveProperty("programEnabled");
    expect(h.dateCreate).not.toHaveBeenCalled();
    expect(h.ruleCreateMany).not.toHaveBeenCalled();
  });
});

describe("a draft saved by a tab opened before the programme existed", () => {
  it("keeps each day's stored sessions rather than wiping them", async () => {
    h.eventFindFirst.mockResolvedValue({
      ...stored("DRAFT", 0),
      programEnabled: true,
      dates: [
        { id: "x1", date: new Date("2099-05-01T00:00:00Z"), mealDeadline: null, doorPin: null,
          programMorningPrice: 100, programAfternoonPrice: null, programEveningPrice: 90 },
      ],
    });
    const old = payload({});
    (old as unknown as { dates: unknown[] }).dates = [day("2099-05-01", 1), day("2099-05-02", 2)];
    await updateEvent("e1", old, ctx);
    expect(createdDays().map((d) => [d.programMorningPrice, d.programAfternoonPrice, d.programEveningPrice])).toEqual([
      [100, null, 90],
      [null, null, null],
    ]);
  });
});
