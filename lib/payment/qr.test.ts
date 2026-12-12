import { describe, it, expect } from "vitest";
import { buildPaymentQr } from "./qr";

// The payment QR code an admin shows a guest: one for a booking or a registration.

describe("the payment QR code", () => {
  it("draws an SVG and states the same facts beside it, the message as the code carries it", async () => {
    const qr = await buildPaymentQr({ account: "19-2000145399/0800", amount: 1200, variableSymbol: "260020108", message: "Registrace Těnovice 260020108" });
    expect(qr).toMatchObject({ account: "19-2000145399/0800", amount: 1200, vs: "260020108", message: "Registrace Tenovice 260020108" });
    expect(qr!.svg.startsWith("<svg")).toBe(true);
  });

  it("is not made without a valid account, for nothing to pay, or without a number", async () => {
    const base = { account: "19-2000145399/0800", amount: 1200, variableSymbol: "260020108", message: "x" };
    expect(await buildPaymentQr({ ...base, account: null })).toBeNull();
    expect(await buildPaymentQr({ ...base, account: "19-2000145398/0800" })).toBeNull();
    expect(await buildPaymentQr({ ...base, amount: 0 })).toBeNull();
    expect(await buildPaymentQr({ ...base, variableSymbol: "" })).toBeNull();
  });
});
