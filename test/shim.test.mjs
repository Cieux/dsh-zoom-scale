import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import jsdom from 'jsdom';

const require = createRequire(import.meta.url);
const { installScaleShim, scaleViewportUnits } = require('../lib/shim.cjs');
const { JSDOM } = jsdom;

// The shim warns about APIs jsdom does not implement (VisualViewport, SVGGraphicsElement);
// those warnings are expected here and would bury the assertions in CI output.
console.warn = () => {};

/**
 * The shim reads `document`, `window` and the DOM constructors as free variables, because the host
 * injects its function source into a page. The tests therefore run it against globals filled from
 * the jsdom window instead of a module-scoped environment.
 */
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
];

function mount(html = '<!doctype html><html><head></head><body></body></html>') {
  const dom = new JSDOM(html, { pretendToBeVisual: true, url: 'http://127.0.0.1:5000/' });
  const window = dom.window;

  // jsdom does not implement matchMedia; a minimal stand-in keeps the shim's wrapper testable.
  if (typeof window.matchMedia !== 'function') {
    class StandInMediaQueryList extends window.EventTarget {
      constructor(media) {
        super();
        this.media = media;
        this.matches = false;
        this.onchange = null;
      }
      addListener(listener) {
        this.addEventListener('change', listener);
      }
      removeListener(listener) {
        this.removeEventListener('change', listener);
      }
    }
    window.matchMedia = (query) => new StandInMediaQueryList(String(query));
  }

  for (const name of GLOBALS) {
    if (window[name] !== undefined) globalThis[name] = window[name];
  }
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
  globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
  delete globalThis.__dshzs;
  return window;
}

/** Replace the native measurement with a fixed box, so conversions are observable without layout. */
function stubRect(window, box) {
  window.Element.prototype.getBoundingClientRect = function () {
    return new window.DOMRect(box.x, box.y, box.width, box.height);
  };
}

test('scaleViewportUnits divides viewport units and leaves strings alone', () => {
  assert.equal(scaleViewportUnits('height: 100vh'), 'height: calc(100vh / var(--dshzs-scale, 1))');
  assert.equal(
    scaleViewportUnits('width: 50vw; color: red'),
    'width: calc(50vw / var(--dshzs-scale, 1)); color: red',
  );
  assert.equal(scaleViewportUnits('content: "100vw"'), 'content: "100vw"');
  assert.equal(scaleViewportUnits('margin: 1e3vmin'), 'margin: calc(1e3vmin / var(--dshzs-scale, 1))');
  assert.equal(scaleViewportUnits('background: url("a-100vw.png")'), 'background: url("a-100vw.png")');
});

test('install exposes the shim and applies the scale', () => {
  const window = mount();
  const shim = installScaleShim(100);

  assert.equal(globalThis.__dshzs, shim);
  assert.equal(shim.get(), 100);

  shim.set(125);
  assert.equal(shim.get(), 125);

  const style = window.document.head.querySelector('style');
  assert.match(style.textContent, /zoom:1\.25/);
  assert.match(style.textContent, /--dshzs-scale:1\.25/);

  shim.dispose();
  assert.equal(globalThis.__dshzs, undefined);
});

test('getBoundingClientRect reports CSS pixels at every scale', () => {
  const window = mount();
  stubRect(window, { x: 250, y: 125, width: 250, height: 125 });
  const shim = installScaleShim(100);
  const element = window.document.createElement('div');

  // At 100 % the native object is handed back untouched.
  const atOne = element.getBoundingClientRect();
  assert.equal(atOne.width, 250);
  assert.equal(atOne.x, 250);

  shim.set(125);
  const at125 = element.getBoundingClientRect();
  assert.equal(at125.width, 200);
  assert.equal(at125.x, 200);
  assert.equal(at125.height, 100);

  shim.set(200);
  assert.equal(element.getBoundingClientRect().width, 125);

  shim.dispose();
  assert.equal(element.getBoundingClientRect().width, 250);
});

test('a second install hands over, so a rect is never divided twice', () => {
  const window = mount();
  stubRect(window, { x: 125, y: 0, width: 125, height: 125 });

  const first = installScaleShim(100);
  assert.equal(globalThis.__dshzs, first);

  const second = installScaleShim(100);
  assert.equal(globalThis.__dshzs, second);

  second.set(125);
  const element = window.document.createElement('div');
  // One division: 125 / 1.25 = 100. Two stacked shims would report 80.
  assert.equal(element.getBoundingClientRect().width, 100);

  second.dispose();
  assert.equal(element.getBoundingClientRect().width, 125);
});

test('dispose is idempotent and leaves no global behind', () => {
  const window = mount();
  stubRect(window, { x: 100, y: 0, width: 100, height: 100 });
  const shim = installScaleShim(100);
  shim.set(150);

  shim.dispose();
  assert.doesNotThrow(() => shim.dispose());
  assert.equal(globalThis.__dshzs, undefined);

  const element = window.document.createElement('div');
  assert.equal(element.getBoundingClientRect().width, 100);
});

test('window metrics are divided by the scale', () => {
  const window = mount();
  const nativeWidth = window.innerWidth;
  const nativeHeight = window.innerHeight;
  const shim = installScaleShim(100);
  shim.set(125);

  assert.equal(window.innerWidth, nativeWidth / 1.25);
  assert.equal(window.innerHeight, nativeHeight / 1.25);

  shim.set(200);
  assert.equal(window.innerWidth, nativeWidth / 2);

  shim.dispose();
  assert.equal(window.innerWidth, nativeWidth);
});

test('matchMedia without a length bound is handed back untouched', () => {
  const window = mount();
  const shim = installScaleShim(100);
  shim.set(125);

  const plain = window.matchMedia('(prefers-color-scheme: dark)');
  assert.equal(plain.media, '(prefers-color-scheme: dark)');
  assert.equal(typeof plain.addEventListener, 'function');

  shim.dispose();
});

test('matchMedia keeps the caller query while the shim owns the matching', () => {
  const window = mount();
  const shim = installScaleShim(100);
  shim.set(125);

  const withBound = window.matchMedia('(min-width: 900px)');
  // The stand-in reports the query as the caller wrote it; only the matching is scaled.
  assert.equal(withBound.media, '(min-width: 900px)');
  assert.equal(typeof withBound.addListener, 'function');
  assert.equal(typeof withBound.removeListener, 'function');

  shim.dispose();
});
