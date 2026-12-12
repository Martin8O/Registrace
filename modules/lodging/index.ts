// modules/lodging — year-round accommodation booking (M65), the services.
//
// Lifecycle: a guest submits → UNVERIFIED (holds nothing, nobody is told) and an
// e-mail link goes out → the guest clicks → PENDING, capacity held for 24 h, the
// centre's admins are e-mailed → an admin confirms, rejects or later cancels →
// the guest is e-mailed. A PENDING nobody decides lapses at holdExpiresAt (it
// stops holding at that instant, see engine.holdsCapacity); the daily job then
// stores EXPIRED and tells the guest.
//
// Concurrency: every write that can TAKE capacity (the click, confirming a
// lapsed request) first locks the centre's CenterLodging row (FOR UPDATE), then
// reads everything the decision depends on — settings, types, closures, holds —
// and only then decides. Nothing read before the lock feeds the decision. Status
// changes are conditional updates on the expected status (+ the version the
// admin saw), so two admins, or an admin and the daily job, cannot both win.

import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { logAuditEvent } from "@/lib/audit";
import {
  buildAdminDigestMail,
  buildAdminNewRequestMail,
  buildGuestMail,
  sendLodgingMail,
  type GuestMailKind,
  type LodgingEmailSummary,
} from "@/lib/email/lodging";
import type { AdminContext } from "@/modules/auth";
import type {
  LodgingDecisionInput,
  LodgingSubmitInput,
} from "@/lib/validation/lodging";
import type { Prisma } from "@/generated/prisma";
import {
  checkGuestStay,
  checkItems,
  daysBetween,
  fromDbDate,
  holdsCapacity,
  HOLD_HOURS,
  loadableEnd,
  occupancy,
  pragueDate,
  priceBooking,
  shortages,
  toDbDate,
  bookingNumber as formatBookingNumber,
  VERIFY_LINK_HOURS,
  type BookingStatus,
  type ClosureInput,
  type DateStr,
  type HoldInput,
  type ItemInput,
  type Shortage,
  type StayProblem,
  type ItemProblem,
  type UnitTypeInput,
} from "./engine";

type Db = Prisma.TransactionClient | typeof prisma;
type Lang = "cs" | "en";

// A transaction that may wait on the centre lock behind another one: the
// default 5 s interactive timeout is too tight from the dub1 region (S5).
export const LOCKED_TX = { maxWait: 5_000, timeout: 15_000 } as const;

// ─── Errors (the route handlers map each to one HTTP status) ────────────────

export class LodgingUnavailableError extends Error {
  // 404: no such centre, inactive, or lodging switched off.
  constructor(message = "Lodging is not offered here") {
    super(message);
    this.name = "LodgingUnavailableError";
  }
}
export class LodgingInvalidError extends Error {
  // 422: the request does not fit the centre's rules.
  constructor(public readonly problem: StayProblem | ItemProblem) {
    super(`Invalid lodging request: ${problem}`);
    this.name = "LodgingInvalidError";
  }
}
export class LodgingNoCapacityError extends Error {
  // 409: not enough free on some night.
  constructor(public readonly shortages: Shortage[]) {
    super("Not enough free capacity");
    this.name = "LodgingNoCapacityError";
  }
}
export class LodgingNotFoundError extends Error {
  constructor(message = "Booking not found") {
    super(message);
    this.name = "LodgingNotFoundError";
  }
}
export class LodgingForbiddenError extends Error {
  constructor(message = "Not an admin of this centre") {
    super(message);
    this.name = "LodgingForbiddenError";
  }
}
// The reasons a write on a booking is refused (409). Stable codes, not prose:
// the admin screen turns each into a sentence, and rewording a message must not
// silently turn it into "someone else changed it".
export type LodgingConflictCode =
  | "changed_meanwhile" // the version the admin saw is no longer the stored one
  | "not_applicable" // the action does not apply to the booking's state
  | "never_verified" // the guest never clicked the e-mail link
  | "stay_over" // the stay has already ended
  | "type_gone" // a booked type has been withdrawn from the offer
  | "paid_total_change"; // the edit would change a paid booking's total

export class LodgingConflictError extends Error {
  // 409: the booking changed meanwhile, or the action does not apply to its state.
  constructor(message: LodgingConflictCode = "changed_meanwhile") {
    super(message);
    this.name = "LodgingConflictError";
  }
}

// ─── Reading a centre's state ───────────────────────────────────────────────

