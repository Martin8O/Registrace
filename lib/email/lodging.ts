// lib/email/lodging — the e-mails of year-round accommodation booking (M65).
// Same rules as the registration confirmation: Resend only, never throws, a
// failure never rolls back a write (invariant 6). Texts are deliberately short:
// the guest must understand at a glance what happened and what to do next.
// Guest mails follow the booking's language; admin mails are Czech (the admin
// panel's working language, like the help pages).

import { Resend } from "resend";

type Lang = "cs" | "en";
export type SendResult = { sent: boolean; error?: string };

export type LodgingEmailSummary = {
  bookingNumber: string;
  centerName: string; // already in the mail's language
  checkIn: string; // YYYY-MM-DD
  checkOut: string;
  nights: number;
  items: { name: string; adults: number; children: number; totalPrice: number }[];
  guests: string[];
  totalPrice: number;
  info: string | null; // the centre's arrival info / house rules, if any
};

export type GuestMailKind = "verify" | "held" | "confirmed" | "changed" | "rejected" | "cancelled" | "expired";

const CS = {
  verify_subject: "Dokončete rezervaci ubytování",
  verify_lead: "Ještě nejste hotovi. Klikněte na tlačítko a na stránce, která se otevře, rezervaci dokončete. Teprve pak vám místo zarezervujeme a centrum dostane vaši žádost.",
  verify_button: "Dokončit rezervaci",
  verify_note: "Odkaz platí 24 hodin. Pokud jste rezervaci neodesílali, e-mail ignorujte.",
  held_subject: "Žádost o ubytování přijata",
  held_lead: "Místo máte zarezervované do {until}. Rezervace platí, až ji centrum potvrdí — odpověď vám přijde e-mailem.",
  confirmed_subject: "Ubytování potvrzeno",
  confirmed_lead: "Centrum vaši rezervaci potvrdilo. Platí se na místě.",
  changed_subject: "Rezervace ubytování upravena",
  changed_lead: "Centrum upravilo vaši rezervaci. Platí údaje níže.",
  rejected_subject: "Ubytování nepotvrzeno",
  rejected_lead: "Centrum vaši žádost bohužel nemůže přijmout.",
  cancelled_subject: "Rezervace ubytování zrušena",
  cancelled_lead: "Centrum vaši rezervaci zrušilo.",
  expired_subject: "Žádost o ubytování propadla",
  expired_lead: "Centrum žádost nestihlo do 24 hodin potvrdit, místo se uvolnilo. Můžete se zkusit zarezervovat znovu.",
  reason: "Zpráva z centra",
  number: "Číslo rezervace",
  center: "Centrum",
  stay: "Pobyt",
  what: "Ubytování",
  guests: "Hosté",
  total: "Celkem",
  info: "Informace centra",
  currency: "Kč",
};

const T: Record<Lang, Record<keyof typeof CS, string>> = {
  cs: CS,
  en: {
    verify_subject: "Complete your accommodation booking",
    verify_lead: "You are not done yet. Click the button and complete the booking on the page that opens. Only then is the place reserved for you and the centre receives your request.",
    verify_button: "Complete booking",
    verify_note: "The link is valid for 24 hours. If you did not make this booking, ignore this e-mail.",
    held_subject: "Accommodation request received",
    held_lead: "The place is reserved for you until {until}. The booking stands once the centre confirms it — its answer will come by e-mail.",
    confirmed_subject: "Accommodation confirmed",
    confirmed_lead: "The centre has confirmed your booking. Payment is on site.",
    changed_subject: "Accommodation booking changed",
    changed_lead: "The centre has changed your booking. The details below apply.",
    rejected_subject: "Accommodation not confirmed",
    rejected_lead: "Unfortunately the centre cannot accept your request.",
    cancelled_subject: "Accommodation booking cancelled",
    cancelled_lead: "The centre has cancelled your booking.",
    expired_subject: "Accommodation request expired",
    expired_lead: "The centre did not confirm within 24 hours, so the place was released. You are welcome to book again.",
    reason: "Message from the centre",
    number: "Booking number",
    center: "Centre",
    stay: "Stay",
    what: "Accommodation",
    guests: "Guests",
    total: "Total",
    info: "Information from the centre",
    currency: "CZK",
  },
};

