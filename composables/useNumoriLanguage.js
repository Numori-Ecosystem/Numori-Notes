// CodeMirror 6 language definition for numori
//
// numori is a natural-language calculator notepad — not a programming
// language. Users write plain-English expressions like "price = $120",
// "20% of total", "5 km in miles", "today + 3 days". The highlighting
// should feel like annotating a notebook, not colouring source code.
//
// Token roles (mapped to @lezer/highlight tags):
//   heading        → # markdown headers
//   comment        → // line comments
//   labelName      → "Label:" prefix on a line
//   keyword        → aggregation: sum, sub, total, average, avg, prev
//   operatorKeyword→ conversion glue: in, to, as, into, of, on, off
//   typeName       → date/time words: now, today, tomorrow, yesterday, time, next/last week/month/year
//   name.definition→ functions: sqrt(), round(), sin(), fromunix(), etc.
//   atom           → constants: pi, e, tau, phi
//   unit           → currency symbols/codes/names, %, units (km, lb, miles per gallon…)
//   number         → numeric literals (incl. hex, bin, oct, 1,000, 2k, 3 million)
//   variableName   → user-defined identifiers
//   operator       → arithmetic: + - * / ^ = and word operators
//   bracket        → ( )
//
// Tokens come from the calculator's own lexer, so highlighting follows the
// same rules as calculation.

