<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Registrace — project rules

Bilingual (CZ/EN) event-registration app for Diamond Way Buddhism (BDC) centres.
Next.js 16 App Router · TypeScript strict · Prisma 7 · Supabase (Postgres + Auth) ·
next-intl 4 · Zod 4 · Resend · Vercel. **No Docker.**

Read [`README.md`](README.md) for the architecture and [`CLAUDE.md`](CLAUDE.md) for the full
list of invariants before changing anything structural.

## Commands

```bash
npm run dev                 # dev server on :3000
npm run build               # production build
npm test                    # Vitest (935 tests, no database needed)
npm run lint                # ESLint
npm run typecheck           # tsc --noEmit, test files included
npm run gate                # typecheck → lint → tests → build: run this before any commit
npx prisma migrate deploy   # apply migrations (needs DIRECT_URL)
```

## Non-negotiable rules

These are enforced across the codebase — do not violate them to make something work:

1. **Auth = Supabase Auth. Data = Prisma. Never mix.** The Supabase JS client is for Auth
   only; it must never read or write tables.
2. **The pricing engine (`modules/pricing`) is pure, server-only, and has no DB access.**
3. **Frontend prices are informational.** The server always recomputes the authoritative
   price before any DB write.
4. **No fat route handlers** — business logic lives in `modules/*`. Server Components call
   those services directly rather than fetching the app's own API.
5. **UI text → next-intl JSON** (`locales/*.json`); **event content → bilingual DB columns**
   (`*_cs` / `*_en`).
6. **Email failure never rolls back** the registration transaction.
7. **Soft delete (`deletedAt`)** on events, registrations and participants; centres are
   deactivated (`isActive`). The one hard delete is removing an admin (its removal is audited).
8. **Money = whole-CZK integers** (80 CZK is `80`). **Datetimes = UTC in the DB**, rendered in
   Europe/Prague.
9. **SUPER_ADMIN sees all; ADMIN is scoped to their centre(s).** An *owner* tier guards
   super-admin management.
10. Fields named `*Discount` are **subtracted** from the total, not added.

## Things that will surprise you

- **There is no `middleware.ts`.** Edge logic lives in `proxy.ts`. Its `config.matcher` covers
  pages and `/api/admin/**` **only** — the public API (`/api/events`, `/api/registration/**`,
  `/api/lodging/**`, `/api/auth/me`) and the cron endpoints (`/api/cron/**`: event lifecycle and
  accommodation) bypass the edge entirely and rate-limit themselves inside each handler; the cron
  ones also demand the bearer Vercel sends (`CRON_SECRET`, fail-closed when unset).
- **Year-round accommodation (`modules/lodging`) is not an event, and a place is held only by
  derivation.** A booking holds capacity while CONFIRMED, or PENDING with `holdExpiresAt` in the
  future (`holdsCapacity`) — the daily `/api/cron/lodging` only writes the stored status and the
  e-mails. A request holds nothing until the guest presses the button on the page the e-mail link
  opens (`POST /api/lodging/verify`; the GET page changes nothing, because mail scanners open
  links). Every write that can take or free a place locks the centre's `CenterLodging` row first
  and reads its inputs, the clock included, after the lock — do not add a capacity write that
  skips the lock. The transfer account is the centre's (`Center.paymentAccount`), used by both
  accommodation and event registrations for the "QR Platba" code.
- **The proxy is not the admin pages' only gate — and must not become it.** The matcher skips
  every path containing a dot, and `[locale]` would accept any string, so `/a.b/admin/help` used
  to reach the app without meeting the proxy and rendered for anyone. Three gates now: the
  `[locale]` layout 404s a locale outside `i18n/routing.ts`, the panel layout redirects without
  an admin, and **every page under `admin/(panel)` must be a server component that calls
  `getAdminContext()` and redirects itself** (a layout is skipped when a client asks for the page
  segment alone). `app/[locale]/admin/panel-guard.test.ts` reads the pages from disk and fails
  for one that forgets; a client-component page needs a server shell (see `profile/page.tsx`).
  A **route handler** under `[locale]` is wrapped by no layout and gets its params decoded:
  validate the locale with `hasLocale(routing.locales, …)` before using it in a redirect
  (`admin/auth/confirm/route.ts` — an unvalidated one was an open redirect).
