// Currency parsing, conversion, and exchange rate fetching
import { CURRENCY_SYMBOL_RE, currencyMap } from './constants'
import { SCALE_SUFFIX, SCALED_NUM_RE, applyScale } from './scales'
import { evaluateMath } from './math'

import { isCurrencyVariable } from './context'

const SYM = CURRENCY_SYMBOL_RE
const NUM = String.raw`(\d+(?:\.\d+)?)`

// Prefix symbol amount: "€50", "$2k". Groups: symbol, number, scale.
const PREFIX_SYMBOL_SRC = String.raw`(${SYM})\s*${NUM}\s*(${SCALE_SUFFIX})?`
// Postfix symbol amount: "50€", "2k$". Groups: number, scale, symbol.
const POSTFIX_SYMBOL_SRC = String.raw`${NUM}\s*(${SCALE_SUFFIX})?\s*(${SYM})`

// Code-based currency amounts like "56 EUR", "2k usd", "1.5M gbp", "56EUR"
const CODE_CURRENCY_SRC = String.raw`${NUM}\s*(${SCALE_SUFFIX})?\s*([a-zA-Z]+)`

const HAS_SYMBOL_RE = new RegExp(SYM)

/**
 * Resolve a code, name or symbol ("eur", "EUR", "euro", "€", "R$") to a
 * currency code. Letter-only keys are matched case-insensitively; symbols
 * exactly. Unknown tokens are upper-cased and checked against the rates.
 */
export const resolveCurrency = (token) => {
  const isSymbol = /[^\p{L}\p{N}]/u.test(token)
  return (
    currencyMap[token.toLowerCase()] ??
    (isSymbol ? currencyMap[token] : undefined) ??
    token.toUpperCase()
  )
}

// Replace code-based currency amounts (e.g. "56 EUR") with their USD value in an expression
const replaceCodeCurrencies = (expr, targetCurrency, rates) => {
  return expr.replace(new RegExp(CODE_CURRENCY_SRC, 'g'), (match, num, scale, code) => {
    const currency = resolveCurrency(code)
    const rate = rates[currency]
    if (rate) {
      const val = applyScale(num, scale)
      if (targetCurrency && currency === targetCurrency) return `(${val})`
      return `(${val / rate})`
    }
    return match
  })
}

// Find all code-based currency matches in an expression
const findCodeCurrencyMatches = (input, rates) => {
  const matches = []
  for (const m of input.matchAll(new RegExp(CODE_CURRENCY_SRC, 'g'))) {
    const currency = resolveCurrency(m[3])
    if (rates[currency]) matches.push({ value: applyScale(m[1], m[2]), currency })
  }
  return matches
}

const findSymbolMatches = (input) => {
  const matches = []
  for (const m of input.matchAll(new RegExp(PREFIX_SYMBOL_SRC, 'g'))) {
    matches.push({ symbol: m[1], value: applyScale(m[2], m[3]), currency: currencyMap[m[1]] })
  }
  for (const m of input.matchAll(new RegExp(POSTFIX_SYMBOL_SRC, 'g'))) {
    matches.push({ symbol: m[3], value: applyScale(m[1], m[2]), currency: currencyMap[m[3]] })
  }
  return matches
}

// Currency-tagged variables (and "prev", when the previous line had a currency)
// that appear in the expression
const findCurrencyVariables = (input, ctx) => {
  const found = []
  for (const [name, val] of Object.entries(ctx.variables)) {
    if (isCurrencyVariable(val) && new RegExp(`\\b${name}\\b`, 'i').test(input)) {
      found.push({ name, value: val.value, currency: val.currency })
    }
  }
  if (/\bprev\b/i.test(input) && ctx.previousResult !== null && ctx.previousResultCurrency) {
    found.push({ name: 'prev', value: ctx.previousResult, currency: ctx.previousResultCurrency })
  }
  return found
}

/**
 * Fetch live exchange rates (base USD). Returns null if every provider fails;
 * callers keep their current rates in that case.
 */
export const fetchExchangeRates = async () => {
  const tryFetch = async (url) => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.json()
  }

  // Primary: ExchangeRate-API (base USD)
  try {
    const data = await tryFetch('https://open.er-api.com/v6/latest/USD')
    if (data?.result === 'success' && data?.rates) return { ...data.rates, USD: 1 }
  } catch {
    /* fall through to secondary */
  }

  // Secondary: fawazahmed0/exchange-api
  const fawazPrimary = 'https://latest.currency-api.pages.dev/v1/currencies/usd.min.json'
  const fawazFallback =
    'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json'

  try {
    let data
    try {
      data = await tryFetch(fawazPrimary)
    } catch {
      data = await tryFetch(fawazFallback)
    }

    if (data?.usd) {
      const rates = {}
      for (const [code, rate] of Object.entries(data.usd)) {
        if (typeof rate === 'number') rates[code.toUpperCase()] = rate
      }
      return { ...rates, USD: 1 }
    }
  } catch {
    /* fall through */
  }

  console.warn('Failed to fetch exchange rates from all providers, using hardcoded fallback values')
  return null
}

