/**
 * Tests for the pure engine API and regression tests for bugs fixed when the
 * engine became a pure function with a safe expression parser.
 */
import { describe, it, expect, vi, afterEach, beforeAll, afterAll } from 'vitest'
import { evaluateLines } from '../engine'

import { FALLBACK_RATES } from '../constants'

const SUMMER = new Date('2026-07-15T12:00:00Z')
const WINTER = new Date('2026-01-15T12:00:00Z')

const results = (lines, options = {}) =>
  evaluateLines(lines, { now: SUMMER, ...options }).map((l) => l.result)
const result = (line, options = {}) => results([line], options)[0]

describe('pure engine API', () => {
  it('returns the same output for the same input', () => {
    const lines = ['x = 5 km', 'x in miles', '$10 in EUR', 'today + 3 days', 'sum']
    expect(evaluateLines(lines, { now: SUMMER })).toEqual(evaluateLines(lines, { now: SUMMER }))
  })

  it('uses the rates passed in', () => {
    expect(result('10 USD in EUR', { rates: { USD: 1, EUR: 2 } })).toBe('20 EUR')
    expect(result('10 USD in EUR', { rates: { USD: 1, EUR: 0.5 } })).toBe('5 EUR')
  })

  it('uses the "now" passed in', () => {
    const now = new Date(2026, 2, 11, 9, 30, 0) // local time
    expect(result('now', { now })).toBe('3/11/2026, 9:30:00 AM')
    expect(result('today', { now })).toBe('3/11/2026')
  })

  it('does not leak variables between evaluations', () => {
    expect(results(['a = 5', 'a * 2'])[1]).toBe('10')
    // Without the definition "a" is plain text; only the fallback's trailing number shows
    expect(result('a * 2')).not.toBe('10')
  })
})

describe('security: note text is never executed as code', () => {
  afterEach(() => {
    delete globalThis.__pwned
  })

  const payloads = [
    "[].at.constructor('global\\x54his.__pwned\\x3d1')``",
    "[].at.constructor('globalThis.__pwned=1')()",
    '(()=>{globalThis.__pwned=1})()',
    'globalthis.__pwned = 1',
    'x = [].at.constructor("globalThis.__pwned=1")``',
    'sqrt([].at.constructor("globalThis.__pwned=1")``)',
  ]
  for (const payload of payloads) {
    it(payload, () => {
      result(payload)
      expect(globalThis.__pwned).toBeUndefined()
    })
  }

  it('does not expose browser globals such as window.length', () => {
    expect(result('length')).toBeNull()
    expect(result('self')).toBeNull()
  })
})

describe('fixed: exponent notation', () => {
  it('"e" in 1e-5 is an exponent, not Euler\'s number', () => {
    expect(result('1e-5')).toBe('0.00001')
    expect(result('1e-5 * 2')).toBe('0.00002')
    expect(result('1.5e+3')).toBe('1500')
  })

  it("standalone e is still Euler's number", () => {
    expect(parseFloat(result('e'))).toBeCloseTo(Math.E, 9)
    expect(parseFloat(result('2 * e'))).toBeCloseTo(2 * Math.E, 9)
  })
})

describe('fixed: function arguments', () => {
  it('nested calls and parentheses inside arguments', () => {
    expect(result('sqrt(abs(-16))')).toBe('4')
    expect(result('sqrt((2 + 2) * 4)')).toBe('4')
    expect(result('round(sqrt(10))')).toBe('3')
    expect(result('abs(-(3 + 4))')).toBe('7')
  })

  it('word operators and scales inside arguments', () => {
    expect(result('sqrt(16 plus 9)')).toBe('5')
    expect(result('sqrt(4k)')).toBe('63.2455532034')
  })

  it('a number before a call multiplies it', () => {
    expect(result('2sqrt(4)')).toBe('4')
    expect(result('3 sqrt(4)')).toBe('6')
  })

  it('unknown functions give no result', () => {
    expect(result('max(1, 2)')).toBeNull()
  })
})

describe('fixed: factorial', () => {
  it('rejects negative and non-integer input', () => {
    expect(result('fact(-3)')).toBeNull()
    expect(result('fact(2.5)')).toBeNull()
  })

  it('tolerates float noise', () => {
    expect(result('fact(0.1 * 30)')).toBe('6')
  })

  it('returns no result quickly for huge input instead of looping', () => {
    const start = performance.now()
    expect(result('fact(1e12)')).toBeNull()
    expect(performance.now() - start).toBeLessThan(100)
  })
})

