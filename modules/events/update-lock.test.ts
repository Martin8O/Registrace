// What an already-live event will and will not let an admin change.
//
// WHY THIS EXISTS: M41 asked whether a participant could ever be stranded on a
// pricing tier their event no longer offers — the state the admin tier editor
// carries a backstop for. The answer is no, and the reason is here rather than
// in the UI: `updateEvent` replaces an event's relations ONLY for a DRAFT with
// zero registrations, and its scalar whitelist does not contain either tier set.
// So the two sets are frozen from the moment anything references the event, and
// nothing — not the wizard, not a hand-rolled API call — can narrow them under a
// registration that already chose from them.
//
// That reasoning is load-bearing for the whole two-tier feature, and until now it
// lived only in a code comment and a conversation. A future refactor that adds
// `participationPricingTypes` to the whitelist "for completeness" would silently
// re-open it; this fails instead.
//
// Prisma is mocked at the I/O boundary (same strategy as submit.test.ts) — there
// is no test database, and what is asserted is the shape of the write, not the DB.

import { describe, it, expect, vi, beforeEach } from "vitest";
import type { AdminContext } from "@/modules/auth";

const h = vi.hoisted(() => ({
  eventFindFirst: vi.fn(),
  eventUpdate: vi.fn(),
  eventDateUpdate: vi.fn(),
  transaction: vi.fn(),
  auditCreate: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    event: { findFirst: h.eventFindFirst, update: h.eventUpdate },
    eventDate: { update: h.eventDateUpdate },
    $transaction: h.transaction,
  },
}));
vi.mock("@/lib/audit", () => ({ logAuditEvent: h.auditCreate }));

import {
  updateEvent,
  setEventStatus,
  EventEndedError,
  EventMealDeadlineInvalidError,
  EventDoorPinInvalidError,
  EventStatusTransitionError,
} from "./index";

const ctx = { role: "SUPER_ADMIN", userId: "u1", ip: null, centerIds: [] } as unknown as AdminContext;

// The full payload an admin's wizard posts, tier sets included.
const fullPayload = {
  centerId: "another-centre",
  title_cs: "Nový název",
  title_en: "New title",
  startDate: new Date("2027-01-01T00:00:00.000Z"),
  endDate: new Date("2027-01-03T00:00:00.000Z"),
  participationPricingTypes: ["STANDARD"],
  mealPricingTypes: ["STANDARD"],
  dates: [],
  pricingRules: [],
  mealPricingRules: [],
  meals: [],
} as unknown as Parameters<typeof updateEvent>[1];

// Far enough ahead that "the event is over" never trips a test about something else.
const FUTURE_END = new Date("2099-01-03T00:00:00.000Z");
const PAST_END = new Date("2020-01-03T00:00:00.000Z");

function existingEvent(status: string, registrations: number, endDate: Date = FUTURE_END) {
  return {
    centerId: "c1",
    title_cs: "Původní",
    title_en: "Original",
    subtitle_cs: null,
    subtitle_en: null,
    description_cs: null,
    description_en: null,
    contactName: null,
    contactPhone: null,
    contactEmail: null,
    maxRegistrations: null,
    status,
    endDate,
    startDate: new Date("2026-12-30T00:00:00.000Z"),
    mealRegistrationDeadline: null,
    mealDeadlineMode: "SINGLE",
    mealDeadlineDaysBefore: null,
    mealDeadlineTime: null,
    dates: [],
    _count: { registrations },
  };
}

const writtenData = () => h.eventUpdate.mock.calls[0]![0].data as Record<string, unknown>;

beforeEach(() => {
  h.eventFindFirst.mockReset();
  h.eventUpdate.mockReset().mockResolvedValue({ id: "e1" });
  h.transaction.mockReset();
  h.auditCreate.mockReset().mockResolvedValue(undefined);
});