- **An event's stored status lags the calendar — on purpose.** Public visibility is derived on
  read (`isPubliclyVisible`: gone at 20:00 Prague on the end day), while the `status` column is
  written by a **daily** Vercel Cron (`runEventLifecycle`: CLOSED after that moment, ARCHIVED
  three days later) — hours behind in the normal case, and until the next successful run if one
  is missed (delivery is best-effort, so the job reconciles instead of stepping). Both read the
  same instants from one helper; do not add a third definition, and do not make the public side
  wait for the column. The same close instant also ends **admin editing of the event**
  (`isEventEditable`): from then on the Edit link becomes View — the same page rendering the
  wizard's review step read-only, the only admin view of an event's price list — and
  `updateEvent` / `setEventStatus` refuse with 409 — whatever the column says, so an event closed by hand *before* its end stays
  editable and can be published again. A live event with registrations cannot go back to DRAFT
  (both writes refuse it). The registrations list hides ARCHIVED events' rows behind its "show
  archived" switch; registration editing, resend and export look at none of this.
- **The Prisma client is generated to `generated/prisma`** (gitignored, regenerated by the
  `postinstall` hook) — not to `node_modules/.prisma`.
- **Supabase needs two connection strings**: pooled `DATABASE_URL` (6543) at runtime, direct
  `DIRECT_URL` (5432) for migrate/seed. Migrations cannot run over the pooler.
- **Pricing is data-driven.** No age is hard-coded to 0 — every age is charged by its
  `PricingRule.dailyRate`. Arrival/departure discounts apply to 15+ only because child rules
  carry `0` discounts, not via an age branch.
- **Both tiers apply at every age, and every display must show both.** A meal costs
  `MealPricingRule(mealType, ageCategory, pricingType)` — one 36-cell price list per event, keyed
  by the eater's **meal** tier — so a child's lunch and a supported adult's lunch differ.
  `EventMeal.price` is a legacy mirror of the 15+/STANDARD cell, used **only** when an event has
  no price list at all (pre-M37 events, all backfilled to their existing price). A combination
  absent from a list that exists is 0, not the flat price — do not "fix" that into a fallback, it
  would bill a child the adult price whenever the list has a gap. Per-day meal control is
  availability, not price. The admin registration detail, the confirmation email and the export
  print **both** tiers for **every** participant, children included: blanking a child's tier is
  the pre-M37 rule and was a bug, because the engine has no age branch and the hidden tier is the
  one that produced the amount beside it. Anywhere a price list is shown or chosen, only the
  tiers that half is offered on are listed — each table filtered by its **own** set.
- **There are TWO tiers per person, and they are independent.** `Participant.pricingType` prices
  the stay/accommodation; `Participant.mealPricingType` prices the meals. An event declares which
  tiers it offers for each half separately (`Event.participationPricingTypes` /
  `Event.mealPricingTypes`, both defaulting to all three, both always containing `STANDARD`).
  Surplus room with supported meals is intended — **never derive one from the other**. The single
  exception is an *incoming payload* whose meal tier is absent: it falls back to that participant's
  own participation tier, never to `STANDARD` (`effectiveMealPricingType`), because before this
  existed one tier priced both halves. That fallback belongs at the service boundary — the engine
  takes the meal tier literally. Anything that re-prices a stored registration must load **both**
  tiers: dropping the meal one silently re-prices 65 live participants' meals downward, and it is
  pinned by a fixture in `full-update.test.ts` that stays STANDARD but eats SUPPORTED.
  Admins can edit **either tier on a stored registration** (the full edit, `PUT …/[id]/full`); the
  server re-prices through the real engine and writes each tier in the same update as the amount
  it produced. A **meal**-tier edit
  must also rewrite every `ParticipantMeal.price` — accommodation never can, so the "an edit never
  touches those rows" rule is about accommodation only, not a general one.
- **The programme is part of the participation price, and it has no tier.** An event may
  switch its day rate off and/or price its programme per day and part of the day
  (`EventDate.program*Price`, `null` = none). The switches (`Event.dailyRateEnabled` /
  `programEnabled`) are only the wizard's state: the service enforces them **on save** (no day
  rate → `dailyRate` and the four discounts stored as `0`, night rate kept; no programme → every
  session `null`), so the engine reads the price data alone and every display that already hides
  a `0` needs no switch. Which sessions a person pays follows from the stay
  (`lib/utils/programSessions.ts` — the meals' arrival gates, nothing on a departure day left
  after breakfast), for the ages in `Event.programPayingAges` (data, never an age branch), the
  same for every tier, added **after** the floor and owed even with no matching `PricingRule`.
  Session prices are written only where the price lists are (create, a draft nobody registered
  for) — never on a live event, whose stored `participationPrice` could then no longer be split.
