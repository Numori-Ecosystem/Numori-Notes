// Tokenizer for note expressions. One pass per line.
//
// Token types:
//   num   { value, scaled }   value is an exact Decimal: 42, 3.5, 1e-5, 0xFF, 0b101, 0o17, 1,000, 1 000, 1_000,
//                             with an optional scale merged in: 2k, 1.5M, 3 million
//   unit  { unit, name }      km, miles per gallon, sq ft, l/100km, °, MB (longest match)
//   sym   { code }            $, €, R$, NZ$ (currency symbols)
//   word  { text }            identifiers and keywords: x, sum, in, plus, sqrt, eur
//   date  { parts, iso }      2026-03-11 (ISO), 11/03/2026 or 11.03.2026 (order
//                             decided later from the date format preference),
//                             11/03 (this year)
//   op    { text }            + - * / ^ ** % ( ) & | << >> >>> ~
//   other { text }            only in lenient mode: a character the language doesn't use
//
// Every token also has start and end offsets in the input.
import { CURRENCY_SYMBOLS, currencyMap } from './constants'
import { D } from './decimal'
import { lookupUnit, unitNames } from './units'

export class LexError extends Error {
  constructor(message) {
    super(message)
    this.name = 'LexError'
  }
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const NOT_WORD_AFTER = '(?![\\p{L}\\p{N}_])'

// Longest names first so "miles per gallon" wins over "miles"
const alternation = (names) =>
  [...names]
    .sort((a, b) => b.length - a.length)
    .map((n) => escapeRegExp(n).replace(/ /g, '\\s+'))
    .join('|')

const { insensitive, sensitive } = unitNames()
const UNIT_RE = new RegExp(`(?:${alternation(insensitive)})${NOT_WORD_AFTER}`, 'iuy')
const UNIT_EXACT_RE = new RegExp(`(?:${alternation(sensitive)})${NOT_WORD_AFTER}`, 'uy')
const SYMBOL_RE = new RegExp(alternation(CURRENCY_SYMBOLS), 'y')

const DIGITS = String.raw`\d(?:_?\d)*`
const BASED = String.raw`0[xX][0-9a-fA-F](?:_?[0-9a-fA-F])*|0[bB][01](?:_?[01])*|0[oO][0-7](?:_?[0-7])*`
const EXPONENT = String.raw`(?:[eE][+-]?\d+)?`

/**
 * Decimal numbers as people write them, by number format preference:
 *   comma_dot   1,000.5   1 000.5   1000.5   (comma groups thousands)
 *   dot_comma   1.000,5   1 000,5   1000,5   (comma is the decimal mark)
 *   space_comma 1 000,5   1000,5
 * A separator before exactly three digits groups thousands; before one or two
 * digits it can only be a decimal mark, so "2,50" is 2.5 in every format.
 * With a decimal comma, a dot is still a decimal mark unless it groups
 * thousands: in dot_comma "1.5" is 1.5 but "1.500" is 1500. In space_comma
 * thousands are grouped with spaces only, so "1.500" is 1.5.
 */
export const NUMBER_FORMATS = {
  comma_dot: {
    decimal: '.',
    source:
      // "2,50" or "1,5": a comma before one or two digits can't group thousands
      String.raw`\d+,\d{1,2}(?![\d,.])|` +
      String.raw`(?:\d{1,3}(?:,\d{3}(?!\d))+|\d{1,3}(?: \d{3}(?!\d))+|${DIGITS})` +
      String.raw`(?:\.(?:${DIGITS})?)?${EXPONENT}|\.${DIGITS}${EXPONENT}`,
  },
  dot_comma: {
    decimal: ',',
    dotGroups: true,
    source:
      String.raw`\d{1,3}(?:[. \u00A0]\d{3}(?!\d))+(?:,\d+)?(?![.\d])` +
      String.raw`|${DIGITS}(?:[.,]${DIGITS})?${EXPONENT}|[.,]${DIGITS}${EXPONENT}`,
  },
  space_comma: {
    decimal: ',',
    source:
      String.raw`\d{1,3}(?:[ \u00A0]\d{3}(?!\d))+(?:,\d+)?` +
      String.raw`|${DIGITS}(?:[.,]${DIGITS})?${EXPONENT}|[.,]${DIGITS}${EXPONENT}`,
  },
}
const NUMBER_RES = Object.fromEntries(
  Object.entries(NUMBER_FORMATS).map(([name, f]) => [
    name,
    new RegExp(`${BASED}|${f.source}`, 'y'),
  ]),
)

/** A number written in the given format ("1.000,5") as a Decimal. */
export const parseNumberText = (raw, numberFormat = 'comma_dot') => {
  const format = NUMBER_FORMATS[numberFormat] ?? NUMBER_FORMATS.comma_dot
  if (/^0[xbo]/i.test(raw)) return new D(raw.replace(/_/g, ''))
  let text = raw.replace(/[_ \u00A0]/g, '')
  if (format.decimal === ',') {
    // Dots that group thousands go; the decimal comma becomes a dot
    if (format.dotGroups && /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(text)) {
      text = text.replace(/\./g, '')
    }
    text = text.replace(',', '.')
  } else if (/^\d+,\d{1,2}$/.test(text)) {
    text = text.replace(',', '.')
  } else {
    text = text.replace(/,/g, '')
  }
  return new D(text.replace(/\.$/, ''))
}
// A date with a four-digit year: 2026-03-11, 11/03/2026, 11.03.2026, 2026/03/11.
const DATE_RE =
  /(?:\d{4}-\d{1,2}-\d{1,2}|\d{4}([/.])\d{1,2}\1\d{1,2}|\d{1,2}([/.])\d{1,2}\2\d{4})(?![\d./-])/y
// A day and month without a year, when one part is zero-padded: "11/03",
// "03/11". Nobody divides by 03; "1/2" and "12/25" stay fractions.
const SHORT_DATE_RE = /(?:0[1-9]\/\d{1,2}|\d{1,2}\/0[1-9])(?![\d./-])/y
const WORD_RE = /[\p{L}_][\p{L}\p{N}_]*/uy
const WORD_START_RE = /[\p{L}_°]/u

// Scales after a number. Single letters are case-sensitive: k/K thousand, M million.
const SCALE_LETTER_RE = new RegExp(`[ \\t]*([kKM])${NOT_WORD_AFTER}`, 'uy')
const SCALE_WORD_RE = new RegExp(
  `[ \\t]*(thousand|million|billion|trillion)s?${NOT_WORD_AFTER}`,
  'iuy',
)
const SCALE = { k: 1e3, K: 1e3, M: 1e6, thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 }

const OPERATORS = ['>>>', '**', '<<', '>>', '+', '-', '*', '/', '^', '%', '&', '|', '~', '(', ')']
const OPERATOR_ALIASES = { '×': '*', '÷': '/', '−': '-' }

const MAX_LENGTH = 10_000

const matchAt = (re, input, i) => {
  re.lastIndex = i
  return re.exec(input)
}

/**
 * Split an expression into tokens. Throws LexError on characters it doesn't
 * understand, unless lenient (for syntax highlighting text), where they become
 * "other" tokens.
 *
 * @param {string} input
 * @param {{ lenient?: boolean, limit?: number, numberFormat?: string }} [options]
 *   limit: stop after this many tokens (the highlighter only looks ahead a little);
 *   numberFormat: how decimals and thousands are written (see NUMBER_FORMATS)
 */
export const tokenize = (
  input,
  { lenient = false, limit = Infinity, numberFormat = 'comma_dot' } = {},
) => {
  const NUMBER_RE = NUMBER_RES[numberFormat] ?? NUMBER_RES.comma_dot
  if (input.length > MAX_LENGTH && !lenient) throw new LexError('Expression too long')
  const tokens = []
  let i = 0
  const push = (token, length) => {
    tokens.push({ ...token, start: i, end: i + length })
    i += length
  }
  while (i < input.length && tokens.length < limit) {
    const ch = input[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }

    const sym = matchAt(SYMBOL_RE, input, i)
    if (sym) {
      push({ type: 'sym', code: currencyMap[sym[0]] }, sym[0].length)
      continue
    }

    const dateMatch = /\d/.test(ch)
      ? (matchAt(DATE_RE, input, i) ?? matchAt(SHORT_DATE_RE, input, i))
      : null
    if (dateMatch) {
      const text = dateMatch[0]
      const parts = text.split(/[-/.]/).map(Number)
      push({ type: 'date', parts, iso: text.includes('-') || /^\d{4}/.test(text) }, text.length)
      continue
    }

    const decimalStart =
      (ch === '.' || (ch === ',' && numberFormat !== 'comma_dot')) && /\d/.test(input[i + 1] ?? '')
    if (/\d/.test(ch) || decimalStart) {
      const m = matchAt(NUMBER_RE, input, i)
      let value = parseNumberText(m[0], numberFormat)
      let length = m[0].length
      // A unit that starts with a scale letter ("5MB", "2 km") is a unit, not a scale.
      const scale =
        matchAt(SCALE_LETTER_RE, input, i + length) ?? matchAt(SCALE_WORD_RE, input, i + length)
      if (scale) {
        value = value.mul(SCALE[scale[1]] ?? SCALE[scale[1].toLowerCase()])
        length += scale[0].length
      }
      push({ type: 'num', value, scaled: Boolean(scale) }, length)
      continue
    }

    if (WORD_START_RE.test(ch)) {
      const exact = matchAt(UNIT_EXACT_RE, input, i)
      const loose = matchAt(UNIT_RE, input, i)
      const unitMatch =
        exact && (!loose || exact[0].length >= loose[0].length) ? exact[0] : loose?.[0]
      if (unitMatch) {
        const name = unitMatch.replace(/\s+/g, ' ')
        push({ type: 'unit', unit: lookupUnit(name), name }, unitMatch.length)
        continue
      }
      const word = matchAt(WORD_RE, input, i)
      if (word) {
        push({ type: 'word', text: word[0] }, word[0].length)
        continue
      }
    }

    const alias = OPERATOR_ALIASES[ch]
    const op = alias ?? OPERATORS.find((o) => input.startsWith(o, i))
    if (op) {
      push({ type: 'op', text: op }, alias ? 1 : op.length)
      continue
    }

    if (!lenient) throw new LexError(`Unexpected character "${ch}"`)
    push({ type: 'other', text: ch }, 1)
  }
  return tokens
}