export type CentreState = {
  enabled: boolean;
  centerActive: boolean;
  maxNights: number;
  types: Map<string, UnitTypeInput & { name_cs: string; name_en: string }>;
  closures: ClosureInput[];
  bookings: HoldInput[];
};

// Everything a capacity decision reads, for the nights [from, to). Called AFTER
// the lock by every write that takes capacity. Bookings are read with explicit
// filters (never a relation _count, which ignores soft delete).
export async function loadCentreState(
  db: Db,
  centerId: string,
  from: DateStr,
  to: DateStr,
  excludeBookingId?: string,
): Promise<CentreState | null> {
  const lodging = await db.centerLodging.findUnique({
    where: { centerId },
    select: {
      enabled: true,
      maxNights: true,
      center: { select: { isActive: true } },
    },
  });
  if (!lodging) return null;
  const [types, closures, bookings] = await Promise.all([
    db.lodgingUnitType.findMany({
      where: { centerId },
      include: {
        occupancyPrices: { select: { adults: true, pricePerNight: true } },
      },
      orderBy: { sortOrder: "asc" },
    }),
    db.lodgingClosure.findMany({
      where: {
        centerId,
        deletedAt: null,
        fromNight: { lt: toDbDate(to) },
        toNight: { gt: toDbDate(from) },
      },
    }),
    db.lodgingBooking.findMany({
      where: {
        centerId,
        deletedAt: null,
        status: { in: ["PENDING", "CONFIRMED"] },
        checkIn: { lt: toDbDate(to) },
        checkOut: { gt: toDbDate(from) },
        ...(excludeBookingId ? { id: { not: excludeBookingId } } : {}),
      },
      select: {
        status: true,
        holdExpiresAt: true,
        deletedAt: true,
        checkIn: true,
        checkOut: true,
        items: { select: { unitTypeId: true, adults: true, children: true } },
      },
    }),
  ]);
  return {
    enabled: lodging.enabled,
    centerActive: lodging.center.isActive,
    maxNights: lodging.maxNights,
    types: new Map(
      types.map((t) => [
        t.id,
        {
          id: t.id,
          name_cs: t.name_cs,
          name_en: t.name_en,
          sellMode: t.sellMode,
          quantity: t.quantity,
          maxPersons: t.maxPersons,
          priceAdult: t.priceAdult,
          priceChild: t.priceChild,
          isActive: t.isActive,
          occupancyPrices: t.occupancyPrices,
        },
      ]),
    ),
    closures: closures.map((c) => ({
      unitTypeId: c.unitTypeId,
      fromNight: fromDbDate(c.fromNight),
      toNight: fromDbDate(c.toNight),
      quantity: c.quantity,
      deletedAt: c.deletedAt,
    })),
    bookings: bookings.map((b) => ({
      status: b.status as BookingStatus,
      holdExpiresAt: b.holdExpiresAt,
      deletedAt: b.deletedAt,
      checkIn: fromDbDate(b.checkIn),
      checkOut: fromDbDate(b.checkOut),
      items: b.items,
    })),
  };
}

function shortagesFor(
  state: CentreState,
  items: ItemInput[],
  checkIn: DateStr,
  checkOut: DateStr,
  now: Date,
): Shortage[] {
  const occ = occupancy({
    from: checkIn,
    to: checkOut,
    types: [...state.types.values()],
    bookings: state.bookings,
    closures: state.closures,
    now,
  });
  return shortages(items, state.types, checkIn, checkOut, occ);
}

// The centre lock. It must find exactly one row: FOR UPDATE on a missing row
// returns nothing and locks nothing, which would silently drop the guarantee.
export async function lockCentre(
  tx: Prisma.TransactionClient,
  centerId: string,
): Promise<void> {
  const rows = await tx.$queryRaw<{ centerId: string }[]>`
    SELECT "centerId" FROM "CenterLodging" WHERE "centerId" = ${centerId} FOR UPDATE`;
  if (rows.length !== 1) throw new LodgingUnavailableError();
}

const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export function appBaseUrl(): string | null {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "");
  if (configured) return configured;
  if (process.env.NODE_ENV !== "production") return "http://localhost:3000";
  return null;
}

// Duck-typed P2002 check — avoids importing generated-client error classes.
function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code: unknown }).code === "P2002"
  );
}

// ─── Submit (public) ────────────────────────────────────────────────────────

export const LODGING_HONEYPOT_SENTINEL = "bot-detected";

