/**
 * Tests for the display formatter: number format, precision and date/time
 * preferences applied to calculator results.
 */
import { describe, it, expect } from 'vitest'
import { formatDisplay } from '../useDisplayFormatter'

const prefs = (overrides = {}) => ({
  numberFormat: 'comma_dot',
  precisionMode: 'auto',
  roundingMode: 'round',
  decimalPlaces: 2,
  significantFigures: 3,
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  ...overrides,
})
const NBSP = '\u00A0'

describe('number formats', () => {
  it('groups thousands in every format', () => {
    expect(formatDisplay('1234567.891', null, prefs())).toBe('1,234,567.891')
    expect(formatDisplay('1234567.891', null, prefs({ numberFormat: 'dot_comma' }))).toBe(
      '1.234.567,891',
    )
    expect(formatDisplay('1234567.891', null, prefs({ numberFormat: 'space_comma' }))).toBe(
      `1${NBSP}234${NBSP}567,891`,
    )
  })

  it('keeps the sign outside the grouping', () => {
    expect(formatDisplay('-1234.5', null, prefs())).toBe('-1,234.5')
    expect(formatDisplay('-123', null, prefs())).toBe('-123')
  })

  it('formats the amount of units and currencies', () => {
    expect(formatDisplay('-1234.56 EUR', null, prefs({ numberFormat: 'dot_comma' }))).toBe(
      '-1.234,56 EUR',
    )
    expect(formatDisplay('1500 sq m', null, prefs())).toBe('1,500 sq m')
    expect(formatDisplay('1234.5 days', null, prefs())).toBe('1,234.5 days')
  })

  it('keeps every digit of long integers', () => {
    expect(formatDisplay('9007199254740993', null, prefs())).toBe('9,007,199,254,740,993')
  })

  it('changes only the decimal mark in scientific notation', () => {
    expect(formatDisplay('1.5e+25', null, prefs({ numberFormat: 'dot_comma' }))).toBe('1,5e+25')
    expect(formatDisplay('1e-15', null, prefs())).toBe('1e-15')
  })

  it('leaves hex, binary, octal and percentages alone', () => {
    expect(formatDisplay('-0xFF', null, prefs())).toBe('-0xFF')
    expect(formatDisplay('0b101', null, prefs())).toBe('0b101')
    expect(formatDisplay('12.5%', null, prefs({ numberFormat: 'dot_comma' }))).toBe('12.5%')
  })
})

describe('precision', () => {
  it('rounds to decimal places, halves away from zero', () => {
    const p = prefs({ precisionMode: 'decimals' })
    expect(formatDisplay('0.125', null, p)).toBe('0.13')
    expect(formatDisplay('-0.125', null, p)).toBe('-0.13')
    expect(formatDisplay('2.5', null, prefs({ precisionMode: 'decimals', decimalPlaces: 0 }))).toBe(
      '3',
    )
  })

  it('truncates to decimal places', () => {
    const p = prefs({ precisionMode: 'decimals', roundingMode: 'truncate' })
    expect(formatDisplay('0.129', null, p)).toBe('0.12')
    expect(formatDisplay('-0.129', null, p)).toBe('-0.12')
  })

  it('rounds and truncates to significant figures', () => {
    expect(formatDisplay('1234.5', null, prefs({ precisionMode: 'significant' }))).toBe('1,230')
    expect(
      formatDisplay(
        '0.0012345',
        null,
        prefs({ precisionMode: 'significant', roundingMode: 'truncate' }),
      ),
    ).toBe('0.00123')
  })

  it('rounds exactly, without binary floating point error', () => {
    // 1.005 is 1.00499999999999989… as a double, so toFixed(2) gives "1.00"
    expect(formatDisplay('1.005', null, prefs({ precisionMode: 'decimals' }))).toBe('1.01')
    expect(
      formatDisplay(
        '123456789012345678.5',
        null,
        prefs({ precisionMode: 'decimals', decimalPlaces: 0 }),
      ),
    ).toBe('123,456,789,012,345,679')
  })

  it('does not show negative zero', () => {
    expect(formatDisplay('-0.001', null, prefs({ precisionMode: 'decimals' }))).toBe('0')
  })
})

describe('dates and times', () => {
  it('reformats engine dates to the date and time preferences', () => {
    expect(formatDisplay('11/30/2026, 2:05:09 PM', null, prefs())).toBe('30/11/2026, 14:05:09')
    expect(
      formatDisplay(
        '3/11/2026, 12:00:00 AM',
        null,
        prefs({ dateFormat: 'YYYY-MM-DD', timeFormat: '12h' }),
      ),
    ).toBe('2026-03-11, 12:00:00 AM')
  })

  it('reformats times', () => {
    expect(formatDisplay('12:05 AM', null, prefs())).toBe('00:05')
    expect(formatDisplay('8:30 PM', null, prefs())).toBe('20:30')
    expect(formatDisplay('8:30 PM', null, prefs({ timeFormat: '12h' }))).toBe('8:30 PM')
  })
})

describe('date-only results', () => {
  it('follow the date format', () => {
    expect(formatDisplay('3/11/2026', null, { ...prefs(), dateFormat: 'YYYY-MM-DD' })).toBe(
      '2026-03-11',
    )
    expect(formatDisplay('3/11/2026', null, prefs())).toBe('11/03/2026')
  })
})

describe('mixed durations', () => {
  it('format each number, apply no precision', () => {
    const p = { ...prefs(), numberFormat: 'dot_comma', precisionMode: 'decimals', decimalPlaces: 0 }
    expect(formatDisplay('5 min 33.33 s', null, p)).toBe('5 min 33,33 s')
    expect(formatDisplay('1 h 40 min', null, p)).toBe('1 h 40 min')
  })
})
