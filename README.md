<div align="center">

<img src="app/icon.png" width="92" height="92" alt="Registrace logo" />

# Registrace

**Bilingual (CZ / EN) event-registration and accommodation-booking platform for Diamond Way Buddhism (BDC) centres.**

Public visitors register themselves and fellow participants for meditation and community
events; the app prices the stay server-side and emails a bilingual confirmation — with the
door PINs for their days when the event hands them out. Where a centre offers it, a guest can
also book a bed, a room or a cabin **any time of the year**, outside any event. Centre admins
manage events, registrations, bookings, payments and exports — all scoped by role and centre.

[![Live](https://img.shields.io/badge/live-registrace.online-8B1A2B?style=flat-square)](https://registrace.online)
&nbsp;
![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-20232A?style=flat-square&logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Prisma 7](https://img.shields.io/badge/Prisma-7-2D3748?style=flat-square&logo=prisma&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20Auth-3FCF8E?style=flat-square&logo=supabase&logoColor=white)
![Tailwind v4](https://img.shields.io/badge/Tailwind-v4-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white)
![Tests](https://img.shields.io/badge/tests-935%20passing-3FA34D?style=flat-square&logo=vitest&logoColor=white)
![Deploy](https://img.shields.io/badge/deploy-Vercel-000000?style=flat-square&logo=vercel&logoColor=white)

</div>

<p align="center">
  <img src="docs/screenshots/public-home-cs.png" width="49%" alt="Public homepage — events and centres offering accommodation" />
  &nbsp;
  <img src="docs/screenshots/admin-dashboard.png" width="49%" alt="Admin dashboard" />
</p>

---

## What the app can do

### 🙋 For event participants
- **One form for the whole group** – up to 10 people
- **The price works itself out** – from age, length of stay, arrival, overnight stay and the chosen price tier
- **Meals day by day** – meat or vegetarian, with ordering deadlines
- **Help in the kitchen** – sign up to prepare or cook
- **Confirmation by e-mail** – with the registration number, meals and door codes
- **Czech and English**

### 🛏️ For guests of a centre
- **Accommodation any time of the year** – beds, rooms and cabins, outside events too
- **A calendar of free places** with the price shown as you choose
- **Confirmed through a link in the e-mail** – only then is the place held, for 24 hours, until the centre confirms it

### 🧑‍💼 For centre admins
- **An event set up step by step** – dates, price list, meals, capacity
- **A registration at a glance** – how many people, how much, paid or not
- **Meal cards** for every participant
- **Payment in one click** – cash or card
- **QR code for a bank transfer**, asking only for the difference when a paid registration gets dearer
- **Change anything in a registration**, re-priced at once
- **Overviews for the kitchen and for beds**
- **Excel export** including the settlement
- **Accommodation occupancy** in a clear grid, with requests confirmed or rejected
- **Help** built into the app

### 🔒 Administration and safety
- **Each admin sees only their own centre**, the main administrator sees all
- **Change history** – who did what and when
- **No ads and no tracking cookies**

---

## Table of contents

- [What the app can do](#what-the-app-can-do)
- [What it is](#what-it-is)
- [Screenshots](#screenshots)
  - [Visitor side](#visitor-side)
  - [Accommodation and payments](#accommodation-and-payments)
  - [Admin side](#admin-side)
- [Feature highlights](#feature-highlights)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
  - [Non-negotiable rules](#non-negotiable-rules)
  - [Request & data flow](#request--data-flow)
  - [Pricing engine](#pricing-engine)
  - [Year-round accommodation](#year-round-accommodation)
  - [Payments and QR codes](#payments-and-qr-codes)
  - [Data model](#data-model)
  - [API map](#api-map)
- [Security & privacy](#security--privacy)
- [Internationalization](#internationalization)
- [Getting started](#getting-started)
- [Environment variables](#environment-variables)
- [npm scripts](#npm-scripts)
- [Project structure](#project-structure)
- [Testing](#testing)
- [Deployment](#deployment)
- [Documentation](#documentation)
- [Status & roadmap](#status--roadmap)
- [License & credits](#license--credits)

---

## What it is

**Registrace** is a production web application built for
[Buddhismus Diamantové cesty](https://www.bdc.cz) (BDC / Diamond Way Buddhism) — a network of
Czech meditation centres. It replaces ad-hoc spreadsheets and email threads with a single
bilingual flow:

1. A visitor opens a published event, fills in one form for the whole group (up to 10
   participants), picks arrival/departure, meals and diet per person — and, if the event
   asks, which meals each person will help prepare or cook — and submits. Meal ordering
   closes on the event's own schedule: one cut-off, or one per day for a longer course.
2. The **server** recalculates every price from the event's own pricing rules (the browser
   figure is informational only), writes an idempotent registration, and sends a confirmation
   email carrying a human-readable registration number (e.g. `260020108`), the meals by day,
   any kitchen-help offer and the door PINs valid for the stay.
3. Centre admins review, filter, search, **edit any registration in full** (stay, people,
   meals, kitchen help — re-priced by the server), mark it paid **in cash or by card / QR /
   transfer**, resend confirmations, and export a per-event XLSX for the kitchen,
   accommodation and **settlement** — always scoped to the centres they manage. A built-in
   help page and "?" hints beside the harder fields explain how everything works.
4. A centre may also offer **accommodation any time of the year** — dormitory beds, whole rooms
   and whole cabins, outside any event. A guest picks the dates in a calendar of free places,
   confirms the request on the page an e-mail link opens (only then is the place held, for 24
   hours), and the
   centre's admins confirm, change or reject it; the guest is e-mailed the outcome.

It is **live in production at [registrace.online](https://registrace.online)** on Vercel +
Supabase, and has been through a full internal build (B1–B8), a production-hardening pass
(P1–P8) and a multi-agent security audit, and has run real events since. This README is the
single source of orientation for anyone joining the project.

---

## Screenshots

> Everything in these screenshots is a **demo dataset** — demo events and test accommodation with
> fictional organisers, registrants and guests on RFC-2606 reserved domains, never real
> people, and a payment account at a bank code that does not exist. Some admin images predate
> the accommodation feature and so lack its menu item. The two screens that cannot be shown without
> real admins (admin management and the audit log) keep their earlier images, with the **admin
> email addresses and the audit-log IP column blurred on purpose**: they are shown normally to
> admins in the running app.

### Visitor side

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/public-home-cs.png" alt="Homepage in two columns: events open for registration and centres offering accommodation (Czech)" /></td>
    <td width="50%"><img src="docs/screenshots/public-home-en.png" alt="Homepage in English" /></td>
  </tr>
  <tr>
    <td align="center"><em>Homepage — events on the left, centres offering accommodation on the right (CZ)</em></td>
    <td align="center"><em>Same page, one click to English</em></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/public-event-detail.png" alt="Event detail with the organiser contact, the per-day meal cut-offs and the stay section of the registration form" /></td>
    <td width="50%"><img src="docs/screenshots/public-registration-form.png" alt="Participant card with age category, both price tiers, diet, priced meals and the help-in-the-kitchen offer folded to its title" /></td>
  </tr>
  <tr>
    <td align="center"><em>Event detail — organiser contact, the meal cut-off for each day, then the stay</em></td>
    <td align="center"><em>Per-participant age, two independent price tiers, diet, priced meals, the kitchen-help offer &amp; live total</em></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/public-pricing-modal.png" width="70%" alt="Price overview modal with an age by tier table for the stay, the programme by day, the meals and the discounts per tier" /><br/>
  <em>Transparent, data-driven price overview — one age &times; tier table for the stay, the programme by day (who pays, which parts of the day), one table for the meals, and the arrival / early-departure discounts per tier.</em>
</p>

### Accommodation and payments

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/screenshots/public-lodging.png" alt="A centre's page: its events, what it offers per night, the calendar of free places, the number of people per type, their names and the live price" /></td>
    <td width="50%" valign="top"><img src="docs/screenshots/admin-lodging-centre.png" alt="A centre's accommodation set-up: occupancy over four weeks with who sleeps there, basic settings with the transfer account, types with prices, closed periods and the e-mail switches" /></td>
  </tr>
  <tr>
    <td align="center"><em>A centre's page — calendar of free places, people per type, live price</em></td>
    <td align="center"><em>The centre's set-up — occupancy, settings, types, closed periods, e-mail switches</em></td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src="docs/screenshots/admin-lodging.png" alt="Accommodation requests with status filters and search, the Excel export and the list of centres" /></td>
    <td width="50%" valign="top"><img src="docs/screenshots/admin-lodging-booking.png" alt="One booking: actions, stay, what is booked and its price, guests and the payment switch" /></td>
  </tr>
  <tr>
    <td align="center"><em>Requests and bookings, export, and every centre's settings</em></td>
    <td align="center"><em>One booking — confirm, edit, cancel, QR code, payment</em></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/admin-payment-qr.png" width="60%" alt="Payment QR code window with the amount, account, variable symbol and message" /><br/>
  <em>"QR Platba" — the guest scans it in a banking app; amount, account, variable symbol and message are filled in.</em>
</p>

### Admin side

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/admin-events.png" alt="Event management list with lifecycle badges; finished events have a greyed-out Edit" /></td>
    <td width="50%"><img src="docs/screenshots/admin-event-form.png" alt="Event wizard on its pricing step: what the event charges (day rate, programme), the age by tier price list and the programme grid by day" /></td>
  </tr>
  <tr>
    <td align="center"><em>Event management — status badges, edit, details and a per-event export</em></td>
    <td align="center"><em>7-step bilingual event wizard — here the pricing step: a day rate and/or a programme, the price list per age &times; tier, and the programme by day</em></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/admin-registrations.png" alt="Registrations list with filters, search and status badges" /></td>
    <td width="50%"><img src="docs/screenshots/admin-registration-detail.png" alt="Registration detail: the overview with pictograms, total, payment state and one meal card per person, then the full editor" /></td>
  </tr>
  <tr>
    <td align="center"><em>One event's registrations — kitchen and bed totals above the list, filter, search, status badges</em></td>
    <td align="center"><em>Registration detail — overview with total, payment and meal cards, then the full editor</em></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/admin-users.png" alt="Admin management with roles and assigned centres" /></td>
    <td width="50%"><img src="docs/screenshots/admin-logs.png" alt="Audit log of admin actions" /></td>
  </tr>
  <tr>
    <td align="center"><em>Admins — SUPER_ADMIN vs centre-scoped ADMIN</em></td>
    <td align="center"><em>Audit log — who, what, when, where (super-admin only)</em></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/admin-event-settings.png" width="80%" alt="Event wizard settings step: capacity and status, the meal deadline in one of three modes with the app's own date and 24-hour time fields, and the door PIN switch" /><br/>
  <em>The wizard's settings — the meal deadline (one cut-off, each day its own, or "N days before each day at HH:MM"; here one cut-off, in the app's own date field with its calendar and a 24-hour time) and door PINs, each with the days it opens the doors on.</em>
</p>

<p align="center">
  <img src="docs/screenshots/admin-registrations-kitchen.png" width="80%" alt="Per-event kitchen and accommodation totals, with who will help prepare and who will cook each meal" /><br/>
  <em>Per-event kitchen &amp; accommodation planning — meat/veg counts per meal with the names of who will help prepare and who will cook, and headcount per night.</em>
</p>

<p align="center">
  <img src="docs/screenshots/admin-help.png" width="80%" alt="Admin help page (Czech): the event-lock rule first, then nine task recipes with a table of contents" /><br/>
  <em>Built-in admin help (Czech only) — the one rule that matters most, then nine task recipes; the "?" hints on the admin screens link straight into them.</em>
</p>

---

## Feature highlights

### For visitors

#### Registering for an event

- **Bilingual throughout** — every page and email in Czech or English; the switch preserves the
  current place.
- **Group registration** — one submission for up to **10 participants**, each with their own age
  category, diet (meat / vegetarian) and **two independent price tiers** (standard / supported /
  surplus) — one for the stay, one for the meals, so a surplus room can go with supported food.
  A tier the event offers only one of is not asked about at all.
- **Per-day meal selection** with a **meal-ordering deadline** the event defines one of three
  ways — one cut-off for the whole event, a date and time for each day, or "N days before each
  day at HH:MM". After a day's cut-off only that day's meals close; the form re-checks while it
  is open, and the server drops a late meal and says so on the success screen.
- **Kitchen-help offer** — when the event asks for it, each participant can tick "I'll help
  prepare" / "I'll cook" for any meal of their stay (no price effect); the offer is in the
  confirmation e-mail.
- **Door PINs in the confirmation** — the PINs that unlock the doors on the days of the stay,
  each with the days it is valid for; never shown on the public site.
- **Organiser contact and meal cut-off on the event page** — readable before registering, not
  only in the confirmation (with a per-day cut-off, each day with its own).
- **Link previews** — a shared event link unfurls in chat apps with the centre, event name,
  dates and meal cut-off (with a per-day cut-off, only that ordering closes day by day); a draft
  or finished event shows only the neutral site card.
- **Live, server-authoritative pricing** — the form shows a running total, but the backend
  always recomputes the authoritative price before saving.
- **Arrival time, early departure and accommodation** all feed into the price via the event's
  own discount and night-rate rules.
- **Human-readable registration number** (`YYEEENNNN`) and a polished, BDC-branded confirmation
  email whose meal summary is grouped **by day** and collapsed twice — meals of one day with the
  same eaters share a line, and a meal nobody missed reads "everyone (N)" rather than ten
  repeated names, so a ten-person booking of 132 meals fits in seven lines.
- **Privacy-first** — in-app GDPR consent, server-validated honeypot, idempotent submit. No
  cookie banner, because nothing here needs consent: the only cookies are the strictly necessary
  ones (the admin session and the chosen locale), there is no ad tech or cross-site tracking,
  and the only analytics is Vercel's cookieless page counter ([details](#security--privacy)).

#### Staying at a centre

- **Centres and year-round accommodation** — the homepage has two columns, the events open for
  registration and the centres offering accommodation; each centre leads to its own page: its
  current events and, where the centre offers it, accommodation any time of the year.
  A month calendar shows the free places per type, the price is quoted live (adults and children
  per night; a whole room or cabin priced by its number of adults plus a child surcharge), and
  the request is held only once the guest opens the link in the e-mail and confirms it there —
  so nobody can block a centre's beds with made-up addresses. Pay on site; the centre confirms.

### For admins

#### Events

- **7-step event wizard** — bilingual titles/descriptions, dates (the app's own Czech calendar:
  Monday-first weeks, day-first dates, 24-hour times, whatever the browser's language), what the
  event charges — a **day rate** and/or its **programme** priced per day and part of the day —
  pricing rules per age & tier, meals per day, capacity, the meal deadline in any of its three modes, the kitchen-help offer,
  and door PINs (each PIN with the days it is valid for — editable on a live event too). The
  pricing and meals steps each carry their own **independent** row of offered tiers, so an event
  can price the stay across three tiers while quoting a single meal price — only the ticked
  tiers are filled in and stored (the standard tier is always offered). Empty drafts stay fully
  editable.
- **Event lifecycle** — draft → published → closed → archived. Public visibility is derived on
  read (an event leaves the public list at 20:00 Prague on its end day), and a **daily Vercel
  Cron** (`GET /api/cron/event-lifecycle`) writes the stored status to match — closed after that
  moment, archived three days later — so the admin list tells the truth too. What an admin sees:
  from that same moment the event itself is **read-only** — its Edit link becomes View (the
  whole event on one page: price list, meal days, settings; nothing to save) and the server
  refuses the write — while its registrations stay fully editable; once archived its
  registrations move behind the registrations list's "show archived" switch (the event's own
  view still lists them all). An event closed by hand before its end can be published again
  until the end, and once anyone has registered a live event cannot go back to draft.

#### Registrations and exports

- **Registration overview** — a registration opens with what the team at the door needs first:
  the people as pictograms (adults and children), the total in large type — green once paid,
  with how, one click to mark it paid in cash or by card (or to undo it), and while it is unpaid
  a QR code for a transfer to the hosting centre's account with the registration number as the
  variable symbol — and one meal card
  per person to serve food by, as wide as the event's days need: the event's days as columns,
  breakfast / lunch / dinner as rows, an empty box for an ordered meal and a crossed-out one for
  a meal not ordered, the card green for a vegetarian and red for a meat eater.
- **Registration workflow** — filter by centre / status / archived, search by number, and a
  **full editor** for each registration: status, the stay (days, arrival time, early departure,
  accommodation), and every participant's name, age, both pricing tiers, diet and meals per day
  — people added or removed — plus each person's kitchen-help offers, and, when the registration
  is marked **paid**, how it was paid (cash, or card / QR / transfer — required). The price is
  recalculated live and again on save by the real engine, the save is guarded against a
  concurrent edit, and meal rows are re-priced at the meal tier. Plus resend confirmations
  (refused for a cancelled registration, since the mail says the booking stands), and
  **kitchen** (meat / veg totals, plus who will help prepare and who will cook each meal) and
  **accommodation** (per-night headcount) tables.
- **Per-event XLSX export** — one click per event, with a formula-injection-safe serializer:
  every sheet titled with the event's name and dates: a trimmed selection ending in the money
  and people totals, kitchen (with the helpers) and bed counts, a day-by-day **settlement**
  (people, accommodation, day rate, meals — paid in cash, paid by card / QR / transfer, paid
  with no method recorded when older paid rows lack one, and everyone registered) and the full
  data last.

#### Accommodation

- **Year-round accommodation** — per centre, opt-in: the admin defines the types (beds sold
  one by one, or whole rooms / cabins with a price per number of adults), closes periods such as
  the centre's own events, and sees the occupancy four weeks at a time — months named and
  divided, weekends and Czech public holidays in red; pointing at a number names who sleeps
  there that night and marks each of those stays across the grid in its own colour. Each admin switches the
  request e-mails on or off for himself (a super-admin for anyone), and they never go to nobody:
  if everyone opts out, every admin of the centre gets them, and a centre with no admin sends
  them to the super-admins. Requests wait in a list: confirm, edit (re-priced, with the new
  total shown first), reject, cancel, mark paid; an unanswered request lapses after 24 hours and
  the guest is told. A centre that takes transfers enters its account once (it serves its events'
  registrations too), and each booking then shows a payment QR code (Czech "QR Platba") for its price, with the booking number as the
  variable symbol. Admins are e-mailed about each new request at once, and every morning while
  anything waits. Per-centre XLSX export of the stays and guests.

#### Access, audit and help

- **Role-based access** — `SUPER_ADMIN` sees everything; `ADMIN` is scoped to their assigned
  centre(s); an **owner tier** guards super-admin management.
- **Centre & admin management** — invite/edit/remove admins, assign centres, soft-delete and
  restore centres. An invited admin lands on a guided password setup: the requirements are
  listed up front and tick as they are met, with a show/hide toggle and a live match check
  (details and the important caveat under [Security & privacy](#security--privacy)).
- **Audit log** — a forensic trail of admin actions (actor — or *system* for the daily job —
  action, entity, IP, time, and a before/after diff).
- **Built-in help** — a help page with nine task recipes (before the first event, creating an
  event, prices, meals and the deadline, kitchen help and door PINs, changing a registration,
  payments and the settlement, lists and export, year-round accommodation) and "?" hints beside the seventeen fields whose
  meaning is not obvious, most of them linking to their recipe. Czech only, by decision: the
  admins are Czech centres, and one well-kept language beats two drifting ones.

---

## Tech stack

| Layer | Choice | Notes |
|---|---|---|
| Framework | **Next.js 16** (App Router, Turbopack) · **React 19** | Server Components + route handlers; no `middleware.ts` — edge logic lives in `proxy.ts` |
| Language | **TypeScript** (strict, `noUncheckedIndexedAccess`) | — |
| ORM | **Prisma 7** + `@prisma/adapter-pg` (`pg`) | Driver-adapter pattern; client generated to `generated/prisma` (gitignored) |
| Database & Auth | **Supabase** (PostgreSQL + Auth) | RLS deny-all; all data access goes through Prisma |
| Validation | **Zod 4** | Client-safe schemas (no Prisma imports) |
| Forms | **React Hook Form** + `@hookform/resolvers` | — |
| i18n | **next-intl 4** | Locales `cs` (default) / `en` |
| Email | **Resend** | Bilingual, inline-CSS, non-blocking |
| Export | **exceljs** | XLSX (chosen over the vulnerable `xlsx` package) |
| Payment QR | **qrcode** | Renders the Czech "QR Platba" (SPAYD) code of an accommodation booking or an event registration as SVG; the payment string itself is built in `lib/utils/czechPayment.ts` |
| Styling | **Tailwind CSS v4** | Design tokens via `@theme` in `globals.css`, no JS config |
| Tests | **Vitest** (+ v8 coverage) | 935 unit / integration tests |
| Analytics | **Vercel Web Analytics** | Cookieless page analytics; the only third party in the page |
| Hosting | **Vercel** + own domain (Wedos DNS) | Auto-deploy on push to `main` |

Exact versions live in [`package.json`](package.json). **No Docker.**

---

## Architecture

### Non-negotiable rules

These invariants are enforced across the codebase (full list in
[`CLAUDE.md`](CLAUDE.md)):

1. **Auth = Supabase Auth. Data = Prisma. Never mix.**
2. The **pricing engine** (`modules/pricing`) is **pure, server-only, no DB access**.
3. **Frontend prices are informational**; backend prices are authoritative and always
   recomputed server-side before any DB write.
4. UI text lives in next-intl JSON; **event content lives in bilingual DB columns**
   (`*_cs` / `*_en`).
5. **Email failure never rolls back** the registration transaction.
6. **Soft delete** (`deletedAt`) on events, registrations and participants; centres are
   deactivated, never deleted. An admin account removed from the panel is deleted outright:
   its removal is audited with the account's email, but its earlier audit entries lose their
   actor.
7. **Money = whole-CZK integers**; **datetimes = UTC in the DB, Europe/Prague in the UI**.
8. Registration submit is **idempotent** (client-supplied UUID v4 key), honeypot-guarded,
   and capped at 10 participants.
9. **SUPER_ADMIN sees all; ADMIN is scoped to their centre(s).**

### Request & data flow

```mermaid
flowchart LR
    subgraph Client["Browser (CZ / EN)"]
        Pub["Public pages<br/>+ registration form"]
        Adm["Admin panel"]
    end

    Edge["proxy.ts — edge middleware<br/>matcher: pages + /api/admin/** only<br/>i18n routing · CSP nonce · session refresh<br/>admin API: rate-limit · CSRF · 401 gate"]

    subgraph Next["Next.js server"]
        Pages["Server Components<br/>app/[locale]/**"]
        PubAPI["Public handlers<br/>/api/events · /api/registration/** · /api/lodging/** · /api/cron/**<br/>rate-limit in handler"]
        AdmAPI["Admin handlers<br/>/api/admin/**<br/>role + ownership guard"]
        SVC["Services<br/>modules/**"]
        Price["Pricing engine<br/>modules/pricing (pure)"]
    end

    DB[("Supabase<br/>PostgreSQL")]
    AuthSvc["Supabase Auth"]
    Mail["Resend<br/>(email)"]

    Pub -->|"page requests"| Edge
    Adm -->|"page requests"| Edge
    Edge --> Pages
    Adm -->|"manage"| Edge
    Edge --> AdmAPI
    Pub -->|"submit / calculate-price<br/>(edge NOT in path)"| PubAPI
    Pages --> SVC
    PubAPI --> SVC
    AdmAPI --> SVC
    SVC --> Price
    SVC -->|Prisma| DB
    Adm -.->|"signInWithPassword"| AuthSvc
    Edge -.->|"session"| AuthSvc
    SVC -.->|"non-blocking"| Mail
```

- **Edge** (`proxy.ts`) is deliberately **not** a global gate: its `config.matcher` covers
  pages and `/api/admin/**` **only**. On pages it does locale routing, the CSP nonce and
  Supabase session refresh; on the admin API it adds rate-limiting (120/min/IP), a CSRF
  same-origin check on mutations, and a 401 for anonymous callers. It checks session
  **presence** only — and it is **not the admin pages' only gate**: the matcher skips every
  path containing a dot, and `[locale]` would accept any string, so `/a.b/admin/help` used to
  reach the app without meeting the proxy at all. An unknown locale is therefore a 404 in the
  `[locale]` layout, the panel layout redirects to the login without an admin, and every panel
  page resolves the admin itself.
- **The public API bypasses the edge entirely** — `/api/events`, `/api/registration/**`,
  `/api/lodging/**`, `/api/auth/me` and the cron endpoints `/api/cron/**` are excluded by the matcher and reach
  their handlers directly, so each one enforces its own rate limit (submit 10/h, price 60/min,
  public reads 60/min per IP; the cron endpoint demands the bearer Vercel sends and throttles
  only failed attempts, see Routes).
- **Handlers/services** are the authoritative **role/ownership** gate (Prisma can't run at the
  edge). Business logic never lives in a route handler — it lives in `modules/*`, which Server
  Components call directly rather than fetching their own API.
- **Prices** are computed by the pure engine and re-verified before every write.

### Pricing engine

`modules/pricing/index.ts` is pure and defensive (a missing rule or degenerate stay yields
`0`, never throws — the price endpoint calls it mid-edit on incomplete input). Per participant:

```
participation = dailyRate × days
              − arrival discount      (by arrival time: morning / afternoon / evening)
              − early-departure discount
              + nightRate × (days − 1)   (only when accommodation is chosen)
              floored at 0
              + programme             (the sessions the stay covers, for a paying age)

meals         = Σ price of each unique, open, known selected meal
subtotal      = participation + meals
```

An event may switch its **day rate** off — the service then stores the rate and the four
discounts as `0` and keeps the night rate — and may price its **programme**: a session price per
event day for the morning, afternoon and evening (`EventDate.program*Price`, `null` = none).
The programme is part of the participation price but tier-independent: a participant pays the
sessions their stay covers (arrival day by arrival time — morning all three, afternoon from the
afternoon, evening only the evening; nothing on a departure day left after breakfast; every
day between), if their age is in the event's `programPayingAges` (adults by default). It is
added after the floor and owed even without a matching price rule. The switches themselves are
only the wizard's state; the engine reads the price data alone
(`lib/utils/programSessions.ts`, shared with the public price popup and the settlement split).

Pricing is **data-driven**: every age is charged by its matching `PricingRule.dailyRate` — no
age is hard-coded to `0`. Young children carry a `0`-rate rule, but an event may charge, say,
ages 8–14 (the real BDC "MLK" course does, at 100 CZK/day). Discounts apply to 15+ only
because child rules carry `0` discounts — not via any age branch. The discounts are **per
tier**, not per event: most events give a supported arrival a smaller discount than a standard
one, so the price overview lists them by tier whenever they differ.

Each person carries **two independent price tiers**, and both apply **at every age**:
`pricingType` prices the stay, `mealPricingType` prices the meals. Surplus accommodation with
supported meals is a normal, intended combination — neither tier is ever derived from the
other. A meal costs `MealPricingRule(mealType, ageCategory, pricingType)`, a 36-cell price list
per event keyed by the eater's **meal** tier; `EventMeal.price` is a legacy mirror of the
15+/standard cell and is used only by an event that has no price list at all. An event declares
which tiers it offers for each half separately, and every surface honours that: the price
overview filters each of its two tables by its own set, and the registration form renders a
selector only for a half that offers more than one tier — so the common single-tier event shows
none at all. Because the tier is real at every age, the admin registration detail, the
confirmation email and the export all print **both** tiers for **every** participant, children
included.

### Year-round accommodation

Accommodation outside events is its own module (`modules/lodging`), not a kind of event: an
event is a dated programme with a per-person price list, while a lodging booking is nights in
counted units. Its pure rules live in `modules/lodging/engine.ts` (dates, the booking window,
pricing, per-night occupancy), the database work in the services beside it.

```
guest submits  ──►  UNVERIFIED (holds nothing) ──► e-mail with a one-time link (24 h)
                                                      │  the page only shows the request;
                                                      ▼  the guest's click (POST) holds it
                    PENDING, place held 24 h  ──► admins e-mailed now + every morning
                          │            │
              confirm / edit           no answer in 24 h
                          ▼            ▼
                    CONFIRMED       EXPIRED (place free at once; guest e-mailed by the daily job)
                    (or REJECTED / CANCELLED — guest e-mailed each time)
```

- **Whether a booking holds its place is derived on read**: confirmed, or waiting with its hold
  still in the future. The daily job (`/api/cron/lodging`) only writes the status to match and
  sends the e-mails, so a missed run never keeps a place blocked.
- **Every write that can take a place locks the centre's lodging row first** and reads its
  inputs — the clock included — after the lock, so two guests clicking for the last bed at once
  get exactly one booking.
- Prices are stored with the booking when the guest submits it; an admin edit re-prices only
  when the dates or the accommodation change, and never moves the total of a paid booking.
- Payment is on site for now. Whether a booking is paid is its own column, apart from its
  status, and the booking number is numeric — so online payment can be added later beside it
  without changing what exists.

### Payments and QR codes

Money is collected on site or by bank transfer; the app takes no online payments.

- **Recording a payment** — a registration or a booking is marked paid **in cash** or **by card /
  QR / transfer**, and can be set back. On a registration this is one click in its overview, and
  it is refused while the editor below holds unsaved changes.
- **One transfer account per centre** (`Center.paymentAccount`), entered in the centre's
  accommodation settings and used by its bookings and its events' registrations alike. It is
  checked by the Czech mod-11 rule and stored in one canonical form.
- **"QR Platba" code** — `lib/utils/czechPayment.ts` builds the standard SPAYD string (IBAN,
  amount, CZK, the booking or registration number as the variable symbol, a short message) and
  `lib/payment/qr.ts` draws it. It is shown to admins only, on an unpaid registration and on a
  booking that can still be paid.
- A paid registration whose price then changes returns to unpaid. The overview reads from the
  change history what had already been collected, shows the difference to pay or give back, and
  the QR code asks for the difference only.

### Data model

22 Prisma models, 15 enums, 19 applied migrations. The source of truth is
[`prisma/schema.prisma`](prisma/schema.prisma).

<details>
<summary><strong>Models (click to expand)</strong></summary>

| Model | Purpose |
|---|---|
| **User** | `id @db.Uuid` (= Supabase Auth id), `email`, `role`. |
| **UserCenter** | Explicit `User ↔ Center` join (which centres an admin manages). |
| **Center** | 25 seeded rows — 23 BDC centres plus the `Jiné` / `Mimo ČR` (Other / outside CZ) catch-alls a visitor can pick as their home centre. Bilingual names, `sortOrder`, soft-active, `paymentAccount` (the centre's account for transfers, which its bookings' and its events' registrations' payment QR codes pay into; null = none). |
| **Event** | Bilingual title/subtitle/description, contact fields, `status`, `centerId` (host centre), dates, `createdBy`, the meal deadline (`mealDeadlineMode` + `mealRegistrationDeadline` / `mealDeadlineDaysBefore` + `mealDeadlineTime`), `mealHelpOffer`, `doorPinEnabled`, `numberPrefix` + `registrationSeq` (reg-number support), and the two independent sets of offered tiers — `participationPricingTypes` / `mealPricingTypes`. |
| **EventDate** | A day of the event; used as arrival/departure reference. Carries that day's own meal deadline (per-day mode; shown on the public page) and its door PIN (admin-only — never in a public read). |
| **PricingRule** | Per `event × ageCategory × pricingType`: `dailyRate`, `nightRate` and the four `*Discount` fields (subtracted). |
| **MealPricingRule** | The event's meal price list: per `mealType × ageCategory × pricingType` (36 cells), what one meal costs one person. Keyed by the eater's **meal** tier. |
| **EventMeal** | A meal slot on a given day: `mealType`, `price`, `isClosed`. `price` is a legacy mirror of the 15+/standard cell, used only by an event with no price list. |
| **Registration** | The submission: home `centerId`, arrival/departure, `hasAccommodation`, `email`, `gdprConsent`, `totalPrice`, `status`, `paymentMethod` (cash / card-QR-transfer, set with paid), `idempotencyKey`, `registrationNumber`, `locale`, `ipAddress`. |
| **Participant** | One person: `ageCategory`, two independent tiers — `pricingType` (stay/accommodation) and `mealPricingType` (meals) — `mealType` (diet), computed prices. |
| **ParticipantMeal** | `Participant ↔ EventMeal` join with the charged price. |
| **ParticipantMealHelp** | A kitchen-help offer: `Participant ↔ EventMeal` with `kind` — help prepare or cook. Never priced. |
| **CenterLodging** | A centre's accommodation switch: `enabled`, `maxNights` (default 14, 1–60), bilingual guest info. |
| **LodgingUnitType** | A kind of accommodation: `sellMode` (per bed / whole unit), `quantity`, `maxPersons`, the adult and child price per night, `isActive`. |
| **LodgingOccupancyPrice** | A whole unit's price per night by its number of adults. |
| **LodgingClosure** | Nights not let — the whole centre, a whole type or part of one — e.g. the centre's own events. Soft-deleted. |
| **LodgingBooking** | A request: numeric `bookingNumber`, nights, contact, `status`, the hashed e-mail link, the hold's end, who decided, `totalPrice`, and `paymentStatus` / `paymentMethod` apart from the status. |
| **LodgingBookingItem** | One bed group or unit in a booking: type, adults, children, price. |
| **LodgingGuest** | A guest's name and age category. |
| **LodgingNotifyOptOut** | An admin who switched the request e-mails off for a centre. |
| **LodgingCounter** | The per-year sequence behind booking numbers. |
| **AuditLog** | Append-only trail: `userId` plus the author's `actorEmail` (kept when an admin is removed), `action`, `entityType`, `entityId`, `oldData`/`newData`, `ip`. |

**Enums:** `AgeCategory` · `PricingType` (standard / supported / surplus) · `ArrivalTime` ·
`EarlyDeparture` · `EventStatus` (draft / published / closed / archived) · `MealType`
(breakfast / lunch / dinner) · `MealCategory` (meat / vegetarian) · `RegistrationStatus`
(registered / cancelled / paid) · `UserRole` (super_admin / admin) · `MealDeadlineMode` (single /
per day / relative) · `MealHelpKind` (prep / cook) · `PaymentMethod` (cash / card) ·
`LodgingSellMode` (per bed / whole unit) · `LodgingBookingStatus` (unverified / pending /
confirmed / rejected / cancelled / expired) · `LodgingPaymentStatus` (unpaid / paid).

</details>

### API map

<details>
<summary><strong>Routes (click to expand)</strong></summary>

**Public** (not matched by `proxy.ts` — each handler rate-limits itself)
- `GET  /api/events` · `GET /api/events/[id]` — 60/min per IP
- `POST /api/registration/calculate-price` — 60/min per IP
- `POST /api/registration/submit` — 10/hour per IP
- Accommodation — `POST /api/lodging/submit` (10/hour per IP), `POST /api/lodging/quote`
  (300/hour), `POST /api/lodging/verify` (the button on the e-mail link's page, 30/hour),
  `POST /api/lodging/resend` (5/hour), `GET /api/lodging/[centerId]/availability` (300/hour)

**Admin** (edge: session + rate-limit + CSRF; handler: role/ownership)
- Events — `GET`/`POST /api/admin/events`, `GET`/`PUT /api/admin/events/[id]`,
  `PATCH /api/admin/events/[id]/status`
- Registrations — `GET /api/admin/registrations`, `GET /api/admin/registrations/[id]`,
  `PUT /api/admin/registrations/[id]/full` (full edit), `PUT /api/admin/registrations/[id]/payment`
  (the overview's paid / not-paid switch), `POST /api/admin/registrations/[id]/calculate-price`
  (its live price), `POST /api/admin/registrations/export`, `POST /api/admin/registrations/[id]/resend-confirmation`
- Centres — `GET`/`POST /api/admin/centers`, `PUT`/`DELETE`/`PATCH /api/admin/centers/[id]`
  (`DELETE` soft-deletes, `PATCH` restores)
- Admins — `GET`/`POST /api/admin/users`, `PUT`/`DELETE /api/admin/users/[id]`,
  `POST /api/admin/users/[id]/reset-password`
- Audit — `GET /api/admin/audit-log`
- Accommodation — set-up: `PUT /api/admin/lodging/centres/[centerId]` (settings),
  `POST …/types`, `POST …/closures`, `PUT …/notify`; `PUT`/`PATCH /api/admin/lodging/types/[typeId]`
  (edit a type, take it out of / back into the offer); `DELETE /api/admin/lodging/closures/[closureId]`
  (reopen). Requests: `PUT /api/admin/lodging/bookings/[id]` (edit), `POST …/decision`,
  `POST …/preview`, `POST …/resend`, `PUT …/payment`; `POST /api/admin/lodging/export`

**Auth** — `GET /api/auth/me` (60/min per IP; login/logout go through the Supabase browser
client, not a route handler).

**Scheduled** (Vercel Cron, not matched by `proxy.ts`) — `GET /api/cron/event-lifecycle` and
`GET /api/cron/lodging` (lapsed requests, the admins' morning reminder), daily (`vercel.json`). Requires `Authorization: Bearer $CRON_SECRET` — the header Vercel adds itself —
and **fails closed** with 503 when the secret is unset. The bearer is checked first and only
failed attempts are rate-limited (10/min per IP), so the real run can never be throttled;
`?dryRun=1` reports what would change without writing.

Validation errors return a canonical `400 { error, details }` (Zod issues) via the shared
`validationError()` helper.

</details>

---

## Security & privacy

- **Content-Security-Policy** with a **per-request nonce** + `strict-dynamic` (set in
  `proxy.ts`), dropping `unsafe-inline` from `script-src` in production.
- **Static security headers** in `next.config.ts`, applied to every response —
  `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload`,
  `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`,
  `Permissions-Policy: camera=(), microphone=(), geolocation=()` and
  `Cross-Origin-Resource-Policy: same-origin` — except the link-preview images
  (`opengraph-image`), which are `cross-origin` so chat apps can fetch them. The `X-Powered-By`
  header is off. (The `preload` directive is a one-way commitment and only takes effect once
  the domain is submitted at [hstspreload.org](https://hstspreload.org/).)
- **CSRF** — mutating admin requests must be same-origin, checked against
  `NEXT_PUBLIC_APP_URL`. **Fail-closed**: a missing Origin *and* Referer, or an unset
  `NEXT_PUBLIC_APP_URL`, is rejected; the any-localhost relaxation is gated to non-production.
- **Rate limiting** — best-effort in-memory limits: admin API 120/min/IP at the edge; submit
  10/hour, price calc 60/min and public reads 60/min enforced inside each public handler.
- **Audit log** — best-effort, non-blocking; never rolls back the business write.
- **No browser-direct data access** — the Supabase anon key is used for **Auth only**; the JS
  client never reads or writes tables. Every data access goes through Prisma on the server,
  which connects directly and bypasses RLS by design.
- **RLS** — enabled **deny-all** on all 23 public tables (the 22 models + `_prisma_migrations`):
  row security is on and **zero policies** are defined, so nothing is reachable through the
  anon key. This is a **backstop**, not the access control — the real authorization is the
  role/ownership gate in the handlers and services. It lives **in the migrations**
  (`20260721104500_enable_rls_on_all_tables`) and `prisma/rls.test.ts` fails the build if a
  model is added without it. That is a correction, not a preference: RLS was originally set by
  hand in the Supabase dashboard, which covers the tables that exist at that moment — so
  `MealPricingRule`, created by a migration, went live with RLS off and `anon` granted
  SELECT/INSERT/UPDATE/DELETE on it through PostgREST. Verify the live state with
  `select tablename, rowsecurity from pg_tables where schemaname = 'public'` (expect all
  `true`) and `select * from pg_policies where schemaname = 'public'` (expect no rows).
  Supabase's Security Advisor reports this as informational "RLS Enabled No Policy", which is
  the intended state here.
- **Owner tier** — only an owner (`OWNER_USER_IDS`, immutable Supabase ids; verified-email
  `OWNER_EMAILS` fallback) may create/modify super-admins. Both lists empty → nobody can
  (fail-closed).
- **Admin password policy** — at least 12 characters with a lowercase letter, an uppercase
  letter, a digit and a symbol, shown as a live checklist while the password is typed, with a
  per-field show/hide toggle and a live match indicator on the confirm field
  (`lib/validation/password`). Note the split, which mirrors the pricing rule: admin passwords
  are set by the browser calling Supabase Auth **directly**, with no route of ours in between,
  so the checklist is **informational** and the authoritative gate is the policy configured in
  the Supabase project (Authentication → Providers → Email), currently *minimum length 12* +
  *lowercase, uppercase, digits and symbols*. The two must be kept in sync, and the client must
  never be the **laxer** of the pair — a checklist that goes all-ticks on a password Supabase
  then refuses is worse than no checklist.
  <br/>The subtle part: GoTrue validates with `strings.ContainsAny` against **literal ASCII
  sets**, not Unicode categories. `Ž` is not an uppercase letter to it and `§` is not a symbol,
  so the rules here mirror those exact sets (and the labels say "a–z" / "A–Z" out loud, because
  otherwise a Czech admin types `Ž`, reads "uppercase ○" and assumes the form is broken).
  Length is the one deliberate asymmetry: we count characters where GoTrue counts bytes, which
  makes us stricter on accented input — the safe direction.
- **GDPR** — explicit `z.literal(true)` consent; the stored `ipAddress` is retained solely for
  abuse prevention and never appears in the UI or exports.
- **Analytics** — [Vercel Web Analytics](https://vercel.com/docs/analytics/privacy-policy)
  (`<Analytics />` in `app/layout.tsx`) runs on every page. It is cookieless and does not
  fingerprint or track visitors across sites; its beacon posts to `/_vercel/insights` on this
  origin, which is why `connect-src 'self'` covers it. It is the only third party in the page,
  and it never sees registration data — that all moves over our own API.
- **Export hardening** — XLSX cells are neutralized against spreadsheet **formula injection**
  (`=`, `+`, `-`, `@`, tab and CR are prefixed) across title, headers and every data row.
- **Idempotency & honeypot** on the public submit path; **max 10** participants. The honeypot
  is re-checked in the service layer, and an idempotency-key race is recovered on the unique
  constraint rather than surfacing an error.

---

## Internationalization

- Routing and UI copy use **next-intl 4**; locales are `cs` (default) and `en`, prefixed in
  the URL (`/cs/...`, `/en/...`) and handled in `proxy.ts`.
- **UI strings** live in [`locales/cs.json`](locales/cs.json) / [`locales/en.json`](locales/en.json);
  keys are namespaced (`form`, `home`, `event`, `badge`, `lodging`, `admin`, …).
- **Event content** is bilingual in the database (`title_cs` / `title_en`, etc.) — not in the
  locale files — so admins author both languages per event.
- The confirmation **email** renders in the visitor's original locale (persisted on the
  registration), so a later admin resend stays in the right language.

---

## Getting started

### Prerequisites

- **Node.js 20+** (the tooling uses the built-in `fetch`/`WebSocket`)
- A **Supabase** project (PostgreSQL + Auth)
- A **Resend** account + API key (for confirmation emails)

### 1. Install

```bash
git clone https://github.com/Martin8O/Registrace.git registrace
cd registrace
npm install          # runs `prisma generate` via postinstall
```

### 2. Configure environment

```bash
cp .env.example .env.local
# then fill in the values — see “Environment variables” below
```

### 3. Set up the database

```bash
# Apply all migrations to your database (uses DIRECT_URL)
npx prisma migrate deploy

# Seed the centre rows (23 BDC centres + 2 catch-alls) — and nothing else.
# Idempotent, deletes nothing, safe to re-run.
npx prisma db seed
```

Create events and registrations from the admin panel. There is deliberately no demo data
anywhere in the setup path: the seeder creates only the centre rows every instance needs.
Two demo-data paths existed during the build and both are gone — one truncated `Event` and
`Registration` before reseeding, the other put a fictional **published** event on the public
homepage of whatever instance ran the documented setup command. Both are in the git history
if a throwaway environment ever wants them.

### 4. Run

```bash
npm run dev          # http://localhost:3000
```

### 5. Admin access

Admins sign in with **Supabase Auth** at `/<locale>/admin/login`. The first `SUPER_ADMIN` is
provisioned manually: create the user in Supabase Auth, then set their role in the database
(e.g. `npx tsx --env-file .env.local prisma/promote-super-admin.ts <email>` once their `User`
row exists). From then on, further admins are invited from the panel's **Admins (Správci)**
screen, which assigns roles and centres.

> **Note:** opening an invite/reset link signs that browser in as the *link's* user, replacing
> any session already present in every window (cookie auth is one session per browser). This is
> deliberate — the identity must come from the token, never from whoever happens to be logged
> in. If you're testing an invite while signed in as a super-admin, open it in a private window
> to keep your own session; the set-password page also states whose account it is.

---

## Environment variables

Copy [`.env.example`](.env.example) to `.env.local`. All are required in production unless
noted.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Pooled Supabase connection (port **6543**) — used by the app at runtime. |
| `DIRECT_URL` | Direct Supabase connection (port **5432**) — used by Prisma migrate/seed. |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL (also feeds the CSP `connect-src`; must be set **at build**). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key (browser auth client). |
| `SUPABASE_SERVICE_ROLE_KEY` | Service-role key for admin user management (server only). |
| `RESEND_API_KEY` | Resend API key for confirmation emails. |
| `NEXT_PUBLIC_APP_URL` | The app's own origin — used for invite/reset links, the admin CSRF check **and** `metadataBase` (every absolute URL in a link preview). A wrong value silently 403s every admin write. |
| `EMAIL_FROM` | Verified sender, e.g. `BDC Registrace <noreply@send.registrace.online>`. |
| `CRON_SECRET` | Bearer token Vercel sends with the daily `/api/cron/event-lifecycle` and `/api/cron/lodging` calls (Vercel adds the header itself once the variable exists on the project). Any random string of 32+ chars. Unset → both endpoints refuse to run (503): event statuses stay manual, and lapsed accommodation requests are neither marked nor e-mailed, nor do admins get the morning reminder (the places themselves are freed regardless). |
| `OWNER_USER_IDS` | Comma-separated Supabase Auth **user UUIDs** allowed to manage super-admins (preferred, immutable). Find them in Supabase → Authentication → Users. |
| `OWNER_EMAILS` | Legacy fallback — verified emails allowed to manage super-admins. Both owner lists empty → nobody can manage super-admins. |
| `HELP_CONTACT_EMAIL` | *Optional.* The address the admin help page offers for questions it does not answer. Server-only; unset → that line is left out. |
| `SUPER_ADMIN_EMAIL` | *Optional, tooling only.* Fallback address for `prisma/promote-super-admin.ts` when no argument is passed. Not read by the app. |

> `NEXT_PUBLIC_*` values are inlined at **build** time; on Vercel they must be present when the
> build runs. `EMAIL_FROM` is a runtime value, so changing it needs a redeploy.

---

## npm scripts

| Script | What it does |
|---|---|
| `npm run dev` | Start the dev server (Turbopack) on `:3000`. |
| `npm run build` | Production build. |
| `npm start` | Serve the production build. |
| `npm run lint` | ESLint. |
| `npm run typecheck` | `tsc --noEmit` over the whole project, test files included. |
| `npm run gate` | The one-command quality gate: typecheck → lint → tests → build, stopping at the first failure. |
| `npm test` | Run the Vitest suite once (CI-friendly). |
| `npm run test:watch` | Vitest in watch mode. |
| `npm run test:coverage` | Vitest with v8 coverage. |
| `postinstall` | `prisma generate` (regenerates the gitignored client). |

Database utilities: `npx prisma migrate deploy` (apply migrations), `npx prisma db seed`
(centre rows), `prisma/promote-super-admin.ts` (bootstrap a super-admin).

---

## Project structure

```
app/
  [locale]/(public)/           public pages (home, event detail + registration form,
                               centre page + accommodation booking, the e-mail link's page)
  [locale]/admin/(panel)/      admin panel — dashboard, events, registrations,
                               accommodation (/admin/lodging), centres (/admin/centers),
                               admins (/admin/users), logs, help, profile
  [locale]/admin/login|set-password|auth/confirm   auth entry points
  api/                         route handlers (public + admin) + _lib (guard, http, full-edit refusals)
components/{public,admin,shared}   UI components
modules/{events,registrations,pricing,auth,centers,users,lodging}   business services (no fat handlers)
lib/                           infrastructure
  {db,security,email,export,metadata,og,supabase,utils,mock,admin}/   modules
  validation/                  client-safe Zod schemas + the admin password policy
  audit.ts · types.ts          audit-log writer · shared types
  auth-errors.ts               Supabase auth-error code → next-intl key
locales/{cs,en}.json           UI translations (+ the Czech-only admin help, in cs.json)
prisma/
  schema.prisma · migrations/  data layer (19 applied migrations)
  seed.ts                      the 25 centre rows (no demo data — see Getting started)
  promote-super-admin.ts       one-off super-admin bootstrap
public/images/                 static assets (BDC logo)
proxy.ts                       edge middleware (i18n + session + admin hardening + CSP)
i18n/request.ts                next-intl request config
next.config.ts                 static security headers
vercel.json                    function region (dub1) + the two daily crons
assets/                        font for the link-preview cards (Crimson Pro, OFL)
prisma.config.ts               Prisma CLI config (reads DIRECT_URL)
vitest.config.ts               test runner config
generated/prisma/              generated Prisma client (gitignored)
docs/screenshots/              README images
```

Note the naming: the “centres” screen lives at `/admin/centers` and the “admins” screen at
`/admin/users` (the route names use the model names).

---

## Testing

`npm test` runs **935 Vitest tests** across 62 files, with **no database required**:

- **Pricing engine** (66) — the arithmetic against the hand-derived BDC formula, grouped by
  concern: children on a `0` rule, ages 8–14 on a configured rate, 15+ per tier, discounts
  subtracted, accommodation nights, meal pricing per age × tier (a child's lunch priced
  differently from an adult's, and the tier moving both), the two independent tiers pricing the
  stay and the meals without either leaking into the other, the flat-price fallback that keeps
  pre-matrix events billing exactly what they always did, defensive behaviour (missing rule,
  degenerate stay, over-large discount → `0`, never a throw) and the full aggregated result.
  Plus the stay price split day by day for the settlement sheet, which must add up to exactly
  what the engine charges for every stay shape and tier. Plus the programme sessions: which ones a
  stay covers (the arrival gates of the meals, nothing on a departure day left after breakfast),
  the same price for every tier, free for an age the event does not list as paying, owed even
  with no matching price rule, added after the floor so a discount can never eat it, and the
  split adding up for a programme-only event, a day-rate one and both.
- **Meal price lookup** (7) — the one shared definition of what a meal costs one person, and its
  two fallback contracts: no price list at all → the event's flat price; a gap in a list that
  exists → `0`, never the flat price. Plus the rule that a payload arriving without a meal tier
  falls back to that person's own tier rather than to the standard one.
- **Validation** (26) — the Zod submit/price schemas (honeypot, participant caps, the tier
  accepted at every age but still bounded by its enum, the independent meal tier, diet). Plus
  the admin full-edit schemas: no e-mail field, both tiers required, one to ten people, the
  `updatedAt` the save is guarded by, and a person or a meal listed twice refused with its path.
  One more pins that a save marking a registration paid must say how — cash, or card / QR /
  transfer.
- **Stay rules** (6) — the three stay-order rules (departure never before arrival; a same-day
  stay never arrives in the evening; leaving after breakfast on the same day needs a morning
  arrival), one shared definition for the public submit and the admin full edit.
- **Door PINs** (5 + 1) — the PINs a registrant is mailed: those of the days of their stay,
  grouped into runs of consecutive days (a PIN returning after a gap listed again), and the
  keypad-code rule; plus the guard that the public event read — serialized whole into the page —
  carries neither a PIN nor the PIN switch.
- **Meal card** (2) — the overview's per-person card: the event's days in date order whatever
  order they arrive in, and exactly the ordered meals marked — a meal the event does not serve
  that day reads as not ordered.
- **Kitchen-help offer** (4) — the one rule for which "I'll help prepare / I'll cook" offers may
  be stored: only the event's served slots inside the stay, each once, nothing when the event
  does not ask; and stored rows read back into the two lists the forms tick.
- **Meal deadline per day** (11) — the one resolver of a day's meal-ordering deadline in its
  three modes (one for the whole event, each day its own, "N days before each day at HH:MM"),
  the Prague wall-clock converted exactly inside the hour around both DST switches, and an event
  row read without a mode resolving as the single deadline every older event has.
- **Date and time fields** (9 + 15) — the admin's own date and time fields, which replaced the
  browser's pickers because those follow the browser's language rather than the page's: Czech
  dates typed day first in any usual spelling, impossible dates and AM/PM times refused rather
  than rolled over, weeks starting on Monday, months and weekdays named in the page's language.
  Plus the fields themselves: a picked or typed date reaching the form in its own shape, days
  outside the allowed range not offered (yet still reachable by the arrow keys, so focus never
  falls out of the calendar), arrow keys and Escape, a typo put back to the held
  value when the field is left, and a deadline picked without a time getting noon. While a date
  is being typed it is spelled out beneath the field — weekday and month by name, in the page's
  language — so a US-style "2/3" read as 2 March is visible before it is saved.
- **Event configuration** (29) — that an event's two tier sets must each be non-empty and
  contain the standard tier, and that neither price list may quote a tier the event does not
  offer — each list checked against its own set, never the other's. Plus the contact phone:
  digits with an optional leading `+` and the usual separators (spaces, `-`, `/`, `.`,
  brackets), nine to fifteen digits — free text is refused, a number pasted with non-breaking
  spaces is not. Plus the deadline modes: "N days before" needs both its number and its time, a
  per-day deadline must lie between a week before the start and its own day, and a leftover
  single deadline does not block the other modes. One more pins the door-PIN entries: a keypad
  code, an event day, each day once. One more pins the contact e-mail: empty means none, so an
  edit opened on a later step saves. Six more pin the pricing switches: both optional, a session
  price a whole number or none, and a programme switched on with no session refused. Three more
  pin the ceilings: no rate, discount, meal or session price above 100 000 CZK, and no event
  longer than 60 days — far above anything stored, low enough that no total can overflow.
- **Pricing switches on save** (10) — that a switch turned off is enforced by the server, not the
  wizard: no day rate stores the rate and its discounts as 0 and keeps the night rate, no
  programme stores no session whatever the days carry, both switches are audited — what they
  were as well as what they became — and neither a
  switch nor a session price is ever written to an event someone has already registered for;
  a draft saved by a tab opened before the programme existed keeps its stored sessions.
- **Event numbering** (8) — the frozen `YYEEE` prefix a new event's registration numbers carry:
  one past the highest issued for the event's year, so a draft moved to another year cannot make
  the next create re-issue a taken prefix (it used to fail on the unique index on every retry);
  a new year starts at `001`; a collision with a concurrent create is retried once with a fresh
  prefix, and only a unique collision is.
- **Submit service** (38) — control-flow with a **mocked Prisma** (`vi.mock('@/lib/db')`) while
  keeping the real engine, so `totalPrice` is asserted end-to-end; plus the two tiers pricing
  the two halves independently, both being persisted, each meal snapshotted at the meal tier's
  price, a tier the event does not offer being refused before anything is written, and both
  tiers reaching the confirmation email — **for a child as well as an adult**. Three more pin
  that each ordered meal reaches the mail with its day and that day's sort order, in the
  caller's language: the confirmation groups meals by day, which it cannot do from the
  pre-composed slot label it used to be handed. Four more pin the three stay-order rules on the
  submit path (and that a same-day morning visit leaving after breakfast is accepted). Two more
  pin the "fully booked" check the event page shows instead of the form: it counts exactly the
  live registrations the submit counts, so the page never offers a form the submit refuses. Two
  more pin that a one-day event stores no accommodation whatever the payload claims, while a
  longer one keeps the registrant's choice. Four more pin the meal deadline per day: only the
  meals of a day whose deadline has passed are dropped (and the result says so), a day without a
  deadline stays orderable, and a passed single deadline still drops every meal. Three more pin
  the kitchen-help offer: only served slots inside the stay are stored and mailed, nothing when
  the event does not ask, and an offer never orders the meal. Two more pin the door PINs in the
  confirmation: the stay's days grouped, none when the event does not hand them out.
- **Admin full edit** (59) — the registration team's on-site fix of a stored booking: a family
  member removed (soft-deleted, the total drops by exactly their price, their meal rows kept for
  the audit), a person added, meals swapped, the stay moved, accommodation and early departure,
  a child re-booked as an adult — each re-priced by the real engine; a one-day event is saved
  without accommodation whatever the editor sent. The meal tier prices the meals and the stay
  tier the stay, whichever moves (the fixture stays standard and eats supported). Refused before
  anything is written: a meal outside the new stay, a closed meal, another event's meal or day,
  a broken stay rule, a tier the event does not offer (except one a person already holds), a
  stranger's participant id, an inactive new centre, another centre's admin — a refused meal or
  tier names the person (and the meal, or the half). A save guarded by the `updatedAt` the
  editor loaded (someone saved in between → 409, no audit — also when the stale save
  un-cancels), the new `updatedAt` written and handed back so a second save needs no reload,
  un-cancelling onto a full event refused under an Event row lock that never touches the
  registration numbers, the whole before/after image audited, and the live preview pricing the
  same state without writing. One exemption, the meal twin of the stranded tier: a meal a person
  **already holds** outside a stay that has not moved is kept and still priced — such rows
  exist, and refusing them made every save fail, marking the registration paid or cancelled
  included — while a meal added outside the stay, or any move of the stay, is refused as before.
  Plus every reader of people — the two counts (list, beds per night), the edit's own load, the
  detail, the re-sent e-mail, the kitchen totals and the export — pinned to live participants
  only: a removed person stays in the table, and each of those filters is one dropped line away
  from putting them back into a price, a mail or the kitchen's count. Six more pin the
  kitchen-help offers: an editor that does not send them leaves them alone, a changed list
  replaces only that person's rows (slots outside the stay or not served dropped, never
  refused), an offer held outside an unmoved stay is kept, a person added gets theirs, and the
  audit shows them before and after. Two more pin the payment method: stored with PAID and in
  the audit, cleared by any other status.
  Plus the overview's payment switch: paid with how, or not paid, written only while the row is
  as the page loaded it and audited; a cancelled registration, another centre's, or one changed
  meanwhile is refused and nothing is written.
- **Full-edit endpoints** (17 + 8 + 8 + 3) — the refusal map both endpoints share (every service
  error to its own status and `code`; a body that is not JSON is a 400, not a 500), then the
  save and the preview each: guard first, validation, the service called with the id and
  context, a refusal passed through, an unexpected error not swallowed; the save refuses a body
  without its `updatedAt`.
  And the overview's payment switch endpoint (3): the guard first, a paid without a method
  refused, and each refusal — cancelled, changed meanwhile, forbidden, missing — as its code.
- **Registration submit endpoint** (1) — that the route hands the service every participant
  field the form sends, the kitchen-help offers included (its anti-tampering copy once dropped
  them without a word).
- **Event save endpoint** (3) — the wizard's save passes through to the service, and its two
  refusals leave as a 409 with a code the wizard words (`event_ended`, `unpublish_refused`)
  rather than as a 500 it could only call a failed save.
- **Event lifecycle** (21) — the one definition of when a published event closes (20:00 Prague
  on its end day, in summer and winter time alike) and archives (20:00 three days later, pinned
  across a DST switch and across a year end), that DRAFT and ARCHIVED are never touched, that a
  missed close goes straight to ARCHIVED, and that the derivation agrees with
  `isPubliclyVisible` at every instant. The same instant ends admin editing: a draft is always
  editable, anything that went public (a hand-closed or hand-archived event included) only until
  then. Plus the scheduled job's write: guarded by the status it read (a concurrent admin edit
  wins and is skipped, audit entry included), audited as a system write, and a dry run that
  reports the same plan and writes nothing.
- **Cron endpoints** (9 + 9) — that nothing runs without the bearer Vercel sends, that a deployment
  with no `CRON_SECRET` fails **closed** (503) rather than open, that an authorised call is
  never throttled while failed attempts are, and that `?dryRun=1` reaches the service as a dry
  run. Two more pin `vercel.json` to the route: it schedules exactly this path, with a
  once-a-day expression (the Hobby plan rejects anything more frequent at deploy) — move the
  route and this fails instead of the job silently stopping. The same nine for the morning
  accommodation job, on its own route so one failing job never skips the other.
- **Resend gate** (3) — that re-sending the confirmation for a **cancelled** registration is
  refused before anything leaves, and that a registered or paid one still sends. The template is
  headed "Potvrzení registrace" and prints an amount to pay, so for a cancelled booking it
  states the opposite of the truth — on the one surface the guest keeps. The test asserts the
  *absence* of a send rather than a thrown error, because reporting the send as failed
  afterwards would look the same from the outside and would still have delivered the mail. One
  more pins that a resend loads the event's days and mails the door PINs of the registration's
  stay — the resend is how anyone who registered before the PINs were entered gets them.
- **Link previews** (9 + 2) — what a shared event link shows in a chat. The card carries the
  centre, the event's name and its dates, and the meal cut-off as its description (or, with a
  deadline per day, only that ordering closes day by day); a **draft or finished** event gets
  the neutral site card instead, with its name absent from the whole response. Both halves are
  checked, because the metadata and the card image are two separate reads and the gate has to
  hold in each: the image is where a leak would be hardest to notice, since the name would be
  baked into a PNG that chat clients cache for days. Four more pin what must **not** reach a
  meta tag — the description (operational instructions whose first 160 characters are a price
  table) and the subtitle (a field the wizard cannot fill) — and that the card falls back to the
  other language rather than previewing a nameless event.
- **Public date formatting** (8) — the two strings the public side renders dates with. The meal
  cut-off is stored in UTC and read in **Europe/Prague**: the live event's deadline is 21:59Z,
  which is 23:59 there, so a UTC render would state the one number whose purpose is a cut-off
  two hours early — and at 22:00Z it would name the wrong day entirely. One formatter, because
  the same string is rendered on the event page and inside the link preview. A one-day event is
  printed as its single date, not as a range from a day to itself. Two more pin the dates the
  export's sheet titles carry, with the year: month and year written once when both days share
  them, a one-day event as one date.
- **CSRF origin gate** (13) — that the admin origin check accepts the canonical origin and a
  Vercel preview's own url, and rejects everything else: foreign origins, a missing Origin +
  Referer, localhost in production, and — the regression that matters — a `vercel.app` origin
  while running in **production**.
- **Year-round accommodation** (26 + 43 + 29 + 7 + 4 + 15 + 24 + 3) — the pure rules of booking a centre's beds, rooms and
  cabins outside any event: calendar dates carried as plain days and the Prague date around
  midnight and both DST switches, the booking window (from tomorrow, to the end of this year or
  of the next from July), the stay limits, beds priced per adult and per child, a whole unit
  priced by its number of adults plus the child rate, a price gap refused rather than priced as
  free, children never booked alone, closures and holds counted per night, and the last bed
  fitting exactly once. Plus the
  services against a mocked database: a request holds nothing until the e-mail link is
  confirmed, only the hash of that link's token is stored, every input of a capacity decision is
  read after the centre lock — the clock included, so a wait on the lock cannot keep a lapsed
  hold alive — a lapsed hold frees its place at that instant, a request whose link was never
  clicked can never be confirmed, two admins (or an admin and the daily job) cannot both decide,
  one failing row never stops the daily job, a committed decision is never reported as failed
  because of its e-mail, and new-request mail never goes to nobody. Plus the centre admin's
  set-up: an admin of another centre changes nothing, the offer cannot be switched on without a
  fully priced type, a type's way of selling is locked once booked, and no change that shrinks
  capacity — fewer beds, a smaller room, a withdrawn type, a closed period — may take the place of
  a live booking from today on (checked under the centre lock, with the nights in the way named;
  a stay that began before today counts only from today), and a centre that offers lodging keeps
  at least one bookable type. And the set-up form itself: one price field per number of adults, a
  refusal shown in words with its dates, the switch showing what is stored after a refusal, and
  each admin switching only his own e-mails. Plus the set-up's dates: only real days between 2000
  and 2099 — a closure "until 31. 12. 9999" would have been stored and closed nothing. And the
  public side: only active, fully priced types are offered, free places are counts from tomorrow
  on for at most 62 nights, the price quote writes nothing, the page behind the e-mail link shows
  the request without holding anything (mail scanners open links on their own), the homepage
  lists a centre's accommodation only when a guest could actually book it, the occupancy grid names
  only the bookings that hold a place (a lapsed hold is left out), Czech public holidays (Easter
  moving with the year) are found, a stay that has
  already begun is never held, and "send the link again" issues a new token only for a request
  still waiting for its click whose link has not expired — and only once the new mail is ready,
  so a failure never kills the link already sent, not even a refused send — and a range far beyond any stay is cut before the database is read. And the admin's handling: the list holds only requests whose link
  was clicked and shows a lapsed hold as expired at once; the full edit takes the centre lock
  and reads the clock after it, re-prices only when the stay or the accommodation changes (and
  shows the new total before saving), never moves a paid total, replaces the guest list softly,
  keeps a field the request left out, re-checks capacity only for a change that takes more and only
  from today on, and mails the guest only for a change they would notice; a lapsed hold is only
  confirmed, never saved as changed; edit-and-confirm confirms in the same write but never a stay
  that is over or a withdrawn type, the same rules as confirm; only a confirmed booking is paid; the
  e-mail sent again matches the state now; the export is scoped to the admin's centre; and a
  centre with live accommodation bookings cannot be switched off.
- **Collected before a price change** (7) — how much an unpaid registration has already paid,
  read from its change history: the old price when a price change took the paid mark off,
  nothing when an admin took the mark off or the registration was cancelled, so the QR code asks for the difference only.
- **Payment QR code** (3 + 2) — the centre's account checked by the Czech mod-11 rule (a mistyped
  digit refused), its IBAN (the bank's published example), and the "QR Platba" string a banking
  app reads: account, amount in crowns, the booking number as the variable symbol, and a message
  stripped to plain ASCII without the field separator.
  And the finished code: an SVG with the same facts stated beside it, the message as the code
  carries it — and none at all without a valid account, an amount or a number.
- **Export & auth** (24 + 4) — the registration-export scoping (including the cross-centre IDOR
  regression), the export's two independent tier columns shown **at every age**, and the
  owner-tier auth helpers. Plus two properties of the workbook itself: the “selection” sheet
  picks its columns out of the full sheet **by name**, so its last column is provably
  participant 1's name rather than whatever now sits at a fixed index; and an `eventId` this
  admin may not see is a **404** rather than a 200 carrying an empty file — refused before the
  row query runs. And the settlement sheet, against a hand-computed event: per day the people
  present and the accommodation, day-rate and meal amounts, every active registration beside the
  paid ones, with totals equal to the stored prices — a stored stay or meal price the split does
  not reproduce is booked on the arrival day rather than lost; the programme has its own column
  on the days its sessions are held (not booked as a correction), and no such column for an event
  without one. One more pins the meals sheet's
  helper columns: the names of who will help prepare and who will cook each meal, active people
  only. Two more pin the overview sheet's last row: the money and the people of the
  registrations that still count (a cancelled one listed but not added), and no totals row on an
  empty export. Two more pin the settlement's groups: paid in cash, paid by card / QR /
  transfer, a group for payments with no method recorded only when such rows exist, everyone
  last — and its heading.
- **Email wording and its meal summary** (20) — the confirmation email's own labels, held
  against the locale files, and the by-day summary that only exists inside the template. It is
  the least observable surface in the app: a wrong label in the admin panel is seen the next
  time someone opens the page, but a wrong label in a confirmation is seen only by whoever
  receives one, and by then it has been sent. The rest of the mail is covered by the submit
  suite, which asserts the **data** reaching it and never its words. These check that the stay
  tier is named in the mail exactly as the form names it — one amount must not arrive under two
  names — that the keys its table cell needs all exist, and that both languages define the same
  keys, since a key missing from one renders as raw text for half the recipients. Nine more
  cover the meal summary, whose collapsing is observable only in the rendered HTML: meals of one
  day sharing the same eaters go on one line, a meal nobody missed is named "everyone" rather
  than spelled out (the exception is the information), a partial set IS spelled out, two
  namesakes who ordered differently are not merged into one line (the grouping keys on the
  participant's index, never their name), a one-person registration names nobody at all, days
  sort by the event's own order rather than by their human labels, the slot count is right, and
  an empty order says so in words instead of rendering an empty grid. Four more pin the
  kitchen-help section: absent without offers, one line per meal in calendar order, names only
  on a group booking, and escaped. Two more pin the door-PIN section: absent without PINs, each
  PIN with its days right after the stay.
- **Auth error wording** (8) — the Supabase-code → message mapping, plus a check that every key
  it can return is translated in **both** locales (an unmapped key would render as raw text).
- **Password policy** (24) — that the rules mirror GoTrue's literal ASCII sets (Czech accented
  letters and non-ASCII symbols must **not** tick a rule, or the checklist would green-light a
  password Supabase rejects), that the checklist and the submit gate can never disagree, and
  that every rule is labelled in both locales.
- **Component rendering** (41 + 58 + 61 + 5 + 3 + 3) — the two islands that move money, rendered
  for real in jsdom with the actual locale file as messages (so a missing key fails here rather
  than showing a raw key to a registrant). The public form: which tier selector each of the four
  offer-variants renders, meal labels priced from the **meal** tier and repainted by it and by
  age but never by the stay tier, and — the trap the whole matrix was built to find — **both**
  tiers sent explicitly even when only one selector exists, because an omitted meal tier would
  fall back to the stay tier, miss the price list and bill the meal at 0. Plus the success
  panel: the registration number, the confirmation actually going to the address shown, the
  honest "it did not send" when it did not, and nothing extra for the honeypot's numberless fake
  success, and every participant — added ones too — starting on the meat diet; no home centre
  pre-selected (one is required — in the server-rendered page too, before the form loads), a
  rate-limited submit saying so, and a day's meals listed breakfast, lunch, dinner whatever
  order they arrive in; a one-day event not asking about accommodation and sending no bed; the
  kitchen-help offer folded to its title until opened, and folding it again keeping the ticks
  and saying how many meals — not ticks, so preparing and cooking one lunch is one. The
  admin **full registration editor**: it asks nothing about accommodation on a one-day event,
  and it opens exactly as the registrant submitted it (stay, names, ages, diets, ticked meals),
  shows the stored prices greyed until the server has priced the registration once on open — a
  stored total today's engine disagrees with shows the number the save will write — and typing a
  name never costs a request; a failed price request can be sent again — and a failure does not
  stick: coming back to a state that once failed asks again instead of reporting it failed. Meal
  pills are priced at the person's **meal** tier, a closed meal never offered, a stored meal
  outside the stay shown ticked and **flagged** rather than hidden — explained, still priced and
  no obstacle to a save while the stay is untouched, refused (counted, blocking) once the stay
  moves or for a meal ticked now — the meal-deadline notice with the meals still editable. The
  stay pills are disabled by the same shared stay rules the server applies (arrival days
  excepted, so both ends can be moved). A stay change **unticks nothing by itself**: the meals
  it leaves outside stay ticked, flagged and counted, block the save, come back untouched when
  the stay is put back, and go with one deliberate click — in the public form dropping them is
  the registrant's own fresh choice, here they are up to ten people's stored bookings, and a
  mis-click on a day used to delete them all with a lower total as the only sign. An impossible
  stay is explained and neither priced nor saved. The last person cannot be removed, ten is the
  ceiling. The live price comes from the server and the request carries choices only. A **paid**
  registration drops to registered when its price changes, stays paid on a name fix, and the
  admin's own pick wins — for the price it was made against. The save sends the loaded
  `updatedAt`, ids for stored people and none for a new one, no e-mail, no amounts — and every
  edit to a stored person and to the stay is in it; a refused meal names the person, a refused
  tier the person and the half, a concurrent save offers a reload. Nothing can be edited while a
  save is under way (it would be dropped under a "saved" toast), and after it the screen starts
  again from the refreshed data, so a second save cannot add the new person twice. Re-ticking a
  meal is not a change. An in-app link asks before leaving unsaved changes (a click that opens
  another tab does not, nor one made after the save went through), and the two exits that are
  buttons rather than links — the language switch and the logout — ask through a shared guard,
  pinned from both ends (the last two numbers are the language switch's and the logout's own
  suites; the logout asks **before** the session is ended). A resend that fails says the resend
  failed. The tier guarantees of the editor it replaced are kept: the tier-select variants, each
  half listing only its own set, an empty set reading as all three, a stranded tier kept visible
  and selected — and still on offer after moving off it — and the resend button disabled for a
  **cancelled** registration (following the SELECTED status) — and now also while there are
  unsaved changes, because it always sends the stored version. The event wizard: the description
  survives the review step — the last screen before publishing — with every line break and the
  blank line intact, under the rule that makes those breaks visible rather than collapsed, and
  its box is tall enough to look like somewhere paragraphs belong; the day-rate and programme
  switches — a day rate switched off asks only for the night rate and sends the rest as 0, a
  ticked session starts at 100 and goes out on its own day, a programme with no session stops on
  its own step, and a draft written before the switches is restored rather than thrown away;
every price field can be emptied and retyped and holds at the 100 000 CZK ceiling, who pays for
the programme is read from the event rather than assumed, and a live event shows its programme
read-only. That suite exists because
  opening the wizard means signing in, which means typing a password into a form, so it is the
  one screen no click-through covers. The same suite pins that **publishing is a transition, not
  a state**: an event that is already public is saved without being asked for permission to
  publish it, is reported as saved rather than as newly published, and offers one button instead
  of two — while a draft, a closed event going public again, and a brand-new event all still
  confirm before they become visible. It also pins that a live event with registrations is not
  offered Draft, that the server's two refusals (the event is over; back to draft) are worded
  rather than reported as a failed save, that a locked event's save sends the status only when
  the admin changed it (echoing the one the page was opened with would undo a colleague's
  manual close), that a payload the server's schema refuses says so instead of "try again", and
  that an event that is over opens as its whole review with no step, no field and no save —
  printing the **stored** price list, where a cell the event never priced is 0 (what the engine
  charges) and not the catalogue default the wizard proposes for a new event. A save that does
  not go through says why on whichever step the wizard lands on (it used to say so on the last
  step only, while jumping to the first), an expired sign-in is named and keeps what was typed,
  a contact phone that is not a number is flagged as soon as the field is left, and a new
  event's unsaved work comes back when the wizard is opened again — until it is saved (after
  which leaving no longer asks) or thrown away — while an existing event's is never stored in
  the browser (a new event's meal prices start ages 0–3 at 0; a discount larger than the day
  rate is pointed out on the pricing step and again before saving, but not refused, in the
  singular or plural it needs), and an untouched wizard asks nothing. Declining the publish
  question puts back the status the admin had chosen, and a publish stopped by a past start date
  never touches it; the logout drops a kept new-event draft, and one written by another admin (a
  session that ended without the logout) or from before drafts named their author is discarded
  unread, so the next admin on the computer does not open it; a draft of a shape the wizard does
  not know (a missing piece, or a field of another kind) is discarded instead of crashing it,
  and the last words typed survive the wizard closing at once. The help hint: closed until
  clicked, every paragraph formatted rather than raw tags, a link to its recipe that opens in a
  new tab (a same-tab link would throw away a half-filled wizard), and closing on Escape or a
  click elsewhere.
- **Price popups** (17 + 29) — the two informational panels a registrant opens to see how a
  number was reached. The price overview: an all-zero column and an all-zero category are
  dropped whole (a Těnovice weekend charges no daily rate, nothing under 15 and nothing to feed
  a toddler, which used to print as eight cells of “0 CZK” around the two numbers that matter),
  while a category priced on one tier and free on another keeps **every** row — dropping just
  the free one would read as “standard is missing” rather than “standard is free”. A fully
  priced event is provably untouched, tier collapsing still works, and an event that charges
  nothing at all says so in words instead of rendering an empty grid; the programme table lists
  only the days that hold a session and the parts of the day used, with who pays read from the
  event (everyone, or the ages named and the rest free) — no table for a programme nobody pays,
  and no "no charge" line above the programme of an event that charges nothing else. Two more hold the
  discounts table's orientation — kinds down, tiers across, and only the tiers the **stay** is
  offered on: with the four kinds as columns the last two sat outside a horizontal scrollbar,
  amounts the event really deducts hidden behind a gesture nobody makes while reading. The
  participation breakdown: the fix for a popup that answered “this category is not charged”
  beside a participation price of 400 CZK, because it read `dailyRate === 0` as “free” while the
  nights were priced by the other half of the same rule. Fifteen of its cases re-price the same
  scenario through the **real engine** and compare totals — six of them with a programme, which
  the panel prices with the engine's own helper — so the informational panel and the
  authoritative arithmetic cannot drift apart in silence. Two more pin that the label for that
  number says the same thing in all three places it appears — the overview's first table, the
  form row and the breakdown's total — because the stay half is a daily rate AND a rate per
  night, and naming only one of them is how 400 CZK ended up under a heading that never
  mentioned nights.
- **Event edit lock** (23) — that an event stops accepting relation edits the moment anything
  references it (a DRAFT with a registration is as locked as a published one — the lock is not
  about publishing), and that neither tier set is ever written by the scalar path. This is what
  makes a stranded tier unreachable through the product, and it used to be argued only in a
  comment; adding either set to that whitelist "for completeness" now fails a test. Plus the two
  guards on the event itself: an event that is over refuses every write (the wizard's save and
  the status endpoint alike) with nothing written or audited, while one closed by hand before
  its end can still be published again; and a live event cannot go back to draft once anyone has
  registered, while one nobody registered for can. Five more pin the meal deadline on a locked
  event, whose save carries no dates: per-day values are written onto the stored days in one
  transaction with the event row, only the days that change, a switch of mode clears the old
  values, a day the event does not have is refused with nothing written, and a tab without a
  mode cannot plant a single deadline under the per-day one. Four more pin the door PINs on a
  live event: written onto the stored days (only those that change), the audit naming changed
  days and never a PIN, switching them off keeping them, and a day the event does not have
  refused.
- **Admin gate** (10 + 6) — that the admin panel does not depend on `proxy.ts` alone. Its
  matcher skips every path containing a dot and `[locale]` accepts any string, so
  `/a.b/admin/help` reached a page that had no check of its own and rendered for anyone. Pinned:
  an unknown locale is a 404 (and builds no metadata), the panel layout redirects to the login
  without an admin, and — read from disk, so a new page cannot forget — every panel page is a
  server component that resolves the admin itself. Six more hold the one route handler under
  `[locale]`, the invite / password-reset landing: a layout never wraps a route handler, its
  params arrive decoded, and it puts the locale straight into a redirect — so
  `/%5Cevil.com/admin/auth/confirm` redirected to `/\evil.com/…`, which a browser resolves to
  another site. An unknown locale now falls back to the default one before the one-time token is
  spent.
- **New-event draft shape** (4) — the check a restored wizard draft must pass before it is
  rendered: everything a fresh wizard state has, of the same kind at every depth, with maps that
  grow as the admin types allowed to carry more; anything else is discarded, not rendered.
- **Translation files** (3) — that Czech and English carry the same keys (the help excepted: it
  exists in Czech only, and English must not grow a half-copy), that every one of the help's
  rich-text strings formats with the tags the page provides, and that each "?" hint exists and
  links only to a recipe that exists.
- **Audit log authorship** (6) — every row keeps its author's e-mail beside their id, so a
  change made by an admin who has since been removed (their user row deleted, the id set to
  null) still names them instead of reading as a system write; a live admin shows their current
  e-mail, and a genuine system write stays authorless; a failed look-up of the e-mail still
  writes the row.
- **RLS guard** (3) — that every model's table has `ENABLE ROW LEVEL SECURITY` in a migration,
  and that no migration defines a policy or forces RLS on the owner. It reads the schema and the
  migration SQL, not the database. It exists because RLS used to be a dashboard setting: it
  covered the tables that existed when it was clicked, and `MealPricingRule` arrived later
  through a migration with RLS off and `anon` holding read/write on it.
- **Docs guard** (10) — the counts on this page. Every number above is parsed back out of the
  README and checked against the test files (via the TypeScript AST, so `it.each` expands and
  regex literals aren't mistaken for code), as are the badge, the tech-stack row and
  `AGENTS.md`. It also checks that every counted file is one Vitest is configured to run, so a
  test outside the `include` globs can't inflate the total with cases nobody executes. It exists
  because "a 22-scenario matrix" outlived the matrix by two audits: both checked the total,
  which was right, and trusted the prose beside it.

---

## Deployment

- **Hosting:** Vercel (serverless), auto-deploying every push to `main` (~1–2 min).
- **Database/Auth:** Supabase (`eu-west-1`). Migrations are applied with
  `prisma migrate deploy` (a no-op when already in sync).
- **Region:** functions are pinned to `dub1` (Dublin) in `vercel.json`, next to the database —
  every request makes several database round-trips, and the move cut the admin price preview
  from about 1–2 s to about 0.3 s.
- **Domain:** `registrace.online` — apex canonical, `www` → 308 → apex, DNS kept at Wedos.
- **Email:** Resend sends from the verified subdomain `send.registrace.online`
  (DKIM/SPF/DMARC), isolating sending reputation.
- **Scheduled jobs:** `vercel.json` registers two daily crons (UTC): `15 2 * * *` calls
  `GET /api/cron/event-lifecycle`, `0 6 * * *` calls `GET /api/cron/lodging` (lapsed requests,
  the admins' morning reminder). Both need **`CRON_SECRET`** set on the Vercel project — Vercel
  then sends it as the bearer itself; without it both answer 503 every night and event
  statuses stay manual, with the only symptom in the cron log. On the Hobby plan the run lands
  anywhere inside the scheduled hour and delivery is best-effort; the job reconciles rather than
  steps, so a missed or doubled run is harmless. Check a fresh deploy with
  `curl -H "Authorization: Bearer $CRON_SECRET" "https://registrace.online/api/cron/event-lifecycle?dryRun=1"`.
- **Build note:** the Prisma client is gitignored and regenerated on Vercel via the
  `postinstall` hook; all `NEXT_PUBLIC_*` vars must be set at build time.

---

## Documentation

| Document | What's in it |
|---|---|
| [`CLAUDE.md`](CLAUDE.md) | Project constitution — the numbered architectural invariants, roles, folder map and translation-key conventions the code is held to. Written for [Claude Code](https://claude.com/claude-code), which built the app; readable as plain architecture notes. It also references a `local/` workspace that is gitignored and not published — see the note at the top of the file. |
| [`AGENTS.md`](AGENTS.md) | Briefing for AI coding agents (the [agents.md](https://agents.md) convention, read by Claude Code, Cursor, Copilot and others) — commands, the non-negotiable rules, and the things about this codebase that surprise people. Its top block is Next.js-managed and points agents at the version-matched docs bundled in `node_modules/next/dist/docs/`. |
| [`.env.example`](.env.example) | Annotated environment-variable template — every variable with its purpose, where to find its value, and the build-time vs runtime distinction. |
| [`LICENSE`](LICENSE) | MIT. |

This README is the only document a reader needs; the rest are supporting detail.

---

## Status & roadmap

The full build (**B1–B8**) and production-hardening (**P1–P8**) phases are complete, and the
app is **deployed and verified in production**. A multi-agent security audit has been run and
its findings fixed. Since then: two independent price tiers with a per-age meal price list, a
daily lifecycle job, link previews, a full admin registration editor, the built-in admin help,
and — for longer courses and on-site settlement — a meal deadline per day, the kitchen-help
offer, door PINs in the confirmation, cash vs card payments and a regrouped settlement sheet;
and year-round accommodation booking in the centres that offer it, a two-column homepage, a
registration overview with meal cards, and QR payment codes.

**Known parking-lot items** (non-blocking):

- Persist a **form draft** so switching language mid-registration doesn't reset the form.
- Move the in-memory rate-limiter to a shared store (Upstash/Postgres) if serverless scale
  demands it.
- Optional granular Supabase RLS policies, should any browser-direct data reads ever be added
  (none are currently planned).
- **If the app ever moves to a domain under `bdc.cz`, the link previews need one pass.**
  `NEXT_PUBLIC_APP_URL` is the single origin the whole card is built from — change it on Vercel
  and every `og:url` / `og:image` follows — but the card also prints `registrace.online` as its
  own watermark, and *that* string is hard-coded in the two `opengraph-image` routes rather than
  derived from the origin. Deliberate: the watermark is a wordmark, not a link, and deriving it
  would have printed `localhost:3000` on every card in development. It is written down here so
  the move does not leave a beautifully rendered card advertising an address the site no longer
  answers on. Chat clients cache scraped cards for days, so plan on re-sharing links after the
  cutover rather than expecting the old previews to refresh themselves.

---

## License & credits

Licensed under the **MIT License** — see [`LICENSE`](LICENSE). The code is open to read, learn
from and reuse.

The **Buddhismus Diamantové cesty (BDC)** name, logo and visual identity belong to BDC and are
**not** covered by the MIT grant, which applies to the source code only. The link-preview cards
use Crimson Pro (SIL Open Font License, `assets/CrimsonPro-OFL.txt`).

Built with Next.js, Prisma, Supabase, next-intl, Zod, React Hook Form, Resend, exceljs, qrcode, Tailwind
CSS and Vitest.

Designed and built by **Martin Svoboda** — [svobodamartin.dev](https://svobodamartin.dev).
