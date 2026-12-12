// modules/lodging/public — what a visitor may read about a centre's year-round
// accommodation (M65d): the offer, free capacity per night, a price quote, the
// request behind an e-mail link, and sending that link again.
//
// Nothing here names who holds what: availability is counts per type and night.
// Only active types with a complete price list are offered — a type the admin
// is still filling in is invisible to the public.

import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { buildGuestMail, sendLodgingMail } from "@/lib/email/lodging";
import {
  addDays,
  bookingWindow,
  checkGuestStay,
  checkItems,
  daysBetween,
  fromDbDate,
  isDateStr,
  loadableEnd,
  occupancy,
  pragueDate,
  priceBooking,
  priceListGap,
  shortages,
  VERIFY_LINK_HOURS,
  type AgeCategory,
  type DateStr,
  type ItemInput,
  type Shortage,
  type UnitTypeInput,
} from "./engine";
import {
  appBaseUrl,
  LodgingInvalidError,
  LodgingUnavailableError,
  loadCentreState,
  loadSummaryForMail,
} from "./index";

type Lang = "cs" | "en";

export type PublicLodgingType = {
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
  occupancyPrices: { adults: number; pricePerNight: number }[];
};

export type PublicLodgingOffer = {
  center: { id: string; name_cs: string; name_en: string };
  maxNights: number;
  info_cs: string | null;
  info_en: string | null;
  window: { firstNight: DateStr; lastNight: DateStr };
  types: PublicLodgingType[];
};

// A type a guest can book: active (the reads below ask only for those) and
// fully priced. The type editor cannot save a type without its prices, so the
// price check is a defence, kept in this one place for both the offer and the
// homepage picker — they must never disagree about whether a centre has rooms.
function isBookableType(t: UnitTypeInput): boolean {
  return priceListGap(t) === null;
}

// The centre's offer, or null when it offers none: inactive centre, lodging
// switched off, or no type a guest could actually book.
export async function getPublicLodgingOffer(centerId: string, now: Date = new Date()): Promise<PublicLodgingOffer | null> {
  const row = await prisma.centerLodging.findUnique({
    where: { centerId },
    select: {
      enabled: true,
      maxNights: true,
      info_cs: true,
      info_en: true,
      center: {
        select: {
          id: true,
          name_cs: true,
          name_en: true,
          isActive: true,
          lodgingTypes: {
            where: { isActive: true },
            include: { occupancyPrices: { select: { adults: true, pricePerNight: true }, orderBy: { adults: "asc" } } },
            orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          },
        },
      },
    },
  });
  if (!row || !row.enabled || !row.center.isActive) return null;
  const types = row.center.lodgingTypes
    .filter(isBookableType)
    .map((t) => ({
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
      occupancyPrices: t.occupancyPrices,
    }));
  if (types.length === 0) return null;
  return {
    center: { id: row.center.id, name_cs: row.center.name_cs, name_en: row.center.name_en },
    maxNights: row.maxNights,
    info_cs: row.info_cs,
    info_en: row.info_en,
    window: bookingWindow(pragueDate(now)),
    types,
  };
}

// A centre's public identity, or null for an unknown or inactive one.
export async function getPublicCentre(id: string): Promise<{ id: string; name_cs: string; name_en: string } | null> {
  return prisma.center.findFirst({ where: { id, isActive: true }, select: { id: true, name_cs: true, name_en: true } });
}

export type PublicCentreEntry = { id: string; name_cs: string; name_en: string; lodging: boolean; events: boolean };

