# dsh-zoom-scale

Interface zoom for **DeepSeek Harness (DSH)**. Scales the whole Web / Desktop UI and keeps every overlay (menus, tooltips, hover cards, dialogs) anchored to its trigger at any zoom level.

## Features

- **Range**: 75% – 200%, 5% steps
- **Entry points**
  - Settings → General → Interface zoom (stepper + reset)
  - Session header `− 125% +` control (click the percentage to reset to 100%)
  - `Ctrl` (`⌘` on macOS) + wheel
  - `Ctrl`/`⌘` + `=`, `-`, `0`
- **Persistence**: same-origin cookie (the desktop shell changes ports between launches) mirrored to localStorage

## Two halves

| File | Runs in | Owns |
|---|---|---|
| `index.js` | host (Node) | the head script: the shim source, the seed scale, a reserved desktop-window-restore hook (not implemented, see [Desktop window memory](#desktop-window-memory)) |
| `lib/shim.cjs` | page, before any client module | every geometry conversion; publishes `window.__dshzs` |
| `client.js` | page, as a Loader module | the controls, the preference, the locale dictionaries, a fallback shim |

`index.js` injects one head script, so the shim is installed before any client module runs and applies the remembered scale before the shell's first mount. `client.js` drives `window.__dshzs` when it exists and installs a fallback only when it does not, so no rect is divided twice.

## What the shim converts

<details>
<summary>What gets converted, and how stylesheets are kept in step</summary>

Chromium reports rects, window size and pointer coordinates in visual pixels after `html { zoom }`, while CSS lengths stay in layout pixels — every `position: fixed` overlay would drift. The shim divides that back out, roughly for: element and Range rects, window and `VisualViewport` metrics, scrolling APIs, pointer and wheel coordinates, hit testing, SVG screen matrices, viewport units (`vw/vh/vmin/vmax` → `calc(… / var(--dshzs-scale))`), media-query bounds and `devicePixelRatio`. `ResizeObserverEntry` reads (`contentRect`, `contentBoxSize`, `borderBoxSize`) are already layout CSS pixels, so they are not divided; values that pixel snapping pushed just below an integer (1 px reads 0.984375) are snapped back. Every step is guarded on its own, so a missing API degrades one behaviour instead of the whole zoom.

### Stylesheet coverage

Converted declarations follow `--dshzs-scale`, so a scale change only re-derives media-query bounds and no stylesheet is rescanned. New CSS is caught by a `MutationObserver`, the `adoptedStyleSheets` setter, `CSSStyleSheet.insertRule` / `replaceSync`, and a capture-phase `load` listener.

</details>

## Desktop window memory

<details>
<summary>Reserved contract and the plugins that implement it today</summary>

**Reserved, not implemented.** The head script reads `localStorage['dshzs:window']` and, under the `dsh-app:` protocol the desktop shell uses, restores the main window with `resizeTo` / `moveTo`. This plugin never writes that key, so the branch does nothing today; it is kept only as the contract a later implementation would fill.

Payload — CSS pixels (DIP), screen coordinates:

```json
{ "x": 234, "y": 90, "w": 1440, "h": 900 }
```

Only a position inside the **current display's work area** is restored: `saved.x` / `saved.y` are checked against `screen.availLeft` / `availTop`, so a position on another monitor is dropped while the size still applies. The shell may also impose a minimum size of its own.

If you need the feature now, install one of these instead:

| Plugin | Platform | Notes |
|---|---|---|
| `dsh-window-bounds` | all | page-side `resizeTo` / `moveTo`, logical pixels; does not restore the maximized state |
| `dsh-window-state` | Windows | native `user32.dll`, also remembers the maximized state; the window may flash at the default size first |

Install only one. They write different keys but drive the same window, so the last writer wins. Neither needs a change here: a window resize needs no hook, because `vw` / `vh` are already rewritten to `calc(… / var(--dshzs-scale))`.

</details>

## Install

```bash
# from a local directory
dsh plugin add /path/to/dsh-zoom-scale

# or from the packaged artifact
dsh plugin add ./dsh-zoom-scale-0.2.10.tgz
```

After installation reload DSH (a restart is recommended for the desktop app). The "Interface zoom" row appears under Settings → General.

## Compatibility

<details>
<summary>Contract rules when other CSS or plugins are involved</summary>

- **DSH 0.1.7 or newer.** The head script is delivered through `webserver/index-inject`, and 0.1.7-rc.1 is the first release whose published packages provide it. 0.1.0–0.1.6 were not tested. `schemastery` is loaded optionally, so a profile that carries only this plugin still boots (the configurable scale is then absent and the seed stays at 100 %).
- **Upgrading from 0.2.4 or earlier: rename the patch id.** The bundle patch id is `dsh-zoom-scale` since 0.2.5, but a profile's own `cordis.patch.yml` is not migrated for you. If it still carries `- id: zoom`, that entry covers something that no longer exists and the plugin silently does not load (no head script, no `window.__dshzs`). Rename the id in the profile file and restart.
- **Do not set `zoom` on the root.** The shim owns `html { zoom }`; a second `html` declaration overwrites it (or is overwritten, depending on cascade order) and desynchronises every conversion. `zoom` on a descendant multiplies with the root zoom, so leave `zoom` alone outside the shim.
- **Do not use `transform: scale()` to zoom.** It multiplies with the root zoom, creates a containing block that re-anchors `position: fixed` overlays (the shim cannot correct that), makes `getBoundingClientRect` disagree with the conversions, and stretches glyphs instead of re-rasterising them.
- **Do not write `--dshzs-scale`.** The shim rewrites it on every change; an inline value on `<html>` wins over the shim's stylesheet and breaks every converted length. Read the variable, never write it.
- **Viewport units are rewritten** in stylesheets and in rules added through `insertRule`, `replaceSync` and `adoptedStyleSheets`. Inline `style` attributes are converted too, but only after they are observed, so put first-paint-critical measurements in stylesheet rules.
- **Colours: use the `--dsw-*` tokens.** Hard-coded colours do not follow the dark theme.
- **To read the current scale**, use `window.__dshzs?.get()` or `html[data-dshzs]` (published by the head shim itself, absent at 100 %). Do not read `documentElement.style.zoom`: in shim mode the zoom lives in a `<style>` element and only the fallback path writes it inline. At 100 % that style is empty and `data-dshzs` is absent — that does not mean the plugin is missing.
- **Do not install a second shim.** `window.__dshzs` has one owner; wrapping the same properties again divides every rect twice. Drive the existing object with `set()`.

</details>

## Changelog

<details open>
<summary>0.2.10 (latest)</summary>

- **Fix**: DSH 0.3's session panel disappeared at most zoom levels. Its dock probe is a 1 CSS px element and the panel checks `ResizeObserverEntry.contentRect.width >= 1`; Chromium's pixel snapping reports that probe as 0.984375 at fractional zoom, so the panel concludes it does not fit and hides. The shim now snaps observer rects and box sizes that land within 0.02 px of an integer, and the probe reads 1 px at every step again.
- **Converted coverage**: `ResizeObserverEntry.contentRect`, `contentBoxSize` and `borderBoxSize` go through the shim now (they are already layout CSS pixels — only snapping is applied, not division). A genuine fractional length such as 10.4 px is left untouched, and a panel that truly does not fit still hides.

</details>

## License

MIT

---

# dsh-zoom-scale（中文）

DeepSeek Harness（DSH）Web / Desktop 界面的整体缩放插件。把整个 UI 按比例缩放，同时保证所有浮层（菜单、tooltip、hover card、弹窗）在任意缩放下仍然贴住各自的触发元素。

## 功能

- **区间**：75% – 200%，5% 步进
- **入口**
  - 设置 → 通用设置 → 界面缩放（带 +/- 步进与重置）
  - 会话头部右侧的 `− 125% +` 控件（点击百分比重置为 100%）
  - `Ctrl`（macOS 为 `⌘`）+ 滚轮直接缩放
  - `Ctrl`/`⌘` + `=`、`-`、`0`
- **记忆**：缩放值写入同源 cookie（桌面壳每次启动端口会变，cookie 按 host 保留）并镜像到 localStorage

## 两半

| 文件 | 运行位置 | 负责 |
|---|---|---|
| `index.js` | 宿主（Node） | head 脚本：shim 源码、初始缩放值、预留的桌面窗口还原接口（未实装，见[桌面窗口记忆](#桌面窗口记忆)） |
| `lib/shim.cjs` | 页面，早于任何客户端模块 | 全部几何换算；发布 `window.__dshzs` |
| `client.js` | 页面，作为 Loader 模块 | 控件、偏好读写、语言词条、兜底 shim |

`index.js` 注入一段 head 脚本，shim 因此在任何客户端模块之前安装，并在宿主首次挂载前应用记住的缩放值。`client.js` 在 `window.__dshzs` 存在时驱动它，不存在时才安装兜底 shim，同一个 rect 不会被除两次。

## shim 换算什么

<details>
<summary>换算覆盖的范围，以及样式表如何跟上</summary>

`html { zoom }` 之后，Chromium 在窗口像素里报告 rect、窗口尺寸和指针坐标，而 CSS 长度仍在布局像素里 —— 每个 `position: fixed` 浮层都会漂移。shim 把这些量除回去，大致覆盖：元素与 Range 的 rect、窗口与 `VisualViewport` 尺寸、滚动 API、指针与滚轮坐标、命中测试、SVG 屏幕矩阵、视口单位（`vw/vh/vmin/vmax` → `calc(… / var(--dshzs-scale))`）、媒体查询边界与 `devicePixelRatio`。`ResizeObserverEntry` 的 `contentRect` / `contentBoxSize` / `borderBoxSize` 本来就是布局像素，不除缩放，只把被像素吸附压到整数以下的读数（如 1 px → 0.984375）吸附回原整数。每一步单独兜底：某个 API 缺失只退化一项行为，不会连带停掉整个缩放。

### 样式表覆盖

换算后的声明通过 `--dshzs-scale` 跟随缩放，所以换档时只需重新推导媒体查询边界，不会重扫样式表。新来的 CSS 由 `MutationObserver`、`adoptedStyleSheets` 的 setter、`CSSStyleSheet.insertRule` / `replaceSync` 以及捕获阶段的 `load` 监听收拢。

</details>

## 桌面窗口记忆

<details>
<summary>预留契约，以及现在就能实现它的插件</summary>

**预留接口，未实装。** head 脚本会读 `localStorage['dshzs:window']`，在桌面壳使用的 `dsh-app:` 协议下用 `resizeTo` / `moveTo` 还原主窗口。本插件从不写这个键，所以这条分支目前不会生效 —— 它只是留给将来实装时用的契约。

负载格式为 CSS 像素（DIP）、屏幕坐标：

```json
{ "x": 234, "y": 90, "w": 1440, "h": 900 }
```

只还原**当前显示器工作区**内的位置：`saved.x` / `saved.y` 相对 `screen.availLeft` / `availTop` 校验，位于其它显示器的位置会被丢弃，尺寸仍然生效。壳也可能有自己的最小尺寸约束。

现在就想要这个功能，请改装下面的插件：

| 插件 | 平台 | 说明 |
|---|---|---|
| `dsh-window-bounds` | 全平台 | 页面侧 `resizeTo` / `moveTo`，逻辑像素；不还原最大化 |
| `dsh-window-state` | 仅 Windows | 原生 `user32.dll`，能记住最大化；窗口会先以默认尺寸闪现一次 |

两者只装一个：键不同，但操作的是同一个窗口，谁后跑谁赢。装哪个都不需要改本插件 —— 窗口尺寸变化不需要钩子，`vw` / `vh` 已被改写成 `calc(… / var(--dshzs-scale))`。

</details>

## 安装

```bash
# 本地目录
dsh plugin add /path/to/dsh-zoom-scale

# 或安装打包产物
dsh plugin add ./dsh-zoom-scale-0.2.10.tgz
```

安装后重载 DSH（桌面应用建议重启），在 设置 → 通用设置 中即可看到「界面缩放」一行。

## 与其它 CSS / 插件共处

<details>
<summary>与其它 CSS / 插件共处时的契约规则</summary>

- **需要 DSH 0.1.7 及以上**：head 脚本经 `webserver/index-inject` 注入，0.1.7-rc.1 是查证过第一个提供该事件的发布；0.1.0–0.1.6 未验证。`schemastery` 改为可选加载，所以只装本插件的干净 profile 也能启动（此时没有可配置的缩放项，种子保持 100 %）。
- **从 0.2.4 及更早升级：记得改 patch id**：bundle patch 的 id 从 0.2.5 起是 `dsh-zoom-scale`，但 profile 自己的 `cordis.patch.yml` 不会自动迁移。如果里面还写着 `- id: zoom`，那条覆盖的是一个已不存在的条目，插件会**静默不加载**（没有 head 脚本、也没有 `window.__dshzs`）。把 id 改掉再重启。
- **不要给根元素写 `zoom`**：`html { zoom }` 归 shim 所有，再写一条会覆盖它（或被它覆盖，取决于层叠顺序），换算随之错位；而**后代元素**上的 `zoom` 会与根缩放相乘，所以 shim 之外不要碰 `zoom`。
- **不要用 `transform: scale()` 做缩放**：它会与根缩放相乘，创建新的包含块使 `position: fixed` 浮层改相对它定位（shim 修正不了），让 `getBoundingClientRect` 与换算结果不一致，而且文字是被拉伸而非重新栅格化。
- **不要写 `--dshzs-scale`**：shim 每次换档都会重写它；写在 `<html>` 内联样式上反而会赢过 shim 的样式表，让所有换算长度失效。请读它，不要写它。
- **视口单位会被改写**：样式表里的 `100vh` 变成 `calc(100vh / var(--dshzs-scale, 1))`，运行时经 `insertRule`、`replaceSync`、`adoptedStyleSheets` 插入的规则同样接管。内联 `style` 也会转换，但要等它被观察到，所以首帧就要准确的尺寸优先写成样式表规则。
- **颜色用 `--dsw-*` 令牌**：硬编码颜色不会跟随暗色主题。
- **判断当前缩放**用 `window.__dshzs?.get()`（百分比）或 `html[data-dshzs]`（由 head shim 自己发布，100 % 时不存在）。不要读 `documentElement.style.zoom`：shim 模式下 zoom 写在 `<style>` 里，只有降级路径才写内联；100 % 时那条样式表是空的、也没有 `data-dshzs`，但这不代表插件没装。
- **不要再装一套 shim**：`window.__dshzs` 只有一个持有者，重复包装同一批属性会让每个 rect 被除两次。要接管请调用它的 `set()`。

</details>

## 变更记录

<details open>
<summary>0.2.10（最新）</summary>

- **修复**：DSH 0.3 的会话面板在非整档缩放下消失。面板用一个 1 CSS px 的探针判定能否停靠（`ResizeObserverEntry.contentRect.width >= 1`），而 Chromium 的像素吸附在非整档缩放下会把这个探针报成 0.984375，面板便判定「放不下」而隐藏。shim 现在把落在整数 ±0.02 px 内的观测值吸附回那个整数，探针每一档都重新读回 1 px。
- **换算范围**：`ResizeObserverEntry.contentRect`、`contentBoxSize`、`borderBoxSize` 现在也经 shim 返回（它们本来就是布局 CSS 像素：只做吸附，不除缩放）。真实的小数长度（如 10.4 px）不受影响，窗口确实放不下时面板仍会隐藏。

</details>

## 许可

MIT