describe('fixed: number syntax', () => {
  it('commas group thousands', () => {
    expect(result('1,000')).toBe('1000')
    expect(result('1,000 + 5')).toBe('1005')
    expect(result('1,234,567.5 * 2')).toBe('2469135')
    expect(result('$1,000 + $5')).toBe('1005 USD')
    expect(result('10% of 1,000')).toBe('100')
    expect(parseFloat(result('1,000 km in miles'))).toBeCloseTo(621.371, 3)
  })

  it('a comma before one or two digits is a decimal mark', () => {
    expect(result('1,5')).toBe('1.5')
  })

  it('a leading zero is decimal', () => {
    expect(result('010 + 1')).toBe('11')
  })

  it('-2^2 is -4', () => {
    expect(result('-2^2')).toBe('-4')
    expect(result('(-2)^2')).toBe('4')
  })

  it('negative numbers in hex/bin/oct', () => {
    expect(result('-255 in hex')).toBe('-0xFF')
    expect(result('-5 in bin')).toBe('-0b101')
    expect(result('-8 in oct')).toBe('-0o10')
  })
})

describe('fixed: failed arithmetic lines', () => {
  it('division by zero gives no result and is left out of sums', () => {
    const r = results(['10', '10 / 0', 'sum'])
    expect(r[1]).toBeNull()
    expect(r[2]).toBe('10')
  })

  it('plain-text lines still contribute their trailing number', () => {
    expect(results(['apples 50', '- [ ] 30', 'sum'])[2]).toBe('80')
  })
})

describe('fixed: em/rem/ppi are per note', () => {
  it('redefining em does not affect later evaluations', () => {
    expect(results(['em = 20', '2 em in px'])[1]).toBe('40 px')
    expect(result('2 em in px')).toBe('32 px')
  })

  it('ppi applies within the note only', () => {
    expect(results(['ppi = 300', '1 inch in px'])[1]).toBe('300 px')
    expect(result('1 inch in px')).toBe('96 px')
  })
})

describe('fixed: variables', () => {
  it('a variable named sum with value 0 is still a variable', () => {
    expect(results(['sum = 0', 'sum + 5'])[1]).toBe('5')
  })

  it('variables may start with an underscore', () => {
    expect(results(['_x = 5', '_x * 2'])[1]).toBe('10')
  })
})

describe('fixed: dates are left out of aggregations', () => {
  it('sum skips date results', () => {
    expect(results(['5', 'today', 'tomorrow', '10', 'sum'])[4]).toBe('15')
  })

  it('average skips date results', () => {
    expect(results(['4', 'now', '6', 'avg'])[3]).toBe('5')
  })

  it('marks date results', () => {
    const [today, duration] = evaluateLines(['today', '3 days'], { now: SUMMER })
    expect(today.isDateTime).toBe(true)
    expect(duration.isDateTime).toBeUndefined()
  })
})

describe('fixed: date format does not depend on the device locale', () => {
  it('uses M/D/YYYY, h:mm:ss AM, which useDisplayFormatter parses', () => {
    const now = new Date(2026, 10, 30, 14, 5, 9)
    expect(result('now', { now })).toBe('11/30/2026, 2:05:09 PM')
    expect(result('fromunix(0)')).toMatch(
      /^\d{1,2}\/\d{1,2}\/19(69|70), \d{1,2}:\d{2}:\d{2} [AP]M$/,
    )
  })
})

describe('fixed: time zone conversion', () => {
  it('converts to cities using their real offset', () => {
    // 3 pm EST is 3 am the next day in Bangkok
    expect(result('3:00 pm EST in Bangkok')).toBe('7/16/2026, 3:00:00 AM')
    expect(result('12:00 pm UTC in Tokyo')).toBe('9:00 PM')
  })

  it('respects daylight saving time in the target city', () => {
    expect(result('2:30 pm HKT in Berlin', { now: SUMMER })).toBe('8:30 AM')
    expect(result('2:30 pm HKT in Berlin', { now: WINTER })).toBe('7:30 AM')
    expect(result('9:00 am PST in London', { now: SUMMER })).toBe('6:00 PM')
    expect(result('9:00 am PST in London', { now: WINTER })).toBe('5:00 PM')
  })

  it('converts to zone abbreviations with their fixed offset', () => {
    expect(result('12:00 pm UTC in EST')).toBe('7:00 AM')
  })

  it('live clock lines use the zone', () => {
    expect(result('time in Tokyo')).toBe('7/15/2026, 9:00:00 PM')
    expect(result('PST time')).toMatch(/^7\/15\/2026, (4|5):00:00 AM$/)
  })
})

