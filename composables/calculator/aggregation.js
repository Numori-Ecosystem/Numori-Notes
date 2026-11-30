// Sum, sub and average over the block of lines above the current one.
//
// A block ends at the first empty line. Date/time results are skipped: a date
// like "3/11/2026" is not a number to add up.
//
// Results keep their meaning: currencies are converted to one currency and
// units to one unit (the nearest line's, unless a target is given). Plain
// numbers are added as they are. Mixing units of different kinds (km and
// hours), or units and money, is an error, so the line gets no result.
import { unitConversions } from './constants'
import { convertCurrency, resolveCurrency } from './currency'
import { findUnitCategory } from './units'

export class AggregationError extends Error {
  constructor(message) {
    super(message)
    this.name = 'AggregationError'
  }
}

// Units that don't convert by a plain factor. They can only be aggregated
// when every line uses the same unit.
const NON_LINEAR_CATEGORIES = new Set(['temperature', 'fueleconomy'])

// Check if a raw input line is a checkbox and whether it matches the filter
const matchesCheckboxFilter = (input, filter) => {
  if (!filter) return true // no filter — include all lines
  const checkMatch = input.match(/^\s*- \[([ x])\]\s/)
  if (!checkMatch) return true // not a checkbox line — include it (filter only applies to checkboxes)
  const isChecked = checkMatch[1] === 'x'
  return filter === 'checked' ? isChecked : !isChecked
}

/** Lines above currentIndex in the same block, nearest first. */
function* blockAbove(currentIndex, allResults, filter) {
  for (let i = currentIndex - 1; i >= 0; i--) {
    const line = allResults[i]
    if (!line || !line.input.trim()) return
    if (line.isDateTime || !line.result) continue
    if (!matchesCheckboxFilter(line.input, filter)) continue
    yield line
  }
}

// Unit info for a unit name, including temperature (which findUnitCategory skips)
const lookupUnit = (name, ctx) => {
  if (unitConversions.temperature[name.toLowerCase()]) {
    return { category: 'temperature', factor: 1 }
  }
  return findUnitCategory(name, ctx)
}

/**
 * What a line's result measures: { amount }, { amount, currency } or
 * { amount, unit, category, factor }. Null if the result isn't a number.
 */
const classify = (display, ctx) => {
  // "0xFF", "-0b101", "0o17" from "in hex/bin/oct"
  const based = display.match(/^(-?)0([xbo])([0-9a-f]+)$/i)
  if (based) {
    const radix = { x: 16, b: 2, o: 8 }[based[2].toLowerCase()]
    const value = parseInt(based[3], radix)
    return { amount: based[1] ? -value : value }
  }

  const m = display.match(/^(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)(?:\s+(.+))?$/i)
  if (!m) {
    const amount = parseFloat(display)
    return isNaN(amount) ? null : { amount }
  }
  const amount = parseFloat(m[1])
  const suffix = m[2]
  if (!suffix) return { amount }

  if (/^[A-Z]{3}$/.test(suffix) && ctx.rates[suffix]) return { amount, currency: suffix }

  const info = lookupUnit(suffix, ctx)
  if (info) return { amount, unit: suffix, category: info.category, factor: info.factor }

  // Unknown suffix: counted as a plain number
  return { amount }
}

const combine = (op, values) => {
  const total = values.reduce((a, b) => a + b, 0)
  if (op === 'sum') return total
  if (op === 'avg') return values.length > 0 ? total / values.length : 0
  // sub: the first line's value minus all the others (values arrive nearest-first)
  if (values.length === 0) return 0
  const [first, ...rest] = [...values].reverse()
  return rest.reduce((acc, v) => acc - v, first)
}

/**
 * Aggregate the block above currentIndex.
 *
 * @param {'sum' | 'sub' | 'avg'} op
 * @param {number} currentIndex
 * @param {object[]} allResults line results evaluated so far
 * @param {object} ctx evaluation context (see context.js)
 * @param {object} [options]
 * @param {'checked' | 'unchecked' | null} [options.filter] only checked/unchecked checkbox lines
 * @param {string | null} [options.target] currency or unit to express the result in
 * @returns {{ value: number, currency?: string, unit?: string, category?: string }}
 */
export const aggregate = (op, currentIndex, allResults, ctx, options = {}) => {
  const { filter = null, target = null } = options
  const entries = []
  for (const line of blockAbove(currentIndex, allResults, filter)) {
    const entry = classify(line.result, ctx)
    if (entry) entries.push(entry)
  }

  let targetCurrency = null
  let targetUnit = null
  if (target) {
    const code = resolveCurrency(target)
    if (ctx.rates[code]) targetCurrency = code
    else {
      const info = lookupUnit(target, ctx)
      if (!info) throw new AggregationError(`Unknown unit or currency "${target}"`)
      targetUnit = { unit: target, ...info }
    }
  }

  const unitEntries = entries.filter((e) => e.unit)
  const hasCurrency = targetCurrency || entries.some((e) => e.currency)

  if (unitEntries.length > 0 || targetUnit) {
    if (hasCurrency) throw new AggregationError('Cannot combine units and currencies')
    const into = targetUnit ?? unitEntries[0]
    if (unitEntries.some((e) => e.category !== into.category)) {
      throw new AggregationError('Cannot combine different kinds of units')
    }
    if (NON_LINEAR_CATEGORIES.has(into.category)) {
      const sameUnit = (e) => e.unit.toLowerCase() === into.unit.toLowerCase()
      if (!unitEntries.every(sameUnit)) {
        throw new AggregationError(`Cannot combine different ${into.category} units`)
      }
    }
    const values = entries.map((e) => (e.unit ? (e.amount * e.factor) / into.factor : e.amount))
    return { value: combine(op, values), unit: into.unit, category: into.category }
  }

  if (hasCurrency) {
    const currency = targetCurrency ?? entries.find((e) => e.currency).currency
    const values = entries.map((e) =>
      e.currency ? convertCurrency(e.amount, e.currency, currency, ctx.rates) : e.amount,
    )
    return { value: combine(op, values), currency }
  }

  return {
    value: combine(
      op,
      entries.map((e) => e.amount),
    ),
  }
}
