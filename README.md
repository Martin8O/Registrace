<div align="center">

<img src="docs/icon.png" width="92" height="92" alt="Registrace logo" />

# Registrace

**Registrace na akce a rezervace ubytování pro centra Buddhismu Diamantové cesty (BDC)**<br/>
*Event registration and accommodation booking for Diamond Way Buddhism (BDC) centres*

🇬🇧 **English version below → [English](#english)**

[![Live](https://img.shields.io/badge/live-registrace.online-8B1A2B?style=flat-square)](https://registrace.online)
&nbsp;
![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-20232A?style=flat-square&logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Prisma 7](https://img.shields.io/badge/Prisma-7-2D3748?style=flat-square&logo=prisma&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20Auth-3FCF8E?style=flat-square&logo=supabase&logoColor=white)
![Tailwind v4](https://img.shields.io/badge/Tailwind-v4-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white)
![Tests](https://img.shields.io/badge/tests-1000%2B%20passing-3FA34D?style=flat-square&logo=vitest&logoColor=white)
![Deploy](https://img.shields.io/badge/deploy-Vercel-000000?style=flat-square&logo=vercel&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-ready-2496ED?style=flat-square&logo=docker&logoColor=white)

</div>

<p align="center">
  <img src="docs/screenshots/public-home-cs.png" width="49%" alt="Úvodní stránka: akce a centra s ubytováním" />
  &nbsp;
  <img src="docs/screenshots/admin-dashboard.png" width="49%" alt="Úvodní přehled pro správce" />
</p>

---

## Co to je

**Registrace** je webová aplikace pro centra
[Buddhismu Diamantové cesty](https://www.bdc.cz). Registrace na akce, rezervace ubytování
i platby – všechno na jednom místě, česky i anglicky. Aplikace běží na
**[registrace.online](https://registrace.online)**.

1. **Návštěvník** otevře akci a jedním formulářem přihlásí sebe i další lidi. U každého vyplní,
   kdy přijede a odjede, jestli přespí, co bude jíst a jestli pomůže v kuchyni.
2. **Aplikace** spočítá cenu podle ceníku akce, registraci uloží a pošle potvrzovací e-mail
   s číslem registrace, přehledem jídel a PINy ke dveřím.
3. **Správci centra** procházejí a upravují registrace, zaznamenávají platby a stahují přehledy
   do Excelu.
4. **Centrum** může nabízet i **ubytování kdykoli během roku**. Host si v kalendáři vybere termín
   a žádost dokončí přes odkaz v e-mailu. Centrum ji pak potvrdí, nebo zamítne.

## Co aplikace umí

### 🙋 Pro účastníky akcí
- **Jeden formulář pro celou skupinu** – až 10 lidí
- **Cena se spočítá sama** – podle věku, délky pobytu, času příjezdu, přespání a zvoleného typu ceny
- **Jídlo na každý den zvlášť** – masité nebo vegetariánské, objednávat se dá do uzávěrky
- **Pomoc v kuchyni** – každý může nabídnout, že pomůže s přípravou nebo že uvaří
- **Potvrzení e-mailem** – s číslem registrace, přehledem jídel a PINy ke dveřím
- **Česky i anglicky**, na počítači i na mobilu

### 🛏️ Pro hosty centra
- **Celoroční ubytování** – lůžka, pokoje i chatky, také mimo akce
- **Kalendář volných míst a ceník** – cenu host vidí hned při výběru
- **Rezervace se dokončí odkazem z e-mailu** – teprve potom se místo podrží, nejdéle 24 hodin, dokud ho centrum nepotvrdí

### 🧑‍💼 Pro správce centra
- **Založení akce krok za krokem** – termíny, ceník, jídla, kapacita
- **Přehled registrací** – na první pohled je vidět, kolik je lidí, kolik mají zaplatit a jestli už zaplatili
- **Karty k výdeji jídla** pro každého účastníka
- **Zaznamenání platby jedním kliknutím** – hotově, nebo kartou či převodem
- **QR kód pro platbu převodem** – když se cena už zaplacené registrace později zvýší, kód obsahuje jen doplatek
- **Úprava čehokoli v registraci** – cena se hned přepočítá
- **Přehled pro kuchyň a přespání** – kolik jídel uvařit a kolik lidí přespává
- **Export do Excelu** včetně vyúčtování
- **Obsazenost ubytování** v přehledné tabulce – žádosti stačí potvrdit, nebo zamítnout
- **Nápověda** přímo v aplikaci

### 🔒 Správa a bezpečnost
- **Každý správce vidí jen svoje centrum**, hlavní správce vidí všechno
- **Historie změn** – kdo, co a kdy změnil
- **Žádné reklamy ani sledovací cookies**

## Ukázky

> Na obrázcích jsou jen smyšlené údaje – lidé, adresy i bankovní účet. U správců
> a v historii změn jsou e-maily a IP adresy nahrazené ukázkovými. Některé obrázky ze správy vznikly
> před zavedením ubytování, proto v jejich menu chybí položka Ubytování.

### Veřejná část

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/public-home-cs.png" alt="Úvodní stránka česky" /></td>
    <td width="50%"><img src="docs/screenshots/public-home-en.png" alt="Úvodní stránka anglicky" /></td>
  </tr>
  <tr>
    <td align="center"><em>Úvodní stránka – vlevo akce, vpravo centra s ubytováním</em></td>
    <td align="center"><em>Stejná stránka v angličtině – stačí jedno kliknutí</em></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/public-event-detail.png" alt="Stránka akce s kontaktem, uzávěrkou jídel a údaji o pobytu" /></td>
    <td width="50%"><img src="docs/screenshots/public-registration-form.png" alt="Karta účastníka ve formuláři" /></td>
  </tr>
  <tr>
    <td align="center"><em>Stránka akce – kontakt na pořadatele, uzávěrka jídel a údaje o pobytu</em></td>
    <td align="center"><em>Karta účastníka – věk, typ ceny, masitá nebo vegetariánská strava, výběr jídel, pomoc v kuchyni a průběžná cena</em></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/public-pricing-modal.png" width="70%" alt="Přehled cen akce" /><br/>
  <em>Přehled cen – pobyt podle věku a typu ceny, program po dnech, jídla a slevy</em>
</p>

### Ubytování a platby

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/screenshots/public-lodging.png" alt="Stránka centra s kalendářem volných míst" /></td>
    <td width="50%" valign="top"><img src="docs/screenshots/admin-lodging-centre.png" alt="Nastavení ubytování centra" /></td>
  </tr>
  <tr>
    <td align="center"><em>Stránka centra – kalendář volných míst, kdo pojede a kolik to bude stát</em></td>
    <td align="center"><em>Nastavení centra – obsazenost, druhy ubytování a zavřené termíny</em></td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src="docs/screenshots/admin-lodging.png" alt="Seznam žádostí o ubytování" /></td>
    <td width="50%" valign="top"><img src="docs/screenshots/admin-lodging-booking.png" alt="Detail rezervace ubytování" /></td>
  </tr>
  <tr>
    <td align="center"><em>Žádosti a rezervace ubytování – přehled a export do Excelu</em></td>
    <td align="center"><em>Detail rezervace – potvrzení, úpravy, zrušení, QR kód a platba</em></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/admin-lodging-occupancy.png" alt="Přehled obsazenosti ubytování" /><br/>
  <em>Obsazenost ubytování – kolik míst je který den volných; barva ukáže částečně obsazené a plné noci, klik na číslo ukáže, kdo tu noc kde spí</em>
</p>

<p align="center">
  <img src="docs/screenshots/admin-payment-qr.png" width="60%" alt="QR kód pro platbu" /><br/>
  <em>QR Platba – host kód naskenuje v bankovní aplikaci a částka, účet i variabilní symbol se vyplní samy</em>
</p>

### Správa

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/admin-events.png" alt="Seznam akcí" /></td>
    <td width="50%"><img src="docs/screenshots/admin-event-form.png" alt="Průvodce založením akce, krok s ceníkem" /></td>
  </tr>
  <tr>
    <td align="center"><em>Seznam akcí – stav, úpravy, podrobnosti a export</em></td>
    <td align="center"><em>Průvodce založením akce v sedmi krocích – tady krok s ceníkem</em></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/admin-event-settings.png" alt="Nastavení akce: kapacita, uzávěrka jídel, PINy ke dveřím" /></td>
    <td width="50%"><img src="docs/screenshots/admin-registrations-kitchen.png" alt="Přehled pro kuchyň a přespání" /></td>
  </tr>
  <tr>
    <td align="center"><em>Nastavení akce – kapacita, uzávěrka jídel a PINy ke dveřím</em></td>
    <td align="center"><em>Přehled pro kuchyň a přespání – kolik jídel, kdo pomáhá a kolik lidí přespává</em></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/admin-registrations.png" alt="Seznam registrací" /></td>
    <td width="50%"><img src="docs/screenshots/admin-registration-detail.png" alt="Detail registrace" /></td>
  </tr>
  <tr>
    <td align="center"><em>Seznam registrací s hledáním a filtry</em></td>
    <td align="center"><em>Detail registrace – cena, platba, kartičky k výdeji jídla a úpravy</em></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/admin-users.png" alt="Správci a jejich centra" /></td>
    <td width="50%"><img src="docs/screenshots/admin-logs.png" alt="Historie změn" /></td>
  </tr>
  <tr>
    <td align="center"><em>Správci a centra, která mají na starosti</em></td>
    <td align="center"><em>Historie změn – kdo, co a kdy změnil</em></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/admin-help.png" width="70%" alt="Nápověda pro správce" /><br/>
  <em>Nápověda pro správce – devět návodů krok za krokem; otazník u složitějšího pole otevře ten správný</em>
</p>

## Technologie

Next.js 16 (React 19) · TypeScript · Prisma 7 · Supabase (databáze a přihlašování) · next-intl
(čeština a angličtina) · Zod · Resend (e-maily) · Tailwind CSS · Vitest (přes 1000 automatických
testů) · provoz na Vercelu, připravený obraz pro kontejnery (Docker / Kubernetes).

**Na čem aplikace stojí:**
- Cenu vždy počítá server. Cena zobrazená v prohlížeči je jen orientační.
- Každá akce má vlastní ceník uložený v databázi. Žádná věková skupina nemá cenu napevno v kódu.
- Každý účastník má dva samostatné typy ceny – jeden pro pobyt, druhý pro jídlo.
- Když se nepodaří odeslat e-mail, registrace zůstane uložená.
- Nic se doopravdy nemaže, jen skryje. Každá změna se zapisuje do historie.
- Místo v ubytování blokuje jen rezervace potvrzená centrem, nebo žádost, kterou host dokončil v posledních
  24 hodinách. Když se o poslední lůžko ve stejnou chvíli pokusí víc hostů, dostane ho jen jeden.

## Zajímá vás podobná aplikace?

Aplikaci navrhl a vytvořil **Martin Svoboda**. Ozvěte se přes
[svobodamartin.dev](https://svobodamartin.dev).

<sub>Tento repozitář je jen ukázka; zdrojový kód není veřejný. Název, logo a vizuální styl patří
Buddhismu Diamantové cesty.</sub>

---

# English

**Registrace** is a bilingual (CZ / EN) web application for the centres of
[Buddhismus Diamantové cesty](https://www.bdc.cz) (BDC / Diamond Way Buddhism), live at
**[registrace.online](https://registrace.online)**. Visitors register themselves and fellow
participants for events; the server prices the stay and e-mails a confirmation with the meals and
door PINs. Centres that offer it also let guests book a bed, room or cabin **any time of the
year**. Centre admins manage events, registrations, bookings, payments and exports, each admin limited
to their own centres.

## Table of contents

- [What the app can do](#what-the-app-can-do)
- [Screenshots](#screenshots)
- [Feature details](#feature-details)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Security & privacy](#security--privacy)
- [Interested in a similar app?](#interested-in-a-similar-app)

## What the app can do

### 🙋 For event participants
- **One form for the whole group** – up to 10 people
- **Automatic pricing** – by age, length of stay, arrival time, overnight stays and the chosen price tiers
- **Meals day by day** – meat or vegetarian, with a meal deadline
- **Help in the kitchen** – sign up to prepare, cook, or cook and shop
- **Confirmation by e-mail** – with the registration number, meals and door PINs
- **Czech and English**, on a computer or a phone

### 🛏️ For guests of a centre
- **Accommodation any time of the year** – beds, rooms and cabins, outside events too
- **A calendar of free places**, the price beside each offer and the price shown as you choose
- **Confirmed through a link in the e-mail** – only then is the place held – for up to 24 hours while the centre confirms it

### 🧑‍💼 For centre admins
- **An event set up step by step** – dates, price list, meals, capacity
- **A registration at a glance** – how many people, how much, paid or not
- **Meal cards** for every participant
- **Payment in one click** – cash, or card / transfer
- **QR code for a bank transfer**, asking only for the difference when the price of a paid registration rises
- **Edit anything in a registration** – the price updates at once
- **Overviews for the kitchen and for beds**
- **Excel export** including the settlement
- **Accommodation occupancy** in a clear grid, where requests are confirmed or rejected
- **Help** built into the app

### 🔒 Administration and security
- **Each admin sees only their own centres**; the main administrator sees all of them
- **Change history** – who did what and when
- **No ads and no tracking cookies**

## Screenshots

> Demo data only: fictional organisers, registrants and guests on reserved domains, and a payment
> account at a bank code that does not exist. On the admin and audit-log screens the e-mail
> addresses and IP column show demo values. Some admin screenshots predate the
> Accommodation menu item.

### Visitor side

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/public-home-cs.png" alt="Homepage in Czech" /></td>
    <td width="50%"><img src="docs/screenshots/public-home-en.png" alt="Homepage in English" /></td>
  </tr>
  <tr>
    <td align="center"><em>Homepage – events on the left, centres offering accommodation on the right</em></td>
    <td align="center"><em>Same page, one click to English</em></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/public-event-detail.png" alt="Event page with the organiser contact, the meal deadlines and the stay" /></td>
    <td width="50%"><img src="docs/screenshots/public-registration-form.png" alt="Participant card in the registration form" /></td>
  </tr>
  <tr>
    <td align="center"><em>Event page – organiser contact, the meal deadline per day, the stay</em></td>
    <td align="center"><em>A participant – age, two price tiers, diet, priced meals, kitchen help, live total</em></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/public-pricing-modal.png" width="70%" alt="Event price overview" /><br/>
  <em>Price overview – the stay by age &times; tier, the programme by day, the meals and the discounts per tier.</em>
</p>

### Accommodation and payments

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/screenshots/public-lodging.png" alt="A centre's page with the calendar of free places" /></td>
    <td width="50%" valign="top"><img src="docs/screenshots/admin-lodging-centre.png" alt="A centre's accommodation set-up" /></td>
  </tr>
  <tr>
    <td align="center"><em>A centre's page – calendar of free places, who is coming, live price</em></td>
    <td align="center"><em>The centre's set-up – occupancy, types and prices, closed periods</em></td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src="docs/screenshots/admin-lodging.png" alt="Accommodation requests and bookings" /></td>
    <td width="50%" valign="top"><img src="docs/screenshots/admin-lodging-booking.png" alt="One accommodation booking" /></td>
  </tr>
  <tr>
    <td align="center"><em>Requests and bookings, Excel export</em></td>
    <td align="center"><em>One booking – confirm, edit, cancel, QR code, payment</em></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/admin-lodging-occupancy.png" alt="Accommodation occupancy" /><br/>
  <em>Accommodation occupancy – free places per type and night; colour marks partly taken and full nights, a click shows who sleeps where that night</em>
</p>

<p align="center">
  <img src="docs/screenshots/admin-payment-qr.png" width="60%" alt="Payment QR code" /><br/>
  <em>"QR Platba" – scanned in a banking app with the amount, account and variable symbol filled in.</em>
</p>

### Admin side

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/admin-events.png" alt="Event list" /></td>
    <td width="50%"><img src="docs/screenshots/admin-event-form.png" alt="Event wizard, pricing step" /></td>
  </tr>
  <tr>
    <td align="center"><em>Events – status, edit, details and export</em></td>
    <td align="center"><em>The 7-step event wizard – here its price list</em></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/admin-event-settings.png" alt="Event settings: capacity, meal deadline, door PINs" /></td>
    <td width="50%"><img src="docs/screenshots/admin-registrations-kitchen.png" alt="Kitchen and accommodation totals" /></td>
  </tr>
  <tr>
    <td align="center"><em>Event settings – capacity, meal deadline, door PINs</em></td>
    <td align="center"><em>Kitchen and beds – meals per day, who helps, headcount per night</em></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/admin-registrations.png" alt="Registration list" /></td>
    <td width="50%"><img src="docs/screenshots/admin-registration-detail.png" alt="Registration detail" /></td>
  </tr>
  <tr>
    <td align="center"><em>Registrations – filter and search</em></td>
    <td align="center"><em>Registration detail – total, payment, meal cards, then the full editor</em></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/admin-users.png" alt="Admins and their centres" /></td>
    <td width="50%"><img src="docs/screenshots/admin-logs.png" alt="Audit log" /></td>
  </tr>
  <tr>
    <td align="center"><em>Admins – super-admin vs centre-scoped admin</em></td>
    <td align="center"><em>Audit log – who, what, when (super-admin only)</em></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/admin-help.png" width="70%" alt="Admin help page" /><br/>
  <em>Built-in admin help (Czech only) – nine task recipes; the "?" hints link straight into them.</em>
</p>

---

## Feature details

### Registering for an event
- **Group registration** of up to 10 participants, each with an age category, a diet and **two
  independent price tiers** (standard / supported / surplus): one for the stay, one for the meals.
  If the event offers only one tier for the stay or for the meals, the form does not ask.
- **Meals per day** with a meal deadline set one of three ways: one for the whole event, a date and
  time per day, or "N days before each day at HH:MM". The server drops a late meal and says so.
- **Kitchen-help offer** and **door PINs** for the days of the stay (sent by e-mail only, never
  shown on the public site). The event page shows the organiser contact and the meal deadline per day.
- **Server-authoritative pricing**: the form shows a live total, and the server recomputes it
  before saving. Registration numbers are human-readable (`YYEEENNNN`: year, event, sequence).
- **Link previews** show the centre, title, dates and meal deadline. A draft or finished event
  shows only the neutral site card.

### Staying at a centre
- The homepage lists events and the centres offering accommodation. A centre's page shows its
  events, its offer with each price beside it (identical units on one row), and a month calendar of free places per type.
- Beds are priced per adult and per child. A whole room or cabin is priced by its number of
  adults plus a child surcharge, and the price is quoted live.
- A request holds nothing until the guest presses the button on the page the e-mail link opens,
  so nobody can block beds with made-up addresses. Payment is on site or by bank transfer.

### Events (admins)
- **7-step bilingual wizard**: dates (Czech calendar, 24-hour times), a day rate and/or a
  programme priced per day and part of the day, price lists per age &times; tier for the stay and
  for the meals, meals per day, capacity, the meal deadline, kitchen help and door PINs.
- **Lifecycle** draft → published → closed → archived. An event leaves the public list at 20:00
  Prague on its end day and becomes read-only at that moment, while its registrations stay
  editable. A daily cron then stores the status: closed, and archived three days later.

### Registrations, payments and exports (admins)
- **Registration overview**: people shown as icons, the total, whether it is paid (cash, or card /
  QR / transfer – one click, and it can be undone), a QR code while unpaid, and one meal card per
  person.
- **Full editor**: the stay, every participant's age, both tiers, diet, meals and kitchen help,
  people added or removed. It is re-priced live and on save, and guarded against a concurrent
  edit.
- **A paid registration whose price changes** returns to unpaid. The overview shows what was
  already collected and the difference, and the QR code asks only for the difference.
- **Per-event XLSX**: the selected registrations with totals, the kitchen and bed overviews, a day-by-day **settlement**
  split by payment method, and the full data, with spreadsheet formula injection neutralised.

### Accommodation (admins)
- Per centre, opt-in: types (beds sold singly, or whole rooms / cabins), prices, closed periods,
  and a four-week occupancy grid with weekends and Czech public holidays marked.
- Requests are confirmed, edited (re-priced, new total shown first), rejected, cancelled or marked
  paid. An unanswered request lapses after 24 hours. Admins are e-mailed about each request and
  every morning while anything waits. Each admin can switch these e-mails off for themselves.
- **One transfer account per centre**, checked by the Czech mod-11 rule, feeds the QR codes of
  both its bookings and its events' registrations. Per-centre XLSX export.

### Access, audit and help
- `SUPER_ADMIN` sees everything; `ADMIN` is scoped to their centres; an **owner tier** guards
  super-admin management. Admins are invited from the panel and set their password on a guided
  page.
- **Audit log** of every admin action: who (or *system* for the daily jobs), what, on which record,
  IP, time, before/after.
- **Built-in help** (Czech only) with nine task recipes and "?" hints in seventeen places in the panel.

---

## Tech stack

| Layer | Choice | Notes |
|---|---|---|
| Framework | **Next.js 16** (App Router, Turbopack) · **React 19** | No `middleware.ts`; request-time logic lives in `proxy.ts` |
| Language | **TypeScript** (strict, `noUncheckedIndexedAccess`) | — |
| ORM | **Prisma 7** + `@prisma/adapter-pg` | Client generated to `generated/prisma` (gitignored) |
| Database & Auth | **Supabase** (PostgreSQL + Auth) | RLS deny-all; all data access through Prisma |
| Validation | **Zod 4** | Client-safe schemas |
| Forms | **React Hook Form** | — |
| i18n | **next-intl 4** | `cs` (default) / `en` |
| E-mail | **Resend** | Bilingual, non-blocking |
| Export | **exceljs** | XLSX |
| Payment QR | **qrcode** | Czech "QR Platba" (SPAYD) |
| Styling | **Tailwind CSS v4** | Tokens via `@theme` in `globals.css` |
| Tests | **Vitest** | 1086 unit / integration tests |
| Analytics | **Vercel Web Analytics** | Cookieless; the only third party on the page |
| Hosting | **Vercel** (production) · container image | Vercel auto-deploys on push to `main`; Docker / Kubernetes |

A container image (Docker / Kubernetes) is
supported alongside Vercel.

---

## Architecture

### Non-negotiable rules

The main ones:

1. **Auth = Supabase Auth. Data = Prisma. Never mix.**
2. The **pricing engine** (`modules/pricing`) is pure, server-only and has no DB access.
3. **Frontend prices are informational**; the server recomputes every price before writing.
4. UI text lives in next-intl JSON; **event content in bilingual DB columns** (`*_cs` / `*_en`).
5. **E-mail failure never rolls back** a registration.
6. **Soft delete** (`deletedAt`) on events, registrations and participants; centres are
   deactivated. Removing an admin deletes the account, and the removal is audited.
7. **Money = whole-CZK integers**; **datetimes = UTC in the DB, Europe/Prague in the UI**.
8. Registration submit is **idempotent** (client UUID key), honeypot-guarded, max 10 people.
9. **SUPER_ADMIN sees all; ADMIN is scoped to their centre(s).**

### Pricing engine

`modules/pricing/index.ts` is pure and defensive: a missing rule or a degenerate stay yields `0`
and never throws. Per participant:

```
participation = dailyRate × days
              − arrival discount      (afternoon / evening; morning is stored 0)
              − early-departure discount
              + nightRate × (days − 1)   (only with accommodation)
              floored at 0
              + programme             (the sessions chosen inside the stay, for a paying age)

meals         = Σ price of each selected, open meal
subtotal      = participation + meals
```

- **Data-driven**: every age is charged by its `PricingRule.dailyRate`; no age is hard-coded to
  `0`. Discounts apply to 15+ only because child rules carry `0` discounts, and they differ per
  tier.
- **Two independent tiers per person**: `pricingType` prices the stay, `mealPricingType` the
  meals; neither is ever derived from the other. A meal costs
  `MealPricingRule(mealType, ageCategory, pricingType)` (36 cells per event); a gap in an
  existing list is `0`, never a fallback price.
- An event may switch its day rate off and/or price its **programme** per day and part of the
  day (`EventDate.program*Price`). Each participant **chooses** the sessions they attend, like
  meals (`ParticipantProgramSession`); the stay only decides which are offered. The programme
  has no tier, is free for an age the event does not charge, and is added after the floor.

### Year-round accommodation

A separate module (`modules/lodging`), not a kind of event: it sells nights in a centre's beds,
rooms and cabins, not a dated programme with a per-person price list.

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

- **Whether a booking holds its place is derived on read**: confirmed, or pending with its hold in
  the future. The daily job only writes the status and sends e-mails, so a missed run never keeps
  a place blocked.
- **Every write that can take a place locks the centre's lodging row first** and reads its
  inputs, the clock included, after the lock. Two guests clicking for the last bed get exactly
  one booking.
- Prices are stored at submit; an admin edit re-prices only when dates or units change, and never
  moves a paid total. Only the hash of the e-mail link's token is stored.

### Payments and QR codes

The app takes no online payments; money is collected on site or by bank transfer.

- A registration or booking is marked paid **in cash** or **by card / QR / transfer**, and can be
  set back.
- **One transfer account per centre** (`Center.paymentAccount`), checked by the Czech mod-11 rule
  and stored canonically, serves its bookings and its events' registrations.
- `lib/utils/czechPayment.ts` builds the SPAYD string (IBAN, amount, the booking or registration
  number as variable symbol, a message); `lib/payment/qr.ts` draws it. The code is shown in the admin panel only.
- When a paid registration's price changes, the overview reads from the audit history what was
  already collected and the QR code asks for the difference only.

## Security & privacy

- **CSP** with a per-request nonce + `strict-dynamic`; static security headers (HSTS,
  `X-Frame-Options: DENY`, `nosniff`, referrer and permissions policies) in `next.config.ts`.
- **CSRF**: mutating admin requests must be same-origin, failing closed.
- **Rate limiting**: in-memory, per IP, on the admin API and every public handler except the health check.
- **No browser-direct data access**: the Supabase anon key is used for Auth only.
- **RLS deny-all** on every table (zero policies) as a backstop, kept in the migrations and
  guarded by `prisma/rls.test.ts`. The real authorization is the role/ownership gate in the
  services.
- **Owner tier**: only owners may manage super-admins; none configured means nobody can.
- **Admin passwords** go from the browser straight to Supabase Auth and never reach the app's
  server; the in-app checklist
  mirrors the Supabase policy (12+ chars, a–z, A–Z, digit, symbol) and must never be laxer.
- **GDPR**: explicit consent; a registrant's or guest's IP is stored for abuse prevention
  only and is never shown or exported. No cookie banner is needed: the only cookies are the admin session and the locale.
- **Export hardening** against spreadsheet formula injection; idempotent, honeypot-guarded submit.

---

## Interested in a similar app?

Designed and built by **Martin Svoboda** — get in touch via
[svobodamartin.dev](https://svobodamartin.dev).

<sub>This repository is a showcase only; the source code is not public. The Buddhismus Diamantové
cesty (BDC) name, logo and visual identity belong to BDC.</sub>
