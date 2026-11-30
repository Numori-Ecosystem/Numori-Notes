// Typed values produced by the evaluator.
//
//   { k: 'num',   v }            plain number (optional `display`, e.g. "0xFF")
//   { k: 'pct',   v }            percentage: v = 5 means 5%
//   { k: 'money', v, cur }       amount in a currency code
//   { k: 'qty',   v, u, name }   amount in a unit (u from units.js; name as written)
//   { k: 'date',  ms }           point in time (optional `display`, `live`, `iana`)
import { formatResult } from './math'
import { formatDateTime } from './datetime'

export class ValueError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ValueError'
  }
}

export const num = (v, display) =>
  display === undefined ? { k: 'num', v } : { k: 'num', v, display }
export const pct = (v) => ({ k: 'pct', v })
export const money = (v, cur) => ({ k: 'money', v, cur })
export const qty = (v, u, name = u.key) => ({ k: 'qty', v, u, name })
export const date = (ms, extra = {}) => ({ k: 'date', ms, ...extra })

/** Same kind of value with a new amount. */
export const withAmount = (value, v) => {
  if (value.k === 'date') throw new ValueError('Dates have no amount')
  return { ...value, v, display: undefined }
}

/** Result text for a value, or null if it isn't a finite amount. */
export const displayValue = (value) => {
  if (value.display) return value.display
  if (value.k === 'date') return formatDateTime(new Date(value.ms))
  const amount = formatResult(value.v)
  if (amount === null) return null
  if (value.k === 'pct') return `${amount}%`
  if (value.k === 'money') return `${amount} ${value.cur}`
  if (value.k === 'qty') return `${amount} ${value.name}`
  return amount
}

export const isFiniteValue = (value) =>
  value.k === 'date' ? Number.isFinite(value.ms) : Number.isFinite(value.v)
