// Evaluator: syntax tree → typed value (see values.js).
//
// Units, currencies, percentages and dates keep their meaning through every
// operation, so "5 km + 500 m", "€10 + $5", "100 + 20%" and "today + 3 days"
// need no special cases. Anything without a sensible meaning ("5 km + $3",
// "€5 × €5") is an error, and the line gets no result.
//
// Amounts are Decimals (decimal.js), so decimal input is exact.
import { getVariable } from './context'
import { convertCurrency } from './currency'
import { addCalendarDays, addCalendarMonths, getDateFromKeyword, secondsBetween } from './datetime'
import { D, HUNDRED, ONE, ZERO } from './decimal'
import {
  AMOUNT_FUNCTIONS,
  CONSTANT_VALUES,
  NUMBER_FUNCTIONS,
  TRIG_FUNCTIONS,
  nthRoot,
} from './math'
import {
  combineDims,
  convertAmount,
  derivedUnit,
  dimsKey,
  lookupUnit,
  powDims,
  unitSi,
} from './units'
import { UnknownNameError, ValueError, date, money, num, pct, qty, withAmount } from './values'
import { aggregate } from './aggregation'

const fail = (message) => {
  throw new ValueError(message)
}

const RADIAN = lookupUnit('rad')
const SECOND = lookupUnit('s')
const DAY = lookupUnit('day')

// 1 ± p%
const percentFactor = (rel, p) => {
  const fraction = p.div(HUNDRED)
  if (rel === 'of') return fraction
  return rel === 'on' ? ONE.plus(fraction) : ONE.minus(fraction)
}

/**
 * Evaluate a syntax tree.
 *
 * @param {object} node from parse()
 * @param {object} ctx evaluation context (context.js)
 * @param {{ index: number, lines: object[], values: object[] }} [env]
 *   the note so far, for sum/sub/average
 */
export const evaluate = (node, ctx, env) => new Evaluator(ctx, env).eval(node)

class Evaluator {
  constructor(ctx, env) {
    this.ctx = ctx
    this.env = env
  }

  eval(node) {
    switch (node.t) {
      case 'num':
        return num(node.value)
      case 'group':
        return this.eval(node.node)
      case 'withUnit':
        return this.withUnit(this.eval(node.node), node.unit, node.name)
      case 'withCurrency': {
        const value = this.eval(node.node)
        if (value.k !== 'num') fail('A currency needs a plain amount')
        return money(value.v, node.code)
      }
      case 'percent': {
        const value = this.eval(node.node)
        if (value.k !== 'num') fail('A percentage needs a plain number')
        return pct(value.v)
      }
      case 'compound':
        return this.compound(node.parts.map((p) => this.eval(p)))
      case 'unary':
        return this.unary(node.op, this.eval(node.node))
      case 'binary':
        return this.binary(node.op, this.eval(node.left), this.eval(node.right))
      case 'percentOf':
        return this.percentOf(node.rel, this.eval(node.percent), this.eval(node.right))
      case 'percentWhole':
        return this.percentWhole(node.rel, this.eval(node.percent), this.eval(node.right))
      case 'asPercent':
        return this.asPercent(node.rel, this.eval(node.left), this.eval(node.right))
      case 'convert':
        return this.convert(this.eval(node.node), node.target)
      case 'call':
        return this.call(node, this.eval(node.arg))
      case 'ident':
        return this.ident(node.name)
      case 'date': {
        // "now" is a moment (and a live clock); "today", "next week"… are days
        const live = node.keyword === 'now' || node.keyword === 'time'
        const ms = getDateFromKeyword(node.keyword, this.ctx.now)
        return date(ms, live ? { live } : { dateOnly: true })
      }
      case 'dateLiteral':
        return date(dateFromParts(node, this.ctx), { dateOnly: true })
      case 'aggregate':
        if (!this.env) fail('Nothing to aggregate')
        return aggregate(node.op, this.env, this.ctx, node.filter)
      default:
        return fail(`Unknown node ${node.t}`)
    }
  }

  // ---- Identifiers ----

