// modules/lodging/admin — how a centre's admins handle accommodation requests
// (M65e): the list, one request in detail, the full edit (with "edit and
// confirm"), paid / not paid, sending the guest's last e-mail again, and the
// export. Confirm / reject / cancel live in ./index (decideLodgingBooking).
//
// Admins never see a request whose e-mail link was never clicked (verifiedAt
// null): it held nothing and may carry an address that is not the guest's.
// A PENDING whose hold has lapsed is SHOWN as expired before the daily job
// stores it — the same derived rule the capacity count uses.

import { prisma } from "@/lib/db";
import { logAuditEvent } from "@/lib/audit";
import { buildGuestMail, sendLodgingMail, type GuestMailKind } from "@/lib/email/lodging";
import type { AdminContext } from "@/modules/auth";
import type { ExportTable } from "@/lib/export/xlsx";
import type { LodgingExportInput, LodgingPaymentInput, LodgingUpdateInput } from "@/lib/validation/lodging";
import type { Prisma } from "@/generated/prisma";
import {
  ADMIN_MAX_NIGHTS,
  checkItems,
  daysBetween,
  fromDbDate,
  holdsCapacity,
  isDateStr,
  occupancy,
  pragueDate,
  priceBooking,
  shortages,
  toDbDate,
  type AgeCategory,
  type BookingStatus,
  type DateStr,
  type Shortage,
  type UnitTypeInput,
} from "./engine";
import {
  canAdminSeeCentre,
  loadCentreState,
  loadSummaryForMail,
  lockCentre,
  LOCKED_TX,
  LodgingConflictError,
  LodgingForbiddenError,
  LodgingInvalidError,
  LodgingNoCapacityError,
  LodgingNotFoundError,
  type Clock,
} from "./index";

type Lang = "cs" | "en";
const systemClock: Clock = () => new Date();

// What the admin sees as the state: a lapsed PENDING reads as EXPIRED at once.
export function displayStatus(
  b: { status: string; holdExpiresAt: Date | null },
  now: Date,
): BookingStatus {
  if (b.status === "PENDING" && (!b.holdExpiresAt || b.holdExpiresAt <= now)) return "EXPIRED";
  return b.status as BookingStatus;
}

function scopeWhere(ctx: AdminContext): Prisma.LodgingBookingWhereInput {
  return ctx.role === "SUPER_ADMIN" ? {} : { centerId: { in: ctx.centerIds } };
}

// ─── List ───────────────────────────────────────────────────────────────────

export type LodgingListFilter = {
  view?: "waiting" | "confirmed" | "closed" | "all";
  centerId?: string;
  q?: string;
};

export type LodgingListRow = {
  id: string;
  bookingNumber: string;
  center: { id: string; name_cs: string; name_en: string };
  checkIn: DateStr;
  checkOut: DateStr;
  nights: number;
  guests: number;
  firstGuest: string | null;
  email: string;
  status: BookingStatus;
  holdExpiresAt: string | null;
  totalPrice: number;
  paid: boolean;
  // Expired, but the guest was never told (the notice failed): send it again.
  noticeFailed: boolean;
};

