// `lib/prefs.cjs` is the testable copy of the client's preference math. The client is an IIFE and
// keeps inlined duplicates, so this file checks both: the library's behaviour, and that the client
// source still agrees with it (the failure mode is a value the UI normalizes differently from the
// reader).
//
//   node --test test/prefs.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { normalizeScale, parseStoredScale, parseCookieScale } from '../lib/prefs.cjs'

const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

/** Pull a top-level function out of client.js, bind its free variables, and return it. */
function clientFunction(name, bindings) {
  const pattern = new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n  \\}`)
  const match = pattern.exec(client)
  assert.ok(match, `${name} not found in client.js`)
  const factory = new Function(...Object.keys(bindings), `${match[0]}\n  return ${name};`)
  return factory(...Object.values(bindings))
}

test('normalizeScale clamps, snaps and survives bad input', () => {
  assert.equal(normalizeScale(100), 100)
  assert.equal(normalizeScale(77), 75)
  assert.equal(normalizeScale(78), 80)
  assert.equal(normalizeScale(123), 125)
  assert.equal(normalizeScale(10), 75)
  assert.equal(normalizeScale(999), 200)
  assert.equal(normalizeScale('125'), 125)
  assert.equal(normalizeScale(null), 100)
  assert.equal(normalizeScale(undefined), 100)
  assert.equal(normalizeScale(Number.NaN), 100)
  assert.equal(normalizeScale(Number.POSITIVE_INFINITY), 100)
})

test('parseStoredScale reads both shapes and rejects garbage', () => {
  assert.equal(parseStoredScale(null), null)
  assert.equal(parseStoredScale('125'), 125)
  assert.equal(parseStoredScale('{"scale":125}'), 125)
  assert.equal(parseStoredScale('{"scale":"125"}'), 125)
  assert.equal(parseStoredScale('not json'), null)
  assert.equal(parseStoredScale('{"scale":"abc"}'), 100)
})

test('parseCookieScale reads one named cookie and clamps it', () => {
  assert.equal(parseCookieScale('', 'dshzs'), null)
  assert.equal(parseCookieScale('dshzs=125', 'dshzs'), 125)
  assert.equal(parseCookieScale('a=1; dshzs=125; b=2', 'dshzs'), 125)
  assert.equal(parseCookieScale('dshzs=999', 'dshzs'), 200)
  assert.equal(parseCookieScale('dshzs=1', 'dshzs'), 75)
  assert.equal(parseCookieScale('xdshzs=125', 'dshzs'), null)
})

test('the client copy of normalizeScale agrees with lib/prefs.cjs', () => {
  const clientNormalize = clientFunction('normalizeScale', {
    DEFAULT_SCALE: 100,
    MIN_SCALE: 75,
    MAX_SCALE: 200,
    STEP: 5,
  })
  for (const value of [100, 77, 78, 123, 10, 999, '125', null, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(clientNormalize(value), normalizeScale(value), `value ${String(value)}`)
  }
})

test('the client copy of parseCookieScale agrees with lib/prefs.cjs', () => {
  const clientParseCookie = clientFunction('parseCookieScale', { normalizeScale })
  for (const cookie of ['', 'dshzs=125', 'a=1; dshzs=125; b=2', 'dshzs=999', 'dshzs=1', 'xdshzs=125']) {
    assert.equal(clientParseCookie(cookie, 'dshzs'), parseCookieScale(cookie, 'dshzs'), cookie)
  }
})