export const parseCurrency = (input, rates) => {
  // "$30", "€50", "£100", "$2k", "€1.5M", "$3 million"
  const symbolMatch = input.match(new RegExp(`^(${SYM})\\s*${SCALED_NUM_RE}(.*)$`))
  if (symbolMatch) {
    return {
      value: applyScale(symbolMatch[2], symbolMatch[3]),
      currency: currencyMap[symbolMatch[1]],
      rest: symbolMatch[4].trim(),
    }
  }

  // "3€", "50£", "2k€", "1.5M€" (postfix symbol)
  const postfixMatch = input.match(new RegExp(`^${SCALED_NUM_RE}\\s*(${SYM})(.*)$`))
  if (postfixMatch) {
    return {
      value: applyScale(postfixMatch[1], postfixMatch[2]),
      currency: currencyMap[postfixMatch[3]],
      rest: postfixMatch[4].trim(),
    }
  }

  // "100 USD", "50 EUR", "2k EUR", "1.5M usd", "3 million eur", "100EUR"
  const codeMatch = input.match(
    new RegExp(`^(\\d+(?:\\.\\d+)?)\\s*(${SCALE_SUFFIX})?\\s*([a-zA-Z]+)(.*)$`),
  )
  if (codeMatch) {
    const currency = resolveCurrency(codeMatch[3].trim())
    if (rates[currency]) {
      return {
        value: applyScale(codeMatch[1], codeMatch[2]),
        currency,
        rest: codeMatch[4].trim(),
      }
    }
  }

  return null
}

export const convertCurrency = (value, fromCurrency, toCurrency, rates) => {
  const fromRate = rates[fromCurrency]
  const toRate = rates[toCurrency]
  if (!fromRate || !toRate) throw new Error('Unknown currency')
  return (value / fromRate) * toRate
}

// Collect all distinct currencies present in an expression context
const collectCurrencies = (symbolMatches, currencyVars, codeMatches) =>
  new Set([...symbolMatches, ...currencyVars, ...codeMatches].map((m) => m.currency))

// Replace all currency tokens in an expression with numeric values.
// If allSameCurrency is true, just strip symbols and use raw values.
// If mixed, convert everything to USD for intermediate calculation.
const replaceCurrencyTokens = (
  expr,
  symbolMatches,
  currencyVars,
  codeMatches,
  allSameCurrency,
  rates,
) => {
  const toNumber = (val, currency) => (allSameCurrency ? `(${val})` : `(${val / rates[currency]})`)

  let result = expr.replace(new RegExp(PREFIX_SYMBOL_SRC, 'g'), (_, symbol, num, scale) =>
    toNumber(applyScale(num, scale), currencyMap[symbol]),
  )
  result = result.replace(new RegExp(POSTFIX_SYMBOL_SRC, 'g'), (_, num, scale, symbol) =>
    toNumber(applyScale(num, scale), currencyMap[symbol]),
  )

  for (const cv of currencyVars) {
    result = result.replace(new RegExp(`\\b${cv.name}\\b`, 'gi'), toNumber(cv.value, cv.currency))
  }

  return replaceCodeCurrencies(
    result,
    allSameCurrency
      ? currencyVars[0]?.currency || symbolMatches[0]?.currency || codeMatches[0]?.currency
      : null,
    rates,
  )
}

// Two currency amounts joined by an operator: "$30 + €20", "30€ - 20$", "3€ * $2"
// Groups 1-3: first amount as prefix symbol, 4-6: as postfix; 7: operator;
// 8-10: second amount as prefix, 11-13: as postfix.
const CURRENCY_ARITH_RE = new RegExp(
  `^(?:${PREFIX_SYMBOL_SRC}|${POSTFIX_SYMBOL_SRC})\\s*([+\\-*/])\\s*(?:${PREFIX_SYMBOL_SRC}|${POSTFIX_SYMBOL_SRC})$`,
)

const applyOp = (a, op, b) => {
  if (op === '+') return a + b
  if (op === '-') return a - b
  if (op === '*') return a * b
  return a / b
}