export type LodgingSubmitResult = {
  bookingId: string;
  bookingNumber: string | null;
  verificationSent: boolean;
  // A repeat of a request already stored: nothing was sent now, and whether the
  // first mail went out is not recorded — the form must not claim it failed.
  replay?: boolean;
};

// Stores the request as UNVERIFIED and mails the link. It holds nothing, so it
// takes no centre lock: the capacity check here only spares the guest a
// pointless e-mail; the binding check runs at the click, under the lock.
export async function submitLodgingBooking(
  input: LodgingSubmitInput,
  meta: { ipAddress: string | null; lang: Lang; now?: Date },
): Promise<LodgingSubmitResult> {
  if (input.honeypot !== undefined && input.honeypot !== "") {
    console.warn(
      `[lodging] honeypot triggered (ip: ${meta.ipAddress ?? "unknown"})`,
    );
    return {
      bookingId: LODGING_HONEYPOT_SENTINEL,
      bookingNumber: null,
      verificationSent: false,
    };
  }

  const replay = await prisma.lodgingBooking.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    select: { id: true, bookingNumber: true },
  });
  // A replay sends nothing new; whether the first mail went out is not recorded.
  if (replay)
    return {
      bookingId: replay.id,
      bookingNumber: replay.bookingNumber,
      verificationSent: false,
        replay: true,
    };

  const now = meta.now ?? new Date();
  const today = pragueDate(now);
  const state = await loadCentreState(
    prisma,
    input.centerId,
    input.checkIn,
    loadableEnd(input.checkIn, input.checkOut),
  );
  if (!state || !state.enabled || !state.centerActive)
    throw new LodgingUnavailableError();

  const stay = checkGuestStay(
    input.checkIn,
    input.checkOut,
    today,
    state.maxNights,
  );
  if (!stay.ok) throw new LodgingInvalidError(stay.problem);
  const itemProblem = checkItems(input.items, state.types, input.guests);
  if (itemProblem) throw new LodgingInvalidError(itemProblem);
  const short = shortagesFor(
    state,
    input.items,
    input.checkIn,
    input.checkOut,
    now,
  );
  if (short.length > 0) throw new LodgingNoCapacityError(short);
  const priced = priceBooking(input.items, state.types, stay.nights);

  // Lower-cased once here, so every later comparison is plain equality (an
  // insensitive filter compiles to ILIKE, where "_" in an address is a wildcard).
  const email = input.email.trim().toLowerCase();

  const token = randomBytes(32).toString("base64url");
  const year = Number(today.slice(0, 4));

  let created: { id: string; bookingNumber: string };
  try {
    created = await prisma.$transaction(async (tx) => {
      // Native upsert (unique where, no nested writes) → INSERT … ON CONFLICT, so
      // two centres' first booking of a year cannot collide on the counter row.
      const counter = await tx.lodgingCounter.upsert({
        where: { year },
        create: { year, seq: 1 },
        update: { seq: { increment: 1 } },
        select: { seq: true },
      });
      return tx.lodgingBooking.create({
        data: {
          centerId: input.centerId,
          bookingNumber: formatBookingNumber(year, counter.seq),
          checkIn: toDbDate(input.checkIn),
          checkOut: toDbDate(input.checkOut),
          email,
          phone: input.phone?.trim() || null,
          guestNote: input.guestNote?.trim() || null,
          locale: meta.lang,
          status: "UNVERIFIED",
          verifyTokenHash: hashToken(token),
          verifyExpiresAt: new Date(
            now.getTime() + VERIFY_LINK_HOURS * 3_600_000,
          ),
          totalPrice: priced.totalPrice,
          idempotencyKey: input.idempotencyKey,
          ipAddress: meta.ipAddress,
          gdprConsent: input.gdprConsent,
          items: {
            createMany: {
              data: input.items.map((item, i) => ({
                unitTypeId: item.unitTypeId,
                adults: item.adults,
                children: item.children,
                pricePerNight: priced.items[i]!.pricePerNight,
                totalPrice: priced.items[i]!.totalPrice,
              })),
            },
          },
          guests: {
            createMany: {
              data: input.guests.map((g, i) => ({
                fullName: g.fullName,
                ageCategory: g.ageCategory,
                sortOrder: i,
              })),
            },
          },
        },
        select: { id: true, bookingNumber: true },
      });
    }, LOCKED_TX);
  } catch (err) {
    if (isUniqueViolation(err)) {
      const winner = await prisma.lodgingBooking.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        select: { id: true, bookingNumber: true },
      });
      if (winner)
        return {
          bookingId: winner.id,
          bookingNumber: winner.bookingNumber,
          verificationSent: false,
        replay: true,
        };
    }
    throw err;
  }

  // After commit, non-blocking (invariant 6).
  const base = appBaseUrl();
  let verificationSent = false;
  if (base) {
    const summary = await loadSummaryForMail(created.id, meta.lang);
    if (summary) {
      const mail = buildGuestMail("verify", summary, meta.lang, {
        verifyUrl: `${base}/${meta.lang}/lodging/verify?token=${token}`,
      });
      const r = await sendLodgingMail(email, mail);
      verificationSent = r.sent;
      if (!r.sent)
        console.error(
          `[lodging] verify mail failed for ${created.id}: ${r.error}`,
        );
    }
  } else {
    console.error(
      "[lodging] NEXT_PUBLIC_APP_URL is not set — cannot build the verify link",
    );
  }
  return {
    bookingId: created.id,
    bookingNumber: created.bookingNumber,
    verificationSent,
  };
}

