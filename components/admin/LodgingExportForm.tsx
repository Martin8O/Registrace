'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { DateInput } from '@/components/admin/DateTimeInputs'
import { addDaysIso } from '@/lib/utils/dateInput'

// One centre's accommodation bookings for a period, as an Excel file (M65e).
// POST with the filters in the body (invariant 17); the file is downloaded here.
export default function LodgingExportForm({
  centres,
  defaultCentre,
  today,
}: {
  centres: { id: string; name: string }[]
  defaultCentre: string
  today: string
}) {
  const t = useTranslations('admin.lodging.requests')
  const locale = useLocale() as 'cs' | 'en'
  const [centerId, setCenterId] = useState(defaultCentre)
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(addDaysIso(today, 30))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function download() {
    setBusy(true)
    setFailed(false)
    try {
      const res = await fetch('/api/admin/lodging/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ centerId, from, to, lang: locale }),
      })
      if (!res.ok) {
        setFailed(true)
        return
      }
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = `accommodation-${from}-${to}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="section-card space-y-3">
      <h2 className="font-serif text-xl font-semibold text-neutral-900">{t('exportTitle')}</h2>
      <div className="flex flex-wrap items-end gap-4">
        {centres.length > 1 && (
          <div>
            <label htmlFor="lx-centre" className="form-label">{t('exportCentre')}</label>
            <select id="lx-centre" className="bdc-input" value={centerId} onChange={(e) => setCenterId(e.target.value)}>
              {centres.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
        )}
        <div>
          <span className="form-label">{t('exportFrom')}</span>
          <DateInput value={from} locale={locale} ariaLabel={t('exportFrom')} onChange={setFrom} />
        </div>
        <div>
          <span className="form-label">{t('exportTo')}</span>
          <DateInput value={to} locale={locale} min={from} ariaLabel={t('exportTo')} onChange={setTo} />
        </div>
        <button type="button" onClick={download} disabled={busy || to < from} className="btn-secondary disabled:opacity-50">
          {t('exportBtn')}
        </button>
      </div>
      {failed && <p role="alert" className="text-sm text-danger-700">{t('exportFailed')}</p>}
    </section>
  )
}
