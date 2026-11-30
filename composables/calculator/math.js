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
  // Halves round up, like Math.round: round(2.5) = 3, round(-2.5) = -2
  round: (x) => x.toDecimalPlaces(0, D.ROUND_HALF_CEIL),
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

/** Trigonometric functions: the argument is in radians, or an angle such as 30°. */
export const TRIG_FUNCTIONS = {
  sin: (x) => x.sin(),
  cos: (x) => x.cos(),
  tan: (x) => x.tan(),
}
