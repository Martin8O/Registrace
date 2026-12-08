// @vitest-environment jsdom
//
// The admin's own date and time fields, which replaced the browser's pickers
// because those follow the browser's language: an English browser showed an
// American calendar on the Czech admin. What matters is that the calendar is
// Czech with Monday first, that a typed or picked date reaches the form in the
// form's shape, and that a typo can never be saved as "no date".
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup, fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { NextIntlClientProvider } from "next-intl";
import cs from "@/locales/cs.json";
import { DateInput, DateTimeInput, TimeInput } from "./DateTimeInputs";

afterEach(cleanup);

function wrap(ui: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="cs" messages={cs}>
      {ui}
    </NextIntlClientProvider>,
  );
}

function Controlled({
  initial,
  onValue,
  kind,
  min,
  max,
}: {
  initial: string;
  onValue: (v: string) => void;
  kind: "date" | "time" | "datetime";
  min?: string;
  max?: string;
}) {
  const [v, setV] = useState(initial);
  const change = (next: string) => {
    setV(next);
    onValue(next);
  };
  if (kind === "time") return <TimeInput value={v} onChange={change} ariaLabel="Čas" />;
  if (kind === "datetime")
    return <DateTimeInput value={v} onChange={change} locale="cs" ariaLabel="Uzávěrka" min={min} max={max} />;
  return <DateInput value={v} onChange={change} locale="cs" ariaLabel="Začátek" min={min} max={max} />;
}

const dateBox = () => screen.getByLabelText("Začátek") as HTMLInputElement;
const openCalendar = () => fireEvent.click(screen.getByRole("button", { name: "Otevřít kalendář" }));

