/**
 * Content Security Policy for the web app (Nitro server) and the desktop app
 * (Electron). Shared here because this folder is packaged with Electron and
 * the server bundles it too.
 *
 * The calculator no longer evaluates note text as code, so scripts can be
 * limited to the app's own files: inline scripts in index.html are allowed by
 * their SHA-256 hash, never by 'unsafe-inline'. Network access is limited to
 * the app, its API and sync service (read from the built config) and the
 * exchange-rate providers.
 *
 * The policy is sent as Content-Security-Policy-Report-Only: browsers report
 * violations in the console without blocking anything. Switch REPORT_ONLY to
 * false once a release has run without reports.
 */
import { createHash } from 'node:crypto'

export const REPORT_ONLY = true
export const CSP_HEADER = REPORT_ONLY
  ? 'Content-Security-Policy-Report-Only'
  : 'Content-Security-Policy'

// Exchange-rate providers (composables/calculator/currency.js)
const RATE_SOURCES = [
  'https://open.er-api.com',
  'https://latest.currency-api.pages.dev',
  'https://cdn.jsdelivr.net',
]

/**
 * 'sha256-…' sources for the inline scripts in an HTML page. JSON data blocks
 * aren't executed, so they need none; import maps are covered by script-src.
 */
export const inlineScriptHashes = (html) => {
  const hashes = []
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(attrs)) continue
    if (/type\s*=\s*["']?application\/(?:ld\+)?json/i.test(attrs)) continue
    hashes.push(`'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`)
  }
  return hashes
}

const originOf = (url) => {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/**
 * Hosts the app connects to, from the runtime config Nuxt writes into
 * index.html: the API base (also polled for version.json) and the collab
 * WebSocket, explicit or derived from the API base as useCollabConfig does.
 */
export const connectSourcesFromHtml = (html) => {
  const read = (key) => html.match(new RegExp(`${key}:"([^"]*)"`))?.[1] ?? ''
  const sources = new Set()
  const api = originOf(read('apiBase'))
  if (api) {
    sources.add(api)
    sources.add(api.replace(/^http/, 'ws'))
  }
  const collab = originOf(read('collabWsUrl'))
  if (collab) sources.add(collab)
  return [...sources]
}

/** The policy for a page, given its HTML. */
export const buildCsp = (html, { frameAncestors = true } = {}) => {
  const directives = {
    'default-src': ["'self'"],
    // Automerge (collaborative editing) compiles WebAssembly
    'script-src': ["'self'", "'wasm-unsafe-eval'", ...inlineScriptHashes(html)],
    // CodeMirror and the editor set styles at runtime
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    'font-src': ["'self'", 'data:'],
    'connect-src': ["'self'", ...connectSourcesFromHtml(html), ...RATE_SOURCES],
    'worker-src': ["'self'", 'blob:'],
    'manifest-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
  }
  // Only meaningful as an HTTP header, not in Electron's local protocol
  if (frameAncestors) directives['frame-ancestors'] = ["'none'"]
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${[...new Set(values)].join(' ')}`)
    .join('; ')
}
