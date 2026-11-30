// Evaluation context: everything one evaluation of a note reads and writes.
//
// A fresh context is created for every evaluateLines() call, so nothing leaks
// between notes or between evaluations of the same note.
//
//   variables       name → value (see values.js). Looked up case-insensitively.
//   previousResult  value of the last line with a result ("prev")
//   rates           exchange rates relative to 1 USD
//   css             CSS unit sizes in px; a note can redefine em/rem
//   ppi             pixels per inch for length ↔ px conversions
//   now             the instant "now", "today", etc. refer to
import { DEFAULT_CSS, FALLBACK_RATES } from './constants'

/**
 * @param {{ rates?: Record<string, number>, now?: Date }} [options]
 */
export const createContext = (options = {}) => ({
  variables: new Map(),
  previousResult: null,
  rates: options.rates ?? FALLBACK_RATES,
  css: { ...DEFAULT_CSS },
  ppi: 96,
  now: options.now ?? new Date(),
})

// Variables are stored under their lower-cased name, keeping the latest value.
export const setVariable = (ctx, name, value) => {
  ctx.variables.set(name.toLowerCase(), value)
}

/** Value of a variable, or undefined. */
export const getVariable = (ctx, name) => ctx.variables.get(name.toLowerCase())

export const hasVariable = (ctx, name) => ctx.variables.has(name.toLowerCase())
