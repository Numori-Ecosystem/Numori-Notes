import { describe, it, expect } from 'vitest'
import { evaluateArithmetic, ExpressionError } from '../expression'

const ev = evaluateArithmetic

describe('evaluateArithmetic: numbers', () => {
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

describe('evaluateArithmetic: operators', () => {
  it('follows standard precedence', () => {
    expect(ev('2+3*4')).toBe(14)
    expect(ev('(2+3)*4')).toBe(20)
    expect(ev('10-4-3')).toBe(3)
    expect(ev('100/10/2')).toBe(5)
    expect(ev('17%5')).toBe(2)
  })

  it('exponentiation is right-associative and binds tighter than unary minus', () => {
    expect(ev('2**3**2')).toBe(512)
    expect(ev('-2**2')).toBe(-4)
    expect(ev('(-2)**2')).toBe(4)
    expect(ev('2**-1')).toBe(0.5)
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
    expect(ev('12^10')).toBe(6)
    expect(ev('1<<4')).toBe(16)
    expect(ev('-16>>2')).toBe(-4)
    expect(ev('-16>>>28')).toBe(15)
    expect(ev('1|2&3')).toBe(1 | (2 & 3))
    expect(ev('1+1<<2')).toBe(8)
  })

  it('returns non-finite results for the caller to reject', () => {
    expect(ev('1/0')).toBe(Infinity)
    expect(ev('0/0')).toBeNaN()
  })
})

describe('evaluateArithmetic: rejects anything that is not arithmetic', () => {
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
    '1,2',
    '2e',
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
      expect(() => ev(input)).toThrow(ExpressionError)
    })
  }

  it('limits nesting depth instead of overflowing the stack', () => {
    const deep = '('.repeat(5000) + '1' + ')'.repeat(5000)
    expect(() => ev(deep)).toThrow(ExpressionError)
    expect(ev('('.repeat(50) + '1' + ')'.repeat(50))).toBe(1)
  })

  it('limits input length', () => {
    expect(() => ev('1+'.repeat(10_000) + '1')).toThrow(ExpressionError)
  })
})