export async function listLodgingBookings(
  ctx: AdminContext,
  filter: LodgingListFilter = {},
  now: Date = new Date(),
): Promise<LodgingListRow[]> {
  const view = filter.view ?? "waiting";
  const today = toDbDate(pragueDate(now));
  // The views by STORED status plus the derived lapse, so "waiting" never lists
  // a request that no longer holds anything.
  const byView: Record<string, Prisma.LodgingBookingWhereInput> = {
    waiting: { status: "PENDING", holdExpiresAt: { gt: now } },
    confirmed: { status: "CONFIRMED", checkOut: { gte: today } },
    closed: {
      OR: [
        { status: { in: ["REJECTED", "CANCELLED", "EXPIRED"] } },
        { status: "PENDING", holdExpiresAt: { lte: now } },
        { status: "CONFIRMED", checkOut: { lt: today } },
      ],
    },
    all: {},
  };
  const q = filter.q?.trim();
  const rows = await prisma.lodgingBooking.findMany({
    where: {
      AND: [
        scopeWhere(ctx),
        { deletedAt: null, verifiedAt: { not: null } },
        byView[view] ?? {},
        filter.centerId ? { centerId: filter.centerId } : {},
        q
          ? {
              OR: [
                { bookingNumber: { contains: q } },
                { email: { contains: q.toLowerCase() } },
                { guests: { some: { deletedAt: null, fullName: { contains: q, mode: "insensitive" } } } },
              ],
            }
          : {},
      ],
    },
    select: {
      id: true,
      bookingNumber: true,
      checkIn: true,
      checkOut: true,
      email: true,
      status: true,
      holdExpiresAt: true,
      totalPrice: true,
      paymentStatus: true,
      expiryNoticeSentAt: true,
      center: { select: { id: true, name_cs: true, name_en: true } },
      guests: { where: { deletedAt: null }, select: { fullName: true }, orderBy: { sortOrder: "asc" } },
    },
    orderBy: view === "waiting" ? { holdExpiresAt: "asc" } : { checkIn: view === "confirmed" ? "asc" : "desc" },
    take: 500,
  });
  return rows.map((b) => {
    const checkIn = fromDbDate(b.checkIn);
    const checkOut = fromDbDate(b.checkOut);
    return {
      id: b.id,
      bookingNumber: b.bookingNumber,
      center: b.center,
      checkIn,
      checkOut,
      nights: daysBetween(checkIn, checkOut),
      guests: b.guests.length,
      firstGuest: b.guests[0]?.fullName ?? null,
      email: b.email,
      status: displayStatus(b, now),
      holdExpiresAt: b.holdExpiresAt?.toISOString() ?? null,
      totalPrice: b.totalPrice,
      paid: b.paymentStatus === "PAID",
      noticeFailed: b.status === "EXPIRED" && b.expiryNoticeSentAt === null,
    };
  });
}

// ─── Detail ─────────────────────────────────────────────────────────────────

export type LodgingBookingDetail = {
  id: string;
  bookingNumber: string;
  updatedAt: string;
  center: { id: string; name_cs: string; name_en: string };
  // The centre's account for transfers (Czech form), or null — feeds the payment QR code.
  paymentAccount: string | null;
  checkIn: DateStr;
  checkOut: DateStr;
  nights: number;
  email: string;
  phone: string | null;
  guestNote: string | null;
  adminNote: string | null;
  locale: string;
  status: BookingStatus; // as displayed (a lapsed PENDING reads EXPIRED)
  storedStatus: BookingStatus;
  holdExpiresAt: string | null;
  verifiedAt: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  rejectReason: string | null;
  totalPrice: number;
  paid: boolean;
  paymentMethod: "CASH" | "CARD" | null;
  paidAt: string | null;
  expiryNoticeSentAt: string | null;
  createdAt: string;
  items: {
    unitTypeId: string;
    name_cs: string;
    name_en: string;
    sellMode: "PER_BED" | "WHOLE_UNIT";
    adults: number;
    children: number;
    pricePerNight: number;
    totalPrice: number;
  }[];
  guests: { fullName: string; ageCategory: AgeCategory }[];
  // The centre's types, for the editor (inactive ones only if this booking has them).
  types: {
    id: string;
    name_cs: string;
    name_en: string;
    sellMode: "PER_BED" | "WHOLE_UNIT";
    maxPersons: number | null;
    isActive: boolean;
  }[];
};

