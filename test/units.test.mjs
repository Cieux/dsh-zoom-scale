// Pure functions from lib/shim.cjs. No DOM, no browser: these are the string-level rules the rest of
// the shim depends on, and the ones a refactor is most likely to break silently.
//
//   node --test test/units.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { scaleViewportUnits } from '../lib/shim.cjs'

const convert = (input) => scaleViewportUnits(input)

test('divides each viewport unit by the scale variable', () => {
  const cases = [
    ['100vw', 'calc(100vw / var(--dshzs-scale, 1))'],
    ['100vh', 'calc(100vh / var(--dshzs-scale, 1))'],
    ['calc(100vh - 64px)', 'calc(calc(100vh / var(--dshzs-scale, 1)) - 64px)'],
    ['min(50vw, 400px)', 'min(calc(50vw / var(--dshzs-scale, 1)), 400px)'],
    ['100vmin', 'calc(100vmin / var(--dshzs-scale, 1))'],
    ['100vmax', 'calc(100vmax / var(--dshzs-scale, 1))'],
    ['100svh', 'calc(100svh / var(--dshzs-scale, 1))'],
    ['100dvw', 'calc(100dvw / var(--dshzs-scale, 1))'],
    ['100lvi', 'calc(100lvi / var(--dshzs-scale, 1))'],
    ['0.5vw', 'calc(0.5vw / var(--dshzs-scale, 1))'],
    ['-10vh', 'calc(-10vh / var(--dshzs-scale, 1))'],
    ['1e2px', '1e2px'],
  ]
  for (const [input, expected] of cases) assert.equal(convert(input), expected, input)
})

test('leaves lengths that are not viewport units alone', () => {
  for (const value of ['10px', '2rem', '50%', 'auto', '1.5em', 'translateY(10px)', '0', 'red'])
    assert.equal(convert(value), value)
})

test('leaves strings and url() alone', () => {
  assert.equal(convert('"100vh"'), '"100vh"')
  assert.equal(convert("'50vw'"), "'50vw'")
  assert.equal(convert('url(100vw.png)'), 'url(100vw.png)')
  assert.equal(convert('url("a 10vh b.png")'), 'url("a 10vh b.png")')
})

test('does not touch container query units', () => {
  // cqw/cqh are relative to a container, not the viewport: dividing them would shrink the box twice.
  assert.equal(convert('100cqw'), '100cqw')
  assert.equal(convert('50cqmin'), '50cqmin')
})

test('does not divide a number that is part of a longer identifier', () => {
  assert.equal(convert('var(--x100vh)'), 'var(--x100vh)')
  assert.equal(convert('--100vh'),
    '--100vh')
})

test('is idempotent on its own output', () => {
  // The shim runs the same conversion on declarations it already converted, when a framework
  // rewrites a rule; the second pass must not nest another calc().
  const once = convert('height:100vh')
  assert.equal(once, 'height:calc(100vh / var(--dshzs-scale, 1))')
  assert.equal(convert(once), once)
})
