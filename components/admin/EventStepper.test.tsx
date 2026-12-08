// @vitest-environment jsdom
//
// The admin event wizard. No click-through can cover it — opening it means
// signing in, and signing in means typing a password into a form — so what it
// does is pinned here instead.
//
// Two things are covered. The DESCRIPTION: the admin types it into a textarea, so
// it can hold line breaks and blank lines, and the public detail page now renders
// them as typed; the review step (step 6) is the last screen before publishing, so
// if it flattened the text it would be the one place the admin sees something
// other than the result.
//
// And PUBLISHING, which is a transition and not a state. Editing a published
// event's description asked "publish this event? it will become visible to the
// public" and then reported "event published" — about an event that had been
// public for days and whose visibility the edit did not touch.
//
// Messages come from the REAL locale file, so a missing key fails here instead of
// rendering as a raw key in front of an admin.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import cs from "@/locales/cs.json";
import EventStepper from "./EventStepper";
import { confirmLeave } from "@/lib/utils/unsavedGuard";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const F = cs.admin.eventForm;
const centers = [{ id: "c1", name_cs: "Těnovice", name_en: "Tenovice" }];

// What Martin actually typed into "Kolíňáci v Těnovicích": a lead-in line, a
// blank line, then three lines that only mean anything one under the other.
const DESCRIPTION = [
  "Při volbě ubytování zvolte:",
  "",
  "Dormitory -> Standard (200Kč / noc)",
  "Pokoj nebo chatka -> Nadbytek (300Kč / noc)",
  "Druhý nocležník v chatce/pokoji -> Standard (200 Kč / noc)",
].join("\n");

type Mode = {
  mode?: "create" | "edit";
  status?: EventFormStatus;
  canEditRelations?: boolean;
  canUnpublish?: boolean;
  readOnly?: boolean;
  // The signed-in admin the create page names as the draft's owner.
  owner?: string;
};
type EventFormStatus = "DRAFT" | "PUBLISHED" | "CLOSED" | "ARCHIVED";

function renderWizard(over: Mode = {}) {
  const isEdit = over.mode === "edit";
  return render(
    <NextIntlClientProvider locale="cs" messages={cs}>
      <EventStepper
        centers={centers}
        mode={over.mode ?? "create"}
        initial={isEdit ? { ...STORED, status: over.status ?? "DRAFT" } : undefined}
        editData={isEdit ? EDIT_DATA : undefined}
        canEditRelations={over.canEditRelations ?? false}
        canUnpublish={over.canUnpublish ?? true}
        readOnly={over.readOnly ?? false}
        draftOwnerId={isEdit ? undefined : (over.owner ?? "admin-1")}
      />
    </NextIntlClientProvider>,
  );
}

// A stored event, as the edit page hands it over. Only `status` varies per test —
// everything about publishing keys off the STORED status, never the dropdown.
const STORED = {
  centerId: "c1",
  title_cs: "Kolíňáci v Těnovicích",
  title_en: "Kolinaci",
  description_cs: "",
  description_en: "",
  contactName: "Martin",
  contactPhone: "",
  contactEmail: "martin@example.cz",
  startDate: "2026-09-18",
  endDate: "2026-09-20",
};

const EDIT_DATA = {
  id: "e1",
  dates: [],
  meals: [],
  pricingRules: [],
  mealPricingRules: [],
  participationPricingTypes: ["STANDARD"],
  mealPricingTypes: ["STANDARD"],
};

const textareaFor = (name: string) =>
  document.querySelector<HTMLTextAreaElement>(`textarea[name="${name}"]`);

const goToStep = (label: string) => {
  const tab = [...document.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(label),
  );
  fireEvent.click(tab!);
};

/** The value cell of the review row labelled `label`. */
const previewValue = (label: string): HTMLElement | null => {
  const cell = [...document.querySelectorAll("span")].find(
    (s) => s.textContent?.trim() === label,
  );
  return (cell?.nextElementSibling as HTMLElement) ?? null;
};

beforeEach(() => {
  // The save posts to the API; these tests are about which dialog appears, not
  // about the request, so it always succeeds.
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ id: "e1" }) }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // A create-mode test that types leaves a stored draft the next one would restore.
  window.localStorage.clear();
});

describe("the description field", () => {
  it("is a textarea tall enough to show that it takes paragraphs", () => {
    renderWizard();
    // A 2-row box invited a one-liner; the public page renders whatever breaks
    // are typed, so the box has to look like somewhere breaks belong.
    expect(textareaFor("description_cs")?.rows).toBeGreaterThanOrEqual(5);
    expect(textareaFor("description_en")?.rows).toBeGreaterThanOrEqual(5);
  });

  it("keeps every line break the admin typed in its own value", () => {
    renderWizard();
    fireEvent.change(textareaFor("description_cs")!, { target: { value: DESCRIPTION } });
    expect(textareaFor("description_cs")!.value).toBe(DESCRIPTION);
  });
});

describe("the review step, the last screen before publishing", () => {
  it("carries the description through with its blank line intact", () => {
    renderWizard();
    fireEvent.change(textareaFor("description_cs")!, { target: { value: DESCRIPTION } });
    goToStep(F.steps.preview);

    const value = previewValue(F.fields.description_cs);
    expect(value).toBeTruthy();
    // Not a substring check: the whole string, breaks and blank line included.
    // Anything that flattened or trimmed it would fail here.
    expect(value!.textContent).toBe(DESCRIPTION);
    expect(value!.textContent!.split("\n")).toHaveLength(5);
  });

  // jsdom applies no Tailwind, so the class is the only thing this environment
  // can see of the rendering rule. It is asserted deliberately: `pre-line` is
  // exactly what makes the breaks above visible rather than collapsed, and
  // `pre-wrap` would be wrong (it would also preserve pasted indentation). What
  // it LOOKS like was verified in the browser; this pins that the rule is there.
  it("renders that value under the rule that makes the breaks visible", () => {
    renderWizard();
    fireEvent.change(textareaFor("description_cs")!, { target: { value: DESCRIPTION } });
    goToStep(F.steps.preview);

    const cls = previewValue(F.fields.description_cs)!.className;
    expect(cls).toContain("whitespace-pre-line");
    expect(cls).not.toContain("whitespace-pre-wrap");
  });

  it("still shows a dash where nothing was typed", () => {
    renderWizard();
    goToStep(F.steps.preview);
    expect(previewValue(F.fields.description_en)!.textContent).toBe("—");
  });
});

