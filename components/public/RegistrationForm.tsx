'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Controller,
  useFieldArray,
  useForm,
  type FieldPath,
  type Resolver,
  type UseFormRegister,
} from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useLocale, useTranslations } from 'next-intl'
import {
  calculatePriceSchema,
  registrationSubmitSchema,
  type RegistrationSubmitInput,
} from '@/lib/validation'
import { isMealDayClosed } from '@/lib/utils/mealDeadline'
import { getAvailableMealIds } from '@/lib/utils/mealAvailability'
import { resolveMealPrice } from '@/lib/utils/mealPrice'
import { useDebounce } from '@/lib/utils/useDebounce'
import GdprModal from './GdprModal'
import ParticipationPriceModal from './ParticipationPriceModal'
import type {
  CenterDTO,
  EventDateDTO,
  EventMealDTO,
  MealPricingRuleDTO,
  PricingRuleDTO,
} from '@/lib/types'

// The working form type loosens two fields so they can be empty in the working
// state, while the zodResolver still enforces them on submit:
//  - gdprConsent: `z.literal(true)` in the schema, but the checkbox starts unchecked.
//  - participant.mealType: a required enum. It starts on MEAT (see makeParticipant),
//    but the type stays optional so a cleared value is caught by the resolver
//    rather than assumed. Everything else mirrors the schema's inferred type.
type RegistrationParticipantValue = Omit<
  RegistrationSubmitInput['participants'][number],
  'mealType'
> & { mealType?: 'MEAT' | 'VEGETARIAN' }
type RegistrationFormValues = Omit<RegistrationSubmitInput, 'gdprConsent' | 'participants'> & {
  gdprConsent: boolean
  participants: RegistrationParticipantValue[]
}

// Shape we read from /calculate-price. The stub returns { totalPrice: 0,
// participants: [] }; real per-participant fields arrive in B7. Read-only.
type PriceResponse = {
  totalPrice: number
  participants: Array<{
    participationPrice?: number
    mealPrice?: number
    subtotal?: number
  }>
}

type Props = {
  eventId: string
  dates: EventDateDTO[]
  meals: EventMealDTO[]
  centers: CenterDTO[]
  pricingRules: PricingRuleDTO[]
  mealPricingRules: MealPricingRuleDTO[]
  // The two INDEPENDENT tier sets this event offers (invariant 22): which tiers a
  // person may pick for their stay, and which for their meals. Each is offered on
  // its own — choosing surplus accommodation must not force surplus meals.
  participationPricingTypes: string[]
  mealPricingTypes: string[]
  // UTC ISO meal-ordering cut-off (or null). Past it, meal selection is disabled
  // (the server is authoritative — it strips meals submitted after the deadline).
  mealRegistrationDeadline: string | null
  // Whether the event asks for kitchen help (M63b): per participant and per meal
  // of their stay, "I'll help prepare" / "I'll cook". Optional for older callers.
  mealHelpOffer?: boolean
  // Who pays the programme sessions (M64); the session prices travel on `dates`.
  // Optional for older callers — absent, the price popup shows no programme.
  programPayingAges?: string[]
}

const AGE_CATEGORIES = ['AGE_0_3', 'AGE_4_7', 'AGE_8_14', 'AGE_15_PLUS'] as const
const PRICING_TYPES = ['STANDARD', 'SUPPORTED', 'SURPLUS'] as const
const ARRIVAL_TIMES = ['MORNING', 'AFTERNOON', 'EVENING'] as const
const EARLY_DEPARTURE = ['NONE', 'AFTER_BREAKFAST'] as const
const MEAL_TYPES = ['MEAT', 'VEGETARIAN'] as const
const MAX_PARTICIPANTS = 10
// A day's meals in the order they are eaten. The event's meal rows arrive in
// whatever order the database returns them, which once listed a Sunday as
// lunch, dinner, breakfast.
const MEAL_SLOT_ORDER: Record<string, number> = { BREAKFAST: 0, LUNCH: 1, DINNER: 2 }

const mealTypeLabelKey: Record<string, string> = {
  MEAT: 'meal_meat',
  VEGETARIAN: 'meal_vegetarian',
}

const ageLabelKey: Record<string, string> = {
  AGE_0_3: 'age_0_3',
  AGE_4_7: 'age_4_7',
  AGE_8_14: 'age_8_14',
  AGE_15_PLUS: 'age_15_plus',
}
const pricingLabelKey: Record<string, string> = {
  STANDARD: 'price_standard',
  SUPPORTED: 'price_supported',
  SURPLUS: 'price_surplus',
}
const arrivalLabelKey: Record<string, string> = {
  MORNING: 'arrival_morning',
  AFTERNOON: 'arrival_afternoon',
  EVENING: 'arrival_evening',
}
const earlyLabelKey: Record<string, string> = {
  NONE: 'early_none',
  AFTER_BREAKFAST: 'early_after_breakfast',
}
const mealLabelKey: Record<string, string> = {
  BREAKFAST: 'meal_breakfast',
  LUNCH: 'meal_lunch',
  DINNER: 'meal_dinner',
}

