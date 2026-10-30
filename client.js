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
  // Cached layout→visual multiplier: the fallback reads it on every rect, window metric and
  // pointer coordinate, so the division stays out of those paths.
  var currentFactor = currentScale === DEFAULT_SCALE ? 1 : currentScale / 100;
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

  // Fallback geometry shim. The head script above is the primary owner and is
  // normally injected before this module runs (desktop reaches it through the
  // boot IPC injections, web through the server-rendered index). When it is
  // absent — a failed desktop boot handshake, the diagnostics opt-out, or a host
  // that drops `webserver/index-inject` — `zoom` would still be applied with no
  // conversion and every `position: fixed` overlay would drift. This copy is
  // installed only in that case, so the two shims can never divide the same
  // rect twice.
  var fallbackRestore = null;
  var pointerCoordinatesAreVisual = null;

  /** Escape hatch: `localStorage['dshzs:no-geometry-shim'] = '1'` plus a reload. */
  function optOutRequested() {
    try {
      return window.localStorage.getItem(OPT_OUT_KEY) === '1';
    } catch (error) {
      return false;
    }
  }

  /** The zoom applied to the document, as a layout→visual multiplier. */
  function layoutFactor() {
    return currentFactor;
  }

  /** Move the scale and its cached multiplier together. */
  function setCurrentScale(value) {
    currentScale = value;
    currentFactor = value === DEFAULT_SCALE ? 1 : value / 100;
  }

  function rectContainsPoint(rect, x, y) {
    return x >= rect.left - 2 && x <= rect.right + 2 && y >= rect.top - 2 && y <= rect.bottom + 2;
  }

  function installFallbackShim() {
    if (fallbackRestore !== null) return;
    if (optOutRequested()) return;
    if (scaleService() !== null) return;
    if (typeof Element === 'undefined' || typeof MouseEvent === 'undefined') return;
    var restores = [];
    var originalRect = Element.prototype.getBoundingClientRect;

    Element.prototype.getBoundingClientRect = function () {
      var rect = originalRect.call(this);
      var factor = layoutFactor();
      if (factor === 1) return rect;
      return new DOMRect(rect.x / factor, rect.y / factor, rect.width / factor, rect.height / factor);
    };
    restores.push(function () {
      Element.prototype.getBoundingClientRect = originalRect;
    });

    function patchWindowDimension(name) {
      var owner = window;
      var descriptor = null;
      while (owner !== null) {
        descriptor = Object.getOwnPropertyDescriptor(owner, name);
        if (descriptor !== undefined) break;
        owner = Object.getPrototypeOf(owner);
      }
      if (descriptor === undefined || typeof descriptor.get !== 'function') return;
      var nativeGetter = descriptor.get;
      var ownDescriptor = owner === window ? descriptor : null;
      try {
        Object.defineProperty(window, name, {
          configurable: true,
          enumerable: descriptor.enumerable === true,
          get: function () {
            var value = nativeGetter.call(window);
            var factor = layoutFactor();
            return factor === 1 ? value : Math.round(value / factor);
          }
        });
      } catch (error) {
        return;
      }
      restores.push(function () {
        try {
          if (ownDescriptor !== null) Object.defineProperty(window, name, ownDescriptor);
          else delete window[name];
        } catch (error) {
          // A fresh page realm restores everything on reload anyway.
        }
      });
    }
    patchWindowDimension('innerWidth');
    patchWindowDimension('innerHeight');

    function patchPointerCoordinate(name) {
      var descriptor = Object.getOwnPropertyDescriptor(MouseEvent.prototype, name);
      if (descriptor === undefined || typeof descriptor.get !== 'function') return;
      var nativeGetter = descriptor.get;
      try {
        Object.defineProperty(MouseEvent.prototype, name, {
          configurable: true,
          enumerable: descriptor.enumerable === true,
          get: function () {
            var value = nativeGetter.call(this);
            var factor = layoutFactor();
            if (factor === 1 || pointerCoordinatesAreVisual !== true) return value;
            return value / factor;
          }
        });
      } catch (error) {
        return;
      }
      restores.push(function () {
        Object.defineProperty(MouseEvent.prototype, name, descriptor);
      });
    }
    patchPointerCoordinate('clientX');
    patchPointerCoordinate('clientY');

    // Learn once whether this Chromium reports pointer coordinates in visual
    // pixels, so a future mapping change does not silently break the fallback.
    function detectPointerSpace(event) {
      if (pointerCoordinatesAreVisual !== null) return;
      var target = event.target;
      if (target === null || target === undefined || typeof target.getBoundingClientRect !== 'function') return;
      var visualRect = originalRect.call(target);
      var layoutRect = target.getBoundingClientRect();
      var inVisual = rectContainsPoint(visualRect, event.clientX, event.clientY);
      var inLayout = rectContainsPoint(layoutRect, event.clientX, event.clientY);
      if (inVisual && !inLayout) pointerCoordinatesAreVisual = true;
      else if (inLayout && !inVisual) pointerCoordinatesAreVisual = false;
    }
    window.addEventListener('pointermove', detectPointerSpace, true);
    window.addEventListener('pointerdown', detectPointerSpace, true);
    restores.push(function () {
      window.removeEventListener('pointermove', detectPointerSpace, true);
      window.removeEventListener('pointerdown', detectPointerSpace, true);
    });

    fallbackRestore = function () {
      for (var index = restores.length - 1; index >= 0; index -= 1) {
        try {
          restores[index]();
        } catch (error) {
          // Best effort; a reload restores the realm.
        }
      }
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