describe("an event that is live or already booked", () => {
  it.each(["PUBLISHED", "CLOSED", "ARCHIVED"])(
    "%s: neither tier set is written, however the payload asks",
    async (status) => {
      h.eventFindFirst.mockResolvedValue(existingEvent(status, 0));

      await updateEvent("e1", fullPayload, ctx);

      const data = writtenData();
      expect(data).not.toHaveProperty("participationPricingTypes");
      expect(data).not.toHaveProperty("mealPricingTypes");
      // The relation-replacing path is the only one that writes them, and it
      // must not have run at all.
      expect(h.transaction).not.toHaveBeenCalled();
    },
  );

  it("a DRAFT that already has a registration is locked too — the lock is not about publishing", async () => {
    h.eventFindFirst.mockResolvedValue(existingEvent("DRAFT", 1));

    await updateEvent("e1", fullPayload, ctx);

    expect(writtenData()).not.toHaveProperty("participationPricingTypes");
    expect(h.transaction).not.toHaveBeenCalled();
  });

  it("the centre and the dates are frozen with them (registrations reference those ids)", async () => {
    h.eventFindFirst.mockResolvedValue(existingEvent("PUBLISHED", 3));

    await updateEvent("e1", fullPayload, ctx);

    const data = writtenData();
    expect(data).not.toHaveProperty("centerId");
    expect(data).not.toHaveProperty("startDate");
    expect(data).not.toHaveProperty("endDate");
  });

  it("what IS still editable goes through: the descriptive scalars", async () => {
    h.eventFindFirst.mockResolvedValue(existingEvent("PUBLISHED", 3));

    await updateEvent("e1", fullPayload, ctx);

    expect(writtenData()).toMatchObject({ title_cs: "Nový název", title_en: "New title" });
  });
});

describe("a draft nobody has registered for", () => {
  it("takes the relation path, which is the only place the tier sets are written", async () => {
    h.eventFindFirst.mockResolvedValue(existingEvent("DRAFT", 0));
    // replaceDraftEventRelations runs everything inside one transaction; running
    // it is enough to prove which path was taken.
    h.transaction.mockResolvedValue(undefined);

    await updateEvent("e1", fullPayload, ctx);

    expect(h.transaction).toHaveBeenCalledTimes(1);
    // …and it did NOT fall through to the scalar-only write.
    expect(h.eventUpdate).not.toHaveBeenCalled();
  });
});

// Martin, 2026-09-29: once an event is over it is read-only — not just the list's
// Edit link, the write itself — but a MANUAL close before the end must stay
// undoable, or one mis-click would take a live event off the web for good.
describe("an event that is over", () => {
  it.each(["PUBLISHED", "CLOSED", "ARCHIVED"])(
    "%s after 20:00 on its end day refuses the write, and nothing is written or audited",
    async (status) => {
      h.eventFindFirst.mockResolvedValue(existingEvent(status, 3, PAST_END));

      await expect(updateEvent("e1", fullPayload, ctx)).rejects.toBeInstanceOf(EventEndedError);
      expect(h.eventUpdate).not.toHaveBeenCalled();
      expect(h.transaction).not.toHaveBeenCalled();
      expect(h.auditCreate).not.toHaveBeenCalled();
    },
  );

  it("a CLOSED event whose end has not come yet stays editable, so a mistaken close can be undone", async () => {
    h.eventFindFirst.mockResolvedValue(existingEvent("CLOSED", 3));

    await updateEvent("e1", { ...fullPayload, status: "PUBLISHED" } as Parameters<typeof updateEvent>[1], ctx);

    expect(writtenData()).toMatchObject({ status: "PUBLISHED" });
  });

  it("the status endpoint refuses an event that is over too — the wizard is not the only door", async () => {
    h.eventFindFirst.mockResolvedValue(existingEvent("CLOSED", 3, PAST_END));

    await expect(setEventStatus("e1", "PUBLISHED", ctx)).rejects.toBeInstanceOf(EventEndedError);
    expect(h.eventUpdate).not.toHaveBeenCalled();
  });
});