describe('fixed: all currency symbols from the currency map', () => {
  it('recognises symbols beyond $ € £ ¥ ₹ ₽', () => {
    expect(result('₩1000 in USD')).toMatch(/ USD$/)
    expect(result('R$50 in USD')).toMatch(/ USD$/)
    expect(result('₿1 in USD')).toMatch(/ USD$/)
    expect(result('NZ$10 + NZ$5')).toBe('15 NZD')
  })

  it('R$ is Brazilian real, not US dollars', () => {
    const rates = { USD: 1, BRL: 5 }
    expect(result('R$50 in USD', { rates })).toBe('10 USD')
  })
})

describe('fixed: crypto rates survive a live rate refresh', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps fallback BTC/ETH when the provider omits them', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ result: 'success', rates: { USD: 1, EUR: 0.5 } }),
      })),
    )
    const { useCalculator } = await import('../index')
    const calc = useCalculator()
    await calc.fetchExchangeRates()
    expect(calc.exchangeRates.value.EUR).toBe(0.5)
    expect(calc.exchangeRates.value.BTC).toBe(FALLBACK_RATES.BTC)
    expect(calc.evaluateLines(['1 BTC in USD'])[0].result).toMatch(/ USD$/)
  })
})

describe('fixed: numbers separated by spaces', () => {
  it('two numbers with only a space between them give no result', () => {
    expect(result('2 3')).toBeNull()
    expect(results(['10', '2 3', 'sum'])[2]).toBe('10')
  })

  it('space-separated digit groups still form one number', () => {
    expect(result('1 000 + 1')).toBe('1001')
    expect(result('1 000 000 * 2')).toBe('2000000')
  })
})

describe('fixed: sums keep units', () => {
  it("converts to the nearest line's unit", () => {
    expect(results(['5 km', '500 m', 'sum'])[2]).toBe('5500 m')
    expect(results(['500 m', '5 km', 'sum'])[2]).toBe('5.5 km')
  })

  it('adds plain numbers in that unit', () => {
    expect(results(['3', '5 km', 'sum'])[2]).toBe('8 km')
  })

  it('converts to a target unit', () => {
    expect(results(['5 km', '500 m', 'sum in m'])[2]).toBe('5500 m')
    expect(parseFloat(results(['1 mile', '1 km', 'sum in miles'])[2])).toBeCloseTo(1.6214, 4)
  })

  it('sub and average keep units too', () => {
    expect(results(['2 kg', '500 g', 'sub'])[2]).toBe('1500 g')
    expect(results(['2 kg', '500 g', 'avg'])[2]).toBe('1250 g')
  })

  it('durations add up', () => {
    expect(results(['2 hours', '30 minutes', 'sum'])[2]).toBe('150 minutes')
  })

  it('different kinds of units give no result', () => {
    expect(results(['5 km', '3 hours', 'sum'])[2]).toBeNull()
    expect(results(['5 km', '2 kg', 'avg'])[2]).toBeNull()
  })

  it('units and money together give no result', () => {
    expect(results(['100 EUR', '5 km', 'sum'])[2]).toBeNull()
    expect(results(['5 km', '500 m', 'sum in EUR'])[2]).toBeNull()
  })

  it('temperatures only aggregate in the same unit', () => {
    expect(results(['68 f in c', '77 f in c', 'avg'])[2]).toBe('22.5 c')
    expect(results(['68 f in c', '68 f in kelvin', 'avg'])[2]).toBeNull()
  })

  it('an unknown target gives no result', () => {
    expect(results(['5 km', 'sum in bananas'])[1]).toBeNull()
  })

  it('a unit sum can be stored and converted later', () => {
    expect(results(['5 km', '500 m', 'd = sum', '', 'd in km'])[4]).toBe('5.5 km')
  })
})

describe('fixed: aggregations over other results', () => {
  it('hex results count as their value', () => {
    expect(results(['255 in hex', '1', 'sum'])[2]).toBe('256')
  })

  it('average keeps the currency', () => {
    expect(results(['€300', '€100', 'average'])[2]).toBe('200 EUR')
  })

  it('"sum * 2" converts mixed currencies and keeps the currency', () => {
    const rates = { USD: 1, EUR: 0.5 }
    // 10 EUR + $10 (= 5 EUR) = 15 EUR, × 2
    expect(results(['$10', '€10', 'sum * 2'], { rates })[2]).toBe('30 EUR')
  })
})

