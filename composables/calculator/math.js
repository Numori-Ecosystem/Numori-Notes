// Number formatting and math functions. Amounts are Decimals (see decimal.js).
import { D, ONE, PI } from './decimal'

// Results show at most this many decimal places
const DISPLAY_DECIMALS = 10

// ---- Format result ----
export const formatResult = (value) => {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' && !(value instanceof D)) return String(value)
  const d = value instanceof D ? value : new D(value)
  if (!d.isFinite()) return null

  // Very small numbers in scientific notation rather than rounded to 0
  if (!d.isZero() && d.abs().lt('1e-10')) return d.toExponential()

  const rounded = d.toDecimalPlaces(DISPLAY_DECIMALS, D.ROUND_HALF_UP)
  if (rounded.isZero()) return '0'
  // Very large numbers in scientific notation, like JavaScript does
  if (rounded.abs().gte('1e21')) return rounded.toString()
  return rounded.toFixed()
}

// ---- Constants ----
export const CONSTANT_VALUES = {
  pi: PI,
  π: PI,
  e: ONE.exp(),
  tau: PI.mul(2),
  phi: ONE.plus(new D(5).sqrt()).div(2),
}

// ---- Functions ----

// Factorials beyond this take too long to be worth computing in a note
const MAX_FACTORIAL = 10_000

const factorial = (x) => {
  // Tolerate noise such as a value computed as 2.9999999999999999999999999999999999
  const n = x.toDecimalPlaces(0, D.ROUND_HALF_UP)
  if (n.isNegative() || x.minus(n).abs().gt('1e-20')) {
    throw new Error('Factorial needs a non-negative integer')
  }
  if (n.gt(MAX_FACTORIAL)) throw new Error('Factorial too large')
  let r = ONE
  for (let i = 2; i <= n.toNumber(); i++) r = r.mul(i)
  return r
}

/** Functions that keep the unit or currency of their argument: round($3.456) = $3. */
export const AMOUNT_FUNCTIONS = {
  // Halves round away from zero: round(2.5) = 3, round(-2.5) = -3
  round: (x) => x.toDecimalPlaces(0, D.ROUND_HALF_UP),
  ceil: (x) => x.ceil(),
  floor: (x) => x.floor(),
  abs: (x) => x.abs(),
}

/** Functions of a plain number. */
export const NUMBER_FUNCTIONS = {
  sqrt: (x) => x.sqrt(),
  cbrt: (x) => x.cbrt(),
  log: (x) => D.log10(x),
  ln: (x) => x.ln(),
  fact: factorial,
  arcsin: (x) => x.asin(),
  arccos: (x) => x.acos(),
  arctan: (x) => x.atan(),
  sinh: (x) => x.sinh(),
  cosh: (x) => x.cosh(),
  tanh: (x) => x.tanh(),
}

// π is known to 34 digits, so an argument this close to a multiple of π/2 is
// that multiple: sin(π) is 0, not 1e-34.
const HALF_PI = PI.div(2)
const AT_HALF_PI = { sin: [0, 1, 0, -1], cos: [1, 0, -1, 0], tan: [0, NaN, 0, NaN] }

const exactTrig = (fn, compute) => (x) => {
  const quarters = x.div(HALF_PI)
  const k = quarters.round()
  if (quarters.minus(k).abs().lt('1e-30')) {
    return new D(AT_HALF_PI[fn][k.mod(4).toNumber()])
  }
  return compute(x)
}

/** Trigonometric functions: the argument is in radians, or an angle such as 30°. */
export const TRIG_FUNCTIONS = {
  sin: exactTrig('sin', (x) => x.sin()),
  cos: exactTrig('cos', (x) => x.cos()),
  tan: exactTrig('tan', (x) => x.tan()),
}

/** The real n-th root: root 3 (-27) = -3. Even roots of negative numbers have none. */
export const nthRoot = (x, n) => {
  if (!n.isInteger() || n.lte(0)) return x.pow(ONE.div(n))
  if (n.eq(2)) return x.sqrt()
  if (n.eq(3)) return x.cbrt()
  if (x.isNegative()) {
    return n.mod(2).eq(1) ? x.abs().pow(ONE.div(n)).neg() : new D(NaN)
  }
  return x.pow(ONE.div(n))
}
