// Geometry suite: at 125 %, 150 % and 200 % the page must measure exactly like the same page rendered
// natively in a proportionally smaller window.
//
// That is the whole contract of the shim — CSS zoom plus these conversions has to be
// indistinguishable from the browser zoom the renderer does not offer:
//
//   shim at 125 % in a 1200x800 window  ≡  no zoom at all in a 960x640 window
//
// One oracle for every case: probe both pages, compare the snapshots. A conversion that is missing,
// doubled, or applied in the wrong direction shows up as a number that moved, which is what 600
// lines of monkey-patching otherwise never tells you.
//
//   node --test browser/geometry.mjs
//
// CHROMIUM_PATH points at a system Chrome when the Playwright download is not available.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { chromium } from 'playwright'

const SHIM = readFileSync(new URL('../lib/shim.cjs', import.meta.url), 'utf8')

/** The two exported functions, without the CommonJS wrapper the page has no use for. */
const SHIM_BODY = SHIM
  .replace(/^"use strict";/, '')
  .replace(/Object\.defineProperty\(exports[\s\S]*?exports\.installScaleShim = installScaleShim;/, '')

/** The window the zoomed page gets; the reference page gets it divided by the scale. */
const WIDTH = 1200
const HEIGHT = 900
const SCALES = [125, 150, 200]

/** Half a CSS pixel: glyph and line metrics land on different subpixel boundaries once zoomed. */
const TOLERANCE = 0.5

const HTML = `<!doctype html><meta charset="utf-8">
<style>
  html,body{margin:0;padding:0}
  #box{position:absolute;left:100px;top:50px;width:400px;height:200px;background:#eee}
  #vw{width:100vw;height:10px}
  #vh{height:100vh;width:10px}
  #scroller{width:200px;height:100px;overflow:auto}
  #scroller div{width:900px;height:900px}
  #tall{height:3000px}
  @media (min-width:1000px){#mq{outline:3px solid red}}
</style>
<div id="box">hello world</div>
<div id="vw"></div><div id="vh"></div>
<div id="scroller"><div></div></div><div id="tall"></div><div id="mq"></div>`

let browser

test.before(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] })
})
test.after(async () => { await browser.close() })

/**
 * A page with the shim installed at `scale`, exactly as the head script in index.js does it.
 * @param {object} options - window size, scale and simulated display density.
 * @returns {Promise<import('playwright').Page>} the page, with `window.__shim` set.
 */
async function open({ width = WIDTH, height = HEIGHT, scale = 100, deviceScaleFactor = 1, shim = true }) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor })
  await page.setContent(HTML)
  await page.evaluate(({ body, scale, shim }) => {
    // eslint-disable-next-line no-new-func
    window.__install = (percent) => new Function(`${body}; return installScaleShim(${percent});`)()
    window.__shim = shim ? window.__install(scale) : null
  }, { body: SHIM_BODY, scale, shim })
  return page
}

