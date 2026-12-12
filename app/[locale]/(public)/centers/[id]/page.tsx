import { cache } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { getPublishedEvents } from '@/modules/events'
import { getPublicAvailability, getPublicCentre, getPublicLodgingOffer } from '@/modules/lodging/public'
import { addDays } from '@/modules/lodging/engine'
import { formatDateRangeShort } from '@/lib/utils/formatDate'
import LodgingBookingForm from '@/components/public/LodgingBookingForm'

// A centre's public page (M65d): its current events and, when it offers it,
// accommodation any time of the year with a calendar of free places and the
// booking form. 404 for an unknown or inactive centre.

const loadCentre = cache((id: string) => getPublicCentre(id))

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>
}): Promise<Metadata> {
  const { locale, id } = await params
  const centre = await loadCentre(id)
  if (!centre) return {}
  const t = await getTranslations({ locale, namespace: 'lodging' })
  // Only the centre's name: nothing an admin typed (the info texts) goes into a
  // meta tag, which is copied and re-shared far more widely than the page.
  const title = t('metaTitle', { centre: locale === 'cs' ? centre.name_cs : centre.name_en })
  return {
    title,
    alternates: { canonical: `/${locale}/centers/${id}`, languages: { cs: `/cs/centers/${id}`, en: `/en/centers/${id}` } },
    openGraph: { title: { absolute: title } },
  }
}

export default async function CentrePage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params
  const centre = await loadCentre(id)
  if (!centre) notFound()
  const t = await getTranslations('lodging')

  const [events, offer] = await Promise.all([getPublishedEvents(), getPublicLodgingOffer(id)])
  const own = events.filter((e) => e.center.id === id)
  // The first two months of free places come with the page; later ones are
  // fetched as the guest pages through the calendar.
  const availability = offer
    ? await getPublicAvailability(id, offer.window.firstNight, addDays(offer.window.firstNight, 62))
    : null
  const name = locale === 'cs' ? centre.name_cs : centre.name_en
  const info = offer ? (locale === 'cs' ? offer.info_cs : offer.info_en || offer.info_cs) : null

  return (
    <div className="max-w-public mx-auto space-y-8 px-5 pb-10 pt-4 md:px-8 md:pb-14 md:pt-6">
      <header>
        <h1 className="font-serif text-3xl font-semibold leading-tight text-neutral-900 md:text-4xl">{name}</h1>
        <div className="mt-3 h-0.5 w-12 rounded bg-primary-500" />
      </header>

      {own.length > 0 && (
        <section>
          <h2 className="mb-3 font-serif text-xl font-semibold text-neutral-900">{t('eventsTitle')}</h2>
          <ul className="space-y-3">
            {own.map((e) => (
              <li key={e.id} className="section-card">
                <Link
                  href={`/${locale}/events/${e.id}`}
                  className="font-serif text-lg font-semibold text-neutral-900 transition hover:text-primary-600"
                >
                  {locale === 'cs' ? e.title_cs : e.title_en}
                </Link>
                <span className="ml-2 text-neutral-500">{formatDateRangeShort(e.startDate, e.endDate)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {offer && availability ? (
        <section className="space-y-5">
          <div>
            <h2 className="font-serif text-2xl font-semibold text-neutral-900">{t('anytime')}</h2>
            <p className="mt-2 text-neutral-600">
              {t.rich('intro', { b: (chunks) => <strong className="font-semibold text-neutral-900">{chunks}</strong> })}
            </p>
          </div>
          {info && (
            <div className="section-card">
              <h3 className="mb-1 text-sm font-semibold uppercase tracking-wide text-neutral-500">{t('info')}</h3>
              <p className="whitespace-pre-line text-neutral-700">{info}</p>
            </div>
          )}
          <LodgingBookingForm offer={offer} initialAvailability={availability} />
        </section>
      ) : (
        own.length === 0 && <p className="section-card text-neutral-500">{t('nothing')}</p>
      )}
    </div>
  )
}
