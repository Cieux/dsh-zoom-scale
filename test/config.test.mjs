// Cordis's resolveConfig treats a truthy Config as a schema and calls `Config['~standard'].validate`
// before apply runs. `{}` is truthy without that member, so 0.2.6's "no schemastery" fallback made
// the fiber reject and the plugin never loaded. This pins the shape.
//
//   node --test test/config.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { Config } from '../index.js'

test('Config is undefined or a Standard Schema, never an empty object', () => {
  if (Config === undefined)
    return
  assert.equal(typeof Config['~standard'], 'object')
  assert.equal(typeof Config['~standard'].validate, 'function')
})

test('the no-schemastery fallback is undefined, not a placeholder object', () => {
  // The 0.2.6 bug in one assertion: `{}` is truthy but has no `~standard`.
  assert.notDeepEqual(Config, {})
})