// ─── Publishing is a transition, not a state ─────────────────────────────────
// Reported from production: editing the description of an already-published
// event opened "Publish event? The event will be set to published and visible to
// the public" and, after saving, "Event published — it is now visible to the
// public". The event had been public for days and the edit changed nothing about
// that. Both messages were keyed on the FINAL status rather than on whether the
// save actually made the event public.

const buttonNamed = (label: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);

const dialogShows = (text: string) =>
  [...document.querySelectorAll("h2")].some((h) => h.textContent?.includes(text));

describe("saving an event that is ALREADY published", () => {
  const save = () => {
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveChanges)!);
  };

  it("does not ask permission to publish something already public", () => {
    renderWizard({ mode: "edit", status: "PUBLISHED" });
    save();
    expect(dialogShows(F.publishConfirmTitle)).toBe(false);
  });

  it("reports it as saved, not as newly published", async () => {
    renderWizard({ mode: "edit", status: "PUBLISHED" });
    save();
    await waitFor(() => expect(dialogShows(F.success.savedTitle)).toBe(true));
    expect(dialogShows(F.success.publishedTitle)).toBe(false);
  });

  // The two buttons differ only in that "save and publish" FORCES published —
  // on a public event that is either a no-op or, worse, silently undoes a status
  // the admin just moved to closed on the previous step.
  it("offers one honest button instead of two", () => {
    renderWizard({ mode: "edit", status: "PUBLISHED" });
    goToStep(F.steps.save);
    expect(buttonNamed(F.saveChanges)).toBeTruthy();
    expect(buttonNamed(F.saveAndPublish)).toBeFalsy();
    expect(buttonNamed(F.save)).toBeFalsy();
  });
});

describe("saving an event that is about to BECOME public", () => {
  it("still confirms when a draft is published from the wizard", () => {
    renderWizard({ mode: "edit", status: "DRAFT" });
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveAndPublish)!);
    expect(dialogShows(F.publishConfirmTitle)).toBe(true);
  });

  // A closed event going back to PUBLISHED IS becoming visible again, so it is
  // a transition like any other — "already published" must mean exactly that.
  it("still confirms when a closed event is published again", () => {
    renderWizard({ mode: "edit", status: "CLOSED" });
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveAndPublish)!);
    expect(dialogShows(F.publishConfirmTitle)).toBe(true);
  });

  it("still confirms on a brand-new event", () => {
    renderWizard();
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveAndPublish)!);
    expect(dialogShows(F.publishConfirmTitle)).toBe(true);
  });

  it("saves a draft as a draft with no confirmation at all", () => {
    renderWizard({ mode: "edit", status: "DRAFT" });
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.save)!);
    expect(dialogShows(F.publishConfirmTitle)).toBe(false);
  });
});

// Back to draft would hide a live event from everyone holding its link, so once
// anyone has registered the server refuses it — and the wizard stops offering it.
describe("the status dropdown on a live event", () => {
  const statusOptions = () => {
    goToStep(F.steps.settings);
    const select = document.querySelector<HTMLSelectElement>('select[name="status"]');
    return [...select!.options].map((o) => o.textContent);
  };

  it("does not offer Draft once people have registered", () => {
    renderWizard({ mode: "edit", status: "PUBLISHED", canUnpublish: false });
    expect(statusOptions()).not.toContain(cs.admin.eventStatus.DRAFT);
    expect(statusOptions()).toContain(cs.admin.eventStatus.PUBLISHED);
  });

  it("still offers Draft while nobody has registered", () => {
    renderWizard({ mode: "edit", status: "PUBLISHED" });
    expect(statusOptions()).toContain(cs.admin.eventStatus.DRAFT);
  });
});

describe("when the server refuses the save", () => {
  it.each([
    ["event_ended", F.errors.eventEnded],
    ["unpublish_refused", F.errors.unpublishRefused],
  ])("words the %s refusal instead of a generic failure", async (code, message) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({ error: code }) }),
    );
    renderWizard({ mode: "edit", status: "PUBLISHED" });
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveChanges)!);
    await waitFor(() => expect(document.body.textContent).toContain(message));
    expect(document.body.textContent).not.toContain(F.errors.submitFailed);
  });

  it("a locked event's save leaves the status out unless the admin changed it", async () => {
    // The form holds the status from when the page was opened. Echoing it back
    // would undo another admin's hand-close made in the meantime.
    const sent = () => JSON.parse((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.at(-1)![1].body);
    renderWizard({ mode: "edit", status: "PUBLISHED" });
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveChanges)!);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(sent()).not.toHaveProperty("status");
    expect(sent().title_cs).toBe("Kolíňáci v Těnovicích");
    cleanup();

    renderWizard({ mode: "edit", status: "PUBLISHED" });
    goToStep(F.steps.settings);
    fireEvent.change(document.querySelector<HTMLSelectElement>('select[name="status"]')!, { target: { value: "CLOSED" } });
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveChanges)!);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(sent().status).toBe("CLOSED");
  });

  it("says the data is wrong when the server's schema refuses it — not 'try again'", async () => {
    // 400 is what app/api/_lib/http.ts answers for a payload the schema refuses.
    // The wizard used to look for 422, which the server never sends, so this
    // case fell through to "saving failed, please try again" — advice that
    // cannot help, since the same data fails the same way every time.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: "Validation failed" }) }),
    );
    renderWizard({ mode: "edit", status: "PUBLISHED" });
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveChanges)!);
    await waitFor(() => expect(document.body.textContent).toContain(F.validationError));
    expect(document.body.textContent).not.toContain(F.errors.submitFailed);
  });
});