import { StreamLanguage, HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'
import { EditorView } from '@codemirror/view'
import { FALLBACK_RATES } from '~/composables/calculator/constants'
import { resolveCurrency } from '~/composables/calculator/currency'
import { tokenize } from '~/composables/calculator/lexer'
import {
  AGGREGATES,
  CONSTANTS,
  DATE_WORDS,
  FORMATS,
  FUNCTIONS,
  RELATIVE_PERIODS,
} from '~/composables/calculator/parser'

export const numoriStreamParser = {
  startState() {
    return { inCodeBlock: false }
  },
  token(stream, state) {
    // ── Fenced code block tracking ───────────────────────────────
    if (stream.sol()) {
      if (!state.inCodeBlock && stream.match(/^```[\w+#.-]*$/, false)) {
        state.inCodeBlock = true
        stream.skipToEnd()
        return 'comment'
      }
      if (state.inCodeBlock) {
        if (stream.match(/^```$/, false)) {
          state.inCodeBlock = false
          stream.skipToEnd()
          return 'comment'
        }
        // Inside code block — consume entire line, return null so
        // HighlightStyle does not colour it (highlight.js handles it)
        stream.skipToEnd()
        return null
      }
    } else if (state.inCodeBlock) {
      stream.skipToEnd()
      return null
    }

    // ── Start-of-line constructs ──────────────────────────────────
    if (stream.sol()) {
      if (stream.match(/^#.*$/)) return 'heading'
      if (stream.match(/^\/\/.*$/)) return 'comment'
      if (stream.match(/^[^:\n]+:/)) return 'labelName'
    }

    if (stream.eatSpace()) return null

    // ── Inline comments (// mid-line) ────────────────────────────
    if (stream.match(/\/\/.*$/)) return 'comment'

    // ── Everything else: the calculator's own tokenizer ──────────
    // Using the engine's lexer means highlighting agrees with how the line is
    // calculated: the same units, currency symbols, number forms and words.
    const rest = stream.string.slice(stream.pos)
    const [token, next, third] = tokenize(rest, { lenient: true, limit: 3 })
    if (!token) {
      stream.skipToEnd()
      return null
    }
    const base = stream.pos
    const advance = (t) => {
      stream.pos = base + t.end
    }
    advance(token)
    return classify(token, next, third, advance)
  },
}

const WORD_OPERATORS = new Set([
  'plus',
  'and',
  'with',
  'minus',
  'subtract',
  'without',
  'times',
  'mul',
  'divide',
  'mod',
  'xor',
])
const CONVERSION_WORDS = new Set(['in', 'to', 'as', 'of', 'on', 'off', 'what', 'is'])
const isWord = (t, ...words) => t?.type === 'word' && words.includes(t.text.toLowerCase())

// Highlight role of a token, given the tokens after it. `advance` extends the
// span over a following token ("next week", "divide by", "log 2 (").
const classify = (token, next, third, advance) => {
  switch (token.type) {
    case 'num':
      return 'number'
    case 'date':
      return 'typeName'
    case 'unit':
    case 'sym':
      return 'unit'
    case 'op':
      if (token.text === '%') return 'unit'
      if (token.text === '(' || token.text === ')') return 'bracket'
      return 'operator'
    case 'word':
      break
    default:
      // Characters the calculator doesn't use; "=" marks an assignment
      return /[=<>!]/.test(token.text) ? 'operator' : null
  }

  const w = token.text.toLowerCase()
  if (DATE_WORDS.has(w)) return 'typeName'
  if (w === 'next' || w === 'last') {
    const period = next?.type === 'unit' ? next.name : next?.type === 'word' ? next.text : ''
    if (RELATIVE_PERIODS.has(period.toLowerCase())) {
      advance(next)
      return 'typeName'
    }
  }
  if (w in AGGREGATES || w === 'prev' || w === 'checked' || w === 'unchecked') return 'keyword'
  if ((w === 'multiplied' || w === 'divide') && isWord(next, 'by')) {
    advance(next)
    return 'operator'
  }
  if (WORD_OPERATORS.has(w)) return 'operator'
  if (CONVERSION_WORDS.has(w)) return 'operatorKeyword'
  // Functions: "sqrt(", and "root 3 (" / "log 2 ("
  if (FUNCTIONS.has(w) && next?.type === 'op' && next.text === '(') return 'name.definition'
  if ((w === 'root' || w === 'log') && next?.type === 'num' && third?.text === '(') {
    advance(next)
    return 'name.definition'
  }
  if (CONSTANTS.has(w)) return 'atom'
  if (w in FORMATS) return 'unit'
  if (FALLBACK_RATES[resolveCurrency(token.text)]) return 'unit'
  return 'variableName'
}

export const numoriLanguage = StreamLanguage.define(numoriStreamParser)

// ─── Palette ────────────────────────────────────────────────────────
//
// The philosophy: numori is a notepad, not an IDE. Numbers and
// currency are the stars — they're what the user cares about. Variables
// blend with the foreground. Operators and conversion words recede.
// Structure (headers, labels, comments) provides visual rhythm.
//
// Dark                              Light
// bg:        #2D2A2E                bg:        #FCFCFA
// fg:        #FCFCFA                fg:        #2D2A2E
// keyword:   #FF6188                keyword:   #CC2D56
// argument:  #FC9867                argument:  #C4621A
// string:    #FFD866                string:    #A68A1B
// function:  #A9DC76                function:  #4D8C2A
// class:     #78DCE8                class:     #1A8A9A
// constant:  #AB9DF2                constant:  #7B5FC4

// ─────────────────────────────────────────────────────────────────────
// Light highlight — warm paper, muted accents
// ─────────────────────────────────────────────────────────────────────
const lightHighlight = HighlightStyle.define([
  // Structure
  { tag: t.heading, color: '#2D2A2E', fontWeight: '700' },
  { tag: t.comment, color: '#939293', fontStyle: 'italic' },
  { tag: t.labelName, color: '#727072', fontWeight: '600' },

  // Aggregation: sum, total, avg, prev — these are special, stand out
  { tag: t.keyword, color: '#CC2D56', fontWeight: '600' },

  // Conversion glue: in, to, as, of — fade into background
  { tag: t.operatorKeyword, color: '#939293' },

  // Date/time: now, today, tomorrow — informational, cool tone
  { tag: t.typeName, color: '#1A8A9A' },

  // Functions: sqrt(), round() — action words, green
  { tag: t.definition(t.name), color: '#4D8C2A' },

  // Constants: pi, e, tau — special values, purple
  { tag: t.atom, color: '#7B5FC4' },

  // Currency & units & percentages — the "what" of a value, warm orange
  { tag: t.unit, color: '#C4621A' },

  // Numbers — the core data, prominent but not loud
  { tag: t.number, color: '#A68A1B' },

  // Scale words: thousand, million — like units, warm
  { tag: t.string, color: '#C4621A' },

  // Variables — blend with foreground, they're just names
  { tag: t.variableName, color: '#2D2A2E' },

  // Operators: + - * / = — structural, recede
  { tag: t.operator, color: '#C1C0C0' },

  // Brackets — same as operators
  { tag: t.bracket, color: '#C1C0C0' },
])

// ─────────────────────────────────────────────────────────────────────
// Dark highlight — rich warm tones on deep charcoal
// ─────────────────────────────────────────────────────────────────────
const darkHighlight = HighlightStyle.define([
  // Structure
  { tag: t.heading, color: '#FCFCFA', fontWeight: '700' },
  { tag: t.comment, color: '#727072', fontStyle: 'italic' },
  { tag: t.labelName, color: '#C1C0C0', fontWeight: '600' },

  // Aggregation: sum, total, avg, prev
  { tag: t.keyword, color: '#FF6188', fontWeight: '600' },

  // Conversion glue: in, to, as, of
  { tag: t.operatorKeyword, color: '#727072' },

  // Date/time: now, today, tomorrow
  { tag: t.typeName, color: '#78DCE8' },

  // Functions: sqrt(), round()
  { tag: t.definition(t.name), color: '#A9DC76' },

  // Constants: pi, e, tau
  { tag: t.atom, color: '#AB9DF2' },

  // Currency & units & percentages
  { tag: t.unit, color: '#FC9867' },

  // Numbers
  { tag: t.number, color: '#FFD866' },

  // Scale words: thousand, million
  { tag: t.string, color: '#FC9867' },

  // Variables — near-foreground, just slightly dimmer
  { tag: t.variableName, color: '#FCFCFA' },

  // Operators
  { tag: t.operator, color: '#5B595C' },

  // Brackets
  { tag: t.bracket, color: '#5B595C' },
])

// ─────────────────────────────────────────────────────────────────────
// Light editor chrome
// ─────────────────────────────────────────────────────────────────────
const lightEditorTheme = EditorView.theme(
  {
    '&': {
      backgroundColor: '#FCFCFA',
      color: '#2D2A2E',
    },
    '.cm-gutters': {
      backgroundColor: '#F5F4F2',
      borderRight: '1px solid #ECEAE8',
    },
    '.cm-lineNumbers .cm-gutterElement': { color: '#C1C0C0' },
    '.cm-activeLineGutter .cm-gutterElement': { color: '#727072' },
    '.cm-activeLine': { backgroundColor: '#F5F4F280' },
    '.cm-cursor': { borderLeftColor: '#2D2A2E' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
      backgroundColor: '#CC2D5625',
    },
    '.cm-selectionMatch': { backgroundColor: '#CC2D5615' },
    '.cm-matchingBracket': { backgroundColor: '#A9DC7640', color: '#4D8C2A', outline: 'none' },
    '.cm-searchMatch': { backgroundColor: '#FFD86640', outline: '1px solid #A68A1B' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: '#FFD86660' },
    '.cm-placeholder': { color: '#C1C0C0', fontStyle: 'italic' },
  },
  { dark: false },
)

// ─────────────────────────────────────────────────────────────────────
// Dark editor chrome
// ─────────────────────────────────────────────────────────────────────
const darkEditorTheme = EditorView.theme(
  {
    '&': {
      backgroundColor: '#2D2A2E',
      color: '#FCFCFA',
    },
    '.cm-gutters': {
      backgroundColor: '#2D2A2E',
      borderRight: '1px solid #403E41',
    },
    '.cm-lineNumbers .cm-gutterElement': { color: '#5B595C' },
    '.cm-activeLineGutter .cm-gutterElement': { color: '#939293' },
    '.cm-activeLine': { backgroundColor: '#403E4180' },
    '.cm-cursor': { borderLeftColor: '#FCFCFA' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
      backgroundColor: '#FF618830',
    },
    '.cm-selectionMatch': { backgroundColor: '#FF618818' },
    '.cm-matchingBracket': { backgroundColor: '#AB9DF240', color: '#AB9DF2', outline: 'none' },
    '.cm-searchMatch': { backgroundColor: '#FFD86630', outline: '1px solid #FFD866' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: '#FFD86650' },
    '.cm-placeholder': { color: '#5B595C', fontStyle: 'italic' },
  },
  { dark: true },
)

export const numoriLightTheme = [lightEditorTheme, syntaxHighlighting(lightHighlight)]
export const numoriDarkTheme = [darkEditorTheme, syntaxHighlighting(darkHighlight)]
