'use client'

import { useRef } from 'react'
import { useTranslations } from 'next-intl'
import PaymentQrPanel from '@/components/admin/PaymentQrPanel'
import type { PaymentQr } from '@/lib/payment/qr'

// A "QR code" button that opens the payment QR code in a window over the page,
// so the page around it keeps its layout. Closes on its button, Escape, or a
// click beside the window.
export default function PaymentQrButton({ qr, className }: { qr: PaymentQr; className?: string }) {
  const t = useTranslations('admin.paymentQr')
  const dialog = useRef<HTMLDialogElement>(null)
  return (
    <>
      <button type="button" className={className ?? 'btn-secondary'} aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        {t('button')}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="payment-qr-title"
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close()
        }}
        className="m-auto w-[min(94vw,36rem)] rounded-2xl border border-neutral-200 bg-white p-0 shadow-xl backdrop:bg-neutral-900/40"
      >
        <div className="space-y-4 p-5 text-left">
          <div className="flex items-center justify-between gap-4">
            <h2 id="payment-qr-title" className="font-serif text-xl font-semibold text-neutral-900">{t('title')}</h2>
            <button type="button" onClick={() => dialog.current?.close()} className="text-sm font-medium text-primary-600 hover:text-primary-700">
              {t('close')}
            </button>
          </div>
          <PaymentQrPanel qr={qr} />
        </div>
      </dialog>
    </>
  )
}
