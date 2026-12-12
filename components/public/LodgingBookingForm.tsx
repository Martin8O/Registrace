'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import GdprModal from '@/components/public/GdprModal'
import { useDebounce } from '@/lib/utils/useDebounce'
import { addMonths, formatIsoDate, longDate, monthGrid, monthTitle, weekdayNames } from '@/lib/utils/dateInput'
import { addDays, daysBetween } from '@/modules/lodging/engine'
import { lodgingSubmitSchema } from '@/lib/validation/lodging'
import type { LodgingQuote, PublicAvailability, PublicLodgingOffer, PublicLodgingType } from '@/modules/lodging/public'

// A guest's year-round accommodation booking (M65d): pick the stay in a
// calendar of free places, the beds / rooms / cabins and who sleeps there, the
// names, a contact. The price shown is informational (invariant 3) — the server
// prices again. Sending holds NOTHING: the guest must confirm the e-mail link,
// and the success panel says so before anything else.

type ChildAge = 'AGE_0_3' | 'AGE_4_7' | 'AGE_8_14'
type Unit = { key: number; typeId: string; adults: number; children: number }
type Submitted = {
  bookingId: string
  bookingNumber: string | null
  verificationSent: boolean
  replay?: boolean
  email: string
}

const MAX_GUESTS = 10
const CHILD_AGES: ChildAge[] = ['AGE_0_3', 'AGE_4_7', 'AGE_8_14']