// An event that is over cannot be saved (the server answers 409 event_ended), so
// it gets no wizard — but it must stay READABLE: this is the only admin screen
// that shows an event's price list, meal days and settings, and the people
// settling payments after the event need exactly those. It used to be one
// sentence and a link, under a tooltip promising "view only".
describe("an event that is over, opened read-only", () => {
  it("shows the whole review and offers nothing that could be saved or stepped through", () => {
    renderWizard({ mode: "edit", status: "CLOSED", readOnly: true, canUnpublish: false });

    // The stored event is on the screen without a single click…
    expect(previewValue(F.fields.title_cs)?.textContent).toBe("Kolíňáci v Těnovicích");
    expect(previewValue(F.fields.startDate)?.textContent).toBe("18. 9. 2026");
    expect(previewValue(F.fields.contactEmail)?.textContent).toBe("martin@example.cz");
    expect(document.body.textContent).toContain(F.preview.pricing);
    expect(document.body.textContent).toContain(F.preview.settings);

    // …and there is no step to go to, no field to type into, nothing to save.
    expect(document.querySelectorAll("button")).toHaveLength(0);
    expect(document.querySelectorAll("input:not([type=hidden]), textarea, select")).toHaveLength(0);
    expect(document.body.textContent).not.toContain(F.preview.intro);
  });

  it("prints the STORED price list — a cell the event never priced is 0, not the catalogue default", () => {
    // EDIT_DATA stores no price row at all. The wizard's state used to start from
    // the catalogue defaults (15+ standard 200 a day, 150 a night; lunch at the
    // default price) whatever the event stored, so this screen — now the reference
    // for settling payments — printed prices the engine never charged.
    renderWizard({ mode: "edit", status: "CLOSED", readOnly: true });
    const adultStandard = `${cs.admin.age.AGE_15_PLUS} · ${cs.admin.pricingType.STANDARD}`;
    const rows = [...document.querySelectorAll("span")].filter((s) => s.textContent?.trim() === adultStandard);
    expect(rows).toHaveLength(2); // the stay row and the meal row
    for (const row of rows) {
      const numbers = row.nextElementSibling!.textContent!.match(/\d+/g) ?? [];
      expect(numbers.length).toBeGreaterThan(0);
      expect(numbers.every((n) => n === "0")).toBe(true);
    }
  });

  it("does not write its step into the address bar", () => {
    const replaceState = vi.spyOn(window.history, "replaceState");
    renderWizard({ mode: "edit", status: "ARCHIVED", readOnly: true });
    expect(replaceState).not.toHaveBeenCalled();
    replaceState.mockRestore();
  });
});

// A first publish once ended with no confirmation, no message and an empty form:
// the request never reached the database, and nothing on screen said why. These
// pin the three things that would have kept the work and explained the failure.
describe("a save that does not go through", () => {
  it("explains a refusal on the step the wizard jumps to, not only on the last one", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 403, json: async () => ({}) }));
    renderWizard({ mode: "edit", status: "PUBLISHED" });
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveChanges)!);
    await waitFor(() => expect(document.body.textContent).toContain(F.errors.forbidden));
    // Landed on step 1 (its description textarea is rendered), message still visible.
    expect(textareaFor("description_cs")).toBeTruthy();
  });

  it("says the sign-in expired and keeps what was typed", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) }));
    renderWizard({ mode: "edit", status: "PUBLISHED" });
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveChanges)!);
    await waitFor(() => expect(document.body.textContent).toContain(F.errors.sessionExpired));
    goToStep(F.steps.basic);
    expect(document.querySelector<HTMLInputElement>('input[name="title_cs"]')!.value).toBe("Kolíňáci v Těnovicích");
  });
});

describe("the contact phone", () => {
  it("is refused as soon as the field is left when it is not a number", async () => {
    renderWizard();
    const phone = document.querySelector<HTMLInputElement>('input[name="contactPhone"]')!;
    fireEvent.change(phone, { target: { value: "vladikuv telefon" } });
    fireEvent.blur(phone);
    await waitFor(() => expect(document.body.textContent).toContain(F.errors.phone));
    fireEvent.change(phone, { target: { value: "+420 724 051 765" } });
    await waitFor(() => expect(document.body.textContent).not.toContain(F.errors.phone));
  });
});

