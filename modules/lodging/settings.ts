// modules/lodging/settings — what a centre's admins set up for year-round
// accommodation (M65c): the on/off switch and texts, the types with their
// prices, closed periods, who gets the new-request e-mails, and the occupancy
// grid they read it all back from.
//
// Scope: an ADMIN manages only his own centres, a SUPER_ADMIN all of them.
// Any write that can SHRINK capacity (fewer beds or units, a smaller unit, a
// deactivated type, a new closure) takes the centre lock first and is refused
// when it would leave a live booking without its place — on nights from today
// on only (S6): last summer's full house must not block this winter's change.
// Writes that only add capacity need no lock.

import { prisma } from "@/lib/db";
import { logAuditEvent } from "@/lib/audit";
import type { AdminContext } from "@/modules/auth";
import type {
  LodgingClosureInput,
  LodgingNotifyInput,
  LodgingSettingsInput,
  LodgingTypeInput,
} from "@/lib/validation/lodging";
import {
  addDays,
  fromDbDate,
  holdsCapacity,
  occupancy,
  pragueDate,
  priceListGap,
  toDbDate,
  type DateStr,
  type NightOccupancy,
  type UnitTypeInput,
} from "./engine";
import {
  canAdminSeeCentre,
  loadCentreState,
  lockCentre,
  LOCKED_TX,
  LodgingForbiddenError,
  LodgingNotFoundError,
  type CentreState,
} from "./index";

// A setting that cannot be saved as asked. `code` names the rule for the UI;
// `nights` lists where live bookings would lose their place.
export class LodgingRuleError extends Error {
  constructor(
    public readonly code:
      | "no_bookable_type"
      | "last_bookable_type"
      | "mode_locked"
      | "capacity_in_use"
      | "unit_too_small"
      | "price_list_incomplete"
      | "closure_in_past"
      | "closure_too_large"
      | "type_of_other_centre"
      | "not_an_admin_of_centre",
    public readonly nights: { unitTypeId: string; night: DateStr; held: number; capacity: number }[] = [],
  ) {
    super(`Lodging rule: ${code}`);
    this.name = "LodgingRuleError";
  }
}

// Far enough to cover every live booking (the public window is ≤ 2 years).
const FAR_FUTURE: DateStr = "2100-01-01";

async function assertCentre(centerId: string, ctx: AdminContext) {
  if (!canAdminSeeCentre(ctx, centerId)) throw new LodgingForbiddenError();
  const center = await prisma.center.findUnique({
    where: { id: centerId },
    select: { id: true, name_cs: true, name_en: true, isActive: true, paymentAccount: true },
  });
  if (!center) throw new LodgingNotFoundError("Centre not found");
  return center;
}

// The row every capacity write locks. Created (switched off) on first use.
async function ensureLodgingRow(centerId: string): Promise<void> {
  await prisma.centerLodging.upsert({ where: { centerId }, create: { centerId }, update: {} });
}

function typeInputOf(t: {
  id: string;
  sellMode: "PER_BED" | "WHOLE_UNIT";
  quantity: number;
  maxPersons: number | null;
  priceAdult: number | null;
  priceChild: number;
  isActive: boolean;
  occupancyPrices: { adults: number; pricePerNight: number }[];
}): UnitTypeInput {
  return {
    id: t.id,
    sellMode: t.sellMode,
    quantity: t.quantity,
    maxPersons: t.maxPersons,
    priceAdult: t.priceAdult,
    priceChild: t.priceChild,
    isActive: t.isActive,
    occupancyPrices: t.occupancyPrices,
  };
}

