// The client half is an IIFE, so its dictionaries cannot be imported; this reads the source and
// compares the two blocks. It fails when a key is added to one language only — the kind of drift
// that turns into a raw key string in the UI.
//
//   node --test test/locale.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

/** Keys of `var <name> = { ... };`, assuming the object-literal indentation used in client.js. */
function keysOf(name) {
  const start = source.indexOf(`var ${name} = {`)
  assert.ok(start >= 0, `var ${name} block not found in client.js`)
  const end = source.indexOf('\n  };', start)
  assert.ok(end > start, `var ${name} block is not terminated as expected`)
  const body = source.slice(start, end)
  const keys = [...body.matchAll(/^\s{4}([A-Za-z_$][\w$]*):/gm)].map((match) => match[1])
  return keys.sort()
}

test('the English and Chinese dictionaries carry the same keys', () => {
  const en = keysOf('EN')
  const zh = keysOf('ZH')
  assert.ok(en.length >= 8, `expected the full dictionary, found ${en.length} keys`)
  assert.deepEqual(zh, en)
})
