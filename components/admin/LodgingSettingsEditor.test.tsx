// @vitest-environment jsdom
//
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import cs from "@/locales/cs.json";
import LodgingSettingsEditor from "./LodgingSettingsEditor";
import type { LodgingSettingsView } from "@/modules/lodging/settings";

// The admin's set-up form, driven through the DOM: what it sends, and that a
// server refusal reaches the admin in words rather than as a code.

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const L = cs.admin.lodging;
const ME = "00000000-0000-0000-0000-000000000001";
const OTHER = "00000000-0000-0000-0000-000000000002";

function view(over: Partial<LodgingSettingsView> = {}): LodgingSettingsView {
  return {
    center: { id: "c1", name_cs: "Centrum", name_en: "Centre" },
    settings: { enabled: false, maxNights: 14, info_cs: "", info_en: "", paymentAccount: null },
    types: [
      {
        id: "dorm",
        name_cs: "Dormitory",
        name_en: "Dormitory",
        description_cs: null,
        description_en: null,
        sellMode: "PER_BED",
        quantity: 8,
        maxPersons: null,
        priceAdult: 300,
        priceChild: 150,
        isActive: true,
        occupancyPrices: [],
        hasBookings: true,
      },
    ],
    closures: [],
    admins: [
      { userId: ME, email: "me@example.invalid", receives: true },
      { userId: OTHER, email: "other@example.invalid", receives: true },
    ],
    meId: ME,
    canEditOthers: false,
    today: "2027-03-01",
    ...over,
  };
}

const fetchMock = vi.fn();

function mount(v = view()) {
  return render(
    <NextIntlClientProvider locale="cs" messages={cs}>
      <LodgingSettingsEditor view={v} />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const body = (i = 0) => JSON.parse(fetchMock.mock.calls[i]![1].body as string);

describe("LodgingSettingsEditor", () => {
  it("a new whole-unit type gets one price field per adult, and sends them all", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: L.types.add }));
    fireEvent.change(screen.getByLabelText(L.types.nameCs), { target: { value: "Chatka" } });
    fireEvent.change(screen.getByLabelText(L.types.nameEn), { target: { value: "Cabin" } });
    fireEvent.click(screen.getByLabelText(L.types.wholeUnit));
    fireEvent.change(screen.getByLabelText(L.types.quantityUnits), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText(L.types.maxPersons), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText(L.types.priceChildUnit), { target: { value: "200" } });

    const save = screen.getByRole("button", { name: cs.admin.common.save });
    // Three adult-price fields appear; until all are filled, nothing can be saved.
    expect(screen.getByLabelText("3 dospělí")).toBeTruthy();
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("1 dospělý"), { target: { value: "900" } });
    fireEvent.change(screen.getByLabelText("2 dospělí"), { target: { value: "1100" } });
    fireEvent.change(screen.getByLabelText("3 dospělí"), { target: { value: "1300" } });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(save);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/admin/lodging/centres/c1/types");
    expect(body()).toMatchObject({
      sellMode: "WHOLE_UNIT",
      quantity: 3,
      maxPersons: 3,
      priceAdult: null,
      priceChild: 200,
      occupancyPrices: [
        { adults: 1, pricePerNight: 900 },
        { adults: 2, pricePerNight: 1100 },
        { adults: 3, pricePerNight: 1300 },
      ],
    });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("a booked type cannot change how it is sold", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: cs.admin.common.edit }));
    expect((screen.getByLabelText(L.types.wholeUnit) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(L.types.modeLocked, { selector: "p" })).toBeTruthy();
  });

  it("a refusal names the nights in the way, in words", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ error: "capacity_in_use", nights: [{ night: "2027-03-10" }, { night: "2027-03-11" }] }),
    });
    mount();
    fireEvent.click(screen.getByRole("button", { name: L.types.deactivate }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("10. 3. 2027");
    expect(alert.textContent).toContain("11. 3. 2027");
    expect(alert.textContent).not.toContain("capacity_in_use");
  });

  it("switching on without a bookable type is explained", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 409, json: async () => ({ error: "no_bookable_type" }) });
    mount();
    fireEvent.click(screen.getByLabelText(new RegExp(L.settings.enabled)));
    fireEvent.click(screen.getByRole("button", { name: L.settings.save }));
    expect((await screen.findByRole("alert")).textContent).toBe(L.errors.no_bookable_type);
    expect(body()).toMatchObject({ enabled: true, maxNights: 14 });
    // The box shows what is stored (off), not what was asked for.
    expect((screen.getByLabelText(new RegExp(L.settings.enabled)) as HTMLInputElement).checked).toBe(false);
  });

  it("a closure sends the type, both nights and a partial count", async () => {
    mount();
    fireEvent.change(screen.getByLabelText(L.closures.what), { target: { value: "dorm" } });
    fireEvent.change(screen.getByLabelText(L.closures.quantityBeds), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: L.closures.add }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/admin/lodging/centres/c1/closures");
    expect(body()).toMatchObject({ unitTypeId: "dorm", firstNight: "2027-03-01", lastNight: "2027-03-01", quantity: 2 });
  });

  it("the whole centre has no partial count", () => {
    mount();
    expect(screen.queryByLabelText(L.closures.quantityBeds)).toBeNull();
    expect(screen.queryByLabelText(L.closures.quantityUnits)).toBeNull();
    expect(screen.getByText(L.closures.wholeCentreHint)).toBeTruthy();
  });

  it("an admin switches his own e-mails only; a colleague's box is locked", async () => {
    mount();
    // Each box is named with its admin's address, so a screen reader can tell them apart.
    const mine = screen.getByRole("checkbox", { name: `${L.notify.receives}: me@example.invalid` });
    const theirs = screen.getByRole("checkbox", { name: `${L.notify.receives}: other@example.invalid` });
    expect((theirs as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(mine);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(body()).toEqual({ userId: ME, receive: false });
  });
});
