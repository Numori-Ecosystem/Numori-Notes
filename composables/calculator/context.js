// Evaluation context: everything one evaluation of a note reads and writes.
//
// A fresh context is created for every evaluateLines() call, so nothing leaks
// between notes or between evaluations of the same note.
//
//   variables       name → value (see values.js). Looked up case-insensitively.
//   previousResult  value of the last line with a result ("prev")
//   rates           exchange rates relative to 1 USD
//   defaultCurrency currency of plain numbers converted to a currency ("100 in EUR")
//   numberFormat    how numbers are written: "comma_dot" (1,000.5), "dot_comma"
//                   (1.000,5) or "space_comma" (1 000,5); see lexer.js
//   dateFormat      how dates like 11/03/2026 are read: "DD/MM/YYYY" (day first)
//                   or "MM/DD/YYYY" (month first); year-first dates are always Y-M-D
//   css             CSS unit sizes in px; a note can redefine em/rem
//   ppi             pixels per inch for length ↔ px conversions
//   now             the instant "now", "today", etc. refer to
import { DEFAULT_CSS, FALLBACK_RATES } from './constants'
import { D, toDecimal } from './decimal'

/**
 * @param {{ rates?: Record<string, number>, defaultCurrency?: string, dateFormat?: string,
 *   numberFormat?: string, now?: Date }} [options]
 */
export const createContext = (options = {}) => ({
  variables: new Map(),
  previousResult: null,
  rates: options.rates ?? FALLBACK_RATES,
  defaultCurrency: options.defaultCurrency ?? 'USD',
  dateFormat: options.dateFormat ?? 'DD/MM/YYYY',
  numberFormat: options.numberFormat ?? 'comma_dot',
  css: Object.fromEntries(Object.entries(DEFAULT_CSS).map(([k, v]) => [k, toDecimal(v)])),
  ppi: new D(96),
  now: options.now ?? new Date(),
})

// Variables are stored under their lower-cased name, keeping the latest value.
export const setVariable = (ctx, name, value) => {
  ctx.variables.set(name.toLowerCase(), value)
}

/** Value of a variable, or undefined. */
export const getVariable = (ctx, name) => ctx.variables.get(name.toLowerCase())

export const hasVariable = (ctx, name) => ctx.variables.has(name.toLowerCase())