// Un-publishing hides the event from everyone holding its link. The status
// endpoint always refused it once anyone had registered; the wizard's save did
// not, and the wizard is the only screen that changes a status.
describe("going back to draft", () => {
  it("is refused once anyone has registered", async () => {
    h.eventFindFirst.mockResolvedValue(existingEvent("PUBLISHED", 1));

    await expect(
      updateEvent("e1", { ...fullPayload, status: "DRAFT" } as Parameters<typeof updateEvent>[1], ctx),
    ).rejects.toBeInstanceOf(EventStatusTransitionError);
    expect(h.eventUpdate).not.toHaveBeenCalled();
    expect(h.auditCreate).not.toHaveBeenCalled();
  });

  it("is allowed for a published event nobody has registered for", async () => {
    h.eventFindFirst.mockResolvedValue(existingEvent("PUBLISHED", 0));

    await updateEvent("e1", { ...fullPayload, status: "DRAFT" } as Parameters<typeof updateEvent>[1], ctx);

    expect(writtenData()).toMatchObject({ status: "DRAFT" });
  });
});

// ─── Meal deadline on a locked event (M63a) ───────────────────────────────────
// A locked save carries no dates, so the per-day values are checked against —
// and written onto — the STORED days, together with the event row.
describe("meal deadline on a locked event", () => {
  const days = [
    { id: "d1", date: new Date("2099-01-01T00:00:00.000Z"), mealDeadline: null },
    { id: "d2", date: new Date("2099-01-02T00:00:00.000Z"), mealDeadline: new Date("2098-12-31T13:00:00.000Z") },
  ];
  const locked = () => ({
    ...existingEvent("PUBLISHED", 3),
    startDate: new Date("2099-01-01T00:00:00.000Z"),
    dates: days,
  });
  const runTx = () =>
    h.transaction.mockImplementation(async (cb: (tx: unknown) => unknown) =>
      cb({ event: { update: h.eventUpdate }, eventDate: { update: h.eventDateUpdate } }),
    );

  beforeEach(() => {
    h.eventDateUpdate.mockReset().mockResolvedValue({});
  });

  it("PER_DAY writes the mode and only the days that change, in one transaction", async () => {
    h.eventFindFirst.mockResolvedValue(locked());
    runTx();
    await updateEvent(
      "e1",
      {
        mealDeadlineMode: "PER_DAY",
        // d1 gets one; d2 keeps exactly its stored instant (14:00 Prague, winter).
        mealDeadlinesPerDay: [
          { date: "2099-01-01", deadline: "2098-12-30T10:00" },
          { date: "2099-01-02", deadline: "2098-12-31T14:00" },
        ],
      } as Parameters<typeof updateEvent>[1],
      ctx,
    );
    expect(h.transaction).toHaveBeenCalledTimes(1);
    expect(writtenData()).toMatchObject({ mealDeadlineMode: "PER_DAY", mealRegistrationDeadline: null });
    expect(h.eventDateUpdate).toHaveBeenCalledTimes(1);
    expect(h.eventDateUpdate.mock.calls[0]![0]).toEqual({
      where: { id: "d1" },
      data: { mealDeadline: new Date("2098-12-30T09:00:00.000Z") },
    });
  });

  it("switching away from PER_DAY clears the days' values", async () => {
    h.eventFindFirst.mockResolvedValue(locked());
    runTx();
    await updateEvent(
      "e1",
      { mealDeadlineMode: "RELATIVE", mealDeadlineDaysBefore: 2, mealDeadlineTime: "14:00" } as Parameters<typeof updateEvent>[1],
      ctx,
    );
    expect(writtenData()).toMatchObject({ mealDeadlineMode: "RELATIVE", mealDeadlineDaysBefore: 2, mealDeadlineTime: "14:00" });
    expect(h.eventDateUpdate.mock.calls.map((c) => c[0])).toEqual([{ where: { id: "d2" }, data: { mealDeadline: null } }]);
  });

  it("a day the event does not have is refused, and nothing is written", async () => {
    h.eventFindFirst.mockResolvedValue(locked());
    await expect(
      updateEvent(
        "e1",
        { mealDeadlineMode: "PER_DAY", mealDeadlinesPerDay: [{ date: "2099-01-05", deadline: "2098-12-30T10:00" }] } as Parameters<typeof updateEvent>[1],
        ctx,
      ),
    ).rejects.toBeInstanceOf(EventMealDeadlineInvalidError);
    expect(h.eventUpdate).not.toHaveBeenCalled();
  });

  it("a deadline after its own day is refused", async () => {
    h.eventFindFirst.mockResolvedValue(locked());
    await expect(
      updateEvent(
        "e1",
        { mealDeadlineMode: "PER_DAY", mealDeadlinesPerDay: [{ date: "2099-01-01", deadline: "2099-01-02T10:00" }] } as Parameters<typeof updateEvent>[1],
        ctx,
      ),
    ).rejects.toBeInstanceOf(EventMealDeadlineInvalidError);
  });

  it("a payload without a mode (an old tab) cannot plant a single deadline under PER_DAY", async () => {
    h.eventFindFirst.mockResolvedValue({ ...locked(), mealDeadlineMode: "PER_DAY" });
    await updateEvent("e1", { title_cs: "X", mealRegistrationDeadline: "2098-12-31T10:00" } as Parameters<typeof updateEvent>[1], ctx);
    expect(writtenData()).toEqual({ title_cs: "X" });
  });
});

