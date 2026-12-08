import { describe, it, expect } from 'vitest'
import { DOOR_PIN_RE, doorPinsForStay } from './doorPins'

const week = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne', 'Po2'].map((label, order) => ({
  order,
  label,
  // The PIN changes on Tuesday: Monday has the old one, Tuesday on the new one.
  doorPin: order === 0 ? '1111' : '2222',
}))

describe('doorPinsForStay', () => {
  it('a week across the change gets both PINs, each with the days it covers', () => {
    expect(doorPinsForStay(week, 0, 6)).toEqual([
      { pin: '1111', firstDay: 'Po', lastDay: 'Po' },
      { pin: '2222', firstDay: 'Út', lastDay: 'Ne' },
    ])
  })

  it('a stay inside one PIN gets only that one, clipped to the stay', () => {
    expect(doorPinsForStay(week, 2, 4)).toEqual([{ pin: '2222', firstDay: 'St', lastDay: 'Pá' }])
  })

  it('days without a PIN are skipped, and a PIN after a gap is listed again', () => {
    const days = [
      { order: 0, label: 'A', doorPin: '9' },
      { order: 1, label: 'B', doorPin: null },
      { order: 2, label: 'C', doorPin: '9' },
    ]
    expect(doorPinsForStay(days, 0, 2)).toEqual([
      { pin: '9', firstDay: 'A', lastDay: 'A' },
      { pin: '9', firstDay: 'C', lastDay: 'C' },
    ])
  })

  it('no PIN in the stay → nothing', () => {
    expect(doorPinsForStay([{ order: 0, label: 'A', doorPin: null }], 0, 0)).toEqual([])
  })
})

describe('DOOR_PIN_RE', () => {
  it('takes digits, letters, # * - and spaces, up to 20', () => {
    expect(DOOR_PIN_RE.test('1234#')).toBe(true)
    expect(DOOR_PIN_RE.test('12 34*')).toBe(true)
    expect(DOOR_PIN_RE.test('')).toBe(false)
    expect(DOOR_PIN_RE.test('<b>')).toBe(false)
    expect(DOOR_PIN_RE.test('1'.repeat(21))).toBe(false)
  })
})
