// Decimal arithmetic for the engine.
//
// All amounts are decimal.js values with 34 significant digits (the precision
// of IEEE 754 decimal128). Decimal inputs stay exact: 0.1 + 0.2 is 0.3, and
// $1,000,000,000,000.10 + $0.20 is exactly $1,000,000,000,000.30, which
// binary floating point can't represent.
import Decimal from 'decimal.js'

// modulo: floored, like Excel's MOD and Python's %: -7 mod 3 = 2, 7 mod -3 = -2
export const D = Decimal.clone({
  precision: 34,
  rounding: Decimal.ROUND_HALF_EVEN,
  modulo: Decimal.ROUND_FLOOR,
})

export const ZERO = new D(0)
export const ONE = new D(1)
export const HUNDRED = new D(100)
export const PI = D.acos(-1)

/**
 * A Decimal from a number, a decimal string, or an exact fraction written as
 * "a/b" ("1000/3600", "pi/180").
 */
export const toDecimal = (x) => {
  if (x instanceof D) return x
  if (typeof x === 'string' && x.includes('/')) {
    const [a, b] = x.split('/').map((part) => (part.trim() === 'pi' ? PI : new D(part.trim())))
    return a.div(b)
  }
  return new D(x)
}