describe('parser: words are only operators between operands', () => {
  it('names containing e or operator words are left alone', () => {
    expect(results(['e_rate = 2', 'e_rate * 3'])[1]).toBe('6')
    expect(results(['brand = 4', 'brand with 1'])[1]).toBe('5')
    expect(results(['tenx = 3', 'tenx times 2'])[1]).toBe('6')
  })

  it('variables are case-insensitive', () => {
    expect(results(['Total = 10', 'total + 1'])[1]).toBe('11')
  })

  it('a variable may share a unit name', () => {
    expect(results(['years = 3', '2 ^ years'])[1]).toBe('8')
    expect(results(['m = 4', 'm * 2'])[1]).toBe('8')
  })

  it('a number before a unit name is always a quantity', () => {
    expect(results(['years = 3', '2 years in months'])[1]).toBe('24 months')
  })
})

describe('typed values through the whole note', () => {
  it('prev keeps its unit', () => {
    expect(results(['5 km', 'prev * 2'])[1]).toBe('10 km')
  })

  it('unit variables combine dimensionally', () => {
    expect(results(['d = 120 km', 't = 1.5 h', 'd / t'])[2]).toBe('80 km/h')
    expect(results(['w = 4 m', 'l = 2.5 m', 'w * l'])[2]).toBe('10 sq m')
  })

  it('a sum can be converted to another currency and keeps it through operations', () => {
    const rates = { USD: 1, EUR: 0.5 }
    expect(results(['$10', '$30', 'sum in EUR'], { rates })[2]).toBe('20 EUR')
    expect(results(['€10', '€30', 'sum / 4'], { rates })[2]).toBe('10 EUR')
  })

  it('percentages are not amounts to add up', () => {
    expect(results(['rate = 5%', '100', 'sum'])[2]).toBe('100')
  })
})

describe('dates', () => {
  const now = new Date(2026, 0, 31, 12, 0, 0)

  it('adding months follows the calendar', () => {
    expect(result('today + 1 month', { now })).toBe('2/28/2026')
    expect(result('today + 1 year', { now })).toBe('1/31/2027')
    expect(result('next month', { now })).toBe('2/28/2026')
  })

  it('date minus date is a duration', () => {
    expect(result('tomorrow - today', { now })).toBe('1 day')
    expect(result('next week - today', { now })).toBe('1 week')
  })

  it('a plain number cannot be added to a date', () => {
    expect(result('today + 5', { now })).toBeNull()
  })
})

describe('default currency', () => {
  const rates = { USD: 1, EUR: 0.5, GBP: 0.25 }

  it('a plain number converted to a currency is in the default currency', () => {
    expect(result('100 in EUR', { rates })).toBe('50 EUR')
    expect(result('100 in EUR', { rates, defaultCurrency: 'GBP' })).toBe('200 EUR')
    expect(result('100 in EUR', { rates, defaultCurrency: 'EUR' })).toBe('100 EUR')
  })

  it('applies to sums of plain numbers', () => {
    expect(results(['60', '40', 'sum in USD'], { rates, defaultCurrency: 'EUR' })[2]).toBe(
      '200 USD',
    )
  })

  it('does not change amounts that already have a currency', () => {
    expect(result('$100 in EUR', { rates, defaultCurrency: 'GBP' })).toBe('50 EUR')
    expect(result('100 + $5', { rates, defaultCurrency: 'GBP' })).toBe('105 USD')
  })
})

describe('months and years as durations', () => {
  it('12 months are a year', () => {
    expect(result('1 year in months')).toBe('12 months')
    expect(result('18 months in years')).toBe('1.5 years')
  })

  it('use the Gregorian average lengths', () => {
    expect(result('1 year in days')).toBe('365.2425 days')
    expect(result('1 month in days')).toBe('30.436875 days')
  })
})