// Nights from today on where live holds plus closures exceed a type's size.
function overbookedNights(
  state: CentreState,
  typeIds: string[],
  today: DateStr,
  now: Date,
): LodgingRuleError["nights"] {
  const lastCheckOut = state.bookings.reduce((max, b) => (b.checkOut > max ? b.checkOut : max), addDays(today, 1));
  const occ = occupancy({
    from: today,
    to: lastCheckOut,
    types: [...state.types.values()],
    bookings: state.bookings,
    closures: state.closures,
    now,
  });
  const out: LodgingRuleError["nights"] = [];
  for (const typeId of typeIds) {
    for (const [night, cell] of occ.get(typeId) ?? []) {
      if (cell.held > 0 && cell.held + cell.closed > cell.capacity) {
        out.push({ unitTypeId: typeId, night, held: cell.held, capacity: cell.capacity - cell.closed });
      }
    }
  }
  return out;
}

// ─── Reading ────────────────────────────────────────────────────────────────

export type LodgingCentreListItem = {
  id: string;
  name_cs: string;
  name_en: string;
  enabled: boolean;
  activeTypes: number;
};

export async function listLodgingCentres(ctx: AdminContext): Promise<LodgingCentreListItem[]> {
  const centres = await prisma.center.findMany({
    where: {
      isActive: true,
      ...(ctx.role === "SUPER_ADMIN" ? {} : { id: { in: ctx.centerIds } }),
    },
    select: {
      id: true,
      name_cs: true,
      name_en: true,
      sortOrder: true,
      lodging: { select: { enabled: true } },
      lodgingTypes: { where: { isActive: true }, select: { id: true } },
    },
    orderBy: [{ sortOrder: "asc" }, { name_cs: "asc" }],
  });
  return centres.map((c) => ({
    id: c.id,
    name_cs: c.name_cs,
    name_en: c.name_en,
    enabled: c.lodging?.enabled ?? false,
    activeTypes: c.lodgingTypes.length,
  }));
}

export type LodgingTypeView = {
  id: string;
  name_cs: string;
  name_en: string;
  description_cs: string | null;
  description_en: string | null;
  sellMode: "PER_BED" | "WHOLE_UNIT";
  quantity: number;
  maxPersons: number | null;
  priceAdult: number | null;
  priceChild: number;
  isActive: boolean;
  occupancyPrices: { adults: number; pricePerNight: number }[];
  // Booked at least once: the way it is sold can no longer change.
  hasBookings: boolean;
};

export type LodgingSettingsView = {
  center: { id: string; name_cs: string; name_en: string };
  settings: { enabled: boolean; maxNights: number; info_cs: string; info_en: string; paymentAccount: string | null };
  types: LodgingTypeView[];
  closures: {
    id: string;
    unitTypeId: string | null;
    firstNight: DateStr;
    lastNight: DateStr; // inclusive, as the admin entered it
    quantity: number | null;
    note: string | null;
  }[];
  admins: { userId: string; email: string; receives: boolean }[];
  meId: string;
  canEditOthers: boolean;
  today: DateStr;
};

