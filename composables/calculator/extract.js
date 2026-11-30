// Extract trailing numbers (with optional currency) from plain-text lines
// e.g. "Arwen 900 eur" → { value: 900, currency: 'EUR', display: '900 EUR' }
// e.g. "transporte Kaisa 2000" → { value: 2000, display: '2000' }
//
// Whether a number in a sentence is an amount can't be known from the words
// around it ("Room 101" and "Rent 900" read the same), so no word lists are
// used. A number is left out only when the way it is written shows it isn't an
// amount; the editor shows the numbers it takes from text, so the user can see
// and correct the rest (quoting text, "Room "101"", leaves it out).
import { CURRENCY_SYMBOL_RE, FALLBACK_RATES } from './constants'
import { resolveCurrency } from './currency'
import { formatResult } from './math'

const TRAILING_NUMBER_RE = new RegExp(
  `(?:^|\\s)(\\d[\\d,]*(?:\\.\\d+)?)\\s*([a-zA-Z]{1,20}|${CURRENCY_SYMBOL_RE})?$`,
)

/**
 * Try to extract a trailing number with optional currency/unit suffix from a text line.
 * Returns null if no number is found, or if it is written as a code or reference.
 */
export const extractTrailingNumber = (input, rates = FALLBACK_RATES) => {
  // The number must be preceded by a space or start of string (after any text)
  const match = input.match(TRAILING_NUMBER_RE)
  if (!match) return null

  const raw = match[1]
  const value = parseFloat(raw.replace(/,/g, ''))
  if (isNaN(value)) return null

  const suffix = match[2]
  // "Call at 3 pm" ends in a time of day, not an amount
  if (suffix && /^[ap]\.?m\.?$/i.test(suffix)) return null

  // A currency always makes it an amount: "Invoice 1200 eur"
  if (suffix) {
    const currencyCode = resolveCurrency(suffix)
    if (rates[currencyCode]) {
      return { value, currency: currencyCode, display: `${formatResult(value)} ${currencyCode}` }
    }
  }

  // Written as a code: a leading zero ("Agent 007", "0151") or a number sign
  // just before it ("#101", "№ 5")
  if (/^0\d/.test(raw)) return null
  const before = input.slice(0, match.index + match[0].indexOf(raw))
  if (/[#№]\s*$/.test(before)) return null

  // No currency suffix or unrecognized suffix — return plain number
  return { value, currency: null, display: formatResult(value) }
}