describe('dates across daylight saving changes', () => {
  // New York: clocks go forward on 8 Mar 2026 and back on 1 Nov 2026
  let savedTz
  beforeAll(() => {
    savedTz = process.env.TZ
    process.env.TZ = 'America/New_York'
  })
  afterAll(() => {
    if (savedTz === undefined) delete process.env.TZ
    else process.env.TZ = savedTz
  })

  const spring = () => new Date(2026, 2, 7, 10, 0)
  const autumn = () => new Date(2026, 9, 31, 10, 0)

  it('the time zone switch took effect', () => {
    expect(new Date(2026, 2, 7).getTimezoneOffset()).toBe(300)
    expect(new Date(2026, 2, 9).getTimezoneOffset()).toBe(240)
  })

  it('adding days keeps the clock time', () => {
    expect(result('today + 2 days', { now: spring() })).toBe('3/9/2026')
    expect(result('today + 1 week', { now: spring() })).toBe('3/14/2026')
    expect(result('today + 2 days', { now: autumn() })).toBe('11/2/2026')
    expect(result('now + 1 day', { now: spring() })).toBe('3/8/2026, 10:00:00 AM')
  })

  it('adding hours is elapsed time', () => {
    // 24 hours after 10:00 EST is 11:00 EDT
    expect(result('now + 24 hours', { now: spring() })).toBe('3/8/2026, 11:00:00 AM')
  })

  it('differences between days count calendar days', () => {
    expect(result('next week - today', { now: spring() })).toBe('1 week')
    expect(result('next week - today', { now: autumn() })).toBe('1 week')
    expect(result('today + 3 days - today', { now: spring() })).toBe('3 days')
  })
})

describe('unit names match the amount', () => {
  it('plural or singular as needed', () => {
    expect(result('1 day * 3')).toBe('3 days')
    expect(result('today - tomorrow')).toBe('-1 day')
    expect(results(['3 days', '1 day', 'sum'])[2]).toBe('4 days')
    expect(result('2 miles - 1')).toBe('1 mile')
    expect(result('1 foot * 2')).toBe('2 feet')
    expect(result('2 square feet / 2')).toBe('1 square foot')
  })

  it('abbreviations stay as written', () => {
    expect(result('1 km * 3')).toBe('3 km')
    expect(result('1 h * 2')).toBe('2 h')
  })
})

describe('time zones', () => {
  it('abbreviations are fixed offsets; cities follow daylight saving', () => {
    expect(result('PST time', { now: SUMMER })).toBe('7/15/2026, 4:00:00 AM')
    expect(result('PDT time', { now: SUMMER })).toBe('7/15/2026, 5:00:00 AM')
    expect(result('Los Angeles time', { now: SUMMER })).toBe('7/15/2026, 5:00:00 AM')
    expect(result('Los Angeles time', { now: WINTER })).toBe('1/15/2026, 4:00:00 AM')
    expect(result('IST time', { now: SUMMER })).toBe('7/15/2026, 5:30:00 PM')
  })

  it('live clock lines carry their zone', () => {
    const [abbr, city] = evaluateLines(['PST time', 'time in Tokyo'], { now: SUMMER })
    expect(abbr.liveTime).toBe(true)
    expect(abbr.timeZone).toBe('-08:00')
    expect(city.timeZone).toBe('Asia/Tokyo')
  })

  it('converts from a city, respecting daylight saving at the source', () => {
    expect(result('9:00 am London in Tokyo', { now: SUMMER })).toBe('5:00 PM')
    expect(result('9:00 am London in Tokyo', { now: WINTER })).toBe('6:00 PM')
    expect(result('9 am new york in london', { now: SUMMER })).toBe('2:00 PM')
  })

  it('accepts 24-hour times and a bare hour with am/pm', () => {
    expect(result('14:00 UTC in IST')).toBe('7:30 PM')
    expect(result('9 pm UTC in GMT')).toBe('9:00 PM')
    expect(result('13 pm UTC in Tokyo')).toBeNull()
  })

  it('shows the date when the converted time is on another day', () => {
    expect(result('11 pm UTC in Tokyo', { now: SUMMER })).toBe('7/16/2026, 8:00:00 AM')
    expect(result('1:00 am Tokyo in London', { now: WINTER })).toBe('1/14/2026, 4:00:00 PM')
  })

  it('works in a label', () => {
    expect(result('Call: 9 am London in New York', { now: WINTER })).toBe('4:00 AM')
  })

  it('times are not added up', () => {
    expect(results(['5', '2:30 pm HKT in Berlin', 'sum'])[2]).toBe('5')
  })
})

describe('expressions without a meaning get no result', () => {
  // These read as expressions, so the plain-text fallback must not pick a
  // number out of them
  it('does not fall back to a trailing number', () => {
    expect(result('1 kg / 1 s')).toBeNull()
    expect(result('100 km / 0 kpl')).toBeNull()
    expect(result('20 c + 50 f')).toBeNull()
    expect(result('5 km + 3 kg')).toBeNull()
  })

  it('text with a number still gets one', () => {
    expect(result('Rent 900 eur')).toBe('900 EUR')
    expect(result('apples 50')).toBe('50')
  })
})

