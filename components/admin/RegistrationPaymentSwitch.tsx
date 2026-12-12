'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useRegistrationEditState } from '@/components/admin/RegistrationEditState'
import PaymentQrPanel from '@/components/admin/PaymentQrPanel'
import type { PaymentQr } from '@/lib/payment/qr'

// The overview's quick payment switch: what the team at the door clicks when
// money changes hands. Not paid → "paid in cash" / "paid by card"; paid → undo.
// A cancelled registration offers nothing here (the editor below re-activates).
export default function RegistrationPaymentSwitch({
  registrationId,
  status,
  paymentMethod,
  updatedAt,
  qr = null,
}: {
  registrationId: string
  status: 'REGISTERED' | 'CANCELLED' | 'PAID'
  paymentMethod: 'CASH' | 'CARD' | null
  updatedAt: string
  qr?: PaymentQr | null
}) {
  const t = useTranslations('admin.registrationDetail.overview')
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  // Until the refreshed page arrives the buttons stay off: clicking again with
  // the old version would read as "someone else changed it".
  const [refreshing, startRefresh] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [showQr, setShowQr] = useState(false)
  const { busy: editing } = useRegistrationEditState()
  const off = busy || refreshing || editing

  async function set(paid: boolean, method: 'CASH' | 'CARD' | null) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/registrations/${registrationId}/payment`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paid, method, expectedUpdatedAt: updatedAt }),
      })
      if (res.ok) {
        startRefresh(() => router.refresh())
        return
      }
      const body = (await res.json().catch(() => ({}))) as { code?: string }
      const byCode: Record<string, string> = {
        registration_changed: t('changed'),
        registration_cancelled: t('cancelled'),
        forbidden: t('missing'),
        not_found: t('missing'),
      }
      setError(byCode[body.code ?? ''] ?? t('failed'))
    } catch {
      setError(t('failed'))
    } finally {
      setBusy(false)
    }
  }

  if (status === 'CANCELLED') return <p className="text-sm font-medium text-neutral-500">{t('cancelled')}</p>

  return (
    <div className="flex flex-col items-end gap-1.5">
      {status === 'PAID' ? (
        <>
          <p role="status" className="text-sm font-semibold text-success-700">
            {paymentMethod === 'CARD' ? t('paidCard') : paymentMethod === 'CASH' ? t('paidCash') : t('paid')}
          </p>
          <button type="button" disabled={off} onClick={() => set(false, null)} className="text-xs font-medium text-primary-600 hover:text-primary-700 disabled:opacity-50">
            {t('markUnpaid')}
          </button>
        </>
      ) : (
        <>
          <p role="status" className="text-sm font-semibold text-danger-500">{t('unpaid')}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" disabled={off} onClick={() => set(true, 'CASH')} className="btn-primary px-3 py-1.5 text-xs disabled:opacity-50">
              {t('markCash')}
            </button>
            <button type="button" disabled={off} onClick={() => set(true, 'CARD')} className="btn-primary px-3 py-1.5 text-xs disabled:opacity-50">
              {t('markCard')}
            </button>
            {qr && (
              <button
                type="button"
                aria-expanded={showQr}
                aria-controls="registration-payment-qr"
                onClick={() => setShowQr((v) => !v)}
                className="btn-secondary px-3 py-1.5 text-xs"
              >
                {t('qrButton')}
              </button>
            )}
          </div>
          {qr && showQr && <PaymentQrPanel qr={qr} id="registration-payment-qr" compact />}
        </>
      )}
      {editing && !busy && !refreshing && <p className="max-w-64 text-right text-xs text-neutral-500">{t('editingFirst')}</p>}
      {error && <p role="alert" className="max-w-64 text-right text-xs text-danger-700">{error}</p>}
    </div>
  )
}
