# dsh-zoom-scale

Interface zoom for **DeepSeek Harness (DSH)**. One CSS `zoom` on the document root scales the whole Web / Desktop UI, and a geometry shim converts what that zoom leaves in window pixels back into the CSS pixels layout uses — so menus, tooltips, hover cards and dialogs stay anchored to their triggers at any scale.

## Two halves

| File | Runs in | Owns |
|---|---|---|
| `index.js` | host (Node) | the head script: the shim source, the seed scale, desktop window restore |
| `lib/shim.cjs` | page, before any client module | every geometry conversion; publishes `window.__dshzs` |
| `client.js` | page, as a Loader module | the controls, the preference, the locale dictionaries, a fallback shim |

`index.js` pushes a single `script` into `webserver/index-inject` at `placement: 'head'`. It is a self-contained IIFE: `scaleViewportUnits` and `shimOptedOut` are spliced in as declarations, `installScaleShim` runs with `Config.scale`, and `restoreWindow` reads the saved window bounds. Every `</script` in that text is escaped first — one literal would close the element early and the page would lose the whole script, silently.

`client.js` is an IIFE that registers itself with `window.__ModuleLoader__.load({ id: 'dsh-zoom-scale' })`, injects `slots` and `locale`, and applies the remembered scale before the shell's first React mount, so the UI is never painted at the wrong scale and then corrected.

## What the shim converts

The document gets `html { zoom: <scale>; --dshzs-scale: <scale> }` from a style element the shim owns. Chromium then reports rects, window size and pointer coordinates in visual pixels while CSS lengths stay in layout pixels, which drifts every `position: fixed` overlay by `(scale − 1) ×` its distance from the origin. The shim divides that back out:

| Surface | Converted |
|---|---|
| Element and Range rects | `getBoundingClientRect`, `getClientRects` — the desktop native-view area is the one exception, it is read as window pixels on purpose |
| Window metrics | `innerWidth`, `innerHeight`, `scrollX`, `scrollY`, `pageXOffset`, `pageYOffset` |
| Element metrics | `clientWidth` / `clientHeight` on the viewport element; `scrollWidth`, `scrollHeight`, `scrollTop`, `scrollLeft` on the scrolling element, with the matching setters |
| Scrolling APIs | `scroll`, `scrollTo`, `scrollBy` on `window` and on the scrolling element, numbers or an options object |
| Visual viewport | `width`, `height`, `offsetLeft`, `offsetTop`, `pageLeft`, `pageTop` |
| Pointer | `MouseEvent` `clientX/Y`, `pageX/Y`, `x/y`, `offsetX/Y`, `layerX/Y`, `movementX/Y` — trusted events only |
| Wheel | `deltaX/Y/Z` in pixel mode, trusted only |
| Device pixel ratio | multiplied by the scale, so canvases and PDF pages stay sharp |
| Zoom introspection | `currentCSSZoom` divided back out, only for elements that have a box |
| SVG | `getScreenCTM` matrix |
| Hit testing | `elementFromPoint`, `elementsFromPoint`, `caretRangeFromPoint`, `caretPositionFromPoint` |
| Viewport units | every declaration holding `vw/vh/vmin/vmax` — including the `svw` / `lvh` / `dvi` forms — rewritten to `calc(<n><unit> / var(--dshzs-scale, 1))` |
| Media queries | `@media` preludes and `matchMedia`: length bounds multiplied by the scale, resolution bounds divided |
| Resize | exactly one deferred `resize` per change, dispatched after layout has caught up |

Every step is individually guarded: a missing API logs a warning and degrades one behaviour instead of taking the whole zoom down. Every patch is also undone on dispose, and converted inline styles are restored unless page code replaced them since.

### Stylesheet coverage

Converted values are written as `calc(... / var(--dshzs-scale))`, so a later scale change moves every measurement at once and no stylesheet is rescanned. What has to be caught is new CSS, and each route is hooked:

- one full scan of `document.styleSheets` and `adoptedStyleSheets` when the shim starts;
- a `MutationObserver` for rewritten `<style>` text, added or changed `<style>` / `<link>` nodes, and `[style]` attributes and subtrees;
- the `adoptedStyleSheets` setter;
- `CSSStyleSheet.insertRule` and `replaceSync`, which is the only way rules built at runtime by CSS-in-JS reach the page;
- a capture-phase `load` listener for sheets that finish after the scan.

