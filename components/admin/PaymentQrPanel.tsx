'use client'

import { useLocale, useTranslations } from 'next-intl'
import type { PaymentQr } from '@/lib/payment/qr'

// The payment QR code and the same facts in words — for an accommodation
// booking or an event registration: the code on the left, the amount large
// beside it with account, variable symbol and message below, and how to use it
// underneath (stacked on a phone). The SVG is the library's output for our own
// payment string; nothing a guest typed is in it.
export default function PaymentQrPanel({ qr, id }: { qr: PaymentQr; id?: string }) {
  const t = useTranslations('admin.paymentQr')
  const locale = useLocale()
  const money = qr.amount.toLocaleString(locale === 'cs' ? 'cs-CZ' : 'en-US')
  return (
    <div id={id} className="space-y-4">
      <div className="grid grid-cols-1 items-center gap-5 sm:grid-cols-[auto_minmax(0,1fr)]">
        <div
          role="img"
          aria-label={t('alt')}
          className="mx-auto h-44 w-44 rounded-xl border border-neutral-200 bg-white p-1.5 shadow-sm [&>svg]:h-full [&>svg]:w-full"
          dangerouslySetInnerHTML={{ __html: qr.svg }}
        />
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-neutral-500">{t('amount')}</p>
          <p className="font-mono text-3xl font-semibold tabular-nums text-neutral-900">{money} Kč</p>
          <dl className="mt-3 divide-y divide-neutral-100 border-t border-neutral-100 text-sm">
            <div className="flex items-baseline justify-between gap-3 py-1.5">
              <dt className="text-neutral-500">{t('account')}</dt>
              <dd className="font-mono text-neutral-900">{qr.account}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 py-1.5">
              <dt className="text-neutral-500">{t('vs')}</dt>
              <dd className="font-mono text-neutral-900">{qr.vs}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 py-1.5">
              <dt className="shrink-0 text-neutral-500">{t('message')}</dt>
              <dd className="truncate text-right text-neutral-900" title={qr.message}>{qr.message}</dd>
            </div>
          </dl>
        </div>
      </div>
      <p className="rounded-lg bg-stone-100 px-3 py-2 text-xs leading-relaxed text-neutral-600">{t('hint')}</p>
    </div>
  )
}
