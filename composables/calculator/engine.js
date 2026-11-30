// Calculator engine: a pure function from note lines to per-line results.
//
// evaluateLines() has no module-level state and no Vue dependency. Everything a
// note can read or change (variables, "prev", em/rem, ppi) lives in a context
// created for that call, and inputs that vary (exchange rates, the current
// time) are passed in. The Vue wrapper is in ./index.js.
import { CURRENCY_SYMBOL_RE, unitConversions } from './constants'
import { evaluateMath, formatResult } from './math'
import { handleUnitExpression, findUnitCategory } from './units'
import { handleCurrencyExpression } from './currency'
import { formatDateTime, handleTimezoneExpression, handleDateExpression } from './datetime'

import { aggregate } from './aggregation'
import { extractTrailingNumber } from './extract'

import { createContext, isUnitVariable } from './context'

// Digit-group commas: "1,000", "12,345.6", "1,234,567". "1,5" is left alone.
const THOUSANDS_COMMA_RE = /(?<=\d),(?=\d{3}(?!\d))/g

// A line that is only digits and operators. If it fails to evaluate (e.g.
// division by zero) it gets no result, rather than its last number.
const PURE_MATH_RE = /^[\d\s.,_+\-*/^%()<>=!&|~]+$/

const hasVariable = (ctx, name) => Object.hasOwn(ctx.variables, name)

// Dimensional analysis: distance / fuel_economy → volume
// e.g., 100 km / 60 mpl → litres
const computeDimensionalDivision = (leftVar, rightVar, ctx) => {
  const leftInfo = findUnitCategory(leftVar.unit, ctx)
  const rightInfo = findUnitCategory(rightVar.unit, ctx)
  if (!leftInfo || !rightInfo) return null

  // distance / fuel_economy = volume
  if (leftInfo.category === 'length' && rightInfo.category === 'fueleconomy') {
    // Convert distance to km (base for fuel economy is kpl = km per litre)
    const distanceKm = (leftVar.value * leftInfo.factor) / 1000 // factor gives meters, /1000 for km
    // Convert fuel economy to kpl (base)
    const fuelFactor = unitConversions.fueleconomy[rightVar.unit.toLowerCase()]
    if (fuelFactor === undefined) return null

    // l/100km is stored as -1: kpl = 100 / value
    const kpl = fuelFactor === -1 ? 100 / rightVar.value : rightVar.value * fuelFactor

    // fuel = distance_km / kpl → litres
    const litres = distanceKm / kpl

    // Determine display unit based on fuel economy unit
    const feUnit = rightVar.unit.toLowerCase()
    let displayUnit = 'l'
    let displayValue = litres
    if (['mpg', 'miles per gallon', 'kpg', 'km per gallon'].includes(feUnit)) {
      // US gallons
      displayUnit = 'gal'
      displayValue = litres / 3.78541
    } else if (['mpg_uk', 'miles per uk gallon', 'kpg_uk', 'km per uk gallon'].includes(feUnit)) {
      // UK gallons
      displayUnit = 'gal'
      displayValue = litres / 4.54609
    }

    return {
      value: displayValue,
      display: `${formatResult(displayValue)} ${displayUnit}`,
      unit: displayUnit,
      category: 'volume',
    }
  }

  return null
}

const formatInBase = (value, prefix, radix) => {
  const int = Math.round(value)
  const digits = Math.abs(int).toString(radix).toUpperCase()
  return `${int < 0 ? '-' : ''}${prefix}${digits}`
}

