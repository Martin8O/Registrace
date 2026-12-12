'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { DateInput } from '@/components/admin/DateTimeInputs'
import HelpHint from '@/components/admin/HelpHint'
import { parseCzechAccount } from '@/lib/utils/czechPayment'
import type { LodgingSettingsView, LodgingTypeView } from '@/modules/lodging/settings'
import { formatIsoDate } from '@/lib/utils/dateInput'

// One centre's accommodation set-up (M65c): the switch and texts, the types
// and their prices, closed periods and who gets the new-request e-mails. Each
// part saves on its own; after a save the server page re-reads (router.refresh)
// so the occupancy grid above follows. The server is the authority on every
// rule — this form only prevents the obvious and shows its refusals in words.

type Mode = 'PER_BED' | 'WHOLE_UNIT'

type TypeForm = {
  id: string | null
  name_cs: string
  name_en: string
  description_cs: string
  description_en: string
  sellMode: Mode
  quantity: string
  maxPersons: string
  priceAdult: string
  priceChild: string
  occupancy: string[] // index 0 = price for 1 adult
  modeLocked: boolean
}

type ApiError = { error?: string; nights?: { night: string }[] }

const toInt = (s: string): number | null => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : null)

function emptyType(): TypeForm {
  return {
    id: null,
    name_cs: '',
    name_en: '',
    description_cs: '',
    description_en: '',
    sellMode: 'PER_BED',
    quantity: '',
    maxPersons: '2',
    priceAdult: '',
    priceChild: '',
    occupancy: ['', ''],
    modeLocked: false,
  }
}

function typeFormOf(t: LodgingTypeView): TypeForm {
  const max = t.maxPersons ?? 2
  return {
    id: t.id,
    name_cs: t.name_cs,
    name_en: t.name_en,
    description_cs: t.description_cs ?? '',
    description_en: t.description_en ?? '',
    sellMode: t.sellMode,
    quantity: String(t.quantity),
    maxPersons: String(max),
    priceAdult: t.priceAdult === null ? '' : String(t.priceAdult),
    priceChild: String(t.priceChild),
    occupancy: Array.from({ length: max }, (_, i) => {
      const row = t.occupancyPrices.find((p) => p.adults === i + 1)
      return row ? String(row.pricePerNight) : ''
    }),
    modeLocked: t.hasBookings,
  }
}

