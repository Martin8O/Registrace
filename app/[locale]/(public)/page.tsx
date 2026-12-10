import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { getPublishedEvents } from '@/modules/events'
import { listPublicCentres } from '@/modules/lodging/public'
import { formatDateRangeShort } from '@/lib/utils/formatDate'

export default async function HomePage({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  const t = await getTranslations('home')

  const publishedEvents = await getPublishedEvents()
  // Centres with a visible event or bookable accommodation, for the picker
  // above the list; each leads to the centre's own page.
  const centres = await listPublicCentres(publishedEvents.map((e) => e.center.id))

  return (
    <div className="max-w-public mx-auto px-5 md:px-8 pt-4 md:pt-6 pb-10 md:pb-14">
      <div className="mb-10">
        <h1 className="font-serif text-4xl md:text-5xl font-semibold text-neutral-900 leading-tight">
          {t('heading')}
        </h1>
        <div className="h-0.5 w-12 bg-primary-500 mt-3 rounded" />
        <p className="mt-4 text-neutral-500">{t('subheading')}</p>
      </div>

      {centres.length > 0 && (
        <details className="group section-card mb-8 !py-4">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-medium text-neutral-900 [&::-webkit-details-marker]:hidden">
            <span>
              {t('centresPick')}
              <span className="mt-0.5 block text-sm font-normal text-neutral-500">{t('centresHint')}</span>
            </span>
            <span aria-hidden="true" className="text-neutral-500 transition group-open:rotate-180">
              ▾
            </span>
          </summary>
          <ul className="mt-3 divide-y divide-neutral-100 border-t border-neutral-100">
            {centres.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/${locale}/centers/${c.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-neutral-800 transition hover:text-primary-600"
                >
                  <span className="font-medium">{locale === 'cs' ? c.name_cs : c.name_en}</span>
                  <span className="flex gap-1.5">
                    {c.events && (
                      <span className="badge border border-neutral-300 bg-neutral-100 text-neutral-600">
                        {t('centreEvents')}
                      </span>
                    )}
                    {c.lodging && (
                      <span className="badge border border-primary-200 bg-primary-50 text-primary-700">
                        {t('centreLodging')}
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}

      <ul className="space-y-5">
        {publishedEvents.map((event) => {
          const title = locale === 'cs' ? event.title_cs : event.title_en
          const subtitle = locale === 'cs' ? event.subtitle_cs : event.subtitle_en
          const centerName = locale === 'cs' ? event.center.name_cs : event.center.name_en
          const dateRange = formatDateRangeShort(event.startDate, event.endDate)

          return (
            <li key={event.id}>
              <div className="section-card">
                <Link
                  href={`/${locale}/events/${event.id}`}
                  className="font-serif text-2xl font-semibold text-neutral-900 hover:text-primary-600 transition"
                >
                  {centerName} — {title}
                  <span className="ml-2.5">{dateRange}</span>
                </Link>
                <div className="h-0.5 w-10 bg-primary-500 mt-2 rounded" />

                {subtitle !== null && (
                  <p className="mt-3 text-neutral-600">{subtitle}</p>
                )}

                <div className="mt-5">
                  <Link
                    href={`/${locale}/events/${event.id}`}
                    className="btn-primary inline-block"
                  >
                    {t('openRegistration')}
                  </Link>
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
