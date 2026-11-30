// Evaluation context: everything one evaluation of a note reads and writes.
//
// A fresh context is created for every evaluateLines() call, so nothing leaks
// between notes or between evaluations of the same note.
//
//   variables               name → value. A value is a number, a percentage
//                           kept as text ("5%"), { value, currency } or
//                           { value, unit, category }.
//   previousResult          value of the last line with a result ("prev")
//   previousResultCurrency  its currency code, if any
//   rates                   exchange rates relative to 1 USD
//   css                     CSS unit sizes in px; a note can redefine em/rem
//   ppi                     pixels per inch for length ↔ px conversions
//   now                     the instant "now", "today", etc. refer to
import { DEFAULT_CSS, FALLBACK_RATES } from './constants'

/**
 * @param {{ rates?: Record<string, number>, now?: Date }} [options]
 */
export const createContext = (options = {}) => ({
  variables: {},
  previousResult: null,
  previousResultCurrency: null,
  rates: options.rates ?? FALLBACK_RATES,
  css: { ...DEFAULT_CSS },
  ppi: 96,
  now: options.now ?? new Date(),
})

export const isCurrencyVariable = (v) =>
  typeof v === 'object' && v !== null && typeof v.currency === 'string'

export const isUnitVariable = (v) =>
  typeof v === 'object' && v !== null && typeof v.unit === 'string'
