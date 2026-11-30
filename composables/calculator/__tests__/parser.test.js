import { describe, it, expect } from 'vitest'
import { createContext } from '../context'
import { evaluate } from '../evaluate'
import { tokenize } from '../lexer'
import { parse } from '../parser'
import { displayValue } from '../values'

// Evaluate one expression to its amount, as a JavaScript number
const ev = (input) => {
  const ctx = createContext()
  return evaluate(parse(tokenize(input), ctx), ctx).v.toNumber()
}
// Evaluate one expression to its display text
const show = (input) => {
  const ctx = createContext()
  return displayValue(evaluate(parse(tokenize(input), ctx), ctx))
}

describe('numbers', () => {
  it('decimal, fractional and exponent forms', () => {
    expect(ev('42')).toBe(42)
    expect(ev('3.5')).toBe(3.5)
    expect(ev('.5')).toBe(0.5)
    expect(ev('5.')).toBe(5)
    expect(ev('1e3')).toBe(1000)
    expect(ev('1.5e-3')).toBe(0.0015)
    expect(ev('2E+2')).toBe(200)
  })

  it('hex, binary and octal literals', () => {
    expect(ev('0xff')).toBe(255)
    expect(ev('0XFF')).toBe(255)
    expect(ev('0b101')).toBe(5)
    expect(ev('0o17')).toBe(15)
  })

  it('treats a leading zero as decimal, not legacy octal', () => {
    expect(ev('010')).toBe(10)
    expect(ev('010+1')).toBe(11)
  })

  it('accepts _ digit separators', () => {
    expect(ev('1_000_000')).toBe(1_000_000)
    expect(ev('0xff_ff')).toBe(0xffff)
  })
})

describe('operators', () => {
  it('follows standard precedence', () => {
    expect(ev('2+3*4')).toBe(14)
    expect(ev('(2+3)*4')).toBe(20)
    expect(ev('10-4-3')).toBe(3)
    expect(ev('100/10/2')).toBe(5)
    expect(ev('17 mod 5')).toBe(2)
  })

  it('exponentiation is right-associative and binds tighter than unary minus', () => {
    expect(ev('2^3^2')).toBe(512)
    expect(ev('2**3')).toBe(8)
    expect(ev('-2^2')).toBe(-4)
    expect(ev('(-2)^2')).toBe(4)
    expect(ev('2^-1')).toBe(0.5)
  })

  it('unary operators', () => {
    expect(ev('-5+3')).toBe(-2)
    expect(ev('--5')).toBe(5)
    expect(ev('+5')).toBe(5)
    expect(ev('~5')).toBe(-6)
  })

  it('bitwise operators with JavaScript precedence', () => {
    expect(ev('12&10')).toBe(8)
    expect(ev('12|10')).toBe(14)
    expect(ev('12 xor 10')).toBe(6)
    expect(ev('1<<4')).toBe(16)
    expect(ev('-16>>2')).toBe(-4)
    expect(ev('-16>>>28')).toBe(15)
    expect(ev('1|2&3')).toBe(1 | (2 & 3))
    expect(ev('1+1<<2')).toBe(8)
  })

  it('word operators only act between operands', () => {
    expect(ev('5 plus 3 times 2')).toBe(11)
    expect(ev('10 divide by 4')).toBe(2.5)
    expect(ev('8 multiplied by 2')).toBe(16)
    expect(() => ev('and 5')).toThrow()
  })

  it('returns non-finite results for the caller to reject', () => {
    expect(ev('1/0')).toBe(Infinity)
    expect(ev('0/0')).toBeNaN()
  })
})

describe('rejects anything that is not an expression', () => {
  const rejects = [
    '',
    'x',
    'globalThis',
    'Math.max(1,2)',
    "'a'",
    '"a"',
    '`a`',
    '[].at',
    '[].at.constructor("alert(1)")``',
    '(()=>1)()',
    '1,2345',
    '1.2.3',
    '0x',
    '(1',
    '1)',
    '1+',
    '*1',
    '1 2',
    '3>2',
    '1==1',
  ]
  for (const input of rejects) {
    it(JSON.stringify(input), () => {
      expect(() => ev(input)).toThrow()
    })
  }

  it('limits nesting depth instead of overflowing the stack', () => {
    const deep = '('.repeat(5000) + '1' + ')'.repeat(5000)
    expect(() => ev(deep)).toThrow()
    expect(ev('('.repeat(50) + '1' + ')'.repeat(50))).toBe(1)
  })

  it('limits input length', () => {
    expect(() => ev('1+'.repeat(10_000) + '1')).toThrow()
  })
})

describe('typed values', () => {
  it('keeps units and currencies', () => {
    expect(show('5 km + 500 m')).toBe('5.5 km')
    expect(show('$10 * 3')).toBe('30 USD')
    expect(show('100 + 20%')).toBe('120')
    expect(show('5%')).toBe('5%')
  })

  it('combines units dimensionally', () => {
    expect(show('5 m * 3 m')).toBe('15 sq m')
    expect(show('(5 m)^2')).toBe('25 sq m')
    expect(show('100 km / 2 h')).toBe('50 km/h')
    expect(show('100 km / 50 km/h')).toBe('2 h')
    expect(show('100 km / 8 l')).toBe('12.5 kpl')
    expect(show('8 l / 100 km')).toBe('8 l/100km')
    expect(show('100 km * 8 l/100km')).toBe('8 l')
    expect(show('1 h / 30 min')).toBe('2')
    expect(show('$50 / $10')).toBe('5')
  })

  it('rejects combinations without a meaning', () => {
    expect(() => ev('5 km + 3 kg')).toThrow()
    expect(() => ev('5 km + $3')).toThrow()
    expect(() => ev('$5 * $5')).toThrow()
    expect(() => ev('5 kg * 3 s')).toThrow()
    expect(() => ev('5 km in EUR')).toThrow()
  })

  it('converts plain numbers to a target', () => {
    // Plain numbers are in the default currency, USD unless set
    expect(show('100 in EUR')).toBe('87 EUR')
    // A bare number converted to a length is in inches
    expect(show('5 in m')).toBe('0.127 m')
  })
})

describe('exact decimal arithmetic', () => {
  it('decimal input stays exact', () => {
    expect(show('0.1 + 0.2')).toBe('0.3')
    expect(show('0.1 + 0.2 - 0.3')).toBe('0')
    expect(show('1.1 * 1.1')).toBe('1.21')
  })

  it('large amounts keep their cents', () => {
    expect(show('$1000000000000.10 + $0.20')).toBe('1000000000000.3 USD')
    expect(show('9007199254740993 + 0')).toBe('9007199254740993')
  })

  it('unit conversions use exact definitions', () => {
    expect(show('1 gal in l')).toBe('3.785411784 l')
    expect(show('1 lb in kg')).toBe('0.45359237 kg')
    expect(show('1 mile in ft')).toBe('5280 ft')
    expect(show('36 km/h in m/s')).toBe('10 m/s')
  })
})