export async function getLodgingSettings(centerId: string, ctx: AdminContext): Promise<LodgingSettingsView> {
  const center = await assertCentre(centerId, ctx);
  const today = pragueDate(new Date());
  const [lodging, types, closures, admins, optOuts] = await Promise.all([
    prisma.centerLodging.findUnique({ where: { centerId } }),
    prisma.lodgingUnitType.findMany({
      where: { centerId },
      include: {
        occupancyPrices: { select: { adults: true, pricePerNight: true }, orderBy: { adults: "asc" } },
        bookingItems: { select: { id: true }, take: 1 },
      },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    }),
    prisma.lodgingClosure.findMany({
      where: { centerId, deletedAt: null, toNight: { gt: toDbDate(today) } },
      orderBy: { fromNight: "asc" },
    }),
    prisma.userCenter.findMany({
      where: { centerId, user: { role: "ADMIN" } },
      select: { user: { select: { id: true, email: true } } },
    }),
    prisma.lodgingNotifyOptOut.findMany({ where: { centerId }, select: { userId: true } }),
  ]);
  const out = new Set(optOuts.map((o) => o.userId));
  return {
    center: { id: center.id, name_cs: center.name_cs, name_en: center.name_en },
    settings: {
      enabled: lodging?.enabled ?? false,
      maxNights: lodging?.maxNights ?? 14,
      info_cs: lodging?.info_cs ?? "",
      info_en: lodging?.info_en ?? "",
      // The centre's own account (events and accommodation alike), edited here.
      paymentAccount: center.paymentAccount,
    },
    types: types.map((t) => ({
      id: t.id,
      name_cs: t.name_cs,
      name_en: t.name_en,
      description_cs: t.description_cs,
      description_en: t.description_en,
      sellMode: t.sellMode,
      quantity: t.quantity,
      maxPersons: t.maxPersons,
      priceAdult: t.priceAdult,
      priceChild: t.priceChild,
      isActive: t.isActive,
      occupancyPrices: t.occupancyPrices,
      hasBookings: t.bookingItems.length > 0,
    })),
    closures: closures.map((c) => ({
      id: c.id,
      unitTypeId: c.unitTypeId,
      firstNight: fromDbDate(c.fromNight),
      lastNight: addDays(fromDbDate(c.toNight), -1),
      quantity: c.quantity,
      note: c.note,
    })),
    admins: admins
      .map((a) => ({ userId: a.user.id, email: a.user.email, receives: !out.has(a.user.id) }))
      .sort((a, b) => a.email.localeCompare(b.email)),
    meId: ctx.userId,
    canEditOthers: ctx.role === "SUPER_ADMIN",
    today,
  };
}

// Who holds a place in the window, for the grid's "who sleeps here" bubble:
// only bookings that hold capacity now (confirmed, or waiting within their hold).
export type GridBooking = {
  id: string;
  bookingNumber: string;
  status: "PENDING" | "CONFIRMED";
  firstGuest: string | null;
  guests: number;
  checkIn: DateStr; // first night
  checkOut: DateStr; // departure day (half-open)
  // per type: beds taken (by the bed) or units taken (whole unit)
  perType: Record<string, number>;
};

export type GridClosure = {
  unitTypeId: string | null; // null = the whole centre
  firstNight: DateStr;
  lastNight: DateStr; // included
  quantity: number | null; // null = everything (of the type, or of the centre)
  note: string | null;
};

export type OccupancyGrid = {
  nights: DateStr[];
  bookings: GridBooking[];
  closures: GridClosure[];
  rows: {
    unitTypeId: string;
    name_cs: string;
    name_en: string;
    sellMode: "PER_BED" | "WHOLE_UNIT";
    // WHOLE_UNIT: how many people one unit sleeps (the grid shows places, not units).
    maxPersons: number | null;
    isActive: boolean;
    cells: NightOccupancy[];
  }[];
};

