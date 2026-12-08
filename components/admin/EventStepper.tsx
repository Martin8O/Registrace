'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Controller, useForm, type FieldErrors, type Resolver } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useLocale, useTranslations } from 'next-intl'
import { eventCreateSchema, MAX_PRICE_CZK, type EventCreateInput } from '@/lib/validation'
import HelpHint, { type HelpHintTopic } from '@/components/admin/HelpHint'
import { useLeaveGuard } from '@/lib/utils/unsavedGuard'
import {
  clearNewEventDraft,
  readNewEventDraft,
  matchesShape,
  writeNewEventDraft,
  type NewEventDraft,
} from '@/lib/utils/newEventDraft'
import { DOOR_PIN_RE } from '@/lib/utils/doorPins'
import {
  dayMealDeadline,
  isoDayMinus,
  MEAL_DEADLINE_MODES,
  type MealDeadlineModeValue,
} from '@/lib/utils/mealDeadline'
import { formatPragueDateTimeLocal } from '@/lib/utils/pragueTime'
import { formatDeadlineDateTime } from '@/lib/utils/formatDate'
import type {
  EventDateDTO,
  EventMealDTO,
  MealPricingRuleDTO,
  PricingRuleDTO,
} from '@/modules/events'
import type {
  MockAgeCategory,
  MockPricingType,
} from '@/lib/mock/registrations'
import {
  DEFAULT_MEAL_PRICE,
  MEAL_TYPES,
  enumerateEventDays,
  todayISO,
  type MealType,
} from '@/lib/utils/eventDays'
import { formatIsoDate, formatIsoDateTime } from '@/lib/utils/dateInput'
import {
  DEFAULT_PROGRAM_PAYING_AGES,
  PROGRAM_PARTS,
  programPrice,
  programPricesOf,
  type ProgramPart,
} from '@/lib/utils/programSessions'
import { DateInput, DateTimeInput, TimeInput } from './DateTimeInputs'

// Scalar fields covered by eventCreateSchema. centerId + description_* are now
// real schema fields (B7c). Pricing and meals stay UI-only state (assembled into
// the POST payload on save); event days are derived from the date range.
type EventFormValues = {
  centerId: string
  title_cs: string
  title_en: string
  description_cs: string
  description_en: string
  contactName: string
  contactPhone: string
  contactEmail: string
  startDate: string
  endDate: string
  maxRegistrations?: number
  // Europe/Prague wall-clock "YYYY-MM-DDTHH:mm" (datetime-local). Empty → no
  // deadline. Converted to a UTC instant in the service.
  mealRegistrationDeadline?: string
  // How the meal deadline is defined (M63a): one for the whole event (the field
  // above), each day its own (perDayDeadlines state below), or "N days before
  // each day at HH:MM" (the two fields after this one).
  mealDeadlineMode: MealDeadlineModeValue
  mealDeadlineDaysBefore?: number
  mealDeadlineTime?: string
  // Ask registrants, per meal, "I'll help prepare / I'll cook" (M63b).
  mealHelpOffer: boolean
  // Mail registrants the door PINs of their days (M63c); the PINs are the
  // doorPinRows state below.
  doorPinEnabled: boolean
  // What the event charges (M64): a day rate (the participation price list as it
  // was) and/or its programme sessions (the programPrices state below). Turned
  // off, the day rate and its discounts are sent — and stored — as 0, the night
  // rate stays; the typed values survive in this wizard's state.
  dailyRateEnabled: boolean
  programEnabled: boolean
  status: 'DRAFT' | 'PUBLISHED' | 'CLOSED' | 'ARCHIVED'
}

export type EventStepperInitial = Partial<EventFormValues>

// Read-only relation data shown in edit mode (centre/dates/pricing/meals are
// immutable after creation — §0 decision 1). Only present when mode="edit".
export type EventStepperEditData = {
  id: string
  dates: EventDateDTO[]
  meals: EventMealDTO[]
  pricingRules: PricingRuleDTO[]
  mealPricingRules: MealPricingRuleDTO[]
  // The two independent tier sets the stored event offers (M40). The checkbox
  // rows in steps 3 and 4 prefill from these, so editing a draft keeps the
  // admin's earlier choice instead of quietly reopening all three tiers.
  participationPricingTypes: string[]
  mealPricingTypes: string[]
  // The stored door PINs (M63c), day "YYYY-MM-DD" → PIN; admin-only data.
  doorPins?: Record<string, string>
  // Who pays the programme (Event.programPayingAges) — read for the wording of
  // the programme switch; the wizard does not change it.
  programPayingAges?: string[]
}

// One door PIN and the event days it opens the doors on (M63c). A day belongs
// to at most one row — the wizard disables it in the others.
type DoorPinRow = { pin: string; days: string[] }

// Stored per-day PINs back into rows, one per distinct PIN, in calendar order.
function initialDoorPinRows(editData?: EventStepperEditData): DoorPinRow[] {
  const rows: DoorPinRow[] = []
  for (const [day, pin] of Object.entries(editData?.doorPins ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    const row = rows.find((r) => r.pin === pin)
    if (row) row.days.push(day)
    else rows.push({ pin, days: [day] })
  }
  return rows
}

type CenterOption = { id: string; name_cs: string; name_en: string }

// One participation price row = one (age category × tier) cell. Children only
// expose dailyRate + nightRate; the arrival/departure discounts are a 15+ concept
// and stay 0 for them (the engine has no age branch — it just reads these 0s).
type PricingRow = {
  dailyRate: number
  nightRate: number
  morningArrivalDiscount: number
  afternoonArrivalDiscount: number
  eveningArrivalDiscount: number
  earlyDepartureDiscount: number
}

const STEP_KEYS = [
  'basic',
  'schedule',
  'pricing',
  'meals',
  'settings',
  'preview',
  'save',
] as const
// The step that lists everything entered; also all a read-only (ended) event shows.
const REVIEW_STEP = STEP_KEYS.indexOf('preview')

const STATUSES: EventFormValues['status'][] = [
  'DRAFT',
  'PUBLISHED',
  'CLOSED',
  'ARCHIVED',
]
const CHILD_AGES: MockAgeCategory[] = ['AGE_0_3', 'AGE_4_7', 'AGE_8_14']
const ALL_AGES: MockAgeCategory[] = [...CHILD_AGES, 'AGE_15_PLUS']
const PRICING_TYPES: MockPricingType[] = ['STANDARD', 'SUPPORTED', 'SURPLUS']
const PRICING15_FIELDS: (keyof PricingRow)[] = [
  'dailyRate',
  'nightRate',
  'morningArrivalDiscount',
  'afternoonArrivalDiscount',
  'eveningArrivalDiscount',
  'earlyDepartureDiscount',
]

// Children carry only a daily + night rate (arrival/departure discounts are a
// 15+-only concept — mirrors the real BDC price list). Both default to 0 but are
// admin-editable so the engine charges exactly what the price list says.
const CHILD_FIELDS: (keyof PricingRow)[] = ['dailyRate', 'nightRate']
const DISCOUNT_FIELDS: (keyof PricingRow)[] = [
  'morningArrivalDiscount',
  'afternoonArrivalDiscount',
  'eveningArrivalDiscount',
  'earlyDepartureDiscount',
]
// A discount larger than the day rate makes that day come out negative in the
// settlement, and a short stay drop to 0 (the engine floors it). Allowed — an
// admin may mean it — but warned about, because a live event carried exactly
// that by mistake (supported 30 a day, evening arrival discount 100).
// Only the discounts the admin can see for that age: a child's row has none on
// screen and is saved with 0s, so it is never warned about.
const fieldsForAge = (age: string): (keyof PricingRow)[] =>
  age === 'AGE_15_PLUS' ? PRICING15_FIELDS : CHILD_FIELDS
const discountsAboveDayRate = (row: PricingRow, age: string): (keyof PricingRow)[] =>
  DISCOUNT_FIELDS.filter((f) => fieldsForAge(age).includes(f) && row[f] > row.dailyRate)
// The fields shown for an age: with no day rate (M64) only the night rate —
// the day rate and its discounts are not charged, so not asked for.
const shownFieldsForAge = (age: string, dailyRateEnabled: boolean): (keyof PricingRow)[] =>
  dailyRateEnabled ? fieldsForAge(age) : ['nightRate']

// Which tiers this event offers, held as TWO INDEPENDENT sets (M40): one for
// participation/accommodation (step 3), one for meals (step 4). STANDARD is
// always on — it is the DB default for a participant's tier and the fallback in
// several lookups, so an event without it is unrepresentable, not merely unusual.
type TierFlags = Record<MockPricingType, boolean>

const ALL_TIERS: TierFlags = { STANDARD: true, SUPPORTED: true, SURPLUS: true }

// A brand-new event, and every event created before M40, offers all three.
function initialTierFlags(offered?: string[]): TierFlags {
  if (!offered || offered.length === 0) return { ...ALL_TIERS }
  return {
    STANDARD: true,
    SUPPORTED: offered.includes('SUPPORTED'),
    SURPLUS: offered.includes('SURPLUS'),
  }
}

// Both price lists are keyed by the combination they price, so every lookup in
// this file goes through one of these two helpers.
const ruleKey = (age: string, type: string) => `${age}|${type}`
const mealPriceKey = (meal: MealType, age: string, type: string) => `${meal}|${age}|${type}`

const FIELD_STEP: Record<keyof EventFormValues, number> = {
  centerId: 0,
  title_cs: 0,
  title_en: 0,
  description_cs: 0,
  description_en: 0,
  contactName: 0,
  contactPhone: 0,
  contactEmail: 0,
  startDate: 1,
  endDate: 1,
  maxRegistrations: 4,
  mealRegistrationDeadline: 4,
  mealDeadlineMode: 4,
  mealDeadlineDaysBefore: 4,
  mealDeadlineTime: 4,
  mealHelpOffer: 3,
  doorPinEnabled: 4,
  dailyRateEnabled: 2,
  programEnabled: 2,
  status: 4,
}

// Default catalogue 15+ prices — prefill only, editable per event. Mirrors the
// sample values shown in the public "Informace o cenách" (and the seed event),
// same pattern as DEFAULT_MEAL_PRICE for meals. Real engine defaults are P5.
// Arrival discounts MUST be monotonic (morning ≤ afternoon ≤ evening): the later
// you arrive, the more of the day you miss, so the larger the discount. A
// non-monotonic set makes a later arrival cost MORE — illogical (engine subtracts
// each discount in modules/pricing).
const DEFAULT_PRICING_15: Record<MockPricingType, PricingRow> = {
  STANDARD: {
    dailyRate: 200,
    nightRate: 150,
    morningArrivalDiscount: 30,
    afternoonArrivalDiscount: 50,
    eveningArrivalDiscount: 80,
    earlyDepartureDiscount: 50,
  },
  SUPPORTED: {
    dailyRate: 100,
    nightRate: 100,
    morningArrivalDiscount: 20,
    afternoonArrivalDiscount: 30,
    eveningArrivalDiscount: 50,
    earlyDepartureDiscount: 30,
  },
  SURPLUS: {
    dailyRate: 300,
    nightRate: 200,
    morningArrivalDiscount: 30,
    afternoonArrivalDiscount: 50,
    eveningArrivalDiscount: 80,
    earlyDepartureDiscount: 50,
  },
}

const ZERO_ROW: PricingRow = {
  dailyRate: 0,
  nightRate: 0,
  morningArrivalDiscount: 0,
  afternoonArrivalDiscount: 0,
  eveningArrivalDiscount: 0,
  earlyDepartureDiscount: 0,
}

const mealKey = (date: string, meal: MealType) => `${date}|${meal}`

// A programme session (M64), keyed by event day and part of the day. Present in
// the programPrices state = the session is held, at that price.
const programKey = (date: string, part: ProgramPart) => `${date}|${part}`
// What a newly ticked session costs until the admin types another price.
const DEFAULT_PROGRAM_PRICE = 100

// One price field (a rate, a discount, a meal or a programme session). The text
// is the admin's own while they type — emptying the field to type a new price
// must not snap it to 0 under their cursor — and only a whole number reaches the
// wizard's state, clamped to what the server takes (MAX_PRICE_CZK). Left empty,
// the field shows the price it still holds.
function PriceInput({
  value,
  onChange,
  ariaLabel,
  className = 'bdc-input w-24',
}: {
  value: number
  onChange: (price: number) => void
  ariaLabel?: string
  className?: string
}) {
  const [text, setText] = useState(String(value))
  const [shown, setShown] = useState(value)
  if (shown !== value) {
    setShown(value)
    if (Number(text) !== value) setText(String(value))
  }
  return (
    <input
      type="number"
      min={0}
      max={MAX_PRICE_CZK}
      aria-label={ariaLabel}
      className={className}
      value={text}
      onChange={(e) => {
        const raw = e.target.value
        setText(raw)
        const n = Number(raw)
        if (raw.trim() !== '' && Number.isFinite(n)) {
          onChange(Math.min(MAX_PRICE_CZK, Math.max(0, Math.round(n))))
        }
      }}
      onBlur={() => setText(String(value))}
    />
  )
}

// Stored sessions → the wizard's map. The days are keyed by their ISO date, like
// every other per-day state here, so a draft whose days are re-created keeps them.
function initialProgramPrices(editData?: EventStepperEditData): Record<string, number> {
  const out: Record<string, number> = {}
  for (const d of editData?.dates ?? []) {
    for (const part of PROGRAM_PARTS) {
      const price = programPrice(programPricesAsDay(d), part)
      if (price !== null) out[programKey(d.date, part)] = price
    }
  }
  return out
}
const programPricesAsDay = (d: EventDateDTO) => ({ id: d.id, sortOrder: d.sortOrder, ...programPricesOf(d) })

// Shift an ISO yyyy-mm-dd by n days (UTC), for the meal-deadline min bound —
// the same helper the deadline resolver uses.
const isoMinusDays = isoDayMinus

// ── Prefill the editable pricing/meal state from a stored event (draft edit) ──
// A draft with no registrations is fully editable (§0 decision 1 revised): the
// 15+/child rates and per-day meals start from the event's saved values instead
// of the catalogue defaults, so the admin tweaks rather than re-enters them.
// Participation price list, one row per age × tier (12 rows). 15+ starts from the
// catalogue defaults; children start at 0 across all three tiers, which is what
// most events charge — an admin who does charge them (real BDC courses charge
// 8–14) sets the rate per tier.
//
// `locked` (relations no longer editable): nothing is being proposed, so nothing
// starts from a default — a cell the event does not store reads as 0, which is
// what the engine charges for it. Seeding it with the catalogue price made the
// review step (all a read-only event shows) print 300/200 for a tier the event
// never priced.
function initialPricingRules(
  editData?: EventStepperEditData,
  locked = false,
): Record<string, PricingRow> {
  const base: Record<string, PricingRow> = {}
  for (const age of ALL_AGES) {
    for (const type of PRICING_TYPES) {
      base[ruleKey(age, type)] =
        age === 'AGE_15_PLUS' && !locked ? { ...DEFAULT_PRICING_15[type] } : { ...ZERO_ROW }
    }
  }
  for (const r of editData?.pricingRules ?? []) {
    const key = ruleKey(r.ageCategory, r.pricingType)
    if (!(key in base)) continue
    base[key] = {
      dailyRate: r.dailyRate,
      nightRate: r.nightRate,
      morningArrivalDiscount: r.morningArrivalDiscount,
      afternoonArrivalDiscount: r.afternoonArrivalDiscount,
      eveningArrivalDiscount: r.eveningArrivalDiscount,
      earlyDepartureDiscount: r.earlyDepartureDiscount,
    }
  }
  return base
}

// Meal price list, one price per meal type × age × tier (36 cells). Every cell
// defaults to the same catalogue price, so a new event bills meals exactly as
// every event did before the matrix existed until the admin differentiates —
// defaulting children to 0 here would quietly feed them free.
// On a `locked` event a cell the list does not store is 0, as in the locked step
// and in the engine (a combination missing from a list that exists is 0).
function initialMealPrices(
  editData?: EventStepperEditData,
  locked = false,
): Record<string, number> {
  const base: Record<string, number> = {}
  for (const meal of MEAL_TYPES) {
    for (const age of ALL_AGES) {
      for (const type of PRICING_TYPES) {
        // Toddlers eat free unless the admin says otherwise: a 0–3 price prefilled
        // at the adult catalogue price was easy to overlook and bill.
        base[mealPriceKey(meal, age, type)] =
          locked || age === 'AGE_0_3' ? 0 : DEFAULT_MEAL_PRICE[meal]
      }
    }
  }
  for (const r of editData?.mealPricingRules ?? []) {
    const key = mealPriceKey(r.mealType as MealType, r.ageCategory, r.pricingType)
    if (key in base) base[key] = r.price
  }
  return base
}

// Per-day availability only — the price moved to the event-wide list above.
// PER_DAY deadlines of a stored event, as Prague wall-clock inputs keyed by day.
// The dates carry the RESOLVED deadline, which in PER_DAY is the stored one.
function initialPerDayDeadlines(
  editData: EventStepperEditData | undefined,
  mode: MealDeadlineModeValue | undefined,
): Record<string, string> {
  if (!editData || mode !== 'PER_DAY') return {}
  const out: Record<string, string> = {}
  for (const d of editData.dates) {
    if (d.mealDeadline) out[d.date] = formatPragueDateTimeLocal(new Date(d.mealDeadline))
  }
  return out
}

function initialMealExcluded(editData?: EventStepperEditData): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  if (!editData) return out
  const isoByDateId = new Map(editData.dates.map((d) => [d.id, d.date]))
  for (const m of editData.meals) {
    const date = isoByDateId.get(m.eventDateId)
    if (!date) continue
    out[mealKey(date, m.mealType as MealType)] = m.isClosed
  }
  return out
}

