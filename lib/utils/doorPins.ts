// Door PINs (M63c): the admin gives each event day at most one PIN; a
// registrant is mailed the PINs of the days of their stay, each with the run of
// days it is valid for. Pure and client-safe: the e-mail groups days through
// here, and the wizard checks a PIN with the same rule the schema applies.

export const DOOR_PIN_RE = /^[0-9A-Za-z#*\- ]{1,20}$/

export type PinDay = { order: number; label: string; doorPin: string | null }

/**
 * The PINs covering the stay (days with `order` from..to inclusive), in
 * calendar order: one entry per run of CONSECUTIVE days sharing a PIN — a PIN
 * that comes back after a gap is listed again, because "valid Mon–Sun" would
 * claim the days between. Days without a PIN are skipped.
 */
export function doorPinsForStay(
  days: readonly PinDay[],
  from: number,
  to: number,
): { pin: string; firstDay: string; lastDay: string }[] {
  const inStay = [...days].filter((d) => d.order >= from && d.order <= to).sort((a, b) => a.order - b.order)
  const runs: { pin: string; firstDay: string; lastDay: string }[] = []
  let prev: PinDay | null = null
  for (const d of inStay) {
    const pin = d.doorPin?.trim() || null
    const last = runs.at(-1)
    if (pin && last && prev && prev.doorPin?.trim() === pin) {
      last.lastDay = d.label
    } else if (pin) {
      runs.push({ pin, firstDay: d.label, lastDay: d.label })
    }
    prev = d
  }
  return runs
}