function makeParticipant(): RegistrationFormValues['participants'][number] {
  // The diet starts on MEAT: an unselected diet blocked the submit, and people
  // hunted for the one radio they had missed. Vegetarians switch it with a click.
  // Both tiers start STANDARD: it is every event's mandatory tier (invariant 22),
  // so it is the one default that is always a valid choice, and it is what gets
  // submitted for a half whose selector is not rendered at all.
  return {
    fullName: '',
    ageCategory: 'AGE_15_PLUS',
    pricingType: 'STANDARD',
    mealPricingType: 'STANDARD',
    mealType: 'MEAT',
    mealIds: [],
    helpPrepMealIds: [],
    cookMealIds: [],
  }
}

// The tiers actually on offer for one half of the price. An EMPTY set means "all
// three" — validation forbids storing one, so it can only be a data anomaly, and
// mirroring the submit service's reading of it (modules/registrations) keeps the
// form from hiding a choice the server would happily accept.
function offeredTiers(set: string[]): readonly string[] {
  const offered = PRICING_TYPES.filter((t) => set.includes(t))
  return offered.length > 0 ? offered : PRICING_TYPES
}

// A tick list as an array whatever the form library holds for it.
function idsOf(value: unknown): string[] {
  return Array.isArray(value) ? (value as string[]) : []
}

function formatCzk(value: number): string {
  return `${value} CZK`
}

