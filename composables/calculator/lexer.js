// Tokenizer for note expressions. One pass per line.
//
// Token types:
//   num   { value, scaled }   42, 3.5, 1e-5, 0xFF, 0b101, 0o17, 1,000, 1 000, 1_000,
//                             with an optional scale merged in: 2k, 1.5M, 3 million
//   unit  { unit, name }      km, miles per gallon, sq ft, l/100km, °, MB (longest match)
//   sym   { code }            $, €, R$, NZ$ (currency symbols)
//   word  { text }            identifiers and keywords: x, sum, in, plus, sqrt, eur
//   op    { text }            + - * / ^ ** % ( ) & | << >> >>> ~
import { CURRENCY_SYMBOLS, currencyMap } from './constants'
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
const NUMBER_RE = new RegExp(
  String.raw`0[xX][0-9a-fA-F](?:_?[0-9a-fA-F])*|0[bB][01](?:_?[01])*|0[oO][0-7](?:_?[0-7])*` +
    // Integer part: comma or space digit groups ("1,000", "1 000 000"), or plain digits
    String.raw`|(?:\d{1,3}(?:,\d{3}(?!\d))+|\d{1,3}(?: \d{3}(?!\d))+|${DIGITS})` +
    String.raw`(?:\.(?:${DIGITS})?)?(?:[eE][+-]?\d+)?` +
    String.raw`|\.${DIGITS}(?:[eE][+-]?\d+)?`,
  'y',
)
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

const parseNumber = (raw) => {
  const text = raw.replace(/[_, ]/g, '')
  const prefix = text.slice(0, 2).toLowerCase()
  if (prefix === '0x') return parseInt(text.slice(2), 16)
  if (prefix === '0b') return parseInt(text.slice(2), 2)
  if (prefix === '0o') return parseInt(text.slice(2), 8)
  return parseFloat(text)
}

const matchAt = (re, input, i) => {
  re.lastIndex = i
  return re.exec(input)
}

/** Split an expression into tokens. Throws LexError on characters it doesn't understand. */
export const tokenize = (input) => {
  if (input.length > MAX_LENGTH) throw new LexError('Expression too long')
  const tokens = []
  let i = 0
  while (i < input.length) {
    const ch = input[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }

    const sym = matchAt(SYMBOL_RE, input, i)
    if (sym) {
      tokens.push({ type: 'sym', code: currencyMap[sym[0]] })
      i += sym[0].length
      continue
    }

    if (/\d/.test(ch) || (ch === '.' && /\d/.test(input[i + 1] ?? ''))) {
      const m = matchAt(NUMBER_RE, input, i)
      let value = parseNumber(m[0])
      let scaled = false
      i += m[0].length
      // A unit that starts with a scale letter ("5MB", "2 km") is a unit, not a scale.
      const scale = matchAt(SCALE_LETTER_RE, input, i) ?? matchAt(SCALE_WORD_RE, input, i)
      if (scale) {
        value *= SCALE[scale[1]] ?? SCALE[scale[1].toLowerCase()]
        scaled = true
        i += scale[0].length
      }
      tokens.push({ type: 'num', value, scaled })
      continue
    }

    if (WORD_START_RE.test(ch)) {
      const exact = matchAt(UNIT_EXACT_RE, input, i)
      const loose = matchAt(UNIT_RE, input, i)
      const unitMatch =
        exact && (!loose || exact[0].length >= loose[0].length) ? exact[0] : loose?.[0]
      if (unitMatch) {
        const name = unitMatch.replace(/\s+/g, ' ')
        tokens.push({ type: 'unit', unit: lookupUnit(name), name })
        i += unitMatch.length
        continue
      }
      const word = matchAt(WORD_RE, input, i)
      if (word) {
        tokens.push({ type: 'word', text: word[0] })
        i += word[0].length
        continue
      }
    }

    const alias = OPERATOR_ALIASES[ch]
    const op = alias ?? OPERATORS.find((o) => input.startsWith(o, i))
    if (op) {
      tokens.push({ type: 'op', text: op })
      i += alias ? 1 : op.length
      continue
    }

    throw new LexError(`Unexpected character "${ch}"`)
  }
  return tokens
}
