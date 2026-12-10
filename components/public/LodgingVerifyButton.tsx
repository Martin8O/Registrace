'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'

type Outcome =
  | { outcome: 'held'; holdExpiresAt: string }
  | { outcome: 'already' | 'link_expired' | 'no_capacity' | 'unavailable' | 'duplicate_pending' | 'not_found' }

// The one click that turns a request into a 24-hour hold (M65d).
export default function LodgingVerifyButton({ token }: { token: string }) {
  const t = useTranslations('lodging.verify')
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)

  async function confirm() {
    setBusy(true)
    try {
      const res = await fetch('/api/lodging/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      })
      if (!res.ok) {
        setMessage({ text: t(res.status === 503 || res.status === 429 ? 'busy' : 'notFound'), ok: false })
        return
      }
      const { data } = (await res.json()) as { data: Outcome }
      if (data.outcome === 'held') {
        const until = new Intl.DateTimeFormat(locale === 'cs' ? 'cs-CZ' : 'en-GB', {
          timeZone: 'Europe/Prague',
          day: 'numeric',
          month: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(data.holdExpiresAt))
        setMessage({ text: t('held', { until }), ok: true })
        return
      }
      const key = {
        already: 'done',
        link_expired: 'expired',
        no_capacity: 'noCapacity',
        unavailable: 'unavailable',
        duplicate_pending: 'duplicate',
        not_found: 'notFound',
      }[data.outcome] as 'done'
      setMessage({ text: t(key), ok: data.outcome === 'already' })
    } catch {
      setMessage({ text: t('busy'), ok: false })
    } finally {
      setBusy(false)
    }
  }

  if (message) {
    return (
      <p role="status" className={`rounded-lg p-3 text-sm ${message.ok ? 'bg-success-50 text-success-700' : 'bg-danger-50 text-danger-700'}`}>
        {message.text}
      </p>
    )
  }
  return (
    <div className="space-y-3">
      <p className="text-neutral-700">{t('ready')}</p>
      <button type="button" onClick={confirm} disabled={busy} className="btn-primary disabled:opacity-50">
        {busy ? t('working') : t('button')}
      </button>
    </div>
  )
}
