// Extract trailing numbers (with optional currency) from plain-text lines
// e.g. "Arwen 900 eur" → { value: 900, currency: 'EUR', display: '900 EUR' }
// e.g. "transporte Kaisa 2000" → { value: 2000, display: '2000' }
import { CURRENCY_SYMBOL_RE, FALLBACK_RATES } from './constants'
import { resolveCurrency } from './currency'
import { formatResult } from './math'

const TRAILING_NUMBER_RE = new RegExp(
  `(?:^|\\s)(\\d[\\d,]*(?:\\.\\d+)?)\\s*([a-zA-Z]{1,20}|${CURRENCY_SYMBOL_RE})?$`,
)

/**
 * Try to extract a trailing number with optional currency/unit suffix from a text line.
 * Returns null if no number is found.
 */
export const extractTrailingNumber = (input, rates = FALLBACK_RATES) => {
  // The number must be preceded by a space or start of string (after any text)
  const match = input.match(TRAILING_NUMBER_RE)
  if (!match) return null

  const value = parseFloat(match[1].replace(/,/g, ''))
  if (isNaN(value)) return null

  const suffix = match[2]
  // "Call at 3 pm" ends in a time of day, not an amount
  if (suffix && /^[ap]\.?m\.?$/i.test(suffix)) return null
  if (suffix) {
    const currencyCode = resolveCurrency(suffix)
    if (rates[currencyCode]) {
      return { value, currency: currencyCode, display: `${formatResult(value)} ${currencyCode}` }
    }
  }

  // No currency suffix or unrecognized suffix — return plain number
  return { value, currency: null, display: formatResult(value) }
}
