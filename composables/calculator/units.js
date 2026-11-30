// Unit registry and conversions.
//
// Every unit has a category, a factor to its SI base and a dimension vector
// over base dimensions: L length, M mass, T time, D data, P CSS pixels,
// A angle, K temperature. Dimensions let units combine: length × length is an
// area, length ÷ time a speed, distance ÷ fuel economy a volume.
import { unitConversions } from './constants'
import { D, ONE, toDecimal } from './decimal'

export class UnitError extends Error {
  constructor(message) {
    super(message)
    this.name = 'UnitError'
  }
}

const CATEGORY_DIMS = {
  length: { L: 1 },
  weight: { M: 1 },
  volume: { L: 3 },
  time: { T: 1 },
  area: { L: 2 },
  speed: { L: 1, T: -1 },
  data: { D: 1 },
  datarate: { D: 1, T: -1 },
  css: { P: 1 },
  angular: { A: 1 },
  temperature: { K: 1 },
  // km per litre and friends: length ÷ volume
  fueleconomy: { L: -2 },
}

// Table factor → SI factor. Volume tables are in litres, fuel economy in km/l.
const SI_SCALE = { volume: new D('0.001'), fueleconomy: new D(1e6) }

// litres per 100 km is volume ÷ length: the reciprocal of km per litre.
const L_PER_100KM = { dims: { L: 2 }, si: new D('1e-8') }

// "k" is the thousands scale ("5k"), not kelvin; write "kelvin" for that.
const EXCLUDED = new Set(['temperature:k'])

// ---- Dimensions ----

export const dimsKey = (dims) =>
  Object.keys(dims)
    .filter((d) => dims[d] !== 0)
    .sort()
    .map((d) => `${d}${dims[d]}`)
    .join('')

export const combineDims = (a, b, sign) => {
  const out = { ...a }
  for (const [d, n] of Object.entries(b)) out[d] = (out[d] ?? 0) + sign * n
  return out
}

export const powDims = (a, n) => Object.fromEntries(Object.entries(a).map(([d, e]) => [d, e * n]))

const sameDims = (a, b) => dimsKey(a) === dimsKey(b)
const reciprocalDims = (a, b) => dimsKey(a) === dimsKey(powDims(b, -1))

// ---- Registry ----

const byLower = new Map() // case-insensitive names
const byExact = new Map() // case-sensitive data units: KB, MB, GiB, B, …

const register = (name, record, caseSensitive = false) => {
  const map = caseSensitive ? byExact : byLower
  const key = caseSensitive ? name : name.toLowerCase()
  if (!map.has(key)) map.set(key, { ...record, key: name })
}

for (const [category, table] of Object.entries(unitConversions)) {
  for (const [name, factor] of Object.entries(table)) {
    if (EXCLUDED.has(`${category}:${name}`)) continue
    const caseSensitive = (category === 'data' || category === 'datarate') && /[A-Z]/.test(name)
    if (category === 'temperature') {
      register(name, { cat: 'temperature', si: ONE, dims: CATEGORY_DIMS.temperature, temp: factor })
    } else if (category === 'fueleconomy' && factor === -1) {
      register(name, { cat: 'fueleconomy', ...L_PER_100KM })
    } else {
      const si = toDecimal(factor).mul(SI_SCALE[category] ?? ONE)
      register(name, { cat: category, si, dims: CATEGORY_DIMS[category] }, caseSensitive)
    }
  }
}

// "sq <length>", "square <length>", "cu <length>", "cubic <length>" for every length unit
for (const [name, factor] of Object.entries(unitConversions.length)) {
  const meters = toDecimal(factor)
  for (const prefix of ['sq', 'square']) {
    register(`${prefix} ${name}`, { cat: 'area', si: meters.pow(2), dims: CATEGORY_DIMS.area })
  }
  for (const prefix of ['cu', 'cubic']) {
    register(`${prefix} ${name}`, { cat: 'volume', si: meters.pow(3), dims: CATEGORY_DIMS.volume })
  }
}

/** All unit names, for the lexer: { insensitive: string[], sensitive: string[] } */
export const unitNames = () => ({
  insensitive: [...byLower.values()].map((u) => u.key),
  sensitive: [...byExact.keys()],
})

