import type { Metadata } from 'next'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { peekLodgingVerification } from '@/modules/lodging/public'
import { lodgingVerifyTokenSchema } from '@/lib/validation/lodging'
import { formatIsoDate } from '@/lib/utils/dateInput'
import LodgingVerifyButton from '@/components/public/LodgingVerifyButton'

// The page behind the e-mail link (M65d). Opening it holds NOTHING — mail
// scanners open links by themselves — it shows the request and asks for one
// more click, which POSTs. The token sits in the address, so the page sends no
// referrer anywhere and is never indexed.
export const metadata: Metadata = {
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
}
export const dynamic = 'force-dynamic'

export default async function LodgingVerifyPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>
  searchParams: Promise<{ token?: string }>
}) {
  const { locale } = await params
  const { token } = await searchParams
  const t = await getTranslations('lodging.verify')
  const lang = locale === 'en' ? 'en' : 'cs'
  const valid = token && lodgingVerifyTokenSchema.safeParse(token).success
  const peek = valid ? await peekLodgingVerification(token) : ({ state: 'not_found' } as const)

  return (
    <div className="max-w-public mx-auto px-5 pb-10 pt-4 md:px-8 md:pb-14 md:pt-6">
      <h1 className="font-serif text-3xl font-semibold text-neutral-900">{t('title')}</h1>
      <div className="mt-3 h-0.5 w-12 rounded bg-primary-500" />

      {peek.state === 'not_found' ? (
        <p className="section-card mt-6 text-neutral-700">{t('notFound')}</p>
      ) : (
        <div className="section-card mt-6 space-y-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
            <dt className="text-neutral-500">{t('number')}</dt>
            <dd className="font-semibold text-neutral-900">{peek.bookingNumber}</dd>
            <dt className="text-neutral-500">{t('centre')}</dt>
            <dd className="text-neutral-800">{lang === 'cs' ? peek.center.name_cs : peek.center.name_en}</dd>
            <dt className="text-neutral-500">{t('stay')}</dt>
            <dd className="text-neutral-800">
              {formatIsoDate(peek.checkIn, lang)} – {formatIsoDate(peek.checkOut, lang)}
            </dd>
            <dt className="text-neutral-500">{t('guests')}</dt>
            <dd className="text-neutral-800">{peek.guests}</dd>
            <dt className="text-neutral-500">{t('total')}</dt>
            <dd className="text-neutral-800">
              {peek.totalPrice.toLocaleString(lang === 'cs' ? 'cs-CZ' : 'en-US')} {lang === 'cs' ? 'Kč' : 'CZK'}
            </dd>
          </dl>
          {peek.state === 'ready' && <LodgingVerifyButton token={token!} />}
          {peek.state === 'done' && <p className="text-neutral-700">{t('done')}</p>}
          {peek.state === 'expired' && <p className="text-neutral-700">{t('expired')}</p>}
          <Link href={`/${locale}/centers/${peek.center.id}`} className="inline-block text-sm text-primary-600 hover:text-primary-700">
            {t('back')}
          </Link>
        </div>
      )}
    </div>
  )
}
