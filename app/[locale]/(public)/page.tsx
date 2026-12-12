import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { getPublishedEvents } from '@/modules/events'
import { listPublicCentres } from '@/modules/lodging/public'
import { formatDateRangeShort } from '@/lib/utils/formatDate'

// The homepage in two columns: the events open for registration on the left,
// the centres where one can stay any time of the year on the right (stacked on a
// phone). Each is a list of links — to an event's registration, or to a centre's
// page with its calendar of free places. Wider than the other public pages so
// the two columns have room.
export default async function HomePage({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  const t = await getTranslations('home')

  const publishedEvents = await getPublishedEvents()
  // Only centres with accommodation a guest could actually book.
  const lodgingCentres = (await listPublicCentres(publishedEvents.map((e) => e.center.id))).filter((c) => c.lodging)

  return (
    <div className="mx-auto max-w-5xl px-5 md:px-8 pt-4 md:pt-6 pb-10 md:pb-14">
      <div className="mb-10">
        <h1 className="font-serif text-4xl md:text-5xl font-semibold text-neutral-900 leading-tight">
          {t('heading')}
        </h1>
        <div className="h-0.5 w-12 bg-primary-500 mt-3 rounded" />
        <p className="mt-4 text-neutral-500">{t('subheadingBoth')}</p>
      </div>

      <div className="grid grid-cols-1 gap-12 md:grid-cols-2 md:gap-8">
        <section aria-labelledby="home-events">
          <h2 id="home-events" className="font-serif text-2xl md:text-3xl font-semibold text-neutral-900">
            {t('eventsTitle')}
          </h2>
          <p className="mt-1 mb-5 min-h-5 text-sm text-neutral-500 md:min-h-10">
            {publishedEvents.length > 0 && t('eventsHint')}
          </p>
          {publishedEvents.length === 0 ? (
            <p className="section-card text-neutral-600">{t('noEvents')}</p>
          ) : (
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
                        className="font-serif text-xl font-semibold text-neutral-900 hover:text-primary-600 transition"
                      >
                        {centerName} — {title}
                        <span className="ml-2.5">{dateRange}</span>
                      </Link>
                      <div className="h-0.5 w-10 bg-primary-500 mt-2 rounded" />

                      {subtitle !== null && <p className="mt-3 text-neutral-600">{subtitle}</p>}

                      <div className="mt-5">
                        <Link href={`/${locale}/events/${event.id}`} className="btn-primary inline-block">
                          {t('openRegistration')}
                        </Link>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section aria-labelledby="home-lodging">
          <h2 id="home-lodging" className="font-serif text-2xl md:text-3xl font-semibold text-neutral-900">
            {t('lodgingTitle')}
          </h2>
          <p className="mt-1 mb-5 min-h-5 text-sm text-neutral-500 md:min-h-10">
            {lodgingCentres.length > 0 && t('lodgingHint')}
          </p>
          {lodgingCentres.length === 0 ? (
            <p className="section-card text-neutral-600">{t('noLodging')}</p>
          ) : (
            <ul className="space-y-5">
              {lodgingCentres.map((c) => (
                <li key={c.id}>
                  <div className="section-card">
                    <Link
                      href={`/${locale}/centers/${c.id}`}
                      className="font-serif text-xl font-semibold text-neutral-900 hover:text-primary-600 transition"
                    >
                      {locale === 'cs' ? c.name_cs : c.name_en}
                    </Link>
                    <div className="h-0.5 w-10 bg-primary-500 mt-2 rounded" />
                    <p className="mt-3 text-neutral-600">{t('lodgingCard')}</p>
                    <div className="mt-5">
                      <Link href={`/${locale}/centers/${c.id}`} className="btn-primary inline-block">
                        {t('lodgingOpen')}
                      </Link>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}