// What is held, closed and free, per type and night, for the admin's calendar.
export async function getOccupancyGrid(
  centerId: string,
  from: DateStr,
  nights: number,
  ctx: AdminContext,
  now: Date = new Date(),
): Promise<OccupancyGrid> {
  await assertCentre(centerId, ctx);
  const to = addDays(from, nights);
  const state = await loadCentreState(prisma, centerId, from, to);
  const list: DateStr[] = [];
  for (let d = from; d < to; d = addDays(d, 1)) list.push(d);
  if (!state) return { nights: list, bookings: [], closures: [], rows: [] };
  const occ = occupancy({
    from,
    to,
    types: [...state.types.values()],
    bookings: state.bookings,
    closures: state.closures,
    now,
  });
  const sellMode = new Map([...state.types.values()].map((t) => [t.id, t.sellMode]));
  const held = await prisma.lodgingBooking.findMany({
    where: {
      centerId,
      deletedAt: null,
      status: { in: ["PENDING", "CONFIRMED"] },
      checkIn: { lt: toDbDate(to) },
      checkOut: { gt: toDbDate(from) },
    },
    select: {
      id: true,
      bookingNumber: true,
      status: true,
      holdExpiresAt: true,
      deletedAt: true,
      checkIn: true,
      checkOut: true,
      items: { select: { unitTypeId: true, adults: true, children: true } },
      guests: { where: { deletedAt: null }, select: { fullName: true }, orderBy: { sortOrder: "asc" } },
    },
    orderBy: [{ checkIn: "asc" }, { bookingNumber: "asc" }],
  });
  const bookings: GridBooking[] = held
    .filter((b) => holdsCapacity({ ...b, status: b.status as "PENDING" | "CONFIRMED" }, now))
    .map((b) => {
      const perType: Record<string, number> = {};
      for (const i of b.items) {
        const taken = sellMode.get(i.unitTypeId) === "PER_BED" ? i.adults + i.children : 1;
        perType[i.unitTypeId] = (perType[i.unitTypeId] ?? 0) + taken;
      }
      return {
        id: b.id,
        bookingNumber: b.bookingNumber,
        status: b.status as "PENDING" | "CONFIRMED",
        firstGuest: b.guests[0]?.fullName ?? null,
        guests: b.guests.length,
        checkIn: fromDbDate(b.checkIn),
        checkOut: fromDbDate(b.checkOut),
        perType,
      };
    });
  const closedRows = await prisma.lodgingClosure.findMany({
    where: { centerId, deletedAt: null, fromNight: { lt: toDbDate(to) }, toNight: { gt: toDbDate(from) } },
    select: { unitTypeId: true, fromNight: true, toNight: true, quantity: true, note: true },
    orderBy: { fromNight: "asc" },
  });
  const closures: GridClosure[] = closedRows.map((c) => ({
    unitTypeId: c.unitTypeId,
    firstNight: fromDbDate(c.fromNight),
    lastNight: addDays(fromDbDate(c.toNight), -1),
    quantity: c.quantity,
    note: c.note,
  }));
  return {
    nights: list,
    bookings,
    closures,
    rows: [...state.types.values()].map((t) => ({
      unitTypeId: t.id,
      name_cs: t.name_cs,
      name_en: t.name_en,
      sellMode: t.sellMode,
      maxPersons: t.maxPersons,
      isActive: t.isActive,
      cells: list.map((n) => occ.get(t.id)!.get(n)!),
    })),
  };
}

// ─── Switch and texts ───────────────────────────────────────────────────────

export async function updateLodgingSettings(
  centerId: string,
  input: LodgingSettingsInput,
  ctx: AdminContext,
): Promise<void> {
  await assertCentre(centerId, ctx);
  await ensureLodgingRow(centerId);
  const before = await prisma.$transaction(async (tx) => {
    await lockCentre(tx, centerId);
    const row = await tx.centerLodging.findUniqueOrThrow({ where: { centerId } });
    if (input.enabled && !row.enabled) {
      // Nothing to book → nothing to offer: on needs one active, fully priced type.
      // Checked when switching on only — saving a text on a centre already on must
      // not fail; withdrawing its last type is refused instead (setLodgingTypeActive).
      const types = await tx.lodgingUnitType.findMany({
        where: { centerId, isActive: true },
        include: { occupancyPrices: { select: { adults: true, pricePerNight: true } } },
      });
      if (!types.some((t) => priceListGap(typeInputOf(t)) === null)) {
        throw new LodgingRuleError("no_bookable_type");
      }
    }
    await tx.centerLodging.update({
      where: { centerId },
      data: {
        enabled: input.enabled,
        maxNights: input.maxNights,
        info_cs: input.info_cs?.trim() || null,
        info_en: input.info_en?.trim() || null,
      },
    });
    // The account is the centre's — its events' registrations use it too.
    const centre = await tx.center.findUniqueOrThrow({ where: { id: centerId }, select: { paymentAccount: true } });
    if (input.paymentAccount !== undefined) {
      await tx.center.update({ where: { id: centerId }, data: { paymentAccount: input.paymentAccount } });
    }
    return { enabled: row.enabled, maxNights: row.maxNights, paymentAccount: centre.paymentAccount };
  }, LOCKED_TX);
  await logAuditEvent({
    userId: ctx.userId,
    ip: ctx.ip,
    action: "lodging.settings",
    entityType: "CenterLodging",
    entityId: centerId,
    oldData: before,
    newData: {
      enabled: input.enabled,
      maxNights: input.maxNights,
      ...(input.paymentAccount !== undefined ? { paymentAccount: input.paymentAccount } : {}),
    },
  });
}