describe('math corrections', () => {
  it('mod is floored, like spreadsheets', () => {
    expect(result('-7 mod 3')).toBe('2')
    expect(result('7 mod -3')).toBe('-2')
    expect(result('7.5 mod 2')).toBe('1.5')
  })

  it('round sends halves away from zero', () => {
    expect(result('round(2.5)')).toBe('3')
    expect(result('round(-2.5)')).toBe('-3')
    expect(result('round($3.5)')).toBe('4 USD')
  })

  it('trig is exact at multiples of 90°', () => {
    expect(result('sin(pi)')).toBe('0')
    expect(result('cos(pi / 2)')).toBe('0')
    expect(result('sin(180°)')).toBe('0')
    expect(result('tan(90°)')).toBeNull()
  })

  it('odd roots of negative numbers are real', () => {
    expect(result('root 3 (-27)')).toBe('-3')
    expect(result('root 5 (-32)')).toBe('-2')
    expect(result('root 2 (-4)')).toBeNull()
  })

  it('a logarithm base must be positive and not 1', () => {
    expect(result('log 0 (5)')).toBeNull()
    expect(result('log 1 (5)')).toBeNull()
  })

  it('formats zero without a sign', () => {
    expect(result('-0.4 in hex')).toBe('0x0')
  })
})

describe('inches written as "in"', () => {
  it('reads "in" after a number as inches when no target follows', () => {
    expect(result('12 in')).toBe('12 in')
    expect(result('5 ft 11 in in cm')).toBe('180.34 cm')
    expect(result('12 in + 1 ft')).toBe('24 in')
  })

  it('a bare number converted to a length is in inches', () => {
    expect(result('12 in cm')).toBe('30.48 cm')
    expect(result('1 ft in inches')).toBe('12 inches')
    expect(result('5 in kg')).toBe('5 kg')
  })
})

describe('derived units use the units written', () => {
  it('prefers the parts of the operands', () => {
    expect(result('60 km/h * 30 min')).toBe('30 km')
    expect(result('100 km / 50 km/h')).toBe('2 h')
    expect(result('10 mph * 2 h')).toBe('20 mi')
    expect(result('(3 ft)^2')).toBe('9 sq ft')
  })
})

describe('Markdown lines', () => {
  it('list bullets are not minus signs', () => {
    expect(results(['- 50', '- 30', 'sum'])).toEqual(['50', '30', '80'])
    expect(results(['- 50 eur', '* 20 eur', '+ 10 eur', 'sum'])[3]).toBe('80 EUR')
    expect(results(['1. 10', '2) 20', 'sum'])[2]).toBe('30')
  })

  it('a bullet followed by a negative number is negative', () => {
    expect(result('- -50')).toBe('-50')
    expect(result('-50')).toBe('-50')
    expect(result('-5 + 3')).toBe('-2')
  })

  it('checkbox filters work with plain amounts', () => {
    const lines = [
      '- [x] 900',
      '- [ ] 200',
      '- [X] Gas: 100',
      '* [ ] 5',
      '1. [x] 1',
      'sum checked',
      'sum unchecked',
    ]
    expect(results(lines).slice(5)).toEqual(['1001', '205'])
  })

  it('bold markup is ignored, struck-through text is removed', () => {
    expect(result('**Total:** 50')).toBe('50')
    expect(result('Rent: **900**')).toBe('900')
    expect(results(['$50', '~~$30~~', 'sum'])).toEqual(['50 USD', null, '50 USD'])
    expect(result('> 5 + 3')).toBe('8')
  })

  it('powers and names with underscores are not emphasis', () => {
    expect(result('2**3**2')).toBe('512')
    expect(result('2*3*4')).toBe('24')
    expect(results(['my_var_x = 2', 'my_var_x + 1'])[1]).toBe('3')
  })
})

describe('subtotals', () => {
  it('a later sum does not count an earlier sum again', () => {
    expect(results(['100', '200', 'sum', '50', 'sum'])[4]).toBe('350')
    expect(results(['100', '200', 'subtotal = sum', '50', 'total'])[4]).toBe('350')
    expect(
      results(['$10', '$20', 'sum in EUR', '$5', 'sum'], { rates: { USD: 1, EUR: 0.5 } })[4],
    ).toBe('35 USD')
  })

  it('a value computed from a sum still counts', () => {
    expect(results(['100', 'half = sum / 2', 'sum'])[2]).toBe('150')
  })
})

