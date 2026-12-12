import QRCode from "qrcode";
import { parseCzechAccount, spayd, spaydText } from "@/lib/utils/czechPayment";

// A payment QR code ("QR Platba") ready to show: the SVG plus the same facts in
// words. Null when the account is missing or not a valid Czech account, or when
// there is nothing to pay. Used by accommodation bookings and event registrations.
export type PaymentQr = { svg: string; account: string; amount: number; vs: string; message: string };

export async function buildPaymentQr(input: {
  account: string | null;
  amount: number;
  variableSymbol: string;
  message: string;
}): Promise<PaymentQr | null> {
  const account = input.account ? parseCzechAccount(input.account) : null;
  if (!account || input.amount <= 0 || !/\d/.test(input.variableSymbol)) return null;
  // Shown exactly as the code carries it (plain ASCII), so what the admin reads
  // beside the code is what the guest's bank will show.
  const message = spaydText(input.message);
  const code = spayd({ account, amount: input.amount, variableSymbol: input.variableSymbol, message });
  const svg = await QRCode.toString(code, { type: "svg", errorCorrectionLevel: "M", margin: 2 });
  return { svg, account: input.account!, amount: input.amount, vs: input.variableSymbol, message };
}