  ident(name) {
    const variable = getVariable(this.ctx, name)
    if (variable !== undefined) return variable
    const lower = name.toLowerCase()
    if (lower === 'prev') {
      if (!this.ctx.previousResult) fail('No previous result')
      return this.ctx.previousResult
    }
    if (lower in CONSTANT_VALUES) return num(CONSTANT_VALUES[lower])
    throw new UnknownNameError(name)
  }

  // ---- Units ----

  withUnit(value, unit, name) {
    if (value.k !== 'num') fail('A unit needs a plain amount')
    return qty(value.v, unit, name)
  }

  toUnit(value, unit) {
    return convertAmount(value.v, value.u, unit, this.ctx)
  }

  // "1 meter 20 cm" → in the smallest unit written: 120 cm
  compound(parts) {
    const smallest = parts.reduce((a, b) =>
      unitSi(b.u, this.ctx).lt(unitSi(a.u, this.ctx)) ? b : a,
    )
    const total = parts.reduce((sum, p) => sum.plus(this.toUnit(p, smallest.u)), ZERO)
    return qty(total, smallest.u, smallest.name)
  }

  // ---- Operators ----

  unary(op, value) {
    if (op === '+') return value
    if (op === '~') {
      if (value.k !== 'num') fail('~ needs a plain number')
      return num(new D(~value.v.toNumber()))
    }
    if (value.k === 'date') fail('Cannot negate a date')
    return withAmount(value, value.v.neg())
  }

  binary(op, a, b) {
    switch (op) {
      case '+':
        return this.add(a, b, 1)
      case '-':
        return this.add(a, b, -1)
      case '*':
        return this.multiply(a, b)
      case '/':
        return this.divide(a, b)
      case 'mod':
        if (b.k !== 'num' || a.k === 'date') fail('mod needs a plain divisor')
        return withAmount(a, a.v.mod(b.v))
      case '^':
        return this.power(a, b)
      default:
        return this.bitwise(op, a, b)
    }
  }

  // Bitwise operators work on 32-bit integers, as in JavaScript
  bitwise(op, a, b) {
    if (a.k !== 'num' || b.k !== 'num') fail(`${op} needs plain numbers`)
    const x = a.v.toNumber()
    const y = b.v.toNumber()
    const ops = {
      '|': () => x | y,
      '&': () => x & y,
      xor: () => x ^ y,
      '<<': () => x << y,
      '>>': () => x >> y,
      '>>>': () => x >>> y,
    }
    return num(new D(ops[op]()))
  }

  // A percentage used as an ordinary number is its fraction: 5% → 0.05
  fraction(value) {
    return value.k === 'pct' ? num(value.v.div(HUNDRED)) : value
  }

  add(a, b, sign) {
    if (a.k === 'date' || b.k === 'date') return this.addDate(a, b, sign)
    const plusMinus = (x, y) => (sign > 0 ? x.plus(y) : x.minus(y))

    // "100 + 20%" → 120, "$50 - 10%" → $45
    if (b.k === 'pct' && a.k !== 'pct') {
      return withAmount(a, a.v.mul(plusMinus(ONE, b.v.div(HUNDRED))))
    }
    if (a.k === 'pct' && b.k === 'pct') return pct(plusMinus(a.v, b.v))
    a = this.fraction(a)

    if (a.k === 'num' && b.k === 'num') return num(plusMinus(a.v, b.v))
    // A plain number takes the unit or currency of the other side
    if (b.k === 'num') return withAmount(a, plusMinus(a.v, b.v))
    if (a.k === 'num') return withAmount(b, plusMinus(a.v, b.v))

    if (a.k === 'money' && b.k === 'money') {
      return money(plusMinus(a.v, convertCurrency(b.v, b.cur, a.cur, this.ctx.rates)), a.cur)
    }
    if (a.k === 'qty' && b.k === 'qty') {
      if (a.u.cat === 'temperature' && a.u.temp !== b.u.temp) {
        fail('Cannot add temperatures in different units')
      }
      return withAmount(a, plusMinus(a.v, this.toUnit(b, a.u)))
    }
    return fail('Cannot add these values')
  }

