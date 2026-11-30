// Calculator engine: a pure function from note lines to per-line results.
//
// Each line is tokenized once (lexer.js), parsed into a syntax tree
// (parser.js) and evaluated to a typed value (evaluate.js). evaluateLines()
// has no module-level state and no Vue dependency: everything a note can read
// or change (variables, "prev", em/rem, ppi) lives in a context created for
// that call, and inputs that vary (exchange rates, the current time) are passed
// in. The Vue wrapper is in ./index.js.
import { createContext, setVariable } from './context'
import { handleTimezoneExpression } from './datetime'
import { evaluate, isAggregate, isLiteral } from './evaluate'
import { extractTrailingNumber } from './extract'
import { LexError, tokenize } from './lexer'
import { ParseError, parse } from './parser'
import { D } from './decimal'
import {
  UnknownNameError,
  ValueError,
  date,
  displayValue,
  isFiniteValue,
  money,
  num,
} from './values'

// A line that is only digits and operators. If it fails to evaluate (e.g.
// division by zero) it gets no result, rather than its last number.
const PURE_MATH_RE = /^[\d\s.,_+\-*/^%()<>=!&|~\u00A0]+$/

// Lines that might be a clock or time zone conversion: "PST time",
// "time in Tokyo", "2:30 pm HKT in Berlin"
const MAYBE_TIMEZONE_RE = /\btime\b|^\d{1,2}(?::\d{2}|\s*[ap]m\b)/i

// Markdown that marks up a line without being part of its calculation:
// list bullets and numbers ("- ", "* ", "+ ", "1. "), checkboxes ("[x] "),
// quotes ("> "), and bold words ("**Total:** 50"). Struck-through text
// ("~~$50~~") is deleted text, so it is removed with its numbers.
// Emphasis must sit at word boundaries, so "2**3**2" (powers), "2*3*4" and
// names like "my_var_x" are left alone.
const LIST_PREFIX_RE = /^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/
const QUOTE_PREFIX_RE = /^(?:>\s*)+/
const EMPHASIS_RE = /(^|[\s(])(\*\*|__)(?=\S)([^*_]+?)(?<=\S)\2(?=$|[\s:,.;)])/gu
const STRIKETHROUGH_RE = /~~(?=\S)[^~]+?(?<=\S)~~/g

/** The calculation part of a line, without Markdown markup around it. */
export const stripMarkdown = (line) => {
  let text = line.replace(QUOTE_PREFIX_RE, '')
  text = text.replace(LIST_PREFIX_RE, '')
  return text.replace(STRIKETHROUGH_RE, '').replace(EMPHASIS_RE, '$1$3').trim()
}

// A zero-padded day/month ("Paid 11/03") is a date even inside text
const SHORT_DATE_IN_TEXT_RE = /^(?:0[1-9]\/\d{1,2}|\d{1,2}\/0[1-9])$/

const ASSIGNMENT_RE = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=(?!=)\s*(.*)$/

// Remove what never takes part in a calculation: "// comments", "quoted text",
// and the filler "for the" ("$275 for the "Model 227"").
const cleanExpression = (input) => {
  let clean = input.replace(/\/\/.*$/, '').trim()
  clean = clean.replace(/"[^"]*"/g, '').trim()
  if (!clean) clean = input
  return clean.replace(/\bfor\s+the\b/gi, '').trim()
}

/**
 * Evaluate one expression. Returns { value, literal } or throws.
 * literal: the expression only writes a value down ("42", "5 km"), so the
 * result would repeat the input.
 */
const evaluateExpression = (input, env, ctx) => {
  const clean = cleanExpression(input)

  // Variable assignment: "name = expression"
  const assignment = clean.match(ASSIGNMENT_RE)
  if (assignment) {
    const [, name, expression] = assignment
    const result = evaluateExpression(expression, env, ctx)
    setVariable(ctx, name, result.value)
    const amount = result.value.v
    if (name === 'em' || name === 'rem') ctx.css[name] = amount
    if (name === 'ppi') ctx.ppi = amount
    return result
  }

  if (MAYBE_TIMEZONE_RE.test(clean)) {
    const tz = handleTimezoneExpression(clean, ctx)
    if (tz) {
      const extra = { display: tz.display }
      if (tz.liveTime) Object.assign(extra, { live: true, timeZone: tz.timeZone })
      return { value: date(tz.value, extra), literal: false }
    }
  }

  const node = parse(tokenize(clean, { numberFormat: ctx.numberFormat }), ctx)
  const value = evaluate(node, ctx, env)
  if (!isFiniteValue(value)) throw new ValueError('Not a finite result')
  return { value, literal: isLiteral(node), aggregate: isAggregate(node) }
}

// The line didn't read as an expression: an unknown character, word order
// that isn't an expression, or an unknown name. Such lines may be text with a
// number in them ("Rent 900 eur"). An expression that reads fine but has no
// value ("5 km + 3 kg", "1 / 0") gets no result instead.
const isTextError = (error) =>
  error instanceof LexError || error instanceof ParseError || error instanceof UnknownNameError

const evaluateLine = (line, env, ctx) => {
  line.fromText = undefined
  env.used = new Set()
  try {
    evaluateLineContent(line, env, ctx)
  } finally {
    // The lines a sum, sub or average on this line added up
    if (line.result !== null && env.used.size > 0) line.sumOf = [...env.used].sort((a, b) => a - b)
    if (line.fromText === undefined) delete line.fromText
    env.used = null
  }
}

