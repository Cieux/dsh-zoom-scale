'use strict'

const { MIN_SCALE, MAX_SCALE, STEP, DEFAULT_SCALE } = require('./zoom-constants.cjs')

/**
 * Clamp to the supported range and snap to the STEP grid.
 *
 * `client.js` is an IIFE and cannot import this module, so it keeps an inlined copy;
 * `test/prefs.test.mjs` extracts that copy from the client source and checks the two agree — the
 * failure mode is a preference the UI normalizes differently from the reader.
 */
function normalizeScale(value) {
  // `Number(null)` is 0, which would clamp to MIN_SCALE; a missing value means "use the default".
  const number = value === null || value === undefined ? Number.NaN : Number(value)
  if (!isFinite(number)) return DEFAULT_SCALE
  const clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, number))
  return Math.round(clamped / STEP) * STEP
}

/**
 * Parse one stored value: a bare number or `{ scale }`, as written by earlier versions.
 * @param {string | null} raw - the raw localStorage value.
 * @returns {number | null} the normalized scale, or null when absent/unreadable.
 */
function parseStoredScale(raw) {
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw)
    return normalizeScale(parsed !== null && typeof parsed === 'object' ? parsed.scale : parsed)
  } catch {
    return null
  }
}

/**
 * Read one 1-3 digit cookie value by name.
 * @param {string} cookie - `document.cookie`.
 * @param {string} name - the cookie name.
 * @returns {number | null} the normalized scale, or null when the cookie is absent.
 */
function parseCookieScale(cookie, name) {
  try {
    const match = new RegExp('(?:^|;\\s*)' + name + '=(\\d{1,3})(?:;|$)').exec(cookie)
    if (match === null) return null
    return normalizeScale(match[1])
  } catch {
    return null
  }
}

module.exports = { normalizeScale, parseStoredScale, parseCookieScale }