// ─── Types ──────────────────────────────────────────────────────────────────

// The stored shape of a type: a field that does not belong to its way of
// selling is stored empty, so the price list cannot carry a stray price.
function typeData(input: LodgingTypeInput) {
  const whole = input.sellMode === "WHOLE_UNIT";
  return {
    name_cs: input.name_cs.trim(),
    name_en: input.name_en.trim(),
    description_cs: input.description_cs?.trim() || null,
    description_en: input.description_en?.trim() || null,
    sellMode: input.sellMode,
    quantity: input.quantity,
    maxPersons: whole ? input.maxPersons : null,
    priceAdult: whole ? null : input.priceAdult,
    priceChild: input.priceChild,
  };
}

function occupancyRows(input: LodgingTypeInput) {
  if (input.sellMode !== "WHOLE_UNIT" || input.maxPersons === null) return [];
  return input.occupancyPrices
    .filter((p) => p.adults <= input.maxPersons!)
    .map((p) => ({ adults: p.adults, pricePerNight: p.pricePerNight }));
}

export async function createLodgingType(
  centerId: string,
  input: LodgingTypeInput,
  ctx: AdminContext,
): Promise<{ id: string }> {
  await assertCentre(centerId, ctx);
  await ensureLodgingRow(centerId);
  const count = await prisma.lodgingUnitType.count({ where: { centerId } });
  const created = await prisma.lodgingUnitType.create({
    data: {
      centerId,
      ...typeData(input),
      sortOrder: count,
      occupancyPrices: { createMany: { data: occupancyRows(input) } },
    },
    select: { id: true },
  });
  await logAuditEvent({
    userId: ctx.userId,
    ip: ctx.ip,
    action: "lodging.type",
    entityType: "LodgingUnitType",
    entityId: created.id,
    newData: typeData(input),
  });
  return created;
}

async function typeHead(typeId: string, ctx: AdminContext) {
  const t = await prisma.lodgingUnitType.findUnique({ where: { id: typeId }, select: { centerId: true } });
  if (!t) throw new LodgingNotFoundError("Type not found");
  await assertCentre(t.centerId, ctx);
  return t;
}

// Edits a type. Under the lock: what it would leave live bookings with is
// checked against the bookings as they are now, not as the admin saw them.
export async function updateLodgingType(
  typeId: string,
  input: LodgingTypeInput,
  ctx: AdminContext,
  now: Date = new Date(),
): Promise<void> {
  const { centerId } = await typeHead(typeId, ctx);
  await ensureLodgingRow(centerId);
  const data = typeData(input);
  const before = await prisma.$transaction(async (tx) => {
    await lockCentre(tx, centerId);
    const current = await tx.lodgingUnitType.findUniqueOrThrow({
      where: { id: typeId },
      include: { bookingItems: { select: { id: true }, take: 1 } },
    });
    if (current.sellMode !== data.sellMode && current.bookingItems.length > 0) {
      throw new LodgingRuleError("mode_locked");
    }
    const today = pragueDate(now);
    const state = await loadCentreState(tx, centerId, today, FAR_FUTURE);
    if (state) {
      // The unit got smaller: a live booking may already put more people in one.
      if (data.sellMode === "WHOLE_UNIT" && data.maxPersons !== null) {
        const max = data.maxPersons;
        const crowded = state.bookings.some(
          (b) => holdsCapacity(b, now) && b.items.some((i) => i.unitTypeId === typeId && i.adults + i.children > max),
        );
        if (crowded) throw new LodgingRuleError("unit_too_small");
      }
      const edited: CentreState = {
        ...state,
        types: new Map(state.types).set(typeId, {
          ...state.types.get(typeId)!,
          ...typeInputOf({ id: typeId, ...data, isActive: current.isActive, occupancyPrices: occupancyRows(input) }),
        }),
      };
      const nights = overbookedNights(edited, [typeId], today, now);
      if (nights.length > 0) throw new LodgingRuleError("capacity_in_use", nights);
    }
    await tx.lodgingOccupancyPrice.deleteMany({ where: { unitTypeId: typeId } });
    await tx.lodgingUnitType.update({
      where: { id: typeId },
      data: { ...data, occupancyPrices: { createMany: { data: occupancyRows(input) } } },
    });
    return {
      quantity: current.quantity,
      maxPersons: current.maxPersons,
      priceAdult: current.priceAdult,
      priceChild: current.priceChild,
    };
  }, LOCKED_TX);
  await logAuditEvent({
    userId: ctx.userId,
    ip: ctx.ip,
    action: "lodging.type",
    entityType: "LodgingUnitType",
    entityId: typeId,
    oldData: before,
    newData: data,
  });
}