// The homepage's centre picker: every active centre that has something to
// offer right now — a visible event (the caller passes the centres of the
// events it already shows) or accommodation a guest could actually book.
// A centre whose lodging is switched on but has no bookable type is listed only
// for its events, exactly as its own page then offers no accommodation.
export async function listPublicCentres(eventCentreIds: readonly string[]): Promise<PublicCentreEntry[]> {
  const withEvents = new Set(eventCentreIds);
  const rows = await prisma.center.findMany({
    where: {
      isActive: true,
      OR: [{ id: { in: [...withEvents] } }, { lodging: { is: { enabled: true } } }],
    },
    select: {
      id: true,
      name_cs: true,
      name_en: true,
      lodging: { select: { enabled: true } },
      lodgingTypes: {
        where: { isActive: true },
        include: { occupancyPrices: { select: { adults: true, pricePerNight: true } } },
      },
    },
    orderBy: [{ sortOrder: "asc" }, { name_cs: "asc" }],
  });
  return rows
    .map((c) => ({
      id: c.id,
      name_cs: c.name_cs,
      name_en: c.name_en,
      lodging: c.lodging?.enabled === true && c.lodgingTypes.some(isBookableType),
      events: withEvents.has(c.id),
    }))
    .filter((c) => c.lodging || c.events);
}

// The longest stretch one availability read may cover.
export const AVAILABILITY_MAX_NIGHTS = 62;

export type PublicAvailability = {
  from: DateStr;
  to: DateStr;
  // per offered type: free count for each night in [from, to)
  free: Record<string, number[]>;
};

// Free beds / units per offered type and night, clipped to the booking window.
export async function getPublicAvailability(
  centerId: string,
  from: DateStr,
  to: DateStr,
  now: Date = new Date(),
): Promise<PublicAvailability | null> {
  if (!isDateStr(from) || !isDateStr(to)) return null;
  const offer = await getPublicLodgingOffer(centerId, now);
  if (!offer) return null;
  const start = from < offer.window.firstNight ? offer.window.firstNight : from;
  const windowEnd = addDays(offer.window.lastNight, 1);
  let end = to > windowEnd ? windowEnd : to;
  if (daysBetween(start, end) > AVAILABILITY_MAX_NIGHTS) end = addDays(start, AVAILABILITY_MAX_NIGHTS);
  if (end <= start) return { from: start, to: start, free: {} };
  const state = await loadCentreState(prisma, centerId, start, end);
  if (!state) return null;
  const offered = new Set(offer.types.map((t) => t.id));
  const occ = occupancy({
    from: start,
    to: end,
    types: [...state.types.values()],
    bookings: state.bookings,
    closures: state.closures,
    now,
  });
  const free: Record<string, number[]> = {};
  for (const [typeId, nights] of occ) {
    if (offered.has(typeId)) free[typeId] = [...nights.values()].map((n) => n.free);
  }
  return { from: start, to: end, free };
}

export type LodgingQuote = {
  nights: number;
  items: { unitTypeId: string; adults: number; children: number; pricePerNight: number; totalPrice: number }[];
  totalPrice: number;
  shortages: Shortage[];
};

