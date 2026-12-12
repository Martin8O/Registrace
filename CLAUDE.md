# REGISTRACE — Project Memory for Claude Code

@AGENTS.md

Bilingual (CZ/EN) web app for registering to meditation / community events run by
Buddhismus Diamantové cesty (BDC) centres. Public users register themselves + fellow
participants; the app prices the stay and emails a confirmation. Admins manage events,
registrations, and exports.

> This file is the always-loaded **constitution**: stable rules + navigation only.
> Point-in-time status, milestone logs, and deep reference live in `local/`
> (see below). Do not paste build status into this file.

> **Note for readers of the public repository:** everything under `local/` referenced below is
> the maintainer's private Claude Code workspace (session state, notes, build history). It is
> gitignored and deliberately **not published**, so those paths will not exist in a clone —
> this file is included because it documents the architectural rules the code is held to.
> Nothing outside `local/` depends on it.

## Session Start Protocol
At the start of every new session, before any other action:
1. Read `local/SESSION_BOOTSTRAP.md` fully (current state, phase, invariants, progress).
2. Check whether the user has left notes or updated the bootstrap since last session.
3. Confirm the current active prompt with the user before executing it.
4. Consult other `local/` files only when you need deeper detail (index below).

## Memory directory (OVERRIDE — project-local, not user-profile)
All memory files for this project live in **`local/wiki/`** (gitignored, copied manually
when moving to a new machine). This overrides the default Claude Code auto-memory path
(`<user-profile>/.claude/projects/…/memory/`).

- **Index:** `local/wiki/MEMORY.md` — one-line pointer per memory file.
- **Reads:** always look up memories from `local/wiki/`.
- **Writes:** always write new memory files to `local/wiki/` and update `local/wiki/MEMORY.md`.
- Never write project memory to the user-profile path (`<user-profile>/.claude/…`).

## Where things live (`local/` — gitignored, never pushed)
`local/` is Claude Code's internal workspace (notes, wiki, session state).
- `SESSION_BOOTSTRAP.md` — **read every session**: current state, invariants, build progress.
- `architecture.md` — data model, API route map, auth/roles (read before schema/API work).
- `visual-identity.md` — BDC design tokens, fonts, component classes (read before UI work).
- `CLAUDE - ALL PROMPTS.md` — canonical build guide B1–B8 + P1–P8 (source of the next prompt).
- `Prompts requirements.md` — how prompts must be structured (5 blocks, definition-of-done).
- `Step B*.md` — finalized, ready-to-run prompts per phase (incl. full B4.5 token spec).
- `wiki/` — project memory files (MEMORY.md index + individual memory files).

Build history (`local/`, gitignored): `local/DEVELOPMENT_HISTORY.md` (CZ) +
`local/DEVELOPMENT_HISTORY_en.md` (EN) — full chronological per-milestone log.

## Tech stack
Next.js 16 App Router · TypeScript strict · Prisma 7 ORM · Supabase (Postgres hosting + Auth) ·
next-intl 4 (i18n) · Zod 4 (validation — only lib) · React Hook Form · Resend (email) · Vercel.
**No Docker.** Exact versions → `package.json`; deeper stack notes → SESSION_BOOTSTRAP §A.

