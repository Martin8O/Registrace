// Czech bank accounts and the "QR Platba" payment code (SPAYD) — pure and
// client-safe. An account is written the Czech way, `[prefix-]number/bank`
// (e.g. 19-2000145399/0800); both parts carry the national mod-11 check, which
// catches a mistyped digit before a guest pays to the wrong account.

export type CzechAccount = { prefix: string; number: string; bank: string };

const PREFIX_WEIGHTS = [10, 5, 8, 4, 2, 1];
const NUMBER_WEIGHTS = [6, 3, 7, 9, 10, 5, 8, 4, 2, 1];

function mod11(digits: string, weights: number[]): boolean {
  const padded = digits.padStart(weights.length, "0");
  return weights.reduce((sum, w, i) => sum + w * Number(padded[i]), 0) % 11 === 0;
}

// The account in canonical form, or null when it is not a valid Czech account.
export function parseCzechAccount(input: string): CzechAccount | null {
  const m = /^\s*(?:(\d{1,6})\s*-\s*)?(\d{2,10})\s*\/\s*(\d{4})\s*$/.exec(input);
  if (!m) return null;
  const prefix = (m[1] ?? "").replace(/^0+/, "");
  const number = m[2]!.replace(/^0+/, "");
  if (!number || !/[1-9]/.test(number)) return null;
  if (prefix && !mod11(prefix, PREFIX_WEIGHTS)) return null;
  if (!mod11(number, NUMBER_WEIGHTS)) return null;
  return { prefix, number, bank: m[3]! };
}

export function formatCzechAccount(a: CzechAccount): string {
  return `${a.prefix ? `${a.prefix}-` : ""}${a.number}/${a.bank}`;
}

// The account as an IBAN (CZkk bbbb pppppp nnnnnnnnnn), which the payment code carries.
export function czechIban(a: CzechAccount): string {
  const bban = a.bank + a.prefix.padStart(6, "0") + a.number.padStart(10, "0");
  // ISO 13616: move "CZ00" to the end, letters as numbers (C=12, Z=35), mod 97.
  const numeric = `${bban}123500`;
  let rest = 0;
  for (const ch of numeric) rest = (rest * 10 + Number(ch)) % 97;
  return `CZ${String(98 - rest).padStart(2, "0")}${bban}`;
}

// A message the payment code can carry: plain ASCII (some banks mangle
// accents), no "*" (the field separator), at most 60 characters.
export function spaydText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/\*/g, " ")
    .trim()
    .slice(0, 60);
}

// The "QR Platba" string a Czech banking app reads: account, amount in CZK,
// variable symbol and a message. Amount in whole crowns (the app's money unit).
export function spayd(input: { account: CzechAccount; amount: number; variableSymbol: string; message: string }): string {
  const parts = [
    "SPD*1.0",
    `ACC:${czechIban(input.account)}`,
    `AM:${input.amount.toFixed(2)}`,
    "CC:CZK",
    `X-VS:${input.variableSymbol.replace(/\D/g, "").slice(0, 10)}`,
  ];
  const msg = spaydText(input.message);
  if (msg) parts.push(`MSG:${msg}`);
  return parts.join("*");
}
