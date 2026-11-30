// Math evaluation, functions, percentages, and formatting
import { constants, scales } from './constants'
import { handleUnitExpression } from './units'
import { evaluateArithmetic } from './expression'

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

// ---- Percentages ----
export const handlePercentages = (expr) => {
  let expression = expr

  expression = expression.replace(
    /(\d+(?:\.\d+)?)\s*as\s+a\s*%\s*of\s*(\d+(?:\.\d+)?)/gi,
    (_, x, y) => `((${x} / ${y}) * 100)`,
  )
  expression = expression.replace(
    /(\d+(?:\.\d+)?)\s*as\s+a\s*%\s*on\s*(\d+(?:\.\d+)?)/gi,
    (_, x, y) => `(((${x} - ${y}) / ${y}) * 100)`,
  )
  expression = expression.replace(
    /(\d+(?:\.\d+)?)\s*as\s+a\s*%\s*off\s*(\d+(?:\.\d+)?)/gi,
    (_, x, y) => `(((${y} - ${x}) / ${y}) * 100)`,
  )
  expression = expression.replace(
    /(\d+(?:\.\d+)?)\s*%\s*of\s+what\s+is\s+(\d+(?:\.\d+)?)/gi,
    (_, p, v) => `(${v} / (${p} / 100))`,
  )
  expression = expression.replace(
    /(\d+(?:\.\d+)?)\s*%\s*on\s+what\s+is\s+(\d+(?:\.\d+)?)/gi,
    (_, p, v) => `(${v} / (1 + ${p} / 100))`,
  )
  expression = expression.replace(
    /(\d+(?:\.\d+)?)\s*%\s*off\s+what\s+is\s+(\d+(?:\.\d+)?)/gi,
    (_, p, v) => `(${v} / (1 - ${p} / 100))`,
  )
  expression = expression.replace(
    /(\d+(?:\.\d+)?)\s*%\s*of\s*(\([^)]+\)|\d+(?:\.\d+)?)/g,
    (_, p, v) => `((${p} / 100) * ${v})`,
  )
  expression = expression.replace(
    /(\d+(?:\.\d+)?)\s*%\s*on\s*(\([^)]+\)|\d+(?:\.\d+)?)/g,
    (_, p, v) => `(${v} + (${v} * ${p} / 100))`,
  )
  expression = expression.replace(
    /(\d+(?:\.\d+)?)\s*%\s*off\s*(\([^)]+\)|\d+(?:\.\d+)?)/g,
    (_, p, v) => `(${v} - (${v} * ${p} / 100))`,
  )
  expression = expression.replace(
    /(\([^)]+\)|\d+(?:\.\d+)?)\s*\+\s*(\d+(?:\.\d+)?)\s*%(?!\s*\^)/g,
    (_, b, p) => `(${b} + (${b} * ${p} / 100))`,
  )
  expression = expression.replace(
    /(\([^)]+\)|\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*%(?!\s*\^)/g,
    (_, b, p) => `(${b} - (${b} * ${p} / 100))`,
  )
  expression = expression.replace(
    /(\([^)]+\)|\d+(?:\.\d+)?)\s*\*\s*(\d+(?:\.\d+)?)\s*%(?!\s*\^)/g,
    (_, b, p) => `(${b} * ${p} / 100)`,
  )
  expression = expression.replace(
    /(\([^)]+\)|\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*%(?!\s*\^)/g,
    (_, b, p) => `(${b} / (${p} / 100))`,
  )

  return expression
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

const ONE_ARG_FUNCTIONS = {
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  log: Math.log10,
  ln: Math.log,
  fact: factorial,
  round: Math.round,
  ceil: Math.ceil,
  floor: Math.floor,
  arcsin: Math.asin,
  arccos: Math.acos,
  arctan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
}

const TRIG_FUNCTIONS = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
}

const FUNCTION_NAMES = [...Object.keys(ONE_ARG_FUNCTIONS), ...Object.keys(TRIG_FUNCTIONS)]

// "sqrt(", "root 3 (", "log 2 (". Groups: 1 root|log, 2 its base, 3 other name.
// May follow a digit, so "2sqrt(4)" is 2 × sqrt(4).
const CALL_RE = new RegExp(
  String.raw`(?<![a-z_])(?:(root|log)\s+(\d+(?:\.\d+)?)|(${FUNCTION_NAMES.join('|')}))\s*\(`,
  'gi',
)

/** Index of the ")" matching the "(" at openIdx, or -1. */
const findClosingParen = (s, openIdx) => {
  let depth = 0
  for (let i = openIdx; i < s.length; i++) {
    if (s[i] === '(') depth++
    else if (s[i] === ')' && --depth === 0) return i
  }
  return -1
}

const evaluateCall = (name, base, arg, ctx) => {
  const fn = name.toLowerCase()

  // round(1 month in days): the argument is a unit conversion
  if ((fn === 'round' || fn === 'ceil' || fn === 'floor') && /\b(?:in|to|as)\b/i.test(arg)) {
    try {
      const unitResult = handleUnitExpression(arg.trim(), ctx)
      if (unitResult.isConverted || unitResult.hasUnit) {
        return ONE_ARG_FUNCTIONS[fn](unitResult.value)
      }
    } catch (_e) {
      /* fall through to plain evaluation */
    }
  }

  if (base !== undefined) {
    const value = evaluateMath(arg, ctx)
    const n = parseFloat(base)
    return fn === 'root' ? Math.pow(value, 1 / n) : Math.log(value) / Math.log(n)
  }

  const trig = TRIG_FUNCTIONS[fn]
  if (trig) {
    const hasDeg = arg.includes('°')
    const value = evaluateMath(arg.replace(/°/g, ''), ctx)
    return trig(hasDeg ? (value * Math.PI) / 180 : value)
  }

  return ONE_ARG_FUNCTIONS[fn](evaluateMath(arg, ctx))
}