describe('written dates', () => {
  it('reads ISO dates', () => {
    expect(result('2026-03-11')).toBe('3/11/2026')
    expect(result('2026-03-11 - 2026-01-01')).toBe('69 days')
    expect(result('2026-02-30')).toBeNull()
  })

  it('reads day/month dates by the date format preference', () => {
    expect(result('11/03/2026')).toBe('3/11/2026')
    expect(result('11.03.2026')).toBe('3/11/2026')
    expect(result('11/03/2026', { dateFormat: 'MM/DD/YYYY' })).toBe('11/3/2026')
  })

  it('uses the only valid reading when one order is impossible', () => {
    expect(result('12/31/2026')).toBe('12/31/2026')
    expect(result('31/12/2026', { dateFormat: 'MM/DD/YYYY' })).toBe('12/31/2026')
    expect(result('31/31/2026')).toBeNull()
  })

  it('date arithmetic works on written dates', () => {
    expect(result('11/03/2026 + 1 week')).toBe('3/18/2026')
  })

  it('a date in text is not arithmetic and is not added up', () => {
    expect(results(['Due 2026-03-11', 'Paid 11/03/2026', '100', 'sum'])[3]).toBe('100')
  })

  it('a zero-padded day and month is a date this year', () => {
    expect(result('11/03')).toBe('3/11/2026')
    expect(result('03/11', { dateFormat: 'MM/DD/YYYY' })).toBe('3/11/2026')
    expect(result('Paid 11/03')).toBe('3/11/2026')
  })

  it('other fractions stay arithmetic', () => {
    expect(result('1/2')).toBe('0.5')
    expect(result('12/25')).toBe('0.48')
    expect(result('10/2/5')).toBe('1')
  })

  it('a fraction in text is not shown as a division', () => {
    expect(result('Christmas 12/25')).toBeNull()
    expect(result('Score 3/4')).toBeNull()
    expect(result('Pizza 30 / 4')).toBe('7.5')
  })
})

describe('times and ratios in text', () => {
  it('are not labels and add nothing to sums', () => {
    expect(results(['Meeting at 10:30', 'Ratio 16:9', '100', 'sum'])).toEqual([
      null,
      null,
      '100',
      '100',
    ])
  })

  it('labels still work', () => {
    expect(result('Rent: 900')).toBe('900')
    expect(result('Total: 2 + 3')).toBe('5')
  })
})

describe('numbers in text', () => {
  it('everyday amounts count, whatever the words around them', () => {
    const lines = [
      'Invoice 1200 eur',
      'Table 450 eur',
      'Ticket 45 eur',
      'New phone 600',
      'Order 35',
      'Salary March 2500',
      'Gym May 30',
      'Bus 12',
      'mesa 120',
      'sum',
    ]
    // Currency lines in EUR; plain numbers are added in that currency
    expect(results(lines)[9]).toBe('4992 EUR')
  })

  it('numbers written as codes are left out', () => {
    expect(result('Agent 007')).toBeNull()
    expect(result('Call 0151')).toBeNull()
    expect(result('Invoice #4521')).toBeNull()
    expect(result('Expediente № 5')).toBeNull()
  })

  it('quoting a number leaves it out', () => {
    expect(results(['Room "101"', 'Night 1: $120', 'Night 2: $120', 'sum'])[3]).toBe('240 USD')
    expect(result('Bought "Model 227" 50')).toBe('50')
  })

  it('numbers taken from text are shown and marked', () => {
    const [plain, money, typed] = evaluateLines(['Room 101', 'Rent 900 eur', '900'])
    expect(plain).toMatchObject({ result: '101', fromText: true })
    expect(plain.hideResult).toBeUndefined()
    expect(money).toMatchObject({ result: '900 EUR', fromText: true })
    expect(typed.fromText).toBeUndefined()
  })
})

describe('lines a sum used', () => {
  it('lists the lines each aggregate added up', () => {
    const r = evaluateLines([
      '# Budget',
      'Rent 900',
      '- [x] Gas: 60',
      '',
      'Food 200',
      'Fun 50',
      'sum',
    ])
    expect(r[6].sumOf).toEqual([4, 5])
  })

  it('follows filters and skips what a sum skips', () => {
    const r = evaluateLines(['- [x] 10', '- [ ] 20', 'today', '30', 'sum checked', 'total = sum'])
    expect(r[4].sumOf).toEqual([0, 3])
    // The earlier sum line is a subtotal, so it isn't used again
    expect(r[5].sumOf).toEqual([0, 1, 3])
  })

  it('covers aggregates inside expressions', () => {
    expect(evaluateLines(['10', '20', 'sum * 2'])[2].sumOf).toEqual([0, 1])
    expect(evaluateLines(['10', '20', 'avg'])[2].sumOf).toEqual([0, 1])
  })

  it('is absent on other lines', () => {
    const r = evaluateLines(['10', '20 + 1'])
    expect(r[0].sumOf).toBeUndefined()
    expect(r[1].sumOf).toBeUndefined()
  })
})

