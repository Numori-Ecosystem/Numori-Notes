/**
 * Sends the Content Security Policy (see electron/csp.js) with the web app's
 * pages, including the prerendered index.html, which Nitro serves before any
 * middleware runs; hence a response hook rather than middleware.
 *
 * The policy depends on the built index.html (its inline script hashes and API
 * addresses), so it is computed once from that file. In development, or if the
 * file can't be found, no policy is sent.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { CSP_HEADER, buildCsp } from '../../electron/csp.js'

const loadPolicy = () => {
  // The production server runs from the project root (Dockerfile WORKDIR)
  for (const path of ['.output/public/index.html', 'public/index.html']) {
    try {
      return buildCsp(readFileSync(resolve(process.cwd(), path), 'utf8'))
    } catch {
      /* try the next location */
    }
  }
  return ''
}

export default defineNitroPlugin((nitroApp) => {
  if (import.meta.dev) return
  let policy
  nitroApp.hooks.hook('beforeResponse', (event) => {
    if (getRequestURL(event).pathname.startsWith('/api/')) return
    policy ??= loadPolicy()
    if (policy) setResponseHeader(event, CSP_HEADER, policy)
  })
})
