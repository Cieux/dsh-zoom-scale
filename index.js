import { createRequire } from 'node:module'
import { installScaleShim, scaleViewportUnits } from './lib/shim.cjs'
import { escapeScriptText } from './lib/util.cjs'
import { OPT_OUT_KEY, WINDOW_KEY } from './lib/zoom-constants.cjs'

export const name = 'dsh-zoom-scale'

// `schemastery` is a peer dependency the host bundles inside its own runtime, not something a
// profile is guaranteed to have: a clean profile holds only this package, and a top-level import
// would make the whole plugin fail to load there. Resolving it through `createRequire` keeps the
// schema when the host exposes it and degrades to "no configurable scale" when it does not; the
// head script already falls back to 100 % for an unresolved seed.
function requireSchemastery() {
  try {
    return createRequire(import.meta.url)('@deepseek-ai/schemastery')
  } catch {
    return null
  }
}

const z = requireSchemastery()

// `undefined`, not `{}`: Cordis's resolveConfig treats a truthy Config as a schema and calls
// `Config['~standard'].validate(...)` before apply runs. An empty object is truthy without that
// member, so the fiber rejects and apply never executes — the plugin would be installed and dead.
// `undefined` is what "this plugin has no schema" means there.
export const Config = z === null
  ? undefined
  : z.object({
    // Must match MIN_SCALE / MAX_SCALE / STEP in client.js: the head script installs this value
    // before the client runs, and the client drops anything outside its own range on load.
    scale: z.number().step(5).min(75).max(200).default(100).volatile(),
  })

/**
 * Reserved: give the Desktop window the bounds stored at `key` (the shell always opens it at
 * 1280x820). Nothing in this plugin writes that key, so the branch is a no-op today — it is the
 * contract a later implementation would fill, and the README documents the payload. Runs as a head
 * script before the window is shown, so its source text must stay self-contained.
 * @param {string} key - the localStorage key holding the bounds.
 */
function restoreWindow(key) {
  if (location.protocol !== 'dsh-app:') return
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (saved === null || ![saved.x, saved.y, saved.w, saved.h].every(Number.isFinite)) return
    const area = screen
    const width = Math.min(saved.w, area.availWidth)
    const height = Math.min(saved.h, area.availHeight)
    resizeTo(width, height)
    const left = saved.x - area.availLeft
    const top = saved.y - area.availTop
    if (left >= 0 && top >= 0 && left + width <= area.availWidth && top + height <= area.availHeight)
      moveTo(saved.x, saved.y)
  } catch {}
}

/**
 * Whether the shim is opted out for this profile. Also a head script, so it has to stay
 * self-contained: `localStorage` throws on a blocked or opaque origin.
 * @param {string} key - the opt-out key.
 * @returns {boolean} true when the diagnostics escape hatch is on.
 */
function shimOptedOut(key) {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

// Moved to `lib/util.cjs` so it can be tested without loading the host module; re-exported because
// it used to be part of this module's surface.
export { escapeScriptText }

export function apply(ctx, config) {
  // The shim owns the zoom from the first paint; the client half changes the
  // scale through it later (Ctrl+wheel, the header control, the settings row).
  ctx.on('webserver/index-inject', (table) => {
    // `scale` is volatile, so its type is `number | undefined`; without `schemastery` there is no
    // `scale` seat at all, and either way an unset field must not reach the page as `undefined`.
    const configured = Number(config?.scale?.get?.() ?? 100)
    const seed = Number.isFinite(configured) && configured > 0 ? configured : 100
    table.push({
      kind: 'script',
      placement: 'head',
      text: escapeScriptText(`(() => { ${scaleViewportUnits}; ${shimOptedOut}; const optedOut = shimOptedOut('${OPT_OUT_KEY}'); if (!optedOut) (${installScaleShim})(${seed}); (${restoreWindow})('${WINDOW_KEY}') })()`),
    })
  })
}