const evaluateExpression = (input, index, allResults, ctx) => {
  // Strip inline comments: // to end of line, then double-quoted text
  let cleanInput = input.replace(/\/\/.*$/, '').trim()
  cleanInput = cleanInput.replace(/"[^"]*"/g, '').trim()
  if (!cleanInput) cleanInput = input
  cleanInput = cleanInput.replace(/\bfor\s+the\b/gi, '').trim()
  cleanInput = cleanInput.replace(THOUSANDS_COMMA_RE, '')
  const cleanLower = cleanInput.toLowerCase().trim()
  const { rates } = ctx

  // Variable assignment — check BEFORE sum/total to avoid "total = X" being caught as sum
  if (
    cleanInput.includes('=') &&
    !cleanInput.includes('==') &&
    !cleanInput.includes('<=') &&
    !cleanInput.includes('>=')
  ) {
    const eqIdx = cleanInput.indexOf('=')
    const varName = cleanInput.substring(0, eqIdx).trim()
    const expression = cleanInput.substring(eqIdx + 1).trim()

    if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(varName)) {
      const percentMatch = expression.match(/^(\d+(?:\.\d+)?)\s*%$/)
      if (percentMatch) {
        const percentValue = parseFloat(percentMatch[1])
        ctx.variables[varName] = `${percentValue}%`
        return { value: percentValue, display: `${percentValue}%`, hideResult: true }
      }

      const result = evaluateExpression(expression, index, allResults, ctx)

      // Store with currency metadata if applicable
      let stored = result.value
      if (result.display && result.display.includes(' ')) {
        const lastPart = result.display.split(' ').at(-1)
        if (rates[lastPart]) {
          stored = { value: result.value, currency: lastPart }
        } else if (result.unit) {
          // Store unit metadata for unit-aware variables
          stored = { value: result.value, unit: result.unit, category: result.category || null }
        }
      }
      ctx.variables[varName] = stored

      if (varName === 'em' || varName === 'rem') ctx.css[varName] = result.value
      if (varName === 'ppi') ctx.ppi = result.value

      return result
    }
  }

  // Sum / sub with optional checkbox filter and operation:
  // "sum", "sum checked", "sum in EUR", "sum checked in EUR", "sum * 2", "sum checked - 5"
  for (const keyword of ['sum', 'sub']) {
    if (hasVariable(ctx, keyword)) continue
    const result = evaluateAggregation(keyword, cleanInput, cleanLower, index, allResults, ctx)
    if (result) return result
  }

  // Average
  if (cleanLower === 'average' || cleanLower === 'avg') {
    return aggregationResult(aggregate('avg', index, allResults, ctx))
  }
  if (cleanLower.startsWith('average ') || cleanLower.startsWith('avg ')) {
    const avg = aggregate('avg', index, allResults, ctx).value
    const expression = cleanInput.replace(/^(average|avg)\s+/i, `${avg} `)
    const result = evaluateMath(expression, ctx)
    return { value: result, display: formatResult(result) }
  }

  // Timezone conversion
  const tzResult = handleTimezoneExpression(cleanInput, ctx)
  if (tzResult) return tzResult

  // Date/time handling
  const dateResult = handleDateExpression(cleanInput, ctx)
  if (dateResult) return dateResult

  // fromunix
  const fromunixMatch = cleanInput.match(/fromunix\s*\(([^)]+)\)/i)
  if (fromunixMatch) {
    const timestamp = parseFloat(fromunixMatch[1])
    return {
      value: timestamp,
      display: formatDateTime(new Date(timestamp * 1000)),
      isDateTime: true,
    }
  }

  // Number format conversion: "X in hex/bin/oct/sci"
  const formatConvMatch = cleanInput.match(
    /^(.+?)\s+in\s+(hex|bin|oct|binary|octal|hexadecimal|sci|scientific)$/i,
  )
  if (formatConvMatch) {
    const sourceExpr = formatConvMatch[1].trim()
    const targetFormat = formatConvMatch[2].toLowerCase()
    try {
      let value
      try {
        value = evaluateMath(sourceExpr, ctx)
      } catch (_e) {
        const unitResult = handleUnitExpression(sourceExpr, ctx)
        if (unitResult.hasUnit || unitResult.isConverted) value = unitResult.value
        else {
          const currResult = handleCurrencyExpression(sourceExpr, ctx)
          value = currResult.hasCurrency ? currResult.value : evaluateMath(sourceExpr, ctx)
        }
      }
      if (targetFormat.startsWith('hex')) return { value, display: formatInBase(value, '0x', 16) }
      if (targetFormat.startsWith('bin')) return { value, display: formatInBase(value, '0b', 2) }
      if (targetFormat.startsWith('oct')) return { value, display: formatInBase(value, '0o', 8) }
      return { value, display: value.toExponential() }
    } catch (_e) {
      /* fall through */
    }
  }

  // Unit conversion (try before currency since some overlap)
  const unitResult = handleUnitExpression(cleanInput, ctx)
  if (unitResult.isConverted || unitResult.hasUnit) {
    return {
      value: unitResult.value,
      display: unitResult.unit
        ? `${formatResult(unitResult.value)} ${unitResult.unit}`
        : formatResult(unitResult.value),
      unit: unitResult.unit || null,
      category: unitResult.category || null,
      hideResult: unitResult.hasUnit && !unitResult.isConverted,
    }
  }

  // Currency
  const currencyResult = handleCurrencyExpression(cleanInput, ctx)
  if (currencyResult.isConverted || currencyResult.hasCurrency) {
    // Hide when it's just a simple currency value with no operation (e.g., "$30", "100 EUR", "-£300")
    // Show when there's a conversion or arithmetic (e.g., "$30 in EUR", "$30 + €20", "price * 2")
    // Use lookbehind to only match infix operators (after a digit/letter/symbol), not prefix negation
    const isCurrencyOperation =
      currencyResult.isConverted ||
      new RegExp(`(?<=[\\d\\w)]|${CURRENCY_SYMBOL_RE})\\s*[+\\-*/]`).test(cleanInput) ||
      /\b(times|multiplied\s+by|mul|plus|minus|subtract|without|divide|divide\s+by|and|with)\b/i.test(
        cleanInput,
      )
    return {
      value: currencyResult.value,
      display: currencyResult.currency
        ? `${formatResult(currencyResult.value)} ${currencyResult.currency}`
        : formatResult(currencyResult.value),
      currency: currencyResult.currency || null,
      hideResult: !isCurrencyOperation,
    }
  }

  // Dimensional analysis: distance / fuel_economy = volume
  // Detect expressions like "varA / varB" where vars have unit metadata
  const divMatch = cleanInput.match(/^([a-zA-Z_]\w*)\s*\/\s*([a-zA-Z_]\w*)$/)
  if (divMatch) {
    const leftVar = ctx.variables[divMatch[1]]
    const rightVar = ctx.variables[divMatch[2]]
    if (isUnitVariable(leftVar) && isUnitVariable(rightVar)) {
      const dimResult = computeDimensionalDivision(leftVar, rightVar, ctx)
      if (dimResult) return dimResult
    }
  }

  // Inline aggregation: replace sum/total/average/avg tokens within larger expressions
  // (standalone cases are handled above; this catches e.g. "Salary - sum", "2 * avg")
  const hasSumToken = /\bsum\b/i.test(cleanInput) && !hasVariable(ctx, 'sum')
  const hasTotalToken = /\btotal\b/i.test(cleanInput) && !hasVariable(ctx, 'total')
  const hasSubToken = /\bsub\b/i.test(cleanInput) && !hasVariable(ctx, 'sub')
  if (hasSumToken || hasTotalToken || hasSubToken) {
    let sumCurrency = null
    if (hasSumToken || hasTotalToken) {
      const sum = aggregate('sum', index, allResults, ctx)
      sumCurrency = sum.currency ?? null
      if (hasSumToken) cleanInput = cleanInput.replace(/\bsum\b/gi, `(${sum.value})`)
      if (hasTotalToken) cleanInput = cleanInput.replace(/\btotal\b/gi, `(${sum.value})`)
    }
    if (hasSubToken) {
      const sub = aggregate('sub', index, allResults, ctx)
      sumCurrency ??= sub.currency ?? null
      cleanInput = cleanInput.replace(/\bsub\b/gi, `(${sub.value})`)
    }
    if (sumCurrency) {
      const result = evaluateMath(cleanInput, ctx)
      return {
        value: result,
        display: `${formatResult(result)} ${sumCurrency}`,
        currency: sumCurrency,
      }
    }
  }
  const hasAvgToken = /\baverage\b/i.test(cleanInput) && !hasVariable(ctx, 'average')
  const hasAvgShortToken = /\bavg\b/i.test(cleanInput) && !hasVariable(ctx, 'avg')
  if (hasAvgToken || hasAvgShortToken) {
    const avgValue = aggregate('avg', index, allResults, ctx).value
    if (hasAvgToken) cleanInput = cleanInput.replace(/\baverage\b/gi, `(${avgValue})`)
    if (hasAvgShortToken) cleanInput = cleanInput.replace(/\bavg\b/gi, `(${avgValue})`)
  }

  // Regular math
  const value = evaluateMath(cleanInput, ctx)

  // Hide result when input is just a plain number, variable, or constant — no operation performed
  const isPlainNumber = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(cleanInput)
  const isScaledNumber =
    /^-?\d+(\.\d+)?\s*([kK]|M|thousand|thousands|million|millions|billion|billions|trillion|trillions)$/i.test(
      cleanInput,
    )
  const isHexBinOct = /^0[xXbBoO][0-9a-fA-F]+$/.test(cleanInput)
  const isVariableRef =
    /^[a-zA-Z_]\w*$/.test(cleanInput) &&
    (hasVariable(ctx, cleanInput) || /^(pi|e|tau|phi|prev)$/i.test(cleanInput))
  const hideResult = isPlainNumber || isScaledNumber || isHexBinOct || isVariableRef

  return { value, display: formatResult(value), hideResult }
}