/** Everything the shim claims to convert, read in a fixed order. */
async function probe(page) {
  return page.evaluate(async () => {
    const box = document.getElementById('box')
    const scroller = document.getElementById('scroller')
    const rect = box.getBoundingClientRect()
    const rects = box.getClientRects()

    // Scrolling round-trip: the value that goes in has to come back out.
    window.scrollTo(0, 200)
    scroller.scrollTop = 100

    // An inline viewport unit, converted once the observer has seen it.
    const inline = document.createElement('div')
    inline.style.width = '100vw'
    document.body.append(inline)

    // A rule built at runtime, the way a CSS-in-JS library does it.
    const sheet = new CSSStyleSheet()
    sheet.insertRule('#tall{width:10vh}', 0)
    document.adoptedStyleSheets = [sheet]
    await new Promise((resolve) => setTimeout(resolve, 0))

    const snapshot = {
      rect: [rect.x, rect.y, rect.width, rect.height],
      rectsLength: rects.length,
      rectsItemWidth: rects.item(0) && rects.item(0).width,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      clientWidth: document.documentElement.clientWidth,
      vvWidth: window.visualViewport.width,
      vvHeight: window.visualViewport.height,
      scrollY: window.scrollY,
      scrollX: window.scrollX,
      scrollHeight: document.scrollingElement.scrollHeight,
      scrollWidth: document.scrollingElement.scrollWidth,
      scrollerScrollTop: scroller.scrollTop,
      currentCSSZoom: box.currentCSSZoom,
      vw: document.getElementById('vw').getBoundingClientRect().width,
      vh: document.getElementById('vh').getBoundingClientRect().height,
      hit: (document.elementFromPoint(150, 100) || {}).id,
      caret: (document.caretRangeFromPoint(150, 100) || {}).startOffset,
      mqWidth: matchMedia('(min-width:1000px)').matches,
      mqEm: matchMedia('(min-width:40em)').matches,
      // 2.2dppx sits between the 2x display and the ratio this shim reports at 125 %, which is
      // exactly the band a divided bound flips.
      mqMinResolution: matchMedia('(min-resolution:2.2dppx)').matches,
      mqMaxResolution: matchMedia('(max-resolution:2.2dppx)').matches,
      mqPlain: matchMedia('(prefers-reduced-motion:reduce)').media,
      // The match result, not the computed outline: Chromium reports outline-width in window
      // pixels under zoom, which is a getComputedStyle behaviour no conversion covers.
      cssMediaRule: matchMedia('(min-width:1000px)').matches,
      inlineComputed: getComputedStyle(inline).width,
      runtimeWidth: getComputedStyle(document.getElementById('tall')).width,
    }
    inline.remove()
    window.scrollTo(0, 0)
    scroller.scrollTop = 0
    return snapshot
  })
}

/** Deep compare, with a CSS-pixel tolerance on numbers and identity everywhere else. */
function expectSame(actual, expected, path = '') {
  const problems = []
  for (const key of Object.keys(expected)) {
    const a = actual[key]
    const e = expected[key]
    const where = path ? `${path}.${key}` : key
    if (typeof e === 'number' && typeof a === 'number') {
      if (!(Math.abs(a - e) <= TOLERANCE)) problems.push(`${where}: got ${a}, want ${e}`)
    } else if (!isDeepStrictEqual(a, e)) {
      problems.push(`${where}: got ${JSON.stringify(a)}, want ${JSON.stringify(e)}`)
    }
  }
  // One assertion so the run reports every mismatched probe, not just the first.
  assert.deepEqual(problems, [], 'mismatched probes')
}

for (const deviceScaleFactor of [1, 2]) {
  for (const scale of SCALES) {
    test(`${scale}% in ${WIDTH}x${HEIGHT} matches 100% in ${WIDTH / (scale / 100)}x${HEIGHT / (scale / 100)} (display ${deviceScaleFactor}x)`, async () => {
      const reference = await open({ width: WIDTH / (scale / 100), height: HEIGHT / (scale / 100), deviceScaleFactor })
      const expected = await probe(reference)
      await reference.close()

      const page = await open({ scale, deviceScaleFactor })
      const actual = await probe(page)
      await page.close()

      // devicePixelRatio is deliberately not the reference's: the shim multiplies it so canvas
      // backing stores stay sharp, which is the one place the two pages must differ.
      delete expected.dpr
      delete actual.dpr
      expectSame(actual, expected)
    })
  }
}

test('at 100 % the shim is a no-op', async () => {
  const plain = await open({ shim: false })
  const expected = await probe(plain)
  await plain.close()

  const page = await open({ scale: 100 })
  const actual = await probe(page)
  await page.close()
  assert.deepEqual(actual, expected)
})

test('a scale change after a 100 % mount converts the sheets', async () => {
  // At 100 % the full pass is deferred until something needs it, so this transition is what primes
  // it; the result has to match a page that was installed zoomed from the start.
  const control = await open({ scale: 125 })
  const expected = await probe(control)
  await control.close()

  const page = await open({ scale: 100 })
  await page.evaluate(() => window.__shim.set(125))
  const actual = await probe(page)
  await page.close()

  delete expected.dpr
  delete actual.dpr
  expectSame(actual, expected)
})

