'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import type { GridBooking, GridClosure, OccupancyGrid } from '@/modules/lodging/settings'
import { czechHoliday } from '@/lib/utils/czechHolidays'

// The admin's calendar of one centre's accommodation: per type and night, how
// many beds / units are still free. Pointing at a number (or focusing / tapping
// it) opens a bubble naming who sleeps there that night and what is closed, and
// marks each of those bookings' nights in its own colour across the grid, so the
// whole stay is visible at a glance. Paging is plain links (?from=).

// One colour per booking listed in the bubble (a night rarely holds more).
const PALETTE = ['#2563eb', '#db2777', '#059669', '#d97706', '#7c3aed', '#0891b2']

type Active = { typeId: string; night: string; rect: DOMRect; pinned: boolean }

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
  const ts = useTranslations('admin.lodging.status')
  const locale = useLocale()
  const tag = locale === 'cs' ? 'cs-CZ' : 'en-GB'
  const weekday = new Intl.DateTimeFormat(tag, { weekday: 'short', timeZone: 'UTC' })
  const longDay = new Intl.DateTimeFormat(tag, { weekday: 'long', day: 'numeric', month: 'numeric', timeZone: 'UTC' })
  const month = new Intl.DateTimeFormat(tag, { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const dayLabel = new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'numeric', timeZone: 'UTC' })
  const asDate = (night: string) => new Date(`${night}T00:00:00Z`)
  const short = (night: string) => dayLabel.format(asDate(night))
  const holiday = (night: string) => czechHoliday(night, locale === 'cs' ? 'cs' : 'en')
  // Saturdays, Sundays and public holidays are drawn in red.
  const isOff = (night: string) => [0, 6].includes(asDate(night).getUTCDay()) || holiday(night) !== null
  const monthStart = (i: number) => i > 0 && grid.nights[i]!.slice(0, 7) !== grid.nights[i - 1]!.slice(0, 7)

  // Consecutive nights of one month, for the month row above the days.
  const months: { key: string; label: string; span: number }[] = []
  for (const n of grid.nights) {
    const key = n.slice(0, 7)
    const lastMonth = months[months.length - 1]
    if (lastMonth?.key === key) lastMonth.span++
    else months.push({ key, label: month.format(asDate(n)), span: 1 })
  }

  const [active, setActive] = useState<Active | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const popId = useId()

  const cancelClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = null
  }
  const scheduleClose = useCallback(() => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = setTimeout(() => setActive((a) => (a?.pinned ? a : null)), 180)
  }, [])
  const open = (typeId: string, night: string, el: HTMLElement, pinned = false) => {
    cancelClose()
    setActive({ typeId, night, rect: el.getBoundingClientRect(), pinned })
  }

  // A pinned bubble (a tap or a click) closes on Escape, on a click elsewhere or
  // when the page scrolls (its position would no longer match the cell).
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setActive(null)
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      if (popRef.current?.contains(target) || target.closest('[data-grid-cell]')) return
      setActive(null)
    }
    const onScroll = () => setActive(null)
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [active])
  useEffect(() => () => cancelClose(), [])

  const typeName = (id: string | null) => {
    if (id === null) return t('wholeCentre')
    const row = grid.rows.find((r) => r.unitTypeId === id)
    return row ? (locale === 'cs' ? row.name_cs : row.name_en) : '—'
  }
  const sellModeOf = (id: string) => grid.rows.find((r) => r.unitTypeId === id)?.sellMode ?? 'PER_BED'

  // What the bubble lists: the bookings holding this type on this night, and the
  // closures covering it. Each listed booking gets its colour for the highlight.
  const onNight = (b: GridBooking, night: string) => b.checkIn <= night && night < b.checkOut
  const listed: GridBooking[] = active
    ? grid.bookings.filter((b) => onNight(b, active.night) && (b.perType[active.typeId] ?? 0) > 0)
    : []
  const colourOf = new Map(listed.map((b, i) => [b.id, PALETTE[i % PALETTE.length]!]))
  const closedHere: GridClosure[] = active
    ? grid.closures.filter(
        (c) =>
          (c.unitTypeId === null || c.unitTypeId === active.typeId) &&
          c.firstNight <= active.night &&
          active.night <= c.lastNight,
      )
    : []
  // The colours a cell carries: every listed booking that holds this row's type
  // on this night — so a booking spanning two types shows in both rows.
  const marksFor = (typeId: string, night: string) =>
    listed.filter((b) => (b.perType[typeId] ?? 0) > 0 && onNight(b, night)).map((b) => colourOf.get(b.id)!)

  const activeRow = active ? grid.rows.find((r) => r.unitTypeId === active.typeId) : undefined
  const activeCell = active && activeRow ? activeRow.cells[grid.nights.indexOf(active.night)] : undefined

  // The grid counts people, not units: a free cabin for two shows 2, a taken one
  // 0 — even with one guest in it, because a whole unit is let whole.
  const perUnit = (row: OccupancyGrid['rows'][number]) =>
    row.sellMode === 'WHOLE_UNIT' ? Math.max(1, row.maxPersons ?? 1) : 1

  // Below the cell, or above it when there is no room below; kept on screen sideways.
  const POP_W = 320
  const popStyle = (() => {
    if (!active || typeof window === 'undefined') return {}
    const left = Math.max(8, Math.min(active.rect.left, window.innerWidth - POP_W - 8))
    const below = window.innerHeight - active.rect.bottom
    return below > 260
      ? { left, top: active.rect.bottom + 6, width: POP_W }
      : { left, bottom: window.innerHeight - active.rect.top + 6, width: POP_W }
  })()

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
          <div className="overflow-x-auto" onMouseLeave={scheduleClose}>
            <table className="border-separate border-spacing-0.5 text-xs">
              <thead>
                <tr>
                  <th className="sticky left-0 z-10 bg-white" />
                  {months.map((m, i) => (
                    <th
                      key={m.key}
                      colSpan={m.span}
                      className={`px-1 pb-1 text-left text-sm font-semibold capitalize text-neutral-800 ${
                        i > 0 ? 'border-l-2 border-neutral-400' : ''
                      }`}
                    >
                      {m.label}
                    </th>
                  ))}
                </tr>
                <tr>
                  <th className="sticky left-0 z-10 bg-white" />
                  {grid.nights.map((n, i) => (
                    <th
                      key={n}
                      title={holiday(n) ?? undefined}
                      className={`min-w-8 px-1 py-1 text-center font-medium ${
                        monthStart(i) ? 'border-l-2 border-neutral-400' : ''
                      } ${isOff(n) ? 'text-danger-500' : 'text-neutral-500'} ${holiday(n) ? 'bg-danger-50' : ''}`}
                    >
                      <div>{weekday.format(asDate(n))}</div>
                      <div
                        className={`mx-auto text-sm ${
                          n === today
                            ? 'w-6 rounded-full bg-primary-500 font-semibold text-white'
                            : isOff(n)
                              ? 'text-danger-500'
                              : 'text-neutral-800'
                        }`}
                      >
                        {Number(n.slice(8, 10))}
                      </div>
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
                      const night = grid.nights[i]!
                      const tone =
                        c.free === 0
                          ? 'bg-neutral-200 text-neutral-600'
                          : c.free < c.capacity
                            ? 'bg-gold-100 text-gold-800'
                            : 'bg-success-50 text-success-700'
                      const k = perUnit(row)
                      const label =
                        t('cell', { free: c.free * k, capacity: c.capacity * k }) +
                        (c.closed > 0 ? ` · ${t('cellClosed', { closed: c.closed * k })}` : '')
                      const marks = marksFor(row.unitTypeId, night)
                      const isActive = active?.typeId === row.unitTypeId && active.night === night
                      return (
                        <td
                          key={night}
                          className={`p-0 ${monthStart(i) ? 'border-l-2 border-neutral-400 pl-0.5' : ''}`}
                        >
                          <button
                            type="button"
                            data-grid-cell
                            aria-label={`${short(night)}: ${label}`}
                            aria-expanded={isActive}
                            aria-controls={isActive ? popId : undefined}
                            onMouseEnter={(e) => open(row.unitTypeId, night, e.currentTarget)}
                            onMouseLeave={scheduleClose}
                            onFocus={(e) => open(row.unitTypeId, night, e.currentTarget)}
                            onBlur={scheduleClose}
                            onClick={(e) => open(row.unitTypeId, night, e.currentTarget, true)}
                            className={`relative block w-full min-w-8 rounded px-1 pb-2 pt-1.5 text-center tabular-nums transition ${tone} ${
                              c.closed > 0 ? 'underline decoration-dotted' : ''
                            } ${isActive ? 'ring-2 ring-neutral-800' : ''}`}
                          >
                            {c.free * k}
                            {marks.length > 0 && (
                              <span className="absolute inset-x-0.5 bottom-0.5 flex h-1 gap-px" aria-hidden="true">
                                {marks.map((colour) => (
                                  <span key={colour} className="h-1 flex-1 rounded-sm" style={{ backgroundColor: colour }} />
                                ))}
                              </span>
                            )}
                          </button>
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
            <span className="text-danger-500">{t('legendOff')}</span>
            <span className="basis-full">{t('legendNumber')}</span>
            <span>{t('hoverHint')}</span>
          </p>

          {active && activeCell && (
            <div
              ref={popRef}
              id={popId}
              role="dialog"
              aria-label={`${longDay.format(asDate(active.night))} · ${typeName(active.typeId)}`}
              onMouseEnter={cancelClose}
              onMouseLeave={scheduleClose}
              style={{ position: 'fixed', zIndex: 50, ...popStyle }}
              className="rounded-xl border border-neutral-200 bg-white p-3 text-sm shadow-lg"
            >
              <p className="font-semibold text-neutral-900">
                <span className="capitalize">{longDay.format(asDate(active.night))}</span> · {typeName(active.typeId)}
              </p>
              {holiday(active.night) && <p className="text-xs text-danger-500">{holiday(active.night)}</p>}
              <p className="mb-2 text-xs text-neutral-500">
                {activeRow && activeRow.sellMode === 'WHOLE_UNIT'
                  ? t('popWhole', {
                      persons: perUnit(activeRow),
                      units: activeCell.free,
                      total: activeCell.capacity,
                    })
                  : t('popFree', { free: activeCell.free, capacity: activeCell.capacity })}
              </p>
              {listed.length === 0 && closedHere.length === 0 && (
                <p className="text-neutral-600">{t('nobody')}</p>
              )}
              {listed.length > 0 && (
                <ul className="space-y-2">
                  {listed.map((b) => {
                    const nights = Math.round((asDate(b.checkOut).getTime() - asDate(b.checkIn).getTime()) / 86_400_000)
                    const taken = b.perType[active.typeId] ?? 0
                    return (
                      <li key={b.id} className="flex gap-2">
                        <span
                          className="mt-1 h-3 w-3 shrink-0 rounded-sm"
                          style={{ backgroundColor: colourOf.get(b.id) }}
                          aria-hidden="true"
                        />
                        <span className="min-w-0">
                          <span className="font-medium text-neutral-900">
                            {b.firstGuest ?? '—'}
                            {b.guests > 1 && <span className="font-normal text-neutral-500"> {t('plusGuests', { count: b.guests - 1 })}</span>}
                          </span>
                          <span className="block text-xs text-neutral-600">
                            {short(b.checkIn)} – {short(b.checkOut)} · {t('nights', { count: nights })} ·{' '}
                            {sellModeOf(active.typeId) === 'PER_BED' ? t('takenBeds', { count: taken }) : t('takenUnits', { count: taken })}
                          </span>
                          <span className="block text-xs">
                            <Link href={`/${locale}/admin/lodging/${b.id}`} className="text-primary-600 hover:text-primary-700">
                              {b.bookingNumber}
                            </Link>
                            <span className={b.status === 'CONFIRMED' ? 'text-success-700' : 'text-gold-800'}> · {ts(b.status)}</span>
                          </span>
                        </span>
                      </li>
                    )
                  })}
                </ul>
              )}
              {closedHere.length > 0 && (
                <ul className={`space-y-1 text-xs text-neutral-600 ${listed.length > 0 ? 'mt-2 border-t border-neutral-100 pt-2' : ''}`}>
                  {closedHere.map((c, i) => (
                    <li key={i}>
                      {c.quantity === null ? t('closedAll') : t('closedSome', { count: c.quantity })}
                      {c.unitTypeId === null && ` (${t('wholeCentre')})`} · {short(c.firstNight)} – {short(c.lastNight)}
                      {c.note && ` · ${c.note}`}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