  addDate(a, b, sign) {
    // date − date → how long between them
    if (a.k === 'date' && b.k === 'date') {
      if (sign > 0) fail('Cannot add two dates')
      return durationOf(new D(secondsBetween(a.ms, b.ms)))
    }
    const [when, period] = a.k === 'date' ? [a, b] : [b, a]
    if (b.k === 'date' && sign < 0) fail('Cannot subtract a date')
    if (period.k !== 'qty' || period.u.cat !== 'time') fail('Add a duration to a date')

    // Months, years, weeks and days follow the calendar: "today + 1 month" is the
    // same day next month, "today + 1 day" is tomorrow even across a daylight
    // saving change. Hours and smaller units are elapsed time.
    const unit = period.u.key.toLowerCase()
    const months = unit.startsWith('month')
      ? period.v
      : unit.startsWith('year')
        ? period.v.mul(12)
        : null
    // A day plus whole days is still a day; anything else is a moment
    if (months !== null && months.isInteger()) {
      return date(addCalendarMonths(when.ms, sign * months.toNumber()), dayOf(when))
    }
    if (unit.startsWith('day') || unit.startsWith('week')) {
      const days = this.toUnit(period, DAY)
      return date(
        addCalendarDays(when.ms, sign * days.toNumber()),
        days.isInteger() ? dayOf(when) : {},
      )
    }
    const ms = this.toUnit(period, SECOND).mul(1000).toNumber()
    return date(when.ms + sign * ms)
  }

  multiply(a, b) {
    if (a.k === 'date' || b.k === 'date') fail('Cannot multiply a date')
    // "100 * 5%" → 5
    if (b.k === 'pct' && a.k !== 'pct') return withAmount(a, a.v.mul(b.v).div(HUNDRED))
    if (a.k === 'pct' && b.k !== 'pct') return withAmount(b, a.v.mul(b.v).div(HUNDRED))
    if (a.k === 'pct' && b.k === 'pct') return pct(a.v.mul(b.v).div(HUNDRED))

    if (a.k === 'num') return withAmount(b, a.v.mul(b.v))
    if (b.k === 'num') return withAmount(a, a.v.mul(b.v))
    if (a.k === 'qty' && b.k === 'qty') return this.combineUnits(a, b, 1)
    return fail('Cannot multiply these values')
  }

  divide(a, b) {
    if (a.k === 'date' || b.k === 'date') fail('Cannot divide a date')
    if (b.k === 'pct') {
      if (a.k === 'pct') return num(a.v.div(b.v))
      return withAmount(a, a.v.div(b.v.div(HUNDRED)))
    }
    if (b.k === 'num') return withAmount(a, a.v.div(b.v))
    if (a.k === 'num' || a.k === 'pct') fail('Cannot divide a number by a unit or currency')

    if (a.k === 'money' && b.k === 'money') {
      return num(a.v.div(convertCurrency(b.v, b.cur, a.cur, this.ctx.rates)))
    }
    if (a.k === 'qty' && b.k === 'qty') {
      // Same kind: a ratio. "1 h / 30 min" = 2
      if (dimsKey(a.u.dims) === dimsKey(b.u.dims) && a.u.cat === b.u.cat) {
        return num(a.v.div(this.toUnit(b, a.u)))
      }
      // distance ÷ litres-per-100km: use km per litre
      if (a.u.cat === 'length' && b.u.cat === 'fueleconomy' && dimsKey(b.u.dims) === 'L2') {
        const kpl = lookupUnit('kpl')
        return this.combineUnits(a, qty(this.toUnit(b, kpl), kpl), -1)
      }
      return this.combineUnits(a, b, -1)
    }
    return fail('Cannot divide these values')
  }