/** Look up a unit by name ("km", "miles per gallon", "MB"). Null if unknown. */
export const lookupUnit = (name) => {
  const normalized = name.trim().replace(/\s+/g, ' ')
  return byExact.get(normalized) ?? byLower.get(normalized.toLowerCase()) ?? null
}

/** SI factor of a unit (a Decimal); a note can redefine em/rem (see context.js). */
export const unitSi = (unit, ctx) =>
  unit.cat === 'css' && ctx?.css[unit.key.toLowerCase()] !== undefined
    ? ctx.css[unit.key.toLowerCase()]
    : unit.si

// ---- Conversion ----

const toCelsius = (v, scale) =>
  scale === 'C' ? v : scale === 'F' ? v.minus(32).mul(5).div(9) : v.minus('273.15')
const fromCelsius = (c, scale) =>
  scale === 'C' ? c : scale === 'F' ? c.mul(9).div(5).plus(32) : c.plus('273.15')

const INCH = new D('0.0254')

/**
 * Convert an amount (a Decimal) from one unit to another. Throws UnitError if the units
 * measure different things.
 */
export const convertAmount = (value, from, to, ctx) => {
  if (from.cat === 'temperature' || to.cat === 'temperature') {
    if (from.cat !== to.cat) throw new UnitError(`Cannot convert ${from.key} to ${to.key}`)
    return fromCelsius(toCelsius(value, from.temp), to.temp)
  }

  const fromSi = unitSi(from, ctx)
  const toSi = unitSi(to, ctx)

  if (from.cat === to.cat || (isAreaLike(from) && isAreaLike(to))) {
    if (sameDims(from.dims, to.dims)) return value.mul(fromSi).div(toSi)
    // km per litre ↔ litres per 100 km
    if (from.cat === 'fueleconomy' && reciprocalDims(from.dims, to.dims)) {
      return ONE.div(value.mul(fromSi)).div(toSi)
    }
  }

  // Length ↔ CSS pixels, through pixels per inch
  const ppi = ctx?.ppi ?? new D(96)
  if (from.cat === 'length' && to.cat === 'css') {
    return value.mul(fromSi).div(INCH).mul(ppi).div(toSi)
  }
  if (from.cat === 'css' && to.cat === 'length') {
    return value.mul(fromSi).div(ppi).mul(INCH).div(toSi)
  }

  throw new UnitError(`Cannot convert ${from.key} to ${to.key}`)
}

// Area units and derived L² results share a category; l/100km does not.
const isAreaLike = (u) => u.cat === 'area'

// ---- Derived units (products and quotients) ----

const CATEGORY_BY_DIMS = new Map(
  Object.entries(CATEGORY_DIMS).map(([cat, dims]) => [dimsKey(dims), cat]),
)

// Display units to try, in order, for a derived result. The first one whose
// factor matches is used; otherwise the first in the list.
const PREFERRED = {
  length: ['m', 'km', 'cm', 'mm', 'ft', 'inch', 'yd', 'mi'],
  weight: ['kg', 'g', 'mg', 'lb', 'oz', 'ton'],
  volume: ['l', 'ml', 'cu m', 'cu cm', 'gal', 'uk gal', 'qt', 'pint', 'cup', 'cubic inch'],
  time: ['s', 'min', 'h', 'day', 'week'],
  area: ['sq m', 'sq km', 'sq cm', 'sq mm', 'sq ft', 'sq in', 'sq yd', 'sq mi'],
  speed: ['m/s', 'km/h', 'mph', 'ft/s', 'knots'],
  data: ['B', 'KB', 'MB', 'GB', 'TB'],
  datarate: ['B/s', 'KB/s', 'MB/s', 'GB/s', 'Mbps', 'kbps', 'Gbps'],
  css: ['px'],
  angular: ['rad'],
  fueleconomy: ['kpl', 'mpg', 'mpl', 'kpg'],
  per100: ['l/100km'],
}

