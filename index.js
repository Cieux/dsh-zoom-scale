import { createRequire } from 'node:module'
import { installScaleShim, scaleViewportUnits } from './lib/shim.cjs'

export const name = 'dsh-zoom-scale'

/** Where the desktop shell finds the window bounds client.js saved on unload. */
const WINDOW_KEY = 'dshzs:window'

/** DevTools escape hatch: set this to `'1'` in localStorage and reload to run without the shim. */
const OPT_OUT_KEY = 'dshzs:no-geometry-shim'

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

export const Config = z === null
  ? {}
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

/**
 * Inline text that is safe inside a `<script>` element. The index renderer splices rows as they
 * are, so one literal `</script` anywhere in the shim source would close the element early and
 * the page would lose the whole script — silently, with a syntax error in the console and no
 * zoom. The 27 KB of shim source is the risky part: one string in it is enough.
 * @param {string} text - the script source.
 * @returns {string} the source with every `</script` neutralised.
 */
export function escapeScriptText(text) {
  return text.replace(/<\/(script)(?=[\s/>])/gi, '<\\/$1')
}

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
