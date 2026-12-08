'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { todayISO } from '@/lib/utils/eventDays'
import {
  addDaysIso,
  addMonths,
  formatIsoDate,
  isWithin,
  longDate,
  monthGrid,
  monthTitle,
  parseDateText,
  parseTimeText,
  splitIsoDate,
  weekdayNames,
  type DateLocale,
} from '@/lib/utils/dateInput'

// The admin's date and time fields. They replace the browser's built-in pickers,
// which follow the browser's language rather than the page's — an English browser
// showed an American calendar (Sunday first, month/day/year, AM/PM) on the Czech
// admin. Here the calendar follows the page: weeks start on Monday, dates read
// "8. 12. 2026" and times are 24-hour. The values keep the shapes the forms
// already use ("YYYY-MM-DD", "HH:mm", "YYYY-MM-DDTHH:mm").
//
// A typed value is taken as soon as it is a real date / time; text that is not one
// is put back to the last good value when the field is left, so a typo can never
// be saved as "no date".

type DateInputProps = {
  value: string
  onChange: (iso: string) => void
  onBlur?: () => void
  locale: DateLocale
  name?: string
  min?: string
  max?: string
  readOnly?: boolean
  ariaLabel?: string
  className?: string
}

export function DateInput({
  value,
  onChange,
  onBlur,
  locale,
  name,
  min,
  max,
  readOnly,
  ariaLabel,
  className = '',
}: DateInputProps) {
  const t = useTranslations('admin.dateInput')
  const [draft, setDraft] = useState(() => formatIsoDate(value, locale))
  const [open, setOpen] = useState(false)
  const [focused, setFocused] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const dialogId = useId()

  // A value set from outside (a cleared deadline, a restored draft) replaces what
  // is shown — unless it is the very date the admin is typing. Adjusted while
  // rendering rather than in an effect, so the stale text never paints.
  const [shown, setShown] = useState(`${value}|${locale}`)
  if (shown !== `${value}|${locale}`) {
    setShown(`${value}|${locale}`)
    if (parseDateText(draft) !== value) setDraft(formatIsoDate(value, locale))
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  function typed(text: string) {
    setDraft(text)
    if (text.trim() === '') onChange('')
    else {
      const iso = parseDateText(text)
      if (iso) onChange(iso)
    }
  }

  function left() {
    setFocused(false)
    if (draft.trim() !== '' && !parseDateText(draft)) setDraft(formatIsoDate(value, locale))
    else if (value) setDraft(formatIsoDate(value, locale))
    onBlur?.()
  }

  // While typing, the date as understood, spelled out ("středa 3. února 2027"):
  // the digits are read day first, which an admin used to month first would
  // otherwise get silently wrong for any day up to the 12th.
  const typedIso = focused && !readOnly && draft.trim() !== '' ? parseDateText(draft) : null

  return (
    <div ref={wrapRef} className="relative">
      <div className="relative">
        <input
          type="text"
          name={name}
          inputMode="numeric"
          autoComplete="off"
          aria-label={ariaLabel}
          placeholder={t('datePlaceholder')}
          readOnly={readOnly}
          value={draft}
          onChange={(e) => typed(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={left}
          className={`bdc-input pr-11 ${className}`}
        />
        <button
          ref={buttonRef}
          type="button"
          disabled={readOnly}
          aria-label={t('openCalendar')}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? dialogId : undefined}
          onClick={() => setOpen((o) => !o)}
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-md text-neutral-500 hover:text-primary-600 disabled:cursor-default disabled:opacity-40"
        >
          <CalendarIcon />
        </button>
      </div>
      <p aria-live="polite" className={typedIso ? 'mt-1 text-xs text-neutral-500' : 'sr-only'}>
        {typedIso ? longDate(typedIso, locale) : ''}
      </p>
      {open && (
        <CalendarPopover
          id={dialogId}
          value={value}
          min={min}
          max={max}
          locale={locale}
          onPick={(iso) => {
            onChange(iso)
            setDraft(formatIsoDate(iso, locale))
            setOpen(false)
            buttonRef.current?.focus()
          }}
          onClose={() => {
            setOpen(false)
            buttonRef.current?.focus()
          }}
        />
      )}
    </div>
  )
}

function CalendarPopover({
  id,
  value,
  min,
  max,
  locale,
  onPick,
  onClose,
}: {
  id: string
  value: string
  min?: string
  max?: string
  locale: DateLocale
  onPick: (iso: string) => void
  onClose: () => void
}) {
  const t = useTranslations('admin.dateInput')
  const today = todayISO()
  const start = splitIsoDate(value) ? value : isWithin(today, min, max) ? today : (min ?? max ?? today)
  const s = splitIsoDate(start)!
  const [view, setView] = useState({ year: s.y, month: s.m })
  const [focusIso, setFocusIso] = useState(start)
  const gridRef = useRef<HTMLTableElement>(null)
  const weekdays = weekdayNames(locale)
  const weekdaysLong = weekdayNames(locale, 'long')

  useEffect(() => {
    gridRef.current?.querySelector<HTMLButtonElement>(`button[data-iso="${focusIso}"]`)?.focus()
  }, [focusIso, view])

  function moveFocus(iso: string) {
    const p = splitIsoDate(iso)!
    if (p.y !== view.year || p.m !== view.month) setView({ year: p.y, month: p.m })
    setFocusIso(iso)
  }

  function onKey(e: React.KeyboardEvent) {
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
    if (e.key in step) {
      e.preventDefault()
      moveFocus(addDaysIso(focusIso, step[e.key]!))
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault()
      const p = splitIsoDate(focusIso)!
      const next = addMonths(p.y, p.m, e.key === 'PageUp' ? -1 : 1)
      const last = new Date(Date.UTC(next.year, next.month, 0)).getUTCDate()
      moveFocus(
        `${next.year}-${String(next.month).padStart(2, '0')}-${String(Math.min(p.d, last)).padStart(2, '0')}`,
      )
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    }
  }

  const shiftMonth = (delta: number) => {
    const next = addMonths(view.year, view.month, delta)
    setView(next)
    setFocusIso(`${next.year}-${String(next.month).padStart(2, '0')}-01`)
  }

  return (
    <div
      id={id}
      role="dialog"
      aria-label={t('calendar')}
      onKeyDown={onKey}
      className="absolute left-0 top-full z-30 mt-1 w-[18.5rem] rounded-lg border border-neutral-200 bg-white p-3 shadow-lg"
    >
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          aria-label={t('previousMonth')}
          onClick={() => shiftMonth(-1)}
          className="flex h-8 w-8 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-100"
        >
          ‹
        </button>
        <span aria-live="polite" className="text-sm font-semibold text-neutral-900">
          {monthTitle(view.year, view.month, locale)}
        </span>
        <button
          type="button"
          aria-label={t('nextMonth')}
          onClick={() => shiftMonth(1)}
          className="flex h-8 w-8 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-100"
        >
          ›
        </button>
      </div>
      <table ref={gridRef} role="grid" className="w-full border-collapse text-center text-sm">
        <thead>
          <tr>
            {weekdays.map((w, i) => (
              <th key={w} scope="col" abbr={weekdaysLong[i]} className="pb-1 text-xs font-medium text-neutral-500">
                {w}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthGrid(view.year, view.month).map((week) => (
            <tr key={week[0]!.iso}>
              {week.map(({ iso, inMonth }) => {
                const selected = iso === value
                const allowed = isWithin(iso, min, max)
                return (
                  <td key={iso} className="p-0.5">
                    {/* A day outside the range is aria-disabled, not disabled: the
                        arrow keys may land on it, and a browser cannot focus a
                        disabled button — focus would fall out of the calendar. */}
                    <button
                      type="button"
                      data-iso={iso}
                      tabIndex={iso === focusIso ? 0 : -1}
                      aria-disabled={!allowed}
                      aria-label={longDate(iso, locale)}
                      aria-pressed={selected}
                      aria-current={iso === today ? 'date' : undefined}
                      onClick={() => {
                        if (allowed) onPick(iso)
                      }}
                      className={[
                        'h-8 w-8 rounded-md',
                        selected
                          ? 'bg-primary-600 font-semibold text-white'
                          : allowed
                            ? `${inMonth ? 'text-neutral-900' : 'text-neutral-400'} hover:bg-primary-50`
                            : 'cursor-default text-neutral-300 line-through',
                        iso === today && !selected ? 'ring-1 ring-primary-300' : '',
                      ].join(' ')}
                    >
                      {Number(iso.slice(8))}
                    </button>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type TimeInputProps = {
  value: string
  onChange: (time: string) => void
  onBlur?: () => void
  name?: string
  readOnly?: boolean
  ariaLabel?: string
  className?: string
}

// A 24-hour "HH:mm" field.
export function TimeInput({ value, onChange, onBlur, name, readOnly, ariaLabel, className = '' }: TimeInputProps) {
  const t = useTranslations('admin.dateInput')
  const [draft, setDraft] = useState(value)
  const [shown, setShown] = useState(value)
  if (shown !== value) {
    setShown(value)
    if (parseTimeText(draft) !== value) setDraft(value)
  }

  return (
    <input
      type="text"
      name={name}
      inputMode="numeric"
      autoComplete="off"
      aria-label={ariaLabel}
      placeholder={t('timePlaceholder')}
      readOnly={readOnly}
      value={draft}
      onChange={(e) => {
        const text = e.target.value
        setDraft(text)
        if (text.trim() === '') onChange('')
        else {
          const time = parseTimeText(text)
          if (time) onChange(time)
        }
      }}
      onBlur={() => {
        // Back to the value actually held: a typo is undone, and an emptied time
        // inside a date-and-time field (which keeps its time) shows it again.
        setDraft(parseTimeText(draft) ?? value)
        onBlur?.()
      }}
      className={`bdc-input ${className}`}
    />
  )
}

// A date and a time, together "YYYY-MM-DDTHH:mm" (Prague wall-clock in every
// current use). Picking a date with no time yet fills in 12:00, so the value is
// never half a deadline; clearing the date clears the whole value.
export function DateTimeInput({
  value,
  onChange,
  onBlur,
  locale,
  name,
  min,
  max,
  readOnly,
  ariaLabel,
}: {
  value: string
  onChange: (value: string) => void
  onBlur?: () => void
  locale: DateLocale
  name?: string
  // Bounds on the DATE part, "YYYY-MM-DD".
  min?: string
  max?: string
  readOnly?: boolean
  ariaLabel?: string
}) {
  const t = useTranslations('admin.dateInput')
  const [date = '', time = ''] = value ? value.split('T') : []
  return (
    <div className="flex gap-2">
      <div className="min-w-0 flex-1">
        <DateInput
          value={date}
          locale={locale}
          min={min}
          max={max}
          readOnly={readOnly}
          name={name ? `${name}.date` : undefined}
          ariaLabel={ariaLabel ? `${ariaLabel} — ${t('date')}` : t('date')}
          onBlur={onBlur}
          onChange={(d) => onChange(d ? `${d}T${time || '12:00'}` : '')}
        />
      </div>
      <div className="w-24 shrink-0">
        <TimeInput
          value={time}
          readOnly={readOnly || !date}
          name={name ? `${name}.time` : undefined}
          ariaLabel={ariaLabel ? `${ariaLabel} — ${t('time')}` : t('time')}
          onBlur={onBlur}
          onChange={(tm) => {
            if (date && tm) onChange(`${date}T${tm}`)
          }}
        />
      </div>
    </div>
  )
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-5 w-5" aria-hidden="true">
      <rect x="3" y="4.5" width="14" height="12.5" rx="2" />
      <path d="M3 8.5h14M7 2.5v4M13 2.5v4" strokeLinecap="round" />
    </svg>
  )
}