// Deactivating takes the type out of the offer; refused while a live booking
// from today on still holds it. Reactivating needs a complete price list.
export async function setLodgingTypeActive(
  typeId: string,
  active: boolean,
  ctx: AdminContext,
  now: Date = new Date(),
): Promise<void> {
  const { centerId } = await typeHead(typeId, ctx);
  await ensureLodgingRow(centerId);
  await prisma.$transaction(async (tx) => {
    await lockCentre(tx, centerId);
    const t = await tx.lodgingUnitType.findUniqueOrThrow({
      where: { id: typeId },
      include: { occupancyPrices: { select: { adults: true, pricePerNight: true } } },
    });
    if (active) {
      if (priceListGap(typeInputOf(t)) !== null) throw new LodgingRuleError("price_list_incomplete");
    } else {
      // A centre that offers lodging keeps at least one bookable type: the public
      // page would otherwise offer accommodation with nothing in it.
      const lodging = await tx.centerLodging.findUniqueOrThrow({ where: { centerId }, select: { enabled: true } });
      if (lodging.enabled) {
        const others = await tx.lodgingUnitType.findMany({
          where: { centerId, isActive: true, id: { not: typeId } },
          include: { occupancyPrices: { select: { adults: true, pricePerNight: true } } },
        });
        if (!others.some((o) => priceListGap(typeInputOf(o)) === null)) throw new LodgingRuleError("last_bookable_type");
      }
      const today = pragueDate(now);
      const state = await loadCentreState(tx, centerId, today, FAR_FUTURE);
      const gone: CentreState | null = state && {
        ...state,
        types: new Map(state.types).set(typeId, { ...state.types.get(typeId)!, quantity: 0 }),
      };
      const nights = gone ? overbookedNights(gone, [typeId], today, now) : [];
      if (nights.length > 0) throw new LodgingRuleError("capacity_in_use", nights);
    }
    await tx.lodgingUnitType.update({ where: { id: typeId }, data: { isActive: active } });
  }, LOCKED_TX);
  await logAuditEvent({
    userId: ctx.userId,
    ip: ctx.ip,
    action: "lodging.type",
    entityType: "LodgingUnitType",
    entityId: typeId,
    newData: { isActive: active },
  });
}

// ─── Closures ───────────────────────────────────────────────────────────────