// ─── The click on the e-mail link ───────────────────────────────────────────

export type VerifyOutcome =
  | {
      outcome: "held";
      bookingNumber: string;
      holdExpiresAt: Date;
      centerId: string;
    }
  | {
      outcome: "already";
      bookingNumber: string;
      status: BookingStatus;
      centerId: string;
    }
  | { outcome: "link_expired"; bookingNumber: string; centerId: string }
  | { outcome: "no_capacity"; bookingNumber: string; centerId: string }
  | { outcome: "unavailable"; bookingNumber: string; centerId: string }
  | { outcome: "duplicate_pending"; bookingNumber: string; centerId: string }
  | { outcome: "not_found" };

// The clock a capacity decision reads. It is read AFTER the centre lock is
// held: an instant taken before a wait on the lock is stale by the time the
// decision is made, and a stale "now" makes a lapsed hold look alive.
export type Clock = () => Date;
const systemClock: Clock = () => new Date();

// Turns an UNVERIFIED request into a 24 h hold, if it still fits. Called from a
// POST (the page behind the link asks for one more click), never from the GET
// of the link itself: mail scanners open links on their own.
export async function verifyLodgingBooking(
  token: string,
  clock: Clock = systemClock,
): Promise<VerifyOutcome> {
  const pre = await prisma.lodgingBooking.findUnique({
    where: { verifyTokenHash: hashToken(token) },
    select: { id: true, centerId: true, deletedAt: true },
  });
  if (!pre || pre.deletedAt) return { outcome: "not_found" };

  const result = await prisma.$transaction(
    async (tx): Promise<VerifyOutcome> => {
      await lockCentre(tx, pre.centerId);
      const now = clock();
      const b = await tx.lodgingBooking.findUnique({
        where: { id: pre.id },
        include: {
          items: { select: { unitTypeId: true, adults: true, children: true } },
          guests: { where: { deletedAt: null }, select: { ageCategory: true } },
        },
      });
      if (!b || b.deletedAt) return { outcome: "not_found" };
      const base = { bookingNumber: b.bookingNumber, centerId: b.centerId };
      if (b.status !== "UNVERIFIED")
        return {
          ...base,
          outcome: "already",
          status: b.status as BookingStatus,
        };

      const close = async (
        outcome: "link_expired" | "no_capacity" | "unavailable",
      ): Promise<VerifyOutcome> => {
        await tx.lodgingBooking.updateMany({
          where: { id: b.id, status: "UNVERIFIED" },
          data: { status: "EXPIRED" },
        });
        return { ...base, outcome };
      };
      if (!b.verifyExpiresAt || b.verifyExpiresAt <= now)
        return close("link_expired");
      // A stay that has already begun is not held any more, however the link survived.
      if (fromDbDate(b.checkIn) < pragueDate(now)) return close("link_expired");

      const checkIn = fromDbDate(b.checkIn);
      const checkOut = fromDbDate(b.checkOut);
      const state = await loadCentreState(
        tx,
        b.centerId,
        checkIn,
        checkOut,
        b.id,
      );
      if (!state || !state.enabled || !state.centerActive)
        return close("unavailable");
      if (checkItems(b.items, state.types, b.guests))
        return close("unavailable");

      // One live request per e-mail and centre waits for a decision at a time.
      const waiting = await tx.lodgingBooking.findMany({
        where: {
          centerId: b.centerId,
          id: { not: b.id },
          email: b.email,
          status: "PENDING",
          deletedAt: null,
        },
        select: { status: true, holdExpiresAt: true, deletedAt: true },
      });
      if (
        waiting.some((w) =>
          holdsCapacity({ ...w, status: w.status as BookingStatus }, now),
        )
      ) {
        return { ...base, outcome: "duplicate_pending" };
      }

      if (shortagesFor(state, b.items, checkIn, checkOut, now).length > 0)
        return close("no_capacity");

      const holdExpiresAt = new Date(now.getTime() + HOLD_HOURS * 3_600_000);
      const { count } = await tx.lodgingBooking.updateMany({
        where: { id: b.id, status: "UNVERIFIED" },
        data: { status: "PENDING", verifiedAt: now, holdExpiresAt },
      });
      if (count !== 1) {
        // Lost to the daily job's sweep of stale links (it takes no lock): report
        // what the row now says, not what this call hoped to write.
        const fresh = await tx.lodgingBooking.findUnique({
          where: { id: b.id },
          select: { status: true },
        });
        return {
          ...base,
          outcome: "already",
          status: (fresh?.status ?? "EXPIRED") as BookingStatus,
        };
      }
      return { ...base, outcome: "held", holdExpiresAt };
    },
    LOCKED_TX,
  );

  if (result.outcome === "held") {
    // The start of a hold is audited like every other step of a booking.
    await logAuditEvent({
      userId: null,
      action: "lodging.verify",
      entityType: "LodgingBooking",
      entityId: pre.id,
      newData: { status: "PENDING", holdExpiresAt: result.holdExpiresAt },
    });
    // After commit: a mail problem must never turn a committed hold into an error.
    await notifyHeld(pre.id, result.holdExpiresAt).catch((err) =>
      console.error(`[lodging] notifications failed for ${pre.id}`, err),
    );
  }
  return result;
}

