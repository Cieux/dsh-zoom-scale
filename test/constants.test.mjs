// The host reads `lib/zoom-constants.cjs`; `client.js` is an IIFE and must keep its own literals.
// This test is the guard against the two drifting apart — the failure mode is a preference that
// saves under one key and loads under another.
//
//   node --test test/constants.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import constants from '../lib/zoom-constants.cjs'

const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8')

function numberIn(source, name) {
  const match = new RegExp(`var ${name} = (\\d+);`).exec(source)
  assert.ok(match, `var ${name} not found`)
  return Number(match[1])
}

function stringIn(source, name) {
  const match = new RegExp(`var ${name} = '([^']+)';`).exec(source)
  assert.ok(match, `var ${name} not found`)
  return match[1]
}

test('client.js constants match lib/zoom-constants.cjs', () => {
  assert.equal(numberIn(client, 'MIN_SCALE'), constants.MIN_SCALE)
  assert.equal(numberIn(client, 'MAX_SCALE'), constants.MAX_SCALE)
  assert.equal(numberIn(client, 'STEP'), constants.STEP)
  assert.equal(numberIn(client, 'DEFAULT_SCALE'), constants.DEFAULT_SCALE)
  assert.equal(stringIn(client, 'SCALE_KEY'), constants.SCALE_KEY)
  assert.equal(stringIn(client, 'SCALE_COOKIE'), constants.SCALE_COOKIE)
  assert.equal(stringIn(client, 'OPT_OUT_KEY'), constants.OPT_OUT_KEY)
})

test('index.js reuses the shared keys instead of defining its own', () => {
  assert.match(index, /from '\.\/lib\/zoom-constants\.cjs'/)
  assert.doesNotMatch(index, /const WINDOW_KEY =/)
  assert.doesNotMatch(index, /const OPT_OUT_KEY =/)
})