export default function EventStepper({
  centers,
  mode = 'create',
  initial,
  editData,
  canEditRelations = false,
  canUnpublish = true,
  initialStep = 0,
  readOnly = false,
  draftOwnerId,
}: {
  centers: CenterOption[]
  mode?: 'create' | 'edit'
  initial?: EventStepperInitial
  editData?: EventStepperEditData
  // A draft event with no registrations is fully editable: centre, dates,
  // pricing and meals (not just scalars). Create mode is always fully editable.
  canEditRelations?: boolean
  // False for a live event that already has registrations: Draft is then not
  // offered (the server refuses it — it would hide the event from everyone
  // holding its link).
  canUnpublish?: boolean
  // The step to open on (read from ?step= by the server page) so switching
  // language keeps the current step instead of jumping back to step 1.
  initialStep?: number
  // An event that is over (isEventEditable is false): nothing can be saved, so
  // only the review step is rendered — the one place the admin panel shows an
  // event's whole price list, meal days and settings. No steps, no save.
  readOnly?: boolean
  // The signed-in admin's id. The create wizard keeps unsaved work in this
  // browser only under it (lib/utils/newEventDraft), and only when it is given.
  draftOwnerId?: string
}) {
  const t = useTranslations('admin')
  const locale = useLocale()
  const dateLocale = locale === 'cs' ? 'cs' : 'en'
  const router = useRouter()
  const isEdit = mode === 'edit'
  // Was this event already public before the admin opened this form? Everything
  // about publishing is a TRANSITION, not a state: the confirmation warns that
  // the event is about to become visible, and the success panel announces that it
  // now is. Both were keyed on the final status instead, so editing a published
  // event's description — which changes neither its visibility nor who can see
  // it — asked "publish this event? it will become visible to the public" and
  // then reported "event published". Neither was true; it had been public for
  // days. `initial` is the STORED status at page load, so this stays right even
  // if the admin moves the status dropdown around during the session.
  const alreadyPublished = isEdit && initial?.status === 'PUBLISHED'
  // Centre/dates/pricing/meals are immutable only when editing a published event
  // (or a draft that already has registrations) — see canEditRelations.
  const relationsLocked = isEdit && !canEditRelations

  const [step, setStep] = useState(() =>
    readOnly ? REVIEW_STEP : Math.min(Math.max(0, initialStep), STEP_KEYS.length - 1),
  )
  const [publishModal, setPublishModal] = useState(false)
  // "Save and publish" sets the status before asking. Cancelling the question
  // puts back the status the admin had chosen, so a declined publish is not
  // carried into the next save (nor into the stored draft). A save the past-start
  // check stops never gets that far, so it does not touch the status at all.
  const [statusBeforePublish, setStatusBeforePublish] = useState<EventFormValues['status'] | null>(null)
  const [successKind, setSuccessKind] = useState<'published' | 'saved' | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  // The error summary used to live on the last step only, while a refused save
  // jumps to the step holding the problem — so the admin landed on step 1 with
  // nothing on screen saying why. After a save attempt it shows above every step.
  const [saveAttempted, setSaveAttempted] = useState(false)
  // When the create wizard brought back work from this browser (lib/utils/newEventDraft).
  const [restoredAt, setRestoredAt] = useState<string | null>(null)
  const keepsDraft = !isEdit && !readOnly && !!draftOwnerId
  // Nothing is written before the stored draft has been read, or the pristine
  // form would overwrite the very work it is about to restore.
  const [draftChecked, setDraftChecked] = useState(!keepsDraft)

  // Keep the active step in the URL (?step=) without a navigation, so the
  // language switcher (which re-navigates and remounts this island) can restore
  // it from the query instead of resetting to step 1.
  useEffect(() => {
    if (typeof window === 'undefined' || readOnly) return
    const sp = new URLSearchParams(window.location.search)
    if (step === 0) sp.delete('step')
    else sp.set('step', String(step))
    const qs = sp.toString()
    window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`)
  }, [step, readOnly])

  // UI-only state (assembled into the payload on save). For a fully-editable
  // draft these prefill from the saved event; otherwise they're catalogue
  // defaults (create) and unused (locked edit renders read-only from editData).
  const [pricingRules, setPricingRules] = useState<Record<string, PricingRow>>(() =>
    initialPricingRules(editData, relationsLocked),
  )
  const [mealPrices, setMealPrices] = useState<Record<string, number>>(() =>
    initialMealPrices(editData, relationsLocked),
  )
  const [mealExcluded, setMealExcluded] = useState<Record<string, boolean>>(() =>
    initialMealExcluded(editData),
  )
  const [programPrices, setProgramPrices] = useState<Record<string, number>>(() =>
    initialProgramPrices(editData),
  )
  // The two tier sets are independent by design: ticking a tier for
  // accommodation must not tick it for meals, and nothing is inferred from one
  // to the other. Toggling changes only which tiers are shown and written — the
  // typed prices live in the state above and survive an accidental untick.
  const [participationTiers, setParticipationTiers] = useState<TierFlags>(() =>
    initialTierFlags(editData?.participationPricingTypes),
  )
  const [mealTiers, setMealTiers] = useState<TierFlags>(() =>
    initialTierFlags(editData?.mealPricingTypes),
  )
  // PER_DAY meal deadlines (M63a), Prague wall-clock "YYYY-MM-DDTHH:mm" keyed by
  // the event day "YYYY-MM-DD"; an empty or missing entry = no deadline that day.
  // Prefilled from the stored event's resolved per-day deadlines.
  const [perDayDeadlines, setPerDayDeadlines] = useState<Record<string, string>>(() =>
    initialPerDayDeadlines(editData, initial?.mealDeadlineMode),
  )
  const [doorPinRows, setDoorPinRows] = useState<DoorPinRow[]>(() => initialDoorPinRows(editData))

  const {
    register,
    control,
    handleSubmit,
    watch,
    getValues,
    setValue,
    trigger,
    reset,
    formState: { errors },
  } = useForm<EventFormValues, unknown, EventCreateInput>({
    // A bad e-mail or phone is reported as soon as the field is left, not only
    // when the last step tries to save.
    mode: 'onTouched',
    resolver: zodResolver(eventCreateSchema) as unknown as Resolver<
      EventFormValues,
      unknown,
      EventCreateInput
    >,
    defaultValues: {
      centerId: initial?.centerId ?? '',
      title_cs: initial?.title_cs ?? '',
      title_en: initial?.title_en ?? '',
      description_cs: initial?.description_cs ?? '',
      description_en: initial?.description_en ?? '',
      contactName: initial?.contactName ?? '',
      contactPhone: initial?.contactPhone ?? '',
      contactEmail: initial?.contactEmail ?? '',
      startDate: initial?.startDate ?? '',
      endDate: initial?.endDate ?? '',
      maxRegistrations: initial?.maxRegistrations,
      mealRegistrationDeadline: initial?.mealRegistrationDeadline ?? '',
      mealDeadlineMode: initial?.mealDeadlineMode ?? 'SINGLE',
      mealDeadlineDaysBefore: initial?.mealDeadlineDaysBefore,
      mealDeadlineTime: initial?.mealDeadlineTime ?? '',
      mealHelpOffer: initial?.mealHelpOffer ?? false,
      doorPinEnabled: initial?.doorPinEnabled ?? false,
      dailyRateEnabled: initial?.dailyRateEnabled ?? true,
      programEnabled: initial?.programEnabled ?? false,
      status: initial?.status ?? 'DRAFT',
    },
  })

  const startDate = watch('startDate')
  const endDate = watch('endDate')

  // Event days are derived from the date range (admin picks only start + end).
  const days = useMemo(
    () => enumerateEventDays(startDate, endDate),
    [startDate, endDate],
  )

  // Keep the server's sortOrder (same as the public form's centre dropdown):
  // alphabetical with the special entries "Jiné" / "Mimo ČR" pinned last.
  const sortedCenters = centers

  // Start date cannot be in the past (not expressible in the schema, so enforced
  // here + via the input's min). Only applies when the dates are editable; a
  // locked edit shows them read-only and an existing event may already have started.
  const startInPast = !relationsLocked && startDate !== '' && startDate < todayISO()

  const isExcluded = (date: string, meal: MealType): boolean =>
    mealExcluded[mealKey(date, meal)] ?? false
  const toggleExcluded = (date: string, meal: MealType) =>
    setMealExcluded((prev) => ({
      ...prev,
      [mealKey(date, meal)]: !(prev[mealKey(date, meal)] ?? false),
    }))

  // Rendered and written in the canonical STANDARD → SUPPORTED → SURPLUS order,
  // whatever order the admin ticked them in.
  const enabledParticipationTiers = useMemo(
    () => PRICING_TYPES.filter((type) => participationTiers[type]),
    [participationTiers],
  )
  const enabledMealTiers = useMemo(
    () => PRICING_TYPES.filter((type) => mealTiers[type]),
    [mealTiers],
  )
  // STANDARD can never be switched off, so it is ignored here rather than
  // rendered as a checkbox that silently refuses to move.
  const toggleParticipationTier = (type: MockPricingType) => {
    if (type === 'STANDARD') return
    setParticipationTiers((prev) => ({ ...prev, [type]: !prev[type] }))
  }
  const toggleMealTier = (type: MockPricingType) => {
    if (type === 'STANDARD') return
    setMealTiers((prev) => ({ ...prev, [type]: !prev[type] }))
  }

  const rule = (age: string, type: string): PricingRow =>
    pricingRules[ruleKey(age, type)] ?? ZERO_ROW
  const updateRule = (age: string, type: string, patch: Partial<PricingRow>) =>
    setPricingRules((prev) => ({
      ...prev,
      [ruleKey(age, type)]: { ...(prev[ruleKey(age, type)] ?? ZERO_ROW), ...patch },
    }))

  const mealPrice = (meal: MealType, age: string, type: string): number =>
    mealPrices[mealPriceKey(meal, age, type)] ?? 0
  const updateMealPrice = (meal: MealType, age: string, type: string, price: number) =>
    setMealPrices((prev) => ({ ...prev, [mealPriceKey(meal, age, type)]: price }))

  // The stored price list of an event being viewed read-only (locked edit).
  const storedMealPrice = (meal: MealType, age: string, type: string): number | undefined =>
    (editData?.mealPricingRules ?? []).find(
      (r) => r.mealType === meal && r.ageCategory === age && r.pricingType === type,
    )?.price

  function fieldError(name: keyof EventFormValues): string | null {
    const err = errors[name]
    if (!err) return null
    if (name === 'contactEmail') return t('eventForm.errors.email')
    if (name === 'contactPhone') return t('eventForm.errors.phone')
    if (name === 'endDate')
      return err.type === 'custom'
        ? t('eventForm.errors.endDate')
        : t('eventForm.errors.date')
    if (name === 'startDate') return t('eventForm.errors.date')
    if (name === 'maxRegistrations') return t('eventForm.errors.maxRegistrations')
    if (name === 'mealRegistrationDeadline') return t('eventForm.errors.mealDeadline')
    if (name === 'mealDeadlineDaysBefore') return t('eventForm.errors.mealDeadlineDaysBefore')
    if (name === 'mealDeadlineTime') return t('eventForm.errors.mealDeadlineTime')
    return t('eventForm.errors.required')
  }

  // What a session is sent as: its price while the programme is on and the
  // session ticked, otherwise "no session".
  function sessionPrice(date: string, part: ProgramPart): number | null {
    if (!getValues('programEnabled')) return null
    return programPrices[programKey(date, part)] ?? null
  }
  // A row as it is charged: with no day rate, the rate and its discounts are 0
  // (the server stores the same; the typed values stay in the wizard's state).
  function chargedRule(r: PricingRow): PricingRow {
    return getValues('dailyRateEnabled') === false
      ? { ...ZERO_ROW, nightRate: r.nightRate }
      : r
  }

  // Assemble the full create payload: validated scalars + derived dates + both
  // price lists (participation 12 rows, meals 36 cells) + the per-day meal slots.
  function buildPayload(data: EventCreateInput) {
    return {
      ...data,
      ...deadlinePayload(data),
      // What the event offers. Sent explicitly so the stored event records the
      // admin's actual choice; all three ticked writes exactly the set the
      // column already defaults to, which is what every event carried before.
      participationPricingTypes: enabledParticipationTiers,
      mealPricingTypes: enabledMealTiers,
      dates: days.map((d, i) => ({
        date: d.date,
        label_cs: d.label_cs,
        label_en: d.label_en,
        sortOrder: i + 1,
        // The day's programme sessions (M64) — none at all with the programme off.
        programMorningPrice: sessionPrice(d.date, 'MORNING'),
        programAfternoonPrice: sessionPrice(d.date, 'AFTERNOON'),
        programEveningPrice: sessionPrice(d.date, 'EVENING'),
      })),
      pricingRules: ALL_AGES.flatMap((age) =>
        enabledParticipationTiers.map((type) => {
          const r = chargedRule(rule(age, type))
          return {
            ageCategory: age,
            pricingType: type,
            dailyRate: r.dailyRate,
            nightRate: r.nightRate,
            // Discounts are 15+-only (mirrors the BDC price list). Sending 0 for
            // children is what keeps the engine free of any age branch.
            ...(age === 'AGE_15_PLUS'
              ? {
                  morningArrivalDiscount: r.morningArrivalDiscount,
                  afternoonArrivalDiscount: r.afternoonArrivalDiscount,
                  eveningArrivalDiscount: r.eveningArrivalDiscount,
                  earlyDepartureDiscount: r.earlyDepartureDiscount,
                }
              : {
                  morningArrivalDiscount: 0,
                  afternoonArrivalDiscount: 0,
                  eveningArrivalDiscount: 0,
                  earlyDepartureDiscount: 0,
                }),
          }
        }),
      ),
      mealPricingRules: MEAL_TYPES.flatMap((meal) =>
        ALL_AGES.flatMap((age) =>
          enabledMealTiers.map((type) => ({
            mealType: meal,
            ageCategory: age,
            pricingType: type,
            price: mealPrice(meal, age, type),
          })),
        ),
      ),
      meals: days.flatMap((d) =>
        MEAL_TYPES.map((meal) => ({
          date: d.date,
          mealType: meal,
          // The legacy flat column mirrors the 15+/STANDARD cell (invariant 21).
          price: mealPrice(meal, 'AGE_15_PLUS', 'STANDARD'),
          isClosed: isExcluded(d.date, meal),
        })),
      ),
    }
  }

  // The meal-deadline part of a save (M63a): the mode, and only the values that
  // mode uses. PER_DAY sends the event's CURRENT days only, so a day removed by
  // shortening the dates in step 2 cannot linger and fail the save.
  function deadlinePayload(data: EventCreateInput) {
    const mode = data.mealDeadlineMode ?? 'SINGLE'
    return {
      // Door PINs (M63c) ride along: like the deadline they are editable on a
      // live event. The list covers the CURRENT days only, so a day removed by
      // shortening the dates cannot linger; the flag alone never erases PINs.
      doorPinEnabled: data.doorPinEnabled ?? false,
      // Only rows the keypad can take: with the switch off their errors are not
      // on screen, so an unfinished row is left out rather than refused.
      doorPinsPerDay: doorPinRows.flatMap((r) =>
        DOOR_PIN_RE.test(r.pin.trim())
          ? r.days.filter((d) => days.some((x) => x.date === d)).map((date) => ({ date, pin: r.pin.trim() }))
          : [],
      ),
      mealDeadlineMode: mode,
      mealDeadlineDaysBefore: mode === 'RELATIVE' ? data.mealDeadlineDaysBefore : undefined,
      mealDeadlineTime: mode === 'RELATIVE' ? data.mealDeadlineTime : undefined,
      mealDeadlinesPerDay:
        mode === 'PER_DAY'
          ? days.flatMap((d) => (perDayDeadlines[d.date] ? [{ date: d.date, deadline: perDayDeadlines[d.date]! }] : []))
          : undefined,
    }
  }

  const onValid = async (data: EventCreateInput) => {
    setSubmitError(null)
    setSubmitting(true)
    try {
      // An empty deadline on EDIT means "clear it" (the server distinguishes ''
      // = clear from an absent key = leave unchanged), so the new "clear
      // deadline" button can remove an already-set cut-off.
      const deadline = data.mealRegistrationDeadline ?? ''
      // Body shape:
      //  • create → full assembled payload (POST).
      //  • edit, fully-editable draft → full payload too (centre/dates/pricing/
      //    meals are replaceable while no registration depends on them).
      //  • edit, locked → only the editable scalars (§0 decision 1).
      const url = isEdit ? `/api/admin/events/${editData?.id}` : '/api/admin/events'
      let body: string
      if (!isEdit) {
        body = JSON.stringify(buildPayload(data))
      } else if (canEditRelations) {
        body = JSON.stringify({
          ...buildPayload(data),
          mealRegistrationDeadline: data.mealDeadlineMode === 'SINGLE' ? deadline : '',
        })
      } else {
        body = JSON.stringify({
          title_cs: data.title_cs,
          title_en: data.title_en,
          description_cs: data.description_cs ?? '',
          description_en: data.description_en ?? '',
          contactName: data.contactName ?? '',
          contactPhone: data.contactPhone ?? '',
          contactEmail: data.contactEmail,
          maxRegistrations: data.maxRegistrations,
          // The meal deadline stays editable on a locked event — all three modes
          // (M63a); the server checks per-day values against the stored days.
          ...deadlinePayload(data),
          mealRegistrationDeadline: data.mealDeadlineMode === 'SINGLE' ? deadline : '',
          // Changes no price and no stored row, so editable on a live event too.
          mealHelpOffer: data.mealHelpOffer ?? false,
          // Only a status the admin CHANGED is sent. The form holds the status
          // from when the page was opened; echoing it back on every save let a
          // form opened before another admin closed the event silently publish
          // it again while fixing a typo. Absent means "leave it" to the server.
          ...(data.status !== initial?.status ? { status: data.status } : {}),
        })
      }
      const res = await fetch(url, {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      })
      if (isEdit ? res.ok : res.status === 201) {
        // Confirm what happened (published vs. saved) instead of silently
        // bouncing to the list — the admin gets feedback first. "Published" is
        // reserved for an event that has just BECOME public; one that already was
        // has only been saved, and saying otherwise made a description edit read
        // like it had done something to the event's visibility.
        if (keepsDraft) {
          // The typing still waiting to be written belongs to the event just saved.
          pendingDraft.current = null
          clearNewEventDraft()
        }
        setSuccessKind(data.status === 'PUBLISHED' && !alreadyPublished ? 'published' : 'saved')
        return
      }
      if (res.status === 401) {
        // Signed out while the form was open (an expired session). The typed
        // work is still here — and, for a new event, kept in this browser too.
        setSubmitError(t('eventForm.errors.sessionExpired'))
        return
      }
      if (res.status === 422) {
        const refusal = (await res.clone().json().catch(() => null)) as { error?: string } | null
        if (refusal?.error === 'door_pin_invalid') {
          setSubmitError(t('eventForm.errors.doorPin'))
          setStep(FIELD_STEP.doorPinEnabled)
          return
        }
        if (refusal?.error === 'meal_deadline_invalid') {
          // A per-day meal deadline the server refused (a day the event does not
          // have, or outside its window) — say which setting, on its step.
          setSubmitError(t('eventForm.errors.mealDeadlinePerDay'))
          setStep(FIELD_STEP.mealDeadlineMode)
          return
        }
      }
      if (res.status === 409) {
        const refusal = (await res.json().catch(() => null)) as { error?: string } | null
        setSubmitError(
          refusal?.error === 'event_ended'
            ? t('eventForm.errors.eventEnded')
            : refusal?.error === 'unpublish_refused'
              ? t('eventForm.errors.unpublishRefused')
              : t('eventForm.errors.submitFailed'),
        )
      } else if (res.status === 403) {
        setSubmitError(t('eventForm.errors.forbidden'))
        setStep(0)
      } else if (res.status === 400) {
        // What the server answers for a payload its schema refuses
        // (app/api/_lib/http.ts) — "try again" would be the wrong advice.
        setSubmitError(t('eventForm.validationError'))
      } else {
        setSubmitError(t('eventForm.errors.submitFailed'))
      }
    } catch {
      setSubmitError(t('eventForm.errors.submitFailed'))
    } finally {
      setSubmitting(false)
    }
  }
  const onInvalid = (errs: FieldErrors<EventFormValues>) => {
    const steps = Object.keys(errs).map(
      (k) => FIELD_STEP[k as keyof EventFormValues] ?? 0,
    )
    if (steps.length > 0) setStep(Math.min(...steps))
  }

  // Save flow. "Save and Publish" forces status=PUBLISHED. Going public — and
  // only going public — asks for confirmation first: on an event that is already
  // published there is nothing to warn about, so the save just happens.
  function attemptSave(forcePublish: boolean) {
    setSaveAttempted(true)
    setSubmitError(null)
    // The start-date-in-the-past guard applies whenever the dates are editable
    // (create or a fully-editable draft); a locked event may already have started.
    if (!relationsLocked && getValues('startDate') && getValues('startDate') < todayISO()) {
      setStep(1)
      return
    }
    // A per-day deadline outside its window is caught here, on its own step,
    // rather than as a refusal from the server.
    if (getValues('mealDeadlineMode') === 'PER_DAY' && perDayInvalid.size > 0) {
      setStep(FIELD_STEP.mealDeadlineMode)
      return
    }
    if (getValues('doorPinEnabled') && doorPinInvalid.size > 0) {
      setStep(FIELD_STEP.doorPinEnabled)
      return
    }
    // A programme with no session would promise a charge that is never made.
    if (!relationsLocked && programMissing) {
      setStep(FIELD_STEP.programEnabled)
      return
    }
    if (forcePublish) {
      setStatusBeforePublish(getValues('status'))
      setValue('status', 'PUBLISHED')
    }
    const willPublish = forcePublish || getValues('status') === 'PUBLISHED'
    if (willPublish && !alreadyPublished) {
      setPublishModal(true)
    } else {
      void handleSubmit(onValid, onInvalid)()
    }
  }
  function cancelPublish() {
    setPublishModal(false)
    if (statusBeforePublish) setValue('status', statusBeforePublish)
    setStatusBeforePublish(null)
  }
  function confirmPublish() {
    setPublishModal(false)
    setStatusBeforePublish(null)
    void handleSubmit(onValid, onInvalid)()
  }

  function goToList() {
    router.push(`/${locale}/admin/events`)
    router.refresh()
  }

  // "Next" advances a step — but leaving the Schedule step (index 1) first
  // validates the date range so an invalid term (end before start, missing, or a
  // past start) is caught here, not only at the final save. The schema's
  // end-after-start refinement runs via trigger(); the past-start guard is local.
  async function handleNext() {
    if (step === 1 && !relationsLocked) {
      const datesOk = await trigger(['startDate', 'endDate'])
      if (!datesOk || startInPast) return
    }
    setStep((s) => Math.min(STEP_KEYS.length - 1, s + 1))
  }

  const values = watch()
  const deadlineMode = values.mealDeadlineMode ?? 'SINGLE'
  // The "N days before" fields are hidden outside their mode, but the form would
  // still validate what was left in them — a 9 typed there and then a switch to
  // another mode blocked every save with no visible field to fix. Leaving the
  // mode clears them.
  useEffect(() => {
    if (deadlineMode === 'RELATIVE') return
    if (getValues('mealDeadlineDaysBefore') !== undefined) {
      setValue('mealDeadlineDaysBefore', undefined, { shouldValidate: false })
    }
    if (getValues('mealDeadlineTime')) setValue('mealDeadlineTime', '', { shouldValidate: false })
  }, [deadlineMode, getValues, setValue])
  // RELATIVE: the first event day's resulting deadline, so the admin sees what
  // "2 days before at 14:00" means on the calendar before saving.
  const relativeExample = (() => {
    if (deadlineMode !== 'RELATIVE' || days.length === 0) return null
    const n = values.mealDeadlineDaysBefore
    const time = values.mealDeadlineTime
    if (n === undefined || Number.isNaN(n) || !time) return null
    const first = days[0]!
    const at = dayMealDeadline(
      { mode: 'RELATIVE', single: null, daysBefore: n, time },
      { date: first.date, mealDeadline: null },
    )
    if (!at) return null
    return { day: locale === 'cs' ? first.label_cs : first.label_en, deadline: formatDeadlineDateTime(at.toISOString()) }
  })()
  // The review step's one line for the deadline, in the words of its mode.
  const deadlineSummary = (() => {
    if (deadlineMode === 'RELATIVE') {
      return values.mealDeadlineDaysBefore !== undefined && values.mealDeadlineTime
        ? t('eventForm.settings.relativeSummary', {
            days: values.mealDeadlineDaysBefore,
            time: values.mealDeadlineTime,
          })
        : t('eventForm.settings.noDeadline')
    }
    if (deadlineMode === 'PER_DAY') {
      const set = days.filter((d) => perDayDeadlines[d.date])
      return set.length > 0
        ? set
            .map((d) => `${locale === 'cs' ? d.label_cs : d.label_en}: ${formatIsoDateTime(perDayDeadlines[d.date]!, dateLocale)}`)
            .join('\n')
        : t('eventForm.settings.noDeadline')
    }
    return values.mealRegistrationDeadline
      ? formatIsoDateTime(values.mealRegistrationDeadline, dateLocale)
      : t('eventForm.settings.noDeadline')
  })()
  const selectedCenter = sortedCenters.find((c) => c.id === values.centerId)

  // Everything the admin can type, as one string: stored as the create draft and
  // compared with how the wizard opened (unsaved work → ask before leaving). For
  // the comparison an empty field reads the same whether it holds '' or nothing:
  // registering the e-mail field turns its '' into undefined right after the
  // first render, which must not count as a change nobody made.
  const wizardState = { values, pricingRules, mealPrices, mealExcluded, participationTiers, mealTiers, perDayDeadlines, doorPinRows, programPrices }
  // The programme sessions held on the CURRENT days (a draft's range may have shrunk).
  const programSessionCount = values.programEnabled
    ? days.reduce((n, d) => n + PROGRAM_PARTS.filter((p) => programKey(d.date, p) in programPrices).length, 0)
    : 0
  const programMissing = !!values.programEnabled && programSessionCount === 0
  // Who pays the programme, said from the event's own list (data, never an age
  // assumed here — invariant 15).
  const programPayingAges = editData?.programPayingAges ?? DEFAULT_PROGRAM_PAYING_AGES
  const programPayers = ALL_AGES.filter((a) => programPayingAges.includes(a))
  const programPayersText =
    programPayers.length === ALL_AGES.length
      ? t('eventForm.pricing.programPayersAll')
      : programPayers.length === 0
        ? t('eventForm.pricing.programPayersNone')
        : t('eventForm.pricing.programPayers', { ages: programPayers.map((a) => t(`age.${a}`)).join(', ') })
  // PIN rows that cannot be saved: days ticked without a PIN, or a PIN the
  // keypad cannot take (the server refuses the same).
  // Only days still in the date range count (a draft's range may have shrunk).
  const doorPinInvalid = new Set(
    doorPinRows.flatMap((r, i) =>
      r.days.some((d) => days.some((x) => x.date === d)) && !DOOR_PIN_RE.test(r.pin.trim()) ? [i] : [],
    ),
  )
  // Per-day deadlines outside their window: not before a week ahead of the start,
  // not after their own day (the server checks the same).
  const perDayInvalid = new Set(
    days
      .filter((d) => {
        const v = perDayDeadlines[d.date]
        if (!v) return false
        const day = v.slice(0, 10)
        return day > d.date || (!!values.startDate && day < isoMinusDays(values.startDate, 7))
      })
      .map((d) => d.date),
  )
  const snapshot = JSON.stringify(wizardState)
  const comparable = JSON.stringify(wizardState, (_key, v: unknown) => (v === '' ? undefined : v))
  const [pristineSnapshot] = useState(snapshot)
  const [pristineComparable] = useState(comparable)
  const dirty = comparable !== pristineComparable

  function applySnapshot(data: string) {
    const d = JSON.parse(data) as {
      values: EventFormValues
      pricingRules: Record<string, PricingRow>
      mealPrices: Record<string, number>
      mealExcluded: Record<string, boolean>
      participationTiers: TierFlags
      mealTiers: TierFlags
      perDayDeadlines?: Record<string, string>
      doorPinRows?: DoorPinRow[]
      programPrices?: Record<string, number>
    }
    reset(d.values)
    setPricingRules(d.pricingRules)
    setMealPrices(d.mealPrices)
    setMealExcluded(d.mealExcluded)
    setParticipationTiers(d.participationTiers)
    setMealTiers(d.mealTiers)
    setPerDayDeadlines(d.perDayDeadlines ?? {})
    setDoorPinRows(d.doorPinRows ?? [])
    setProgramPrices(d.programPrices ?? {})
  }

  // Bring back a stored new-event draft once, after hydration (storage is
  // browser-only). One of another admin's is discarded unread, and one whose
  // shape this wizard does not know is discarded too, rather than rendered.
  useEffect(() => {
    if (!keepsDraft || !draftOwnerId) return
    const stored = readNewEventDraft(draftOwnerId)
    if (stored) {
      try {
        // The form drops an emptied optional field from its values (so a key may
        // be missing) and fills what is missing from its defaults; a field that
        // IS there must be of its default's kind. Everything else is rendered as
        // stored and must have the fresh state's shape.
        // A draft written before per-day meal deadlines existed (M63a) has no
        // such map; it gets an empty one rather than being thrown away.
        // Its values likewise get the SINGLE mode it was written under.
        const parsed = JSON.parse(stored.data) as Record<string, unknown> | null
        const parsedValues = parsed?.values
        const restored: Record<string, unknown> | null = parsed
          ? {
              perDayDeadlines: {},
              doorPinRows: [],
              programPrices: {},
              ...parsed,
              values:
                parsedValues && typeof parsedValues === 'object' && !Array.isArray(parsedValues)
                  ? { mealDeadlineMode: 'SINGLE', mealDeadlineTime: '', mealHelpOffer: false, doorPinEnabled: false, dailyRateEnabled: true, programEnabled: false, ...parsedValues }
                  : parsedValues,
            }
          : null
        const fresh = JSON.parse(pristineSnapshot) as Record<string, unknown>
        const freshValues = (fresh.values ?? {}) as Record<string, unknown>
        const restoredValues = restored?.values as Record<string, unknown> | undefined
        if (
          !restored ||
          !matchesShape(restoredValues, {}) ||
          // A field present in both must be of the kind the form starts it as.
          !Object.keys(freshValues).every(
            (k) => restoredValues![k] === undefined || matchesShape(restoredValues![k], freshValues[k]),
          ) ||
          !matchesShape({ ...restored, values: {} }, { ...fresh, values: {} })
        ) {
          throw new Error('draft shape')
        }
        applySnapshot(JSON.stringify(restored))
        ownsDraft.current = true
        setStep(Math.min(Math.max(0, stored.step), STEP_KEYS.length - 1))
        setRestoredAt(stored.savedAt)
      } catch {
        clearNewEventDraft()
      }
    }
    setDraftChecked(true)
    // Once, on mount: the stored draft is read exactly when the wizard opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Only a draft this wizard restored or wrote is its own to clear: a second tab
  // opened untouched must not wipe the one the first tab is filling in.
  const ownsDraft = useRef(false)
  // Typing is written a moment after it stops; what is still waiting is written
  // at once when the page is closed or the wizard unmounts (the language switch
  // re-navigates), so the last words typed are not the ones lost.
  const pendingDraft = useRef<NewEventDraft | null>(null)
  const flushDraft = useCallback(() => {
    const draft = pendingDraft.current
    if (!draft) return
    pendingDraft.current = null
    ownsDraft.current = true
    writeNewEventDraft(draft)
  }, [])
  useEffect(() => {
    pendingDraft.current = null
    if (!keepsDraft || !draftOwnerId || !draftChecked || successKind) return
    if (!dirty) {
      if (ownsDraft.current) clearNewEventDraft()
      return
    }
    pendingDraft.current = { ownerId: draftOwnerId, savedAt: new Date().toISOString(), step, data: snapshot }
    const id = window.setTimeout(flushDraft, 300)
    return () => window.clearTimeout(id)
  }, [keepsDraft, draftOwnerId, draftChecked, successKind, dirty, snapshot, step, flushDraft])
  useEffect(() => {
    window.addEventListener('pagehide', flushDraft)
    return () => {
      window.removeEventListener('pagehide', flushDraft)
      flushDraft()
    }
  }, [flushDraft])

  function startAfresh() {
    if (!window.confirm(t('eventForm.draftDiscardConfirm'))) return
    clearNewEventDraft()
    applySnapshot(pristineSnapshot)
    setRestoredAt(null)
    setSaveAttempted(false)
    setSubmitError(null)
    setStep(0)
  }

  useLeaveGuard(!readOnly && dirty && !successKind, t('eventForm.leaveWarning'))

  // Offered tiers whose discount exceeds the day rate, named for the save step.
  const rowsWithDiscountAboveDayRate = ALL_AGES.flatMap((age) =>
    enabledParticipationTiers
      .filter((type) => values.dailyRateEnabled !== false && discountsAboveDayRate(rule(age, type), age).length > 0)
      .map((type) => `${t(`age.${age}`)} · ${t(`pricingType.${type}`)}`),
  )

  const showSaveProblems = saveAttempted && (Object.keys(errors).length > 0 || submitError !== null)

  return (
    <div className="space-y-6">
      {/* Step indicator (clickable — free navigation across all 7 steps) */}
      {!readOnly && <div className="section-card">
        <p className="text-sm font-medium text-neutral-500">
          {t('eventForm.stepLabel', { current: step + 1, total: STEP_KEYS.length })}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {STEP_KEYS.map((key, i) => (
            <button
              key={key}
              type="button"
              onClick={() => setStep(i)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                i === step
                  ? 'bg-primary-500 text-white'
                  : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
              }`}
            >
              {i + 1}. {t(`eventForm.steps.${key}`)}
            </button>
          ))}
        </div>
      </div>}

      {restoredAt && (
        <div className="flex flex-col gap-3 rounded-lg border border-primary-500/40 bg-primary-50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-neutral-700">
            {t('eventForm.draftRestored', {
              time: new Date(restoredAt).toLocaleString(locale === 'cs' ? 'cs-CZ' : 'en-GB', {
                timeZone: 'Europe/Prague',
                day: 'numeric',
                month: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              }),
            })}
          </p>
          <button type="button" onClick={startAfresh} className="btn-secondary shrink-0">
            {t('eventForm.draftDiscard')}
          </button>
        </div>
      )}

      {showSaveProblems && (
        <div className="rounded-lg border border-danger-500/40 bg-danger-50 p-4" role="alert">
          {submitError && <p className="text-sm font-semibold text-danger-700">{submitError}</p>}
          {Object.keys(errors).length > 0 && (
            <>
              <p className={`text-sm font-semibold text-danger-700 ${submitError ? 'mt-2' : ''}`}>
                {t('eventForm.errorsTitle')}
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-danger-600">
                {Object.keys(errors).map((k) => (
                  <li key={k}>
                    {t(`eventForm.fields.${k}`)}: {fieldError(k as keyof EventFormValues)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {/* ── Step 1 · Basic info ── */}
      {step === 0 && (
        <section className="section-card space-y-5">
          <StepHeading>{t('eventForm.steps.basic')}</StepHeading>

          <TextField label={t('eventForm.fields.center')} error={fieldError('centerId')}>
            {relationsLocked ? (
              // Centre is immutable once a registration depends on it — show it
              // read-only, but keep the value registered so validation passes.
              <>
                <input type="hidden" {...register('centerId')} />
                <div className="bdc-input bg-neutral-50 text-neutral-600">
                  {selectedCenter
                    ? locale === 'cs'
                      ? selectedCenter.name_cs
                      : selectedCenter.name_en
                    : '—'}
                </div>
              </>
            ) : (
              <select className="bdc-input" {...register('centerId')}>
                <option value="">—</option>
                {sortedCenters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {locale === 'cs' ? c.name_cs : c.name_en}
                  </option>
                ))}
              </select>
            )}
          </TextField>

          <div className="grid grid-cols-1 gap-x-6 gap-y-5 md:grid-cols-2">
            <TextField label={t('eventForm.fields.title_cs')} error={fieldError('title_cs')}>
              <input className="bdc-input" {...register('title_cs')} />
            </TextField>
            <TextField label={t('eventForm.fields.title_en')} error={fieldError('title_en')}>
              <input className="bdc-input" {...register('title_en')} />
            </TextField>
            {/* Multi-line: the public detail page renders these with the line
                breaks intact, so the box has to be tall enough to show that the
                breaks are being kept. */}
            <TextField label={t('eventForm.fields.description_cs')} hint="description">
              <textarea rows={5} className="bdc-input" {...register('description_cs')} />
            </TextField>
            <TextField label={t('eventForm.fields.description_en')}>
              <textarea rows={5} className="bdc-input" {...register('description_en')} />
            </TextField>
            <TextField label={t('eventForm.fields.contactName')} hint="contact">
              <input className="bdc-input" {...register('contactName')} />
            </TextField>
            <TextField
              label={t('eventForm.fields.contactPhone')}
              error={fieldError('contactPhone')}
            >
              <input
                type="tel"
                inputMode="tel"
                className="bdc-input"
                {...register('contactPhone')}
              />
            </TextField>
            <TextField
              label={t('eventForm.fields.contactEmail')}
              error={fieldError('contactEmail')}
            >
              <input
                type="email"
                className="bdc-input"
                {...register('contactEmail', {
                  setValueAs: (v) => (v === '' || v == null ? undefined : v),
                })}
              />
            </TextField>
          </div>
        </section>
      )}

      {/* ── Step 2 · Schedule (auto-derived days) ── */}
      {step === 1 && (
        <section className="section-card space-y-5">
          <StepHeading>{t('eventForm.steps.schedule')}</StepHeading>
          <div className="grid grid-cols-1 gap-x-6 gap-y-5 md:grid-cols-2">
            <TextField
              label={t('eventForm.fields.startDate')}
              error={
                startInPast
                  ? t('eventForm.errors.startInPast')
                  : fieldError('startDate')
              }
            >
              <Controller
                control={control}
                name="startDate"
                render={({ field }) => (
                  <DateInput
                    name={field.name}
                    value={field.value ?? ''}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    locale={dateLocale}
                    min={todayISO()}
                    readOnly={relationsLocked}
                    ariaLabel={t('eventForm.fields.startDate')}
                    className={relationsLocked ? 'bg-neutral-50 text-neutral-600' : ''}
                  />
                )}
              />
            </TextField>
            <TextField label={t('eventForm.fields.endDate')} error={fieldError('endDate')}>
              <Controller
                control={control}
                name="endDate"
                render={({ field }) => (
                  <DateInput
                    name={field.name}
                    value={field.value ?? ''}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    locale={dateLocale}
                    min={startDate || todayISO()}
                    readOnly={relationsLocked}
                    ariaLabel={t('eventForm.fields.endDate')}
                    className={relationsLocked ? 'bg-neutral-50 text-neutral-600' : ''}
                  />
                )}
              />
            </TextField>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-neutral-900">
              {t('eventForm.schedule.eventDays')}
            </h3>
            <p className="mt-1 text-sm text-neutral-500">
              {t('eventForm.schedule.derivedNote')}
            </p>
            {days.length === 0 ? (
              <p className="mt-3 text-sm text-neutral-500">
                {t('eventForm.schedule.selectDates')}
              </p>
            ) : (
              <ul className="mt-3 flex flex-wrap gap-2">
                {days.map((d) => (
                  <li
                    key={d.date}
                    className="rounded-lg border border-neutral-200 bg-stone-50 px-3 py-1.5 text-sm text-neutral-700"
                  >
                    {locale === 'cs' ? d.label_cs : d.label_en}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {/* ── Step 3 · Pricing (UI state; engine + defaults in P5) ── */}
      {step === 2 && (
        <section className="section-card space-y-6">
          <StepHeading>{t('eventForm.steps.pricing')}</StepHeading>
          <p className="text-sm text-neutral-500">
            {relationsLocked ? t('eventForm.editLockedNote') : t('eventForm.pricing.intro')}
          </p>

          {/* What the event charges (M64): a day rate and/or its programme sessions.
              Independent — a centre without a day rate prices a day by its
              programme alone. The night rate (accommodation) is always asked. */}
          <fieldset className="rounded-xl border border-neutral-200 p-4">
            <legend className="px-1 text-sm font-semibold text-neutral-900">
              {t('eventForm.pricing.chargesTitle')}
            </legend>
            <div className="flex flex-col gap-3">
              {(['dailyRateEnabled', 'programEnabled'] as const).map((name) => (
                <label key={name} className="flex cursor-pointer items-start gap-2 text-sm text-neutral-800">
                  <input
                    type="checkbox"
                    disabled={relationsLocked}
                    className="mt-0.5 h-4 w-4 accent-primary-600"
                    {...register(name)}
                  />
                  <span>
                    <span className="font-medium">{t(`eventForm.pricing.${name}`)}</span>
                    <span className="block text-xs text-neutral-500">
                      {name === 'programEnabled'
                        ? t('eventForm.pricing.programEnabledNote', { payers: programPayersText })
                        : t('eventForm.pricing.dailyRateEnabledNote')}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {/* Which tiers this event offers for participation/accommodation. Fully
              independent of the meal row in step 4 — nothing propagates either way. */}
          <TierChecklist
            title={t('eventForm.tiers.participationTitle')}
            hint="tiers"
            note={t('eventForm.tiers.participationNote')}
            standardNote={t('eventForm.tiers.standardNote')}
            tiers={participationTiers}
            label={(type) => t(`pricingType.${type}`)}
            disabled={relationsLocked}
            onToggle={toggleParticipationTier}
          />

          {/* The two concepts the price blocks below are made of. */}
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-medium text-neutral-700">
            <span className="inline-flex items-center gap-2">
              {values.dailyRateEnabled !== false
                ? `${t('eventForm.fields.dailyRate')} · ${t('eventForm.fields.nightRate')}`
                : t('eventForm.fields.nightRate')}{' '}
              <HelpHint topic="rates" />
            </span>
            {values.dailyRateEnabled !== false && (
              <span className="inline-flex items-center gap-2">
                {t('eventForm.pricing.discountsLabel')} <HelpHint topic="discounts" />
              </span>
            )}
          </div>

          {/* One block per age category, each carrying the offered tiers. Children
              expose only the daily + night rate; 15+ adds the arrival/departure
              discounts. The engine charges exactly what's entered here. */}
          <div className="space-y-5">
            {ALL_AGES.map((age) => (
              <div
                key={age}
                className="rounded-xl border border-neutral-200 bg-stone-50 p-4"
              >
                <h3 className="text-sm font-semibold text-neutral-900">{t(`age.${age}`)}</h3>
                <div className="mt-3 space-y-3">
                  {enabledParticipationTiers.map((type) => {
                    const stored = (editData?.pricingRules ?? []).find(
                      (r) => r.ageCategory === age && r.pricingType === type,
                    )
                    return (
                      <div
                        key={type}
                        className="rounded-lg border border-neutral-200 bg-white p-3"
                      >
                        <p className="mb-2 text-sm font-semibold text-primary-700">
                          {t(`pricingType.${type}`)}
                        </p>
                        <div
                          className={`grid grid-cols-1 gap-x-6 ${
                            relationsLocked ? 'gap-y-1' : 'gap-y-4'
                          } sm:grid-cols-2 lg:grid-cols-3`}
                        >
                          {shownFieldsForAge(age, values.dailyRateEnabled !== false).map((f) =>
                            relationsLocked ? (
                              <PreviewRow
                                key={f}
                                label={t(`eventForm.fields.${f}`)}
                                value={String(stored?.[f] ?? 0)}
                              />
                            ) : (
                              <TextField key={f} label={t(`eventForm.fields.${f}`)}>
                                <PriceInput
                                  className="bdc-input"
                                  value={rule(age, type)[f]}
                                  onChange={(price) => updateRule(age, type, { [f]: price })}
                                />
                              </TextField>
                            ),
                          )}
                        </div>
                        {!relationsLocked &&
                          values.dailyRateEnabled !== false &&
                          discountsAboveDayRate(rule(age, type), age).length > 0 && (
                          <p className="mt-3 rounded-lg border border-gold-300 bg-gold-50 px-3 py-2 text-sm text-gold-800" role="status">
                            {t('eventForm.pricing.discountAboveDayRate', {
                              fields: discountsAboveDayRate(rule(age, type), age)
                                .map((f) => t(`eventForm.fields.${f}`))
                                .join(', '),
                              rate: rule(age, type).dailyRate,
                              count: discountsAboveDayRate(rule(age, type), age).length,
                            })}
                          </p>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
            <p className="text-xs text-neutral-500">
              {values.dailyRateEnabled !== false
                ? t('eventForm.pricing.childNote')
                : t('eventForm.pricing.nightOnlyNote')}
            </p>
          </div>

          {/* The programme (M64): per event day, which parts hold a session and
              what it costs. Ticking a part prefills the default price. */}
          {values.programEnabled && (
            <div className="space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-neutral-900">{t('eventForm.pricing.programTitle')}</h3>
                <p className="mt-1 text-sm text-neutral-500">{t('eventForm.pricing.programIntro')}</p>
              </div>
              {days.length === 0 ? (
                <p className="text-sm text-neutral-500">{t('eventForm.meals.noDates')}</p>
              ) : (
                <div className="space-y-2">
                  {days.map((d) => {
                    const dayLabel = locale === 'cs' ? d.label_cs : d.label_en
                    return (
                      <div
                        key={d.date}
                        className="grid grid-cols-1 items-start gap-x-4 gap-y-2 rounded-lg border border-neutral-200 bg-white p-3 sm:grid-cols-[9rem_repeat(3,minmax(0,1fr))]"
                      >
                        <span className="text-sm font-medium text-neutral-700">{dayLabel}</span>
                        {PROGRAM_PARTS.map((part) => {
                          const key = programKey(d.date, part)
                          const held = key in programPrices
                          const partLabel = t(`eventForm.pricing.programParts.${part}`)
                          return relationsLocked ? (
                            <span key={part} className="text-sm text-neutral-700">
                              {partLabel}: {held ? `${programPrices[key]} Kč` : '—'}
                            </span>
                          ) : (
                            <div key={part} className="flex min-h-[4.25rem] flex-col items-start gap-1.5">
                              <label className="flex cursor-pointer items-center gap-1.5 text-sm text-neutral-800">
                                <input
                                  type="checkbox"
                                  className="h-4 w-4 accent-primary-600"
                                  checked={held}
                                  onChange={(e) =>
                                    setProgramPrices((cur) => {
                                      const next = { ...cur }
                                      if (e.target.checked) next[key] = DEFAULT_PROGRAM_PRICE
                                      else delete next[key]
                                      return next
                                    })
                                  }
                                />
                                {partLabel}
                              </label>
                              {held && (
                                <PriceInput
                                  value={programPrices[key]!}
                                  ariaLabel={t('eventForm.pricing.programPriceLabel', { part: partLabel, day: dayLabel })}
                                  onChange={(price) => setProgramPrices((cur) => ({ ...cur, [key]: price }))}
                                />
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )
                  })}
                </div>
              )}
              {programMissing && !relationsLocked && (
                <p className="text-sm text-danger-600" role="alert">
                  {t('eventForm.pricing.programMissing')}
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {/* ── Step 4 · Meals: one price list for the event + per-day availability ── */}
      {step === 3 && (
        <section className="section-card space-y-6">
          <StepHeading>{t('eventForm.steps.meals')}</StepHeading>
          <p className="text-sm text-neutral-500">
            {relationsLocked ? t('eventForm.editLockedNote') : t('eventForm.meals.intro')}
          </p>

          {/* Kitchen-help offer (M63b): not part of the price list, so it stays
              editable even when the meals below are locked. */}
          <div className="flex items-start gap-2 rounded-xl border border-neutral-200 bg-stone-50 p-4">
            <label className="flex flex-1 cursor-pointer items-start gap-2 text-sm text-neutral-800">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 rounded border-neutral-300 accent-primary-600"
                {...register('mealHelpOffer')}
              />
              <span>
                <span className="font-medium">{t('eventForm.fields.mealHelpOffer')}</span>
                <span className="block text-xs text-neutral-500">{t('eventForm.meals.helpOfferNote')}</span>
              </span>
            </label>
            <HelpHint topic="mealHelpOffer" align="end" />
          </div>

          {/* The event's meal tiers — its own set, not the one above. A SURPLUS
              stay with SUPPORTED meals is a valid, intended combination. */}
          <TierChecklist
            title={t('eventForm.tiers.mealsTitle')}
            note={t('eventForm.tiers.mealsNote')}
            standardNote={t('eventForm.tiers.standardNote')}
            tiers={mealTiers}
            label={(type) => t(`pricingType.${type}`)}
            disabled={relationsLocked}
            onToggle={toggleMealTier}
          />

          {/* Price list — meal type × (age category × tier). Set once for the whole
              event; the same prices apply on every day it is served. */}
          <div>
            <h3 className="text-sm font-semibold text-neutral-900">
              {t('eventForm.meals.priceListTitle')}
            </h3>
            <p className="mt-1 text-xs text-neutral-500">
              {t('eventForm.meals.priceListNote')}
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[34rem] border-collapse text-sm">
                <thead>
                  <tr>
                    <th className="border-b border-neutral-200 px-2 py-2 text-left font-semibold text-neutral-700">
                      {t('eventForm.pricing.ageCategory')}
                    </th>
                    <th className="border-b border-neutral-200 px-2 py-2 text-left font-semibold text-neutral-700">
                      {t('eventForm.pricing.pricingType')}
                    </th>
                    {MEAL_TYPES.map((meal) => (
                      <th
                        key={meal}
                        className="border-b border-neutral-200 px-2 py-2 text-left font-semibold text-neutral-700"
                      >
                        {t(`mealType.${meal}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ALL_AGES.map((age) =>
                    enabledMealTiers.map((type, ti) => (
                      <tr
                        key={`${age}|${type}`}
                        className={ti === 0 ? 'border-t border-neutral-200' : ''}
                      >
                        <td className="px-2 py-1.5 align-middle text-neutral-800">
                          {ti === 0 ? (
                            <span className="font-semibold text-primary-700">
                              {t(`age.${age}`)}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-2 py-1.5 align-middle text-neutral-600">
                          {t(`pricingType.${type}`)}
                        </td>
                        {MEAL_TYPES.map((meal) => (
                          <td key={meal} className="px-2 py-1.5">
                            {relationsLocked ? (
                              <span className="font-mono tabular-nums text-primary-600">
                                {storedMealPrice(meal, age, type) ?? 0}
                              </span>
                            ) : (
                              <PriceInput
                                ariaLabel={`${t(`age.${age}`)} · ${t(`pricingType.${type}`)} · ${t(`mealType.${meal}`)}`}
                                value={mealPrice(meal, age, type)}
                                onChange={(price) => updateMealPrice(meal, age, type, price)}
                              />
                            )}
                          </td>
                        ))}
                      </tr>
                    )),
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Per-day availability — which slots the event actually serves. This is
              what fixes the event's first and last meal. */}
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-neutral-900">
                {t('eventForm.meals.availabilityTitle')}
              </h3>
              <HelpHint topic="mealExclude" />
            </div>
            {relationsLocked ? (
              <div className="mt-3 space-y-3">
                {(editData?.dates ?? []).map((d) => (
                  <div
                    key={d.id}
                    className="rounded-xl border border-neutral-200 bg-stone-50 p-4"
                  >
                    <p className="text-sm font-semibold text-neutral-900">
                      {t('eventForm.meals.forDate')}:{' '}
                      {locale === 'cs' ? d.label_cs : d.label_en}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {(editData?.meals ?? [])
                        .filter((m) => m.eventDateId === d.id)
                        .map((m) => (
                          <span
                            key={m.id}
                            className={`badge border ${
                              m.isClosed
                                ? 'border-neutral-300 bg-neutral-200 text-neutral-600'
                                : 'border-primary-200 bg-primary-50 text-primary-700'
                            }`}
                          >
                            {t(`mealType.${m.mealType}`)}
                            {m.isClosed ? ` · ${t('eventForm.meals.excluded')}` : ''}
                          </span>
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : days.length === 0 ? (
              <p className="mt-3 text-sm text-neutral-500">{t('eventForm.meals.noDates')}</p>
            ) : (
              <div className="mt-3 space-y-3">
                {days.map((d) => (
                  <div
                    key={d.date}
                    className="rounded-xl border border-neutral-200 bg-stone-50 p-4"
                  >
                    <p className="text-sm font-semibold text-neutral-900">
                      {t('eventForm.meals.forDate')}:{' '}
                      {locale === 'cs' ? d.label_cs : d.label_en}
                    </p>
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                      {MEAL_TYPES.map((meal) => {
                        const excluded = isExcluded(d.date, meal)
                        return (
                          <div
                            key={meal}
                            className={`rounded-lg border border-neutral-200 bg-white p-3 ${
                              excluded ? 'opacity-60' : ''
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-medium text-neutral-800">
                                {t(`mealType.${meal}`)}
                              </span>
                              {excluded && (
                                <span className="badge border border-neutral-300 bg-neutral-200 text-neutral-600">
                                  {t('eventForm.meals.excluded')}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => toggleExcluded(d.date, meal)}
                              className={`mt-2 text-sm font-medium ${
                                excluded
                                  ? 'text-primary-600 hover:text-primary-700'
                                  : 'text-danger-600 hover:text-danger-700'
                              }`}
                            >
                              {excluded
                                ? t('eventForm.meals.include')
                                : t('eventForm.meals.exclude')}
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* ── Step 5 · Settings ── */}
      {step === 4 && (
        <section className="section-card space-y-5">
          <StepHeading>{t('eventForm.steps.settings')}</StepHeading>
          <div className="grid grid-cols-1 gap-x-6 gap-y-5 md:grid-cols-2">
            <TextField
              label={t('eventForm.fields.maxRegistrations')}
              error={fieldError('maxRegistrations')}
              hint="maxRegistrations"
            >
              <input
                type="number"
                min={1}
                className="bdc-input"
                {...register('maxRegistrations', {
                  setValueAs: (v) => (v === '' || v == null ? undefined : Number(v)),
                })}
              />
            </TextField>
            <TextField label={t('eventForm.fields.status')} error={fieldError('status')} hint="status" hintAlign="end">
              <select className="bdc-input" {...register('status')}>
                {STATUSES.filter((s) => s !== 'DRAFT' || canUnpublish).map((s) => (
                  <option key={s} value={s}>
                    {t(`eventStatus.${s}`)}
                  </option>
                ))}
              </select>
            </TextField>
          </div>

          {/* Meal-ordering deadline (optional, M63a: three ways to set it).
              Prague wall-clock throughout; the server stores UTC. */}
          <div className="space-y-4 rounded-xl border border-neutral-200 bg-stone-50 p-4">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-neutral-900">
                  {t('eventForm.fields.mealDeadlineMode')}
                </h3>
                <HelpHint topic="mealDeadline" />
              </div>
              <div className="mt-3 flex flex-col gap-2">
                {MEAL_DEADLINE_MODES.map((mode) => (
                  <label key={mode} className="flex cursor-pointer items-start gap-2 text-sm text-neutral-800">
                    <input
                      type="radio"
                      value={mode}
                      className="mt-0.5 h-4 w-4 accent-primary-600"
                      {...register('mealDeadlineMode')}
                    />
                    <span>
                      <span className="font-medium">{t(`eventForm.settings.mode.${mode}`)}</span>
                      <span className="block text-xs text-neutral-500">
                        {t(`eventForm.settings.modeNote.${mode}`)}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            {deadlineMode === 'SINGLE' && (
              <TextField
                label={t('eventForm.fields.mealRegistrationDeadline')}
                error={fieldError('mealRegistrationDeadline')}
              >
                <Controller
                  control={control}
                  name="mealRegistrationDeadline"
                  render={({ field }) => (
                    <DateTimeInput
                      name={field.name}
                      value={field.value ?? ''}
                      onChange={(v) => field.onChange(v === '' ? undefined : v)}
                      onBlur={field.onBlur}
                      locale={dateLocale}
                      min={startDate ? isoMinusDays(startDate, 7) : undefined}
                      max={endDate || undefined}
                      ariaLabel={t('eventForm.fields.mealRegistrationDeadline')}
                    />
                  )}
                />
                {watch('mealRegistrationDeadline') ? (
                  <button
                    type="button"
                    onClick={() =>
                      setValue('mealRegistrationDeadline', '', { shouldValidate: false })
                    }
                    className="mt-2 text-sm font-medium text-danger-600 hover:text-danger-700"
                  >
                    {t('eventForm.settings.clearDeadline')}
                  </button>
                ) : null}
                <p className="mt-1 text-xs text-neutral-500">
                  {t('eventForm.settings.mealDeadlineNote')}
                </p>
              </TextField>
            )}

            {deadlineMode === 'RELATIVE' && (
              <div className="space-y-2">
                <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
                  <TextField
                    label={t('eventForm.fields.mealDeadlineDaysBefore')}
                    error={fieldError('mealDeadlineDaysBefore')}
                  >
                    <input
                      type="number"
                      min={0}
                      max={7}
                      className="bdc-input"
                      {...register('mealDeadlineDaysBefore', {
                        setValueAs: (v) => (v === '' || v == null ? undefined : Number(v)),
                      })}
                    />
                  </TextField>
                  <TextField
                    label={t('eventForm.fields.mealDeadlineTime')}
                    error={fieldError('mealDeadlineTime')}
                  >
                    <Controller
                      control={control}
                      name="mealDeadlineTime"
                      render={({ field }) => (
                        <TimeInput
                          name={field.name}
                          value={field.value ?? ''}
                          onChange={field.onChange}
                          onBlur={field.onBlur}
                          ariaLabel={t('eventForm.fields.mealDeadlineTime')}
                        />
                      )}
                    />
                  </TextField>
                </div>
                <p className="text-xs text-neutral-500">{t('eventForm.settings.relativeNote')}</p>
                {relativeExample && (
                  <p className="text-sm text-neutral-700">
                    {t('eventForm.settings.relativeExample', relativeExample)}
                  </p>
                )}
              </div>
            )}

            {deadlineMode === 'PER_DAY' && (
              <div className="space-y-3">
                <p className="text-xs text-neutral-500">{t('eventForm.settings.perDayNote')}</p>
                {days.length === 0 ? (
                  <p className="text-sm text-neutral-500">{t('eventForm.meals.noDates')}</p>
                ) : (
                  days.map((d) => (
                    <div key={d.date} className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[10rem_1fr_auto]">
                      <span className="text-sm font-medium text-neutral-700">
                        {locale === 'cs' ? d.label_cs : d.label_en}
                      </span>
                      <DateTimeInput
                        name={`perDayDeadline.${d.date}`}
                        ariaLabel={`${t('eventForm.fields.mealRegistrationDeadline')} — ${locale === 'cs' ? d.label_cs : d.label_en}`}
                        locale={dateLocale}
                        min={startDate ? isoMinusDays(startDate, 7) : undefined}
                        max={d.date}
                        value={perDayDeadlines[d.date] ?? ''}
                        onChange={(v) => setPerDayDeadlines((cur) => ({ ...cur, [d.date]: v }))}
                      />
                      {perDayDeadlines[d.date] ? (
                        <button
                          type="button"
                          onClick={() => setPerDayDeadlines((cur) => ({ ...cur, [d.date]: '' }))}
                          className="text-sm font-medium text-danger-600 hover:text-danger-700"
                        >
                          {t('eventForm.settings.clearDeadline')}
                        </button>
                      ) : (
                        <span className="text-xs text-neutral-400">{t('eventForm.settings.noDeadline')}</span>
                      )}
                      {perDayInvalid.has(d.date) && (
                        <p className="text-sm text-danger-600 sm:col-span-3">
                          {t('eventForm.errors.mealDeadlinePerDay')}
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Door PINs (M63c): the admin's own data, mailed to registrants for
              the days of their stay; never shown on the public site. */}
          <div className="space-y-3 rounded-xl border border-neutral-200 bg-stone-50 p-4">
            <div className="flex items-start gap-2">
              <label className="flex flex-1 cursor-pointer items-start gap-2 text-sm text-neutral-800">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-neutral-300 accent-primary-600"
                  {...register('doorPinEnabled')}
                />
                <span>
                  <span className="font-medium">{t('eventForm.fields.doorPinEnabled')}</span>
                  <span className="block text-xs text-neutral-500">{t('eventForm.settings.doorPinNote')}</span>
                </span>
              </label>
              <HelpHint topic="doorPins" align="end" />
            </div>
            {values.doorPinEnabled && (
              <div className="space-y-3">
                {days.length === 0 && <p className="text-sm text-neutral-500">{t('eventForm.meals.noDates')}</p>}
                {days.length > 0 &&
                  doorPinRows.map((row, i) => (
                    <div key={i} className="rounded-lg border border-neutral-200 bg-white p-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <input
                          type="text"
                          aria-label={t('eventForm.settings.doorPinLabel')}
                          placeholder={t('eventForm.settings.doorPinLabel')}
                          className="bdc-input max-w-[12rem]"
                          value={row.pin}
                          maxLength={20}
                          onChange={(e) =>
                            setDoorPinRows((cur) => cur.map((r, j) => (j === i ? { ...r, pin: e.target.value } : r)))
                          }
                        />
                        <button
                          type="button"
                          onClick={() => setDoorPinRows((cur) => cur.filter((_, j) => j !== i))}
                          className="text-sm font-medium text-danger-600 hover:text-danger-700"
                        >
                          {t('eventForm.settings.doorPinRemove')}
                        </button>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                        {days.map((d) => {
                          const takenElsewhere = doorPinRows.some((r, j) => j !== i && r.days.includes(d.date))
                          return (
                            <label
                              key={d.date}
                              className={`flex items-center gap-1.5 text-sm ${takenElsewhere ? 'text-neutral-400' : 'cursor-pointer text-neutral-800'}`}
                            >
                              <input
                                type="checkbox"
                                className="h-4 w-4 accent-primary-600"
                                data-testid={`door-pin-${i}-${d.date}`}
                                checked={row.days.includes(d.date)}
                                disabled={takenElsewhere}
                                onChange={() =>
                                  setDoorPinRows((cur) =>
                                    cur.map((r, j) =>
                                      j === i
                                        ? { ...r, days: r.days.includes(d.date) ? r.days.filter((x) => x !== d.date) : [...r.days, d.date].sort() }
                                        : r,
                                    ),
                                  )
                                }
                              />
                              {locale === 'cs' ? d.label_cs : d.label_en}
                            </label>
                          )
                        })}
                      </div>
                      {doorPinInvalid.has(i) && (
                        <p className="mt-2 text-sm text-danger-600">{t('eventForm.errors.doorPin')}</p>
                      )}
                    </div>
                  ))}
                {days.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDoorPinRows((cur) => [...cur, { pin: '', days: [] }])}
                    className="btn-secondary"
                  >
                    {doorPinRows.length === 0 ? t('eventForm.settings.doorPinFirst') : t('eventForm.settings.doorPinAdd')}
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* ── Step 6 · Preview ── */}
      {step === REVIEW_STEP && (
        <section className="section-card space-y-5">
          <StepHeading>{t('eventForm.steps.preview')}</StepHeading>
          {!readOnly && (
            <p className="text-sm text-neutral-500">{t('eventForm.preview.intro')}</p>
          )}

          <PreviewBlock title={t('eventForm.preview.basic')}>
            <PreviewRow
              label={t('eventForm.fields.center')}
              value={selectedCenter ? (locale === 'cs' ? selectedCenter.name_cs : selectedCenter.name_en) : ''}
            />
            <PreviewRow label={t('eventForm.fields.title_cs')} value={values.title_cs} />
            <PreviewRow label={t('eventForm.fields.title_en')} value={values.title_en} />
            <PreviewRow label={t('eventForm.fields.description_cs')} value={values.description_cs} />
            <PreviewRow label={t('eventForm.fields.description_en')} value={values.description_en} />
            <PreviewRow label={t('eventForm.fields.contactName')} value={values.contactName} />
            <PreviewRow label={t('eventForm.fields.contactPhone')} value={values.contactPhone} />
            <PreviewRow label={t('eventForm.fields.contactEmail')} value={values.contactEmail} />
          </PreviewBlock>

          <PreviewBlock title={t('eventForm.preview.schedule')}>
            <PreviewRow
              label={t('eventForm.fields.startDate')}
              value={values.startDate && formatIsoDate(values.startDate, dateLocale)}
            />
            <PreviewRow
              label={t('eventForm.fields.endDate')}
              value={values.endDate && formatIsoDate(values.endDate, dateLocale)}
            />
            {days.length > 0 && (
              <PreviewRow
                label={t('eventForm.schedule.eventDays')}
                value={days
                  .map((d) => (locale === 'cs' ? d.label_cs : d.label_en))
                  .join(' · ')}
              />
            )}
            <PreviewRow
              label={t('eventForm.fields.mealRegistrationDeadline')}
              value={deadlineSummary}
            />
            <PreviewRow
              label={t('eventForm.preview.doorPins')}
              value={
                values.doorPinEnabled
                  ? doorPinRows
                      .filter((r) => r.pin.trim() && r.days.length > 0)
                      .map(
                        (r) =>
                          `${r.pin.trim()}: ${r.days
                            .map((day) => days.find((x) => x.date === day))
                            .filter((x) => x !== undefined)
                            .map((x) => (locale === 'cs' ? x.label_cs : x.label_en))
                            .join(', ')}`,
                      )
                      .join('\n') || t('eventForm.settings.doorPinNone')
                  : t('eventForm.preview.no')
              }
            />
          </PreviewBlock>

          <PreviewBlock title={t('eventForm.preview.pricing')}>
            <PreviewRow
              label={t('eventForm.pricing.dailyRateEnabled')}
              value={values.dailyRateEnabled !== false ? t('eventForm.preview.yes') : t('eventForm.preview.no')}
            />
            {ALL_AGES.flatMap((age) =>
              enabledParticipationTiers.map((type) => (
                <PreviewRow
                  key={`${age}|${type}`}
                  label={`${t(`age.${age}`)} · ${t(`pricingType.${type}`)}`}
                  value={shownFieldsForAge(age, values.dailyRateEnabled !== false)
                    .map((f) => `${t(`eventForm.fields.${f}`)} ${rule(age, type)[f]}`)
                    .join(' · ')}
                />
              )),
            )}
          </PreviewBlock>

          <PreviewBlock title={t('eventForm.pricing.programEnabled')}>
            {!values.programEnabled ? (
              <p className="text-sm text-neutral-500">{t('eventForm.preview.no')}</p>
            ) : (
              days.map((d) => (
                <PreviewRow
                  key={d.date}
                  label={locale === 'cs' ? d.label_cs : d.label_en}
                  value={
                    PROGRAM_PARTS.filter((part) => programKey(d.date, part) in programPrices)
                      .map(
                        (part) =>
                          `${t(`eventForm.pricing.programParts.${part}`)} ${programPrices[programKey(d.date, part)]} Kč`,
                      )
                      .join(' · ') || '—'
                  }
                />
              ))
            )}
          </PreviewBlock>

          <PreviewBlock title={t('eventForm.preview.mealPrices')}>
            {ALL_AGES.flatMap((age) =>
              enabledMealTiers.map((type) => (
                <PreviewRow
                  key={`${age}|${type}`}
                  label={`${t(`age.${age}`)} · ${t(`pricingType.${type}`)}`}
                  value={MEAL_TYPES.map(
                    (meal) => `${t(`mealType.${meal}`)} ${mealPrice(meal, age, type)}`,
                  ).join(' · ')}
                />
              )),
            )}
          </PreviewBlock>

          <PreviewBlock title={t('eventForm.preview.meals')}>
            <PreviewRow
              label={t('eventForm.fields.mealHelpOffer')}
              value={values.mealHelpOffer ? t('eventForm.preview.yes') : t('eventForm.preview.no')}
            />
            {days.length === 0 ? (
              <p className="text-sm text-neutral-500">{t('eventForm.preview.noMeals')}</p>
            ) : (
              days.map((d) => (
                <PreviewRow
                  key={d.date}
                  label={locale === 'cs' ? d.label_cs : d.label_en}
                  value={MEAL_TYPES.map((meal) =>
                    isExcluded(d.date, meal)
                      ? `${t(`mealType.${meal}`)} —`
                      : t(`mealType.${meal}`),
                  ).join(' · ')}
                />
              ))
            )}
          </PreviewBlock>

          <PreviewBlock title={t('eventForm.preview.settings')}>
            <PreviewRow
              label={t('eventForm.fields.maxRegistrations')}
              value={values.maxRegistrations != null ? String(values.maxRegistrations) : ''}
            />
            <PreviewRow
              label={t('eventForm.fields.status')}
              value={t(`eventStatus.${values.status}`)}
            />
          </PreviewBlock>
        </section>
      )}

      {/* ── Step 7 · Save ── */}
      {step === 6 && (
        <section className="section-card space-y-4">
          <StepHeading>{t('eventForm.steps.save')}</StepHeading>
          {!relationsLocked && rowsWithDiscountAboveDayRate.length > 0 && (
            <p className="rounded-lg border border-gold-300 bg-gold-50 px-3 py-2 text-sm text-gold-800" role="status">
              {t('eventForm.pricing.discountAboveDayRateSummary', {
                rows: rowsWithDiscountAboveDayRate.join(', '),
              })}
            </p>
          )}
          {/* An already-published event gets ONE button. The two differ only in
              that "save and publish" FORCES status=PUBLISHED — which on a public
              event is either a no-op or, worse, silently undoes a status the
              admin just moved to closed on the previous step. "Save changes"
              respects whatever they chose, which covers every case here. */}
          <div className="flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={() => attemptSave(false)}
              disabled={submitting}
              className={`disabled:cursor-not-allowed disabled:opacity-50 ${
                alreadyPublished ? 'btn-primary' : 'btn-secondary'
              }`}
            >
              {alreadyPublished ? t('eventForm.saveChanges') : t('eventForm.save')}
            </button>
            {!alreadyPublished && (
              <button
                type="button"
                onClick={() => attemptSave(true)}
                disabled={submitting}
                className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
              >
                {t('eventForm.saveAndPublish')}
              </button>
            )}
          </div>
        </section>
      )}

      {/* ── Step nav ── */}
      {!readOnly && <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setStep((s) => Math.max(0, s - 1))}
          disabled={step === 0}
          className="btn-secondary disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t('eventForm.prev')}
        </button>
        {step < STEP_KEYS.length - 1 && (
          <button type="button" onClick={() => void handleNext()} className="btn-primary">
            {t('eventForm.next')}
          </button>
        )}
      </div>}

      {/* Publish confirmation (status PUBLISHED or "Save and Publish") */}
      {publishModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/60 p-4 backdrop-blur-sm"
          onClick={cancelPublish}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="font-serif text-xl font-semibold text-neutral-900">
              {t('eventForm.publishConfirmTitle')}
            </h2>
            <div className="mt-2 mb-4 h-0.5 w-10 rounded bg-primary-500" />
            <p className="text-sm text-neutral-600">{t('eventForm.publishConfirmBody')}</p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={cancelPublish}
                className="btn-secondary"
              >
                {t('eventForm.publishCancel')}
              </button>
              <button type="button" onClick={confirmPublish} className="btn-primary">
                {t('eventForm.publishConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Post-save confirmation — what happened (published vs. saved), then on to
          the list. Replaces the old silent redirect (task: show feedback first). */}
      {successKind && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h2 className="font-serif text-xl font-semibold text-neutral-900">
              {t(`eventForm.success.${successKind}Title`)}
            </h2>
            <div className="mt-2 mb-4 h-0.5 w-10 rounded bg-primary-500" />
            <p className="text-sm text-neutral-600">
              {t(`eventForm.success.${successKind}Body`)}
            </p>
            <div className="mt-6 flex justify-end">
              <button type="button" onClick={goToList} className="btn-primary">
                {t('eventForm.success.toList')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Local presentational helpers (design-system classes only) ──

function StepHeading({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <h2 className="font-serif text-xl font-semibold text-neutral-900">{children}</h2>
      <div className="mt-2 h-0.5 w-10 rounded bg-primary-500" />
    </div>
  )
}

function TextField({
  label,
  error,
  hint,
  hintAlign,
  children,
}: {
  label: string
  error?: string | null
  // A "?" beside the label — outside it, so the label text stays exactly `label`.
  hint?: HelpHintTopic
  hintAlign?: 'start' | 'end'
  children: React.ReactNode
}) {
  return (
    <div>
      {hint ? (
        <div className="flex items-center gap-2">
          <span className="form-label">{label}</span>
          <span className="mb-2">
            <HelpHint topic={hint} align={hintAlign} />
          </span>
        </div>
      ) : (
        <span className="form-label">{label}</span>
      )}
      {children}
      {error && <p className="mt-1 text-sm text-danger-600">{error}</p>}
    </div>
  )
}

// One event's offered tiers, for a single step. STANDARD renders ticked and
// disabled with a hint saying it is always available, so it reads as "included
// by definition" rather than as a checkbox that will not move.
function TierChecklist({
  title,
  hint,
  note,
  standardNote,
  tiers,
  label,
  disabled,
  onToggle,
}: {
  title: string
  hint?: HelpHintTopic
  note: string
  standardNote: string
  tiers: TierFlags
  label: (type: MockPricingType) => string
  disabled: boolean
  onToggle: (type: MockPricingType) => void
}) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-stone-50 p-4">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold text-neutral-900">{title}</h3>
        {hint && <HelpHint topic={hint} />}
      </div>
      <p className="mt-1 text-xs text-neutral-500">{note}</p>
      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
        {PRICING_TYPES.map((type) => {
          const fixed = disabled || type === 'STANDARD'
          return (
            <label
              key={type}
              className={`flex items-center gap-2 text-sm ${
                fixed ? 'cursor-default text-neutral-500' : 'cursor-pointer text-neutral-800'
              }`}
            >
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-neutral-300 accent-primary-600"
                checked={tiers[type]}
                disabled={fixed}
                onChange={() => onToggle(type)}
              />
              <span className="font-medium">{label(type)}</span>
              {type === 'STANDARD' && (
                <span className="text-xs font-normal text-neutral-400">({standardNote})</span>
              )}
            </label>
          )
        })}
      </div>
    </div>
  )
}

function PreviewBlock({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-stone-50 p-4">
      <h3 className="mb-2 text-sm font-semibold text-neutral-900">{title}</h3>
      <div className="space-y-1">{children}</div>
    </div>
  )
}

function PreviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-2 text-sm">
      <span className="text-neutral-500">{label}</span>
      {/* The description is multi-line and the public page keeps its breaks, so
          the review step has to show them too — otherwise the last screen before
          publishing is the one place the text looks different from the result. */}
      <span className="whitespace-pre-line text-right text-neutral-900">{value || '—'}</span>
    </div>
  )
}
