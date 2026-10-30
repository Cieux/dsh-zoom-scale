// The only test that exercises what the host actually ships: the head script assembled by
// `apply()`, escaped, and evaluated. A string-shape test cannot catch a shim that references a
// module-scope constant or a minifier that breaks the `toString()` splice — both show up here.
//
//   node --test test/inject.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { apply } from '../index.js'

const GLOBALS = [
  'Element',
  'Range',
  'MouseEvent',
  'WheelEvent',
  'Document',
  'CSSStyleSheet',
  'CSSMediaRule',
  'MutationObserver',
  'DOMRect',
  'DOMRectList',
  'DOMMatrix',
  'EventTarget',
  'Event',
  'MediaQueryListEvent',
  'HTMLElement',
  'SVGElement',
  'Node',
]

function mount() {
  // `pretendToBeVisual` matters: without it jsdom has no requestAnimationFrame, which is the exact
  // embedder shape the shim now degrades gracefully for.
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    pretendToBeVisual: true,
    url: 'http://127.0.0.1:5000/',
  })
  const window = dom.window

  if (typeof window.matchMedia !== 'function') {
    class StandInMediaQueryList extends window.EventTarget {
      constructor(media) {
        super()
        this._media = String(media)
      }
      get media() {
        return this._media
      }
      get matches() {
        return false
      }
      addListener() {}
      removeListener() {}
    }
    window.matchMedia = (query) => new StandInMediaQueryList(query)
  }

  for (const name of GLOBALS) {
    if (window[name] !== undefined) globalThis[name] = window[name]
  }
  globalThis.window = window
  globalThis.document = window.document
  // The head script also carries `restoreWindow`, which reads `location` (and `screen` once past
  // the protocol guard); the row is evaluated in this realm, so both have to resolve.
  globalThis.location = window.location
  globalThis.screen = window.screen
  globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window)
  globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window)
  delete globalThis.__dshzs
  return window
}

test('apply builds one escaped head row that installs the shim when evaluated', () => {
  const window = mount()
  const rows = []
  const ctx = {
    on(event, handler) {
      if (event === 'webserver/index-inject') handler(rows)
    },
  }

  apply(ctx, { scale: { get: () => 125 } })

  assert.equal(rows.length, 1, 'exactly one injection row')
  assert.equal(rows[0].kind, 'script')
  assert.equal(rows[0].placement, 'head')
  // The renderer splices the text verbatim; one unescaped `</script` would end the element early.
  assert.doesNotMatch(rows[0].text, /<\/script/i)

  window.eval(rows[0].text)

  assert.equal(typeof globalThis.__dshzs?.get, 'function')
  assert.equal(globalThis.__dshzs.get(), 125)
  assert.match(window.document.head.querySelector('style').textContent, /--dshzs-scale:1\.25/)
  assert.equal(window.document.documentElement.getAttribute('data-dshzs'), '125')

  globalThis.__dshzs.dispose()
})

test('evaluating the row twice hands the page over instead of stacking shims', () => {
  const window = mount()
  const rows = []
  apply({ on: (event, handler) => event === 'webserver/index-inject' && handler(rows) }, { scale: { get: () => 100 } })
  const text = rows[0].text

  window.eval(text)
  window.eval(text)

  // A second install disposes the previous one: one style element, one service object.
  assert.equal(window.document.head.querySelectorAll('style').length, 1)
  assert.equal(typeof globalThis.__dshzs?.get, 'function')

  globalThis.__dshzs.dispose()
})