const C = {
  page: "#FAF8F4",
  card: "#ffffff",
  text: "#4A423A",
  heading: "#221E1A",
  muted: "#847A6C",
  crimson: "#A51A2E",
  line: "#E2DBD2",
  font: "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif",
};

// "1 noc / 2 noci / 5 nocí": Czech picks the noun by the number (1, 2–4, else).
function count(lang: Lang, n: number, cs: [string, string, string], en: [string, string]): string {
  if (lang === "en") return `${n} ${n === 1 ? en[0] : en[1]}`;
  return `${n} ${n === 1 ? cs[0] : n >= 2 && n <= 4 ? cs[1] : cs[2]}`;
}

export function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatDay(date: string, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === "cs" ? "cs-CZ" : "en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: lang === "cs" ? "numeric" : "short",
    year: "numeric",
  }).format(new Date(`${date}T00:00:00Z`));
}

export function formatInstant(instant: Date, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === "cs" ? "cs-CZ" : "en-GB", {
    timeZone: "Europe/Prague",
    day: "numeric",
    month: lang === "cs" ? "numeric" : "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(instant);
}

const money = (n: number, lang: Lang) =>
  `${n.toLocaleString(lang === "cs" ? "cs-CZ" : "en-US")} ${T[lang].currency}`;

function summaryHtml(s: LodgingEmailSummary, lang: Lang): string {
  const t = T[lang];
  const row = (label: string, value: string) =>
    `<tr><td style="padding:6px 0;color:${C.muted};font-size:13px;width:38%;vertical-align:top;">${label}</td>` +
    `<td style="padding:6px 0;color:${C.text};font-size:14px;vertical-align:top;">${value}</td></tr>`;
  const items = s.items
    .map((i) => {
      const who = [
        i.adults ? count(lang, i.adults, ["dospělý", "dospělí", "dospělých"], ["adult", "adults"]) : "",
        i.children ? count(lang, i.children, ["dítě", "děti", "dětí"], ["child", "children"]) : "",
      ]
        .filter(Boolean)
        .join(", ");
      return `${esc(i.name)} (${who}) – ${money(i.totalPrice, lang)}`;
    })
    .join("<br>");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:16px;border-top:1px solid ${C.line};">
    ${row(t.number, `<strong>${esc(s.bookingNumber)}</strong>`)}
    ${row(t.center, esc(s.centerName))}
    ${row(t.stay, `${formatDay(s.checkIn, lang)} – ${formatDay(s.checkOut, lang)} (${count(lang, s.nights, ["noc", "noci", "nocí"], ["night", "nights"])})`)}
    ${row(t.what, items)}
    ${row(t.guests, s.guests.map(esc).join(", "))}
    ${row(t.total, `<strong>${money(s.totalPrice, lang)}</strong>`)}
  </table>`;
}

function page(title: string, body: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:${C.page};font-family:${C.font};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page};"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:${C.card};border-radius:8px;"><tr><td style="padding:28px 28px 24px;">
<h1 style="margin:0 0 4px;font-size:22px;color:${C.heading};">${esc(title)}</h1>
<div style="height:2px;width:48px;background:${C.crimson};margin:8px 0 16px;"></div>
${body}
</td></tr></table></td></tr></table></body></html>`;
}

const para = (text: string) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:${C.text};">${text}</p>`;

export function buildGuestMail(
  kind: GuestMailKind,
  s: LodgingEmailSummary,
  lang: Lang,
  extra: { verifyUrl?: string; holdUntil?: Date; reason?: string | null } = {},
): { subject: string; html: string } {
  const t = T[lang];
  const subject = t[`${kind}_subject`]!;
  let body = para(
    esc(t[`${kind}_lead`]!).replace("{until}", extra.holdUntil ? esc(formatInstant(extra.holdUntil, lang)) : ""),
  );
  if (kind === "verify" && extra.verifyUrl) {
    body += `<p style="margin:20px 0;"><a href="${esc(extra.verifyUrl)}" style="display:inline-block;background:${C.crimson};color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:6px;font-size:15px;">${esc(t.verify_button!)}</a></p>`;
    body += `<p style="margin:0 0 12px;font-size:13px;color:${C.muted};">${esc(t.verify_note!)}</p>`;
  }
  if (extra.reason) body += para(`<strong>${esc(t.reason!)}:</strong> ${esc(extra.reason)}`);
  body += summaryHtml(s, lang);
  if (s.info && (kind === "held" || kind === "confirmed" || kind === "changed")) {
    body += `<p style="margin:16px 0 4px;font-size:13px;color:${C.muted};">${esc(t.info!)}</p>` +
      para(esc(s.info).replace(/\n/g, "<br>"));
  }
  return { subject: `${subject} – ${s.bookingNumber}`, html: page(subject, body) };
}

// Admin: one new request (sent the moment the guest clicks the link).
export function buildAdminNewRequestMail(
  s: LodgingEmailSummary,
  guestEmail: string,
  holdUntil: Date,
  detailUrl: string | null,
): { subject: string; html: string } {
  const title = "Nová žádost o ubytování";
  let body = para(
    `Host <strong>${esc(guestEmail)}</strong> žádá o ubytování. Místo je zarezervované do ` +
      `<strong>${esc(formatInstant(holdUntil, "cs"))}</strong>. Pokud do té doby žádost nepotvrdíte, propadne.`,
  );
  if (detailUrl) {
    body += `<p style="margin:16px 0;"><a href="${esc(detailUrl)}" style="display:inline-block;background:${C.crimson};color:#fff;text-decoration:none;font-weight:600;padding:10px 20px;border-radius:6px;font-size:14px;">Otevřít žádost</a></p>`;
  }
  body += summaryHtml(s, "cs");
  return { subject: `${title} – ${s.centerName} – ${s.bookingNumber}`, html: page(title, body) };
}

// Admin: the morning reminder of requests still waiting for a decision.
export function buildAdminDigestMail(
  centerName: string,
  pending: { bookingNumber: string; checkIn: string; checkOut: string; guests: number; holdUntil: Date }[],
  listUrl: string | null,
): { subject: string; html: string } {
  const title = "Nevyřízené žádosti o ubytování";
  const rows = pending
    .map(
      (p) =>
        `<li style="margin:0 0 6px;">${esc(p.bookingNumber)}: ${formatDay(p.checkIn, "cs")} – ${formatDay(p.checkOut, "cs")}, ` +
        `${p.guests} os., propadne ${esc(formatInstant(p.holdUntil, "cs"))}</li>`,
    )
    .join("");
  const n = pending.length;
  const noun = n === 1 ? "nevyřízenou žádost" : n >= 2 && n <= 4 ? "nevyřízené žádosti" : "nevyřízených žádostí";
  let body = para(`Centrum <strong>${esc(centerName)}</strong> má ${n} ${noun}:`);
  body += `<ul style="padding-left:20px;font-size:14px;color:${C.text};">${rows}</ul>`;
  if (listUrl) body += para(`<a href="${esc(listUrl)}" style="color:${C.crimson};">Otevřít žádosti</a>`);
  return { subject: `${title} – ${centerName}`, html: page(title, body) };
}

export async function sendLodgingMail(
  to: string | string[],
  mail: { subject: string; html: string },
): Promise<SendResult> {
  try {
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM;
    if (!apiKey || !from) return { sent: false, error: "RESEND_API_KEY / EMAIL_FROM not configured" };
    const { error } = await new Resend(apiKey).emails.send({ from, to, subject: mail.subject, html: mail.html });
    if (error) return { sent: false, error: error.message };
    return { sent: true };
  } catch (err) {
    return { sent: false, error: err instanceof Error ? err.message : String(err) };
  }
}