describe('data rates', () => {
  it('converts between bits and bytes per second', () => {
    expect(result('100 Mbps in MB/s')).toBe('12.5 MB/s')
    expect(result('10 MBps in Mbps')).toBe('80 Mbps')
    expect(result('1 Gbps in Mbps')).toBe('1000 Mbps')
  })

  it('combines with sizes and times', () => {
    expect(result('1 GB / 10 s')).toBe('100 MB/s')
    expect(result('500 MB / 10 MB/s')).toBe('50 s')
    expect(result('100 Mbps * 1 h')).toBe('45 GB')
    expect(result('4 GB / 50 Mbps in min')).toBe('10.6666666667 min')
  })
})

describe('readable derived results', () => {
  it('times use the largest whole unit', () => {
    expect(result('100 km / 50 km/h')).toBe('2 h')
    expect(result('100 km / 60 km/h')).toBe('1 h 40 min')
  })
})

describe('days and moments', () => {
  it('a day shows only the date; a moment shows the time', () => {
    const now = new Date(2026, 2, 11, 9, 30)
    expect(result('today', { now })).toBe('3/11/2026')
    expect(result('today + 2 days', { now })).toBe('3/13/2026')
    expect(result('today + 3 hours', { now })).toBe('3/11/2026, 3:00:00 AM')
    expect(result('now', { now })).toBe('3/11/2026, 9:30:00 AM')
  })
})

describe("typing numbers in the user's number format", () => {
  const dotComma = { numberFormat: 'dot_comma' }
  const spaceComma = { numberFormat: 'space_comma' }

  it('reads a decimal comma', () => {
    expect(result('1,5 + 1', dotComma)).toBe('2.5')
    expect(result('2,50 € + 1,25 €', dotComma)).toBe('3.75 EUR')
    expect(result('1,5 km in m', spaceComma)).toBe('1500 m')
    expect(result(',5 * 2', dotComma)).toBe('1')
  })

  it('reads thousands groups', () => {
    expect(result('1.000,50 + 1', dotComma)).toBe('1001.5')
    expect(result('12.345.678,9', dotComma)).toBe('12345678.9')
    expect(result('1 000,5 + 1', spaceComma)).toBe('1001.5')
    expect(result('10% of 1.000', dotComma)).toBe('100')
  })

  it('still reads a decimal dot that is not a thousands group', () => {
    expect(result('1.5 + 1', dotComma)).toBe('2.5')
    expect(result('1.500 + 1', spaceComma)).toBe('2.5')
  })

  it('reads amounts in text the same way', () => {
    expect(results(['Gas 2,50 eur', 'Rent 1.200 eur', 'sum'], dotComma)[2]).toBe('1202.5 EUR')
  })

  it('by default, groups thousands with a comma but reads "2,50" as a decimal', () => {
    expect(result('1,000 + 1')).toBe('1001')
    expect(result('1,5 + 1')).toBe('2.5')
    expect(result('Gas 2,50 eur')).toBe('2.5 EUR')
    expect(result('1,2345')).toBeNull()
  })

  it('dates and hex are unaffected', () => {
    expect(result('11.03.2026', dotComma)).toBe('3/11/2026')
    expect(result('0xFF', dotComma)).toBe('255')
  })
})

describe('durations read as people say them', () => {
  it('computed durations use mixed units', () => {
    expect(result('4 GB / 50 Mbps')).toBe('10 min 40 s')
    expect(result('1 km / 3 m/s')).toBe('5 min 33.33 s')
    expect(result('1000 km / 3 km/h')).toBe('13 days 21 h 20 min')
    expect(result('now - yesterday', { now: new Date(2026, 5, 15, 9, 30) })).toBe(
      '1 day 9 h 30 min',
    )
  })

  it('whole amounts stay in one unit', () => {
    expect(result('100 km / 50 km/h')).toBe('2 h')
    expect(result('500 MB / 10 MB/s')).toBe('50 s')
    expect(result('next week - today')).toBe('1 week')
  })

  it('an explicit conversion shows the unit asked for', () => {
    expect(result('4 GB / 50 Mbps in min')).toBe('10.6666666667 min')
  })
})
