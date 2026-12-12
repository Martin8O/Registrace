import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { getAdminContext } from '@/modules/auth'
import { getOccupancyGrid, listLodgingCentres } from '@/modules/lodging/settings'
import { listLodgingBookings, type LodgingListFilter } from '@/modules/lodging/admin'
import { addDays, isDateStr, pragueDate } from '@/modules/lodging/engine'
import { formatIsoDate } from '@/lib/utils/dateInput'
import LodgingExportForm from '@/components/admin/LodgingExportForm'
import LodgingOccupancyGrid from '@/components/admin/LodgingOccupancyGrid'
import AutoSubmitSelect from '@/components/admin/AutoSubmitSelect'

const VIEWS = ['waiting', 'confirmed', 'closed', 'all'] as const
const GRID_NIGHTS = 28

// Year-round accommodation (M65): the requests and bookings of this admin's
// centres (waiting first — the ones that lapse if nobody acts), the export,
// and the centres to set up. A SUPER_ADMIN sees every centre.
export default async function AdminLodgingPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { locale } = await params
  const ctx = await getAdminContext()
  if (!ctx) redirect(`/${locale}/admin/login`)

  // A repeated parameter arrives as an array; only its first value counts.
  const raw = await searchParams
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)
  const sp = { view: one(raw.view), centre: one(raw.centre), q: one(raw.q)?.slice(0, 100), from: one(raw.from) }
  const view = (VIEWS as readonly string[]).includes(sp.view ?? '') ? (sp.view as LodgingListFilter['view']) : 'waiting'
  const t = await getTranslations('admin.lodging')
  const centres = await listLodgingCentres(ctx)
  const centreId = centres.some((c) => c.id === sp.centre) ? sp.centre : undefined
  const rows = await listLodgingBookings(ctx, { view, centerId: centreId, q: sp.q })
  // The filter offers only centres where accommodation is in use (on, or with a
  // type set up) — plus the one picked, whatever its state.
  const pickable = centres.filter((c) => c.enabled || c.activeTypes > 0 || c.id === centreId)
  // A centre picked: its occupancy, four weeks from today (or from ?from=).
  const today = pragueDate(new Date())
  const from =
    sp.from && isDateStr(sp.from) && sp.from >= addDays(today, -1830) && sp.from <= addDays(today, 1830) ? sp.from : today
  const grid = centreId ? await getOccupancyGrid(centreId, from, GRID_NIGHTS, ctx) : null
  const lang = locale === 'en' ? 'en' : 'cs'
  const name = (c: { name_cs: string; name_en: string }) => (lang === 'cs' ? c.name_cs : c.name_en)
  const until = new Intl.DateTimeFormat(lang === 'cs' ? 'cs-CZ' : 'en-GB', {
    timeZone: 'Europe/Prague',
    day: 'numeric',
    month: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  const base = `/${locale}/admin/lodging`
  const href = (v: string | undefined, gridFrom?: string) => {
    const q = new URLSearchParams({ view: v ?? 'waiting' })
    if (centreId) q.set('centre', centreId)
    if (sp.q) q.set('q', sp.q)
    if (gridFrom) q.set('from', gridFrom)
    return `${base}?${q}`
  }
  const offering = centres.filter((c) => c.enabled)

  return (
    <div className="space-y-8">
      <header>
        <h1 className="font-serif text-3xl font-semibold text-neutral-900">{t('title')}</h1>
        <div className="mt-2 h-0.5 w-12 rounded bg-primary-500" />
        <p className="mt-3 text-sm text-neutral-500">{t('intro')}</p>
      </header>

      <section className="space-y-4">
        <h2 className="font-serif text-xl font-semibold text-neutral-900">{t('requests.title')}</h2>
        <nav className="flex flex-wrap gap-2" aria-label={t('requests.title')}>
          {VIEWS.map((v) => (
            <Link
              key={v}
              href={href(v)}
              aria-current={v === view ? 'page' : undefined}
              className={`rounded-full border px-3 py-1 text-sm ${
                v === view
                  ? 'border-primary-500 bg-primary-50 font-medium text-primary-700'
                  : 'border-neutral-300 text-neutral-600 hover:border-primary-300'
              }`}
            >
              {t(`requests.views.${v}`)}
            </Link>
          ))}
        </nav>
        <form method="get" action={base} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="view" value={view} />
          {centres.length > 1 && (
            <AutoSubmitSelect name="centre" defaultValue={centreId ?? ''} className="bdc-input w-auto" aria-label={t('requests.allCentres')}>
              <option value="">{t('requests.allCentres')}</option>
              {pickable.map((c) => (
                <option key={c.id} value={c.id}>{name(c)}</option>
              ))}
            </AutoSubmitSelect>
          )}
          <input
            name="q"
            defaultValue={sp.q ?? ''}
            placeholder={t('requests.search')}
            aria-label={t('requests.search')}
            className="bdc-input w-72 max-w-full"
          />
          <button type="submit" className="btn-secondary">{t('requests.searchBtn')}</button>
        </form>

        {grid && (
          <LodgingOccupancyGrid
            grid={grid}
            today={today}
            prevHref={href(view, addDays(from, -GRID_NIGHTS))}
            nextHref={href(view, addDays(from, GRID_NIGHTS))}
            todayHref={from === today ? null : href(view)}
          />
        )}

        {rows.length === 0 ? (
          <p className="section-card text-sm text-neutral-500">{t('requests.empty')}</p>
        ) : (
          <div className="section-card overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-neutral-200 text-left text-neutral-500">
                  <th className="px-4 py-3 font-medium">{t('requests.cols.number')}</th>
                  {centres.length > 1 && <th className="px-4 py-3 font-medium">{t('requests.cols.centre')}</th>}
                  <th className="px-4 py-3 font-medium">{t('requests.cols.stay')}</th>
                  <th className="px-4 py-3 font-medium">{t('requests.cols.guests')}</th>
                  <th className="px-4 py-3 font-medium">{t('requests.cols.status')}</th>
                  <th className="px-4 py-3 text-right font-medium">{t('requests.cols.price')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-neutral-100 last:border-0">
                    <td className="px-4 py-3">
                      <Link href={`${base}/${r.id}`} className="font-medium text-primary-600 hover:text-primary-700">
                        {r.bookingNumber}
                      </Link>
                    </td>
                    {centres.length > 1 && <td className="px-4 py-3 text-neutral-700">{name(r.center)}</td>}
                    <td className="whitespace-nowrap px-4 py-3 text-neutral-700">
                      {formatIsoDate(r.checkIn, lang)} – {formatIsoDate(r.checkOut, lang)}
                    </td>
                    <td className="px-4 py-3 text-neutral-700">
                      {r.firstGuest}
                      {r.guests > 1 && <span className="text-neutral-500"> +{r.guests - 1}</span>}
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-neutral-800">{t(`status.${r.status}`)}</span>
                      {r.status === 'PENDING' && r.holdExpiresAt && (
                        <span className="block text-xs text-gold-800">
                          {t('requests.until', { until: until.format(new Date(r.holdExpiresAt)) })}
                        </span>
                      )}
                      {r.paid && <span className="block text-xs text-success-700">{t('requests.paid')}</span>}
                      {r.noticeFailed && <span className="block text-xs text-danger-700">{t('requests.noticeFailed')}</span>}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-neutral-800">
                      {r.totalPrice.toLocaleString(lang === 'cs' ? 'cs-CZ' : 'en-US')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows.length >= 500 && <p className="text-sm text-neutral-500">{t('requests.capped')}</p>}
      </section>

      {centres.length > 0 && (
        <LodgingExportForm
          centres={centres.map((c) => ({ id: c.id, name: name(c) }))}
          defaultCentre={centreId ?? offering[0]?.id ?? centres[0]!.id}
          today={pragueDate(new Date())}
        />
      )}

      <section className="space-y-3">
        <h2 className="font-serif text-xl font-semibold text-neutral-900">{t('requests.settingsTitle')}</h2>
        {centres.length === 0 ? (
          <p className="section-card text-sm text-neutral-500">{t('noCentres')}</p>
        ) : (
          <ul className="section-card divide-y divide-neutral-100 p-0">
            {centres.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <span className="font-medium text-neutral-900">{name(c)}</span>
                  <span
                    className={`badge ml-2 border ${
                      c.enabled
                        ? 'border-success-500/40 bg-success-50 text-success-700'
                        : 'border-neutral-300 bg-neutral-100 text-neutral-600'
                    }`}
                  >
                    {c.enabled ? t('on') : t('off')}
                  </span>
                  <span className="ml-2 text-sm text-neutral-500">{t('typeCount', { count: c.activeTypes })}</span>
                </div>
                <Link href={`${base}/centres/${c.id}`} className="text-sm font-medium text-primary-600 hover:text-primary-700">
                  {t('open')}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