async function notifyHeld(
  bookingId: string,
  holdExpiresAt: Date,
): Promise<void> {
  const b = await prisma.lodgingBooking.findUnique({
    where: { id: bookingId },
    select: { email: true, locale: true, centerId: true },
  });
  if (!b) return;
  const lang: Lang = b.locale === "en" ? "en" : "cs";
  const guestSummary = await loadSummaryForMail(bookingId, lang);
  if (guestSummary) {
    const r = await sendLodgingMail(
      b.email,
      buildGuestMail("held", guestSummary, lang, { holdUntil: holdExpiresAt }),
    );
    if (!r.sent)
      console.error(`[lodging] held mail failed for ${bookingId}: ${r.error}`);
  }
  const adminSummary =
    lang === "cs" ? guestSummary : await loadSummaryForMail(bookingId, "cs");
  const recipients = await resolveLodgingRecipients(b.centerId);
  if (adminSummary && recipients.length > 0) {
    const base = appBaseUrl();
    const mail = buildAdminNewRequestMail(
      adminSummary,
      b.email,
      holdExpiresAt,
      base ? `${base}/cs/admin/lodging/${bookingId}` : null,
    );
    const r = await sendLodgingMail(recipients, mail);
    if (!r.sent)
      console.error(`[lodging] admin mail failed for ${bookingId}: ${r.error}`);
  }
}

// ─── Who is told about new requests ─────────────────────────────────────────

// Every current ADMIN of the centre unless he opted out. Resolved now, against
// today's UserCenter rows — so someone moved off the centre stops receiving
// guests' details. Never nobody: all opted out (or none left) → every admin of
// the centre; no admin at all → the super-admins.
export async function resolveLodgingRecipients(
  centerId: string,
): Promise<string[]> {
  const [admins, optOuts] = await Promise.all([
    prisma.userCenter.findMany({
      where: { centerId, user: { role: "ADMIN" } },
      select: { user: { select: { id: true, email: true } } },
    }),
    prisma.lodgingNotifyOptOut.findMany({
      where: { centerId },
      select: { userId: true },
    }),
  ]);
  const out = new Set(optOuts.map((o) => o.userId));
  const all = admins.map((a) => a.user);
  const chosen = all.filter((u) => !out.has(u.id));
  if (chosen.length > 0) return [...new Set(chosen.map((u) => u.email))];
  if (all.length > 0) return [...new Set(all.map((u) => u.email))];
  const supers = await prisma.user.findMany({
    where: { role: "SUPER_ADMIN" },
    select: { email: true },
  });
  return [...new Set(supers.map((u) => u.email))];
}