export const handleCurrencyExpression = (input, ctx) => {
  const { rates } = ctx
  const noResult = {
    value: 0,
    currency: null,
    hasCurrency: false,
    isConverted: false,
  }

  // "$30 in EUR" or "€50 in USD" or "(a + $4) in GBP"
  const convMatch = input.match(new RegExp(`^(.+?)\\s+in\\s+([a-zA-Z]+|${SYM})$`, 'i'))
  if (convMatch) {
    const sourceExpr = convMatch[1].trim()
    const targetCurrency = resolveCurrency(convMatch[2].trim())
    const targetRate = rates[targetCurrency]

    if (targetRate) {
      const parsed = parseCurrency(sourceExpr, rates)
      if (parsed && !parsed.rest) {
        if (parsed.currency === targetCurrency) {
          return {
            value: parsed.value,
            currency: targetCurrency,
            hasCurrency: true,
            isConverted: false,
          }
        }
        const converted = convertCurrency(parsed.value, parsed.currency, targetCurrency, rates)
        return { value: converted, currency: targetCurrency, hasCurrency: true, isConverted: true }
      }

      const cvarsInSource = findCurrencyVariables(sourceExpr, ctx)
      const codeMatches = findCodeCurrencyMatches(sourceExpr, rates)

      if (HAS_SYMBOL_RE.test(sourceExpr) || cvarsInSource.length > 0 || codeMatches.length > 0) {
        const symbolMatches = findSymbolMatches(sourceExpr)
        const allCurrencies = collectCurrencies(symbolMatches, cvarsInSource, codeMatches)
        const allSame = allCurrencies.size === 1 && allCurrencies.has(targetCurrency)

        if (allSame) {
          // All source values are already in the target currency — just strip symbols and do plain math
          const expr = replaceCurrencyTokens(
            sourceExpr,
            symbolMatches,
            cvarsInSource,
            codeMatches,
            true,
            rates,
          )
          try {
            return {
              value: evaluateMath(expr, ctx),
              currency: targetCurrency,
              hasCurrency: true,
              isConverted: false,
            }
          } catch (_e) {
            /* fall through */
          }
        }

        // Mixed currencies — convert through USD
        const expr = replaceCurrencyTokens(
          sourceExpr,
          symbolMatches,
          cvarsInSource,
          codeMatches,
          false,
          rates,
        )
        try {
          return {
            value: evaluateMath(expr, ctx) * targetRate,
            currency: targetCurrency,
            hasCurrency: true,
            isConverted: true,
          }
        } catch (_e) {
          /* fall through */
        }
      }

      try {
        const value = evaluateMath(sourceExpr, ctx)
        const converted = convertCurrency(value, 'USD', targetCurrency, rates)
        return { value: converted, currency: targetCurrency, hasCurrency: true, isConverted: true }
      } catch (_e) {
        /* fall through */
      }
    }
  }

  // Currency arithmetic: "$30 + €20", "$2k + €500", "$1.5M - €200k", "30€ + 20$", "3€ + $2"
  const arith = input.match(CURRENCY_ARITH_RE)
  if (arith) {
    const sym1 = arith[1] ?? arith[6]
    const val1 = arith[1] ? applyScale(arith[2], arith[3]) : applyScale(arith[4], arith[5])
    const op = arith[7]
    const sym2 = arith[8] ?? arith[13]
    const val2 = arith[8] ? applyScale(arith[9], arith[10]) : applyScale(arith[11], arith[12])
    const cur1 = currencyMap[sym1]
    const cur2 = currencyMap[sym2]

    // Mixed currencies — convert the second operand to the first currency
    const operand2 = cur1 === cur2 ? val2 : convertCurrency(val2, cur2, cur1, rates)
    return {
      value: applyOp(val1, op, operand2),
      currency: cur1,
      hasCurrency: true,
      isConverted: false,
    }
  }

  // Simple currency: "$30", "€50"
  const parsed = parseCurrency(input, rates)
  if (parsed && !parsed.rest) {
    return { value: parsed.value, currency: parsed.currency, hasCurrency: true, isConverted: false }
  }

  const currencyVarsInExpr = findCurrencyVariables(input, ctx)
  const symbolMatches = findSymbolMatches(input)
  const codeCurrencyMatches = findCodeCurrencyMatches(input, rates)

  const hasCurrencyContext =
    currencyVarsInExpr.length > 0 || symbolMatches.length > 0 || codeCurrencyMatches.length > 0

  if (hasCurrencyContext) {
    // Determine primary currency by what appears first in the expression
    let primaryCurrency
    if (currencyVarsInExpr.length > 0) {
      primaryCurrency = currencyVarsInExpr[0].currency
    } else {
      const firstSymbolIdx =
        symbolMatches.length > 0 ? input.indexOf(symbolMatches[0].symbol) : Infinity
      const firstCodeIdx =
        codeCurrencyMatches.length > 0
          ? input.search(
              new RegExp(
                `\\d[\\d.]*\\s*(?:[kKM]|thousand|thousands|million|millions|billion|billions|trillion|trillions)?\\s*${codeCurrencyMatches[0].currency}`,
                'i',
              ),
            )
          : Infinity
      primaryCurrency =
        firstSymbolIdx <= firstCodeIdx ? symbolMatches[0].currency : codeCurrencyMatches[0].currency
    }

    const allCurrencies = collectCurrencies(symbolMatches, currencyVarsInExpr, codeCurrencyMatches)
    const allSameCurrency = allCurrencies.size === 1

    const expr = replaceCurrencyTokens(
      input,
      symbolMatches,
      currencyVarsInExpr,
      codeCurrencyMatches,
      allSameCurrency,
      rates,
    )

    try {
      const mathResult = evaluateMath(expr, ctx)
      const finalValue = allSameCurrency ? mathResult : mathResult * rates[primaryCurrency]
      return { value: finalValue, currency: primaryCurrency, hasCurrency: true, isConverted: false }
    } catch (_e) {
      /* fall through */
    }
  }

  return noResult
}