// An aggregate as an expression result: "8 km", "120 EUR", "42"
const aggregationResult = ({ value, currency, unit, category }) => {
  const suffix = currency ?? unit
  return {
    value,
    display: suffix ? `${formatResult(value)} ${suffix}` : formatResult(value),
    ...(currency && { currency }),
    ...(unit && { unit, category }),
  }
}

/**
 * "sum"/"sub" over the block above, optionally filtered by checkbox state,
 * converted to a currency or unit, or followed by an operation. Returns null
 * if the line doesn't start with the keyword.
 */
const evaluateAggregation = (keyword, cleanInput, cleanLower, index, allResults, ctx) => {
  // "sum", "sum checked", "sum unchecked"
  const bareMatch = cleanLower.match(new RegExp(`^${keyword}(?:\\s+(checked|unchecked))?$`))
  if (bareMatch) {
    const filter = bareMatch[1] ?? null
    return aggregationResult(aggregate(keyword, index, allResults, ctx, { filter }))
  }

  if (!cleanLower.startsWith(`${keyword} `)) return null

  // "sum checked …" / "sum unchecked …": filter, then a conversion or operation
  const filterOpMatch = cleanInput.match(
    new RegExp(`^${keyword}\\s+(checked|unchecked)\\s+(.+)$`, 'i'),
  )
  const filter = filterOpMatch?.[1]?.toLowerCase() ?? null
  const rest = filterOpMatch ? filterOpMatch[2].trim() : cleanInput.replace(/^\S+\s+/, '')

  // "sum in EUR", "sum checked in EUR", "sum in miles", "sum as sq ft"
  const convMatch = rest.match(/^(?:in|as)\s+(.+)$/i)
  if (convMatch) {
    const target = convMatch[1].trim()
    return aggregationResult(aggregate(keyword, index, allResults, ctx, { filter, target }))
  }

  // "sum * 2", "sum checked - 5"
  const { value } = aggregate(keyword, index, allResults, ctx, { filter })
  const result = evaluateMath(`${value} ${rest}`, ctx)
  return { value: result, display: formatResult(result) }
}