// ─── Admin decisions ────────────────────────────────────────────────────────

const ACTION_RULES = {
  CONFIRM: {
    from: ["PENDING", "EXPIRED"] as BookingStatus[],
    to: "CONFIRMED",
    mail: "confirmed",
    audit: "lodging.confirm",
  },
  REJECT: {
    from: ["PENDING"] as BookingStatus[],
    to: "REJECTED",
    mail: "rejected",
    audit: "lodging.reject",
  },
  CANCEL: {
    from: ["CONFIRMED"] as BookingStatus[],
    to: "CANCELLED",
    mail: "cancelled",
    audit: "lodging.cancel",
  },
} as const;

export function canAdminSeeCentre(
  ctx: AdminContext,
  centerId: string,
): boolean {
  return ctx.role === "SUPER_ADMIN" || ctx.centerIds.includes(centerId);
}

export async function decideLodgingBooking(
  id: string,
  input: LodgingDecisionInput,
  ctx: AdminContext,
  clock: Clock = systemClock,
): Promise<{ id: string; status: BookingStatus; updatedAt: Date; mailSent: boolean }> {
  const rule = ACTION_RULES[input.action];
  const head = await prisma.lodgingBooking.findFirst({
    where: { id, deletedAt: null },
    select: { centerId: true },
  });
  if (!head) throw new LodgingNotFoundError();
  if (!canAdminSeeCentre(ctx, head.centerId)) throw new LodgingForbiddenError();
  const seen = new Date(input.updatedAt);

  const decided = await prisma.$transaction(async (tx) => {
    // Confirming a request whose hold has lapsed takes capacity again: same lock
    // and same re-read as the click. Reject and cancel only free capacity.
    if (input.action === "CONFIRM") await lockCentre(tx, head.centerId);
    const now = clock(); // after the lock — see Clock
    const b = await tx.lodgingBooking.findUnique({
      where: { id },
      include: {
        items: { select: { unitTypeId: true, adults: true, children: true } },
      },
    });
    if (!b || b.deletedAt) throw new LodgingNotFoundError();
    if (b.updatedAt.getTime() !== seen.getTime())
      throw new LodgingConflictError();
    if (!rule.from.includes(b.status as BookingStatus)) {
      throw new LodgingConflictError("not_applicable");
    }
    if (input.action === "CONFIRM") {
      // EXPIRED also ends requests whose link was never clicked: confirming one
      // would mail "confirmed" to an address that never proved itself.
      if (b.verifiedAt === null)
        throw new LodgingConflictError("never_verified");
      if (fromDbDate(b.checkOut) <= pragueDate(now))
        throw new LodgingConflictError("stay_over");
    }

    if (
      input.action === "CONFIRM" &&
      !holdsCapacity({ ...b, status: b.status as BookingStatus }, now)
    ) {
      const today = pragueDate(now);
      const arrival = fromDbDate(b.checkIn);
      // Nights already past take no capacity from anyone.
      const checkIn = arrival < today ? today : arrival;
      const checkOut = fromDbDate(b.checkOut);
      const state = await loadCentreState(
        tx,
        b.centerId,
        checkIn,
        checkOut,
        b.id,
      );
      if (!state) throw new LodgingUnavailableError();
      // A type deactivated after the hold lapsed must not come back to life.
      if (b.items.some((i) => !state.types.get(i.unitTypeId)?.isActive)) {
        throw new LodgingConflictError("type_gone");
      }
      const short = shortagesFor(state, b.items, checkIn, checkOut, now);
      if (short.length > 0) throw new LodgingNoCapacityError(short);
    }

    const { count } = await tx.lodgingBooking.updateMany({
      where: {
        id,
        status: { in: rule.from },
        updatedAt: seen,
        ...(input.action === "CONFIRM" ? { verifiedAt: { not: null } } : {}),
      },
      data: {
        status: rule.to,
        decidedAt: now,
        decidedById: ctx.userId,
        ...(input.action === "CONFIRM"
          ? {}
          : { rejectReason: input.reason?.trim() || null }),
      },
    });
    if (count !== 1) throw new LodgingConflictError();
    // Read back inside the transaction: nothing after the commit may fail the call.
    const fresh = await tx.lodgingBooking.findUniqueOrThrow({
      where: { id },
      select: { status: true, updatedAt: true, rejectReason: true },
    });
    return {
      before: { status: b.status, email: b.email, locale: b.locale },
      after: fresh,
    };
  }, LOCKED_TX);
  const { before, after } = decided;

  await logAuditEvent({
    userId: ctx.userId,
    ip: ctx.ip,
    action: rule.audit,
    entityType: "LodgingBooking",
    entityId: id,
    oldData: { status: before.status },
    newData: { status: after.status, reason: after.rejectReason },
  });

  const lang: Lang = before.locale === "en" ? "en" : "cs";
  const summary = await loadSummaryForMail(id, lang);
  // Whether the guest was actually told: the decision stands either way, but the
  // admin must not read "the guest got an e-mail" when the mail never left.
  let mailSent = false;
  if (summary) {
    const r = await sendLodgingMail(
      before.email,
      buildGuestMail(rule.mail as GuestMailKind, summary, lang, {
        reason: after.rejectReason,
      }),
    );
    mailSent = r.sent;
    if (!r.sent)
      console.error(`[lodging] ${rule.mail} mail failed for ${id}: ${r.error}`);
  }
  return {
    id,
    status: after.status as BookingStatus,
    updatedAt: after.updatedAt,
    mailSent,
  };
}