Media queries keep their original text, because the same text is re-derived whenever the scale changes.

`matchMedia` returns a stand-in list that owns its own listeners, mirrors `media` and `matches`, supports `onchange`, `addEventListener` (including `once` and `signal`), `removeEventListener`, `addListener` and `removeListener`, and refreshes the underlying query on each change. A query without a length or resolution bound is handed back untouched.

## Controls

Range 75 %–200 %, 5 % steps, default 100 %.

| Entry point | Where | Behaviour |
|---|---|---|
| Settings row | Settings → General → Interface zoom (`settings.general.item`, id `zoom`, order 13) | stepper with hover-revealed chevrons, live value, Reset; the description reports the detected display scale |
| Header control | Session header utilities (`conversation.session.header.utilities`, id `zoom`, order 10) | `− 125% +`; clicking the percentage resets to 100 % |
| Wheel | `Ctrl` (`⌘`) + wheel anywhere | 20 px of delta per step, 400 ms idle reset; line and page delta modes are normalised to 33 px and 400 px |
| Keys | `Ctrl`/`⌘` + `=`, `-`, `0` | step up, step down, reset; caught in the capture phase so the host's own page zoom never stacks on top |

Both controls read the scale from one subscriber list, so they always show the same value, and they re-render on locale changes too.

## Preference

| Store | Key | Note |
|---|---|---|
| cookie | `dshzs` | host-scoped, one year, `Path=/`, `SameSite=Lax`, `Secure` on https — the only store that survives the desktop shell's per-launch port |
| localStorage | `dshzs:scale` | mirror of the same value, `{"scale":125}` |
| localStorage | `dshzs:window` | desktop window bounds, read by the head script to restore size and position |
| localStorage | `dshzs:no-geometry-shim` | diagnostics: `'1'` runs the zoom without any conversion |
| `html[data-dshzs]` | `"125"` | styling hook while the zoom is not 100 % |

Read order is cookie, then localStorage, then the seed the head script installed, then 100 %. Whatever is found is written back to both stores. A `storage` event from another tab is adopted without writing back.

## Page contract

| Surface | Value | Who reads it |
|---|---|---|
| `--dshzs-scale` | `1.25` | every converted declaration |
| `window.__dshzs` | `{ get, set, dispose }` | this plugin, and any other scale implementation that wants to take over |

The zoom has one owner. `client.js` drives `window.__dshzs` when that object exists; when it does not — a host that drops the injection, or the diagnostics opt-out — it installs a fallback that patches rects, window size and pointer coordinates, and detects once whether this renderer reports pointer coordinates in visual pixels. The two never run together, so no rect is divided twice.

## Install

```bash
# from a local directory
dsh plugin add /path/to/dsh-zoom-scale

# or from the packaged artifact
dsh plugin add ./dsh-zoom-scale-0.2.0.tgz
```

The package adds one Loader row (`zoom`, name `dsh-zoom-scale`) through `cordis.patch.yml` and replaces no official DSH component. Reload DSH after installing; a restart is recommended for the desktop app. The Interface zoom row appears under Settings → General.

## Development

```bash
npm run check   # node --check on client.js, index.js and lib/shim.cjs
```

The published file set is `lib/`, `client.js`, `cordis.patch.yml`, `README.md` and `LICENSE`. `package.json` also declares `npm test` (shim behaviour under jsdom) and `npm run test:browser` (geometry in a real Chromium); both suites live in the repository, outside the published set.

## License

MIT

---

# dsh-zoom-scale（中文）

DeepSeek Harness（DSH）Web / Desktop 界面的整体缩放插件。文档根节点上一句 CSS `zoom` 把整个 UI 按比例缩放，再由一层几何 shim 把缩放后留在窗口像素里的量换算回布局使用的 CSS 像素 —— 菜单、tooltip、hover card、弹窗因此在任何缩放下都贴住各自的触发元素。

## 两半

