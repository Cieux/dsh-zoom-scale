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
Object.defineProperty(exports, "__esModule", { value: true });
exports.scaleViewportUnits = scaleViewportUnits;
exports.installScaleShim = installScaleShim;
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