describe("DateInput", () => {
  it("shows a stored date the Czech way", () => {
    wrap(<Controlled kind="date" initial="2026-12-08" onValue={() => {}} />);
    expect(dateBox().value).toBe("8. 12. 2026");
  });

  it("opens a Czech calendar whose weeks start on Monday", () => {
    wrap(<Controlled kind="date" initial="2026-12-08" onValue={() => {}} />);
    openCalendar();
    const dialog = screen.getByRole("dialog", { name: "Kalendář" });
    expect(dialog.textContent).toContain("prosinec 2026");
    const heads = [...dialog.querySelectorAll("th")].map((th) => th.textContent);
    expect(heads).toEqual(["po", "út", "st", "čt", "pá", "so", "ne"]);
    // 1 December 2026 is a Tuesday: the first cell is Monday 30 November.
    expect(dialog.querySelector("tbody td button")!.getAttribute("aria-label")).toBe("pondělí 30. listopadu 2026");
    expect(screen.getByRole("button", { name: "úterý 8. prosince 2026" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("puts a picked day into the form and closes", () => {
    const onValue = vi.fn();
    wrap(<Controlled kind="date" initial="2026-12-08" onValue={onValue} />);
    openCalendar();
    fireEvent.click(screen.getByRole("button", { name: "Další měsíc" }));
    expect(screen.getByRole("dialog").textContent).toContain("leden 2027");
    fireEvent.click(screen.getByRole("button", { name: "pátek 15. ledna 2027" }));
    expect(onValue).toHaveBeenLastCalledWith("2027-01-15");
    expect(dateBox().value).toBe("15. 1. 2027");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not let a day outside the allowed range be picked", () => {
    const onValue = vi.fn();
    wrap(<Controlled kind="date" initial="" onValue={onValue} min="2026-12-10" max="2026-12-20" />);
    openCalendar();
    const day = (name: string) => screen.getByRole("button", { name });
    expect(day("středa 9. prosince 2026").getAttribute("aria-disabled")).toBe("true");
    expect(day("čtvrtek 10. prosince 2026").getAttribute("aria-disabled")).toBe("false");
    expect(day("pondělí 21. prosince 2026").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(day("středa 9. prosince 2026"));
    expect(onValue).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  // A browser cannot focus a disabled button, so the days outside the range stay
  // focusable: the arrow keys landing on one must not throw focus out of the
  // calendar, where Escape would no longer reach it.
  it("keeps the keyboard inside the calendar on a day outside the range", () => {
    wrap(<Controlled kind="date" initial="2026-12-10" onValue={() => {}} min="2026-12-08" />);
    openCalendar();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "PageUp" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("úterý 10. listopadu 2026");
    expect((document.activeElement as HTMLButtonElement).disabled).toBe(false);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Otevřít kalendář" }));
  });

  it("moves through the days with the arrow keys and closes on Escape", () => {
    const onValue = vi.fn();
    wrap(<Controlled kind="date" initial="2026-12-31" onValue={onValue} />);
    openCalendar();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowRight" });
    expect(screen.getByRole("dialog").textContent).toContain("leden 2027");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("pátek 1. ledna 2027");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onValue).not.toHaveBeenCalled();
  });

  it("takes a typed date as soon as it is a real one", () => {
    const onValue = vi.fn();
    wrap(<Controlled kind="date" initial="" onValue={onValue} />);
    fireEvent.change(dateBox(), { target: { value: "24.12.2026" } });
    expect(onValue).toHaveBeenLastCalledWith("2026-12-24");
    fireEvent.blur(dateBox());
    expect(dateBox().value).toBe("24. 12. 2026");
  });

  it("puts a typo back to the date it held when the field is left", () => {
    const onValue = vi.fn();
    wrap(<Controlled kind="date" initial="2026-12-08" onValue={onValue} />);
    fireEvent.change(dateBox(), { target: { value: "31. 2. 2026" } });
    fireEvent.blur(dateBox());
    expect(onValue).not.toHaveBeenCalled();
    expect(dateBox().value).toBe("8. 12. 2026");
  });

  // Digits are read day first; spelling the date out while typing is what shows
  // an admin used to month-first that "2/3" became 2 March, not 3 February.
  it("spells out the typed date while the field is being typed in", () => {
    wrap(<Controlled kind="date" initial="" onValue={() => {}} />);
    fireEvent.focus(dateBox());
    fireEvent.change(dateBox(), { target: { value: "3.2.2027" } });
    expect(screen.getByText("středa 3. února 2027")).toBeTruthy();
    fireEvent.change(dateBox(), { target: { value: "3.2.20" } });
    expect(screen.queryByText(/února/)).toBeNull();
    fireEvent.change(dateBox(), { target: { value: "3.2.2027" } });
    fireEvent.blur(dateBox());
    expect(screen.queryByText("středa 3. února 2027")).toBeNull();
  });

  it("spells it out in English with the month by name", () => {
    wrap(<DateInput value="" onChange={() => {}} locale="en" ariaLabel="Start" />);
    const box = screen.getByLabelText("Start");
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "2/3/2027" } });
    expect(screen.getByText(/March/).textContent).toContain("2");
  });

  it("clears the date when the text is deleted", () => {
    const onValue = vi.fn();
    wrap(<Controlled kind="date" initial="2026-12-08" onValue={onValue} />);
    fireEvent.change(dateBox(), { target: { value: "" } });
    expect(onValue).toHaveBeenLastCalledWith("");
  });
});

describe("TimeInput", () => {
  it("takes a 24-hour time in any usual spelling and shows it as HH:mm", () => {
    const onValue = vi.fn();
    wrap(<Controlled kind="time" initial="" onValue={onValue} />);
    const box = screen.getByLabelText("Čas") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "1430" } });
    expect(onValue).toHaveBeenLastCalledWith("14:30");
    fireEvent.blur(box);
    expect(box.value).toBe("14:30");
  });

  it("does not take an AM/PM time", () => {
    const onValue = vi.fn();
    wrap(<Controlled kind="time" initial="09:00" onValue={onValue} />);
    const box = screen.getByLabelText("Čas") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "2:00 PM" } });
    fireEvent.blur(box);
    expect(onValue).not.toHaveBeenCalled();
    expect(box.value).toBe("09:00");
  });
});

describe("DateTimeInput", () => {
  it("fills in noon when a date is picked with no time, then takes the time", () => {
    const onValue = vi.fn();
    wrap(<Controlled kind="datetime" initial="" onValue={onValue} />);
    const time = screen.getByLabelText("Uzávěrka — čas") as HTMLInputElement;
    expect(time.readOnly).toBe(true);
    fireEvent.change(screen.getByLabelText("Uzávěrka — datum"), { target: { value: "16. 9. 2026" } });
    expect(onValue).toHaveBeenLastCalledWith("2026-09-16T12:00");
    expect(time.value).toBe("12:00");
    fireEvent.change(time, { target: { value: "18:30" } });
    expect(onValue).toHaveBeenLastCalledWith("2026-09-16T18:30");
  });

  it("keeps its time when the time text is emptied, and clears all with the date", () => {
    const onValue = vi.fn();
    wrap(<Controlled kind="datetime" initial="2026-09-16T18:30" onValue={onValue} />);
    const time = screen.getByLabelText("Uzávěrka — čas") as HTMLInputElement;
    fireEvent.change(time, { target: { value: "" } });
    fireEvent.blur(time);
    expect(onValue).not.toHaveBeenCalled();
    expect(time.value).toBe("18:30");
    fireEvent.change(screen.getByLabelText("Uzávěrka — datum"), { target: { value: "" } });
    expect(onValue).toHaveBeenLastCalledWith("");
  });
});
