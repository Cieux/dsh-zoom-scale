// Fallback-suite: the client half carries its own geometry shim for the case where the head script
// never ran (`window.__dshzs` absent). This file pins the parts it shares with `lib/shim.cjs` —
// rects, window metrics and pointer coordinates — so the two implementations cannot silently drift.
//
//   node --test browser/fallback.mjs
//
// CHROMIUM_PATH points at a system Chrome when the Playwright download is not available.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const CLIENT = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const SHIM = readFileSync(new URL('../lib/shim.cjs', import.meta.url), 'utf8')

/** The two exported functions, without the CommonJS wrapper the page has no use for. */
const SHIM_BODY = SHIM
  .replace(/^"use strict";/, '')
  .replace(/Object\.defineProperty\(exports[\s\S]*?exports\.installScaleShim = installScaleShim;/, '')

const WIDTH = 1200
const HEIGHT = 900
const SCALES = [125, 150, 200]
const TOLERANCE = 0.5

const HTML = `<!doctype html><meta charset="utf-8">
<style>
  html,body{margin:0;padding:0}
  #box{position:absolute;left:100px;top:50px;width:400px;height:200px;background:#eee}
</style>
<div id="box">hello world</div>`

let browser

test.before(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] })
})
test.after(async () => { await browser.close() })

/** A page with the head shim installed at `scale`, the way index.js does it. */
async function pageWithShim(scale) {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } })
  await page.setContent(HTML)
  await page.evaluate(({ body, scale }) => {
    // eslint-disable-next-line no-new-func
    window.__shim = new Function(`${body}; return installScaleShim(${scale});`)()
  }, { body: SHIM_BODY, scale })
  return page
}

/**
 * A page that loads the real client artifact with no head shim and no stored preference, so its
 * module-level `applyZoom()` installs the fallback. The cookie is stubbed because `setContent`
 * pages have no writable document.cookie on an opaque origin.
 */
async function pageWithFallback(scale) {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } })
  await page.setContent(HTML)
  const result = await page.evaluate(({ client, scale }) => {
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get() { return `dshzs=${scale}` },
      set() {},
    })
    // Evaluate the artifact, then drive `apply` so the plugin's effect installs the fallback shim.
    // The module-level `applyZoom()` only writes `zoom`; nothing patches geometry without `apply`.
    let definition = null
    window.__ModuleLoader__ = { load: (def) => { definition = def } }
    // eslint-disable-next-line no-new-func
    new Function(client)()
    if (definition === null) return { ok: false, reason: 'module not registered' }
    const React = {
      createElement: () => null,
      Fragment: {},
      useState: (value) => [value, () => {}],
      useEffect: () => {},
      useRef: (value) => ({ current: value }),
      createContext: () => ({ Provider: null, Consumer: null }),
    }
    const mod = definition.factory((id) => (id === 'react' ? React : {}))
    const ctx = {
      effect(fn) {
        const dispose = fn()
        return typeof dispose === 'function' ? dispose : () => {}
      },
      locale: { register: () => () => {} },
      slots: { inject: () => {}, register: () => {} },
    }
    mod.apply(ctx)
    return { ok: true }
  }, { client: CLIENT, scale })
  assert.ok(result.ok, result.reason)
  return page
}

/** One measurement of the shared surface. */
function probe(page) {
  return page.evaluate(() => {
    const rect = document.getElementById('box').getBoundingClientRect()
    const event = new MouseEvent('mousemove', { clientX: 250, clientY: 150 })
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      pointerX: event.clientX,
      pointerY: event.clientY,
    }
  })
}

for (const scale of SCALES) {
  test(`the fallback and the head shim measure alike at ${scale}%`, async () => {
    assert.equal(typeof CLIENT, 'string')

    const shimPage = await pageWithShim(scale)
    const fallbackPage = await pageWithFallback(scale)

    try {
      const fromShim = await probe(shimPage)
      const fromFallback = await probe(fallbackPage)

      for (const key of Object.keys(fromShim)) {
        assert.ok(
          Math.abs(fromShim[key] - fromFallback[key]) <= TOLERANCE,
          `${key}: head shim ${fromShim[key]} vs fallback ${fromFallback[key]} at ${scale}%`,
        )
      }
    } finally {
      await shimPage.close()
      await fallbackPage.close()
    }
  })
}