  // Product (sign 1) or quotient (sign -1) of two quantities: m × m = sq m,
  // km ÷ h = km/h, miles ÷ mpg = gal
  combineUnits(a, b, sign) {
    if (a.u.cat === 'temperature' || b.u.cat === 'temperature') {
      fail('Cannot multiply or divide temperatures')
    }
    const dims = combineDims(a.u.dims, b.u.dims, sign)
    const aSi = unitSi(a.u, this.ctx)
    const bSi = unitSi(b.u, this.ctx)
    const si = sign > 0 ? aSi.mul(bSi) : aSi.div(bSi)
    const amount = sign > 0 ? a.v.mul(b.v) : a.v.div(b.v)
    if (dimsKey(dims) === '') return num(amount.mul(si))
    const fuel = sign < 0 && a.u.cat === 'volume' && b.u.cat === 'length'
    const derived = derivedUnit(dims, si, { fuel, operands: [a.u, b.u], amount })
    if (!derived) fail('These units do not combine into a known quantity')
    // A computed duration reads as "1 h 40 min" rather than "100 min"
    const result = qty(amount.mul(derived.scale), derived.unit)
    return derived.unit.cat === 'time' ? { ...result, mixed: true } : result
  }

  power(a, b) {
    b = this.fraction(b)
    if (b.k !== 'num') fail('The exponent must be a plain number')
    a = this.fraction(a)
    if (a.k === 'num') return num(a.v.pow(b.v))
    // (5 m)^2 = 25 sq m
    if (a.k === 'qty' && b.v.isInteger() && !b.v.isZero() && a.u.cat !== 'temperature') {
      const n = b.v.toNumber()
      const derived = derivedUnit(powDims(a.u.dims, n), unitSi(a.u, this.ctx).pow(n), {
        operands: [a.u],
      })
      if (derived) return qty(a.v.pow(n).mul(derived.scale), derived.unit)
    }
    return fail('Cannot raise this value to a power')
  }

  // ---- Percentages ----

  // "5% of 30" = 1.5, "5% on 30" = 31.5, "5% off 30" = 28.5
  percentOf(rel, p, whole) {
    if (p.k !== 'pct') fail(`"${rel}" needs a percentage before it`)
    if (whole.k === 'date' || whole.k === 'pct') fail('Not an amount')
    return withAmount(whole, whole.v.mul(percentFactor(rel, p.v)))
  }

  // "5% of what is 6" = 120, "5% on what is 6" ≈ 5.71, "5% off what is 6" ≈ 6.32
  percentWhole(rel, p, part) {
    if (p.k !== 'pct') fail(`"${rel}" needs a percentage before it`)
    if (part.k === 'date' || part.k === 'pct') fail('Not an amount')
    return withAmount(part, part.v.div(percentFactor(rel, p.v)))
  }

  // "50 as a % of 100" = 50, "70 as a % on 20" = 250, "20 as a % off 70" ≈ 71.43
  asPercent(rel, a, b) {
    const ratio = this.divide(a, b)
    if (ratio.k !== 'num') fail('Compare values of the same kind')
    const r = ratio.v
    if (rel === 'of') return num(r.mul(HUNDRED))
    return num((rel === 'on' ? r.minus(ONE) : ONE.minus(r)).mul(HUNDRED))
  }

  // ---- Conversion ----

  convert(value, target) {
    if (target.kind === 'format') return this.format(value, target.format)

    if (target.kind === 'currency') {
      if (value.k === 'money') {
        return money(convertCurrency(value.v, value.cur, target.code, this.ctx.rates), target.code)
      }
      // A plain number is in the user's default currency: "100 in EUR"
      if (value.k === 'num') {
        const from = this.ctx.defaultCurrency
        if (!this.ctx.rates[from]) return money(value.v, target.code)
        return money(convertCurrency(value.v, from, target.code, this.ctx.rates), target.code)
      }
      return fail('Only money converts to a currency')
    }

    // A new qty: an explicit target shows that unit, not a mixed duration
    if (value.k === 'qty') return qty(this.toUnit(value, target.unit), target.unit, target.name)
    if (value.k === 'num') return qty(value.v, target.unit, target.name)
    return fail('Only quantities convert to a unit')
  }

  format(value, format) {
    if (value.k === 'date') fail('Cannot format a date as a number')
    const v = value.v
    if (format === 'sci') return num(v, v.toExponential())
    const int = v.toDecimalPlaces(0, D.ROUND_HALF_CEIL)
    const based = { hex: 'toHexadecimal', bin: 'toBinary', oct: 'toOctal' }[format]
    // decimal.js writes "0xff"; show "0xFF", and the sign before the prefix
    const text = int.abs()[based]()
    const shown = format === 'hex' ? `0x${text.slice(2).toUpperCase()}` : text
    return num(v, `${int.isNegative() && !int.isZero() ? '-' : ''}${shown}`)
  }