// ─── The daily job ──────────────────────────────────────────────────────────

export type LodgingJobResult = {
  expired: string[]; // booking numbers flipped PENDING → EXPIRED
  noticesFailed: string[]; // flipped, but the guest's notice did not go out
  failed: string[]; // a step threw; the row is left for the next run
  unverifiedExpired: number;
  digests: { centerId: string; pending: number; sent: boolean }[];
};

// Reconciles the stored statuses: running it twice flips nothing the second
// time (the digest, a reminder, is sent again on a second run). Capacity is
// already free the instant a hold lapses; this only stores the status, tells
// the guest, and reminds the admins of what is still waiting. One failing row
// or centre is reported and skipped — it never stops the rest of the run.
export async function runLodgingDailyJob(
  now: Date,
  opts: { dryRun?: boolean } = {},
): Promise<LodgingJobResult> {
  const result: LodgingJobResult = {
    expired: [],
    noticesFailed: [],
    failed: [],
    unverifiedExpired: 0,
    digests: [],
  };

  const lapsed = await prisma.lodgingBooking.findMany({
    where: { status: "PENDING", holdExpiresAt: { lte: now }, deletedAt: null },
    select: { id: true, bookingNumber: true, email: true, locale: true },
  });
  for (const b of lapsed) {
    if (opts.dryRun) {
      result.expired.push(b.bookingNumber);
      continue;
    }
    try {
      // Row by row and conditional: an admin confirming at this very moment wins
      // or loses cleanly, and only a row THIS run flipped is mailed.
      const { count } = await prisma.lodgingBooking.updateMany({
        where: { id: b.id, status: "PENDING", holdExpiresAt: { lte: now } },
        data: { status: "EXPIRED" },
      });
      if (count !== 1) continue;
      result.expired.push(b.bookingNumber);
      await logAuditEvent({
        userId: null,
        action: "lodging.expire",
        entityType: "LodgingBooking",
        entityId: b.id,
        oldData: { status: "PENDING" },
        newData: { status: "EXPIRED" },
      });
      const lang: Lang = b.locale === "en" ? "en" : "cs";
      const summary = await loadSummaryForMail(b.id, lang);
      const r = summary
        ? await sendLodgingMail(
            b.email,
            buildGuestMail("expired", summary, lang),
          )
        : { sent: false };
      if (r.sent) {
        await prisma.lodgingBooking.update({
          where: { id: b.id },
          data: { expiryNoticeSentAt: now },
        });
      } else {
        result.noticesFailed.push(b.bookingNumber);
      }
    } catch (err) {
      console.error(`[lodging] daily job failed on ${b.bookingNumber}`, err);
      result.failed.push(b.bookingNumber);
    }
  }

  const staleWhere = {
    status: "UNVERIFIED" as const,
    verifyExpiresAt: { lte: now },
    deletedAt: null,
  };
  result.unverifiedExpired = opts.dryRun
    ? await prisma.lodgingBooking.count({ where: staleWhere })
    : (
        await prisma.lodgingBooking.updateMany({
          where: staleWhere,
          data: { status: "EXPIRED" },
        })
      ).count;

  const waiting = await prisma.lodgingBooking.findMany({
    where: { status: "PENDING", holdExpiresAt: { gt: now }, deletedAt: null },
    select: {
      centerId: true,
      bookingNumber: true,
      checkIn: true,
      checkOut: true,
      holdExpiresAt: true,
      center: { select: { name_cs: true } },
      _count: { select: { guests: { where: { deletedAt: null } } } },
    },
    orderBy: { holdExpiresAt: "asc" },
  });
  const byCentre = new Map<string, typeof waiting>();
  for (const w of waiting)
    byCentre.set(w.centerId, [...(byCentre.get(w.centerId) ?? []), w]);
  const base = appBaseUrl();
  for (const [centerId, rows] of byCentre) {
    if (opts.dryRun) {
      result.digests.push({ centerId, pending: rows.length, sent: false });
      continue;
    }
    try {
      const recipients = await resolveLodgingRecipients(centerId);
      const mail = buildAdminDigestMail(
        rows[0]!.center.name_cs,
        rows.map((r) => ({
          bookingNumber: r.bookingNumber,
          checkIn: fromDbDate(r.checkIn),
          checkOut: fromDbDate(r.checkOut),
          guests: r._count.guests,
          holdUntil: r.holdExpiresAt!,
        })),
        base ? `${base}/cs/admin/lodging` : null,
      );
      const r =
        recipients.length > 0
          ? await sendLodgingMail(recipients, mail)
          : { sent: false };
      result.digests.push({ centerId, pending: rows.length, sent: r.sent });
    } catch (err) {
      console.error(`[lodging] digest failed for ${centerId}`, err);
      result.digests.push({ centerId, pending: rows.length, sent: false });
    }
  }
  return result;
}

