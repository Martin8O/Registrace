import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { getAdminContext } from '@/modules/auth'
import { listLodgingCentres } from '@/modules/lodging/settings'

// Year-round accommodation (M65): the centres this admin may set up. A
// SUPER_ADMIN sees every active centre, an ADMIN his own.
export default async function AdminLodgingPage({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  const ctx = await getAdminContext()
  if (!ctx) redirect(`/${locale}/admin/login`)

  const t = await getTranslations('admin.lodging')
  const centres = await listLodgingCentres(ctx)

  return (
    <div>
      <header className="mb-6">
        <h1 className="font-serif text-3xl font-semibold text-neutral-900">{t('title')}</h1>
        <div className="mt-2 h-0.5 w-12 rounded bg-primary-500" />
        <p className="mt-3 text-sm text-neutral-500">{t('intro')}</p>
      </header>

      {centres.length === 0 ? (
        <p className="section-card text-sm text-neutral-500">{t('noCentres')}</p>
      ) : (
        <ul className="section-card divide-y divide-neutral-100 p-0">
          {centres.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div>
                <span className="font-medium text-neutral-900">{locale === 'cs' ? c.name_cs : c.name_en}</span>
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
              <Link
                href={`/${locale}/admin/lodging/centres/${c.id}`}
                className="text-sm font-medium text-primary-600 hover:text-primary-700"
              >
                {t('open')}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