test('a scale change moves an open list and keeps rects in layout pixels', async () => {
  const page = await open({ scale: 125 })
  const out = await page.evaluate(async () => {
    const mq = matchMedia('(min-width:1000px)')
    const before = { matches: mq.matches, width: document.getElementById('box').getBoundingClientRect().width }
    let changes = 0
    mq.addEventListener('change', () => { changes += 1 })
    window.__shim.set(150)
    await new Promise((resolve) => setTimeout(resolve, 32))
    return { before, after: { matches: mq.matches, width: document.getElementById('box').getBoundingClientRect().width }, changes }
  })
  await page.close()
  // 1000 x 1.25 = 1250 and 1000 x 1.5 = 1500, both wider than the 1200 px window.
  assert.equal(out.before.matches, false)
  assert.equal(out.after.matches, false)
  assert.equal(out.before.width, 400)
  assert.equal(out.after.width, 400, 'a rect read after the change is still in layout pixels')
})

test('a stand-in list keeps the native shape', async () => {
  const page = await open({ scale: 125 })
  const shape = await page.evaluate(() => {
    const mq = matchMedia('(min-width: 1000px)')
    return {
      isMQL: mq instanceof MediaQueryList,
      tag: Object.prototype.toString.call(mq),
      media: mq.media,
      onchange: 'onchange' in mq,
      legacy: typeof mq.addListener === 'function',
    }
  })
  await page.close()
  assert.equal(shape.isMQL, true, 'instanceof MediaQueryList')
  assert.equal(shape.tag, '[object MediaQueryList]')
  assert.equal(shape.media, '(min-width: 1000px)', 'media reports the query as written, serialized')
  assert.equal(shape.onchange, true)
  assert.equal(shape.legacy, true)
})

test('a stand-in list dispatches change the way a MediaQueryList does', async () => {
  const page = await open({ scale: 125 })
  const seen = await page.evaluate(async () => {
    // 900 x 1.25 = 1125 is inside the 1200 px window, 900 x 1.5 = 1350 is outside: every step below
    // flips it, in both directions.
    const mq = matchMedia('(min-width:900px)')
    const log = []
    mq.onchange = (event) => log.push(`onchange:${event.matches}:${event.media}`)
    mq.addEventListener('change', () => log.push('once'), { once: true })
    mq.addEventListener('change', () => log.push('kept'))
    const controller = new AbortController()
    mq.addEventListener('change', () => log.push('aborted'), { signal: controller.signal })
    mq.addListener(() => log.push('legacy'))

    const flip = async (scale) => {
      window.__shim.set(scale)
      await new Promise((resolve) => setTimeout(resolve, 32))
    }
    await flip(150)
    await flip(100)
    controller.abort()
    await flip(150)
    mq.onchange = null
    await flip(100)
    return log
  })
  await page.close()
  const count = (name) => seen.filter((entry) => entry.startsWith(name)).length
  assert.equal(count('onchange'), 3, 'onchange runs on every flip until it is cleared')
  assert.equal(count('once'), 1, 'a once registration runs exactly once')
  assert.equal(count('kept'), 4)
  assert.equal(count('aborted'), 2, 'an aborted registration is gone after the abort')
  assert.equal(count('legacy'), 4, 'addListener keeps working')
  assert.ok(seen.includes('onchange:false:(min-width: 900px)'), 'media reports the query as written')
})

test('dispose leaves no trace, and a second dispose is a no-op', async () => {
  const page = await open({ scale: 125 })
  const out = await page.evaluate(() => {
    const zoomed = getComputedStyle(document.documentElement).zoom
    window.__shim.dispose()
    const after = {
      zoom: getComputedStyle(document.documentElement).zoom,
      global: typeof window.__dshzs,
      rect: document.getElementById('box').getBoundingClientRect().width,
      vh: getComputedStyle(document.getElementById('vh')).height,
    }
    window.__dshzs = window.__shim
    window.__shim.dispose()
    return { zoomed, after, again: typeof window.__dshzs }
  })
  await page.close()
  assert.equal(out.zoomed, '1.25')
  assert.equal(out.after.zoom, '1')
  assert.equal(out.after.global, 'undefined')
  assert.equal(out.after.rect, 400)
  assert.equal(out.after.vh, '900px', 'the converted viewport unit is restored, not left as a calc()')
  assert.equal(out.again, 'object', 'a disposed instance must not delete a global it no longer owns')
})