- **A meal outside the stay is not always refused.** The full edit refuses a meal outside the
  new stay — except one the participant **already holds** while the stay itself does not move
  (the meal twin of the stranded tier). Such rows exist because the public submit never checked
  the window; refusing them made every save fail, marking the registration paid or cancelled
  included. The admin editor mirrors it (`mealProblemOf`: `stranded` is flagged but priced and
  saved, `refused` blocks) and, unlike the public form, **never unticks meals on a stay change**
  — they stay flagged until the admin removes them with one click. Do not "align" it back with
  the public form: there it is the registrant's fresh choice, here it deleted ten people's
  stored bookings on a mis-click.
- **RLS is enabled deny-all** on the data tables as a backstop, but Prisma connects directly
  and bypasses it. The real authorization is the role/ownership gate in the handlers and
  services. It lives in a migration and is guarded by `prisma/rls.test.ts` — **a new model
  needs `ALTER TABLE "<table>" ENABLE ROW LEVEL SECURITY;` in the migration that creates it.**
  Supabase's default privileges grant `anon` full read/write on any new public table, and the
  anon key ships in the browser bundle, so a table without RLS is world-writable. Do not add
  policies to "complete" it: zero policies IS the deny-all, and a policy would turn the
  backstop into a grant.
- **Admin passwords never touch our server.** set-password and profile call Supabase Auth
  straight from the browser, so `lib/validation/password` is informational (same status as
  frontend pricing) and the enforcing policy lives in the Supabase dashboard. Changing one
  without the other silently desyncs them — and the client must never end up the laxer of the
  two. Its character sets mirror GoTrue's **literal ASCII** sets (`strings.ContainsAny`, not
  Unicode categories): `Ž` is not an uppercase letter to it and `§` is not a symbol. Do not
  "improve" those rules into `\p{Lu}` / `\p{Ll}` — that is the bug they replaced.
- **Opening an invite/reset link replaces the browser's session — deliberately.**
  `auth/confirm` verifies the token server-side, which signs the browser in as the *token's*
  user; a super-admin logged in in another window is signed out (cookies are per browser, not
  per window). This is the fix for a past bug where the invite link changed the *super-admin's*
  password. Do not "fix" the sign-out by falling back to the ambient session — that reopens
  the hole. The set-password page names the account it is setting the password for, which is
  what surfaces the takeover; it deliberately does **not** carry a warning about the replaced
  session — that only ever applied to a super-admin testing invites, while every ordinary
  invitee would have read a caution about a session they never had.

## Conventions

- Translation keys are **nested**, never flat. Namespaces: `form`, `home`, `event`, `badge`,
  `lodging` (public accommodation pages), `admin` (accommodation under `admin.lodging`), `meta`,
  and `help` — the admin help page and "?" hints, **Czech only, in `cs.json`
  alone**: `i18n/request.ts` grafts it onto every locale, the `[locale]` layout withholds it from
  the public site, the panel layout passes only `help.hints` to the browser, and
  `lib/messages.test.ts` fails if `en.json` grows a `help`. Keep `form.pricing_info` (in-form label) and `event.pricingInfo` (detail-page
  button) distinct — different elements, never merge. `meta` is the link-preview card (site name
  and description); it is site-wide, which is why it is not folded into `home`.
- Validation lives in `lib/validation/*` and must stay **client-safe** (no Prisma imports).
- **Nothing an event's admin typed goes into a meta tag.** A link preview is copied and
  re-shared far more widely than the page is opened, so the card carries only centre, title,
  dates and the meal cut-off — never `description_*` (operational instructions) or `subtitle_*`
  (a field the wizard cannot fill). `generateMetadata` and the OG image are two separate reads
  and BOTH go through `getPublicEventForDetail`: a card naming a draft leaks it exactly as the
  page would, and a cached PNG cannot be retracted.
- Change the schema only via a Prisma migration (driver-adapter pattern; `DIRECT_URL`).