export async function getLodgingBookingDetail(
  id: string,
  ctx: AdminContext,
  now: Date = new Date(),
): Promise<LodgingBookingDetail> {
  const b = await prisma.lodgingBooking.findFirst({
    where: { id, deletedAt: null, verifiedAt: { not: null } },
    include: {
      center: { select: { id: true, name_cs: true, name_en: true, paymentAccount: true } },
      decidedBy: { select: { email: true } },
      items: {
        include: { unitType: { select: { name_cs: true, name_en: true, sellMode: true } } },
        orderBy: { id: "asc" },
      },
      guests: { where: { deletedAt: null }, orderBy: { sortOrder: "asc" } },
    },
  });
  if (!b) throw new LodgingNotFoundError();
  if (!canAdminSeeCentre(ctx, b.centerId)) throw new LodgingForbiddenError();
  const types = await prisma.lodgingUnitType.findMany({
    where: { centerId: b.centerId },
    select: { id: true, name_cs: true, name_en: true, sellMode: true, maxPersons: true, isActive: true },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  const own = new Set(b.items.map((i) => i.unitTypeId));
  const checkIn = fromDbDate(b.checkIn);
  const checkOut = fromDbDate(b.checkOut);
  return {
    id: b.id,
    bookingNumber: b.bookingNumber,
    updatedAt: b.updatedAt.toISOString(),
    center: { id: b.center.id, name_cs: b.center.name_cs, name_en: b.center.name_en },
    paymentAccount: b.center.paymentAccount,
    checkIn,
    checkOut,
    nights: daysBetween(checkIn, checkOut),
    email: b.email,
    phone: b.phone,
    guestNote: b.guestNote,
    adminNote: b.adminNote,
    locale: b.locale,
    status: displayStatus(b, now),
    storedStatus: b.status as BookingStatus,
    holdExpiresAt: b.holdExpiresAt?.toISOString() ?? null,
    verifiedAt: b.verifiedAt?.toISOString() ?? null,
    decidedAt: b.decidedAt?.toISOString() ?? null,
    decidedBy: b.decidedBy?.email ?? null,
    rejectReason: b.rejectReason,
    totalPrice: b.totalPrice,
    paid: b.paymentStatus === "PAID",
    paymentMethod: b.paymentMethod,
    paidAt: b.paidAt?.toISOString() ?? null,
    expiryNoticeSentAt: b.expiryNoticeSentAt?.toISOString() ?? null,
    createdAt: b.createdAt.toISOString(),
    items: b.items.map((i) => ({
      unitTypeId: i.unitTypeId,
      name_cs: i.unitType.name_cs,
      name_en: i.unitType.name_en,
      sellMode: i.unitType.sellMode,
      adults: i.adults,
      children: i.children,
      pricePerNight: i.pricePerNight,
      totalPrice: i.totalPrice,
    })),
    guests: b.guests.map((g) => ({ fullName: g.fullName, ageCategory: g.ageCategory })),
    types: types.filter((t) => t.isActive || own.has(t.id)),
  };
}

// ─── Full edit ──────────────────────────────────────────────────────────────

const sameItems = (
  a: { unitTypeId: string; adults: number; children: number }[],
  b: { unitTypeId: string; adults: number; children: number }[],
) => {
  const key = (x: { unitTypeId: string; adults: number; children: number }) => `${x.unitTypeId}:${x.adults}:${x.children}`;
  return JSON.stringify(a.map(key).sort()) === JSON.stringify(b.map(key).sort());
};

type StoredForEdit = {
  status: string;
  holdExpiresAt: Date | null;
  deletedAt: Date | null;
  checkIn: Date;
  checkOut: Date;
  totalPrice: number;
  paymentStatus: string;
  items: { unitTypeId: string; adults: number; children: number }[];
  guests: { fullName: string; ageCategory: AgeCategory }[];
};

type EditPlan = {
  types: Map<string, UnitTypeInput>;
  stayChanged: boolean;
  itemsChanged: boolean;
  guestsChanged: boolean;
  priced: { items: { pricePerNight: number; totalPrice: number }[]; totalPrice: number } | null;
  totalPrice: number;
  shortages: Shortage[];
};

// What an edit would do, and every rule it must pass — shared by the preview
// (read-only, shown before saving: S7) and the save itself (under the lock).
// Capacity is re-checked only when the edit changes what the booking holds or
// makes it hold again, and only on nights from today on (S6): a name fix on a
// booking whose past nights were overbooked by a later reduction must not fail.
async function planEdit(
  db: Parameters<typeof loadCentreState>[0],
  b: StoredForEdit & { id: string; centerId: string },
  input: LodgingUpdateInput,
  now: Date,
): Promise<EditPlan> {
  const holdsNow = holdsCapacity({ ...b, status: b.status as BookingStatus }, now);
  const shown = displayStatus(b, now);
  // A booking that holds its place is edited freely; one that no longer does
  // (expired, or a lapsed hold) only with "edit and confirm" — saving it plainly
  // would mail the guest "changed" a day before the job mails "expired".
  const editable = holdsNow || (shown === "EXPIRED" && input.confirm);
  if (!editable) throw new LodgingConflictError("not_applicable");
  if (input.confirm && b.status === "CONFIRMED") throw new LodgingConflictError("not_applicable");
  const today = pragueDate(now);
  if (input.confirm && input.checkOut <= today) throw new LodgingConflictError("stay_over");

  const state = await loadCentreState(db, b.centerId, input.checkIn, input.checkOut, b.id);
  if (!state) throw new LodgingNotFoundError();
  // A type withdrawn since may stay on a booking that HOLDS it — never grow there,
  // and never come back with a confirmation (the same rule as confirm itself).
  const own = new Map<string, number>();
  const usage = (items: { unitTypeId: string; adults: number; children: number }[], tid: string) =>
    items.filter((i) => i.unitTypeId === tid).reduce((n, i) => n + (state.types.get(tid)?.sellMode === "PER_BED" ? i.adults + i.children : 1), 0);
  for (const i of b.items) own.set(i.unitTypeId, usage(b.items, i.unitTypeId));
  for (const it of input.items) {
    const t = state.types.get(it.unitTypeId);
    if (t && !t.isActive && (!holdsNow || !own.has(t.id) || usage(input.items, t.id) > (own.get(t.id) ?? 0))) {
      throw new LodgingConflictError("type_gone");
    }
  }
  const types = new Map<string, UnitTypeInput>(
    [...state.types].map(([tid, t]) => [tid, own.has(tid) && holdsNow ? { ...t, isActive: true } : t]),
  );
  const problem = checkItems(input.items, types, input.guests);
  if (problem) throw new LodgingInvalidError(problem);

  const stayChanged = fromDbDate(b.checkIn) !== input.checkIn || fromDbDate(b.checkOut) !== input.checkOut;
  const itemsChanged = !sameItems(b.items, input.items);
  const guestsChanged =
    JSON.stringify(b.guests.map((g) => [g.fullName, g.ageCategory])) !==
    JSON.stringify(input.guests.map((g) => [g.fullName.trim(), g.ageCategory]));

  let short: Shortage[] = [];
  const takesMore = (holdsNow && (stayChanged || itemsChanged)) || (input.confirm && !holdsNow);
  const from = input.checkIn > today ? input.checkIn : today;
  if (takesMore && from < input.checkOut) {
    const occ = occupancy({
      from,
      to: input.checkOut,
      types: [...types.values()],
      bookings: state.bookings,
      closures: state.closures,
      now,
    });
    short = shortages(input.items, types, from, input.checkOut, occ);
  }
  const priced =
    stayChanged || itemsChanged ? priceBooking(input.items, types, daysBetween(input.checkIn, input.checkOut)) : null;
  return {
    types,
    stayChanged,
    itemsChanged,
    guestsChanged,
    priced,
    totalPrice: priced ? priced.totalPrice : b.totalPrice,
    shortages: short,
  };
}

async function editHead(id: string, ctx: AdminContext, input: LodgingUpdateInput) {
  const head = await prisma.lodgingBooking.findFirst({
    where: { id, deletedAt: null, verifiedAt: { not: null } },
    select: { centerId: true },
  });
  if (!head) throw new LodgingNotFoundError();
  if (!canAdminSeeCentre(ctx, head.centerId)) throw new LodgingForbiddenError();
  if (!isDateStr(input.checkIn) || !isDateStr(input.checkOut) || input.checkOut <= input.checkIn) {
    throw new LodgingInvalidError("order");
  }
  if (daysBetween(input.checkIn, input.checkOut) > ADMIN_MAX_NIGHTS) throw new LodgingInvalidError("too_long");
  return head;
}

const EDIT_INCLUDE = {
  items: { select: { unitTypeId: true, adults: true, children: true, pricePerNight: true, totalPrice: true } },
  guests: {
    where: { deletedAt: null },
    select: { fullName: true, ageCategory: true },
    orderBy: { sortOrder: "asc" as const },
  },
};

// The new total and the nights that would not fit, BEFORE saving (S7). Reads
// only; the save decides again under the lock.
export async function previewLodgingUpdate(
  id: string,
  input: LodgingUpdateInput,
  ctx: AdminContext,
  now: Date = new Date(),
): Promise<{ oldTotal: number; newTotal: number; shortages: Shortage[]; repriced: boolean }> {
  await editHead(id, ctx, input);
  const b = await prisma.lodgingBooking.findUnique({ where: { id }, include: EDIT_INCLUDE });
  if (!b) throw new LodgingNotFoundError();
  const plan = await planEdit(prisma, b, input, now);
  return { oldTotal: b.totalPrice, newTotal: plan.totalPrice, shortages: plan.shortages, repriced: plan.priced !== null };
}

// Edits a request under the centre lock. Re-prices ONLY when the stay or what
// is booked changes (S7) — a name or note fix never moves a price, and a PAID
// booking's total is never changed silently. A field left out of the request
// (phone, admin's note) is kept, not cleared.
export async function updateLodgingBooking(
  id: string,
  input: LodgingUpdateInput,
  ctx: AdminContext,
  clock: Clock = systemClock,
): Promise<{ id: string; updatedAt: Date; totalPrice: number; status: BookingStatus; mailSent: boolean | null }> {
  const head = await editHead(id, ctx, input);
  const seen = new Date(input.updatedAt);

  const result = await prisma.$transaction(async (tx) => {
    await lockCentre(tx, head.centerId);
    const now = clock(); // after the lock
    const b = await tx.lodgingBooking.findUnique({ where: { id }, include: EDIT_INCLUDE });
    if (!b || b.deletedAt) throw new LodgingNotFoundError();
    if (b.updatedAt.getTime() !== seen.getTime()) throw new LodgingConflictError();
    const plan = await planEdit(tx, b, input, now);
    if (plan.shortages.length > 0) throw new LodgingNoCapacityError(plan.shortages);
    if (b.paymentStatus === "PAID" && plan.totalPrice !== b.totalPrice) {
      throw new LodgingConflictError("paid_total_change");
    }

    const { count } = await tx.lodgingBooking.updateMany({
      where: { id, updatedAt: seen, status: b.status },
      data: {
        checkIn: toDbDate(input.checkIn),
        checkOut: toDbDate(input.checkOut),
        ...(input.phone !== undefined ? { phone: input.phone.trim() || null } : {}),
        ...(input.adminNote !== undefined ? { adminNote: input.adminNote.trim() || null } : {}),
        totalPrice: plan.totalPrice,
        ...(input.confirm ? { status: "CONFIRMED", decidedAt: now, decidedById: ctx.userId } : {}),
      },
    });
    if (count !== 1) throw new LodgingConflictError();
    if (plan.priced) {
      const priced = plan.priced;
      await tx.lodgingBookingItem.deleteMany({ where: { bookingId: id } });
      await tx.lodgingBookingItem.createMany({
        data: input.items.map((it, i) => ({
          bookingId: id,
          unitTypeId: it.unitTypeId,
          adults: it.adults,
          children: it.children,
          pricePerNight: priced.items[i]!.pricePerNight,
          totalPrice: priced.items[i]!.totalPrice,
        })),
      });
    }
    if (plan.guestsChanged) {
      // Soft delete (invariant 9): the old list stays readable in the database.
      await tx.lodgingGuest.updateMany({ where: { bookingId: id, deletedAt: null }, data: { deletedAt: now } });
      await tx.lodgingGuest.createMany({
        data: input.guests.map((g, i) => ({ bookingId: id, fullName: g.fullName.trim(), ageCategory: g.ageCategory, sortOrder: i })),
      });
    }
    const fresh = await tx.lodgingBooking.findUniqueOrThrow({ where: { id }, select: { updatedAt: true, status: true } });
    return {
      fresh,
      before: {
        status: b.status,
        checkIn: fromDbDate(b.checkIn),
        checkOut: fromDbDate(b.checkOut),
        totalPrice: b.totalPrice,
      },
      email: b.email,
      locale: b.locale,
      guestVisible: plan.stayChanged || plan.itemsChanged || plan.guestsChanged || input.confirm,
      totalPrice: plan.totalPrice,
    };
  }, LOCKED_TX);

  await logAuditEvent({
    userId: ctx.userId,
    ip: ctx.ip,
    action: input.confirm ? "lodging.confirm" : "lodging.update",
    entityType: "LodgingBooking",
    entityId: id,
    oldData: result.before,
    newData: {
      status: result.fresh.status,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      totalPrice: result.totalPrice,
    },
  });
  // null: nothing the guest would notice changed, so no mail was due.
  const mailSent = result.guestVisible
    ? await mailGuest(id, result.email, result.locale, input.confirm ? "confirmed" : "changed")
    : null;
  return {
    id,
    updatedAt: result.fresh.updatedAt,
    totalPrice: result.totalPrice,
    status: result.fresh.status as BookingStatus,
    mailSent,
  };
}

async function mailGuest(id: string, email: string, locale: string, kind: GuestMailKind): Promise<boolean> {
  const lang: Lang = locale === "en" ? "en" : "cs";
  const summary = await loadSummaryForMail(id, lang);
  if (!summary) return false;
  const booking = await prisma.lodgingBooking
    .findUnique({ where: { id }, select: { holdExpiresAt: true, rejectReason: true } })
    .catch(() => null);
  const r = await sendLodgingMail(
    email,
    buildGuestMail(kind, summary, lang, {
      holdUntil: booking?.holdExpiresAt ?? undefined,
      reason: kind === "rejected" || kind === "cancelled" ? booking?.rejectReason : null,
    }),
  );
  if (!r.sent) console.error(`[lodging] ${kind} mail failed for ${id}: ${r.error}`);
  return r.sent;
}

// ─── Payment ────────────────────────────────────────────────────────────────

export async function setLodgingPayment(
  id: string,
  input: LodgingPaymentInput,
  ctx: AdminContext,
  now: Date = new Date(),
): Promise<{ id: string; updatedAt: Date }> {
  const b = await prisma.lodgingBooking.findFirst({
    where: { id, deletedAt: null, verifiedAt: { not: null } },
    select: { centerId: true, status: true, paymentStatus: true, paymentMethod: true },
  });
  if (!b) throw new LodgingNotFoundError();
  if (!canAdminSeeCentre(ctx, b.centerId)) throw new LodgingForbiddenError();
  if (input.paid && b.status !== "CONFIRMED") throw new LodgingConflictError("not_applicable");
  const { count } = await prisma.lodgingBooking.updateMany({
    where: { id, updatedAt: new Date(input.updatedAt) },
    data: input.paid
      ? { paymentStatus: "PAID", paymentMethod: input.method, paidAt: now }
      : { paymentStatus: "UNPAID", paymentMethod: null, paidAt: null },
  });
  if (count !== 1) throw new LodgingConflictError();
  await logAuditEvent({
    userId: ctx.userId,
    ip: ctx.ip,
    action: "lodging.payment",
    entityType: "LodgingBooking",
    entityId: id,
    oldData: { paymentStatus: b.paymentStatus, paymentMethod: b.paymentMethod },
    newData: { paymentStatus: input.paid ? "PAID" : "UNPAID", paymentMethod: input.paid ? input.method : null },
  });
  const fresh = await prisma.lodgingBooking.findUniqueOrThrow({ where: { id }, select: { updatedAt: true } });
  return { id, updatedAt: fresh.updatedAt };
}

// ─── The guest's last e-mail, again ─────────────────────────────────────────

const MAIL_FOR: Partial<Record<BookingStatus, GuestMailKind>> = {
  PENDING: "held",
  CONFIRMED: "confirmed",
  REJECTED: "rejected",
  CANCELLED: "cancelled",
  EXPIRED: "expired",
};

// Sends the e-mail that matches the request's state now. For an expired one
// whose notice failed, a success records the notice as sent.
export async function resendLodgingGuestMail(
  id: string,
  ctx: AdminContext,
  now: Date = new Date(),
): Promise<{ sent: boolean; kind: GuestMailKind }> {
  const b = await prisma.lodgingBooking.findFirst({
    where: { id, deletedAt: null, verifiedAt: { not: null } },
    select: { centerId: true, status: true, holdExpiresAt: true, email: true, locale: true },
  });
  if (!b) throw new LodgingNotFoundError();
  if (!canAdminSeeCentre(ctx, b.centerId)) throw new LodgingForbiddenError();
  const shown = displayStatus(b, now);
  const kind = MAIL_FOR[shown];
  if (!kind) throw new LodgingConflictError("not_applicable");
  if (shown === "EXPIRED" && b.status === "PENDING") {
    // A lapsed hold the morning job has not stored yet: store it now, the job's
    // way (conditional), so the guest is not told "expired" twice.
    const { count } = await prisma.lodgingBooking.updateMany({
      where: { id, status: "PENDING", holdExpiresAt: { lte: now } },
      data: { status: "EXPIRED" },
    });
    // The job got there first and mails the guest itself.
    if (count === 0) throw new LodgingConflictError("changed_meanwhile");
    await logAuditEvent({ userId: ctx.userId, ip: ctx.ip, action: "lodging.expire", entityType: "LodgingBooking", entityId: id, oldData: { status: "PENDING" }, newData: { status: "EXPIRED" } });
  }
  const sent = await mailGuest(id, b.email, b.locale, kind);
  if (sent && shown === "EXPIRED") {
    await prisma.lodgingBooking.update({ where: { id }, data: { expiryNoticeSentAt: now } });
  }
  await logAuditEvent({
    userId: ctx.userId,
    ip: ctx.ip,
    action: "lodging.resend",
    entityType: "LodgingBooking",
    entityId: id,
    newData: { kind, sent },
  });
  return { sent, kind };
}

// ─── Export ─────────────────────────────────────────────────────────────────

const H = {
  cs: {
    bookings: "Rezervace",
    guests: "Hosté",
    cols: ["Číslo", "Stav", "Příjezd", "Odjezd", "Nocí", "Hostů", "Jména", "E-mail", "Telefon", "Ubytování", "Cena (Kč)", "Zaplaceno", "Způsob platby", "Poznámka hosta", "Poznámka admina", "Vytvořeno"],
    gcols: ["Číslo", "Stav", "Příjezd", "Odjezd", "Jméno", "Věk"],
    status: { PENDING: "Čeká na potvrzení", CONFIRMED: "Potvrzeno", REJECTED: "Zamítnuto", CANCELLED: "Zrušeno", EXPIRED: "Propadlo", UNVERIFIED: "" },
    age: { AGE_0_3: "0–3", AGE_4_7: "4–7", AGE_8_14: "8–14", AGE_15_PLUS: "15+" },
    method: { CASH: "Hotově", CARD: "Kartou / převodem" },
    yes: "ano",
    no: "ne",
  },
  en: {
    bookings: "Bookings",
    guests: "Guests",
    cols: ["Number", "Status", "Arrival", "Departure", "Nights", "Guests", "Names", "E-mail", "Phone", "Accommodation", "Price (CZK)", "Paid", "Payment method", "Guest's note", "Admin's note", "Created"],
    gcols: ["Number", "Status", "Arrival", "Departure", "Name", "Age"],
    status: { PENDING: "Waiting", CONFIRMED: "Confirmed", REJECTED: "Rejected", CANCELLED: "Cancelled", EXPIRED: "Expired", UNVERIFIED: "" },
    age: { AGE_0_3: "0–3", AGE_4_7: "4–7", AGE_8_14: "8–14", AGE_15_PLUS: "15+" },
    method: { CASH: "Cash", CARD: "Card / transfer" },
    yes: "yes",
    no: "no",
  },
} as const;

// The bookings of one centre whose stay overlaps [from, to] (both inclusive):
// one sheet per booking, one per guest. Never-clicked requests are left out.
export async function buildLodgingExport(
  input: LodgingExportInput,
  ctx: AdminContext,
  now: Date = new Date(),
): Promise<{ sheets: ExportTable[]; count: number; centreName: string }> {
  if (!canAdminSeeCentre(ctx, input.centerId)) throw new LodgingForbiddenError();
  const centre = await prisma.center.findUnique({ where: { id: input.centerId }, select: { name_cs: true, name_en: true } });
  if (!centre) throw new LodgingNotFoundError("Centre not found");
  const h = H[input.lang];
  const rows = await prisma.lodgingBooking.findMany({
    where: {
      centerId: input.centerId,
      deletedAt: null,
      verifiedAt: { not: null },
      // Stays touching [from, to]: a guest leaving ON `from` is still in the house that morning.
      checkIn: { lte: toDbDate(input.to) },
      checkOut: { gte: toDbDate(input.from) },
    },
    include: {
      items: { include: { unitType: { select: { name_cs: true, name_en: true } } }, orderBy: { id: "asc" } },
      guests: { where: { deletedAt: null }, orderBy: { sortOrder: "asc" } },
    },
    orderBy: [{ checkIn: "asc" }, { bookingNumber: "asc" }],
  });
  const name = (x: { name_cs: string; name_en: string }) => (input.lang === "cs" ? x.name_cs : x.name_en);
  const day = (d: Date) => fromDbDate(d);
  const centreName = name(centre);
  const title = `${centreName} · ${input.from} – ${input.to}`;
  const bookings: ExportTable = {
    sheetName: h.bookings,
    title,
    headers: [...h.cols],
    rows: rows.map((b) => [
      b.bookingNumber,
      h.status[displayStatus(b, now)],
      day(b.checkIn),
      day(b.checkOut),
      daysBetween(day(b.checkIn), day(b.checkOut)),
      b.guests.length,
      b.guests.map((g) => g.fullName).join(", "),
      b.email,
      b.phone ?? "",
      b.items.map((i) => `${name(i.unitType)} (${i.adults}+${i.children})`).join(", "),
      b.totalPrice,
      b.paymentStatus === "PAID" ? h.yes : h.no,
      b.paymentMethod ? h.method[b.paymentMethod] : "",
      b.guestNote ?? "",
      b.adminNote ?? "",
      new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(b.createdAt),
    ]),
  };
  const guests: ExportTable = {
    sheetName: h.guests,
    title,
    headers: [...h.gcols],
    // Only bookings that hold their place: a headcount from this sheet must be true.
    rows: rows.filter((b) => holdsCapacity({ ...b, status: b.status as BookingStatus }, now)).flatMap((b) =>
      b.guests.map((g) => [b.bookingNumber, h.status[displayStatus(b, now)], day(b.checkIn), day(b.checkOut), g.fullName, h.age[g.ageCategory]]),
    ),
  };
  return { sheets: [bookings, guests], count: rows.length, centreName };
}

export { countLiveLodgingBookings } from "./index";
