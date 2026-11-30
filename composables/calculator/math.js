// Number formatting and math functions
import { constants } from './constants'

// ---- Format result ----
export const formatResult = (value) => {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number') return String(value)
  if (!isFinite(value)) return null

  // Handle very small numbers
  if (Math.abs(value) < 1e-10 && value !== 0) return value.toExponential()

  // Round to avoid floating point artifacts
  const rounded = Math.round(value * 1e10) / 1e10

  if (Number.isInteger(rounded)) return rounded.toString()

  // Format with reasonable decimal places
  const str = rounded.toString()
  if (str.includes('e')) return str

  // Limit to 10 decimal places
  const fixed = rounded.toFixed(10).replace(/0+$/, '').replace(/\.$/, '')
  return fixed
}

// ---- Constants ----
export const CONSTANT_VALUES = {
  pi: constants.pi,
  π: constants.pi,
  e: constants.e,
  tau: constants.tau,
  phi: constants.phi,
}

// ---- Functions ----

// The largest n whose factorial is a finite double.
const MAX_FACTORIAL = 170

const factorial = (x) => {
  // Tolerate float noise such as 0.1 * 30 = 3.0000000000000004
  const n = Math.round(x)
  if (n < 0 || Math.abs(x - n) > 1e-9) throw new Error('Factorial needs a non-negative integer')
  // Larger inputs overflow to Infinity; bail out before looping up to n.
  if (n > MAX_FACTORIAL) return Infinity
  let r = 1
  for (let i = 2; i <= n; i++) r *= i
  return r
}

/** Functions that keep the unit or currency of their argument: round($3.456) = $3. */
export const AMOUNT_FUNCTIONS = {
  round: Math.round,
  ceil: Math.ceil,
  floor: Math.floor,
  abs: Math.abs,
}

/** Functions of a plain number. */
export const NUMBER_FUNCTIONS = {
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  log: Math.log10,
  ln: Math.log,
  fact: factorial,
  arcsin: Math.asin,
  arccos: Math.acos,
  arctan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
}

/** Trigonometric functions: the argument is in radians, or an angle such as 30°. */
export const TRIG_FUNCTIONS = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
}