// Factors are exact decimals, so a match only needs to absorb rounding in the last digits
// The simple units a compound unit is made of, so results can be shown in
// units the note already uses: 60 km/h × 30 min = 30 km, not 30000 m.
const COMPONENTS = {
  'km/h': ['km', 'h'],
  kph: ['km', 'h'],
  mph: ['mi', 'h'],
  'mi/h': ['mi', 'h'],
  'm/s': ['m', 's'],
  mps: ['m', 's'],
  'ft/s': ['ft', 's'],
  fps: ['ft', 's'],
  kpl: ['km', 'l'],
  kmpl: ['km', 'l'],
  'km per litre': ['km', 'l'],
  'km per liter': ['km', 'l'],
  mpg: ['mi', 'gal'],
  'miles per gallon': ['mi', 'gal'],
  mpl: ['mi', 'l'],
  'miles per litre': ['mi', 'l'],
  'miles per liter': ['mi', 'l'],
  kpg: ['km', 'gal'],
  'km per gallon': ['km', 'gal'],
  mpg_uk: ['mi', 'uk gal'],
  'miles per uk gallon': ['mi', 'uk gal'],
  kpg_uk: ['km', 'uk gal'],
  'km per uk gallon': ['km', 'uk gal'],
  'l/100km': ['l', 'km'],
  'litres per 100km': ['l', 'km'],
  'liters per 100km': ['l', 'km'],
}

/** The unit itself and the simple units it is made of ("sq ft" → ft). */
const componentsOf = (unit) => {
  const key = unit.key.toLowerCase()
  const names = COMPONENTS[key] ?? []
  const base = key.match(/^(?:sq|square|cu|cubic) (.+)$/)?.[1]
  return [unit, ...[...names, ...(base ? [base] : [])].map(lookupUnit).filter(Boolean)]
}

// Units to pick from, smallest first, when a result's size varies widely:
// 100000000 B/s reads better as 100 MB/s
const LADDERS = {
  data: ['B', 'KB', 'MB', 'GB', 'TB', 'PB'],
  datarate: ['B/s', 'KB/s', 'MB/s', 'GB/s', 'TB/s'],
}

// Largest first
const TIME_LADDER = ['day', 'h', 'min', 's']

const close = (a, b) => a.minus(b).abs().lte(D.max(a.abs(), b.abs()).mul('1e-30'))

/**
 * The unit for a combination of units with the given dimensions and SI factor.
 * Returns { unit, scale } where amount × scale is the value in that unit, or
 * null if the dimensions don't correspond to a known kind of quantity.
 *
 * @param {object} dims
 * @param {Decimal} si
 * @param {{ fuel?: boolean, operands?: object[], amount?: Decimal }} [hint]
 *   fuel: the result is volume ÷ distance (l/100km), not an area;
 *   operands: the units combined, whose parts are preferred for display;
 *   amount: the result's amount, to pick a readable size from a ladder
 */
export const derivedUnit = (dims, si, hint = {}) => {
  const key = dimsKey(dims)
  const cat = hint.fuel && key === 'L2' ? 'per100' : CATEGORY_BY_DIMS.get(key)
  if (!cat || cat === 'temperature') return null
  const resultCat = cat === 'per100' ? 'fueleconomy' : cat
  // Data sizes and rates: the largest unit that keeps the amount at least 1
  const ladder = LADDERS[cat]?.map(lookupUnit)
  if (ladder && hint.amount) {
    const size = hint.amount.abs().mul(si)
    const unit = [...ladder].reverse().find((u) => size.gte(u.si)) ?? ladder[0]
    return { unit, scale: si.div(unit.si) }
  }
  // Times: the largest unit in which the amount is whole ("100 min", "2 h")
  if (cat === 'time' && hint.amount) {
    const size = hint.amount.mul(si)
    const unit = TIME_LADDER.map(lookupUnit).find((u) => {
      const n = size.div(u.si)
      return n.abs().gte(1) && n.isInteger()
    })
    if (unit) return { unit, scale: si.div(unit.si) }
  }
  const parts = (hint.operands ?? []).flatMap(componentsOf)
  const candidates = PREFERRED[cat].map(lookupUnit)
  // A unit with exactly this factor; then one the operands use; then the base
  const match =
    [...parts, ...candidates].find(
      (u) => u.cat === resultCat && sameDims(u.dims, dims) && close(u.si, si),
    ) ?? parts.find((u) => u.cat === resultCat && sameDims(u.dims, dims))
  if (match) return { unit: match, scale: si.div(match.si) }
  return { unit: candidates[0], scale: si.div(candidates[0].si) }
}
