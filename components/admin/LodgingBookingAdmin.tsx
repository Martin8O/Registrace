'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { DateInput } from '@/components/admin/DateTimeInputs'
import { formatIsoDate } from '@/lib/utils/dateInput'
import { useDebounce } from '@/lib/utils/useDebounce'
import type { LodgingBookingDetail } from '@/modules/lodging/admin'

// One accommodation request in the admin (M65e). What can be done follows the
// state: a waiting request is confirmed, edited (and confirmed), or rejected; a
// confirmed booking is edited, cancelled, marked paid. Every write carries the
// version the admin saw, so two admins never both win. The server decides;
// this screen only puts its refusals into words.

type Age = 'AGE_0_3' | 'AGE_4_7' | 'AGE_8_14' | 'AGE_15_PLUS'
const AGES: Age[] = ['AGE_15_PLUS', 'AGE_8_14', 'AGE_4_7', 'AGE_0_3']

export type PaymentQr = { svg: string; account: string; amount: number; vs: string; message: string }

export default function LodgingBookingAdmin({ booking, qr = null }: { booking: LodgingBookingDetail; qr?: PaymentQr | null }) {
  const t = useTranslations('admin.lodging')
  const locale = useLocale() as 'cs' | 'en'
  const router = useRouter()
  const [showQr, setShowQr] = useState(false)
  const name = (x: { name_cs: string; name_en: string }) => (locale === 'cs' ? x.name_cs : x.name_en)
  const money = (n: number) => n.toLocaleString(locale === 'cs' ? 'cs-CZ' : 'en-US')
  const instant = (iso: string) =>
    new Intl.DateTimeFormat(locale === 'cs' ? 'cs-CZ' : 'en-GB', {
      timeZone: 'Europe/Prague',
      day: 'numeric',
      month: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso))

  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [deciding, setDeciding] = useState<'REJECT' | 'CANCEL' | null>(null)
  const [reason, setReason] = useState('')
  const [method, setMethod] = useState<'CASH' | 'CARD'>('CASH')
  const [editing, setEditing] = useState(false)

  const status = booking.status
  const stored = booking.storedStatus
  const canConfirm = stored === 'PENDING' || stored === 'EXPIRED'
  const canReject = stored === 'PENDING'
  const canCancel = stored === 'CONFIRMED'
  const canEdit = stored === 'PENDING' || stored === 'CONFIRMED' || stored === 'EXPIRED'

  async function send(url: string, method: string, body: unknown, ok: string): Promise<boolean> {
    setBusy(true)
    setError(null)
    setToast(null)
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      if (res.ok) {
        // A decision or edit that stands but whose mail to the guest failed says
        // so, instead of the usual "the guest got an e-mail".
        const done = (await res.json().catch(() => ({}))) as { data?: { mailSent?: boolean | null } }
        setToast(done.data?.mailSent === false ? t('booking.done.mailFailed') : ok)
        router.refresh()
        return true
      }
      const data = (await res.json().catch(() => ({}))) as { error?: string; shortages?: { night: string }[] }
      setError(errorText(res.status, data))
      return false
    } catch {
      setError(t('booking.errors.generic'))
      return false
    } finally {
      setBusy(false)
    }
  }

  function errorText(status: number, data: { error?: string; shortages?: { night: string }[] }): string {
    if (status === 503) return t('booking.errors.busy')
    if (status === 400 || status === 422) return t('booking.errors.invalid')
    if (status === 403 || status === 404) return t('booking.errors.missing')
    // The server refuses with stable codes; each has its sentence.
    const byCode: Record<string, string> = {
      no_capacity: t('booking.errors.noCapacity', {
        nights: [...new Set((data.shortages ?? []).map((s) => s.night))]
          .slice(0, 6)
          .map((n) => formatIsoDate(n, locale))
          .join(', '),
      }),
      paid_total_change: t('booking.errors.paidTotal'),
      never_verified: t('booking.errors.neverVerified'),
      stay_over: t('booking.errors.stayOver'),
      type_gone: t('booking.errors.typeGone'),
      not_applicable: t('booking.errors.notApplicable'),
      changed_meanwhile: t('booking.errors.conflict'),
    }
    return byCode[data.error ?? ''] ?? t('booking.errors.generic')
  }

  const decide = async (action: 'CONFIRM' | 'REJECT' | 'CANCEL') => {
    const done = { CONFIRM: 'confirmed', REJECT: 'rejected', CANCEL: 'cancelled' } as const
    const ok = await send(
      `/api/admin/lodging/bookings/${booking.id}/decision`,
      'POST',
      { action, updatedAt: booking.updatedAt, ...(action === 'CONFIRM' ? {} : { reason }) },
      t(`booking.done.${done[action]}`),
    )
    if (ok) {
      setDeciding(null)
      setReason('')
    }
  }

  const pay = (paid: boolean) =>
    send(
      `/api/admin/lodging/bookings/${booking.id}/payment`,
      'PUT',
      { updatedAt: booking.updatedAt, paid, method: paid ? method : null },
      t('booking.done.paid'),
    )

  async function resend() {
    setBusy(true)
    setError(null)
    setToast(null)
    try {
      const res = await fetch(`/api/admin/lodging/bookings/${booking.id}/resend`, { method: 'POST' })
      const ok = res.ok && ((await res.json()) as { data: { sent: boolean } }).data.sent
      if (ok) {
        setToast(t('booking.done.resent'))
        // Recording the notice moves the booking's version: re-read it, or the
        // next action would be refused as "changed meanwhile".
        router.refresh()
      } else setError(t('booking.done.resendFailed'))
    } catch {
      setError(t('booking.done.resendFailed'))
    } finally {
      setBusy(false)
    }
  }

  const badge =
    status === 'CONFIRMED'
      ? 'border-success-500/40 bg-success-50 text-success-700'
      : status === 'PENDING'
        ? 'border-gold-300 bg-gold-50 text-gold-800'
        : 'border-neutral-300 bg-neutral-100 text-neutral-600'

  return (
    <div className="space-y-6">
      <header>
        <Link href={`/${locale}/admin/lodging`} className="text-sm text-primary-600 hover:text-primary-700">
          ← {t('booking.back')}
        </Link>
        <h1 className="mt-2 flex flex-wrap items-center gap-3 font-serif text-3xl font-semibold text-neutral-900">
          {t('booking.title', { number: booking.bookingNumber })}
          <span className={`badge border text-sm ${badge}`}>{t(`status.${status}`)}</span>
        </h1>
        <div className="mt-2 h-0.5 w-12 rounded bg-primary-500" />
        {status === 'PENDING' && booking.holdExpiresAt && (
          <p className="mt-3 text-sm text-gold-800">{t('booking.holdUntil', { until: instant(booking.holdExpiresAt) })}</p>
        )}
        {status === 'EXPIRED' && canConfirm && <p className="mt-3 text-sm text-neutral-600">{t('booking.expiredNote')}</p>}
        {stored === 'EXPIRED' && !booking.expiryNoticeSentAt && (
          <p className="mt-2 text-sm text-danger-700">{t('booking.noticeFailed')}</p>
        )}
      </header>

      {toast && (
        <div role="status" className="rounded-lg border border-success-500/40 bg-success-50 p-3 text-sm text-success-700">
          {toast}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-danger-500/40 bg-danger-50 p-3 text-sm text-danger-700">
          {error}
        </div>
      )}

      {/* ── Actions ── */}
      {!editing && (
        <div className="flex flex-wrap gap-3">
          {canConfirm && (
            <button type="button" className="btn-primary disabled:opacity-50" disabled={busy} onClick={() => decide('CONFIRM')}>
              {t('booking.actions.confirm')}
            </button>
          )}
          {canEdit && (
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setEditing(true)}>
              {t('booking.actions.edit')}
            </button>
          )}
          {canReject && (
            <button type="button" className="btn-secondary text-danger-700" disabled={busy} onClick={() => setDeciding('REJECT')}>
              {t('booking.actions.reject')}
            </button>
          )}
          {canCancel && (
            <button type="button" className="btn-secondary text-danger-700" disabled={busy} onClick={() => setDeciding('CANCEL')}>
              {t('booking.actions.cancel')}
            </button>
          )}
          {qr && (
            <button
              type="button"
              className="btn-secondary"
              aria-expanded={showQr}
              aria-controls="lodging-payment-qr"
              onClick={() => setShowQr((v) => !v)}
            >
              {t('booking.qr.button')}
            </button>
          )}
          <button type="button" className="text-sm text-primary-600 hover:text-primary-700 disabled:opacity-50" disabled={busy} onClick={resend}>
            {t('booking.actions.resend')}
          </button>
        </div>
      )}

      {qr && showQr && !editing && (
        <section id="lodging-payment-qr" className="section-card flex flex-wrap items-center gap-6">
          {/* The SVG is the library's output for our own payment string — no guest text in it. */}
          <div
            role="img"
            aria-label={t('booking.qr.alt')}
            className="h-52 w-52 shrink-0 rounded-lg border border-neutral-200 bg-white p-1 [&>svg]:h-full [&>svg]:w-full"
            dangerouslySetInnerHTML={{ __html: qr.svg }}
          />
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-neutral-500">{t('booking.qr.account')}</dt>
            <dd className="font-mono text-neutral-900">{qr.account}</dd>
            <dt className="text-neutral-500">{t('booking.qr.amount')}</dt>
            <dd className="font-mono font-semibold text-neutral-900">{money(qr.amount)} Kč</dd>
            <dt className="text-neutral-500">{t('booking.qr.vs')}</dt>
            <dd className="font-mono text-neutral-900">{qr.vs}</dd>
            <dt className="text-neutral-500">{t('booking.qr.message')}</dt>
            <dd className="text-neutral-900">{qr.message}</dd>
            <dd className="col-span-2 pt-2 text-xs text-neutral-500">{t('booking.qr.hint')}</dd>
          </dl>
        </section>
      )}

      {deciding && (
        <section className="section-card space-y-3 border border-danger-500/30">
          <h2 className="font-serif text-lg font-semibold text-neutral-900">
            {deciding === 'REJECT' ? t('booking.actions.rejectTitle') : t('booking.actions.cancelTitle')}
          </h2>
          <p className="text-sm text-neutral-600">{t('booking.actions.decisionBody')}</p>
          <label htmlFor="lb-reason" className="form-label">{t('booking.actions.reasonLabel')}</label>
          <textarea id="lb-reason" rows={3} className="bdc-input" value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="flex gap-3">
            <button type="button" className="btn-primary bg-danger-600 disabled:opacity-50" disabled={busy} onClick={() => decide(deciding)}>
              {deciding === 'REJECT' ? t('booking.actions.reject') : t('booking.actions.cancel')}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setDeciding(null)}>
              {t('booking.actions.back')}
            </button>
          </div>
        </section>
      )}

      {editing ? (
        <BookingEditor booking={booking} busy={busy} send={send} errorText={errorText} onClose={() => setEditing(false)} />
      ) : (
        <>
          <section className="section-card">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-neutral-500">{t('booking.fields.centre')}</dt>
              <dd className="text-neutral-900">{name(booking.center)}</dd>
              <dt className="text-neutral-500">{t('booking.fields.stay')}</dt>
              <dd className="text-neutral-900">
                {formatIsoDate(booking.checkIn, locale)} – {formatIsoDate(booking.checkOut, locale)} ·{' '}
                {t('booking.nights', { count: booking.nights })}
              </dd>
              <dt className="text-neutral-500">{t('booking.fields.email')}</dt>
              <dd><a className="text-primary-600 hover:text-primary-700" href={`mailto:${booking.email}`}>{booking.email}</a></dd>
              {booking.phone && (
                <>
                  <dt className="text-neutral-500">{t('booking.fields.phone')}</dt>
                  <dd><a className="text-primary-600 hover:text-primary-700" href={`tel:${booking.phone.replace(/[^\d+]/g, '')}`}>{booking.phone}</a></dd>
                </>
              )}
              {booking.guestNote && (
                <>
                  <dt className="text-neutral-500">{t('booking.fields.guestNote')}</dt>
                  <dd className="whitespace-pre-line text-neutral-900">{booking.guestNote}</dd>
                </>
              )}
              {booking.adminNote && (
                <>
                  <dt className="text-neutral-500">{t('booking.fields.adminNote')}</dt>
                  <dd className="whitespace-pre-line text-neutral-900">{booking.adminNote}</dd>
                </>
              )}
              <dt className="text-neutral-500">{t('booking.fields.created')}</dt>
              <dd className="text-neutral-900">{instant(booking.createdAt)}</dd>
              {booking.decidedAt && (
                <>
                  <dt className="text-neutral-500">{t('booking.fields.decided')}</dt>
                  <dd className="text-neutral-900">
                    {instant(booking.decidedAt)}
                    {booking.decidedBy && ` · ${booking.decidedBy}`}
                  </dd>
                </>
              )}
              {booking.rejectReason && (
                <>
                  <dt className="text-neutral-500">{t('booking.fields.reason')}</dt>
                  <dd className="whitespace-pre-line text-neutral-900">{booking.rejectReason}</dd>
                </>
              )}
              <dt className="text-neutral-500">{t('booking.fields.language')}</dt>
              <dd className="text-neutral-900">{booking.locale.toUpperCase()}</dd>
            </dl>
          </section>

          <section className="section-card space-y-2">
            <h2 className="font-serif text-lg font-semibold text-neutral-900">{t('booking.itemsTitle')}</h2>
            <ul className="space-y-1 text-sm text-neutral-800">
              {booking.items.map((it, i) => (
                <li key={i}>
                  <span className="font-medium">{name(it)}</span>{' '}
                  <span className="text-neutral-600">
                    {t('booking.itemLine', {
                      adults: it.adults,
                      children: it.children,
                      price: money(it.pricePerNight),
                      total: money(it.totalPrice),
                    })}
                  </span>
                </li>
              ))}
            </ul>
            <p className="border-t border-neutral-200 pt-2 font-semibold text-neutral-900">
              {t('booking.fields.total')}: {money(booking.totalPrice)} {locale === 'cs' ? 'Kč' : 'CZK'}
            </p>
          </section>

          <section className="section-card space-y-2">
            <h2 className="font-serif text-lg font-semibold text-neutral-900">{t('booking.guestsTitle')}</h2>
            <ul className="space-y-1 text-sm text-neutral-800">
              {booking.guests.map((g, i) => (
                <li key={i}>
                  {g.fullName} <span className="text-neutral-500">· {t(`booking.age.${g.ageCategory}`)}</span>
                </li>
              ))}
            </ul>
          </section>

          {(stored === 'CONFIRMED' || (stored === 'CANCELLED' && booking.paid)) && (
            <section className="section-card space-y-3">
              <h2 className="font-serif text-lg font-semibold text-neutral-900">{t('booking.fields.payment')}</h2>
              {booking.paid ? (
                <div className="flex flex-wrap items-center gap-4">
                  <span className="text-success-700">
                    {booking.paymentMethod === 'CARD' ? t('booking.paidCard') : t('booking.paidCash')}
                    {booking.paidAt && ` · ${instant(booking.paidAt)}`}
                  </span>
                  <button type="button" className="text-sm text-primary-600 hover:text-primary-700" disabled={busy} onClick={() => pay(false)}>
                    {t('booking.actions.markUnpaid')}
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-4">
                  <span className="text-neutral-600">{t('booking.unpaid')}</span>
                  <fieldset className="flex flex-wrap items-center gap-4">
                    <legend className="sr-only">{t('booking.actions.paymentMethod')}</legend>
                    {(['CASH', 'CARD'] as const).map((m) => (
                      <label key={m} className="flex items-center gap-2 text-sm">
                        <input type="radio" name="lb-method" checked={method === m} onChange={() => setMethod(m)} />
                        {m === 'CASH' ? t('booking.actions.cash') : t('booking.actions.card')}
                      </label>
                    ))}
                  </fieldset>
                  <button type="button" className="btn-secondary disabled:opacity-50" disabled={busy} onClick={() => pay(true)}>
                    {t('booking.actions.markPaid')}
                  </button>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  )
}

// The full edit: stay, what is booked, who comes, phone and the admin's note.
function BookingEditor({
  booking,
  busy,
  send,
  errorText,
  onClose,
}: {
  booking: LodgingBookingDetail
  busy: boolean
  send: (url: string, method: string, body: unknown, ok: string) => Promise<boolean>
  errorText: (status: number, data: { error?: string; shortages?: { night: string }[] }) => string
  onClose: () => void
}) {
  const t = useTranslations('admin.lodging')
  const locale = useLocale() as 'cs' | 'en'
  const name = (x: { name_cs: string; name_en: string }) => (locale === 'cs' ? x.name_cs : x.name_en)
  const [checkIn, setCheckIn] = useState(booking.checkIn)
  const [checkOut, setCheckOut] = useState(booking.checkOut)
  const [items, setItems] = useState(booking.items.map((i) => ({ unitTypeId: i.unitTypeId, adults: i.adults, children: i.children })))
  const [guests, setGuests] = useState<{ fullName: string; ageCategory: Age }[]>(booking.guests)
  const [phone, setPhone] = useState(booking.phone ?? '')
  const [adminNote, setAdminNote] = useState(booking.adminNote ?? '')
  // What can be saved follows the DISPLAYED state: a lapsed hold is only
  // confirmed (with the edit), never saved as "changed".
  const canConfirm = booking.status === 'PENDING' || booking.status === 'EXPIRED'
  const canSave = booking.status === 'PENDING' || booking.status === 'CONFIRMED'
  const namesOk = guests.every((g) => g.fullName.trim().length >= 2)

  const num = (s: string) => Math.max(0, Math.min(10, Number.parseInt(s, 10) || 0))
  const fmt = (n: number) => n.toLocaleString(locale === 'cs' ? 'cs-CZ' : 'en-US')

  // The new total and any night that would not fit, before saving (S7).
  type Preview = { oldTotal: number; newTotal: number; shortages: { night: string }[] }
  // A refused preview carries its sentence instead of a total, so an edit the
  // server will not take (say, three adults with two adults named) says why
  // rather than leaving "calculating…" on screen.
  const [preview, setPreview] = useState<{ key: string; data: Preview | null; refused: string | null } | null>(null)
  const payloadKey = JSON.stringify({ checkIn, checkOut, items, guests })
  const debounced = useDebounce(payloadKey, 400)
  const shownPreview = preview?.key === payloadKey ? preview.data : null
  // Nothing is asked of the server for a stay that ends before it starts or a
  // guest still without a name; say so instead of "calculating…".
  const shownRefusal =
    !namesOk || checkOut <= checkIn
      ? t('booking.errors.invalid')
      : preview?.key === payloadKey
        ? preview.refused
        : null
  useEffect(() => {
    if (!namesOk || checkOut <= checkIn) return
    const controller = new AbortController()
    fetch(`/api/admin/lodging/bookings/${booking.id}/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        updatedAt: booking.updatedAt,
        checkIn,
        checkOut,
        items,
        guests,
        confirm: !canSave,
      }),
    })
      .then(async (res) => {
        if (res.ok) {
          setPreview({ key: debounced, data: ((await res.json()) as { data: Preview }).data, refused: null })
        } else {
          const body = (await res.json().catch(() => ({}))) as { error?: string; shortages?: { night: string }[] }
          setPreview({ key: debounced, data: null, refused: errorText(res.status, body) })
        }
      })
      .catch(() => {})
    return () => controller.abort()
  }, [debounced]) // eslint-disable-line react-hooks/exhaustive-deps

  async function save(confirm: boolean) {
    const ok = await send(
      `/api/admin/lodging/bookings/${booking.id}`,
      'PUT',
      { updatedAt: booking.updatedAt, checkIn, checkOut, items, guests, phone, adminNote, confirm },
      confirm ? t('booking.done.confirmed') : t('booking.done.saved'),
    )
    if (ok) onClose()
  }

  return (
    <section className="section-card space-y-5">
      <h2 className="font-serif text-xl font-semibold text-neutral-900">{t('booking.edit.title')}</h2>
      <div className="flex flex-wrap gap-4">
        <div>
          <span className="form-label">{t('booking.edit.checkIn')}</span>
          <DateInput value={checkIn} locale={locale} ariaLabel={t('booking.edit.checkIn')} onChange={setCheckIn} />
        </div>
        <div>
          <span className="form-label">{t('booking.edit.checkOut')}</span>
          <DateInput value={checkOut} locale={locale} min={checkIn} ariaLabel={t('booking.edit.checkOut')} onChange={setCheckOut} />
        </div>
      </div>

      <fieldset className="space-y-2">
        <legend className="form-label">{t('booking.edit.itemsTitle')}</legend>
        {items.map((it, i) => (
          <div key={i} className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor={`le-type-${i}`} className="block text-xs text-neutral-500">{t('booking.edit.type')}</label>
              <select
                id={`le-type-${i}`}
                className="bdc-input"
                value={it.unitTypeId}
                onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, unitTypeId: e.target.value } : x)))}
              >
                {booking.types.map((ty) => (
                  <option key={ty.id} value={ty.id}>
                    {name(ty)}
                    {!ty.isActive && ` ${t('booking.edit.withdrawn')}`}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-24">
              <label htmlFor={`le-adults-${i}`} className="block text-xs text-neutral-500">{t('booking.edit.adults')}</label>
              <input
                id={`le-adults-${i}`}
                className="bdc-input"
                inputMode="numeric"
                value={it.adults}
                onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, adults: num(e.target.value) } : x)))}
              />
            </div>
            <div className="w-24">
              <label htmlFor={`le-children-${i}`} className="block text-xs text-neutral-500">{t('booking.edit.children')}</label>
              <input
                id={`le-children-${i}`}
                className="bdc-input"
                inputMode="numeric"
                value={it.children}
                onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, children: num(e.target.value) } : x)))}
              />
            </div>
            {items.length > 1 && (
              <button
                type="button"
                aria-label={`${t('booking.edit.remove')}: ${t('booking.edit.itemsTitle')} ${i + 1}`}
                className="pb-2 text-sm text-danger-600"
                onClick={() => setItems(items.filter((_, j) => j !== i))}
              >
                {t('booking.edit.remove')}
              </button>
            )}
          </div>
        ))}
        {items.length < 10 && booking.types.length > 0 && (
          <button
            type="button"
            className="text-sm text-primary-600 hover:text-primary-700"
            onClick={() => setItems([...items, { unitTypeId: booking.types[0]!.id, adults: 1, children: 0 }])}
          >
            + {t('booking.edit.addItem')}
          </button>
        )}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="form-label">{t('booking.edit.guestsTitle')}</legend>
        {guests.map((g, i) => (
          <div key={i} className="flex flex-wrap items-end gap-3">
            <div className="min-w-60 flex-1">
              <label htmlFor={`le-guest-${i}`} className="block text-xs text-neutral-500">{t('booking.edit.name')}</label>
              <input
                id={`le-guest-${i}`}
                className="bdc-input"
                value={g.fullName}
                onChange={(e) => setGuests(guests.map((x, j) => (j === i ? { ...x, fullName: e.target.value } : x)))}
              />
            </div>
            <div>
              <label htmlFor={`le-age-${i}`} className="block text-xs text-neutral-500">{t('booking.edit.age')}</label>
              <select
                id={`le-age-${i}`}
                className="bdc-input"
                value={g.ageCategory}
                onChange={(e) => setGuests(guests.map((x, j) => (j === i ? { ...x, ageCategory: e.target.value as Age } : x)))}
              >
                {AGES.map((a) => (
                  <option key={a} value={a}>{t(`booking.age.${a}`)}</option>
                ))}
              </select>
            </div>
            {guests.length > 1 && (
              <button
                type="button"
                aria-label={`${t('booking.edit.remove')}: ${g.fullName || i + 1}`}
                className="pb-2 text-sm text-danger-600"
                onClick={() => setGuests(guests.filter((_, j) => j !== i))}
              >
                {t('booking.edit.remove')}
              </button>
            )}
          </div>
        ))}
        {guests.length < 10 && (
          <button
            type="button"
            className="text-sm text-primary-600 hover:text-primary-700"
            onClick={() => setGuests([...guests, { fullName: '', ageCategory: 'AGE_15_PLUS' }])}
          >
            + {t('booking.edit.addGuest')}
          </button>
        )}
      </fieldset>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <label htmlFor="le-phone" className="form-label">{t('booking.edit.phone')}</label>
          <input id="le-phone" className="bdc-input" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
        <div>
          <label htmlFor="le-note" className="form-label">{t('booking.edit.adminNote')}</label>
          <textarea id="le-note" rows={2} className="bdc-input" value={adminNote} onChange={(e) => setAdminNote(e.target.value)} />
        </div>
      </div>
      <p aria-live="polite" className={`text-sm font-medium ${shownRefusal ? 'text-danger-700' : 'text-neutral-800'}`}>
        {shownRefusal
          ? shownRefusal
          : !shownPreview
          ? t('booking.edit.checking')
          : shownPreview.newTotal !== shownPreview.oldTotal
            ? t('booking.edit.newTotal', { old: fmt(shownPreview.oldTotal), new: fmt(shownPreview.newTotal) })
            : t('booking.edit.sameTotal', { total: fmt(shownPreview.oldTotal) })}
      </p>
      {shownPreview && booking.paid && shownPreview.newTotal !== shownPreview.oldTotal && (
        <p className="text-sm text-danger-700">{t('booking.errors.paidTotal')}</p>
      )}
      {shownPreview && shownPreview.shortages.length > 0 && (
        <p className="text-sm text-danger-700">
          {t('booking.edit.short', {
            nights: [...new Set(shownPreview.shortages.map((x) => x.night))]
              .slice(0, 6)
              .map((n) => formatIsoDate(n, locale))
              .join(', '),
          })}
        </p>
      )}
      <p className="text-sm text-neutral-500">{t('booking.edit.priceNote')}</p>
      <div className="flex flex-wrap gap-3">
        {canConfirm && (
          <button type="button" className="btn-primary disabled:opacity-50" disabled={busy || !namesOk} onClick={() => save(true)}>
            {t('booking.edit.saveConfirm')}
          </button>
        )}
        {canSave && (
          <button
            type="button"
            className={`${canConfirm ? 'btn-secondary' : 'btn-primary'} disabled:opacity-50`}
            disabled={busy || !namesOk}
            onClick={() => save(false)}
          >
            {t('booking.edit.save')}
          </button>
        )}
        <button type="button" className="btn-secondary" onClick={onClose}>
          {t('booking.edit.close')}
        </button>
      </div>
    </section>
  )
}