// ─── Mail summary ───────────────────────────────────────────────────────────

// Never throws: it runs after a commit, where a failure may cost the e-mail but
// never the write (invariant 6). A missing or unreadable booking yields null.
export async function loadSummaryForMail(
  bookingId: string,
  lang: Lang,
): Promise<LodgingEmailSummary | null> {
  try {
    return await readSummary(bookingId, lang);
  } catch (err) {
    console.error(
      `[lodging] could not build the mail summary for ${bookingId}`,
      err,
    );
    return null;
  }
}

async function readSummary(
  bookingId: string,
  lang: Lang,
): Promise<LodgingEmailSummary | null> {
  const b = await prisma.lodgingBooking.findUnique({
    where: { id: bookingId },
    select: {
      bookingNumber: true,
      checkIn: true,
      checkOut: true,
      totalPrice: true,
      center: {
        select: {
          name_cs: true,
          name_en: true,
          lodging: { select: { info_cs: true, info_en: true } },
        },
      },
      items: {
        select: {
          adults: true,
          children: true,
          totalPrice: true,
          unitType: { select: { name_cs: true, name_en: true } },
        },
        orderBy: { id: "asc" },
      },
      guests: {
        where: { deletedAt: null },
        select: { fullName: true },
        orderBy: { sortOrder: "asc" },
      },
    },
  });
  if (!b) return null;
  const checkIn = fromDbDate(b.checkIn);
  const checkOut = fromDbDate(b.checkOut);
  const info =
    lang === "cs"
      ? b.center.lodging?.info_cs
      : b.center.lodging?.info_en || b.center.lodging?.info_cs;
  return {
    bookingNumber: b.bookingNumber,
    centerName: lang === "cs" ? b.center.name_cs : b.center.name_en,
    checkIn,
    checkOut,
    nights: daysBetween(checkIn, checkOut),
    items: b.items.map((i) => ({
      name: lang === "cs" ? i.unitType.name_cs : i.unitType.name_en,
      adults: i.adults,
      children: i.children,
      totalPrice: i.totalPrice,
    })),
    guests: b.guests.map((g) => g.fullName),
    totalPrice: b.totalPrice,
    info: info ?? null,
  };
}

// Live lodging bookings of a centre from today on — what deactivating the
// centre would strand (S10): confirmed stays not yet over, and holds still live.
export async function countLiveLodgingBookings(centerId: string, now: Date = new Date()): Promise<number> {
  const today = toDbDate(pragueDate(now));
  return prisma.lodgingBooking.count({
    where: {
      centerId,
      deletedAt: null,
      OR: [
        { status: "CONFIRMED", checkOut: { gt: today } },
        { status: "PENDING", holdExpiresAt: { gt: now } },
      ],
    },
  });
}
