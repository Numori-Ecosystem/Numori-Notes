// Typed values produced by the evaluator. Amounts (v) are Decimals.
//
//   { k: 'num',   v }            plain number (optional `display`, e.g. "0xFF")
//   { k: 'pct',   v }            percentage: v = 5 means 5%
//   { k: 'money', v, cur }       amount in a currency code
//   { k: 'qty',   v, u, name }   amount in a unit (u from units.js; name as written;
//                                `mixed` for a computed duration shown as "1 h 40 min")
//   { k: 'date',  ms }           point in time (optional `display`, `live`, `timeZone`,
//                                `dateOnly` for calendar days such as "today" or "11/03")
import { formatResult } from './math'
import { formatDate, formatDateTime } from './datetime'
import { ONE } from './decimal'
import { lookupUnit } from './units'

export class ValueError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ValueError'
  }
}

/** A word that isn't a variable, constant or keyword: the line is likely text. */
export class UnknownNameError extends ValueError {
  constructor(name) {
    super(`Unknown name "${name}"`)
    this.name = 'UnknownNameError'
  }
}

export const num = (v, display) =>
  display === undefined ? { k: 'num', v } : { k: 'num', v, display }
export const pct = (v) => ({ k: 'pct', v })
export const money = (v, cur) => ({ k: 'money', v, cur })
export const qty = (v, u, name = u.key) => ({ k: 'qty', v, u, name })
export const date = (ms, extra = {}) => ({ k: 'date', ms, ...extra })

/** Same kind of value with a new amount. */
export const withAmount = (value, v) => {
  if (value.k === 'date') throw new ValueError('Dates have no amount')
  return { ...value, v, display: undefined }
}

/** Result text for a value, or null if it isn't a finite amount. */
export const displayValue = (value) => {
  if (value.display) return value.display
  if (value.k === 'date') {
    const d = new Date(value.ms)
    return value.dateOnly ? formatDate(d) : formatDateTime(d)
  }
  const amount = formatResult(value.v)
  if (amount === null) return null
  if (value.k === 'pct') return `${amount}%`
  if (value.k === 'money') return `${amount} ${value.cur}`
  if (value.k === 'qty') {
    if (value.mixed && value.u.cat === 'time') {
      const mixed = mixedDuration(value.v.mul(value.u.si))
      if (mixed) return mixed
    }
    return `${amount} ${unitName(value.name, value.u, value.v)}`
  }
  return amount
}

/**
 * The unit name as written, in the singular or plural the amount needs:
 * "1 day", "3 days", "-1 day". Only names the registry knows in both forms
 * change, so abbreviations like "km" or "h" stay as they are.
 */
const unitName = (name, unit, amount) => {
  const one = amount.abs().eq(1)
  const lower = name.toLowerCase()
  // feet/foot is the only irregular plural among the unit names ("square feet")
  const candidates = one
    ? [lower.replace(/feet$/, 'foot'), lower.replace(/es$/, ''), lower.replace(/s$/, '')]
    : [lower.replace(/foot$/, 'feet'), `${lower}s`, `${lower}es`]
  for (const candidate of candidates) {
    if (!candidate || candidate === lower) continue
    const other = lookupUnit(candidate)
    if (other && other.cat === unit.cat && other.si.eq(unit.si)) return candidate
  }
  return name
}

const MINUTE = 60
const HOUR = 3600
const DAY = 86400

/**
 * A duration in seconds as people say it: "1 h 40 min", "10 min 40 s",
 * "2 days 3 h". Null when a single unit reads as well: under a minute, or a
 * whole number of the largest unit that fits ("2 h", "45 min").
 */
const mixedDuration = (seconds) => {
  const total = seconds.abs()
  if (total.lt(MINUTE)) return null
  const largest = total.gte(DAY) ? DAY : total.gte(HOUR) ? HOUR : MINUTE
  if (total.mod(largest).isZero()) return null

  const parts = []
  let rest = total
  for (const [size, one, many] of [
    [DAY, 'day', 'days'],
    [HOUR, 'h', 'h'],
    [MINUTE, 'min', 'min'],
  ]) {
    if (size > largest) continue
    const n = rest.div(size).floor()
    if (!n.isZero()) parts.push(`${n} ${n.eq(1) ? one : many}`)
    rest = rest.minus(n.mul(size))
  }
  // Seconds keep two decimals at most: "5 min 33.33 s"
  const secs = rest.toDecimalPlaces(2, ONE.constructor.ROUND_HALF_UP)
  if (!secs.isZero()) parts.push(`${secs.toFixed()} s`)
  return `${seconds.isNegative() ? '-' : ''}${parts.join(' ')}`
}

export const isFiniteValue = (value) =>
  value.k === 'date' ? Number.isFinite(value.ms) : value.v.isFinite()