const evaluateLine = (line, index, allResults, ctx) => {
  const input = line.input
  if (!input) return

  if (input.startsWith('#')) {
    line.type = 'header'
    return
  }
  if (input.startsWith('//')) {
    line.type = 'comment'
    return
  }

  const applyResult = (result) => {
    line.result = result.display
    if (result.liveTime) {
      line.liveTime = true
      line.iana = result.iana || null
    }
    if (result.isDateTime) line.isDateTime = true
    ctx.previousResult = result.value
    ctx.previousResultCurrency = result.currency || null
  }

  // Label with calculation (but not time format like "2:30")
  const labelMatch = input.match(/^([^:]+):\s*(.+)$/)
  if (labelMatch && labelMatch[2] && !/^\d+$/.test(labelMatch[1].trim())) {
    line.type = 'label'
    try {
      const result = evaluateExpression(labelMatch[2].trim(), index, allResults, ctx)
      applyResult(result)
      // For labeled lines, only hide plain numbers/variables — always show unit values
      if (result.hideResult && !result.unit) line.hideResult = true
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
    const result = evaluateExpression(input, index, allResults, ctx)
    applyResult(result)
    if (result.hideResult) line.hideResult = true
  } catch (_error) {
    // Fallback 1: strip leading text label and retry expression evaluation
    // e.g. "Arwen 900 eur + 20 eur" → evaluate "900 eur + 20 eur" = 920 EUR
    const exprMatch = input.match(/^[a-zA-Z\s]+?(?=\d)(.+)$/)
    if (exprMatch) {
      const strippedExpr = exprMatch[1].trim()
      // Only retry if the stripped expression contains an operator (arithmetic, not just a plain value)
      if (/[+\-*/]/.test(strippedExpr)) {
        try {
          const result = evaluateExpression(strippedExpr, index, allResults, ctx)
          if (result.display) {
            line.type = 'label'
            applyResult(result)
            if (result.hideResult) line.hideResult = true
            return
          }
        } catch (_e) {
          /* fall through to extractTrailingNumber */
        }
      }
    }

    // A failed pure-math line ("10 / 0") has no result
    if (PURE_MATH_RE.test(input)) return

    // Fallback 2: extract trailing number (with optional currency) from plain text
    // e.g. "Arwen 900 eur" → 900 EUR, "transporte Kaisa 2000" → 2000
    const extracted = extractTrailingNumber(input, ctx.rates)
    if (extracted) {
      line.type = 'label'
      line.result = extracted.display
      line.hideResult = true
      ctx.previousResult = extracted.value
      ctx.previousResultCurrency = extracted.currency || null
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
 * @param {Date} [options.now] what "now", "today", etc. mean (default: current time)
 * @returns {{ input: string, result: string | null, error: null, type: string,
 *   hideResult?: boolean, liveTime?: boolean, iana?: string | null,
 *   isDateTime?: boolean }[]}
 */
export const evaluateLines = (inputLines, options = {}) => {
  const ctx = createContext(options)
  const results = []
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
    evaluateLine(line, index, results, ctx)
    results.push(line)
  })
  return results
}
