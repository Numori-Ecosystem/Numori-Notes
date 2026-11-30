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
// Words that are followed by an identifier rather than an amount: "Room 101",
// "Flight 302", "Version 2", "Página 4". English and Spanish.
const REFERENCE_WORDS = [
  'room',
  'floor',
  'apt',
  'apartment',
  'suite',
  'unit',
  'table',
  'page',
  'chapter',
  'section',
  'step',
  'line',
  'version',
  'v',
  'ver',
  'model',
  'order',
  'invoice',
  'ticket',
  'ref',
  'reference',
  'id',
  'ext',
  'extension',
  'no',
  'nr',
  'number',
  'phone',
  'tel',
  'habitación',
  'habitacion',
  'vuelo',
  'puerta',
  'asiento',
  'andén',
  'piso',
  'planta',
  'mesa',
  'página',
  'pagina',
  'capítulo',
  'capitulo',
  'paso',
  'línea',
  'linea',
  'versión',
  'pedido',
  'factura',
  'número',
  'numero',
  'núm',
  'nº',
  'teléfono',
]
const REFERENCE_BEFORE_RE = new RegExp(
  `(?:#|(?:^|[^\\p{L}])(?:${REFERENCE_WORDS.join('|')})\\.?)\\s*$`,
  'iu',
)

const LABEL_ONLY_WORDS = ['day', 'week', 'flight', 'gate', 'seat', 'platform', 'bus', 'train']
const LABEL_ONLY_RE = new RegExp(
  `^(?:${[...LABEL_ONLY_WORDS, 'día', 'dia', 'semana', 'vuelo', 'puerta', 'asiento', 'andén'].join('|')})\\s+\\d+$`,
  'iu',
)

// A month followed by a day or year is a date: "Nov 30", "March 2026". With
// another number it's an amount: "Rent in May 900".
const MONTHS = [
  ...['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec'],
  ...['january', 'february', 'march', 'april', 'june', 'july', 'august', 'september'],
  ...['october', 'november', 'december'],
  ...['ene', 'abr', 'ago', 'dic', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio'],
  ...['julio', 'agosto', 'septiembre', 'setiembre', 'octubre', 'noviembre', 'diciembre'],
]
const MONTH_BEFORE_RE = new RegExp(`(?:^|[^\\p{L}])(?:${MONTHS.join('|')})\\.?\\s*$`, 'iu')
const isDayOrYear = (value) =>
  Number.isInteger(value) && ((value >= 1 && value <= 31) || (value >= 1000 && value <= 2999))

export const extractTrailingNumber = (input, rates = FALLBACK_RATES) => {
  // The number must be preceded by a space or start of string (after any text)
  const match = input.match(TRAILING_NUMBER_RE)
  if (!match) return null
  // "Room 101", "Invoice #101", "Page 3" name or number a thing; they aren't amounts
  const before = input.slice(0, match.index + match[0].indexOf(match[1]))
  if (REFERENCE_BEFORE_RE.test(before)) return null
  const number = parseFloat(match[1].replace(/,/g, ''))
  if (MONTH_BEFORE_RE.test(before) && isDayOrYear(number)) return null
  // A line that is only one of these words and a number names something: "Day 3",
  // "Flight 302", "Gate 12". With more words it may be a cost: "flight 350 gbp".
  if (LABEL_ONLY_RE.test(input.trim())) return null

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
