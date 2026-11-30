import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { buildCsp, connectSourcesFromHtml, inlineScriptHashes } from '../csp.js'

const sha = (text) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

const page = `<!DOCTYPE html><html><head>
<script type="importmap">{"imports":{"#entry":"/_nuxt/a.js"}}</script>
<script type="module" src="/_nuxt/a.js"></script>
<script>window.__NUXT__={};window.__NUXT__.config={public:{apiBase:"https://api.example.com",collabWsUrl:"wss://crdt.example.com/notes"}}</script>
<script type="application/json" id="__NUXT_DATA__">[1,2]</script>
</head></html>`

describe('inlineScriptHashes', () => {
  it('hashes inline scripts and import maps, not external or JSON scripts', () => {
    const hashes = inlineScriptHashes(page)
    expect(hashes).toHaveLength(2)
    expect(hashes[0]).toBe(sha('{"imports":{"#entry":"/_nuxt/a.js"}}'))
  })
})

describe('connectSourcesFromHtml', () => {
  it('allows the API (http and websocket) and the collab service', () => {
    expect(connectSourcesFromHtml(page)).toEqual([
      'https://api.example.com',
      'wss://api.example.com',
      'wss://crdt.example.com',
    ])
  })

  it('adds nothing when the app uses its own origin', () => {
    expect(connectSourcesFromHtml('<script>config={public:{apiBase:""}}</script>')).toEqual([])
  })
})

describe('buildCsp', () => {
  const csp = buildCsp(page)
  const directive = (name) => csp.split('; ').find((d) => d.startsWith(`${name} `))

  it('never allows inline or eval scripts', () => {
    expect(directive('script-src')).not.toMatch(/'unsafe-inline'|'unsafe-eval'/)
    expect(directive('script-src')).toMatch(/'wasm-unsafe-eval'/)
  })

  it('lets the app reach exchange rates and its own services', () => {
    expect(directive('connect-src')).toMatch(/https:\/\/open\.er-api\.com/)
    expect(directive('connect-src')).toMatch(/wss:\/\/crdt\.example\.com/)
  })

  it('blocks plugins and framing', () => {
    expect(directive('object-src')).toBe("object-src 'none'")
    expect(directive('frame-ancestors')).toBe("frame-ancestors 'none'")
  })
})