export default function LodgingSettingsEditor({ view }: { view: LodgingSettingsView }) {
  const t = useTranslations('admin.lodging')
  const tc = useTranslations('admin.common')
  const locale = useLocale() as 'cs' | 'en'
  const router = useRouter()
  const centerId = view.center.id

  const [toast, setToast] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // ── type form ──
  const [typeForm, setTypeForm] = useState<TypeForm | null>(null)
  const typeRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (typeForm) typeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [typeForm?.id, typeForm === null]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── closure form ──
  const [closure, setClosure] = useState({
    unitTypeId: '',
    firstNight: view.today,
    lastNight: view.today,
    quantity: '',
    note: '',
  })

  const typeName = (id: string | null) => {
    if (id === null) return t('closures.wholeCentre')
    const ty = view.types.find((x) => x.id === id)
    return ty ? (locale === 'cs' ? ty.name_cs : ty.name_en) : '—'
  }

  // One call path: JSON in, the refusal put into words out.
  async function send(url: string, method: string, body: unknown, okMessage: string): Promise<boolean> {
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
        setToast(okMessage)
        router.refresh()
        return true
      }
      const data = (await res.json().catch(() => ({}))) as ApiError
      setError(errorText(res.status, data))
      return false
    } catch {
      setError(t('errors.generic'))
      return false
    } finally {
      setBusy(false)
    }
  }

  function errorText(status: number, data: ApiError): string {
    if (status === 400) return t('errors.validation')
    if (status === 503) return t('errors.busy')
    const code = data.error ?? ''
    if (code === 'capacity_in_use') {
      const nights = [...new Set((data.nights ?? []).map((n) => n.night))]
      const shown = nights.slice(0, 6).map((n) => formatIsoDate(n, locale)).join(', ')
      return t('errors.capacity_in_use', { nights: nights.length > 6 ? `${shown} …` : shown })
    }
    // Every refusal code the server sends has its sentence in errors.*.
    return code && t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.generic')
  }

  // ── actions ──

  function typePayload(f: TypeForm) {
    const max = toInt(f.maxPersons)
    return {
      name_cs: f.name_cs,
      name_en: f.name_en,
      description_cs: f.description_cs,
      description_en: f.description_en,
      sellMode: f.sellMode,
      quantity: toInt(f.quantity) ?? 0,
      maxPersons: f.sellMode === 'WHOLE_UNIT' ? max : null,
      priceAdult: f.sellMode === 'PER_BED' ? toInt(f.priceAdult) : null,
      priceChild: toInt(f.priceChild) ?? -1,
      occupancyPrices:
        f.sellMode === 'WHOLE_UNIT' && max !== null
          ? f.occupancy.slice(0, max).map((p, i) => ({ adults: i + 1, pricePerNight: toInt(p) ?? -1 }))
          : [],
    }
  }

  function typeFormComplete(f: TypeForm): boolean {
    if (!f.name_cs.trim() || !f.name_en.trim()) return false
    if (!toInt(f.quantity)) return false
    if (toInt(f.priceChild) === null) return false
    if (f.sellMode === 'PER_BED') return toInt(f.priceAdult) !== null
    const max = toInt(f.maxPersons)
    if (!max || max > 20) return false
    return f.occupancy.slice(0, max).every((p) => toInt(p) !== null) && f.occupancy.length >= max
  }

  async function saveType() {
    if (!typeForm) return
    const ok = await send(
      typeForm.id ? `/api/admin/lodging/types/${typeForm.id}` : `/api/admin/lodging/centres/${centerId}/types`,
      typeForm.id ? 'PUT' : 'POST',
      typePayload(typeForm),
      t('types.saved'),
    )
    if (ok) setTypeForm(null)
  }

  const setActive = (ty: LodgingTypeView, isActive: boolean) =>
    send(`/api/admin/lodging/types/${ty.id}`, 'PATCH', { isActive }, t('types.saved'))

  async function addClosure() {
    const ok = await send(
      `/api/admin/lodging/centres/${centerId}/closures`,
      'POST',
      {
        unitTypeId: closureTypeId || null,
        firstNight: closure.firstNight,
        lastNight: closure.lastNight,
        quantity: closureTypeId && closure.quantity ? toInt(closure.quantity) : null,
        note: closure.note,
      },
      t('closures.saved'),
    )
    if (ok) setClosure({ ...closure, quantity: '', note: '' })
  }

  const reopen = (id: string) => send(`/api/admin/lodging/closures/${id}`, 'DELETE', undefined, t('closures.reopened'))

  const setNotify = (userId: string, receive: boolean) =>
    send(`/api/admin/lodging/centres/${centerId}/notify`, 'PUT', { userId, receive }, t('notify.saved'))

  // Keep the occupancy rows in step with "how many people fit in one".
  function setMaxPersons(value: string) {
    if (!typeForm) return
    const max = toInt(value)
    const occupancy = [...typeForm.occupancy]
    if (max && max <= 20) while (occupancy.length < max) occupancy.push('')
    setTypeForm({ ...typeForm, maxPersons: value, occupancy })
  }

  const priceSummary = (ty: LodgingTypeView) => {
    if (ty.sellMode === 'PER_BED') return t('types.summaryBed', { adult: ty.priceAdult ?? 0, child: ty.priceChild })
    const from = Math.min(...ty.occupancyPrices.map((p) => p.pricePerNight))
    return t('types.summaryUnit', { from: Number.isFinite(from) ? from : 0, child: ty.priceChild })
  }

  // A type withdrawn since it was picked leaves the list; the form then means the
  // whole centre, exactly as the list shows, and never posts the hidden option.
  const selectedType = view.types.find((x) => x.id === closure.unitTypeId && x.isActive)
  const closureTypeId = selectedType ? selectedType.id : ''
  const maxForm = typeForm ? toInt(typeForm.maxPersons) : null

  return (
    <div className="space-y-8">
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

      {/* ── Basic settings ── keyed on the STORED values: useState keeps its first
          value across the refresh after a save, so without the remount a refused
          switch-on would leave the box ticked while the centre stays off. Saving
          another section does not change the key, so unsaved text here survives. */}
      <BasicSettings key={JSON.stringify(view.settings)} stored={view.settings} centerId={centerId} busy={busy} send={send} />

      {/* ── Types ── */}
      <section className="section-card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-serif text-xl font-semibold text-neutral-900">{t('types.title')}</h2>
          <button type="button" className="btn-secondary" onClick={() => { setError(null); setTypeForm(emptyType()) }}>
            {t('types.add')}
          </button>
        </div>
        {view.types.length === 0 ? (
          <p className="text-sm text-neutral-500">{t('types.empty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-neutral-200 text-left text-neutral-500">
                  <th className="py-2 pr-3 font-medium">{t('types.table.name')}</th>
                  <th className="py-2 pr-3 font-medium">{t('types.table.mode')}</th>
                  <th className="py-2 pr-3 font-medium">{t('types.table.quantity')}</th>
                  <th className="py-2 pr-3 font-medium">{t('types.table.prices')}</th>
                  <th className="py-2 text-right font-medium">{t('types.table.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {view.types.map((ty) => (
                  <tr key={ty.id} className={`border-b border-neutral-100 last:border-0 ${ty.isActive ? '' : 'opacity-60'}`}>
                    <td className="py-2 pr-3 font-medium text-neutral-900">
                      {locale === 'cs' ? ty.name_cs : ty.name_en}
                      {!ty.isActive && (
                        <span className="badge ml-2 border border-neutral-300 bg-neutral-200 text-neutral-600">{t('types.inactive')}</span>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-neutral-700">{ty.sellMode === 'PER_BED' ? t('types.perBed') : t('types.wholeUnit')}</td>
                    <td className="py-2 pr-3 text-neutral-700">
                      {ty.sellMode === 'PER_BED'
                        ? t('types.beds', { count: ty.quantity })
                        : t('types.units', { count: ty.quantity, persons: ty.maxPersons ?? 0 })}
                    </td>
                    <td className="py-2 pr-3 text-neutral-700">{priceSummary(ty)}</td>
                    <td className="space-x-3 whitespace-nowrap py-2 text-right">
                      <button
                        type="button"
                        className="font-medium text-primary-600 hover:text-primary-700"
                        onClick={() => { setError(null); setTypeForm(typeFormOf(ty)) }}
                      >
                        {tc('edit')}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="font-medium text-neutral-600 hover:text-neutral-800 disabled:opacity-50"
                        onClick={() => setActive(ty, !ty.isActive)}
                      >
                        {ty.isActive ? t('types.deactivate') : t('types.activate')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {typeForm && (
          <div ref={typeRef} className="scroll-mt-6 space-y-5 rounded-lg border border-neutral-200 p-4">
            <h3 className="font-serif text-lg font-semibold text-neutral-900">
              {typeForm.id ? t('types.editTitle') : t('types.addTitle')}
            </h3>
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <div>
                <label htmlFor="lt-name-cs" className="form-label">{t('types.nameCs')}</label>
                <input id="lt-name-cs" className="bdc-input" value={typeForm.name_cs} onChange={(e) => setTypeForm({ ...typeForm, name_cs: e.target.value })} />
              </div>
              <div>
                <label htmlFor="lt-name-en" className="form-label">{t('types.nameEn')}</label>
                <input id="lt-name-en" className="bdc-input" value={typeForm.name_en} onChange={(e) => setTypeForm({ ...typeForm, name_en: e.target.value })} />
              </div>
              <div>
                <label htmlFor="lt-desc-cs" className="form-label">{t('types.descCs')}</label>
                <textarea id="lt-desc-cs" rows={2} className="bdc-input" value={typeForm.description_cs} onChange={(e) => setTypeForm({ ...typeForm, description_cs: e.target.value })} />
              </div>
              <div>
                <label htmlFor="lt-desc-en" className="form-label">{t('types.descEn')}</label>
                <textarea id="lt-desc-en" rows={2} className="bdc-input" value={typeForm.description_en} onChange={(e) => setTypeForm({ ...typeForm, description_en: e.target.value })} />
              </div>
            </div>

            <fieldset>
              {/* The visible caption carries a "?" beside it; a button inside the
                  legend would become part of the group's accessible name. */}
              <legend className="sr-only">{t('types.mode')}</legend>
              <div className="mb-2 flex items-center gap-1.5">
                <span aria-hidden="true" className="text-sm font-medium text-neutral-700">{t('types.mode')}</span>
                <HelpHint topic="lodgingSellMode" />
              </div>
              <div className="flex flex-wrap gap-5">
                {(['PER_BED', 'WHOLE_UNIT'] as const).map((m) => (
                  <label key={m} className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="lt-mode"
                      checked={typeForm.sellMode === m}
                      disabled={typeForm.modeLocked}
                      onChange={() => setTypeForm({ ...typeForm, sellMode: m })}
                    />
                    {m === 'PER_BED' ? t('types.perBed') : t('types.wholeUnit')}
                  </label>
                ))}
              </div>
              {typeForm.modeLocked && <p className="mt-1 text-sm text-neutral-500">{t('types.modeLocked')}</p>}
            </fieldset>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
              <div>
                <label htmlFor="lt-quantity" className="form-label">
                  {typeForm.sellMode === 'PER_BED' ? t('types.quantityBeds') : t('types.quantityUnits')}
                </label>
                <input id="lt-quantity" className="bdc-input" inputMode="numeric" value={typeForm.quantity} onChange={(e) => setTypeForm({ ...typeForm, quantity: e.target.value })} />
              </div>
              {typeForm.sellMode === 'WHOLE_UNIT' && (
                <div>
                  <label htmlFor="lt-max" className="form-label">{t('types.maxPersons')}</label>
                  <input id="lt-max" className="bdc-input" inputMode="numeric" value={typeForm.maxPersons} onChange={(e) => setMaxPersons(e.target.value)} />
                </div>
              )}
              {typeForm.sellMode === 'PER_BED' && (
                <div>
                  <label htmlFor="lt-adult" className="form-label">{t('types.priceAdult')}</label>
                  <input id="lt-adult" className="bdc-input" inputMode="numeric" value={typeForm.priceAdult} onChange={(e) => setTypeForm({ ...typeForm, priceAdult: e.target.value })} />
                </div>
              )}
              <div>
                <label htmlFor="lt-child" className="form-label">
                  {typeForm.sellMode === 'PER_BED' ? t('types.priceChild') : t('types.priceChildUnit')}
                </label>
                <input id="lt-child" className="bdc-input" inputMode="numeric" value={typeForm.priceChild} onChange={(e) => setTypeForm({ ...typeForm, priceChild: e.target.value })} />
              </div>
            </div>

            {typeForm.sellMode === 'WHOLE_UNIT' && maxForm !== null && maxForm >= 1 && maxForm <= 20 && (
              <div>
                <p className="form-label">
                  {t('types.occupancyTitle')} <HelpHint topic="lodgingOccupancy" />
                </p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {Array.from({ length: maxForm }, (_, i) => (
                    <div key={i}>
                      <label htmlFor={`lt-occ-${i}`} className="block text-xs text-neutral-500">
                        {t('types.occupancyRow', { count: i + 1 })}
                      </label>
                      <input
                        id={`lt-occ-${i}`}
                        className="bdc-input"
                        inputMode="numeric"
                        value={typeForm.occupancy[i] ?? ''}
                        onChange={(e) => {
                          const occupancy = [...typeForm.occupancy]
                          occupancy[i] = e.target.value
                          setTypeForm({ ...typeForm, occupancy })
                        }}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
            <p className="text-sm text-neutral-500">{t('types.childHint')}</p>

            {!typeFormComplete(typeForm) && (
              <p className="text-sm text-neutral-600">{t('types.incomplete')}</p>
            )}
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={saveType}
                disabled={busy || !typeFormComplete(typeForm)}
                className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
              >
                {tc('save')}
              </button>
              <button type="button" className="btn-secondary" onClick={() => setTypeForm(null)}>
                {tc('cancel')}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* ── Closed periods ── */}
      <section className="section-card space-y-4">
        <div>
          <h2 className="font-serif text-xl font-semibold text-neutral-900">{t('closures.title')}</h2>
          <p className="mt-1 text-sm text-neutral-500">{t('closures.hint')}</p>
        </div>
        {view.closures.length === 0 ? (
          <p className="text-sm text-neutral-500">{t('closures.empty')}</p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {view.closures.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                <span>
                  <span className="font-medium text-neutral-900">
                    {formatIsoDate(c.firstNight, locale)} – {formatIsoDate(c.lastNight, locale)}
                  </span>
                  <span className="ml-2 text-neutral-700">
                    {typeName(c.unitTypeId)}
                    {c.quantity !== null && ` (${c.quantity})`}
                  </span>
                  {c.note && <span className="ml-2 text-neutral-500">— {c.note}</span>}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => reopen(c.id)}
                  className="font-medium text-primary-600 hover:text-primary-700 disabled:opacity-50"
                >
                  {t('closures.reopen')}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="grid grid-cols-1 gap-4 rounded-lg border border-neutral-200 p-4 md:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <div className="mb-2 flex items-center gap-1.5">
              <label htmlFor="lc-type" className="text-sm font-medium text-neutral-700">{t('closures.what')}</label>
              <HelpHint topic="lodgingClosure" />
            </div>
            <select
              id="lc-type"
              className="bdc-input"
              value={closureTypeId}
              onChange={(e) => setClosure({ ...closure, unitTypeId: e.target.value, quantity: '' })}
            >
              <option value="">{t('closures.wholeCentre')}</option>
              {view.types.filter((x) => x.isActive).map((x) => (
                <option key={x.id} value={x.id}>{locale === 'cs' ? x.name_cs : x.name_en}</option>
              ))}
            </select>
          </div>
          <div>
            <span className="form-label">{t('closures.firstNight')}</span>
            <DateInput
              value={closure.firstNight}
              locale={locale}
              min={view.today}
              ariaLabel={t('closures.firstNight')}
              onChange={(iso) =>
                setClosure({ ...closure, firstNight: iso, lastNight: closure.lastNight < iso ? iso : closure.lastNight })
              }
            />
          </div>
          <div>
            <span className="form-label">{t('closures.lastNight')}</span>
            <DateInput
              value={closure.lastNight}
              locale={locale}
              min={closure.firstNight}
              ariaLabel={t('closures.lastNight')}
              onChange={(iso) => setClosure({ ...closure, lastNight: iso })}
            />
          </div>
          {/* A part of the capacity can be closed only within one type: the whole
              centre always closes everything, so it gets no count to fill in. */}
          {selectedType ? (
            <div>
              <label htmlFor="lc-qty" className="form-label">
                {selectedType.sellMode === 'PER_BED' ? t('closures.quantityBeds') : t('closures.quantityUnits')}
              </label>
              <input
                id="lc-qty"
                className="bdc-input"
                inputMode="numeric"
                placeholder={t('closures.quantityAll')}
                value={closure.quantity}
                onChange={(e) => setClosure({ ...closure, quantity: e.target.value })}
              />
              <p className="mt-1 text-xs text-neutral-500">{t('closures.quantityHint')}</p>
            </div>
          ) : (
            <p className="self-end pb-3 text-sm text-neutral-500">{t('closures.wholeCentreHint')}</p>
          )}
          <div className="md:col-span-2 lg:col-span-4">
            <label htmlFor="lc-note" className="form-label">{t('closures.note')}</label>
            <input id="lc-note" className="bdc-input" value={closure.note} onChange={(e) => setClosure({ ...closure, note: e.target.value })} />
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={addClosure}
              disabled={
                busy ||
                !closure.firstNight ||
                !closure.lastNight ||
                closure.lastNight < closure.firstNight ||
                (closure.quantity !== '' && !toInt(closure.quantity))
              }
              className="btn-primary w-full disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t('closures.add')}
            </button>
          </div>
        </div>
      </section>

      {/* ── New-request e-mails ── */}
      <section className="section-card space-y-3">
        <div>
          <h2 className="font-serif text-xl font-semibold text-neutral-900">{t('notify.title')}</h2>
          <p className="mt-1 text-sm text-neutral-500">{t('notify.hint')}</p>
        </div>
        {view.admins.length === 0 ? (
          <p className="text-sm text-neutral-500">{t('notify.noAdmins')}</p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {view.admins.map((a) => (
              <li key={a.userId} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="text-neutral-800">{a.email}</span>
                <label className="flex items-center gap-2 text-neutral-700">
                  <input
                    type="checkbox"
                    checked={a.receives}
                    aria-label={`${t('notify.receives')}: ${a.email}`}
                    disabled={busy || (!view.canEditOthers && a.userId !== view.meId)}
                    onChange={(e) => setNotify(a.userId, e.target.checked)}
                  />
                  {t('notify.receives')}
                </label>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

// The switch, the night limit and the guests' info. Its own state, seeded from
// the stored values (the parent remounts it when they change).
function BasicSettings({
  stored,
  centerId,
  busy,
  send,
}: {
  stored: LodgingSettingsView['settings']
  centerId: string
  busy: boolean
  send: (url: string, method: string, body: unknown, okMessage: string) => Promise<boolean>
}) {
  const t = useTranslations('admin.lodging')
  const [enabled, setEnabled] = useState(stored.enabled)
  const [maxNights, setMaxNights] = useState(String(stored.maxNights))
  const [infoCs, setInfoCs] = useState(stored.info_cs)
  const [infoEn, setInfoEn] = useState(stored.info_en)
  const [takesTransfers, setTakesTransfers] = useState(stored.paymentAccount !== null)
  const [account, setAccount] = useState(stored.paymentAccount ?? '')
  // Checked here as the server checks it (mod 11), so a mistyped account is
  // caught before it reaches a guest's payment QR code.
  const accountBad = takesTransfers && parseCzechAccount(account) === null

  async function saveSettings() {
    const ok = await send(
      `/api/admin/lodging/centres/${centerId}`,
      'PUT',
      {
        enabled,
        maxNights: toInt(maxNights) ?? 0,
        info_cs: infoCs,
        info_en: infoEn,
        paymentAccount: takesTransfers ? account : null,
      },
      t('settings.saved'),
    )
    // Refused: the switch shows what is stored, not what was asked for.
    if (!ok) setEnabled(stored.enabled)
  }

  return (
        <section className="section-card space-y-5">
          <h2 className="font-serif text-xl font-semibold text-neutral-900">{t('settings.title')}</h2>
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <span>
              <span className="font-medium text-neutral-900">{t('settings.enabled')}</span>
              <span className="block text-sm text-neutral-500">{t('settings.enabledHint')}</span>
            </span>
          </label>
          <div className="max-w-xs">
            <label htmlFor="lodging-max-nights" className="form-label">{t('settings.maxNights')}</label>
            <input
              id="lodging-max-nights"
              className="bdc-input"
              inputMode="numeric"
              value={maxNights}
              onChange={(e) => setMaxNights(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div>
              <label htmlFor="lodging-info-cs" className="form-label">{t('settings.infoCs')}</label>
              <textarea id="lodging-info-cs" rows={4} className="bdc-input" value={infoCs} onChange={(e) => setInfoCs(e.target.value)} />
            </div>
            <div>
              <label htmlFor="lodging-info-en" className="form-label">{t('settings.infoEn')}</label>
              <textarea id="lodging-info-en" rows={4} className="bdc-input" value={infoEn} onChange={(e) => setInfoEn(e.target.value)} />
            </div>
          </div>
          <p className="text-sm text-neutral-500">{t('settings.infoHint')}</p>
          <div className="space-y-3">
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4"
                checked={takesTransfers}
                onChange={(e) => setTakesTransfers(e.target.checked)}
              />
              <span>
                <span className="font-medium text-neutral-900">{t('settings.transfers')}</span>
                <span className="block text-sm text-neutral-500">{t('settings.transfersHint')}</span>
              </span>
            </label>
            {takesTransfers && (
              <div className="max-w-xs pl-7">
                <label htmlFor="lodging-account" className="form-label">{t('settings.account')}</label>
                <input
                  id="lodging-account"
                  className="bdc-input"
                  placeholder={t('settings.accountPlaceholder')}
                  value={account}
                  aria-invalid={accountBad && account !== '' ? true : undefined}
                  aria-describedby="lodging-account-hint"
                  onChange={(e) => setAccount(e.target.value)}
                />
                <p id="lodging-account-hint" className={`mt-1 text-xs ${accountBad && account !== '' ? 'text-danger-700' : 'text-neutral-500'}`}>
                  {accountBad && account !== '' ? t('settings.accountBad') : t('settings.accountHint')}
                </p>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={saveSettings}
            disabled={busy || !toInt(maxNights) || accountBad}
            className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t('settings.save')}
          </button>
        </section>
  )
}