  // ---- Functions ----

  call(node, arg) {
    const { fn } = node
    if (fn === 'fromunix') {
      if (arg.k !== 'num') fail('fromunix needs a timestamp in seconds')
      return date(arg.v.mul(1000).toNumber())
    }
    if (fn in AMOUNT_FUNCTIONS) {
      if (arg.k === 'date') fail('Not an amount')
      return withAmount(arg, AMOUNT_FUNCTIONS[fn](arg.v))
    }
    if (fn in TRIG_FUNCTIONS) {
      const radians =
        arg.k === 'qty' && arg.u.cat === 'angular' ? this.toUnit(arg, RADIAN) : this.plain(arg)
      return num(TRIG_FUNCTIONS[fn](radians))
    }
    const x = this.plain(arg)
    if (fn === 'root') return num(nthRoot(x, node.base))
    if (fn === 'logBase') {
      if (node.base.lte(0) || node.base.eq(1)) fail('A logarithm base must be positive and not 1')
      return num(x.ln().div(node.base.ln()))
    }
    return num(NUMBER_FUNCTIONS[fn](x))
  }

  // The amount of a value, for functions of a plain number. sqrt($16) = 4.
  plain(value) {
    if (value.k === 'date') fail('Not an amount')
    return value.k === 'pct' ? value.v.div(HUNDRED) : value.v
  }
}

const dayOf = (value) => (value.dateOnly ? { dateOnly: true } : {})

// Local midnight of a written date. Year-first dates are year-month-day.
// Otherwise the user's date format decides between day/month and month/day,
// unless only the other reading is a real date: 12/31/2026 is 31 December
// whichever the preference.
const dateFromParts = ({ parts, iso }, { dateFormat, now }) => {
  const make = (year, month, day) => {
    const d = new Date(year, month - 1, day)
    const valid = d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day
    return valid ? d.getTime() : null
  }
  if (iso) {
    const ms = make(...parts)
    if (ms === null) fail('Not a valid date')
    return ms
  }
  // "11/03" is in the current year
  const [first, second, year = now.getFullYear()] = parts
  const dayFirst = make(year, second, first)
  const monthFirst = make(year, first, second)
  const ms = dateFormat?.startsWith('MM') ? (monthFirst ?? dayFirst) : (dayFirst ?? monthFirst)
  if (ms === null) fail('Not a valid date')
  return ms
}

// Seconds as the largest whole unit: "2 weeks", "3 days"; otherwise days
const DURATION_UNITS = ['year', 'month', 'week', 'day', 'hour', 'minute', 'second']

const durationOf = (seconds) => {
  for (const name of DURATION_UNITS) {
    const unit = lookupUnit(name)
    const amount = seconds.div(unit.si)
    if (amount.abs().gte(1) && amount.isInteger()) {
      // "1 week" stays; "2010 minutes" reads as "1 day 9 h 30 min"
      return { ...qty(amount, unit, amount.abs().eq(1) ? name : `${name}s`), mixed: true }
    }
  }
  return { ...qty(seconds.div(DAY.si), DAY, 'days'), mixed: true }
}

/**
 * True when the expression is a sum, sub or average of the lines above
 * (possibly converted: "sum in EUR"). Later aggregates skip such subtotal
 * lines so nothing is counted twice.
 */
export const isAggregate = (node) => {
  if (node.t === 'aggregate') return true
  if (node.t === 'convert' || node.t === 'group') return isAggregate(node.node)
  return false
}

/**
 * True when the expression is just a value written down, with no operation:
 * "42", "-£300", "5 km", "2k", "5%", or a variable name. Such lines hide their
 * result, since it would repeat the input.
 */
export const isLiteral = (node) => {
  switch (node.t) {
    case 'num':
    case 'ident':
    case 'dateLiteral':
      return true
    case 'unary':
      return node.op !== '~' && isLiteral(node.node)
    case 'withUnit':
    case 'withCurrency':
    case 'percent':
      return node.node.t === 'num'
    default:
      return false
  }
}