## Mandatory architecture rules (non-negotiable)
1. Auth = Supabase Auth. Data = Prisma. Never mix.
2. Pricing engine = /modules/pricing, pure functions, server-only, no DB access.
3. Frontend prices are informational only. Backend prices are authoritative.
4. Final prices always recalculated server-side before DB write.
5. UI texts = next-intl JSON files. Event content = bilingual DB columns (title_cs/title_en).
6. Email = Resend only. Email failure is non-blocking (never rollback DB transaction).
7. Hosting = Vercel + Supabase. No Docker.
8. No fat route handlers. Business logic in /modules/* services.
9. Soft delete (deletedAt) on events, registrations and participants; centres are deactivated
   (`isActive`), never deleted. Removing an admin deletes the User row (its removal is audited).
10. Monetary values = whole CZK integers (80 CZK stored as 80, not 8000).
11. Datetimes = UTC in DB, displayed in Europe/Prague timezone in UI.
12. User.id = @db.Uuid (matches Supabase Auth auth.users.id UUID format).
13. Supabase needs two connection strings: pooled DATABASE_URL (port 6543) and direct DIRECT_URL (port 5432).
14. Registration submission = idempotent (client sends UUID v4 idempotencyKey).
15. **BOTH pricing tiers apply at EVERY age**, children included: a person carries two of them
    (invariant 22) — one pricing the stay, one the meals — and an event may price a supported
    child differently from a standard one on either. Pricing is **data-driven** — the engine
    charges every age by its PricingRule's `dailyRate` (no age hard-coded to 0). Children
    default to 0 in the form, but an admin may set a non-zero rate per event (e.g. real BDC
    "MLK" charges ages 8–14). Arrival/departure discounts apply to 15+ only because child rules
    carry 0 discounts — not via an age branch. **Every display shows both tiers at every age**:
    the admin registration detail, the confirmation email and the export. Blanking a child's
    tier is the pre-M37 rule and is a bug — the engine has no age branch, so hiding the tier
    hides which price list produced the amount printed beside it. (Revised M40c; revised M37
    from "PricingType applies only to AGE_15_PLUS" — revised M30 from
    "ages 0–14 always dailyRate = 0".)
16. User cancellation not supported — admins only. Deliberate product decision.
17. Export endpoint = POST (not GET), filters in body.
18. Honeypot field on registration form, validated server-side.
19. Max 10 participants per registration.
20. SUPER_ADMIN sees all. ADMIN is scoped to their center(s) only.
21. **A meal's price is `MealPricingRule(mealType, ageCategory, pricingType)`** — one price list
    per event (3 × 4 × 3 = 36 cells), not one flat price per slot. Its `pricingType` is the eater's
    **meal** tier (`Participant.mealPricingType`), never their participation tier — the two are
    chosen apart (invariant 22), so a surplus room and a supported lunch is a normal row.
    `EventMeal.price` is a legacy mirror of the 15+/STANDARD cell and is the engine's fallback
    **only** for an event carrying no price list at all (every event predating M37 was backfilled
    to its current price, so no live price moved). A combination missing from a list that *exists*
    resolves to 0, never the flat price. Per-day control is availability (`isClosed`), not price.
    Only the tiers the event offers for that half are quoted anywhere a price list is shown
    (public overview, admin popup) or chosen (the registration form). (M37; meal tier M40.)
22. **Two INDEPENDENT tiers per person (M40a).** `Participant.pricingType` prices the
    stay/accommodation, `Participant.mealPricingType` prices the meals, and an event declares which
    tiers it offers for each half separately (`Event.participationPricingTypes` /
    `Event.mealPricingTypes` — both default to all three and must always contain STANDARD; a price
    list may only quote tiers from its OWN set; an empty set means all three). Surplus accommodation
    with supported meals is intended: **never propagate or infer one tier from the other.** The one
    exception is an incoming payload with no meal tier — it falls back to that participant's own
    participation tier, never STANDARD, and that fallback lives at the service boundary, never in
    the engine. Anything re-pricing a stored registration must load and pass **both** tiers.
    An admin may **change either tier on an existing registration** (M40c) — the server re-prices
    through the engine, writes the tiers in the same update as the amounts they produced, and a
    **meal**-tier change also re-snapshots every `ParticipantMeal.price` (skipping that leaves the
    per-meal record stating the old tier under a correct total). A tier the event does not offer
    is refused with 422, never silently re-priced.
23. **Year-round accommodation is its own module (`modules/lodging`, M65), not a kind of event.**
    A booking **holds a place only while CONFIRMED, or PENDING with `holdExpiresAt` in the future —
    derived on read** (`holdsCapacity`); the daily cron `/api/cron/lodging` only writes the stored
    status and sends the e-mails, so a missed run never keeps a place taken. A submitted request is
    UNVERIFIED and holds **nothing** until the guest presses "Dokončit rezervaci" on the page the
    e-mail link opens (`POST /api/lodging/verify`); opening that page (GET) changes nothing — mail
    scanners open links. Only the sha256 of the link token is stored.
24. **Every write that can take or free a place locks the centre's `CenterLodging` row first**
    (`SELECT … FOR UPDATE`, exactly one row) and reads every input — **the clock included** — after
    the lock; status changes are guarded by `updatedAt`. A child never books alone: every whole
    unit holds an adult. Prices are stored at submit and re-priced only when an admin changes the
    dates or the accommodation; a paid total never moves.
25. **A centre's transfer account is `Center.paymentAccount` (M66)** — one per centre, for its
    accommodation bookings and its events' registrations alike; checked by the Czech mod-11 rule
    and stored canonical. It feeds the "QR Platba" (SPAYD) code with the booking / registration
    number as the variable symbol (`lib/utils/czechPayment.ts`, `lib/payment/qr.ts`).
- Fields named `*Discount` are **subtracted** from the total, not added
  (morningArrivalDiscount, afternoonArrivalDiscount, eveningArrivalDiscount, earlyDepartureDiscount).
  They live on the PricingRule, so they differ **per tier** as well as per age — 9 of 12 live
  events discount a supported arrival less than a standard one. Anything quoting a discount must
  quote it per tier, or it promises money it will not deduct.

## Roles
- **SUPER_ADMIN** — full access to everything; assigns center admins via User
  Management; can manage events for any center.
- **ADMIN** — center-scoped; can create/manage events of their assigned centre(s)
  (`Event.centerId ∈ their UserCenter`). A centre may have several admins who all manage its
  events. `Event.createdBy` is kept only as a record of who created it, not for access control (M27).

Deeper detail (session vs. body, ownership 403): architecture.md §Auth/roles.

## Folder structure
```
app/[locale]/        public pages (CZ/EN)        app/api/           API routes
components/{public,admin,shared}                 locales/{cs,en}.json
modules/{events,registrations,pricing,auth}      lib/{db,validation,utils,email}
prisma/{schema.prisma,seed.ts,migrations}        prisma.config.ts   generated/prisma (gitignored)
proxy.ts (i18n)      i18n/request.ts             lib/mock/events.ts (presentation scaffold)
```
Full map with model relations: architecture.md.

## Translation key conventions
All keys are nested — no flat root-level keys. Namespaces: `form` (registration form),
`home` (homepage), `event` (event detail page), `badge` (status badges),
`meta` (site name + description for the link-preview card — site-wide, hence not under `home`),
`lodging` (the public accommodation pages — centre page, booking form, the e-mail link's page),
`admin` (the admin panel; accommodation under `admin.lodging`), and `help` (the admin help page + "?" hints — **Czech only, in `cs.json`
alone**; `i18n/request.ts` grafts it onto every locale, the root layout withholds it from the public
site, the admin panel layout passes only `help.hints` to the browser).
Keep these distinct — different UI elements, never merge one into the other:
- `form.pricing_info` — section label **inside** the registration form
- `event.pricingInfo` — button label on the event **detail page**

## Current status & frozen files
- Build phase, progress, and the milestone log are owned by `local/SESSION_BOOTSTRAP.md` (§B)
  and `local/DEVELOPMENT_HISTORY*.md`. Read them for current state — **do not restate status here.**
- **Schema/validation/API unfrozen as of B7** — `prisma/schema.prisma`, `lib/validation/*`,
  and `app/api/*` are now live and editable. Change the schema only via a Prisma migration
  (driver-adapter pattern; `DIRECT_URL` for migrate). (`lib/mock/*` is presentation scaffolding
  still imported by the not-yet-wired admin pages — left until their P-phase wiring.)
