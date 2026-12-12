// Czech public holidays (days off by law): the fixed dates plus Good Friday and
// Easter Monday, which move with Easter. Pure and client-safe; days are
// "YYYY-MM-DD" strings, read as calendar days with no time zone.

type Holiday = { cs: string; en: string };

const FIXED: Record<string, Holiday> = {
  "01-01": { cs: "Den obnovy samostatného českého státu, Nový rok", en: "Restoration Day of the Czech State, New Year's Day" },
  "05-01": { cs: "Svátek práce", en: "Labour Day" },
  "05-08": { cs: "Den vítězství", en: "Liberation Day" },
  "07-05": { cs: "Den slovanských věrozvěstů Cyrila a Metoděje", en: "Saints Cyril and Methodius Day" },
  "07-06": { cs: "Den upálení mistra Jana Husa", en: "Jan Hus Day" },
  "09-28": { cs: "Den české státnosti", en: "St. Wenceslas Day (Czech Statehood Day)" },
  "10-28": { cs: "Den vzniku samostatného československého státu", en: "Independent Czechoslovak State Day" },
  "11-17": { cs: "Den boje za svobodu a demokracii", en: "Struggle for Freedom and Democracy Day" },
  "12-24": { cs: "Štědrý den", en: "Christmas Eve" },
  "12-25": { cs: "1. svátek vánoční", en: "Christmas Day" },
  "12-26": { cs: "2. svátek vánoční", en: "St. Stephen's Day" },
};

// Easter Sunday of a year (Gregorian calendar; the anonymous algorithm).
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function shift(day: string, by: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
}

// The holiday's name in the given language, or null for an ordinary day.
export function czechHoliday(day: string, lang: "cs" | "en"): string | null {
  const fixed = FIXED[day.slice(5)];
  if (fixed) return fixed[lang];
  const easter = easterSunday(Number(day.slice(0, 4)));
  if (day === shift(easter, -2)) return lang === "cs" ? "Velký pátek" : "Good Friday";
  if (day === shift(easter, 1)) return lang === "cs" ? "Velikonoční pondělí" : "Easter Monday";
  return null;
}
