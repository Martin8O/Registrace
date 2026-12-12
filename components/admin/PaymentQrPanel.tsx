'use client'

import { useLocale, useTranslations } from 'next-intl'
import type { PaymentQr } from '@/lib/payment/qr'

// The payment QR code and the same facts in words — for an accommodation
// booking or an event registration. The SVG is the library's output for our own
// payment string; nothing a guest typed is in it.
export default function PaymentQrPanel({ qr, id, compact = false }: { qr: PaymentQr; id?: string; compact?: boolean }) {
  const t = useTranslations('admin.paymentQr')
  const locale = useLocale()
  const money = qr.amount.toLocaleString(locale === 'cs' ? 'cs-CZ' : 'en-US')
  return (
    <div id={id} className={`flex flex-wrap items-center gap-5 ${compact ? 'justify-end' : ''}`}>
      <div
        role="img"
        aria-label={t('alt')}
        className={`${compact ? 'h-40 w-40' : 'h-52 w-52'} shrink-0 rounded-lg border border-neutral-200 bg-white p-1 [&>svg]:h-full [&>svg]:w-full`}
        dangerouslySetInnerHTML={{ __html: qr.svg }}
      />
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-left text-sm">
        <dt className="text-neutral-500">{t('account')}</dt>
        <dd className="font-mono text-neutral-900">{qr.account}</dd>
        <dt className="text-neutral-500">{t('amount')}</dt>
        <dd className="font-mono font-semibold text-neutral-900">{money} Kč</dd>
        <dt className="text-neutral-500">{t('vs')}</dt>
        <dd className="font-mono text-neutral-900">{qr.vs}</dd>
        <dt className="text-neutral-500">{t('message')}</dt>
        <dd className="text-neutral-900">{qr.message}</dd>
        <dd className="col-span-2 max-w-72 pt-1.5 text-xs text-neutral-500">{t('hint')}</dd>
      </dl>
    </div>
  )
}