describe("a new event's unsaved work", () => {
  const titleInput = () => document.querySelector<HTMLInputElement>('input[name="title_cs"]')!;

  it("comes back when the wizard is opened again", async () => {
    renderWizard();
    fireEvent.change(titleInput(), { target: { value: "Letní kurz" } });
    await waitFor(() => expect(window.localStorage.length).toBe(1));
    cleanup();

    renderWizard();
    await waitFor(() => expect(titleInput().value).toBe("Letní kurz"));
    expect(document.body.textContent).toContain(F.draftDiscard);
  });

  it("can be thrown away to start afresh", async () => {
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    renderWizard();
    fireEvent.change(titleInput(), { target: { value: "Letní kurz" } });
    await waitFor(() => expect(window.localStorage.length).toBe(1));
    cleanup();

    renderWizard();
    await waitFor(() => expect(titleInput().value).toBe("Letní kurz"));
    fireEvent.click(buttonNamed(F.draftDiscard)!);
    await waitFor(() => expect(titleInput().value).toBe(""));
    expect(window.localStorage.length).toBe(0);
    expect(document.body.textContent).not.toContain(F.draftDiscard);
  });

  // Left behind, the saved event would reopen under "Nová akce" and one more save
  // would create it twice.
  it("is gone once the event is saved, and leaving no longer asks", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 201, json: async () => ({ id: "e9" }) }));
    renderWizard();
    fireEvent.change(titleInput(), { target: { value: "Letní kurz" } });
    await waitFor(() => expect(window.localStorage.length).toBe(1));
    // Unsaved work: the guard is armed (and the admin answers "stay").
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(false));
    expect(confirmLeave()).toBe(false);
    const set = (name: string, value: string) =>
      fireEvent.change(document.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`)!, { target: { value } });
    set("centerId", "c1");
    set("title_en", "Summer course");
    goToStep(F.steps.schedule);
    set("startDate", "2099-07-10");
    set("endDate", "2099-07-12");
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.save)!);
    await waitFor(() => expect(dialogShows(F.success.savedTitle)).toBe(true));
    expect(window.localStorage.length).toBe(0);
    // The guard is released by an effect that runs just after the dialog is on
    // screen, so it is waited for rather than read in the same tick.
    await waitFor(() => expect(confirmLeave()).toBe(true));
  });

  // A session can end without the logout button (it expires, or an invite link
  // signs the browser in as someone else); the next admin there must not open
  // the previous one's event and contact details.
  it("is not brought back for another admin on the same browser", async () => {
    renderWizard({ owner: "admin-1" });
    fireEvent.change(titleInput(), { target: { value: "Letní kurz" } });
    await waitFor(() => expect(window.localStorage.length).toBe(1));
    cleanup();

    renderWizard({ owner: "admin-2" });
    await waitFor(() => expect(window.localStorage.length).toBe(0));
    expect(titleInput().value).toBe("");
    expect(document.body.textContent).not.toContain(F.draftDiscard);
  });

  it("from before drafts named their author is dropped, not restored", async () => {
    window.localStorage.setItem(
      "registrace:new-event-draft:v1",
      JSON.stringify({ savedAt: "2026-11-01T10:00:00.000Z", step: 0, data: "{}" }),
    );
    renderWizard();
    await waitFor(() => expect(window.localStorage.length).toBe(0));
    expect(titleInput().value).toBe("");
  });

  // Rendered as it was, a draft of an unknown shape crashed "Nová akce" on every
  // visit, with the button that discards it inside the crashed screen.
  it("of a shape this wizard does not know is discarded and the wizard still opens", async () => {
    window.localStorage.setItem(
      "registrace:new-event-draft:v2",
      JSON.stringify({
        ownerId: "admin-1",
        savedAt: "2026-11-01T10:00:00.000Z",
        step: 2,
        data: JSON.stringify({ values: { title_cs: "Stará" }, pricingRules: {} }),
      }),
    );
    renderWizard();
    await waitFor(() => expect(window.localStorage.length).toBe(0));
    expect(titleInput().value).toBe("");
    expect(document.body.textContent).not.toContain(F.draftDiscard);
  });

  // A form field present in the draft must be of the kind the form starts it
  // as: an object where a text is expected crashes the review step.
  it("with a form field of another kind is discarded too", async () => {
    renderWizard();
    fireEvent.change(titleInput(), { target: { value: "Letní kurz" } });
    await waitFor(() => expect(window.localStorage.length).toBe(1));
    cleanup();
    const key = "registrace:new-event-draft:v2";
    const draft = JSON.parse(window.localStorage.getItem(key)!);
    const data = JSON.parse(draft.data);
    data.values.contactPhone = { number: "724051765" };
    window.localStorage.setItem(key, JSON.stringify({ ...draft, data: JSON.stringify(data) }));

    renderWizard();
    await waitFor(() => expect(window.localStorage.length).toBe(0));
    expect(titleInput().value).toBe("");
  });

  it("keeps the last words typed when the wizard closes at once", async () => {
    renderWizard();
    fireEvent.change(titleInput(), { target: { value: "Letní kurz" } });
    cleanup();
    expect(window.localStorage.length).toBe(1);

    renderWizard();
    await waitFor(() => expect(titleInput().value).toBe("Letní kurz"));
  });

  it("leaves nothing to ask about on a wizard nobody has touched", () => {
    renderWizard();
    expect(confirmLeave()).toBe(true);
    expect(window.localStorage.length).toBe(0);
  });

  it("is not kept for an existing event — that one is on the server", async () => {
    renderWizard({ mode: "edit", status: "DRAFT" });
    fireEvent.change(titleInput(), { target: { value: "Jiný název" } });
    await new Promise((r) => setTimeout(r, 400));
    expect(window.localStorage.length).toBe(0);
  });
});

// "Save and publish" sets the status before it asks. Saying no to the question
// must put the admin's own choice back — otherwise the next plain save (and the
// stored draft) would carry a publish they declined.
describe("declining the publish question", () => {
  it("puts back the status the admin had chosen", () => {
    renderWizard({ mode: "edit", status: "DRAFT" });
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveAndPublish)!);
    expect(dialogShows(F.publishConfirmTitle)).toBe(true);
    // The dialog's own "Zpět" — the step navigation has one with the same label.
    const back = [...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === F.publishCancel);
    fireEvent.click(back.at(-1)!);
    goToStep(F.steps.settings);
    expect(document.querySelector<HTMLSelectElement>('select[name="status"]')!.value).toBe("DRAFT");
  });

  // Stopped before the question is asked, there is nothing to decline.
  it("is never reached when the start date is past, and the status stays as chosen", () => {
    renderWizard();
    goToStep(F.steps.schedule);
    fireEvent.change(document.querySelector<HTMLInputElement>('input[name="startDate"]')!, {
      target: { value: "2000-01-01" },
    });
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveAndPublish)!);
    expect(dialogShows(F.publishConfirmTitle)).toBe(false);
    goToStep(F.steps.settings);
    expect(document.querySelector<HTMLSelectElement>('select[name="status"]')!.value).toBe("DRAFT");
  });
});

// A toddler's meal prefilled at the adult catalogue price was easy to overlook
// and bill; the 0–3 rows of a new event's meal price list start at 0.
describe("a new event's meal price list", () => {
  it("starts ages 0–3 at 0 and everyone else at the catalogue price", () => {
    renderWizard();
    goToStep(F.steps.meals);
    const prices = [...document.querySelector("section")!.querySelectorAll<HTMLInputElement>('input[type="number"]')].map((e) => Number(e.value));
    // 4 ages × 3 tiers, breakfast / lunch / dinner each, ages in order 0–3 first.
    expect(prices.slice(0, 9)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(prices.slice(9, 12)).toEqual([80, 120, 120]);
    expect(prices.slice(27, 30)).toEqual([80, 120, 120]);
  });
});

// A live event once carried a supported day rate of 30 with a 100 evening
// arrival discount, by mistake. It stays allowed, but it is pointed out.
describe("a discount larger than the day rate", () => {
  const pricingInputs = () => [...document.querySelector("section")!.querySelectorAll<HTMLInputElement>('input[type="number"]')];
  const warning = () => document.body.textContent?.includes("než denní sazba (") ?? false;

  it("is pointed out on the pricing step and again before saving", async () => {
    renderWizard();
    goToStep(F.steps.pricing);
    expect(warning()).toBe(false);
    // 15+ standard: daily rate is the first of its six fields (after 3 child ages × 3 tiers × 2).
    const [daily] = pricingInputs().slice(18, 24);
    fireEvent.change(daily!, { target: { value: "60" } }); // only the evening discount, 80
    await waitFor(() => expect(warning()).toBe(true));
    expect(document.body.textContent).toContain("tato sleva je vyšší než denní sazba (60 Kč)");
    fireEvent.change(daily!, { target: { value: "40" } }); // afternoon 50, evening 80, departure 50
    await waitFor(() =>
      expect(document.body.textContent).toContain("tyto slevy jsou vyšší než denní sazba (40 Kč)"),
    );
    goToStep(F.steps.save);
    expect(document.body.textContent).toContain("Pozor: u řádků");
  });

  it("says nothing for the catalogue prices", () => {
    renderWizard();
    goToStep(F.steps.save);
    expect(document.body.textContent).not.toContain("Pozor: u řádků");
  });
});

// ─── Meal deadline modes (M63a) ───────────────────────────────────────────────
describe("the meal deadline, three ways", () => {
  const sent = () => JSON.parse((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.at(-1)![1].body);
  const modeRadio = (mode: string) =>
    document.querySelector<HTMLInputElement>(`input[name="mealDeadlineMode"][value="${mode}"]`)!;
  // One day's half of the PER_DAY deadline fields, in calendar order.
  const perDayInputs = (part: "date" | "time") => [
    ...document.querySelectorAll<HTMLInputElement>(`input[name^="perDayDeadline."][name$=".${part}"]`),
  ];
  const STORED_DAYS = [
    { id: "d1", date: "2026-09-18", label_cs: "Pátek 18.9.", label_en: "Fri", sortOrder: 1, mealDeadline: null },
    { id: "d2", date: "2026-09-19", label_cs: "Sobota 19.9.", label_en: "Sat", sortOrder: 2, mealDeadline: "2026-09-18T12:00:00.000Z" },
    { id: "d3", date: "2026-09-20", label_cs: "Neděle 20.9.", label_en: "Sun", sortOrder: 3, mealDeadline: null },
  ];
  const renderLocked = (initial: Record<string, unknown>) =>
    render(
      <NextIntlClientProvider locale="cs" messages={cs}>
        <EventStepper
          centers={centers}
          mode="edit"
          initial={{ ...STORED, status: "PUBLISHED", ...initial }}
          editData={{ ...EDIT_DATA, dates: STORED_DAYS }}
          canEditRelations={false}
          canUnpublish={false}
        />
      </NextIntlClientProvider>,
    );

  it("prefills each day from a stored PER_DAY event and sends only the days that have one", async () => {
    renderLocked({ mealDeadlineMode: "PER_DAY" });
    goToStep(F.steps.settings);
    expect(modeRadio("PER_DAY").checked).toBe(true);
    const dates = perDayInputs("date");
    expect(dates.map((i) => i.value)).toEqual(["", "18. 9. 2026", ""]);
    expect(perDayInputs("time").map((i) => i.value)).toEqual(["", "14:00", ""]);
    fireEvent.change(dates[2]!, { target: { value: "19. 9. 2026" } });
    fireEvent.change(perDayInputs("time")[2]!, { target: { value: "18:30" } });
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveChanges)!);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(sent()).toMatchObject({
      mealDeadlineMode: "PER_DAY",
      mealRegistrationDeadline: "",
      mealDeadlinesPerDay: [
        { date: "2026-09-19", deadline: "2026-09-18T14:00" },
        { date: "2026-09-20", deadline: "2026-09-19T18:30" },
      ],
    });
  });

  it("refuses a day's deadline after that day on its own step, before sending", async () => {
    renderLocked({ mealDeadlineMode: "PER_DAY" });
    goToStep(F.steps.settings);
    fireEvent.change(perDayInputs("date")[0]!, { target: { value: "19.9.2026" } });
    fireEvent.change(perDayInputs("time")[0]!, { target: { value: "10:00" } });
    expect(document.body.textContent).toContain(F.errors.mealDeadlinePerDay);
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveChanges)!);
    await waitFor(() => expect(modeRadio("PER_DAY")).toBeTruthy());
    expect(fetch).not.toHaveBeenCalled();
  });

  it("RELATIVE: shows what it means on the calendar and sends its two values", async () => {
    renderLocked({ mealDeadlineMode: "SINGLE" });
    goToStep(F.steps.settings);
    fireEvent.click(modeRadio("RELATIVE"));
    fireEvent.change(document.querySelector('input[name="mealDeadlineDaysBefore"]')!, { target: { value: "2" } });
    fireEvent.change(document.querySelector('input[name="mealDeadlineTime"]')!, { target: { value: "14:00" } });
    await waitFor(() =>
      expect(document.body.textContent).toContain("Například jídla na den Pátek 18.9. půjde objednat do 16. 9. 2026 14:00"),
    );
    goToStep(F.steps.preview);
    expect(previewValue(F.fields.mealRegistrationDeadline)!.textContent).toBe("2 dny před každým dnem v 14:00");
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveChanges)!);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(sent()).toMatchObject({ mealDeadlineMode: "RELATIVE", mealDeadlineDaysBefore: 2, mealDeadlineTime: "14:00" });
    expect(sent().mealDeadlinesPerDay).toBeUndefined();
  });

  it("a bad number left in the hidden 'days before' field does not block another mode's save", async () => {
    renderLocked({ mealDeadlineMode: "SINGLE" });
    goToStep(F.steps.settings);
    fireEvent.click(modeRadio("RELATIVE"));
    fireEvent.change(document.querySelector('input[name="mealDeadlineDaysBefore"]')!, { target: { value: "9" } });
    fireEvent.click(modeRadio("SINGLE"));
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveChanges)!);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(sent()).toMatchObject({ mealDeadlineMode: "SINGLE" });
  });

  it("a stored new-event draft from before the modes existed still comes back", async () => {
    // The shape the wizard wrote until M63a: no per-day map, no mode in values.
    renderWizard();
    fireEvent.change(document.querySelector('input[name="title_cs"]')!, { target: { value: "Starý koncept" } });
    await waitFor(() => expect(window.localStorage.length).toBe(1));
    const key = window.localStorage.key(0)!;
    const draft = JSON.parse(window.localStorage.getItem(key)!);
    const data = JSON.parse(draft.data);
    delete data.perDayDeadlines;
    delete data.values.mealDeadlineMode;
    delete data.values.mealDeadlineDaysBefore;
    delete data.values.mealDeadlineTime;
    window.localStorage.setItem(key, JSON.stringify({ ...draft, data: JSON.stringify(data) }));
    cleanup();

    renderWizard();
    await waitFor(() =>
      expect(document.querySelector<HTMLInputElement>('input[name="title_cs"]')!.value).toBe("Starý koncept"),
    );
    goToStep(F.steps.settings);
    expect(modeRadio("SINGLE").checked).toBe(true);
  });
});

// ─── Kitchen-help offer (M63b) ────────────────────────────────────────────────
describe("the kitchen-help offer switch", () => {
  const sent = () => JSON.parse((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.at(-1)![1].body);
  const box = () => document.querySelector<HTMLInputElement>('input[name="mealHelpOffer"]')!;

  it("can be switched on for a live event, whose meals are locked, and is sent", async () => {
    renderWizard({ mode: "edit", status: "PUBLISHED" });
    goToStep(F.steps.meals);
    expect(box().checked).toBe(false);
    fireEvent.click(box());
    goToStep(F.steps.preview);
    expect(previewValue(F.fields.mealHelpOffer)!.textContent).toBe(F.preview.yes);
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveChanges)!);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(sent().mealHelpOffer).toBe(true);
  });
});

// ─── Door PINs (M63c) ─────────────────────────────────────────────────────────
describe("the door PINs", () => {
  const sent = () => JSON.parse((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.at(-1)![1].body);
  const DAYS = [
    { id: "d1", date: "2026-09-18", label_cs: "Pátek 18.9.", label_en: "Fri", sortOrder: 1, mealDeadline: null },
    { id: "d2", date: "2026-09-19", label_cs: "Sobota 19.9.", label_en: "Sat", sortOrder: 2, mealDeadline: null },
    { id: "d3", date: "2026-09-20", label_cs: "Neděle 20.9.", label_en: "Sun", sortOrder: 3, mealDeadline: null },
  ];
  const renderPins = (doorPins: Record<string, string>, enabled = true) =>
    render(
      <NextIntlClientProvider locale="cs" messages={cs}>
        <EventStepper
          centers={centers}
          mode="edit"
          initial={{ ...STORED, status: "PUBLISHED", doorPinEnabled: enabled }}
          editData={{ ...EDIT_DATA, dates: DAYS, doorPins }}
          canEditRelations={false}
          canUnpublish={false}
        />
      </NextIntlClientProvider>,
    );
  const tick = (row: number, day: string) => screen_byTestId(`door-pin-${row}-${day}`);
  const screen_byTestId = (id: string) => document.querySelector<HTMLInputElement>(`[data-testid="${id}"]`)!;

  it("opens with one row per stored PIN, its days ticked, and a day of one row closed to the others", () => {
    renderPins({ "2026-09-18": "1111", "2026-09-19": "2222", "2026-09-20": "2222" });
    goToStep(F.steps.settings);
    expect([...document.querySelectorAll<HTMLInputElement>(`input[aria-label="${F.settings.doorPinLabel}"]`)].map((i) => i.value)).toEqual(["1111", "2222"]);
    expect(tick(0, "2026-09-18").checked).toBe(true);
    expect(tick(1, "2026-09-18").disabled).toBe(true);
    expect(tick(1, "2026-09-20").checked).toBe(true);
  });

  it("a new PIN for the rest of the week is sent per day, the review lists it", async () => {
    renderPins({ "2026-09-18": "1111", "2026-09-19": "1111", "2026-09-20": "1111" });
    goToStep(F.steps.settings);
    fireEvent.click(tick(0, "2026-09-20"));
    fireEvent.click(buttonNamed(F.settings.doorPinAdd)!);
    const inputs = [...document.querySelectorAll<HTMLInputElement>(`input[aria-label="${F.settings.doorPinLabel}"]`)];
    fireEvent.change(inputs[1]!, { target: { value: "2222" } });
    fireEvent.click(tick(1, "2026-09-20"));
    goToStep(F.steps.preview);
    expect(previewValue(F.preview.doorPins)!.textContent).toBe("1111: Pátek 18.9., Sobota 19.9.\n2222: Neděle 20.9.");
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveChanges)!);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(sent()).toMatchObject({
      doorPinEnabled: true,
      doorPinsPerDay: [
        { date: "2026-09-18", pin: "1111" },
        { date: "2026-09-19", pin: "1111" },
        { date: "2026-09-20", pin: "2222" },
      ],
    });
  });

  it("days ticked without a PIN stop the save on its step", async () => {
    renderPins({});
    goToStep(F.steps.settings);
    fireEvent.click(buttonNamed(F.settings.doorPinFirst)!);
    fireEvent.click(tick(0, "2026-09-18"));
    expect(document.body.textContent).toContain(F.errors.doorPin);
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveChanges)!);
    await new Promise((r) => setTimeout(r, 50));
    expect(fetch).not.toHaveBeenCalled();
  });

  it("an unfinished row does not block the save once the PINs are switched off", async () => {
    renderPins({});
    goToStep(F.steps.settings);
    fireEvent.click(buttonNamed(F.settings.doorPinFirst)!);
    fireEvent.click(tick(0, "2026-09-18"));
    fireEvent.click(document.querySelector<HTMLInputElement>('input[name="doorPinEnabled"]')!);
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.saveChanges)!);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(sent()).toMatchObject({ doorPinEnabled: false, doorPinsPerDay: [] });
  });

  it("a new-event draft from before PINs existed still comes back", async () => {
    renderWizard();
    fireEvent.change(document.querySelector('input[name="title_cs"]')!, { target: { value: "Koncept bez PINů" } });
    await waitFor(() => expect(window.localStorage.length).toBe(1));
    const key = window.localStorage.key(0)!;
    const draft = JSON.parse(window.localStorage.getItem(key)!);
    const data = JSON.parse(draft.data);
    delete data.doorPinRows;
    delete data.values.doorPinEnabled;
    window.localStorage.setItem(key, JSON.stringify({ ...draft, data: JSON.stringify(data) }));
    cleanup();
    renderWizard();
    await waitFor(() =>
      expect(document.querySelector<HTMLInputElement>('input[name="title_cs"]')!.value).toBe("Koncept bez PINů"),
    );
  });
});

// M64: what an event charges — a day rate and/or its programme sessions.
describe("the day rate and programme switches", () => {
  const P = F.pricing;
  const sent = () => JSON.parse((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.at(-1)![1].body);
  const set = (name: string, value: string) =>
    fireEvent.change(document.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`)!, { target: { value } });
  const switchBox = (name: "dailyRateEnabled" | "programEnabled") =>
    document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  const sessionBox = (part: string, dayIndex: number) =>
    [...document.querySelectorAll<HTMLLabelElement>("label")]
      .filter((l) => l.textContent?.trim() === P.programParts[part as keyof typeof P.programParts])
      .map((l) => l.querySelector<HTMLInputElement>('input[type="checkbox"]')!)[dayIndex]!;
  const priceInputs = () =>
    [...document.querySelectorAll<HTMLInputElement>('input[aria-label^="Cena – "]')];

  function newEventOnPricing() {
    renderWizard();
    set("centerId", "c1");
    set("title_cs", "Letní kurz");
    set("title_en", "Summer course");
    goToStep(F.steps.schedule);
    set("startDate", "2099-07-10");
    set("endDate", "2099-07-11");
    goToStep(F.steps.pricing);
  }

  it("a new event charges a day rate and no programme, as every event did", () => {
    newEventOnPricing();
    expect(switchBox("dailyRateEnabled").checked).toBe(true);
    expect(switchBox("programEnabled").checked).toBe(false);
    expect(document.body.textContent).not.toContain(P.programTitle);
  });

  it("without a day rate asks only for the night rate, and sends the rate and discounts as 0", async () => {
    newEventOnPricing();
    fireEvent.click(switchBox("dailyRateEnabled"));
    expect(document.body.textContent).toContain(P.nightOnlyNote);
    expect(document.body.textContent).not.toContain(F.fields.eveningArrivalDiscount);
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.save)!);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const adult = sent().pricingRules.find(
      (r: { ageCategory: string; pricingType: string }) => r.ageCategory === "AGE_15_PLUS" && r.pricingType === "STANDARD",
    );
    expect(sent().dailyRateEnabled).toBe(false);
    expect(adult).toMatchObject({ dailyRate: 0, nightRate: 150, eveningArrivalDiscount: 0, earlyDepartureDiscount: 0 });
  });

  it("the programme grid prefills 100 for a ticked session and sends each day's sessions", async () => {
    newEventOnPricing();
    fireEvent.click(switchBox("programEnabled"));
    expect(document.body.textContent).toContain(P.programTitle);
    fireEvent.click(sessionBox("EVENING", 0));
    fireEvent.click(sessionBox("MORNING", 1));
    expect(priceInputs().map((i) => i.value)).toEqual(["100", "100"]);
    fireEvent.change(priceInputs()[0]!, { target: { value: "150" } });
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.save)!);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(sent().programEnabled).toBe(true);
    expect(
      sent().dates.map((d: Record<string, unknown>) => [d.programMorningPrice, d.programAfternoonPrice, d.programEveningPrice]),
    ).toEqual([
      [null, null, 150],
      [100, null, null],
    ]);
  });

  it("switching the programme off sends no session, but keeps the ticked ones for switching it back", async () => {
    newEventOnPricing();
    fireEvent.click(switchBox("programEnabled"));
    fireEvent.click(sessionBox("MORNING", 0));
    fireEvent.click(switchBox("programEnabled"));
    fireEvent.click(switchBox("programEnabled"));
    expect(sessionBox("MORNING", 0).checked).toBe(true);
    fireEvent.click(switchBox("programEnabled"));
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.save)!);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(sent().dates.every((d: Record<string, unknown>) => d.programMorningPrice === null)).toBe(true);
  });

  it("a programme with no session ticked is stopped on its own step, before sending", async () => {
    newEventOnPricing();
    fireEvent.click(switchBox("programEnabled"));
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.save)!);
    await waitFor(() => expect(document.body.textContent).toContain(P.programMissing));
    expect(fetch).not.toHaveBeenCalled();
  });

  it("the review step lists the programme by day", () => {
    newEventOnPricing();
    fireEvent.click(switchBox("programEnabled"));
    fireEvent.click(sessionBox("AFTERNOON", 0));
    goToStep(F.steps.preview);
    expect(previewValue(P.dailyRateEnabled)?.textContent).toBe(F.preview.yes);
    expect(document.body.textContent).toContain(`${P.programParts.AFTERNOON} 100 Kč`);
  });

  it("a session's price can be emptied and typed again without snapping to 0", async () => {
    newEventOnPricing();
    fireEvent.click(switchBox("programEnabled"));
    fireEvent.click(sessionBox("MORNING", 0));
    fireEvent.change(priceInputs()[0]!, { target: { value: "" } });
    expect(priceInputs()[0]!.value).toBe("");
    fireEvent.change(priceInputs()[0]!, { target: { value: "250" } });
    expect(priceInputs()[0]!.value).toBe("250");
    // Left empty, the field shows the price it still holds.
    fireEvent.change(priceInputs()[0]!, { target: { value: "" } });
    fireEvent.blur(priceInputs()[0]!);
    expect(priceInputs()[0]!.value).toBe("250");
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.save)!);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(sent().dates[0].programMorningPrice).toBe(250);
  });

  it("a rate typed above the server's ceiling is held at the ceiling", async () => {
    newEventOnPricing();
    const firstRate = document.querySelector<HTMLInputElement>('input[type="number"][max="100000"]')!;
    fireEvent.change(firstRate, { target: { value: "250000" } });
    expect(firstRate.value).toBe("100000");
    goToStep(F.steps.save);
    fireEvent.click(buttonNamed(F.save)!);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(sent().pricingRules[0]).toMatchObject({ ageCategory: "AGE_0_3", dailyRate: 100000 });
  });

  // Who pays is the event's data (Event.programPayingAges), never a sentence
  // written for one age.
  it("says who pays the programme from the event's own list", () => {
    newEventOnPricing();
    expect(document.body.textContent).toContain(
      P.programPayers.replace("{ages}", cs.admin.age.AGE_15_PLUS),
    );
    cleanup();
    render(
      <NextIntlClientProvider locale="cs" messages={cs}>
        <EventStepper
          centers={centers}
          mode="edit"
          initial={{ ...STORED, status: "DRAFT" }}
          editData={{ ...EDIT_DATA, programPayingAges: ["AGE_0_3", "AGE_4_7", "AGE_8_14", "AGE_15_PLUS"] }}
          canEditRelations
          canUnpublish
        />
      </NextIntlClientProvider>,
    );
    goToStep(F.steps.pricing);
    expect(document.body.textContent).toContain(P.programPayersAll);
    expect(document.body.textContent).not.toContain(P.programPayers.split("{ages}")[0]!);
  });

  // A live event's pricing is read-only: the switches are disabled, and the
  // view must still show the programme it charges.
  it("a live event shows its programme, read-only, on the pricing and review steps", () => {
    const DAYS = [
      { id: "d1", date: "2026-09-18", label_cs: "Pátek 18.9.", label_en: "Fri", sortOrder: 1, mealDeadline: null,
        programMorningPrice: null, programAfternoonPrice: null, programEveningPrice: 120 },
      { id: "d2", date: "2026-09-19", label_cs: "Sobota 19.9.", label_en: "Sat", sortOrder: 2, mealDeadline: null,
        programMorningPrice: 90, programAfternoonPrice: null, programEveningPrice: null },
    ];
    render(
      <NextIntlClientProvider locale="cs" messages={cs}>
        <EventStepper
          centers={centers}
          mode="edit"
          initial={{ ...STORED, endDate: "2026-09-19", status: "PUBLISHED", dailyRateEnabled: false, programEnabled: true }}
          editData={{ ...EDIT_DATA, dates: DAYS }}
          canEditRelations={false}
          canUnpublish={false}
        />
      </NextIntlClientProvider>,
    );
    goToStep(F.steps.pricing);
    expect(switchBox("programEnabled").disabled).toBe(true);
    expect(switchBox("programEnabled").checked).toBe(true);
    expect(switchBox("dailyRateEnabled").checked).toBe(false);
    expect(document.body.textContent).toContain(`${P.programParts.EVENING}: 120 Kč`);
    goToStep(F.steps.preview);
    expect(previewValue("Pátek 18.9.")?.textContent).toBe(`${P.programParts.EVENING} 120 Kč`);
    expect(previewValue("Sobota 19.9.")?.textContent).toBe(`${P.programParts.MORNING} 90 Kč`);
  });

  it("a draft stored before the switches existed is restored, not thrown away", async () => {
    renderWizard();
    set("title_cs", "Rozepsaná akce");
    await waitFor(() => expect(window.localStorage.length).toBe(1));
    // Rewrite the stored draft into the shape the wizard wrote before M64.
    const key = window.localStorage.key(0)!;
    const draft = JSON.parse(window.localStorage.getItem(key)!);
    const data = JSON.parse(draft.data);
    delete data.programPrices;
    delete data.values.dailyRateEnabled;
    delete data.values.programEnabled;
    window.localStorage.setItem(key, JSON.stringify({ ...draft, data: JSON.stringify(data) }));
    cleanup();

    renderWizard();
    await waitFor(() =>
      expect(document.querySelector<HTMLInputElement>('input[name="title_cs"]')!.value).toBe("Rozepsaná akce"),
    );
    goToStep(F.steps.pricing);
    expect(switchBox("dailyRateEnabled").checked).toBe(true);
    expect(switchBox("programEnabled").checked).toBe(false);
  });
});