| 文件 | 运行位置 | 负责 |
|---|---|---|
| `index.js` | 宿主（Node） | head 脚本：shim 源码、初始缩放值、桌面窗口还原 |
| `lib/shim.cjs` | 页面，早于任何客户端模块 | 全部几何换算；发布 `window.__dshzs` |
| `client.js` | 页面，作为 Loader 模块 | 控件、偏好读写、语言词条、兜底 shim |

`index.js` 往 `webserver/index-inject` 推一个 `script`，`placement: 'head'`。这段 IIFE 自包含：`scaleViewportUnits` 与 `shimOptedOut` 以函数声明内联，`installScaleShim` 接收 `Config.scale`，`restoreWindow` 读取保存的窗口包围盒。拼接前会转义其中所有 `</script` —— 一个这样的字面量就会提前关闭元素，页面静默丢掉整段脚本。

`client.js` 是一个 IIFE，通过 `window.__ModuleLoader__.load({ id: 'dsh-zoom-scale' })` 注册自己，注入 `slots` 与 `locale`，并在宿主首次 React 挂载之前应用记住的缩放值，界面因此不会先以错误比例绘制再被纠正。

## shim 换算什么

文档根节点由 shim 自己持有的 style 元素写入 `html { zoom: <scale>; --dshzs-scale: <scale> }`。此后 Chromium 在窗口像素里报告 rect、窗口尺寸和指针坐标，而 CSS 长度仍在布局像素里，于是每个 `position: fixed` 浮层都会按 `(scale − 1) ×` 距原点的距离漂移。shim 把这些量除回去：

| 面 | 换算内容 |
|---|---|
| Element 与 Range 的 rect | `getBoundingClientRect`、`getClientRects` —— 例外是桌面原生视图区域，它本就按窗口像素读取 |
| 窗口尺寸与滚动 | `innerWidth`、`innerHeight`、`scrollX`、`scrollY`、`pageXOffset`、`pageYOffset` |
| 元素尺寸与滚动 | 视口元素上的 `clientWidth` / `clientHeight`；滚动元素上的 `scrollWidth`、`scrollHeight`、`scrollTop`、`scrollLeft`，含对应 setter |
| 滚动 API | `window` 与滚动元素上的 `scroll`、`scrollTo`、`scrollBy`，数字或选项对象两种写法 |
| VisualViewport | `width`、`height`、`offsetLeft`、`offsetTop`、`pageLeft`、`pageTop` |
| 指针 | `MouseEvent` 的 `clientX/Y`、`pageX/Y`、`x/y`、`offsetX/Y`、`layerX/Y`、`movementX/Y` —— 仅可信事件 |
| 滚轮 | `deltaX/Y/Z`，仅像素模式、仅可信事件 |
| 设备像素比 | 乘以缩放值，canvas 与 PDF 页面因此保持清晰 |
| 缩放自省 | `currentCSSZoom` 除回去，仅对拥有盒子的元素 |
| SVG | `getScreenCTM` 矩阵 |
| 命中测试 | `elementFromPoint`、`elementsFromPoint`、`caretRangeFromPoint`、`caretPositionFromPoint` |
| 视口单位 | 含 `vw/vh/vmin/vmax`（含 `svw`、`lvh`、`dvi` 等写法）的声明改写为 `calc(<n><unit> / var(--dshzs-scale, 1))` |
| 媒体查询 | `@media` 前导与 `matchMedia`：长度边界乘以缩放值，分辨率边界除以缩放值 |
| resize | 每次变化只派发一次延迟 `resize`，在布局跟上新缩放之后 |

每一步单独兜底：某个 API 缺失只记一条告警、退化一项行为，不会连带停掉整个缩放。所有补丁在 dispose 时撤销，被换算过的行内样式也会还原 —— 除非页面代码此后已改写它。

### 样式表覆盖

换算后的值写成 `calc(... / var(--dshzs-scale))`，所以之后再改缩放值，所有测量一起移动，不必重扫样式表。需要捕获的是新来的 CSS，每条路径都挂了钩子：

