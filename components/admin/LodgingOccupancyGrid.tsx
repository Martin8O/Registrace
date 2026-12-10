import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import type { OccupancyGrid } from '@/modules/lodging/settings'

// The admin's calendar of one centre's accommodation: per type and night, how
// many beds / units are still free. Counts only — who holds what is on the
// booking list. Server-rendered; paging is plain links (?from=).
export default function LodgingOccupancyGrid({
  grid,
  today,
  prevHref,
  nextHref,
  todayHref,
}: {
  grid: OccupancyGrid
  today: string
  prevHref: string
  nextHref: string
  todayHref: string | null
}) {
  const t = useTranslations('admin.lodging.grid')
  const locale = useLocale()
  const weekday = new Intl.DateTimeFormat(locale === 'cs' ? 'cs-CZ' : 'en-GB', { weekday: 'short', timeZone: 'UTC' })
  const month = new Intl.DateTimeFormat(locale === 'cs' ? 'cs-CZ' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const asDate = (night: string) => new Date(`${night}T00:00:00Z`)
  const dayLabel = new Intl.DateTimeFormat(locale === 'cs' ? 'cs-CZ' : 'en-GB', {
    day: 'numeric',
    month: 'numeric',
    timeZone: 'UTC',
  })
  const first = grid.nights[0]
  const last = grid.nights[grid.nights.length - 1]

  return (
    <section className="section-card">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-serif text-xl font-semibold text-neutral-900">
          {t('title')}
          {first && last && (
            <span className="ml-2 text-base font-normal text-neutral-500">
              {month.format(asDate(first))}
              {month.format(asDate(first)) !== month.format(asDate(last)) && ` – ${month.format(asDate(last))}`}
            </span>
          )}
        </h2>
        <nav className="flex flex-wrap gap-3 text-sm">
          <Link href={prevHref} className="text-primary-600 hover:text-primary-700">{t('prev')}</Link>
          {todayHref && (
            <Link href={todayHref} className="text-primary-600 hover:text-primary-700">{t('today')}</Link>
          )}
          <Link href={nextHref} className="text-primary-600 hover:text-primary-700">{t('next')}</Link>
        </nav>
      </div>

      {grid.rows.length === 0 ? (
        <p className="text-sm text-neutral-500">{t('empty')}</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="border-separate border-spacing-0.5 text-xs">
              <thead>
                <tr>
                  <th className="sticky left-0 z-10 bg-white" />
                  {grid.nights.map((n) => (
                    <th
                      key={n}
                      className={`min-w-8 px-1 py-1 text-center font-medium ${
                        n === today ? 'text-primary-600' : 'text-neutral-500'
                      }`}
                    >
                      <div>{weekday.format(asDate(n))}</div>
                      <div className="text-sm text-neutral-800">{Number(n.slice(8, 10))}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {grid.rows.map((row) => (
                  <tr key={row.unitTypeId} className={row.isActive ? '' : 'opacity-50'}>
                    <th className="sticky left-0 z-10 max-w-44 truncate bg-white pr-3 text-left text-sm font-medium text-neutral-800">
                      {locale === 'cs' ? row.name_cs : row.name_en}
                    </th>
                    {row.cells.map((c, i) => {
                      const tone =
                        c.free === 0
                          ? 'bg-neutral-200 text-neutral-600'
                          : c.free < c.capacity
                            ? 'bg-gold-100 text-gold-800'
                            : 'bg-success-50 text-success-700'
                      const label =
                        t('cell', { free: c.free, capacity: c.capacity }) +
                        (c.closed > 0 ? ` · ${t('cellClosed', { closed: c.closed })}` : '')
                      return (
                        <td
                          key={grid.nights[i]}
                          title={label}
                          aria-label={`${dayLabel.format(asDate(grid.nights[i]!))}: ${label}`}
                          className={`rounded px-1 py-1.5 text-center tabular-nums ${tone} ${
                            c.closed > 0 ? 'underline decoration-dotted' : ''
                          }`}
                        >
                          {c.free}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 flex flex-wrap gap-4 text-xs text-neutral-500">
            <span><span className="mr-1 inline-block h-3 w-3 rounded bg-success-50 align-middle ring-1 ring-success-500/30" />{t('legendFree')}</span>
            <span><span className="mr-1 inline-block h-3 w-3 rounded bg-gold-100 align-middle" />{t('legendPartly')}</span>
            <span><span className="mr-1 inline-block h-3 w-3 rounded bg-neutral-200 align-middle" />{t('legendFull')}</span>
          </p>
        </>
      )}
    </section>
  )
}