// ---------------------------------------------------------------------------
// The two gaps 0.2.2 shipped with: entry rects in the wrong space, and shadow-root styles that were
// never scanned. Both are asserted here so they cannot come back.
// ---------------------------------------------------------------------------
test('IntersectionObserver entries share the space of getBoundingClientRect', async () => {
    const page = await open({ scale: 125 })
    const entry = await page.evaluate(() => new Promise((resolve) => {
      const io = new IntersectionObserver(([e]) => {
        io.disconnect()
        resolve({ width: e.boundingClientRect.width, rootWidth: e.rootBounds.width })
      })
      io.observe(document.getElementById('box'))
    }))
    await page.close()
    assert.equal(entry.width, 400)
    assert.equal(entry.rootWidth, 960)
  })

test('styles inside a shadow root are converted', async () => {
    const page = await open({ scale: 125 })
    const height = await page.evaluate(async () => {
      const host = document.createElement('div')
      document.body.append(host)
      const root = host.attachShadow({ mode: 'open' })
      root.innerHTML = '<style>div{height:100vh}</style><div></div>'
      await new Promise((resolve) => setTimeout(resolve, 0))
      return getComputedStyle(root.querySelector('div')).height
    })
    await page.close()
    assert.equal(height, '720px', '100vh left unconverted renders 1125 px tall at 125 %')
  })

// ---------------------------------------------------------------------------
// DSH 0.3.0's session panel docks on a ResizeObserver probe: it measures a `width:1px;
// max-width:1px` box and docks only while `entry.contentRect.width >= 1`. CSS zoom quantizes
// that box to 0.984375 at a fractional scale, so the panel vanished at every step but the ones
// that land on whole zoomed pixels (75/100/125/150/175/200). The quantized reading has to come
// back as the one pixel the author declared, at every scale.
// ---------------------------------------------------------------------------
test('a 1 px ResizeObserver probe reads as 1 px at every scale', async () => {
    const page = await open({ scale: 100 })
    const out = await page.evaluate(async () => {
      const probe = document.createElement('div')
      probe.style.cssText = 'position:absolute;width:1px;max-width:1px;height:0;visibility:hidden'
      document.body.append(probe)
      const read = () => new Promise((resolve) => {
        const ro = new ResizeObserver(([entry]) => {
          ro.disconnect()
          resolve({
            contentRect: entry.contentRect.width,
            contentBox: entry.contentBoxSize[0].inlineSize,
            borderBox: entry.borderBoxSize[0].inlineSize,
            rect: probe.getBoundingClientRect().width,
          })
        })
        ro.observe(probe)
      })
      const seen = []
      for (const scale of [75, 80, 95, 105, 110, 115, 130, 145, 160, 185, 200]) {
        window.__shim.set(scale)
        const entry = await read()
        seen.push({ scale, ...entry })
      }
      probe.remove()
      return seen
    })
    await page.close()
    for (const entry of out) {
      assert.equal(entry.contentRect, 1, `contentRect.width at ${entry.scale}%`)
      assert.equal(entry.contentBox, 1, `contentBoxSize.inlineSize at ${entry.scale}%`)
      assert.equal(entry.borderBox, 1, `borderBoxSize.inlineSize at ${entry.scale}%`)
      assert.equal(entry.rect, 1, `getBoundingClientRect().width at ${entry.scale}%`)
    }
  })

test('snapping does not round an ordinary fractional length', async () => {
    const page = await open({ scale: 110 })
    const width = await page.evaluate(() => new Promise((resolve) => {
      const box = document.createElement('div')
      box.style.cssText = 'position:absolute;width:10.4px;height:0;visibility:hidden'
      document.body.append(box)
      const ro = new ResizeObserver(([entry]) => {
        ro.disconnect()
        resolve(entry.contentRect.width)
      })
      ro.observe(box)
    }))
    await page.close()
    assert.ok(Math.abs(width - 10.4) < 0.03, `10.4 px stays ~10.4 px, got ${width}`)
  })
