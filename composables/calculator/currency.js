// Currency resolution, conversion, and exchange rate fetching
import { currencyMap } from './constants'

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

/** Convert an amount (a Decimal) between currencies through their USD rates. */
export const convertCurrency = (value, fromCurrency, toCurrency, rates) => {
  if (fromCurrency === toCurrency) return value
  const fromRate = rates[fromCurrency]
  const toRate = rates[toCurrency]
  if (!fromRate || !toRate) throw new Error('Unknown currency')
  return value.div(fromRate).mul(toRate)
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