export async function addLodgingClosure(
  centerId: string,
  input: LodgingClosureInput,
  ctx: AdminContext,
  now: Date = new Date(),
): Promise<{ id: string }> {
  await assertCentre(centerId, ctx);
  await ensureLodgingRow(centerId);
  const today = pragueDate(now);
  if (input.lastNight < today) throw new LodgingRuleError("closure_in_past");
  const fromNight = input.firstNight;
  const toNight = addDays(input.lastNight, 1); // stored half-open

  const created = await prisma.$transaction(async (tx) => {
    await lockCentre(tx, centerId);
    if (input.unitTypeId) {
      const t = await tx.lodgingUnitType.findUnique({ where: { id: input.unitTypeId }, select: { centerId: true, quantity: true } });
      if (!t || t.centerId !== centerId) throw new LodgingRuleError("type_of_other_centre");
      if (input.quantity !== null && input.quantity > t.quantity) throw new LodgingRuleError("closure_too_large");
    }
    const state = await loadCentreState(tx, centerId, today, FAR_FUTURE);
    if (state) {
      const withClosure: CentreState = {
        ...state,
        closures: [
          ...state.closures,
          { unitTypeId: input.unitTypeId, fromNight, toNight, quantity: input.quantity, deletedAt: null },
        ],
      };
      const affected = input.unitTypeId ? [input.unitTypeId] : [...state.types.keys()];
      const nights = overbookedNights(withClosure, affected, today, now).filter(
        (n) => n.night >= fromNight && n.night < toNight,
      );
      if (nights.length > 0) throw new LodgingRuleError("capacity_in_use", nights);
    }
    return tx.lodgingClosure.create({
      data: {
        centerId,
        unitTypeId: input.unitTypeId,
        fromNight: toDbDate(fromNight),
        toNight: toDbDate(toNight),
        quantity: input.quantity,
        note: input.note?.trim() || null,
      },
      select: { id: true },
    });
  }, LOCKED_TX);
  await logAuditEvent({
    userId: ctx.userId,
    ip: ctx.ip,
    action: "lodging.closure",
    entityType: "LodgingClosure",
    entityId: created.id,
    newData: { ...input },
  });
  return created;
}

// Re-opening only adds capacity: no lock, no check. Soft delete.
export async function removeLodgingClosure(closureId: string, ctx: AdminContext): Promise<void> {
  const c = await prisma.lodgingClosure.findUnique({ where: { id: closureId }, select: { centerId: true, deletedAt: true } });
  if (!c || c.deletedAt) throw new LodgingNotFoundError("Closure not found");
  await assertCentre(c.centerId, ctx);
  // Conditional, so a second click neither restamps it nor audits twice.
  const { count } = await prisma.lodgingClosure.updateMany({
    where: { id: closureId, deletedAt: null },
    data: { deletedAt: new Date() },
  });
  if (count !== 1) return;
  await logAuditEvent({
    userId: ctx.userId,
    ip: ctx.ip,
    action: "lodging.closure",
    entityType: "LodgingClosure",
    entityId: closureId,
    oldData: { deleted: false },
    newData: { deleted: true },
  });
}

// ─── New-request e-mails ────────────────────────────────────────────────────

// An admin switches the e-mails on or off for himself; a super-admin for
// anyone. The target must be a current ADMIN of the centre.
export async function setLodgingNotify(centerId: string, input: LodgingNotifyInput, ctx: AdminContext): Promise<void> {
  await assertCentre(centerId, ctx);
  if (ctx.role !== "SUPER_ADMIN" && input.userId !== ctx.userId) throw new LodgingForbiddenError();
  const member = await prisma.userCenter.findFirst({
    where: { centerId, userId: input.userId, user: { role: "ADMIN" } },
    select: { id: true },
  });
  if (!member) throw new LodgingRuleError("not_an_admin_of_centre");
  if (input.receive) {
    await prisma.lodgingNotifyOptOut.deleteMany({ where: { centerId, userId: input.userId } });
  } else {
    await prisma.lodgingNotifyOptOut.upsert({
      where: { centerId_userId: { centerId, userId: input.userId } },
      create: { centerId, userId: input.userId },
      update: {},
    });
  }
  await logAuditEvent({
    userId: ctx.userId,
    ip: ctx.ip,
    action: "lodging.notify",
    entityType: "CenterLodging",
    entityId: centerId,
    newData: { userId: input.userId, receive: input.receive },
  });
}