// ─── Door PINs (M63c) ─────────────────────────────────────────────────────────
describe("door PINs", () => {
  const days = [
    { id: "d1", date: new Date("2099-01-01T00:00:00.000Z"), mealDeadline: null, doorPin: "1111" },
    { id: "d2", date: new Date("2099-01-02T00:00:00.000Z"), mealDeadline: null, doorPin: "1111" },
    { id: "d3", date: new Date("2099-01-03T00:00:00.000Z"), mealDeadline: null, doorPin: null },
  ];
  const locked = () => ({ ...existingEvent("PUBLISHED", 3), startDate: days[0]!.date, doorPinEnabled: true, dates: days });
  const runTx = () =>
    h.transaction.mockImplementation(async (cb: (tx: unknown) => unknown) =>
      cb({ event: { update: h.eventUpdate }, eventDate: { update: h.eventDateUpdate } }),
    );
  const dayPatches = () => h.eventDateUpdate.mock.calls.map((c) => ({ id: c[0].where.id, ...c[0].data }));
  type Input = Parameters<typeof updateEvent>[1];

  beforeEach(() => {
    h.eventDateUpdate.mockReset().mockResolvedValue({});
  });

  it("a live event takes new PINs onto its stored days; only the days that change are written", async () => {
    h.eventFindFirst.mockResolvedValue(locked());
    runTx();
    await updateEvent("e1", {
      doorPinEnabled: true,
      doorPinsPerDay: [
        { date: "2099-01-01", pin: "1111" },
        { date: "2099-01-02", pin: "2222" },
        { date: "2099-01-03", pin: "2222" },
      ],
    } as Input, ctx);
    expect(dayPatches()).toEqual([
      { id: "d2", doorPin: "2222" },
      { id: "d3", doorPin: "2222" },
    ]);
  });

  it("the audit names the changed days and never a PIN", async () => {
    h.eventFindFirst.mockResolvedValue(locked());
    runTx();
    await updateEvent("e1", { doorPinsPerDay: [{ date: "2099-01-01", pin: "5678" }, { date: "2099-01-02", pin: "1111" }] } as Input, ctx);
    const entry = h.auditCreate.mock.calls[0]![0];
    expect(entry.newData.doorPinDaysChanged).toEqual(["2099-01-01"]);
    const all = JSON.stringify(entry);
    expect(all).not.toContain("5678");
    expect(all).not.toContain("1111");
  });

  it("switching the PINs off keeps them — only the flag is written", async () => {
    h.eventFindFirst.mockResolvedValue(locked());
    await updateEvent("e1", { doorPinEnabled: false } as Input, ctx);
    expect(writtenData()).toEqual({ doorPinEnabled: false });
    expect(h.eventDateUpdate).not.toHaveBeenCalled();
  });

  it("a day the event does not have is refused, nothing written", async () => {
    h.eventFindFirst.mockResolvedValue(locked());
    await expect(
      updateEvent("e1", { doorPinsPerDay: [{ date: "2099-02-01", pin: "1" }] } as Input, ctx),
    ).rejects.toBeInstanceOf(EventDoorPinInvalidError);
    expect(h.eventUpdate).not.toHaveBeenCalled();
  });
});