- 启动时对 `document.styleSheets` 与 `adoptedStyleSheets` 走一遍；
- `MutationObserver` 观察 `<style>` 文本被改写、`<style>` / `<link>` 节点的增改、`[style]` 属性与子树；
- `adoptedStyleSheets` 的 setter；
- `CSSStyleSheet.insertRule` 与 `replaceSync` —— 运行时构造的 CSS-in-JS 规则只有这一条路进页面；
- 捕获阶段的 `load` 监听，收拢扫描之后才加载完的样式表。

媒体查询保留原始文本，缩放值变化时按原文重新推导。

`matchMedia` 返回一个替身列表：自己持有监听、镜像 `media` 与 `matches`，支持 `onchange`、`addEventListener`（含 `once` 与 `signal`）、`removeEventListener`、`addListener`、`removeListener`，每次变化刷新底层查询。不含长度或分辨率边界的查询原样交回。

## 控件

区间 75 %–200 %，步进 5 %，默认 100 %。

| 入口 | 位置 | 行为 |
|---|---|---|
| 设置行 | 设置 → 通用设置 → 界面缩放（`settings.general.item`，id `zoom`，order 13） | 悬停显形的上下箭头步进、实时数值、重置；描述里显示检测到的显示器缩放 |
| 头部控件 | 会话头部工具区（`conversation.session.header.utilities`，id `zoom`，order 10） | `− 125% +`；点击百分比重置为 100 % |
| 滚轮 | 任意位置 `Ctrl`（macOS `⌘`）+ 滚轮 | 累计 20 px 走一步，400 ms 空闲归零；行/页两种 deltaMode 分别归一到 33 px 与 400 px |
| 键盘 | `Ctrl`/`⌘` + `=`、`-`、`0` | 放大、缩小、重置；在捕获阶段拦截，宿主的页面缩放不会叠加 |

两个控件读同一个订阅列表，显示的数值始终一致，语言切换时一起重绘。

## 偏好存储

| 位置 | 键 | 说明 |
|---|---|---|
| cookie | `dshzs` | 按 host 生效，一年，`Path=/`、`SameSite=Lax`、https 下加 `Secure` —— 唯一能在桌面壳每次启动换端口后存活的地方 |
| localStorage | `dshzs:scale` | 同一数值的镜像，`{"scale":125}` |
| localStorage | `dshzs:window` | 桌面窗口包围盒，由 head 脚本读取以还原窗口大小与位置 |
| localStorage | `dshzs:no-geometry-shim` | 诊断：置 `'1'` 后只缩放、不做任何换算 |
| `html[data-dshzs]` | `"125"` | 非 100 % 时的样式钩子 |

读取顺序是 cookie、localStorage、head 脚本装入的初始值、100 %。读到的值会回写到两个存储。另一个标签页触发的 `storage` 事件会被采纳，但不回写。

## 页面契约

| 接口 | 值 | 谁读 |
|---|---|---|
| `--dshzs-scale` | `1.25` | 所有转换后的声明 |
| `window.__dshzs` | `{ get, set, dispose }` | 本插件，以及想接管的另一套缩放实现 |

缩放只有一个持有者。`client.js` 在 `window.__dshzs` 存在时驱动它；不存在时 —— 宿主没注入，或开诊断开关 —— 装一套兜底：补 rect、窗口尺寸与指针坐标，并探测一次这个渲染器的指针坐标是不是窗口像素。两者不会同时运行，同一个 rect 不会被除两次。

## 安装

```bash
# 本地目录
dsh plugin add /path/to/dsh-zoom-scale

# 或安装打包产物
dsh plugin add ./dsh-zoom-scale-0.2.0.tgz
```

包装通过 `cordis.patch.yml` 只新增一行 Loader 条目（`zoom`，name `dsh-zoom-scale`），不替换任何官方 DSH 组件。安装后重载 DSH（桌面应用建议重启），在 设置 → 通用设置 里即可看到「界面缩放」一行。

## 开发

```bash
npm run check   # 对 client.js、index.js、lib/shim.cjs 做 node --check
```

发布内容为 `lib/`、`client.js`、`cordis.patch.yml`、`README.md`、`LICENSE`。`package.json` 另声明了 `npm test`（jsdom 下的 shim 行为）与 `npm run test:browser`（真实 Chromium 里的几何），两套测试都在仓库里，不在发布集合内。

## 许可

MIT
