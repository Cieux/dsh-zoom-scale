'use strict'

/**
 * Persistence keys and the accepted scale range, in one place.
 *
 * `client.js` is an IIFE and cannot import this module, so it keeps its own literals — and so must
 * `lib/shim.cjs`, whose source is inlined into the head script. `test/constants.test.mjs` reads
 * both files and fails when any of these values drifts from this module.
 *
 * The platform contract names are not here on purpose: `--dshzs-scale`, `window.__dshzs` and
 * `html[data-dshzs]` are consumed by other code, and moving their definition would not make them
 * single-sourced either.
 */

/** localStorage mirror of the chosen scale. */
const SCALE_KEY = 'dshzs:scale'
/** Cookie seat of the same preference — survives the desktop shell's per-launch port. */
const SCALE_COOKIE = 'dshzs'
/** Diagnostics escape hatch: `'1'` disables the geometry shim for the next load. */
const OPT_OUT_KEY = 'dshzs:no-geometry-shim'
/** Reserved desktop window bounds, read by the head script only. */
const WINDOW_KEY = 'dshzs:window'

/** Accepted scale range, as whole percent. Mirrors `Config.scale` in index.js. */
const MIN_SCALE = 75
const MAX_SCALE = 200
const STEP = 5
const DEFAULT_SCALE = 100

module.exports = {
  SCALE_KEY,
  SCALE_COOKIE,
  OPT_OUT_KEY,
  WINDOW_KEY,
  MIN_SCALE,
  MAX_SCALE,
  STEP,
  DEFAULT_SCALE,
}