const evaluateLineContent = (line, env, ctx) => {
  if (!line.input) return

  if (line.input.startsWith('#')) {
    line.type = 'header'
    return
  }
  if (line.input.startsWith('//')) {
    line.type = 'comment'
    return
  }
  const input = stripMarkdown(line.input)
  if (!input) return

  const applyResult = ({ value, aggregate }, hide) => {
    line.result = displayValue(value)
    if (hide) line.hideResult = true
    if (value.k === 'date') line.isDateTime = true
    if (value.live) {
      line.liveTime = true
      line.timeZone = value.timeZone ?? null
    }
    env.values[env.index] = value
    if (aggregate) env.subtotals.add(env.index)
    ctx.previousResult = value
  }

  // Label with calculation (but not time format like "2:30")
  // A colon between digits is a time or ratio ("10:30", "16:9"), not a label
  const labelMatch = input.match(/^([^:]+):\s*(.+)$/)
  const isTimeOrRatio = labelMatch && /\d$/.test(labelMatch[1]) && /^\d/.test(labelMatch[2])
  if (labelMatch && labelMatch[2] && !isTimeOrRatio && !/^\d+$/.test(labelMatch[1].trim())) {
    line.type = 'label'
    try {
      const result = evaluateExpression(labelMatch[2].trim(), env, ctx)
      // For labeled lines, only hide plain numbers/variables — always show unit values
      applyResult(result, result.literal && result.value.k !== 'qty')
    } catch (_error) {
      /* silent */
    }
    return
  }

  if (input.endsWith(':')) {
    line.type = 'label'
    return
  }

  line.type = 'calculation'
  try {
    const result = evaluateExpression(input, env, ctx)
    applyResult(result, result.literal)
  } catch (error) {
    if (!isTextError(error)) return

    // Fallback 1: strip leading text label and retry expression evaluation
    // e.g. "Arwen 900 eur + 20 eur" → evaluate "900 eur + 20 eur" = 920 EUR
    const exprMatch = input.match(/^[a-zA-Z\s]+?(?=\d)(.+)$/)
    if (exprMatch) {
      const strippedExpr = exprMatch[1].trim()
      // Only retry if the stripped expression contains an operator (arithmetic,
      // not just a plain value). A slash without spaces in text is a date or a
      // fraction ("Christmas 12/25", "Score 3/4"), not a division to show.
      if (/[+\-*]|\s\/|\/\s/.test(strippedExpr) || SHORT_DATE_IN_TEXT_RE.test(strippedExpr)) {
        try {
          const result = evaluateExpression(strippedExpr, env, ctx)
          line.type = 'label'
          applyResult(result, result.literal)
          return
        } catch (_e) {
          /* fall through to extractTrailingNumber */
        }
      }
    }

    // A failed pure-math line ("10 / 0") has no result
    if (PURE_MATH_RE.test(input)) return

    // Fallback 2: extract trailing number (with optional currency) from plain text
    // e.g. "Arwen 900 eur" → 900 EUR, "transporte Kaisa 2000" → 2000
    // Quoted text is not part of a calculation: 'Room "101"' takes no number
    const extracted = extractTrailingNumber(
      input.replace(/"[^"]*"/g, '').trim(),
      ctx.rates,
      ctx.numberFormat,
    )
    if (extracted) {
      line.type = 'label'
      const amount = new D(extracted.value)
      const value = extracted.currency ? money(amount, extracted.currency) : num(amount)
      // Shown, not hidden, and marked: the editor displays numbers taken from
      // text differently, so a wrong guess ("Room 101") is visible
      line.fromText = true
      applyResult({ value }, false)
    }
  }
}

/**
 * Evaluate every line of a note. Pure: the same lines and options give the
 * same results.
 *
 * @param {string[]} inputLines
 * @param {object} [options]
 * @param {boolean} [options.showResultsInCodeBlocks] evaluate lines inside ``` fences too
 * @param {Record<string, number>} [options.rates] exchange rates relative to 1 USD
 *   (default: built-in fallback rates)
 * @param {string} [options.numberFormat] how the user writes numbers: "comma_dot"
 *   (1,000.5, the default), "dot_comma" (1.000,5) or "space_comma" (1 000,5)
 * @param {string} [options.dateFormat] the user's date format; decides whether 11/03/2026
 *   is 11 March (DD/MM/YYYY, the default) or November 3 (MM/DD/YYYY)
 * @param {string} [options.defaultCurrency] currency of plain numbers converted to a
 *   currency, e.g. "100 in EUR" (default: USD)
 * @param {Date} [options.now] what "now", "today", etc. mean (default: current time)
 * @returns {{ input: string, result: string | null, error: null, type: string,
 *   hideResult?: boolean, liveTime?: boolean, timeZone?: string | null,
 *   isDateTime?: boolean, fromText?: boolean, sumOf?: number[] }[]}
 *   fromText: the result is a number taken from a text line ("Rent 900 eur")
 *   sumOf: indices of the lines a sum/sub/average on this line added up
 */
export const evaluateLines = (inputLines, options = {}) => {
  const ctx = createContext(options)
  const results = []
  // Typed value per line, for sum/sub/average (see aggregation.js)
  // subtotals: lines whose value is itself a sum/sub/average ("sum", "total = sum")
  const env = { index: 0, lines: results, values: [], subtotals: new Set() }
  const skipCodeBlocks = !options.showResultsInCodeBlocks
  let inCodeBlock = false
  inputLines.forEach((input, index) => {
    const line = { input: input.trim(), result: null, error: null, type: 'calculation' }
    if (skipCodeBlocks) {
      const trimmed = line.input
      if (!inCodeBlock && /^```[\w+#.-]*$/.test(trimmed)) {
        inCodeBlock = true
        line.type = 'comment'
        results.push(line)
        return
      }
      if (inCodeBlock) {
        if (trimmed === '```') inCodeBlock = false
        line.type = 'comment'
        results.push(line)
        return
      }
    }
    env.index = index
    evaluateLine(line, env, ctx)
    results.push(line)
  })
  return results
}
