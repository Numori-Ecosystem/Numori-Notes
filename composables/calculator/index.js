// Vue wrapper around the calculator engine. The engine itself (./engine.js) is
// a pure function; this module owns the app-wide exchange rates and keeps them
// fresh.
import { ref, shallowRef } from 'vue'
import { FALLBACK_RATES } from './constants'
import { fetchExchangeRates } from './currency'
import { evaluateLines as evaluate } from './engine'

const exchangeRates = shallowRef({ ...FALLBACK_RATES })
const ratesFetched = ref(false)

/**
 * Load live rates. Codes the provider doesn't return (e.g. BTC, ETH) keep
 * their fallback values instead of disappearing.
 */
const refreshExchangeRates = async () => {
  const live = await fetchExchangeRates()
  if (!live) return
  exchangeRates.value = { ...FALLBACK_RATES, ...live }
  ratesFetched.value = true
}

// Auto-fetch rates once (non-blocking)
if (typeof window !== 'undefined') {
  refreshExchangeRates()
}

export const useCalculator = () => {
  const evaluateLines = (lines, options) =>
    evaluate(lines, { ...options, rates: exchangeRates.value })

  return {
    evaluateLines,
    fetchExchangeRates: refreshExchangeRates,
    ratesFetched,
    exchangeRates,
  }
}
