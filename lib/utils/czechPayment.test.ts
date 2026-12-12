import { describe, it, expect } from "vitest";
import { czechIban, formatCzechAccount, parseCzechAccount, spayd } from "./czechPayment";

// The centre's account and the payment QR code a guest scans with a banking app.

describe("Czech accounts and the QR payment code", () => {
  it("accepts a valid account with or without a prefix, and refuses a mistyped digit", () => {
    expect(parseCzechAccount("19-2000145399/0800")).toEqual({ prefix: "19", number: "2000145399", bank: "0800" });
    expect(parseCzechAccount(" 2000145399 / 0800 ")).toEqual({ prefix: "", number: "2000145399", bank: "0800" });
    expect(parseCzechAccount("19-2000145398/0800")).toBeNull(); // last digit off: fails mod 11
    expect(parseCzechAccount("2000145399/080")).toBeNull();
    expect(parseCzechAccount("CZ65 0800 0000 1920 0014 5399")).toBeNull();
  });

  it("turns the account into its IBAN — the published example of Česká spořitelna", () => {
    expect(czechIban(parseCzechAccount("19-2000145399/0800")!)).toBe("CZ6508000000192000145399");
    expect(formatCzechAccount(parseCzechAccount("000019-2000145399/0800")!)).toBe("19-2000145399/0800");
  });

  it("builds the QR Platba string: IBAN, amount, crowns, variable symbol, a plain message", () => {
    const code = spayd({
      account: parseCzechAccount("19-2000145399/0800")!,
      amount: 2400,
      variableSymbol: "926000001",
      message: "Ubytování Těnovice * 926000001",
    });
    expect(code).toBe("SPD*1.0*ACC:CZ6508000000192000145399*AM:2400.00*CC:CZK*X-VS:926000001*MSG:Ubytovani Tenovice   926000001");
  });
});
