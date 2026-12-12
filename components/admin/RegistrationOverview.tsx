import { getTranslations } from 'next-intl/server'
import { MEAL_ROWS, mealCard } from '@/lib/utils/mealCard'
import RegistrationPaymentSwitch from '@/components/admin/RegistrationPaymentSwitch'
import type { PaymentQr } from '@/lib/payment/qr'

// The registration team's first look at one registration, at the top of its
// detail page: who came (adults and children, as pictograms), what they owe and
// whether it is paid, and one meal card per person to serve food by — days as
// columns, breakfast / lunch / dinner as rows, an empty box for a meal the person
// ordered (to tick at the hatch) and a crossed-out one for a meal they did not.
// A card is green for a vegetarian, red for a meat eater.
// It reads the stored registration; after the editor below saves, the page
// refreshes and so does this.

type Day = { id: string; date: string }
type Meal = { id: string; eventDateId: string; mealType: string }
type Person = { id: string; fullName: string; ageCategory: string; mealType: string; mealIds: string[] }

export default async function RegistrationOverview({
  locale,
  registrationId,
  updatedAt,
  qr,
  status,
  paymentMethod,
  totalPrice,
  paidEarlier,
  days,
  meals,
  participants,
}: {
  locale: string
  registrationId: string
  updatedAt: string
  qr: PaymentQr | null
  status: 'REGISTERED' | 'CANCELLED' | 'PAID'
  paymentMethod: 'CASH' | 'CARD' | null
  totalPrice: number
  // Collected before the price changed; 0 when nothing was.
  paidEarlier: number
  days: Day[]
  meals: Meal[]
  participants: Person[]
}) {
  const t = await getTranslations({ locale, namespace: 'admin.registrationDetail.overview' })
  const tm = await getTranslations({ locale, namespace: 'admin.mealType' })
  const tag = locale === 'cs' ? 'cs-CZ' : 'en-GB'
  const weekday = new Intl.DateTimeFormat(tag, { weekday: 'short', timeZone: 'UTC' })
  const dayMonth = new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'numeric', timeZone: 'UTC' })
  const dayOnly = new Intl.DateTimeFormat(tag, { day: 'numeric', timeZone: 'UTC' })
  const amount = new Intl.NumberFormat(tag)
  const money = amount.format(totalPrice)
  const rest = totalPrice - paidEarlier

  const adults = participants.filter((p) => p.ageCategory === 'AGE_15_PLUS').length
  const children = participants.length - adults
  const asDate = (date: string) => new Date(`${date}T00:00:00Z`)
  // A card is as wide as its days need (a row label plus ~26px a day, never under
  // 220px), so a weekend fits several cards in a row and a week-long course still
  // fits one card on a phone; a longer course scrolls inside its own card.
  const cardMin = Math.max(220, 76 + days.length * 26)

  // The amount is green once paid and struck through for a cancelled registration.
  const amountTone =
    status === 'PAID' ? 'text-success-700' : status === 'CANCELLED' ? 'text-neutral-400 line-through' : 'text-neutral-900'

  return (
    <section className="section-card space-y-6" aria-label={t('title')}>
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <div className="flex flex-wrap items-end text-neutral-700" aria-hidden="true">
            {/* Adults first, then children, whatever order they were entered in. */}
            {[...participants]
              .sort((a, b) => Number(a.ageCategory !== 'AGE_15_PLUS') - Number(b.ageCategory !== 'AGE_15_PLUS'))
              .map((p) => (p.ageCategory === 'AGE_15_PLUS' ? <AdultIcon key={p.id} /> : <ChildIcon key={p.id} />))}
          </div>
          <p className="mt-2 text-sm text-neutral-600">
            {t('adults', { count: adults })}
            {children > 0 && ` · ${t('children', { count: children })}`}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1 text-right">
          <p className="text-xs font-medium uppercase tracking-wide text-neutral-500">{t('toPay')}</p>
          <p className={`font-mono text-4xl font-semibold tabular-nums ${amountTone}`}>{money} Kč</p>
          {status === 'REGISTERED' && paidEarlier > 0 && (
            <p className="text-sm font-semibold text-gold-800">
              {t(rest > 0 ? 'paidEarlierDue' : rest < 0 ? 'paidEarlierRefund' : 'paidEarlierDone', {
                paid: amount.format(paidEarlier),
                rest: amount.format(Math.abs(rest)),
              })}
            </p>
          )}
          <RegistrationPaymentSwitch
            registrationId={registrationId}
            status={status}
            paymentMethod={paymentMethod}
            updatedAt={updatedAt}
            qr={qr}
          />
        </div>
      </div>

      {status === 'CANCELLED' ? (
        <p className="text-sm text-neutral-600">{t('mealsCancelled')}</p>
      ) : (
        <div>
          <h2 className="mb-1 font-serif text-lg font-semibold text-neutral-900">{t('mealCards')}</h2>
          <p className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-neutral-500">
            <span className="flex items-center gap-1.5"><Box ordered /> {t('legendOrdered')}</span>
            <span className="flex items-center gap-1.5"><Box ordered={false} /> {t('legendNot')}</span>
            <span className="flex items-center gap-1.5"><span className="inline-block h-3 w-3 rounded-sm bg-success-500" /> {t('vege')}</span>
            <span className="flex items-center gap-1.5"><span className="inline-block h-3 w-3 rounded-sm bg-danger-500" /> {t('meat')}</span>
          </p>
          <div
            className="grid gap-3"
            style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${cardMin}px), 1fr))` }}
          >
            {participants.map((p) => {
              const vege = p.mealType === 'VEGETARIAN'
              const card = mealCard(days, meals, p.mealIds)
              return (
                <article
                  key={p.id}
                  className={`overflow-hidden rounded-lg border-2 ${vege ? 'border-success-500 bg-success-50' : 'border-danger-500 bg-danger-50'}`}
                >
                  <header className={`flex items-center justify-between gap-2 px-2.5 py-1 text-sm text-white ${vege ? 'bg-success-500' : 'bg-danger-500'}`}>
                    <span className="flex min-w-0 items-center gap-2 font-semibold">
                      <span aria-hidden="true">{p.ageCategory === 'AGE_15_PLUS' ? <AdultIcon small /> : <ChildIcon small />}</span>
                      <span className="truncate">{p.fullName}</span>
                    </span>
                    <span className="shrink-0 text-xs font-medium">{vege ? t('vege') : t('meat')}</span>
                  </header>
                  <div className="overflow-x-auto px-1.5 py-1">
                    <table className="w-full border-separate border-spacing-0.5 text-[11px] leading-tight">
                      <thead>
                        <tr>
                          <th className="sr-only">{t('meal')}</th>
                          {card.map((d, i) => (
                            <th key={d.id} className="text-center font-medium text-neutral-700" title={dayMonth.format(asDate(d.date))}>
                              <div className="capitalize">{weekday.format(asDate(d.date))}</div>
                              {/* The month on the first day and wherever a new one starts;
                                  the other days carry the day of the month alone. */}
                              <div className="whitespace-nowrap font-normal text-neutral-500">
                                {i === 0 || d.date.slice(5, 7) !== card[i - 1]!.date.slice(5, 7)
                                  ? dayMonth.format(asDate(d.date))
                                  : dayOnly.format(asDate(d.date))}
                              </div>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {MEAL_ROWS.map((mt) => (
                          <tr key={mt}>
                            <th scope="row" className="pr-1 text-left font-medium text-neutral-700">{tm(mt)}</th>
                            {card.map((d) => (
                              <td key={d.id} className="text-center">
                                <Box
                                  ordered={d.ordered[mt]}
                                  label={`${tm(mt)} ${dayMonth.format(asDate(d.date))}: ${d.ordered[mt] ? t('legendOrdered') : t('legendNot')}`}
                                />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </article>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}

// An ordered meal: an empty box to tick at the hatch. Not ordered: crossed out.
function Box({ ordered, label }: { ordered: boolean; label?: string }) {
  return ordered ? (
    <span role={label ? 'img' : undefined} aria-label={label} className="mx-auto inline-block h-5 w-5 rounded border-2 border-neutral-700 bg-white align-middle" />
  ) : (
    <span role={label ? 'img' : undefined} aria-label={label} className="relative mx-auto inline-block h-5 w-5 rounded border border-neutral-300 bg-neutral-100 align-middle">
      <svg viewBox="0 0 24 24" className="absolute inset-0 h-full w-full text-neutral-400" aria-hidden="true">
        <path d="M5 5 L19 19 M19 5 L5 19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </span>
  )
}

function AdultIcon({ small = false }: { small?: boolean }) {
  const s = small ? 18 : 32
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="12" cy="4.5" r="2.5" />
      <path d="M8.5 8.5h7a1.5 1.5 0 0 1 1.5 1.5v5h-2v7h-2.5v-6h-1v6H9v-7H7v-5a1.5 1.5 0 0 1 1.5-1.5z" />
    </svg>
  )
}

function ChildIcon({ small = false }: { small?: boolean }) {
  const s = small ? 14 : 23
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="12" cy="5" r="3" />
      <path d="M8 10h8a1.5 1.5 0 0 1 1.5 1.5V16h-2v6h-2.5v-5h-2v5H8.5v-6h-2v-4.5A1.5 1.5 0 0 1 8 10z" />
    </svg>
  )
}