export default function RegistrationForm({
  eventId,
  dates,
  meals,
  centers,
  pricingRules,
  mealPricingRules,
  participationPricingTypes,
  mealPricingTypes,
  mealRegistrationDeadline,
  mealHelpOffer = false,
  programPayingAges = [],
}: Props) {
  const t = useTranslations('form')
  const locale = useLocale()

  // One selector per half, and only when there is something to choose. A set of
  // exactly one tier is always [STANDARD] (invariant 22), so the single-tier
  // event — by far the most common — renders NO tier selector at all rather than
  // a radio group with one option, which is noise, not a choice.
  const participationTiers = useMemo(
    () => offeredTiers(participationPricingTypes),
    [participationPricingTypes],
  )
  const mealTiers = useMemo(() => offeredTiers(mealPricingTypes), [mealPricingTypes])

  // Meal ordering closes per DAY (M63a): each date carries its resolved deadline
  // (lib/utils/mealDeadline). A date without one — a bare list from an older
  // caller — falls back to the event's single deadline, the pre-M63 rule.
  // `now` ticks every 30 s, so a day whose deadline passes while the form is open
  // closes on screen too (its ticked meals are unticked by the effect below and
  // the price follows) instead of being dropped silently by the server on send.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  const closedDayIds = useMemo(
    () =>
      new Set(
        dates
          .filter((d) =>
            isMealDayClosed(d.mealDeadline !== undefined ? d.mealDeadline : mealRegistrationDeadline, now),
          )
          .map((d) => d.id),
      ),
    [dates, mealRegistrationDeadline, now],
  )
  // Only days that serve something count: a day with no open meal slot (the
  // Sunday after a weekend course) can never make "every day closed" false.
  const servingDayIds = useMemo(
    () => new Set(meals.filter((m) => !m.isClosed).map((m) => m.eventDateId)),
    [meals],
  )
  const allDaysClosed =
    servingDayIds.size > 0 && [...servingDayIds].every((id) => closedDayIds.has(id))

  const sortedDates = useMemo(
    () => [...dates].sort((a, b) => a.sortOrder - b.sortOrder),
    [dates],
  )
  const dateLabelById = useMemo(() => {
    const map: Record<string, string> = {}
    for (const d of dates) map[d.id] = locale === 'cs' ? d.label_cs : d.label_en
    return map
  }, [dates, locale])

  // An event of a single day has no night on site (see hasAccommodation below).
  const oneDayEvent = dates.length === 1
  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<RegistrationFormValues, unknown, RegistrationSubmitInput>({
    // Boundary cast: the schema's input type pins gdprConsent to `true`
    // (z.literal(true)), but the checkbox must start unchecked. The form works
    // in RegistrationFormValues (gdprConsent: boolean) and the resolver still
    // enforces literal-true, producing RegistrationSubmitInput on submit.
    resolver: zodResolver(registrationSubmitSchema) as unknown as Resolver<
      RegistrationFormValues,
      unknown,
      RegistrationSubmitInput
    >,
    defaultValues: {
      // The two DATE fields start unselected — nothing can guess them, and the
      // resolver refuses a submit without both. The rest of the stay is pre-set to
      // the ordinary BDC weekend, because those are the fields a registrant skips.
      // `hasAccommodation` is the reason: it is a boolean, so an untouched form
      // submitted perfectly happily and arrived meaning "no bed" — a real answer
      // nobody had given. Pre-selecting the common case makes an untouched form
      // mean what it looks like it means, and anyone whose stay differs clicks
      // exactly as they did before.
      //   • arrivalTime MORNING — arrive in the morning of the arrival date;
      //     it is also the only value that leaves every meal of that day on offer,
      //     so the meal grid starts complete instead of missing its first day.
      //   • earlyDeparture NONE — leave in the evening, i.e. no early departure.
      //   • hasAccommodation true — people register for a residential weekend.
      //     A one-day event has no night to sleep through, so there the question
      //     is not asked and the answer is "no bed".
      // The server re-prices all of it regardless (invariants 3–4); a default here
      // changes what is submitted, never what it costs.
      eventId,
      arrivalDateId: '',
      arrivalTime: 'MORNING',
      departureDateId: '',
      earlyDeparture: 'NONE',
      hasAccommodation: !oneDayEvent,
      honeypot: '',
      idempotencyKey: '',
      // No home centre is pre-selected: the first in the list (Brno) used to be
      // stored for everyone who never touched the picker.
      centerId: '',
      email: '',
      gdprConsent: false,
      participants: [makeParticipant()],
    },
  })

  const { fields, append, remove } = useFieldArray({ control, name: 'participants' })
  // Which participants' kitchen-help section is unfolded, by the field's own id
  // (indices shift when a person is removed). Folded by default: most people do
  // not offer, and the full list of meals took a screen of their form.
  const [helpOpen, setHelpOpen] = useState<Record<string, boolean>>({})

  const [price, setPrice] = useState<PriceResponse | null>(null)
  const [priceLoading, setPriceLoading] = useState(false)
  // What the success panel needs from the accepted submit: the human-readable
  // number to quote, whether the confirmation actually went out, and the address
  // it went to. Email failure never rolls the registration back (invariant 6),
  // so the panel has to be able to say so — otherwise a Resend outage leaves the
  // registrant with no number, no email and no idea either happened.
  const [submitted, setSubmitted] = useState<
    { registrationNumber: string | null; confirmationSent: boolean; mealsDropped: boolean; email: string } | null
  >(null)
  const [submitError, setSubmitError] = useState<'submit' | 'capacity' | 'rateLimited' | null>(null)
  const [gdprOpen, setGdprOpen] = useState(false)
  // Which participant's participation-price breakdown popup is open (index | null).
  const [participationInfo, setParticipationInfo] = useState<number | null>(null)

  // idempotencyKey (invariant 14): generated client-side on mount to avoid an
  // SSR/CSR hydration mismatch — kept in form state, never rendered to the DOM.
  useEffect(() => {
    setValue('idempotencyKey', crypto.randomUUID())
  }, [setValue])

  // ─── Dynamic meal availability by stay (recomputed on every §1 change) ───
  const arrivalDateId = watch('arrivalDateId')
  const arrivalTime = watch('arrivalTime')
  const departureDateId = watch('departureDateId')
  const earlyDeparture = watch('earlyDeparture')

  // The meals the stay covers that the event serves (an excluded slot is not a
  // meal at all), then those still orderable (their day not closed).
  const stayMealIds = useMemo(() => {
    const served = new Set(meals.filter((m) => !m.isClosed).map((m) => m.id))
    return new Set(
      [
        ...getAvailableMealIds(
          { arrivalDateId, arrivalTime, departureDateId, earlyDeparture },
          dates,
          meals,
        ),
      ].filter((id) => served.has(id)),
    )
  }, [arrivalDateId, arrivalTime, departureDateId, earlyDeparture, dates, meals])
  const mealDayById = useMemo(() => new Map(meals.map((m) => [m.id, m.eventDateId])), [meals])
  const availableMealIds = useMemo(
    () =>
      new Set(
        [...stayMealIds].filter((id) => !closedDayIds.has(mealDayById.get(id) ?? '')),
      ),
    [stayMealIds, closedDayIds, mealDayById],
  )
  // Days of THIS stay whose meals can no longer be ordered (only days that
  // serve something). "Meals closed" — the notice instead of the grid, and no
  // diet question — when every day is closed, or when the stay has meals and
  // all of them are on closed days; otherwise the closed days are named above
  // the open ones.
  const closedStayDayIds = useMemo(
    () =>
      new Set(
        [...stayMealIds]
          .map((id) => mealDayById.get(id) ?? '')
          .filter((dayId) => closedDayIds.has(dayId)),
      ),
    [stayMealIds, mealDayById, closedDayIds],
  )
  const mealsClosed =
    allDaysClosed || (closedStayDayIds.size > 0 && availableMealIds.size === 0)

  // ─── Stay-order constraints ───
  // Departure can never precede arrival; a same-day visit cannot arrive in the
  // evening; "after breakfast" departure on a same-day visit needs a morning
  // arrival. Impossible pills are disabled below, and this effect clears a
  // selection that a later change invalidated. The server re-checks all of it.
  const orderById = useMemo(() => new Map(dates.map((d) => [d.id, d.sortOrder])), [dates])
  const arrivalOrder = orderById.get(arrivalDateId)
  const departureOrder = orderById.get(departureDateId)
  const sameDay = arrivalOrder !== undefined && arrivalOrder === departureOrder

  // Inclusive participation-day count (mirrors the engine's participationDays):
  // 0 while the stay is incomplete or degenerate. Used only by the informational
  // participation-price breakdown popup.
  const stayDays =
    arrivalOrder !== undefined && departureOrder !== undefined && departureOrder >= arrivalOrder
      ? departureOrder - arrivalOrder + 1
      : 0

  useEffect(() => {
    if (arrivalOrder === undefined || departureOrder === undefined) return
    if (
      departureOrder < arrivalOrder ||
      (departureOrder === arrivalOrder && arrivalTime === 'EVENING')
    ) {
      setValue('departureDateId', '', { shouldDirty: true })
      return
    }
    if (
      departureOrder === arrivalOrder &&
      earlyDeparture === 'AFTER_BREAKFAST' &&
      arrivalTime !== 'MORNING'
    ) {
      setValue('earlyDeparture', 'NONE', { shouldDirty: true })
    }
  }, [arrivalOrder, departureOrder, arrivalTime, earlyDeparture, setValue])

  // When the stay changes, drop any now-unavailable meal from every participant
  // so form state never holds a meal the person isn't present for.
  useEffect(() => {
    const parts = getValues('participants')
    parts.forEach((p, i) => {
      const current = idsOf(p.mealIds)
      const filtered = current.filter((id) => availableMealIds.has(id))
      if (filtered.length !== current.length) {
        setValue(`participants.${i}.mealIds`, filtered, { shouldDirty: true })
      }
      // Kitchen-help offers follow the STAY, not the ordering deadline (M63b).
      for (const key of ['helpPrepMealIds', 'cookMealIds'] as const) {
        const held = idsOf(p[key])
        const kept = held.filter((id) => stayMealIds.has(id))
        if (kept.length !== held.length) {
          setValue(`participants.${i}.${key}`, kept, { shouldDirty: true })
        }
      }
    })
  }, [availableMealIds, stayMealIds, getValues, setValue])

  // ─── Debounced server price call (presentation only — no client math) ───
  const allValues = watch()

  // The meal and kitchen-help ticks are written by hand rather than through
  // register(): for a lone checkbox (a stay with a single served slot) the form
  // library yields a string or `false` instead of an array whenever the field's
  // default was not an array — which is the case for every person added after the
  // first — and the submit was then refused with nothing on screen saying why.
  function toggleId(i: number, key: 'mealIds' | 'helpPrepMealIds' | 'cookMealIds', id: string) {
    const current = idsOf(getValues(`participants.${i}.${key}`))
    setValue(
      `participants.${i}.${key}`,
      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
      { shouldDirty: true },
    )
  }
  const calcPayload = {
    eventId: allValues.eventId,
    arrivalDateId: allValues.arrivalDateId,
    arrivalTime: allValues.arrivalTime,
    departureDateId: allValues.departureDateId,
    earlyDeparture: allValues.earlyDeparture,
    hasAccommodation: allValues.hasAccommodation,
    honeypot: allValues.honeypot ?? '',
    participants: (allValues.participants ?? []).map((p) => ({
      ageCategory: p.ageCategory,
      pricingType: p.pricingType,
      mealPricingType: p.mealPricingType,
      mealIds: p.mealIds ?? [],
    })),
  }
  const debouncedCalcKey = useDebounce(JSON.stringify(calcPayload), 400)

  useEffect(() => {
    // Pre-validate with the same schema the endpoint uses; skip silently while
    // the draft isn't minimally valid (it would 422). Never compute price here.
    const parsed = calculatePriceSchema.safeParse(JSON.parse(debouncedCalcKey))
    if (!parsed.success) return

    let cancelled = false
    setPriceLoading(true)
    fetch('/api/registration/calculate-price', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(parsed.data),
    })
      .then((res) => (res.ok ? (res.json() as Promise<PriceResponse>) : Promise.reject(new Error('price call failed'))))
      .then((data) => {
        if (!cancelled) setPrice(data)
      })
      .catch(() => {
        /* stub or transient error — keep the last good price, surface nothing */
      })
      .finally(() => {
        if (!cancelled) setPriceLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [debouncedCalcKey])

  // POST the resolver's validated output (incl. idempotencyKey + honeypot) —
  // the server recomputes all prices; nothing price-related is sent (inv. 3–4).
  const onSubmit = async (data: RegistrationSubmitInput) => {
    setSubmitError(null)
    try {
      const res = await fetch('/api/registration/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (res.ok) {
        // The number and the send result come from the server; a body we cannot
        // read still counts as accepted — it just shows the plain confirmation.
        const outcome = (await res.json().catch(() => null)) as
          | { registrationNumber?: string | null; confirmationSent?: boolean; mealsDropped?: boolean }
          | null
        setSubmitted({
          registrationNumber: outcome?.registrationNumber ?? null,
          confirmationSent: outcome?.confirmationSent ?? false,
          mealsDropped: outcome?.mealsDropped === true,
          email: data.email,
        })
        // The success panel is much shorter than the form — bring it into view.
        window.scrollTo({ top: 0, behavior: 'smooth' })
        return
      }
      setSubmitError(
        res.status === 409 ? 'capacity' : res.status === 429 ? 'rateLimited' : 'submit',
      )
    } catch {
      setSubmitError('submit')
    }
  }

  const totalPrice = price?.totalPrice ?? 0

  if (submitted) {
    return (
      <div className="mt-8 section-card text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-success-100 text-success-700 text-2xl">
          ✓
        </div>
        <p className="mt-4 font-serif text-xl font-semibold text-neutral-900">
          {t('registration_success')}
        </p>

        {/* Everything below needs a real registration to name. The honeypot's
            fake success has no number, so a bot sees exactly the panel it saw
            before this block existed — which is the whole point of the trap. */}
        {submitted.registrationNumber && (
          <>
            <div className="mx-auto mt-5 max-w-xs rounded-lg border border-primary-600 bg-primary-50 px-5 py-4">
              <div className="text-xs font-bold uppercase tracking-widest text-primary-700">
                {t('success_number_label')}
              </div>
              <div className="mt-1 font-mono text-3xl font-bold tracking-wider tabular-nums text-neutral-900">
                {submitted.registrationNumber}
              </div>
            </div>
            {submitted.mealsDropped && (
              // A day's meal deadline passed between opening the form and
              // sending it: those meals are not in the registration, and the
              // stored price (and the e-mail) is lower than the one shown.
              <p className="mx-auto mt-4 max-w-md rounded-lg border border-gold-300 bg-gold-50 p-3 text-sm text-gold-800">
                {t('success_meals_dropped')}
              </p>
            )}
            {submitted.confirmationSent ? (
              <p className="mx-auto mt-4 max-w-md text-sm text-neutral-600">
                {t('success_email_sent', { email: submitted.email })}
              </p>
            ) : (
              // Invariant 6: a failed send never rolls the registration back, so
              // this is the one place the registrant can learn it happened.
              <p className="mx-auto mt-4 max-w-md rounded-lg border border-gold-300 bg-gold-50 p-3 text-sm text-gold-800">
                {t('success_email_failed')}
              </p>
            )}
          </>
        )}
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="mt-8 space-y-6 pb-28 md:pb-0" noValidate>
      {/* ─── §1 Stay ─── */}
      <section className="section-card">
        <SectionHeading>{t('section_stay')}</SectionHeading>
        <div className="grid grid-cols-1 gap-x-6 gap-y-5 md:grid-cols-2">
          <Field label={t('arrival_date')}>
            <PillRadioGroup
              name="arrivalDateId"
              options={sortedDates.map((d) => d.id)}
              labelFor={(id) => dateLabelById[id] ?? id}
              register={register}
            />
            {errors.arrivalDateId && (
              <p className="mt-1 text-sm text-danger-600">{t('errors.required')}</p>
            )}
          </Field>
          <Field label={t('arrival_time')}>
            <PillRadioGroup
              name="arrivalTime"
              options={ARRIVAL_TIMES}
              labelFor={(v) => t(arrivalLabelKey[v] ?? v)}
              register={register}
              isDisabled={(v) => v === 'EVENING' && sameDay}
            />
            {errors.arrivalTime && (
              <p className="mt-1 text-sm text-danger-600">{t('errors.required')}</p>
            )}
          </Field>
          <Field label={t('departure_date')}>
            <PillRadioGroup
              name="departureDateId"
              options={sortedDates.map((d) => d.id)}
              labelFor={(id) => dateLabelById[id] ?? id}
              register={register}
              isDisabled={(id) => {
                if (arrivalOrder === undefined) return false
                const order = orderById.get(id)
                if (order === undefined) return false
                if (order < arrivalOrder) return true
                return order === arrivalOrder && arrivalTime === 'EVENING'
              }}
            />
            {errors.departureDateId && (
              <p className="mt-1 text-sm text-danger-600">{t('errors.required')}</p>
            )}
          </Field>
          <Field label={t('early_departure')}>
            <PillRadioGroup
              name="earlyDeparture"
              options={EARLY_DEPARTURE}
              labelFor={(v) => t(earlyLabelKey[v] ?? v)}
              register={register}
              isDisabled={(v) =>
                v === 'AFTER_BREAKFAST' && sameDay && arrivalTime !== 'MORNING'
              }
            />
          </Field>
          {!oneDayEvent && (
            <Field label={t('accommodation')}>
              <Controller
                control={control}
                name="hasAccommodation"
                render={({ field }) => (
                  <div className="flex flex-wrap gap-2">
                    {[
                      { value: true, key: 'yes' },
                      { value: false, key: 'no' },
                    ].map((opt) => {
                      const domId = `accommodation-${opt.key}`
                      return (
                        <div key={opt.key}>
                          <input
                            type="radio"
                            id={domId}
                            className="peer sr-only"
                            checked={field.value === opt.value}
                            onBlur={field.onBlur}
                            onChange={() => field.onChange(opt.value)}
                          />
                          <label htmlFor={domId} className="pill-label cursor-pointer">
                            {t(opt.key)}
                          </label>
                        </div>
                      )
                    })}
                  </div>
                )}
              />
            </Field>
          )}
        </div>
      </section>

      {/* ─── §2 Participants ─── */}
      <section className="section-card">
        <div className="flex items-center justify-between">
          <SectionHeading className="mb-0">{t('section_participants')}</SectionHeading>
          <span className="text-sm text-neutral-500 tabular-nums">
            {fields.length}/{MAX_PARTICIPANTS}
          </span>
        </div>

        <div className="mt-5 space-y-4">
          {fields.map((field, i) => {
            const age = allValues.participants?.[i]?.ageCategory
            // Two independent tiers (invariant 22): the first prices the stay, the
            // second the meals. The meal pills below must use the MEAL one, or a
            // pill would disagree with the subtotal printed under it.
            const mealTier = allValues.participants?.[i]?.mealPricingType
            const pricing = price?.participants?.[i]

            return (
              <div
                key={field.id}
                className={`participant-card ${i % 2 === 1 ? 'bg-gold-50' : ''}`}
              >
                <div className="flex items-center justify-between">
                  <p className="font-serif text-lg font-semibold text-neutral-900">
                    {t('participant_number', { number: i + 1 })}
                  </p>
                  {i > 0 && (
                    <button
                      type="button"
                      onClick={() => remove(i)}
                      className="inline-flex items-center gap-1.5 text-sm font-medium text-danger-600 hover:text-danger-700 transition"
                    >
                      <TrashIcon />
                      {t('remove_participant')}
                    </button>
                  )}
                </div>

                <div className="mt-4 form-field">
                  <label className="form-label" htmlFor={`fullName-${i}`}>
                    {t('full_name')}
                  </label>
                  <input
                    id={`fullName-${i}`}
                    type="text"
                    className="bdc-input"
                    autoComplete="off"
                    {...register(`participants.${i}.fullName`)}
                  />
                  {errors.participants?.[i]?.fullName && (
                    <p className="mt-1 text-sm text-danger-600">{t('errors.fullName')}</p>
                  )}
                </div>

                <Field label={t('age_category')}>
                  <PillRadioGroup
                    name={`participants.${i}.ageCategory`}
                    options={AGE_CATEGORIES}
                    labelFor={(v) => t(ageLabelKey[v] ?? v)}
                    register={register}
                  />
                </Field>

                {/* Both tiers apply at every age (invariant 15): an event can price
                    a supported child differently from a standard one, for the stay
                    and for the meals — and the two are chosen independently
                    (invariant 22), so surplus accommodation can go with supported
                    meals. A half the event offers on one tier only renders nothing;
                    its STANDARD default is submitted. */}
                {participationTiers.length > 1 && (
                  <Field label={t('price_type_participation')}>
                    <PillRadioGroup
                      name={`participants.${i}.pricingType`}
                      options={participationTiers}
                      labelFor={(v) => t(pricingLabelKey[v] ?? v)}
                      register={register}
                    />
                  </Field>
                )}

                {mealTiers.length > 1 && (
                  <Field label={t('price_type_meals')}>
                    <PillRadioGroup
                      name={`participants.${i}.mealPricingType`}
                      options={mealTiers}
                      labelFor={(v) => t(pricingLabelKey[v] ?? v)}
                      register={register}
                    />
                  </Field>
                )}

                {!mealsClosed && (
                  <Field label={t('meal_type')}>
                    <PillRadioGroup
                      name={`participants.${i}.mealType`}
                      options={MEAL_TYPES}
                      labelFor={(v) => t(mealTypeLabelKey[v] ?? v)}
                      register={register}
                    />
                    {errors.participants?.[i]?.mealType && (
                      <p className="mt-1 text-sm text-danger-600">{t('errors.mealType')}</p>
                    )}
                  </Field>
                )}

                <Field label={t('meals')}>
                  {mealsClosed ? (
                    <p className="rounded-lg border border-neutral-200 bg-stone-50 px-3 py-2 text-sm text-neutral-500">
                      {t('meals_closed_notice')}
                    </p>
                  ) : (
                  <div className="space-y-5">
                    {closedStayDayIds.size > 0 && (
                      <p className="rounded-lg border border-neutral-200 bg-stone-50 px-3 py-2 text-sm text-neutral-500">
                        {t('meals_closed_days_notice', {
                          days: sortedDates
                            .filter((d) => closedStayDayIds.has(d.id))
                            .map((d) => dateLabelById[d.id])
                            .join(', '),
                        })}
                      </p>
                    )}
                    {sortedDates.map((d) => {
                      // A closed slot is one the event does not serve at all, so it
                      // is left out rather than shown disabled: an unclickable pill
                      // priced in CZK only invites the question of how to click it.
                      // The engine and the submit service already refuse a closed
                      // meal id, so hiding it removes an option nobody had.
                      const slots = meals
                        .filter(
                          (m) => m.eventDateId === d.id && availableMealIds.has(m.id) && !m.isClosed,
                        )
                        .sort(
                          (a, b) =>
                            (MEAL_SLOT_ORDER[a.mealType] ?? 0) - (MEAL_SLOT_ORDER[b.mealType] ?? 0),
                        )
                      if (slots.length === 0) return null
                      return (
                        <div key={d.id}>
                          <p className="text-sm font-medium text-neutral-600">
                            {dateLabelById[d.id]}
                          </p>
                          <div className="mt-2 flex flex-wrap gap-2">
                            {slots.map((slot) => {
                              const domId = `meal-${i}-${slot.id}`
                              // Priced for THIS participant's age + tier — the same
                              // lookup the server-authoritative engine uses, so the
                              // pill agrees with the subtotal below it.
                              const slotPrice = resolveMealPrice(
                                slot.mealType,
                                { ageCategory: age ?? 'AGE_15_PLUS', mealPricingType: mealTier },
                                mealPricingRules,
                                slot.price,
                              )
                              return (
                                <div key={slot.id}>
                                  <input
                                    type="checkbox"
                                    id={domId}
                                    value={slot.id}
                                    className="peer sr-only"
                                    checked={idsOf(allValues.participants?.[i]?.mealIds).includes(slot.id)}
                                    onChange={() => toggleId(i, 'mealIds', slot.id)}
                                  />
                                  <label htmlFor={domId} className="pill-label cursor-pointer">
                                    {t(mealLabelKey[slot.mealType] ?? slot.mealType)} ·{' '}
                                    {formatCzk(slotPrice)}
                                  </label>
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  )}
                </Field>

                {/* Kitchen-help offer (M63b): per meal of this person's stay, two
                    independent ticks. Not tied to ordering the meal (someone may
                    cook a dinner they do not eat) nor to its ordering deadline. */}
                {mealHelpOffer && stayMealIds.size > 0 && (() => {
                  // Meals offered for, not ticks: preparing and cooking the same
                  // dinner is one meal.
                  const ticked = new Set([
                    ...idsOf(allValues.participants?.[i]?.helpPrepMealIds),
                    ...idsOf(allValues.participants?.[i]?.cookMealIds),
                  ]).size
                  // Folding never drops a tick; a folded section that holds some
                  // says how many, so an offer made is not lost from sight.
                  const open = helpOpen[field.id] ?? false
                  const panelId = `help-panel-${field.id}`
                  return (
                  <div className="form-field">
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-controls={panelId}
                      onClick={() => setHelpOpen((cur) => ({ ...cur, [field.id]: !open }))}
                      className="flex w-full items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-left text-sm font-medium text-neutral-800 hover:border-primary-300"
                    >
                      <span>
                        {t('help_offer')}
                        {!open && ticked > 0 && (
                          <span className="ml-2 text-xs font-normal text-primary-700">
                            {t('help_offer_chosen', { count: ticked })}
                          </span>
                        )}
                      </span>
                      <svg
                        viewBox="0 0 20 20"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        aria-hidden="true"
                        className={`h-4 w-4 shrink-0 text-neutral-500 transition-transform ${open ? 'rotate-180' : ''}`}
                      >
                        <path d="M5 8l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    {open && (
                    <div id={panelId} className="mt-3">
                    <p className="text-xs text-neutral-500">{t('help_offer_note')}</p>
                    <div className="mt-3 space-y-4">
                      {sortedDates.map((d) => {
                        const slots = meals
                          .filter((m) => m.eventDateId === d.id && stayMealIds.has(m.id))
                          .sort(
                            (a, b) =>
                              (MEAL_SLOT_ORDER[a.mealType] ?? 0) - (MEAL_SLOT_ORDER[b.mealType] ?? 0),
                          )
                        if (slots.length === 0) return null
                        return (
                          <div key={d.id}>
                            <p className="text-sm font-medium text-neutral-600">{dateLabelById[d.id]}</p>
                            <div className="mt-2 space-y-2">
                              {slots.map((slot) => (
                                <div key={slot.id} className="flex flex-wrap items-center gap-2">
                                  <span className="w-24 text-sm text-neutral-700">
                                    {t(mealLabelKey[slot.mealType] ?? slot.mealType)}
                                  </span>
                                  {(['helpPrepMealIds', 'cookMealIds'] as const).map((key) => {
                                    const domId = `${key === 'helpPrepMealIds' ? 'help-prep' : 'help-cook'}-${i}-${slot.id}`
                                    return (
                                      <div key={key}>
                                        <input
                                          type="checkbox"
                                          id={domId}
                                          value={slot.id}
                                          className="peer sr-only"
                                          checked={idsOf(allValues.participants?.[i]?.[key]).includes(slot.id)}
                                          onChange={() => toggleId(i, key, slot.id)}
                                        />
                                        <label htmlFor={domId} className="pill-label cursor-pointer">
                                          {t(key === 'helpPrepMealIds' ? 'help_prep' : 'help_cook')}
                                        </label>
                                      </div>
                                    )
                                  })}
                                </div>
                              ))}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                    </div>
                    )}
                  </div>
                  )
                })()}

                {/* Read-only prices — server-authoritative (invariant 3) */}
                <div className="mt-4 space-y-2">
                  <p className="text-xs font-medium uppercase tracking-wide text-neutral-500">
                    {t('pricing_info')}
                  </p>
                  <PriceRow
                    label={t('participation_price')}
                    value={pricing?.participationPrice ?? 0}
                    onInfo={() => setParticipationInfo(i)}
                    infoLabel={t('participationModal.openLabel')}
                  />
                  <PriceRow label={t('meal_price')} value={pricing?.mealPrice ?? 0} />
                  <PriceRow label={t('participant_subtotal')} value={pricing?.subtotal ?? 0} />
                </div>

                <ParticipationPriceModal
                  isOpen={participationInfo === i}
                  onClose={() => setParticipationInfo(null)}
                  participantNumber={i + 1}
                  ageCategory={age ?? 'AGE_15_PLUS'}
                  pricingType={allValues.participants?.[i]?.pricingType}
                  pricingRules={pricingRules}
                  days={stayDays}
                  arrivalTime={arrivalTime}
                  arrivalTimeLabel={arrivalTime ? t(arrivalLabelKey[arrivalTime] ?? arrivalTime) : ''}
                  earlyDeparture={earlyDeparture}
                  hasAccommodation={allValues.hasAccommodation ?? false}
                  arrivalDateId={allValues.arrivalDateId ?? ''}
                  departureDateId={allValues.departureDateId ?? ''}
                  dates={dates}
                  programPayingAges={programPayingAges}
                />
              </div>
            )
          })}
        </div>

        {/* Separated from the participant cards by a rule: sitting flush under the
            last card, it read as part of that participant rather than as an action
            for the whole section. */}
        <div className="mt-6 border-t border-neutral-200 pt-5">
          <button
            type="button"
            onClick={() => append(makeParticipant())}
            disabled={fields.length >= MAX_PARTICIPANTS}
            className="btn-secondary w-full disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            {t('add_another_participant')}
          </button>
        </div>
      </section>

      {/* ─── §3 Contact / other ─── */}
      <section className="section-card">
        <SectionHeading>{t('section_contact')}</SectionHeading>

        <div className="form-field">
          <label className="form-label" htmlFor="centerId">
            {t('center')}
          </label>
          {/* defaultValue marks the placeholder selected in the server-rendered
              page too; without it the browser showed the first centre until the
              form had loaded. */}
          <select id="centerId" className="bdc-input" defaultValue="" {...register('centerId')}>
            <option value="" disabled>
              {t('center_placeholder')}
            </option>
            {centers.map((c) => (
              <option key={c.id} value={c.id}>
                {locale === 'cs' ? c.name_cs : c.name_en}
              </option>
            ))}
          </select>
          {errors.centerId && <p className="mt-1 text-sm text-danger-600">{t('errors.center')}</p>}
        </div>

        <div className="form-field">
          <label className="form-label" htmlFor="email">
            {t('email')}
          </label>
          <input id="email" type="email" className="bdc-input" {...register('email')} />
          {errors.email && <p className="mt-1 text-sm text-danger-600">{t('errors.email')}</p>}
        </div>

        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 rounded border-neutral-300 accent-primary-500"
            {...register('gdprConsent')}
          />
          <span className="text-sm text-neutral-700">{t('gdpr_consent')}</span>
        </label>
        <p className="mt-1.5 pl-7 text-sm text-neutral-500">
          {t.rich('gdpr_details', {
            link: (chunks: ReactNode) => (
              <button
                type="button"
                onClick={() => setGdprOpen(true)}
                className="text-primary-600 underline underline-offset-2 hover:text-primary-700"
              >
                {chunks}
              </button>
            ),
          })}
        </p>
        {errors.gdprConsent && <p className="mt-1 text-sm text-danger-600">{t('errors.gdpr')}</p>}

        {/* Honeypot (invariant 18) — RHF field key must be `honeypot`; hidden. */}
        <input
          type="text"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          style={{ display: 'none' }}
          {...register('honeypot')}
        />
      </section>

      {/* ─── §4 Submit ─── */}
      <section className="section-card text-center">
        <p className="text-sm font-medium text-neutral-600">{t('amount_due')}</p>
        <p className="mt-1 font-serif text-4xl font-semibold tabular-nums text-primary-600">
          {formatCzk(totalPrice)}
        </p>
        {priceLoading && (
          <p className="mt-1 text-xs text-neutral-400">{t('calculating')}</p>
        )}
        <button
          type="submit"
          disabled={isSubmitting}
          className="btn-primary mt-5 w-full disabled:cursor-not-allowed disabled:opacity-60"
        >
          {t('register')}
        </button>
        {submitError && (
          <p className="mt-3 text-sm text-danger-600">{t(`errors.${submitError}`)}</p>
        )}
      </section>

      {/* Sticky running total on mobile */}
      <div className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-between border-t border-neutral-200 bg-white/95 px-5 py-3 backdrop-blur md:hidden">
        <span className="text-sm text-neutral-600">{t('amount_due')}</span>
        <span className="font-mono text-lg tabular-nums text-primary-600">
          {formatCzk(totalPrice)}
        </span>
      </div>

      <GdprModal isOpen={gdprOpen} onClose={() => setGdprOpen(false)} />
    </form>
  )
}

// ─── Small presentational helpers (same file, design-system classes only) ───

function SectionHeading({
  children,
  className = '',
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <div className={`mb-5 ${className}`}>
      <h2 className="font-serif text-xl font-semibold text-neutral-900">{children}</h2>
      <div className="mt-2 h-0.5 w-10 rounded bg-primary-500" />
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="form-field">
      <span className="form-label">{label}</span>
      {children}
    </div>
  )
}

function PriceRow({
  label,
  value,
  onInfo,
  infoLabel,
}: {
  label: string
  value: number
  onInfo?: () => void
  infoLabel?: string
}) {
  return (
    <div className="price-field">
      <span className="flex items-center gap-1.5 text-sm text-neutral-700">
        {label}
        {onInfo && (
          <button
            type="button"
            onClick={onInfo}
            aria-label={infoLabel ?? label}
            title={infoLabel ?? label}
            className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-primary-400 text-[10px] font-bold leading-none text-primary-600 transition hover:bg-primary-50"
          >
            i
          </button>
        )}
      </span>
      <span className="price-amount">{formatCzk(value)}</span>
    </div>
  )
}

// Bin / trash icon (inline SVG — no icon library dependency).
function TrashIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M6 6l1 14a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-14" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </svg>
  )
}

// Custom radio group: a visually-hidden `peer` input + `pill-label` (design
// system). Each input/label pair is wrapped so the `peer-checked` sibling
// selector stays scoped to its own option.
function PillRadioGroup({
  name,
  options,
  labelFor,
  register,
  onPick,
  isDisabled,
}: {
  name: FieldPath<RegistrationFormValues>
  options: readonly string[]
  labelFor: (value: string) => string
  register: UseFormRegister<RegistrationFormValues>
  onPick?: (value: string) => void
  isDisabled?: (value: string) => boolean
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((opt) => {
        const domId = `${name}-${opt}`
        const reg = register(name)
        const disabled = isDisabled?.(opt) ?? false
        return (
          <div key={opt}>
            <input
              type="radio"
              id={domId}
              value={opt}
              disabled={disabled}
              className="peer sr-only"
              {...reg}
              onChange={(e) => {
                reg.onChange(e)
                onPick?.(opt)
              }}
            />
            <label
              htmlFor={domId}
              className={`pill-label ${
                disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
              }`}
            >
              {labelFor(opt)}
            </label>
          </div>
        )
      })}
    </div>
  )
}
