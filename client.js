// dsh-zoom-scale — client half.
//
// Manual interface scaling for a renderer that offers none. The feature is one CSS
// property on the document root: `zoom: <scale>`. Chromium scales layout,
// text, and fixed/overlay surfaces together, so the whole Web UI (including
// dialogs and the settings panel itself) follows one ratio, and text is
// re-rasterized at the larger size instead of being stretched.
//
// The row lives in Settings → General (`settings.general.item`, the additive
// seat for a single preference). The preference is a browser-side value: a
// host-scoped cookie (so it survives the desktop shell's per-launch port) with
// a same-origin localStorage mirror. Nothing is written on the Host.
(function () {
  'use strict';

  /** The module id this artifact registers with the Loader. */
  var PLUGIN_ID = 'dsh-zoom-scale';

  /**
   * Where this plugin keeps its state.
   *
   *   cookie  dshzs                     the chosen scale (see SCALE_COOKIE for why a cookie)
   *   ls      dshzs:scale               mirror of the same value
   *   ls      dshzs:window              desktop window bounds
   *   ls      dshzs:no-geometry-shim    diagnostics opt-out
   *   attr    html[data-dshzs="125"]    styling hook, see README
   *
   * The page contract (`--dshzs-scale`, `__dshzs`) is not storage: another scale implementation
   * exchanges it with this one. See scaleService().
   */
  var SCALE_KEY = 'dshzs:scale';
  var OPT_OUT_KEY = 'dshzs:no-geometry-shim';

  /**
   * Cookie mirror of the same preference. The desktop shell serves the GUI on a
   * random loopback port each launch, and `localStorage` is origin-scoped — the
   * port is part of the origin, but a cookie's scope is the host only. The
   * cookie is therefore what keeps the chosen scale across app restarts.
   */
  var SCALE_COOKIE = 'dshzs';

  var COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

  /** Locale namespace owned by this plugin (registered in apply). */
  var LOCALE_NAMESPACE = 'dshzs';

  /** Accepted scale range, as whole percent. Mirrors `Config.scale` in index.js; keep both in step. */
  var MIN_SCALE = 75;
  var MAX_SCALE = 200;
  var STEP = 5;
  var DEFAULT_SCALE = 100;

  /** Ctrl(⌘)+wheel: accumulated wheel delta for one 5% step, and the idle reset. */
  var WHEEL_STEP_DELTA = 20;
  var WHEEL_RESET_MS = 400;
  /** Pixels per unit for the non-pixel `deltaMode`s; without this a line-mode wheel never adds up. */
  var WHEEL_LINE_PX = 33;
  var WHEEL_PAGE_PX = 400;

  /** `{dpi}` receives the detected display scale, e.g. "200%". */
  var EN = {
    title: 'Interface zoom',
    description: 'Zoom the whole interface to keep text clear on high-DPI displays (current display: {dpi}).',
    decrease: 'Zoom out',
    increase: 'Zoom in',
    reset: 'Reset',
    resetTitle: 'Reset to 100%',
    // The header control shows a percentage but resets when pressed, so its accessible name has to
    // say both: a screen reader that only hears "Reset to 100%" reports the wrong current value.
    hudValue: 'Current scale {value}; activate to reset to 100%',
    valueUnit: '%'
  };

  var ZH = {
    title: '界面缩放',
    description: '按比例缩放整个界面，让高 DPI 屏幕上的文字更清晰（当前显示器：{dpi}）。',
    decrease: '缩小界面',
    increase: '放大界面',
    reset: '重置',
    resetTitle: '重置为 100%',
    hudValue: '当前缩放 {value}，按下重置为 100%',
    valueUnit: '%'
  };

  /**
   * Row styling matched to the host's General preference rows: same paddings,
   * type sizes, border and hover behaviour, with only `--dsw-*` theme tokens so
   * light/dark themes both apply.
   */
  var ROW_CSS = [
    '.dshzs-row{display:flex;align-items:center;gap:8px;padding:16px 0;',
    'border-bottom:.5px solid var(--dsw-alias-border-l2)}',
    '.dshzs-text{display:flex;flex-direction:column;flex:1;gap:4px;min-width:0;padding-right:48px}',
    '.dshzs-title{color:var(--dsw-alias-label-primary);font-size:14px;font-weight:400;line-height:22px}',
    '.dshzs-desc{color:var(--dsw-alias-label-tertiary);font-size:12px;font-weight:400;line-height:18px}',
    '.dshzs-control{display:inline-flex;align-items:center;gap:8px}',
    '.dshzs-stepper{display:inline-flex;align-items:center;justify-content:center;min-width:96px;',
    'height:36px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);position:relative}',
    '.dshzs-value{min-width:48px;text-align:center;font-variant-numeric:tabular-nums;',
    'color:var(--dsw-alias-label-primary);font-size:14px;line-height:22px}',
    '.dshzs-arrows{position:absolute;right:8px;display:flex;flex-direction:column;gap:2px;opacity:0}',
    '.dshzs-stepper:hover .dshzs-arrows,.dshzs-stepper:focus-within .dshzs-arrows{opacity:1}',
    '@media (hover:none){.dshzs-arrows{opacity:1}}',
    '.dshzs-arrow{display:inline-flex;align-items:center;justify-content:center;width:17px;height:12px;',
    'padding:0;border:none;border-radius:var(--dsw-radius-xs);',
    'background:color-mix(in srgb, var(--dsw-alias-bg-layer-1) 75%, transparent);',
    'color:var(--dsw-alias-label-primary);cursor:pointer}',
    '.dshzs-arrow:hover:not(:disabled){background:var(--dsw-alias-bg-layer-1)}',
    '.dshzs-arrow:disabled{color:var(--dsw-alias-label-caption);cursor:default}',
    '.dshzs-reset{font:inherit;font-size:12px;line-height:18px;padding:6px 8px;',
    'border:none;border-radius:var(--dsw-radius-sm);background:0 0;',
    'color:var(--dsw-alias-label-secondary);cursor:pointer}',
    '.dshzs-reset:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);',
    'color:var(--dsw-alias-label-primary)}',
    '.dshzs-reset:disabled{color:var(--dsw-alias-label-caption);cursor:default}',
    '.dshzs-arrow:focus-visible,.dshzs-reset:focus-visible{',
    'outline:2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:2px}'
  ].join('');

  /**
   * Header control styling: a compact pill of `− 125% +` that lives in the
   * Session header's right-aligned utilities row. Same rule as the settings row:
   * host theme tokens only, so light and dark both apply.
   */
  var HUD_CSS = [
    '.dshzs-hud{display:inline-flex;align-items:center;gap:2px;height:28px}',
    '.dshzs-hud__button{display:inline-flex;align-items:center;justify-content:center;',
    'width:24px;height:24px;padding:0;border:none;border-radius:var(--dsw-radius-sm);',
    'background:0 0;color:var(--dsw-alias-label-secondary);font-family:inherit;',
    'font-size:15px;line-height:1;cursor:pointer}',
    '.dshzs-hud__button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);',
    'color:var(--dsw-alias-label-primary)}',
    '.dshzs-hud__button:disabled{color:var(--dsw-alias-label-caption);cursor:default}',
    '.dshzs-hud__value{display:inline-flex;align-items:center;justify-content:center;',
    'min-width:40px;height:24px;padding:0 4px;border:none;border-radius:var(--dsw-radius-sm);',
    'background:0 0;color:var(--dsw-alias-label-secondary);font-family:inherit;',
    'font-size:12px;line-height:18px;font-variant-numeric:tabular-nums;cursor:pointer}',
    '.dshzs-hud__value:hover{background:var(--dsw-alias-interactive-bg-hover);',
    'color:var(--dsw-alias-label-primary)}',
    '.dshzs-hud__button:focus-visible,.dshzs-hud__value:focus-visible{',
    'outline:2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:2px}'
  ].join('');

  /**
   * Both surfaces share one stylesheet. It is injected once for the plugin's lifetime (see apply)
   * instead of being rendered by each component: two mounted components used to carry a duplicate
   * copy each, and every remount re-created it.
   */
  var CLIENT_CSS = ROW_CSS + HUD_CSS;

  /** The active locale service, captured on apply for change subscription. */
  var localeFace = null;

  /** React runtime, assigned when the loader materializes this module. */
  var React = null;

  //#region preference state -------------------------------------------------

  /** Clamp to the supported range and snap to the 5% grid. */
  function normalizeScale(value) {
    // `Number(null)` is 0, which would clamp to MIN_SCALE; a missing value means "use the default".
    var number = value === null || value === undefined ? NaN : Number(value);
    if (!isFinite(number)) return DEFAULT_SCALE;
    var clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, number));
    return Math.round(clamped / STEP) * STEP;
  }

  /** Reader for one localStorage key; null when absent or unreadable. */
  function readStoredScale(key) {
    try {
      return parseStoredScale(window.localStorage.getItem(key));
    } catch (error) {
      return null;
    }
  }

  /**
   * Parse one stored value (a bare number or `{ scale }`). Mirrors `lib/prefs.cjs`; `test/prefs.mjs`
   * extracts this function from the source and checks the two agree.
   */
  function parseStoredScale(raw) {
    if (raw === null) return null;
    try {
      var parsed = JSON.parse(raw);
      return normalizeScale(parsed !== null && typeof parsed === 'object' ? parsed.scale : parsed);
    } catch (error) {
      return null;
    }
  }

  /** Reader for one cookie; null when absent or unreadable. */
  function readCookieScale(name) {
    return parseCookieScale(document.cookie, name);
  }

  /** Read one 1-3 digit cookie value by name. Mirrors `lib/prefs.cjs`. */
  function parseCookieScale(cookie, name) {
    try {
      var match = new RegExp('(?:^|;\\s*)' + name + '=(\\d{1,3})(?:;|$)').exec(cookie);
      if (match === null) return null;
      return normalizeScale(match[1]);
    } catch (error) {
      return null;
    }
  }

  function writeCookieScale(scale) {
    try {
      var secure = window.location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = SCALE_COOKIE + '=' + scale + '; Path=/; Max-Age=' + COOKIE_MAX_AGE + '; SameSite=Lax' + secure;
    } catch (error) {
      // Cookies can be disabled; localStorage below still carries the value.
    }
  }

  function writeStoredScale(scale) {
    try {
      window.localStorage.setItem(SCALE_KEY, JSON.stringify({ scale: scale }));
    } catch (error) {
      // A disabled/unavailable storage must not break the row; the scale still
      // applies for this page life and the cookie mirror may have succeeded.
    }
    writeCookieScale(scale);
  }

  /**
   * The remembered zoom. The cookie is read first because it survives the
   * desktop shell's per-launch port change; localStorage is the fallback for
   * builds where cookies are unavailable. Whatever is found is written back to
   * both stores.
   */
  function readPreference() {
    var scale = readCookieScale(SCALE_COOKIE);
    if (scale === null) scale = readStoredScale(SCALE_KEY);
    // With no stored preference the shim's scale (the profile's configured one,
    // installed as a head script before this module runs) is the one to keep.
    var service = scaleService();
    if (scale === null && service !== null) {
      var fromShim = service.get();
      if (isFinite(fromShim) && fromShim >= MIN_SCALE && fromShim <= MAX_SCALE) scale = Math.round(fromShim);
    }
    if (scale === null) scale = DEFAULT_SCALE;
    writeStoredScale(scale);
    return scale;
  }

  var currentScale = readPreference();
  var scaleListeners = [];

  function subscribeScale(listener) {
    scaleListeners.push(listener);
    return function () {
      var index = scaleListeners.indexOf(listener);
      if (index !== -1) scaleListeners.splice(index, 1);
    };
  }

  function notifyScale() {
    var snapshot = scaleListeners.slice();
    for (var index = 0; index < snapshot.length; index += 1) {
      try {
        snapshot[index]();
      } catch (error) {
        console.error('[' + PLUGIN_ID + '] scale listener failed:', error);
      }
    }
  }

  function getScale() {
    return currentScale;
  }

  /**
   * Apply a new scale. The host shim already dispatches exactly one deferred `resize` on every
   * change, so the extra nudge below is only for the path where this module wrote `zoom` on the
   * root itself and no shim is listening.
   */
  function applyScale(normalized) {
    applyZoom(normalized);
    if (scaleService() === null) nudgeOverlayLayout();
  }

  /** Adopt a value learned from another tab without writing it back. */
  function adoptExternalScale(value) {
    var normalized = normalizeScale(value);
    if (normalized === currentScale) return;
    setCurrentScale(normalized);
    applyScale(normalized);
    notifyScale();
  }

  function setScale(value) {
    var normalized = normalizeScale(value);
    if (normalized === currentScale) return;
    setCurrentScale(normalized);
    writeStoredScale(normalized);
    applyScale(normalized);
    notifyScale();
  }

  //#endregion

  //#region ctrl+wheel -------------------------------------------------------

  var wheelRemainder = 0;
  var wheelResetTimer = null;

  /** Clear the accumulated wheel delta after a gesture ends. */
  function resetWheelRemainder() {
    wheelRemainder = 0;
    wheelResetTimer = null;
  }

  /**
   * Ctrl (⌘ on macOS) + wheel adjusts the interface zoom directly and
   * `preventDefault()` keeps the browser/Electron page zoom from firing in
   * parallel. A conventional wheel notch is one 5% step; trackpad and pinch
   * events (many small deltas) accumulate so a gesture does not race through the
   * range.
   * @param {WheelEvent} event - the window wheel event.
   * @returns {void}
   */
  function handleZoomWheel(event) {
    if (!event.ctrlKey && !event.metaKey) return;
    if (event.deltaY === 0) return;
    event.preventDefault();
    if (wheelResetTimer !== null) clearTimeout(wheelResetTimer);
    wheelResetTimer = setTimeout(resetWheelRemainder, WHEEL_RESET_MS);
    var deltaY = event.deltaMode === 1 ? event.deltaY * WHEEL_LINE_PX
      : event.deltaMode === 2 ? event.deltaY * WHEEL_PAGE_PX
        : event.deltaY;
    wheelRemainder += deltaY;
    if (Math.abs(wheelRemainder) < WHEEL_STEP_DELTA) return;
    // One WHEEL_STEP_DELTA share is one step, and the direction follows **this** event so the wheel
    // feels immediate. The remainder keeps a trackpad gesture linear: it is spent by the current
    // step instead of reset to zero, so a slow gesture does not lose the pixels it already moved.
    var direction = deltaY < 0 ? 1 : -1;
    wheelRemainder -= direction * WHEEL_STEP_DELTA;
    setScale(getScale() + direction * STEP);
  }

  //#endregion

  //#region keyboard ---------------------------------------------------------

  /**
   * Ctrl (⌘) with `=`, `-` or `0` — the accelerators a Chromium host would otherwise spend on
   * its own page zoom, which stacks on the CSS zoom (1.1 × 1.25 = 137.5 % while the shim keeps
   * converting for 1.25). Intercepting in the capture phase keeps one zoom in charge, and gives
   * keyboard-only users the same range the wheel has.
   * @param {KeyboardEvent} event - the window keydown event.
   * @returns {void}
   */
  function handleZoomKey(event) {
    if (!event.ctrlKey && !event.metaKey) return;
    if (event.altKey) return;
    var next = null;
    if (event.key === '=' || event.key === '+') next = getScale() + STEP;
    else if (event.key === '-' || event.key === '_') next = getScale() - STEP;
    else if (event.key === '0') next = DEFAULT_SCALE;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    setScale(next);
  }

  //#endregion

  //#region geometry space shim ----------------------------------------------

  /**
   * Under a CSS `zoom` on the document root, Chromium reports `getBoundingClientRect()`,
   * `window.innerWidth` and pointer coordinates in visual pixels (layout × zoom) while CSS
   * lengths and layout metrics stay in layout pixels. Every `position: fixed` overlay placed
   * from a measured rect therefore drifts by (scale − 1) × its distance from the origin.
   *
   * That conversion lives in exactly one place: `lib/shim.cjs`, injected as a head script by
   * index.js before any client module runs and reachable as `window.__dshzs`. This module
   * keeps no second implementation — two shims dividing the same rect twice drift, and the
   * second one is always the one that falls behind what the renderer actually reports.
   *
   * The escape hatch (`localStorage['dshzs:no-geometry-shim'] = '1'`, read by the
   * injected head script) turns the conversion off without touching this file.
   */
  function scaleService() {
    // The object has to expose `set`; anything else on the page is not a shim this half can drive.
    var shim = window.__dshzs;
    return shim !== null && shim !== undefined && typeof shim.set === 'function' ? shim : null;
  }

  // Fallback geometry shim. The head script above is the primary owner and is normally injected
  // before this module runs (desktop reaches it through the boot IPC injections, web through the
  // server-rendered index). When it is absent — a failed desktop boot handshake, the diagnostics
  // opt-out, or a host that drops `webserver/index-inject` — the same `lib/shim.cjs` source is
  // compiled into this file by `scripts/build-client.mjs` and installed here. One geometry
  // implementation, so the two halves cannot divide the same rect twice or drift apart.
  var fallbackRestore = null;

  /** Escape hatch: `localStorage['dshzs:no-geometry-shim'] = '1'` plus a reload. */
  function optOutRequested() {
    try {
      return window.localStorage.getItem(OPT_OUT_KEY) === '1';
    } catch (error) {
      return false;
    }
  }

  /** Move the scale and its cached multiplier together. */
  function setCurrentScale(value) {
    currentScale = value;
  }

  function installFallbackShim() {
    if (fallbackRestore !== null) return;
    if (optOutRequested()) return;
    if (scaleService() !== null) return;
        "use strict";
    // Page zoom for a renderer that offers none. The document gets CSS zoom, and what standardized
    // zoom leaves in window pixels (element rects, window size, pointer coordinates, hit tests,
    // viewport units, media query bounds) is converted to the zoomed CSS pixels layout uses. Page
    // code then measures and places things as it would under browser zoom.
    //
    // The page contract is `--dshzs-scale` (written on every change, and read by every converted
    // declaration) and `window.__dshzs` (the service object the controls drive).
    //
    // The host injects the source of both functions as a head script, so they must stay
    // self-contained apart from installScaleShim calling scaleViewportUnits.
    /**
     * Divide the viewport units in a CSS value by the scale variable; strings and url() stay as they are.
     * The custom property is written as a literal because the host injects this function's source, not
     * the module around it — a module-scope constant would be a ReferenceError in the page.
     *
     * A value that already carries the variable is returned untouched: frameworks rewrite a style
     * element's text in place, so this runs again on output it produced, and a second pass would nest
     * another calc() around every unit.
     */
    function scaleViewportUnits(value) {
        if (value.indexOf('var(--dshzs-scale') !== -1)
            return value;
        return value.replace(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|url\(\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|(?:[^)\\]|\\.)*)\s*\))|(?<![\w.-])(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([sld]?v(?:w|h|i|b|min|max))\b/g, (_match, kept, n, unit) => kept ?? `calc(${n}${unit} / var(--dshzs-scale, 1))`);
    }
    function installScaleShim(initial) {
        let z = 1;
        // Set once by dispose(): a scan queued before it must not convert anything afterwards.
        let disposed = false;
        // Set once by the first real scale change: at 100 % a converted value is identical to the
        // original, so the full stylesheet pass waits until something actually needs it.
        let primed = false;
        const global = globalThis;
        // A previous instance must not stay stacked on top of this one: two shims divide every rect
        // twice. Hand over before the patches below run — the old instance's undo restores the native
        // method, so doing this afterwards would erase the wrapper this call just installed.
        const previous = global.__dshzs;
        if (previous !== null && previous !== undefined && typeof previous.dispose === 'function') {
            try {
                previous.dispose();
            }
            catch (error) {
                console.warn('[dsh-zoom-scale] previous shim dispose failed', error);
            }
        }
        // Converted declarations divide by this variable rather than by the current number, so one
        // value change moves every measurement at once and no stylesheet is rescanned.
        const SCALE_PROPERTY = '--dshzs-scale';
        const undo = [];
        const style = document.createElement('style');
        // An accessor and a value cannot describe the same property: merging both halves would ask
        // defineProperty for an impossible descriptor and throw. Whichever half the caller supplied
        // wins, and the other is dropped from the original.
        const merge = (original, descriptor) => {
            if (original === undefined)
                return { configurable: true, ...descriptor };
            const next = { ...original, ...descriptor };
            if ('value' in descriptor || 'writable' in descriptor) {
                delete next.get;
                delete next.set;
            }
            if ('get' in descriptor || 'set' in descriptor) {
                delete next.value;
                delete next.writable;
            }
            return next;
        };
        const patch = (owner, name, descriptor) => {
            const original = Object.getOwnPropertyDescriptor(owner, name);
            // A property inherited from a prototype has no own descriptor here; defining over it and
            // deleting again on undo keeps the prototype's behaviour intact.
            Object.defineProperty(owner, name, merge(original, descriptor));
            undo.push(() => {
                try {
                    if (original === undefined)
                        delete owner[name];
                    else
                        Object.defineProperty(owner, name, original);
                }
                catch (error) {
                    // A locked-down property stays patched until reload; never fail disposal.
                }
            });
        };
        // The zoomed layout rounds lengths to 1/64 px afterwards: at 110 % a 1 px box measures
        // 0.994318 px. A width probe that decides on `>= 1` then reads "too small" although the author
        // asked for exactly one pixel. Snap a value within that rounding error of an integer back to
        // the integer, so measurements at any scale read like they do at 100 %.
        const snap = (value) => {
            if (z === 1)
                return value;
            const rounded = Math.round(value);
            return Math.abs(value - rounded) < 0.02 ? rounded : value;
        };
        const rect = (r) => (z === 1 ? r : new DOMRect(snap(r.x / z), snap(r.y / z), snap(r.width / z), snap(r.height / z)));
        // Each conversion is optional: one missing API must not take the whole shim (and with it the
        // zoom) down. A skipped step degrades one behaviour, not the page.
        const attempt = (label, fn) => {
            try {
                fn();
            }
            catch (error) {
                console.warn(`[dsh-zoom-scale] ${label} skipped`, error);
            }
        };
        // Desktop places its account pages (Usage, Top up) as a native view at this element's rect,
        // read as window pixels: a modal dialog whose first child is a window-drag header and whose
        // second is the view itself.
        // Runs on every getBoundingClientRect while zoomed, so it reads attributes instead of handing
        // a descendant selector to the selector engine.
        const nativeViewArea = (target) => {
            if (!(target instanceof Element))
                return false;
            const header = target.previousElementSibling;
            const dialog = target.parentElement;
            return header !== null &&
                header.nodeName === 'HEADER' &&
                header.hasAttribute('data-window-drag') &&
                dialog !== null &&
                dialog.getAttribute('role') === 'dialog' &&
                dialog.getAttribute('aria-modal') === 'true' &&
                dialog.parentElement === document.body;
        };
        for (const proto of [Element.prototype, Range.prototype]) {
            const one = proto.getBoundingClientRect;
            const all = proto.getClientRects;
            if (typeof one !== 'function' || typeof all !== 'function')
                continue;
            patch(proto, 'getBoundingClientRect', {
                value() {
                    const r = one.call(this);
                    return z !== 1 && nativeViewArea(this) ? r : rect(r);
                },
            });
            patch(proto, 'getClientRects', {
                value() {
                    const list = all.call(this);
                    if (z === 1)
                        return list;
                    // A plain array would report Array.isArray() true only while zoomed, and giving it
                    // DOMRectList.prototype costs V8 the array fast path. A shaped object keeps both
                    // answers stable at every scale.
                    const rects = [];
                    for (let index = 0; index < list.length; index += 1)
                        rects.push(rect(list[index]));
                    const listProto = typeof DOMRectList === 'function' ? DOMRectList.prototype : Object.prototype;
                    return Object.create(listProto, {
                        length: { value: rects.length },
                        item: { value: (index) => rects[index] ?? null },
                        [Symbol.iterator]: { value: () => rects[Symbol.iterator]() },
                    });
                },
            });
        }
        const owner = (target, name) => {
            let found = target;
            while (found !== null && !Object.hasOwn(found, name))
                found = Object.getPrototypeOf(found);
            return found;
        };
        // Converts a numeric getter, and the matching setter back to window pixels when `from` is given.
        const convert = (target, names, to, from) => {
            for (const name of names) {
                const found = owner(target, name);
                const { get, set } = found === null ? {} : Object.getOwnPropertyDescriptor(found, name);
                if (get === undefined)
                    continue;
                patch(found, name, {
                    get() {
                        return to.call(this, get.call(this));
                    },
                    ...(from !== undefined && set !== undefined
                        ? {
                            set(value) {
                                set.call(this, from.call(this, value));
                            },
                        }
                        : {}),
                });
            }
        };
        convert(window, ['innerWidth', 'innerHeight'], (value) => value / z);
        // The element that stands for the viewport reports window pixels for its size and scrolling:
        // the root (the body in quirks mode) for its client size, the scrolling element for the rest.
        const viewport = (element) => element === (document.compatMode === 'BackCompat' ? document.body : document.documentElement);
        const scroller = (element) => element !== null && element === document.scrollingElement;
        convert(Element.prototype, ['clientWidth', 'clientHeight'], function (value) {
            return viewport(this) ? value / z : value;
        });
        convert(Element.prototype, ['scrollWidth', 'scrollHeight', 'scrollTop', 'scrollLeft'], function (value) {
            return scroller(this) ? value / z : value;
        }, function (value) {
            return scroller(this) ? value * z : value;
        });
        convert(window, ['scrollX', 'scrollY', 'pageXOffset', 'pageYOffset'], (value) => value / z);
        const toWindow = (args) => {
            const [x, y] = args;
            if (typeof x !== 'object' || x === null)
                return args.length < 2 ? args : [Number(x) * z, Number(y) * z];
            // Read the members directly: scroll options may come from a prototype or getters (a DOMRect).
            const { left, top, behavior } = x;
            return [
                {
                    ...(left === undefined ? {} : { left: left * z }),
                    ...(top === undefined ? {} : { top: top * z }),
                    ...(behavior === undefined ? {} : { behavior }),
                },
            ];
        };
        for (const name of ['scroll', 'scrollTo', 'scrollBy']) {
            for (const [target, applies] of [
                [window, () => true],
                [Element.prototype, scroller],
            ]) {
                const found = owner(target, name);
                const original = found === null ? undefined : found[name];
                if (typeof original !== 'function')
                    continue;
                patch(found, name, {
                    value(...args) {
                        return original.apply(this, applies(this) ? toWindow(args) : args);
                    },
                });
            }
        }
        attempt('visual viewport', () => convert(VisualViewport.prototype, ['width', 'height', 'offsetLeft', 'offsetTop', 'pageLeft', 'pageTop'], (value) => value / z));
        // Events created by page code already carry the CSS pixels it computed.
        convert(MouseEvent.prototype, [
            'clientX',
            'clientY',
            'pageX',
            'pageY',
            'x',
            'y',
            'offsetX',
            'offsetY',
            'layerX',
            'layerY',
            'movementX',
            'movementY',
        ], function (value) {
            return this.isTrusted ? value / z : value;
        });
        // Wheel deltas in pixels scroll by CSS pixels, as under browser zoom.
        convert(WheelEvent.prototype, ['deltaX', 'deltaY', 'deltaZ'], function (value) {
            return this.isTrusted && this.deltaMode === 0 ? value / z : value;
        });
        // Canvas content such as PDF pages renders at the sharper ratio, as under browser zoom.
        attempt('device pixel ratio', () => convert(window, ['devicePixelRatio'], (value) => value * z));
        // Zoom-aware code would otherwise divide the converted rects once more.
        // An element without a box (hidden or detached) reports 1 either way, and asking for its
        // rects forces a synchronous layout, so the native value is returned untouched at 100 %.
        convert(Element.prototype, ['currentCSSZoom'], function (value) {
            if (z === 1)
                return value;
            // A detached element has no box either, but asking for its rects still costs a layout query
            // in some engines; the membership check answers first and returns the same value.
            if (!this.isConnected)
                return value;
            return this.getClientRects().length > 0 ? value / z : value;
        });
        // An SVG element's screen matrix includes the zoom; pointer math pairs it with CSS pixel events.
        attempt('svg screen matrix', () => {
            const screenMatrix = SVGGraphicsElement.prototype.getScreenCTM;
            patch(SVGGraphicsElement.prototype, 'getScreenCTM', {
                value() {
                    const m = screenMatrix.call(this);
                    return m === null || z === 1 ? m : new DOMMatrix([m.a / z, m.b / z, m.c / z, m.d / z, m.e / z, m.f / z]);
                },
            });
        });
        // IntersectionObserverEntry rectangles are computed inside the renderer and never pass through
        // Element.prototype.getBoundingClientRect, so the element patch cannot reach them. Converting at
        // the prototype getters covers every entry — including ones page code constructs itself — and
        // leaves the entry object and the observer constructor untouched.
        attempt('intersection entries', () => {
            for (const name of ['boundingClientRect', 'intersectionRect', 'rootBounds']) {
                const found = owner(IntersectionObserverEntry.prototype, name);
                const get = found === null ? undefined : Object.getOwnPropertyDescriptor(found, name)?.get;
                if (get === undefined)
                    continue;
                patch(found, name, {
                    get() {
                        const value = get.call(this);
                        return value === null || z === 1 ? value : rect(value);
                    },
                });
            }
        });
        // ResizeObserver content boxes are computed by the renderer too. Unlike getBoundingClientRect,
        // Chrome already reports them in unzoomed CSS pixels, so they must not be divided — but it
        // quantizes them down to 1/64 px: a 1 px probe reads 0.984375 while a fractional scale is
        // active. Snap those back like rect() does, so a `contentRect.width >= 1` probe (DSH 0.3.0's
        // session panel dock check) agrees with the one-pixel box the author declared.
        attempt('resize observer entries', () => {
            const sizes = (box) => {
                if (box === null || z === 1)
                    return box;
                const list = [];
                for (const entry of box)
                    list.push(Object.freeze({ inlineSize: snap(entry.inlineSize), blockSize: snap(entry.blockSize) }));
                return Object.freeze(list);
            };
            for (const name of ['contentBoxSize', 'borderBoxSize']) {
                const found = owner(ResizeObserverEntry.prototype, name);
                const get = found === null ? undefined : Object.getOwnPropertyDescriptor(found, name)?.get;
                if (get === undefined)
                    continue;
                patch(found, name, {
                    get() {
                        return sizes(get.call(this));
                    },
                });
            }
            const found = owner(ResizeObserverEntry.prototype, 'contentRect');
            const get = found === null ? undefined : Object.getOwnPropertyDescriptor(found, 'contentRect')?.get;
            if (get === undefined)
                return;
            patch(found, 'contentRect', {
                get() {
                    const value = get.call(this);
                    if (value === null || z === 1)
                        return value;
                    return new DOMRectReadOnly(snap(value.x), snap(value.y), snap(value.width), snap(value.height));
                },
            });
        });
        // Hit tests take window pixels; callers now pass CSS pixels.
        for (const name of [
            'elementFromPoint',
            'elementsFromPoint',
            'caretRangeFromPoint',
            'caretPositionFromPoint',
        ]) {
            const original = Document.prototype[name];
            if (typeof original !== 'function')
                continue;
            patch(Document.prototype, name, {
                value(x, y) {
                    return original.call(this, x * z, y * z);
                },
            });
        }
        // Viewport units resolve before zoom, so 100vw would be z windows wide. Style sheet and inline
        // values are divided by a variable, which follows later scale changes. Media queries see the
        // real window, so their length bounds are multiplied instead, from the original text on each
        // change, in style sheets and in matchMedia. Resolution bounds are left alone: the query engine
        // compares the physical display, which zoom does not change, and the scaled devicePixelRatio is
        // a separate reading that page code sees — scaling the bounds would only move both apart.
        const number = '(?<![\\w.-])((?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?)';
        const sizedSource = `${number}(px|r?em)\\b`;
        const sized = new RegExp(sizedSource, 'gi');
        // matchMedia is on the render path of every responsive component; compiling a fresh RegExp
        // per call cost about six times as much as reusing one.
        const sizedTest = new RegExp(sizedSource, 'i');
        const hasLength = (text) => sizedTest.test(text);
        const scaleQuery = (text) => text.replace(sized, (_, n, unit) => `${Number(n) * z}${unit}`);
        const lists = new Set();
        const refreshers = new WeakMap();
        // Per-list teardown for dispose(): the stand-in subscribes to the native list through `sync`,
        // so unloading has to unsubscribe or every list keeps one relay on it.
        const cleanups = new WeakMap();
        const nativeMatchMedia = window.matchMedia;
        // `matchMedia` sits on the render path of every responsive component, and the native list for a
        // given query string is immutable: reuse it instead of building a new one per call.
        const natives = new Map();
        // Registry callbacks run only after GC, so this bounds the set between passes rather than
        // replacing the sweep in set(): a callback may not have run yet when the next scale change lands.
        const registry = typeof FinalizationRegistry === 'function'
            ? new FinalizationRegistry((entry) => lists.delete(entry))
            : null;
        const { addEventListener: listen, removeEventListener: unlisten } = EventTarget.prototype;
        // `media` has to report the serialized query, and serialization is stable for a given build:
        // one native call per distinct query for the life of the page, instead of one per matchMedia().
        const serialized = new Map();
        const serializedText = (source) => {
            let text = serialized.get(source);
            if (text === undefined) {
                text = nativeMatchMedia.call(window, source).media;
                if (serialized.size >= 128)
                    serialized.clear();
                serialized.set(source, text);
            }
            return text;
        };
        const nativeFor = (query) => {
            let list = natives.get(query);
            if (list === undefined) {
                if (natives.size >= 64)
                    natives.clear();
                list = nativeMatchMedia.call(window, query);
                natives.set(query, list);
            }
            return list;
        };
        const captureOf = (options) => typeof options === 'boolean' ? options : options?.capture === true;
        // An embedder can have matchMedia without the event constructor; the listener contract only
        // needs the two fields, so a plain Event carries them the same way.
        const changeEvent = (matches, media) => typeof MediaQueryListEvent === 'function'
            ? new MediaQueryListEvent('change', { matches, media })
            : Object.assign(new Event('change'), { matches, media });
        /** Per-list state, reached through one symbol property: never enumerable, never a closure. */
        const MEDIA_QUERY_STATE = Symbol('dshzs:mediaQuery');
        const sync = (list, state) => {
            // The underlying list is only listened to while the stand-in has subscribers, so a list the
            // page dropped can be collected.
            unlisten.call(state.native, 'change', state.relay);
            if (state.handler !== null || state.registered.size > 0)
                listen.call(state.native, 'change', state.relay);
        };
        const drop = (list, state, listener, capture) => {
            const byCapture = state.registered.get(listener);
            if (byCapture === undefined || !byCapture.has(capture))
                return;
            const marker = byCapture.get(capture);
            if (marker)
                unlisten.call(list, 'change', marker, capture);
            byCapture.delete(capture);
            if (byCapture.size === 0)
                state.registered.delete(listener);
            sync(list, state);
        };
        /** `onchange` is an event handler, so it runs in listener position, ahead of later listeners. */
        const notifyHandler = function (event) {
            const state = this[MEDIA_QUERY_STATE];
            if (state.handler !== null)
                state.handler.call(this, event);
        };
        // One shared prototype instead of seven descriptor definitions per list: matchMedia sits on the
        // render path of every responsive component, and defining those descriptors cost more than the
        // native call being wrapped. The chain still ends at MediaQueryList.prototype, so `instanceof`
        // holds, and dispatchEvent still finds real EventTarget internals because this is a real
        // EventTarget subclass.
        class StandIn extends EventTarget {
            get media() {
                return this[MEDIA_QUERY_STATE].text;
            }
            get matches() {
                return this[MEDIA_QUERY_STATE].native.matches;
            }
            get onchange() {
                return this[MEDIA_QUERY_STATE].handler;
            }
            set onchange(value) {
                const state = this[MEDIA_QUERY_STATE];
                state.handler = typeof value === 'function' ? value : null;
                sync(this, state);
            }
            addEventListener(type, listener, options) {
                const state = this[MEDIA_QUERY_STATE];
                const capture = captureOf(options);
                const signal = typeof options === 'object' && options !== null ? options.signal : undefined;
                // Registrations as EventTarget keeps them: listener and capture. A `once` registration gets
                // a marker listener just before it that forgets it when it runs; `signal` registrations are
                // forgotten on abort.
                const track = type === 'change' &&
                    listener !== null &&
                    signal?.aborted !== true &&
                    state.registered.get(listener)?.has(capture) !== true;
                let marker = null;
                if (track && typeof options === 'object' && options !== null && options.once === true) {
                    marker = () => {
                        state.registered.get(listener)?.set(capture, null);
                        drop(this, state, listener, capture);
                    };
                    listen.call(this, 'change', marker, { capture, once: true, signal });
                }
                listen.call(this, type, listener, options);
                if (!track)
                    return;
                state.registered.set(listener, (state.registered.get(listener) ?? new Map()).set(capture, marker));
                signal?.addEventListener('abort', () => {
                    drop(this, state, listener, capture);
                }, { once: true });
                sync(this, state);
            }
            removeEventListener(type, listener, options) {
                unlisten.call(this, type, listener, options);
                if (type === 'change')
                    drop(this, this[MEDIA_QUERY_STATE], listener, captureOf(options));
            }
            // The pre-EventTarget pair, which older component code still calls.
            addListener(listener) {
                this.addEventListener('change', listener);
            }
            removeListener(listener) {
                this.removeEventListener('change', listener);
            }
        }
        if (typeof MediaQueryList === 'function')
            Object.setPrototypeOf(StandIn.prototype, MediaQueryList.prototype);
        Object.defineProperty(StandIn.prototype, Symbol.toStringTag, { value: 'MediaQueryList', configurable: true });
        // A renderer without matchMedia (jsdom, a stripped embedder) keeps the zoom; only this
        // conversion is skipped.
        if (typeof nativeMatchMedia === 'function')
            patch(window, 'matchMedia', {
            value(query) {
                // Scale the query as written, since serialization rounds numbers; `media` shows the serialized form.
                const source = String(query);
                // A query without a length bound is handed back untouched: skipping the native call and
                // every allocation below is the common case on a chat transcript. A resolution query lands
                // here too, because those are not scaled — and it must keep the native object, since its
                // answer cannot change with the scale.
                if (!hasLength(source))
                    return nativeMatchMedia.call(window, source);
                const text = serializedText(source);
                // A stand-in list follows the scale: it swaps the underlying query and reports a change.
                const list = new StandIn();
                const native = nativeFor(scaleQuery(source));
                const state = {
                    text,
                    source,
                    native,
                    // The last value this list reported. Reading `native.matches` again at scale-change
                    // time would compare post-change against post-change: the old list already answers
                    // for the new layout, so a 100 % -> 125 % flip would vanish.
                    matches: native.matches,
                    handler: null,
                    registered: new Map(),
                    relay: null,
                };
                state.relay = (event) => {
                    state.matches = event.matches;
                    list.dispatchEvent(changeEvent(event.matches, text));
                };
                list[MEDIA_QUERY_STATE] = state;
                listen.call(list, 'change', notifyHandler);
                refreshers.set(list, () => {
                    const before = state.matches;
                    unlisten.call(state.native, 'change', state.relay);
                    state.native = nativeFor(scaleQuery(source));
                    state.matches = state.native.matches;
                    sync(list, state);
                    if (state.matches !== before)
                        state.relay(changeEvent(state.matches, text));
                });
                cleanups.set(list, () => {
                    unlisten.call(state.native, 'change', state.relay);
                });
                const entry = new WeakRef(list);
                lists.add(entry);
                registry?.register(list, entry);
                return list;
            },
        });
        const scaleDeclarations = (declarations, keep) => {
            for (const name of Array.from(declarations)) {
                const value = declarations.getPropertyValue(name);
                // Cheap gate before the regex: a value without a "v" cannot hold a viewport unit, and
                // most declarations in a real document are colours, transforms and lengths.
                if (value.indexOf('v') === -1 && value.indexOf('V') === -1)
                    continue;
                // Our own writes come back through the observer; scaleViewportUnits leaves them alone.
                const next = scaleViewportUnits(value);
                if (next === value)
                    continue;
                const priority = declarations.getPropertyPriority(name);
                declarations.setProperty(name, next, priority);
                keep(name, value, next, priority);
            }
        };
        const seen = new WeakSet();
        // The text is held weakly and the lists only through WeakRefs: CSS-in-JS churn creates and
        // drops media lists constantly, and a strong key would keep every dropped sheet's rules alive.
        const media = new WeakMap();
        const mediaRefs = new Set();
        const bound = (list, text) => {
            const next = scaleQuery(text);
            if (list.mediaText !== next)
                list.mediaText = next;
        };
        const follow = (list) => {
            const text = list.mediaText;
            if (media.has(list) || !hasLength(text))
                return;
            media.set(list, text);
            mediaRefs.add(new WeakRef(list));
            bound(list, text);
            undo.push(() => {
                list.mediaText = text;
            });
        };
        const walk = (rules) => {
            for (const rule of rules) {
                const declarations = rule.style;
                if (declarations !== undefined) {
                    scaleDeclarations(declarations, (name, value, _, priority) => {
                        undo.push(() => {
                            declarations.setProperty(name, value, priority);
                        });
                    });
                }
                if (rule instanceof CSSMediaRule)
                    follow(rule.media);
                const nested = rule.cssRules;
                if (nested !== undefined) {
                    walk(nested);
                }
                else if (rule.styleSheet !== undefined) {
                    // @import rules expose no cssRules of their own; their sheet carries them, and it is
                    // not listed in document.styleSheets either.
                    if (rule.media !== undefined)
                        follow(rule.media);
                    try {
                        walk(rule.styleSheet.cssRules);
                    }
                    catch {
                        // A cross-origin @import stays unreadable; its own cascade is unaffected.
                    }
                }
            }
        };
        // One scan body for the document and for every shadow root, each with the observer that can
        // watch its own style nodes.
        const scanRoot = (root, watcher) => {
            let sheets;
            try {
                sheets = [...Array.from(root.styleSheets ?? []), ...(root.adoptedStyleSheets ?? [])];
            }
            catch {
                return;
            }
            for (const sheet of sheets) {
                if (seen.has(sheet) || sheet.ownerNode === style)
                    continue;
                try {
                    follow(sheet.media);
                    walk(sheet.cssRules);
                    seen.add(sheet);
                    // Frameworks may rewrite a style element's text node in place; that replaces its sheet.
                    if (watcher !== undefined && sheet.ownerNode?.nodeName === 'STYLE')
                        watcher.observe(sheet.ownerNode, { characterData: true, subtree: true });
                }
                catch {
                    // A sheet that is still loading throws; its load event scans again.
                }
            }
        };
        const scan = () => scanRoot(document, observer);
        const adopted = Object.getOwnPropertyDescriptor(Document.prototype, 'adoptedStyleSheets');
        attempt('adopted style sheets', () => {
            if (adopted?.set === undefined)
                return;
            patch(Document.prototype, 'adoptedStyleSheets', {
                set(sheets) {
                    adopted.set.call(this, sheets);
                    scan();
                },
            });
        });
        // Frameworks that build rules at runtime (styled-components, emotion, any CSS-in-JS) never
        // rewrite a <style> node's text, so neither the sheet walk nor the observer ever sees their
        // rules: `seen` already holds the sheet, and insertRule fires no mutation record. Convert a
        // rule as it is inserted instead — declarations become calc(... / var(...)), which follows
        // later scale changes on its own, and a @media prelude goes through follow() so the original
        // text stays available for the next change.
        attempt('stylesheet insertRule', () => {
            const original = CSSStyleSheet.prototype.insertRule;
            if (typeof original !== 'function')
                return;
            patch(CSSStyleSheet.prototype, 'insertRule', {
                value(rule, index) {
                    const at = original.call(this, rule, index);
                    try {
                        const inserted = this.cssRules[at];
                        if (inserted !== undefined)
                            walk([inserted]);
                    }
                    catch (error) {
                        // The sheet may be detached or being replaced; a later scan catches up.
                    }
                    return at;
                },
            });
        });
        attempt('stylesheet replaceSync', () => {
            const original = CSSStyleSheet.prototype.replaceSync;
            if (typeof original !== 'function')
                return;
            patch(CSSStyleSheet.prototype, 'replaceSync', {
                value(css) {
                    const result = original.call(this, css);
                    try {
                        walk(this.cssRules);
                    }
                    catch (error) {
                        // Same as above: a sheet that is still moving cannot be walked yet.
                    }
                    return result;
                },
            });
        });
        // Inline styles are rewritten when set and when their element joins the page.
        // Each converted inline value is restored on dispose unless page code has replaced it since.
        // Weak references let removed elements go.
        const converted = new Set();
        const originals = new WeakMap();
        const collectable = typeof FinalizationRegistry === 'function'
            ? new FinalizationRegistry((ref) => converted.delete(ref))
            : null;
        const inline = (element) => {
            if (!(element instanceof HTMLElement || element instanceof SVGElement))
                return;
            const declarations = element.style;
            scaleDeclarations(declarations, (name, value, next, priority) => {
                let own = originals.get(declarations);
                if (own === undefined) {
                    own = new Map();
                    originals.set(declarations, own);
                    const ref = new WeakRef(declarations);
                    converted.add(ref);
                    // Drop the bookkeeping when the element (and its declaration object) is collected;
                    // without this the Set only ever grows for the life of the page.
                    collectable?.register(declarations, ref);
                }
                own.set(name, { value, next, priority });
            });
        };
        const sheetNode = (node) => node.nodeName === 'STYLE' || node.nodeName === 'LINK';
        // Shadow roots keep their own stylesheet tree, and the document observer cannot see across the
        // boundary, so each root is scanned when it appears and watched on its own.
        const observedRoots = new WeakSet();
        const rootObservers = new WeakMap();
        const rootRefs = new Set();
        const queuedRoots = new WeakSet();
        let observeRoot;
        const scheduleRootScan = (root) => {
            if (queuedRoots.has(root) || disposed)
                return;
            queuedRoots.add(root);
            queueMicrotask(() => {
                queuedRoots.delete(root);
                if (!disposed)
                    scanRoot(root, rootObservers.get(root));
            });
        };
        observeRoot = (root) => {
            if (observedRoots.has(root) || disposed)
                return;
            observedRoots.add(root);
            rootRefs.add(new WeakRef(root));
            const rootObserver = new MutationObserver((records) => {
                let sheets = false;
                for (const record of records) {
                    if (record.type === 'attributes')
                        inline(record.target);
                    sheets ||= record.type === 'characterData' || sheetNode(record.target);
                    for (const node of record.addedNodes) {
                        sheets ||= sheetNode(node);
                        if (!(node instanceof Element))
                            continue;
                        if (node.hasAttribute('style'))
                            inline(node);
                        if (node.firstElementChild !== null)
                            node.querySelectorAll('[style]').forEach(inline);
                        if (node.shadowRoot)
                            observeRoot(node.shadowRoot);
                    }
                }
                if (sheets)
                    scheduleRootScan(root);
            });
            rootObservers.set(root, rootObserver);
            rootObserver.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
            undo.push(() => rootObserver.disconnect());
            // Before the priming pass the root is picked up by it instead; scanning here would convert
            // at 100 %, where a converted value is the original.
            if (primed)
                scanRoot(root, rootObserver);
            for (const element of root.querySelectorAll('*')) {
                if (element.shadowRoot)
                    observeRoot(element.shadowRoot);
            }
        };
        // `attachShadow` is not a DOM mutation, so a host observer never sees the root appear; the
        // patch hands every new root — open or closed — to observeRoot after its first children land.
        attempt('shadow roots', () => {
            const attach = Element.prototype.attachShadow;
            if (typeof attach !== 'function')
                return;
            patch(Element.prototype, 'attachShadow', {
                value(init) {
                    const root = attach.call(this, init);
                    queueMicrotask(() => observeRoot(root));
                    return root;
                },
            });
            for (const element of document.querySelectorAll('*')) {
                if (element.shadowRoot)
                    observeRoot(element.shadowRoot);
            }
        });
        // One scan per microtask: a streamed reply adds many nodes and scan() is a full pass over
        // every stylesheet, so a burst of records must not walk them once per callback.
        let scanQueued = false;
        const scheduleScan = () => {
            if (scanQueued || disposed)
                return;
            scanQueued = true;
            queueMicrotask(() => {
                scanQueued = false;
                if (!disposed)
                    scan();
            });
        };
        const observer = new MutationObserver((records) => {
            let sheets = false;
            for (const r of records) {
                if (r.type === 'attributes')
                    inline(r.target);
                sheets ||= r.type === 'characterData' || sheetNode(r.target);
                for (const node of r.addedNodes) {
                    sheets ||= sheetNode(node);
                    if (!(node instanceof Element))
                        continue;
                    if (node.hasAttribute('style'))
                        inline(node);
                    // A leaf cannot hide a styled descendant, and most streamed nodes are leaves.
                    if (node.firstElementChild !== null)
                        node.querySelectorAll('[style]').forEach(inline);
                }
            }
            if (sheets)
                scheduleScan();
        });
        observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
        // The one full pass: every later sheet arrives through the observer, the adoptedStyleSheets
        // setter, the load listener, or insertRule. Scale changes never need it — a converted value is
        // calc(... / var(--dshzs-scale)), which follows the variable on its own.
        //
        // It is skipped while the scale is 100 %, which is where most sessions start: at 100 % a
        // converted value is identical to the original, so walking every rule of every sheet before the
        // first paint buys nothing (13 ms on a 2000-rule sheet). The first real scale change primes it,
        // and an idle callback warms it while the page is quiet.
        const prime = () => {
            if (primed || disposed)
                return;
            primed = true;
            document.querySelectorAll('[style]').forEach(inline);
            scan();
            for (const ref of rootRefs) {
                const root = ref.deref();
                if (root === undefined) {
                    rootRefs.delete(ref);
                    continue;
                }
                scanRoot(root, rootObservers.get(root));
            }
        };
        // Capture on document sees every resource load — images, fonts, iframes. Only a style sheet
        // can add rules, and a chat transcript loads images constantly.
        const onLoad = (event) => {
            const node = event.target;
            if (node !== null && (node.nodeName === 'LINK' || node.nodeName === 'STYLE'))
                scan();
        };
        document.addEventListener('load', onLoad, true);
        undo.push(() => {
            observer.disconnect();
            document.removeEventListener('load', onLoad, true);
            style.remove();
            for (const ref of converted) {
                const declarations = ref.deref();
                for (const [name, { value, next, priority }] of declarations === undefined ? [] : originals.get(declarations)) {
                    if (declarations.getPropertyValue(name) === next)
                        declarations.setProperty(name, value, priority);
                }
            }
        });
        // One deferred resize per change, dispatched after layout has caught up with the new zoom.
        // Callers must not dispatch their own: a synchronous one lands before the style recalc and
        // hands listeners a half-applied layout, and a second one just repeats the work.
        let settleFrame = 0;
        const settle = () => {
            if (settleFrame !== 0)
                return;
            // Not every embedder animates (jsdom without `pretendToBeVisual`, some webviews). Skipping
            // the nudge degrades that one behaviour instead of throwing out of set() after the zoom has
            // already been written.
            if (typeof requestAnimationFrame !== 'function') {
                window.dispatchEvent(new Event('resize'));
                return;
            }
            settleFrame = requestAnimationFrame(() => {
                settleFrame = 0;
                window.dispatchEvent(new Event('resize'));
            });
        };
        const set = (scale) => {
            // A seed the host could not resolve (`volatile` config is typed `T | undefined`) or a stray
            // call from page code must not reach the arithmetic: `zoom: NaN` is an invalid declaration,
            // so the document would stay unzoomed while every conversion divided by NaN.
            const percent = Number(scale);
            z = Number.isFinite(percent) && percent > 0 ? percent / 100 : 1;
            // The first real scale change converts the sheets before the variable they divide by exists,
            // so the very first zoomed layout already has its viewport units.
            if (z !== 1)
                prime();
            style.textContent = z === 1
                ? ''
                : `html{zoom:${z};${SCALE_PROPERTY}:${z}}`;
            // The shim owns the attribute as well as the zoom: it is the only writer that also knows the
            // effective scale, and publishing it here closes the window between the head script and the
            // client module where nothing else could report the current value.
            if (z === 1)
                document.documentElement.removeAttribute('data-dshzs');
            else
                document.documentElement.setAttribute('data-dshzs', String(percent));
            for (const ref of mediaRefs) {
                const list = ref.deref();
                if (list === undefined) {
                    mediaRefs.delete(ref);
                    continue;
                }
                const text = media.get(list);
                if (text !== undefined)
                    bound(list, text);
            }
            for (const ref of lists) {
                const list = ref.deref();
                if (list === undefined)
                    lists.delete(ref);
                else
                    refreshers.get(list)();
            }
            settle();
        };
        const shim = {
            get: () => z * 100,
            set,
            dispose: () => {
                if (disposed)
                    return;
                disposed = true;
                set(100);
                if (settleFrame !== 0) {
                    cancelAnimationFrame(settleFrame);
                    settleFrame = 0;
                }
                // Detach every stand-in from the native list before reverting the patches.
                for (const ref of lists) {
                    const list = ref.deref();
                    if (list === undefined)
                        continue;
                    const cleanup = cleanups.get(list);
                    if (cleanup !== undefined)
                        cleanup();
                }
                // Rewind in place: reversing the array would make a second dispose run the steps again.
                for (let index = undo.length - 1; index >= 0; index -= 1)
                    undo[index]();
                // Only hand the global over while it still points at this instance.
                if (global.__dshzs === shim)
                    delete global.__dshzs;
            },
        };
        // Exposed once, before the first scale is applied: every later change goes through this object.
        global.__dshzs = shim;
        document.head.append(style);
        set(initial);
        // At 100 % the pass above is deferred, because a converted value is the original; warm it while
        // the page is idle instead, so the first wheel step does not pay for the whole stylesheet.
        if (!primed && typeof requestIdleCallback === 'function') {
            requestIdleCallback(() => {
                if (!disposed)
                    prime();
            }, { timeout: 3000 });
        }
        return shim;
    }
    var shim = installScaleShim(currentScale);
    fallbackRestore = function () {
      if (typeof shim.dispose === 'function') shim.dispose();
      fallbackRestore = null;
    };
  }

  function uninstallFallbackShim() {
    if (fallbackRestore !== null) fallbackRestore();
  }

  //#endregion

  //#region document scale ---------------------------------------------------

  /**
   * The root element's pre-existing inline zoom, so unloading the plugin
   * restores exactly what was there before it touched the document.
   */
  var replacedZoom = null;

  function applyZoom(scale) {
    if (typeof document === 'undefined' || document.documentElement === null) return;
    var root = document.documentElement;
    // The head shim owns the zoom: it converts what CSS zoom leaves in window
    // pixels (rects, viewport units, pointer math), so the controls drive that
    // shim instead of writing `zoom` on the root themselves.
    var shim = scaleService();
    if (shim !== null) {
      // The head shim can appear after the fallback was installed (a slow desktop boot injection,
      // a reload). Two shims would divide every rect twice, so the fallback yields right here.
      if (fallbackRestore !== null) uninstallFallbackShim();
      // This module may have written `zoom` inline while the shim was absent. An inline value on
      // <html> outranks the shim's style element, so every later scale change would move
      // --dshzs-scale and re-derive the media-query bounds while the painted zoom stayed at the old
      // value: the shim would convert for a scale the renderer is not using. Hand it back.
      // A page that set its own inline zoom gets that value back, and it still outranks the shim —
      // that is the documented conflict, not something this hand-over can resolve.
      if (replacedZoom !== null) {
        if (replacedZoom) root.style.setProperty('zoom', replacedZoom);
        else root.style.removeProperty('zoom');
        replacedZoom = null;
      }
      shim.set(scale);
      // The shim publishes `data-dshzs` itself now, so this branch writes nothing to the document.
      return;
    }
    if (replacedZoom === null) replacedZoom = root.style.getPropertyValue('zoom');
    if (scale === DEFAULT_SCALE) {
      if (replacedZoom) root.style.setProperty('zoom', replacedZoom);
      else root.style.removeProperty('zoom');
      root.removeAttribute('data-dshzs');
      return;
    }
    root.style.setProperty('zoom', String(scale / 100));
    root.setAttribute('data-dshzs', String(scale));
  }

  /** Plugin unload leaves no trace on the document. */
  function restoreZoom() {
    if (typeof document === 'undefined' || document.documentElement === null) return;
    var root = document.documentElement;
    var shim = scaleService();
    if (shim !== null) {
      // Unloading hands the page back: dispose reverts every patch the shim installed, drops the
      // `window.__dshzs` service object, and resets the document to 100 % on its own. Only calling
      // set(100) would leave one patched prototype per API behind for the rest of the page's life.
      // The page contract only promises get/set, though — another scale implementation may drive
      // the variable without exposing dispose, and unload must not throw halfway through cleanup.
      if (typeof shim.dispose === 'function') shim.dispose();
      else shim.set(DEFAULT_SCALE);
      // A foreign set(100) may not remove the attribute the way ours does.
      root.removeAttribute('data-dshzs');
      return;
    }
    if (replacedZoom) root.style.setProperty('zoom', replacedZoom);
    else root.style.removeProperty('zoom');
    root.removeAttribute('data-dshzs');
  }

  /** Pending animation frame for the post-zoom resize nudge. */
  var resizeFrame = null;

  /**
   * Changing CSS zoom fires no window `resize`, but the shell positions
   * JS-placed overlays (menus, popovers, tooltips) from window metrics when it
   * opens them. One resize nudge after the scale settles lets an overlay that is
   * already open reposition into the zoomed coordinate space.
   * @returns {void}
   */
  function nudgeOverlayLayout() {
    if (typeof window === 'undefined') return;
    if (typeof window.requestAnimationFrame !== 'function') {
      window.dispatchEvent(new Event('resize'));
      return;
    }
    if (resizeFrame !== null) window.cancelAnimationFrame(resizeFrame);
    resizeFrame = window.requestAnimationFrame(function () {
      resizeFrame = null;
      window.dispatchEvent(new Event('resize'));
    });
  }

  /**
   * The display scale the window is rendered at, e.g. "200%". The head shim multiplies
   * `devicePixelRatio` by the zoom so canvases stay sharp; divide that back out, or a 1x display
   * at 125% claims to be a 125% display. The fallback shim leaves the ratio alone, so it must not
   * be divided there.
   * @returns {string} the detected display scale.
   */
  function detectDisplayScale() {
    var ratio = typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number'
      ? window.devicePixelRatio
      : 1;
    var factor = scaleService() === null ? 1 : currentFactor;
    return Math.round((ratio / factor) * 100) + '%';
  }

  //#endregion

  //#region row ---------------------------------------------------------------

  /** Fallback translator used only if the injected locale seat is missing. */
  function fallbackTranslate(key, params) {
    var active = localeFace !== null && typeof localeFace.getLocale === 'function'
      ? String(localeFace.getLocale().active || '')
      : '';
    var dict = active.indexOf('zh') === 0 ? ZH : EN;
    var text = dict[key];
    if (text === undefined) return key;
    if (!params) return text;
    return text.replace(/\{(\w+)\}/g, function (match, name) {
      return name in params ? String(params[name]) : match;
    });
  }

  /** One chevron, sized for the stepper's arrow cells. */
  function chevron(direction) {
    var up = direction === 'up';
    return React.createElement(
      'svg',
      {
        viewBox: '0 0 12 8',
        width: 8,
        height: 6,
        'aria-hidden': 'true',
        focusable: 'false',
        style: { display: 'block' }
      },
      React.createElement('path', {
        d: up ? 'M1 6.5 6 1.5 11 6.5' : 'M1 1.5 6 6.5 11 1.5',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round'
      })
    );
  }

  /**
   * The live zoom value for a row/control: subscribes to scale changes (and to
   * locale changes, so translated copy re-renders) for the component lifetime.
   * @returns {number} the current zoom percentage.
   */
  function useZoomScale() {
    var state = React.useState(getScale());
    var setLocalScale = state[1];
    var localeTick = React.useState(0);
    var bumpLocale = localeTick[1];

    React.useEffect(function () {
      // A scale change between the render and this subscription would otherwise be lost, leaving
      // the control showing a value the document no longer has.
      setLocalScale(getScale());
      var unsubscribeScale = subscribeScale(function () {
        setLocalScale(getScale());
      });
      var unsubscribeLocale = null;
      if (localeFace !== null && typeof localeFace.subscribe === 'function') {
        unsubscribeLocale = localeFace.subscribe(function () {
          bumpLocale(function (tick) { return tick + 1; });
        });
      }
      return function () {
        unsubscribeScale();
        if (unsubscribeLocale !== null) unsubscribeLocale();
      };
    }, []);

    return state[0];
  }

  /**
   * The General Settings preference row: title, detected display scale, a
   * 5%-step stepper, and a reset action. Every visible string comes from the
   * plugin locale namespace (`t` prop), and every color from a theme token.
   * @param {object} props - composed slot props; `t` is bound by `locale`.
   * @returns {object} the row element tree.
   */
  function ZoomRow(props) {
    var translate = typeof props.t === 'function' ? props.t : fallbackTranslate;
    var scale = useZoomScale();
    // Derived on every render so it follows `scale` without a second source of truth; the resize
    // subscription is only the re-render trigger for a window that moved to another display.
    var displayTick = React.useState(0);
    var bumpDisplay = displayTick[1];

    React.useEffect(function () {
      function refreshDisplayScale() {
        bumpDisplay(function (tick) { return tick + 1; });
      }
      window.addEventListener('resize', refreshDisplayScale);
      return function () {
        window.removeEventListener('resize', refreshDisplayScale);
      };
    }, []);

    var displayScale = detectDisplayScale();

    return React.createElement(
      React.Fragment,
      null,
      React.createElement(
        'div',
        { key: 'row', className: 'dshzs-row' },
        React.createElement(
          'div',
          { className: 'dshzs-text' },
          React.createElement('div', {
            className: 'dshzs-title',
            children: translate('title')
          }),
          React.createElement('div', {
            className: 'dshzs-desc',
            children: translate('description', { dpi: displayScale })
          })
        ),
        React.createElement(
          'div',
          { className: 'dshzs-control' },
          React.createElement(
            'div',
            { className: 'dshzs-stepper' },
            React.createElement('span', {
              className: 'dshzs-value',
              role: 'status',
              'aria-live': 'polite',
              children: String(scale) + translate('valueUnit')
            }),
            React.createElement(
              'span',
              { className: 'dshzs-arrows' },
              React.createElement(
                'button',
                {
                  type: 'button',
                  className: 'dshzs-arrow',
                  'aria-label': translate('increase'),
                  title: translate('increase'),
                  disabled: scale >= MAX_SCALE,
                  onClick: function () { setScale(scale + STEP); }
                },
                chevron('up')
              ),
              React.createElement(
                'button',
                {
                  type: 'button',
                  className: 'dshzs-arrow',
                  'aria-label': translate('decrease'),
                  title: translate('decrease'),
                  disabled: scale <= MIN_SCALE,
                  onClick: function () { setScale(scale - STEP); }
                },
                chevron('down')
              )
            )
          ),
          React.createElement(
            'button',
            {
              type: 'button',
              className: 'dshzs-reset',
              title: translate('resetTitle'),
              disabled: scale === DEFAULT_SCALE,
              onClick: function () { setScale(DEFAULT_SCALE); }
            },
            translate('reset')
          )
        )
      )
    );
  }

  /**
   * The Session header's zoom control: `− 125% +` in the header's far-right
   * utilities. Clicking the percentage resets to 100 %. Registered into
   * `conversation.session.header.utilities`.
   * @param {object} props - composed slot props; `t` is bound by `locale`.
   * @returns {object} the control element tree.
   */
  function HeaderZoomControl(props) {
    var translate = typeof props.t === 'function' ? props.t : fallbackTranslate;
    var scale = useZoomScale();
    return React.createElement(
      React.Fragment,
      null,
      React.createElement(
        'div',
        { key: 'hud', className: 'dshzs-hud' },
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dshzs-hud__button',
            'aria-label': translate('decrease'),
            title: translate('decrease'),
            disabled: scale <= MIN_SCALE,
            onClick: function () { setScale(scale - STEP); }
          },
          '\u2212'
        ),
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dshzs-hud__value',
            'aria-label': translate('hudValue', { value: String(scale) + translate('valueUnit') }),
            title: translate('resetTitle'),
            onClick: function () { setScale(DEFAULT_SCALE); }
          },
          String(scale) + translate('valueUnit')
        ),
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dshzs-hud__button',
            'aria-label': translate('increase'),
            title: translate('increase'),
            disabled: scale >= MAX_SCALE,
            onClick: function () { setScale(scale + STEP); }
          },
          '+'
        )
      )
    );
  }

  //#endregion

  // Install the geometry shim as early as this artifact materializes, then
  // apply the stored preference before the shell's first React mount, so the app
  // is never painted at the wrong scale and then corrected.
  applyZoom(currentScale);

  if (typeof window !== 'undefined' && window.__ModuleLoader__ && typeof window.__ModuleLoader__.load === 'function') {
    window.__ModuleLoader__.load({
      id: PLUGIN_ID,
      factory: function (require) {
        React = require('react');

        return {
          inject: ['slots', 'locale'],
          /**
           * Client plugin body: keep the document at the remembered scale, own
           * the locale dictionaries, and contribute the General row.
           * @param {object} ctx - the plugin's client cordis context.
           */
          apply: function (ctx) {
            localeFace = ctx.locale;

            // The head shim owns the zoom. When it is absent (a failed desktop
            // boot injection, a profile that never ran index.js, or the opt-out),
            // install the local fallback so overlays still follow the zoom
            // instead of degrading to a bare CSS zoom.
            ctx.effect(function () {
              var fallback = false;
              if (scaleService() === null && !optOutRequested()) {
                installFallbackShim();
                fallback = fallbackRestore !== null;
                if (!fallback) {
                  console.warn('[' + PLUGIN_ID + '] geometry shim unavailable; overlays will not follow the zoom');
                }
              }
              return function () {
                if (fallback) uninstallFallbackShim();
                restoreZoom();
              };
            }, PLUGIN_ID + ': zoom geometry and document scale');

            // Another tab (same origin) changed the preference: follow it.
            ctx.effect(function () {
              function onStorage(event) {
                if (!event || event.key !== SCALE_KEY) return;
                var next = readStoredScale(SCALE_KEY);
                if (next !== null) adoptExternalScale(next);
              }
              window.addEventListener('storage', onStorage);
              return function () {
                window.removeEventListener('storage', onStorage);
              };
            }, PLUGIN_ID + ': storage sync');

            // Ctrl(⌘)+wheel adjusts the interface zoom; the capture listener
            // also cancels the platform's own wheel zoom for this page.
            ctx.effect(function () {
              window.addEventListener('wheel', handleZoomWheel, { capture: true, passive: false });
              return function () {
                window.removeEventListener('wheel', handleZoomWheel, { capture: true });
                if (wheelResetTimer !== null) {
                  clearTimeout(wheelResetTimer);
                  wheelResetTimer = null;
                }
              };
            }, PLUGIN_ID + ': ctrl+wheel');

            // Ctrl(⌘)+`=` / `-` / `0`: the same accelerators, so the page never ends up with
            // the host's page zoom stacked on this one.
            ctx.effect(function () {
              window.addEventListener('keydown', handleZoomKey, true);
              return function () {
                window.removeEventListener('keydown', handleZoomKey, true);
              };
            }, PLUGIN_ID + ': zoom keys');

            // One stylesheet for both surfaces, owned by the plugin lifetime. Each component used to
            // render its own <style>, so both mounted at once duplicated the rules.
            ctx.effect(function () {
              var style = document.createElement('style');
              style.setAttribute('data-dshzs-styles', '');
              style.textContent = CLIENT_CSS;
              document.head.appendChild(style);
              return function () {
                style.remove();
              };
            }, PLUGIN_ID + ': styles');

            ctx.effect(function () {
              return ctx.locale.register(LOCALE_NAMESPACE, 'en', EN);
            }, PLUGIN_ID + ': en dictionary');
            ctx.effect(function () {
              return ctx.locale.register(LOCALE_NAMESPACE, 'zh', ZH);
            }, PLUGIN_ID + ': zh dictionary');

            ctx.slots.inject('settings.general.item', function () {
              return ctx.slots.register({
                name: 'settings.general.item',
                id: 'zoom',
                order: 13,
                locale: LOCALE_NAMESPACE
              }, ZoomRow);
            });

            // The at-a-glance control in the Session header's right corner.
            ctx.slots.inject('conversation.session.header.utilities', function () {
              return ctx.slots.register({
                name: 'conversation.session.header.utilities',
                id: 'zoom',
                order: 10,
                locale: LOCALE_NAMESPACE
              }, HeaderZoomControl);
            });
          }
        };
      }
    });
  }
})();