export default function LodgingBookingForm({
  offer,
  initialAvailability,
}: {
  offer: PublicLodgingOffer
  initialAvailability: PublicAvailability
}) {
  const t = useTranslations('lodging')
  const locale = useLocale() as 'cs' | 'en'
  const name = (x: { name_cs: string; name_en: string }) => (locale === 'cs' ? x.name_cs : x.name_en)

  // ── free places per night, filled as the guest pages through the calendar ──
  const [avail, setAvail] = useState<Map<string, Record<string, number>>>(() => toNightMap(initialAvailability))
  const first = offer.window.firstNight
  const last = offer.window.lastNight
  const [cursor, setCursor] = useState(() => ({ year: Number(first.slice(0, 4)), month: Number(first.slice(5, 7)) }))

  const fetchRange = (from: string, to: string, signal?: AbortSignal) =>
    fetch(`/api/lodging/${offer.center.id}/availability?from=${from}&to=${to}`, { cache: 'no-store', signal })
      .then(async (res) => {
        if (!res.ok) return
        const { data } = (await res.json()) as { data: PublicAvailability }
        setAvail((prev) => {
          const next = new Map(prev)
          for (const [night, row] of toNightMap(data)) next.set(night, row)
          return next
        })
      })
      .catch(() => {})
  const loadRange = (from: string, to: string) => void fetchRange(from, to)

  const weeks = monthGrid(cursor.year, cursor.month)
  const gridFrom = weeks[0]![0]!.iso
  const gridTo = addDays(weeks[weeks.length - 1]![6]!.iso, 1)
  // The shown month's bookable nights, and whether any is not loaded yet.
  const shownFrom = gridFrom < first ? first : gridFrom
  const shownTo = gridTo > addDays(last, 1) ? addDays(last, 1) : gridTo
  let loading = false
  for (let d = shownFrom; d < shownTo; d = addDays(d, 1)) if (!avail.has(d)) loading = true
  useEffect(() => {
    if (!loading) return
    const controller = new AbortController()
    void fetchRange(shownFrom, shownTo, controller.signal)
    return () => controller.abort()
  }, [shownFrom, shownTo]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── the stay ──
  const [checkIn, setCheckIn] = useState<string | null>(null)
  const [checkOut, setCheckOut] = useState<string | null>(null)
  const nights = checkIn && checkOut ? daysBetween(checkIn, checkOut) : 0

  const nightStatus = (night: string): 'all' | 'some' | 'none' | 'unknown' => {
    const row = avail.get(night)
    if (!row) return 'unknown'
    const values = offer.types.map((ty) => row[ty.id] ?? 0)
    if (values.every((v) => v > 0)) return 'all'
    return values.some((v) => v > 0) ? 'some' : 'none'
  }

  // The last day a departure may fall on: the longest stay, and never past the
  // morning after the window's last night.
  const departureMax = checkIn && !checkOut ? minDay(addDays(checkIn, offer.maxNights), addDays(last, 1)) : null

  function pickDay(day: string) {
    setError(null)
    if (checkIn && !checkOut && departureMax && day > checkIn && day <= departureMax) {
      setCheckOut(day)
      // A stay reaching past the loaded nights: load them for the counts below.
      if ([...Array(daysBetween(checkIn, day)).keys()].some((i) => !avail.has(addDays(checkIn, i)))) {
        loadRange(checkIn, day)
      }
      return
    }
    setCheckIn(day)
    setCheckOut(null)
  }

  // Least free over the stay, per type: what can still be booked for all of it.
  const minFree = useMemo(() => {
    const out: Record<string, number | null> = {}
    for (const ty of offer.types) {
      if (!checkIn || !checkOut) {
        out[ty.id] = null
        continue
      }
      let min: number | null = Number.POSITIVE_INFINITY
      for (let d = checkIn; d < checkOut; d = addDays(d, 1)) {
        const v = avail.get(d)?.[ty.id]
        if (v === undefined) {
          min = null
          break
        }
        min = Math.min(min, v)
      }
      out[ty.id] = min
    }
    return out
  }, [offer.types, checkIn, checkOut, avail])

  // ── what is booked ──
  const [beds, setBeds] = useState<Record<string, { adults: number; children: number }>>({})
  const [units, setUnits] = useState<Unit[]>([])
  const unitKey = useRef(0)
  const totalAdults = Object.values(beds).reduce((s, b) => s + b.adults, 0) + units.reduce((s, u) => s + u.adults, 0)
  const totalChildren = Object.values(beds).reduce((s, b) => s + b.children, 0) + units.reduce((s, u) => s + u.children, 0)
  const totalGuests = totalAdults + totalChildren
  const roomLeft = MAX_GUESTS - totalGuests

  const items = [
    ...Object.entries(beds)
      .filter(([, b]) => b.adults + b.children > 0)
      .map(([unitTypeId, b]) => ({ unitTypeId, adults: b.adults, children: b.children })),
    ...units.map((u) => ({ unitTypeId: u.typeId, adults: u.adults, children: u.children })),
  ]

  // ── who ──
  const [adultNames, setAdultNames] = useState<string[]>([])
  const [children, setChildren] = useState<{ name: string; age: ChildAge | '' }[]>([])
  const adultRows = Array.from({ length: totalAdults }, (_, i) => adultNames[i] ?? '')
  const childRows = Array.from({ length: totalChildren }, (_, i) => children[i] ?? { name: '', age: '' as const })

  // ── contact ──
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [note, setNote] = useState('')
  const [gdpr, setGdpr] = useState(false)
  // The guest says they know the booking is finished from the e-mail — without
  // it the request reserves nothing, and people who miss that never come back.
  const [emailAck, setEmailAck] = useState(false)
  const [gdprOpen, setGdprOpen] = useState(false)
  const [honeypot, setHoneypot] = useState('')

  // ── price (informational) ──
  // Each answer is kept with the request it answers, and shown only while that
  // request is still what the form says — never a price for an older choice.
  const [quoteState, setQuoteState] = useState<{ key: string; data: LodgingQuote | null } | null>(null)
  const [quoteRound, setQuoteRound] = useState(0)
  const quotable = !!checkIn && !!checkOut && items.length > 0 && totalAdults > 0
  const quoteKey = JSON.stringify({ checkIn, checkOut, items, ages: childRows.map((c) => c.age), quoteRound })
  const debouncedKey = useDebounce(quoteKey, 350)
  const quoteAnswered = quotable && quoteState?.key === quoteKey
  const quote = quoteAnswered ? quoteState!.data : null
  useEffect(() => {
    if (!quotable) return
    const controller = new AbortController()
    fetch('/api/lodging/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        centerId: offer.center.id,
        checkIn,
        checkOut,
        items,
        guests: [
          ...adultRows.map(() => ({ ageCategory: 'AGE_15_PLUS' })),
          // The child rate does not depend on the age: an unchosen one prices the same.
          ...childRows.map((c) => ({ ageCategory: c.age || 'AGE_8_14' })),
        ],
      }),
    })
      .then(async (res) => {
        // A refused quote is remembered too, so the form can say the choice is not bookable.
        setQuoteState({
          key: debouncedKey,
          data: res.ok ? ((await res.json()) as { data: LodgingQuote }).data : null,
        })
      })
      .catch(() => {})
    return () => controller.abort()
  }, [debouncedKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── sending ──
  const keyRef = useRef<string | null>(null)
  const [showErrors, setShowErrors] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [submitted, setSubmitted] = useState<Submitted | null>(null)
  const [resend, setResend] = useState<'idle' | 'sent' | 'failed' | 'not_waiting' | 'too_late'>('idle')
  const topRef = useRef<HTMLDivElement>(null)

  const fieldErrors = {
    adults: adultRows.map((n) => n.trim().length < 2),
    childNames: childRows.map((c) => c.name.trim().length < 2),
    childAges: childRows.map((c) => c.age === ''),
    email: !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()),
    phone: phone.trim() !== '' && !/^\+?[\d\s\-/.()]{9,}$/.test(phone.trim()),
    gdpr: !gdpr,
    emailAck: !emailAck,
  }
  const formOk =
    !!checkIn &&
    !!checkOut &&
    totalAdults > 0 &&
    !fieldErrors.adults.some(Boolean) &&
    !fieldErrors.childNames.some(Boolean) &&
    !fieldErrors.childAges.some(Boolean) &&
    !fieldErrors.email &&
    !fieldErrors.phone &&
    !fieldErrors.gdpr &&
    !fieldErrors.emailAck

  async function submit() {
    setShowErrors(true)
    setError(null)
    if (!formOk || !checkIn || !checkOut) return
    keyRef.current ??= crypto.randomUUID()
    const payload = {
      centerId: offer.center.id,
      checkIn,
      checkOut,
      items,
      guests: [
        ...adultRows.map((n) => ({ fullName: n.trim(), ageCategory: 'AGE_15_PLUS' as const })),
        ...childRows.map((c) => ({ fullName: c.name.trim(), ageCategory: c.age as ChildAge })),
      ],
      email: email.trim(),
      phone: phone.trim() || undefined,
      guestNote: note.trim() || undefined,
      gdprConsent: true as const,
      idempotencyKey: keyRef.current,
      honeypot,
      locale,
    }
    if (!honeypot && !lodgingSubmitSchema.safeParse(payload).success) {
      setError(t('errors.invalid'))
      return
    }
    setSending(true)
    try {
      const res = await fetch('/api/lodging/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (res.ok) {
        const data = (await res.json()) as Omit<Submitted, 'email'>
        setSubmitted({ ...data, email: payload.email })
        topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        return
      }
      if (res.status === 409) {
        setError(t('errors.full'))
        loadRange(checkIn, checkOut)
        setQuoteRound((n) => n + 1) // price and fit again with the fresh counts
      } else if (res.status === 429) setError(t('errors.rate'))
      else if (res.status === 404) setError(t('errors.unavailable'))
      else if (res.status === 400 || res.status === 422) setError(t('errors.invalid'))
      else setError(t('errors.generic'))
    } catch {
      setError(t('errors.generic'))
    } finally {
      setSending(false)
    }
  }

  async function sendAgain() {
    if (!submitted) return
    try {
      const res = await fetch('/api/lodging/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: submitted.bookingId }),
      })
      if (!res.ok) {
        setResend('failed')
        return
      }
      const { data } = (await res.json()) as { data: { sent: boolean; reason?: 'not_waiting' | 'too_late' | 'failed' } }
      setResend(data.sent ? 'sent' : (data.reason ?? 'failed'))
    } catch {
      setResend('failed')
    }
  }

  // ── success: the one thing the guest must still do comes first ──
  if (submitted) {
    const mailFailed = !!submitted.bookingNumber && !submitted.verificationSent && !submitted.replay && (resend === 'idle' || resend === 'failed')
    return (
      <div ref={topRef} className="section-card space-y-4 text-center" role="status">
        <h3 className="font-serif text-2xl font-semibold text-primary-700">{t('success.title')}</h3>
        <p className="mx-auto max-w-prose text-neutral-700">{t(mailFailed ? 'success.bodyNotSent' : 'success.body', { email: submitted.email })}</p>
        {submitted.bookingNumber && (
          <p className="text-sm text-neutral-500">
            {t('success.number')}: <strong className="text-neutral-800">{submitted.bookingNumber}</strong>
          </p>
        )}
        {mailFailed && resend === 'idle' && (
          <p className="text-sm text-danger-700">{t('success.mailFailed')}</p>
        )}
        {submitted.bookingNumber && (
          <div>
            {(resend === 'idle' || resend === 'failed') && (
              <button type="button" className="btn-secondary" onClick={sendAgain}>
                {t('success.resend')}
              </button>
            )}
            {resend === 'sent' && <p className="mt-2 text-sm text-success-700">{t('success.resent')}</p>}
            {resend === 'failed' && <p className="mt-2 text-sm text-danger-700">{t('success.resendFailed')}</p>}
            {resend === 'not_waiting' && <p className="mt-2 text-sm text-neutral-700">{t('success.notWaiting')}</p>}
            {resend === 'too_late' && <p className="mt-2 text-sm text-neutral-700">{t('success.tooLate')}</p>}
          </div>
        )}
      </div>
    )
  }

  const prevMonth = addMonths(cursor.year, cursor.month, -1)
  const nextMonth = addMonths(cursor.year, cursor.month, 1)
  const canPrev = `${prevMonth.year}-${String(prevMonth.month).padStart(2, '0')}` >= first.slice(0, 7)
  // One month past the window opens too: the departure after its last night lives there.
  const canNext = `${nextMonth.year}-${String(nextMonth.month).padStart(2, '0')}` <= addDays(last, 1).slice(0, 7)

  return (
    <div ref={topRef} className="space-y-6">
      {/* ── What is on offer ── */}
      <section className="section-card">
        <h3 className="mb-3 font-serif text-lg font-semibold text-neutral-900">{t('offerTitle')}</h3>
        <ul className="space-y-2">
          {offer.types.map((ty) => (
            <li key={ty.id}>
              <span className="font-medium text-neutral-900">{name(ty)}</span>
              <span className="ml-2 text-sm text-neutral-600">{priceLine(ty, t)}</span>
              {(locale === 'cs' ? ty.description_cs : ty.description_en || ty.description_cs) && (
                <p className="text-sm text-neutral-500">
                  {locale === 'cs' ? ty.description_cs : ty.description_en || ty.description_cs}
                </p>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-neutral-500">{t('childAge')}</p>
      </section>

      {/* ── 1. Dates ── */}
      <section className="section-card">
        <h3 className="font-serif text-lg font-semibold text-neutral-900">{t('calendar.title')}</h3>
        <p className="mt-1 text-sm text-neutral-600" aria-live="polite">
          {checkIn && checkOut
            ? t('calendar.picked', {
                from: formatIsoDate(checkIn, locale),
                to: formatIsoDate(checkOut, locale),
                nights,
              })
            : checkIn
              ? `${t('calendar.pickDeparture')} ${t('calendar.maxNights', { count: offer.maxNights })}`
              : t('calendar.pickArrival')}
        </p>

        <div className="mt-4 flex items-center justify-between">
          <button
            type="button"
            className="rounded px-3 py-1 text-xl text-primary-600 disabled:opacity-30"
            aria-label={t('calendar.prev')}
            disabled={!canPrev}
            onClick={() => setCursor(prevMonth)}
          >
            ‹
          </button>
          <span className="font-medium capitalize text-neutral-800">{monthTitle(cursor.year, cursor.month, locale)}</span>
          <button
            type="button"
            className="rounded px-3 py-1 text-xl text-primary-600 disabled:opacity-30"
            aria-label={t('calendar.next')}
            disabled={!canNext}
            onClick={() => setCursor(nextMonth)}
          >
            ›
          </button>
        </div>

        <table className="mt-2 w-full table-fixed border-separate border-spacing-1 text-center text-sm">
          <thead>
            <tr>
              {weekdayNames(locale).map((w) => (
                <th key={w} className="font-normal text-neutral-500">{w}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0]!.iso}>
                {week.map(({ iso, inMonth }) => {
                  if (!inMonth) return <td key={iso} />
                  const asDeparture = !!checkIn && !checkOut && iso > checkIn && iso <= departureMax!
                  const status = nightStatus(iso)
                  const inWindow = iso >= first && iso <= last
                  const selectable = asDeparture || (inWindow && status !== 'none' && status !== 'unknown')
                  const inStay = !!checkIn && !!checkOut && iso >= checkIn && iso < checkOut
                  const isEdge = iso === checkIn || iso === checkOut
                  const tone = !inWindow
                    ? 'text-neutral-300'
                    : status === 'all'
                      ? 'bg-success-50 text-success-700'
                      : status === 'some'
                        ? 'bg-gold-100 text-gold-800'
                        : status === 'none'
                          ? 'bg-neutral-100 text-neutral-400 line-through'
                          : 'text-neutral-400'
                  const row = avail.get(iso)
                  const freeText = row
                    ? offer.types.map((ty) => t('calendar.dayFree', { name: name(ty), free: row[ty.id] ?? 0 })).join(', ')
                    : ''
                  return (
                    <td key={iso}>
                      <button
                        type="button"
                        disabled={!selectable}
                        onClick={() => pickDay(iso)}
                        title={freeText}
                        aria-label={`${longDate(iso, locale)}${freeText ? `: ${freeText}` : ''}`}
                        aria-pressed={isEdge}
                        className={`h-10 w-full rounded-md transition ${tone} ${
                          isEdge ? 'ring-2 ring-primary-500 font-semibold' : inStay ? 'ring-1 ring-primary-300' : ''
                        } ${selectable ? 'hover:ring-2 hover:ring-primary-300' : 'cursor-default'}`}
                      >
                        {Number(iso.slice(8, 10))}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 flex flex-wrap gap-4 text-xs text-neutral-500">
          <span><span className="mr-1 inline-block h-3 w-3 rounded bg-success-50 align-middle ring-1 ring-success-500/30" />{t('calendar.legendAll')}</span>
          <span><span className="mr-1 inline-block h-3 w-3 rounded bg-gold-100 align-middle" />{t('calendar.legendSome')}</span>
          <span><span className="mr-1 inline-block h-3 w-3 rounded bg-neutral-100 align-middle" />{t('calendar.legendNone')}</span>
          {loading && <span>{t('calendar.loading')}</span>}
        </p>
      </section>

      {/* ── 2. Accommodation ── */}
      <section className="section-card space-y-4">
        <h3 className="font-serif text-lg font-semibold text-neutral-900">{t('choose.title')}</h3>
        {!checkIn || !checkOut ? (
          <p className="text-sm text-neutral-500">{t('choose.pickDatesFirst')}</p>
        ) : (
          <>
            {offer.types.map((ty) => {
              const free = minFree[ty.id]
              const mine = ty.sellMode === 'PER_BED' ? beds[ty.id] ?? { adults: 0, children: 0 } : null
              const myUnits = units.filter((u) => u.typeId === ty.id)
              const used = mine ? mine.adults + mine.children : myUnits.length
              const left = free === null || free === undefined ? 0 : free - used
              return (
                <div key={ty.id} className="rounded-lg border border-neutral-200 p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium text-neutral-900">{name(ty)}</span>
                    <span className={`text-sm ${free ? 'text-success-700' : 'text-neutral-500'}`}>
                      {free === null || free === undefined ? '…' : free > 0 ? t(ty.sellMode === 'PER_BED' ? 'choose.freeBeds' : 'choose.freeUnits', { count: free }) : t('choose.full')}
                    </span>
                  </div>
                  {mine && ((free ?? 0) > 0 || mine.adults + mine.children > 0) && (
                    <div className="mt-2 flex flex-wrap gap-6">
                      <Stepper
                        label={t('choose.adults')}
                        context={name(ty)}
                        value={mine.adults}
                        canAdd={left > 0 && roomLeft > 0}
                        onStep={(d) => setBeds((all) => bump(all, ty.id, 'adults', d))}
                      />
                      <Stepper
                        label={t('choose.children')}
                        context={name(ty)}
                        value={mine.children}
                        canAdd={left > 0 && roomLeft > 0}
                        onStep={(d) => setBeds((all) => bump(all, ty.id, 'children', d))}
                      />
                    </div>
                  )}
                  {!mine && (
                    <div className="mt-2 space-y-2">
                      {myUnits.map((u, i) => (
                        <div key={u.key} className="flex flex-wrap items-center gap-4 text-sm">
                          <span className="text-neutral-700">{t('choose.unit', { name: name(ty), n: i + 1 })}</span>
                          <Stepper
                            label={t('choose.adults')}
                            context={t('choose.unit', { name: name(ty), n: i + 1 })}
                            value={u.adults}
                            min={1}
                            canAdd={u.adults + u.children < (ty.maxPersons ?? 0) && roomLeft > 0}
                            onStep={(d) => setUnits((all) => all.map((x) => (x.key === u.key ? { ...x, adults: x.adults + d } : x)))}
                          />
                          <Stepper
                            label={t('choose.children')}
                            context={t('choose.unit', { name: name(ty), n: i + 1 })}
                            value={u.children}
                            canAdd={u.adults + u.children < (ty.maxPersons ?? 0) && roomLeft > 0}
                            onStep={(d) => setUnits((all) => all.map((x) => (x.key === u.key ? { ...x, children: x.children + d } : x)))}
                          />
                          <button
                            type="button"
                            className="text-danger-600 hover:text-danger-700"
                            onClick={() => setUnits(units.filter((x) => x.key !== u.key))}
                          >
                            {t('choose.removeUnit')}
                          </button>
                        </div>
                      ))}
                      {left > 0 && roomLeft > 0 && (
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => setUnits([...units, { key: ++unitKey.current, typeId: ty.id, adults: 1, children: 0 }])}
                        >
                          {t('choose.addUnit')}: {name(ty)}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
            {totalGuests === 0 && <p className="text-sm text-neutral-500">{t('choose.nobody')}</p>}
            {totalGuests > 0 && totalAdults === 0 && <p className="text-sm text-danger-600">{t('choose.needAdult')}</p>}
            {roomLeft === 0 && <p className="text-sm text-neutral-500">{t('choose.maxGuests')}</p>}
          </>
        )}
      </section>

      {/* ── 3. Who ── */}
      {totalGuests > 0 && (
        <section className="section-card space-y-3">
          <h3 className="font-serif text-lg font-semibold text-neutral-900">{t('guests.title')}</h3>
          {adultRows.map((n, i) => (
            <div key={`a${i}`}>
              <label htmlFor={`lg-adult-${i}`} className="form-label">
                {t('guests.adult', { n: i + 1 })} — {t('guests.name')}
              </label>
              <input
                id={`lg-adult-${i}`}
                className="bdc-input"
                autoComplete="name"
                value={n}
                onChange={(e) => {
                  const next = [...adultRows]
                  next[i] = e.target.value
                  setAdultNames(next)
                }}
              />
              {showErrors && fieldErrors.adults[i] && <p className="mt-1 text-sm text-danger-600">{t('errors.name')}</p>}
            </div>
          ))}
          {childRows.map((c, i) => (
            <div key={`c${i}`} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label htmlFor={`lg-child-${i}`} className="form-label">
                  {t('guests.child', { n: i + 1 })} — {t('guests.name')}
                </label>
                <input
                  id={`lg-child-${i}`}
                  className="bdc-input"
                  value={c.name}
                  onChange={(e) => {
                    const next = [...childRows]
                    next[i] = { ...c, name: e.target.value }
                    setChildren(next)
                  }}
                />
                {showErrors && fieldErrors.childNames[i] && <p className="mt-1 text-sm text-danger-600">{t('errors.name')}</p>}
              </div>
              <div>
                <label htmlFor={`lg-child-age-${i}`} className="form-label">{t('guests.age')}</label>
                <select
                  id={`lg-child-age-${i}`}
                  className="bdc-input"
                  value={c.age}
                  onChange={(e) => {
                    const next = [...childRows]
                    next[i] = { ...c, age: e.target.value as ChildAge | '' }
                    setChildren(next)
                  }}
                >
                  <option value="">{t('guests.pickAge')}</option>
                  {CHILD_AGES.map((a) => (
                    <option key={a} value={a}>{t(`guests.${a.toLowerCase()}` as 'guests.age_0_3')}</option>
                  ))}
                </select>
                {showErrors && fieldErrors.childAges[i] && <p className="mt-1 text-sm text-danger-600">{t('errors.age')}</p>}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* ── 4. Contact ── */}
      <section className="section-card space-y-4">
        <h3 className="font-serif text-lg font-semibold text-neutral-900">{t('contact.title')}</h3>
        <div>
          <label htmlFor="lg-email" className="form-label">{t('contact.email')}</label>
          <input id="lg-email" type="email" autoComplete="email" className="bdc-input" value={email} onChange={(e) => setEmail(e.target.value)} />
          {showErrors && fieldErrors.email && <p className="mt-1 text-sm text-danger-600">{t('errors.email')}</p>}
        </div>
        <div>
          <label htmlFor="lg-phone" className="form-label">{t('contact.phone')}</label>
          <input id="lg-phone" type="tel" autoComplete="tel" className="bdc-input" value={phone} onChange={(e) => setPhone(e.target.value)} />
          {showErrors && fieldErrors.phone && <p className="mt-1 text-sm text-danger-600">{t('errors.phone')}</p>}
        </div>
        <div>
          <label htmlFor="lg-note" className="form-label">{t('contact.note')}</label>
          <textarea id="lg-note" rows={3} className="bdc-input" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 rounded border-neutral-300 accent-primary-500"
            checked={gdpr}
            onChange={(e) => setGdpr(e.target.checked)}
          />
          <span className="text-sm text-neutral-700">{t('contact.gdprConsent')}</span>
        </label>
        <p className="mt-1.5 pl-7 text-sm text-neutral-500">
          {t.rich('contact.gdprDetails', {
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
        {showErrors && fieldErrors.gdpr && <p className="text-sm text-danger-600">{t('errors.gdpr')}</p>}
        {/* Honeypot (invariant 18): invisible to people, filled by bots. */}
        <input
          type="text"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          style={{ display: 'none' }}
          value={honeypot}
          onChange={(e) => setHoneypot(e.target.value)}
          name="website"
        />
      </section>

      {/* ── Price and send ── */}
      <section className="section-card space-y-3">
        <h3 className="font-serif text-lg font-semibold text-neutral-900">{t('summary.title')}</h3>
        {quote && (
          <>
            <ul className="space-y-1 text-sm text-neutral-700">
              {quote.items.map((it, i) => {
                const ty = offer.types.find((x) => x.id === it.unitTypeId)
                return (
                  <li key={i} className="flex justify-between gap-4">
                    <span>
                      {ty ? name(ty) : ''} ·{' '}
                      {[
                        it.adults > 0 ? t('summary.adults', { count: it.adults }) : null,
                        it.children > 0 ? t('summary.children', { count: it.children }) : null,
                      ]
                        .filter(Boolean)
                        .join(', ')}{' '}
                      · {t('summary.nights', { count: quote.nights })}
                    </span>
                    <span className="tabular-nums">{money(it.totalPrice, locale)}</span>
                  </li>
                )
              })}
            </ul>
            <p className="flex justify-between border-t border-neutral-200 pt-2 font-semibold text-neutral-900">
              <span>{t('summary.total')}</span>
              <span className="tabular-nums">{money(quote.totalPrice, locale)}</span>
            </p>
            {quote.shortages.length > 0 && (
              <p className="text-sm text-danger-600">
                {t('summary.short', {
                  list: [...new Set(quote.shortages.map((s) => formatIsoDate(s.night, locale)))].join(', '),
                })}
              </p>
            )}
          </>
        )}
        {quoteAnswered && !quote && <p className="text-sm text-danger-600">{t('errors.invalid')}</p>}
        <p className="text-sm text-neutral-500">{t('summary.info')}</p>
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-gold-300 bg-gold-50 p-3">
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 rounded border-neutral-300 accent-primary-500"
            checked={emailAck}
            onChange={(e) => setEmailAck(e.target.checked)}
          />
          <span className="text-sm font-medium text-neutral-900">{t('summary.emailAck')}</span>
        </label>
        {showErrors && fieldErrors.emailAck && <p className="text-sm text-danger-600">{t('errors.emailAck')}</p>}
        {error && (
          <p role="alert" className="rounded-lg border border-danger-500/40 bg-danger-50 p-3 text-sm text-danger-700">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={submit}
          disabled={sending || !emailAck || !checkIn || !checkOut || totalAdults === 0 || (quote?.shortages.length ?? 0) > 0}
          className="btn-primary w-full disabled:cursor-not-allowed disabled:opacity-50"
        >
          {sending ? t('submitting') : t('submit')}
        </button>
      </section>

      <GdprModal isOpen={gdprOpen} onClose={() => setGdprOpen(false)} />
    </div>
  )
}

function Stepper({
  label,
  context,
  value,
  min = 0,
  canAdd,
  onStep,
}: {
  label: string
  context: string
  value: number
  min?: number
  canAdd: boolean
  // A step from the CURRENT value (functional update): two quick taps add two.
  onStep: (delta: 1 | -1) => void
}) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-neutral-700">{label}</span>
      <button
        type="button"
        aria-label={`${context}, ${label}: −1`}
        className="h-8 w-8 rounded-full border border-neutral-300 text-neutral-700 disabled:opacity-30"
        disabled={value <= min}
        onClick={() => onStep(-1)}
      >
        −
      </button>
      <span className="w-5 text-center tabular-nums" aria-live="polite">{value}</span>
      <button
        type="button"
        aria-label={`${context}, ${label}: +1`}
        className="h-8 w-8 rounded-full border border-neutral-300 text-neutral-700 disabled:opacity-30"
        disabled={!canAdd}
        onClick={() => onStep(1)}
      >
        +
      </button>
    </div>
  )
}

function toNightMap(a: PublicAvailability): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>()
  const n = daysBetween(a.from, a.to)
  for (let i = 0; i < n; i++) {
    const night = addDays(a.from, i)
    const row: Record<string, number> = {}
    for (const [typeId, values] of Object.entries(a.free)) row[typeId] = values[i] ?? 0
    out.set(night, row)
  }
  return out
}

function money(n: number, locale: 'cs' | 'en'): string {
  return `${n.toLocaleString(locale === 'cs' ? 'cs-CZ' : 'en-US')} ${locale === 'cs' ? 'Kč' : 'CZK'}`
}

function priceLine(ty: PublicLodgingType, t: ReturnType<typeof useTranslations<'lodging'>>): string {
  if (ty.sellMode === 'PER_BED') return t('priceBed', { adult: ty.priceAdult ?? 0, child: ty.priceChild })
  const from = Math.min(...ty.occupancyPrices.map((p) => p.pricePerNight))
  return t('priceUnit', { persons: ty.maxPersons ?? 0, from, child: ty.priceChild })
}

function minDay(a: string, b: string): string {
  return a < b ? a : b
}

function bump(
  all: Record<string, { adults: number; children: number }>,
  typeId: string,
  who: 'adults' | 'children',
  delta: number,
): Record<string, { adults: number; children: number }> {
  const cur = all[typeId] ?? { adults: 0, children: 0 }
  return { ...all, [typeId]: { ...cur, [who]: Math.max(0, cur[who] + delta) } }
}