// The price and the fit of a request, without writing anything. Informational
// (invariant 3): the submit prices again on the server.
export async function quoteLodging(
  input: {
    centerId: string;
    checkIn: DateStr;
    checkOut: DateStr;
    items: ItemInput[];
    guests: { ageCategory: AgeCategory }[];
  },
  now: Date = new Date(),
): Promise<LodgingQuote> {
  const state = await loadCentreState(prisma, input.centerId, input.checkIn, loadableEnd(input.checkIn, input.checkOut));
  if (!state || !state.enabled || !state.centerActive) throw new LodgingUnavailableError();
  const stay = checkGuestStay(input.checkIn, input.checkOut, pragueDate(now), state.maxNights);
  if (!stay.ok) throw new LodgingInvalidError(stay.problem);
  const problem = checkItems(input.items, state.types, input.guests);
  if (problem) throw new LodgingInvalidError(problem);
  const priced = priceBooking(input.items, state.types, stay.nights);
  const occ = occupancy({
    from: input.checkIn,
    to: input.checkOut,
    types: [...state.types.values()],
    bookings: state.bookings,
    closures: state.closures,
    now,
  });
  return {
    nights: stay.nights,
    items: input.items.map((it, i) => ({ ...it, ...priced.items[i]! })),
    totalPrice: priced.totalPrice,
    shortages: shortages(input.items, state.types, input.checkIn, input.checkOut, occ),
  };
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export type LodgingPeek =
  | { state: "not_found" }
  | {
      state: "ready" | "done" | "expired";
      bookingNumber: string;
      center: { id: string; name_cs: string; name_en: string };
      checkIn: DateStr;
      checkOut: DateStr;
      nights: number;
      guests: number;
      totalPrice: number;
    };

// What the page behind the e-mail link shows BEFORE the guest's click. Reads
// only: mail scanners open links by themselves, and opening must not hold
// anything. "done" = already confirmed (or decided); "expired" = too late.
export async function peekLodgingVerification(token: string, now: Date = new Date()): Promise<LodgingPeek> {
  const b = await prisma.lodgingBooking.findUnique({
    where: { verifyTokenHash: hashToken(token) },
    select: {
      bookingNumber: true,
      status: true,
      verifyExpiresAt: true,
      deletedAt: true,
      checkIn: true,
      checkOut: true,
      totalPrice: true,
      center: { select: { id: true, name_cs: true, name_en: true } },
      _count: { select: { guests: { where: { deletedAt: null } } } },
    },
  });
  if (!b || b.deletedAt) return { state: "not_found" };
  const state =
    b.status !== "UNVERIFIED"
      ? b.status === "EXPIRED"
        ? "expired"
        : "done"
      : !b.verifyExpiresAt || b.verifyExpiresAt <= now
        ? "expired"
        : "ready";
  const checkIn = fromDbDate(b.checkIn);
  const checkOut = fromDbDate(b.checkOut);
  return {
    state,
    bookingNumber: b.bookingNumber,
    center: b.center,
    checkIn,
    checkOut,
    nights: daysBetween(checkIn, checkOut),
    guests: b._count.guests,
    totalPrice: b.totalPrice,
  };
}

export type ResendOutcome = { sent: boolean; reason?: "not_waiting" | "too_late" | "failed" };

// Sends the link again with a NEW token (only the hash of a token is stored,
// so the old one cannot be re-sent) and a fresh 24 h — for a request still
// waiting for its click whose link has not yet expired and whose stay starts
// tomorrow or later. Re-arming an expired one would let a request outlive the
// daily job and be held for a stay already begun. The mail goes only to the
// address stored with the request, never to one the caller names. A failure to
// build or to send the new mail never kills a link that may already have
// arrived: the token rotates only once the mail is ready, and a refused send
// puts the old one back.
export async function resendLodgingLink(bookingId: string, now: Date = new Date()): Promise<ResendOutcome> {
  const b = await prisma.lodgingBooking.findUnique({
    where: { id: bookingId },
    select: { email: true, locale: true, status: true, deletedAt: true, verifyExpiresAt: true, verifyTokenHash: true, checkIn: true },
  });
  if (!b || b.deletedAt || b.status !== "UNVERIFIED") return { sent: false, reason: "not_waiting" };
  if (!b.verifyExpiresAt || b.verifyExpiresAt <= now || fromDbDate(b.checkIn) <= pragueDate(now)) {
    return { sent: false, reason: "too_late" };
  }
  const lang: Lang = b.locale === "en" ? "en" : "cs";
  const summary = await loadSummaryForMail(bookingId, lang);
  const base = appBaseUrl();
  if (!summary || !base) return { sent: false, reason: "failed" };

  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashToken(token);
  const { count } = await prisma.lodgingBooking.updateMany({
    where: { id: bookingId, status: "UNVERIFIED", deletedAt: null, verifyExpiresAt: { gt: now } },
    data: {
      verifyTokenHash: tokenHash,
      verifyExpiresAt: new Date(now.getTime() + VERIFY_LINK_HOURS * 3_600_000),
    },
  });
  if (count !== 1) return { sent: false, reason: "not_waiting" };
  const r = await sendLodgingMail(
    b.email,
    buildGuestMail("verify", summary, lang, { verifyUrl: `${base}/${lang}/lodging/verify?token=${token}` }),
  );
  if (r.sent) return { sent: true };
  // Only if nothing else has moved the row since (another resend, the click).
  await prisma.lodgingBooking.updateMany({
    where: { id: bookingId, status: "UNVERIFIED", verifyTokenHash: tokenHash },
    data: { verifyTokenHash: b.verifyTokenHash, verifyExpiresAt: b.verifyExpiresAt },
  });
  return { sent: false, reason: "failed" };
}
