// Sum, sub and average over the block of lines above the current one.
//
// A block ends at the first empty line. Each line contributes its typed value
// (see values.js), so nothing is re-parsed from display text. Dates and
// percentages are skipped: "3/11/2026" or a 5% rate is not an amount to add up.
// So are earlier sums ("sum", "subtotal = sum"), which would count lines twice.
//
// Currencies are converted to one currency and units to one unit, the nearest
// line's. Plain numbers are added as they are. Mixing kinds of units (km and
// hours), or units and money, is an error, so the line gets no result.
import { convertCurrency } from './currency'
import { ZERO } from './decimal'
import { convertAmount } from './units'
import { ValueError, money, num, qty } from './values'

// Units that don't convert by a plain factor. They can only be aggregated
// when every line uses the same unit.
const NON_LINEAR_CATEGORIES = new Set(['temperature', 'fueleconomy'])

// Check if a raw input line is a checkbox and whether it matches the filter
const matchesCheckboxFilter = (input, filter) => {
  if (!filter) return true // no filter — include all lines
  // Task list items: "- [x] ", "* [ ] ", "+ [X] ", "1. [x] "
  const checkMatch = input.match(/^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s/)
  if (!checkMatch) return true // not a checkbox line — include it (filter only applies to checkboxes)
  const isChecked = checkMatch[1] !== ' '
  return filter === 'checked' ? isChecked : !isChecked
}

/** Values of the lines above in the same block, nearest first, with their line index. */
const blockValues = ({ index, lines, values, subtotals }, filter) => {
  const found = []
  for (let i = index - 1; i >= 0; i--) {
    const line = lines[i]
    if (!line || !line.input.trim()) break
    const value = values[i]
    if (!value || value.k === 'date' || value.k === 'pct') continue
    // A subtotal already counts the lines above it
    if (subtotals?.has(i)) continue
    if (!matchesCheckboxFilter(line.input, filter)) continue
    found.push({ value, line: i })
  }
  return found
}

// amounts are Decimals
const combine = (op, amounts) => {
  const total = amounts.reduce((a, b) => a.plus(b), ZERO)
  if (op === 'sum') return total
  if (op === 'avg') return amounts.length > 0 ? total.div(amounts.length) : ZERO
  // sub: the first line's value minus all the others (amounts arrive nearest-first)
  if (amounts.length === 0) return ZERO
  const [first, ...rest] = [...amounts].reverse()
  return rest.reduce((acc, v) => acc.minus(v), first)
}

/**
 * Aggregate the block above the current line.
 *
 * @param {'sum' | 'sub' | 'avg'} op
 * @param {{ index: number, lines: object[], values: object[] }} env the note so far
 * @param {object} ctx evaluation context (see context.js)
 * @param {'checked' | 'unchecked' | null} [filter] only checked/unchecked checkbox lines
 */
export const aggregate = (op, env, ctx, filter = null) => {
  const found = blockValues(env, filter)
  // Lines this aggregate used, so the editor can show them (see engine.js)
  for (const { line } of found) env.used?.add(line)
  const values = found.map((f) => f.value)
  const quantities = values.filter((v) => v.k === 'qty')
  const hasMoney = values.some((v) => v.k === 'money')

  if (quantities.length > 0) {
    if (hasMoney) throw new ValueError('Cannot combine units and currencies')
    const into = quantities[0]
    if (quantities.some((v) => v.u.cat !== into.u.cat)) {
      throw new ValueError('Cannot combine different kinds of units')
    }
    if (NON_LINEAR_CATEGORIES.has(into.u.cat) && quantities.some((v) => v.u.key !== into.u.key)) {
      throw new ValueError(`Cannot combine different ${into.u.cat} units`)
    }
    const amounts = values.map((v) => (v.k === 'qty' ? convertAmount(v.v, v.u, into.u, ctx) : v.v))
    return qty(combine(op, amounts), into.u, into.name)
  }

  if (hasMoney) {
    const { cur } = values.find((v) => v.k === 'money')
    const amounts = values.map((v) =>
      v.k === 'money' ? convertCurrency(v.v, v.cur, cur, ctx.rates) : v.v,
    )
    return money(combine(op, amounts), cur)
  }

  return num(
    combine(
      op,
      values.map((v) => v.v),
    ),
  )
}