/**
 * Replace every function call in the expression with its value.
 * Calls are resolved innermost first, so arguments may contain parentheses,
 * other calls, units, percentages and word operators: "sqrt(abs(-16))",
 * "sqrt((2 + 2) * 4)", "round(1 month in days)".
 */
export const handleFunctions = (expr, ctx) => {
  let expression = expr
  for (;;) {
    // The rightmost call can't contain another call, so it's safe to resolve.
    let last = null
    CALL_RE.lastIndex = 0
    for (let m = CALL_RE.exec(expression); m; m = CALL_RE.exec(expression)) last = m
    if (!last) return expression

    const openIdx = last.index + last[0].length - 1
    const closeIdx = findClosingParen(expression, openIdx)
    if (closeIdx === -1) throw new Error('Missing ")"')

    const name = last[1] ?? last[3]
    const value = evaluateCall(name, last[2], expression.slice(openIdx + 1, closeIdx), ctx)
    if (!isFinite(value)) throw new Error('Invalid result')
    // Parenthesised so "2sqrt(4)" becomes 2 × 2 and "-sin(x)^2" keeps its sign.
    expression = `${expression.slice(0, last.index)}(${value})${expression.slice(closeIdx + 1)}`
  }
}

// ---- Main math evaluator ----

// "e" in "1e-5" / "2.5e+3" is an exponent marker, not Euler's number.
const isExponentMarker = (s, idx) =>
  /[\d.]/.test(s[idx - 1] ?? '') && /^[+-]?\d/.test(s.slice(idx + 1))

const replaceVariables = (expression, ctx) => {
  let result = expression
  for (const [varName, value] of Object.entries(ctx.variables)) {
    const regex = new RegExp(`\\b${varName}\\b`, 'gi')
    if (typeof value === 'string') {
      // Percentage variables ("5%") are substituted verbatim
      if (value.endsWith('%')) result = result.replace(regex, value)
    } else if (typeof value === 'object') {
      result = result.replace(regex, `(${value.value})`)
    } else {
      result = result.replace(regex, `(${value})`)
    }
  }
  return result
}

export const evaluateMath = (expr, ctx) => {
  // M (million) is case-sensitive, so resolve it before lowercasing: "2M" but not "2 m"
  let expression = handleFunctions(expr, ctx)
    .replace(/(\d+(?:\.\d+)?)\s*M\b/g, (_, num) => `(${parseFloat(num) * 1e6})`)
    .toLowerCase()

  expression = expression
    .replace(/\bplus\b/g, '+')
    .replace(/\band\b/g, '+')
    .replace(/\bwith\b/g, '+')
    .replace(/\bminus\b/g, '-')
    .replace(/\bsubtract\b/g, '-')
    .replace(/\bwithout\b/g, '-')
    .replace(/\btimes\b/g, '*')
    .replace(/\bmultiplied\s+by\b/g, '*')
    .replace(/\bmul\b/g, '*')
    .replace(/\bdivide\s+by\b/g, '/')
    .replace(/\bdivide\b/g, '/')
    .replace(/\bmod\b/g, '⊘')
    .replace(/\bxor\b/g, '⊕')

  // Replace constants
  expression = expression.replace(/\bpi\b/g, `(${constants.pi})`)
  expression = expression.replace(/(?<![a-z])e(?![a-z0-9])/g, (m, offset, s) =>
    isExponentMarker(s, offset) ? m : `(${constants.e})`,
  )
  expression = expression.replace(/\btau\b/g, `(${constants.tau})`)
  expression = expression.replace(/\bphi\b/g, `(${constants.phi})`)

  if (expression.includes('prev') && ctx.previousResult !== null) {
    expression = expression.replace(/\bprev\b/g, `(${ctx.previousResult})`)
  }

  expression = replaceVariables(expression, ctx)

  // Handle scales (word form)
  expression = expression.replace(
    /(\d+(?:\.\d+)?)\s*(thousand|thousands|million|millions|billion|billions|trillion|trillions)\b/g,
    (_, num, scale) => `(${parseFloat(num) * scales[scale]})`,
  )

  // Handle k scale (case-insensitive since expression is lowered)
  expression = expression.replace(/(\d+(?:\.\d+)?)\s*k\b/g, (_, num) => {
    return `(${parseFloat(num) * 1e3})`
  })

  // Handle percentages
  expression = handlePercentages(expression)

  // Convert remaining standalone percentages to decimals
  expression = expression.replace(/(\d+(?:\.\d+)?)\s*%/g, (_, num) => `(${num} / 100)`)

  // Implicit multiplication
  expression = expression.replace(/(\d)\s*\(/g, '$1*(')
  expression = expression.replace(/\)\s*\(/g, ')*(')

  // ^ → ** for exponentiation, ⊕ → ^ for XOR, ⊘ → % for modulo
  expression = expression.replace(/\^/g, '**')
  expression = expression.replace(/⊕/g, '^')
  expression = expression.replace(/⊘/g, '%')

  // Space-separated digit groups ("1 000 000") form one number. Other numbers
  // separated only by spaces ("2 3") are an error.
  const cleanExpr = expression.replace(/(?<=\d)\s+(?=\d{3}(?!\d))/g, '')
  try {
    const result = evaluateArithmetic(cleanExpr)
    if (!isFinite(result)) throw new Error('Invalid result')
    return result
  } catch {
    throw new Error('Invalid expression')
  }
}
