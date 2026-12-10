import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { getAdminContext } from '@/modules/auth'
import { LodgingForbiddenError, LodgingNotFoundError } from '@/modules/lodging'
import { addDays, isDateStr } from '@/modules/lodging/engine'
import { getLodgingSettings, getOccupancyGrid } from '@/modules/lodging/settings'
import LodgingSettingsEditor from '@/components/admin/LodgingSettingsEditor'
import LodgingOccupancyGrid from '@/components/admin/LodgingOccupancyGrid'

const GRID_NIGHTS = 28

// One centre's accommodation set-up: switch and texts, types and prices,
// closed periods, who gets the new-request e-mails, and the occupancy grid
// (4 weeks from ?from=YYYY-MM-DD, today by default).
export default async function AdminLodgingCentrePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; centerId: string }>
  searchParams: Promise<{ from?: string }>
}) {
  const { locale, centerId } = await params
  const ctx = await getAdminContext()
  if (!ctx) redirect(`/${locale}/admin/login`)

  let view
  try {
    view = await getLodgingSettings(centerId, ctx)
  } catch (err) {
    if (err instanceof LodgingForbiddenError || err instanceof LodgingNotFoundError) notFound()
    throw err
  }
  const { from: fromParam } = await searchParams
  // A real day within five years either way; anything else shows from today.
  const from =
    fromParam && isDateStr(fromParam) && fromParam >= addDays(view.today, -1830) && fromParam <= addDays(view.today, 1830)
      ? fromParam
      : view.today
  const grid = await getOccupancyGrid(centerId, from, GRID_NIGHTS, ctx)
  const t = await getTranslations('admin.lodging')
  const base = `/${locale}/admin/lodging/centres/${centerId}`

  return (
    <div className="space-y-8">
      <header>
        <Link href={`/${locale}/admin/lodging`} className="text-sm text-primary-600 hover:text-primary-700">
          ← {t('back')}
        </Link>
        <h1 className="mt-2 font-serif text-3xl font-semibold text-neutral-900">
          {t('title')} — {locale === 'cs' ? view.center.name_cs : view.center.name_en}
        </h1>
        <div className="mt-2 h-0.5 w-12 rounded bg-primary-500" />
      </header>

      <LodgingOccupancyGrid
        grid={grid}
        today={view.today}
        prevHref={`${base}?from=${addDays(from, -GRID_NIGHTS)}`}
        nextHref={`${base}?from=${addDays(from, GRID_NIGHTS)}`}
        todayHref={from === view.today ? null : base}
      />

      <LodgingSettingsEditor view={view} />
    </div>
  )
}
