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
| `index.js` | host (Node) | the head script: the shim source, the seed scale, desktop window restore |
| `lib/shim.cjs` | page, before any client module | every geometry conversion; publishes `window.__dshzs` |
| `client.js` | page, as a Loader module | the controls, the preference, the locale dictionaries, a fallback shim |

`index.js` injects one head script, so the shim is installed before any client module runs and applies the remembered scale before the shell's first mount. `client.js` drives `window.__dshzs` when it exists and installs a fallback only when it does not, so no rect is divided twice.

## What the shim converts

Chromium reports rects, window size and pointer coordinates in visual pixels after `html { zoom }`, while CSS lengths stay in layout pixels — every `position: fixed` overlay would drift. The shim divides that back out, roughly for: element and Range rects, window and `VisualViewport` metrics, scrolling APIs, pointer and wheel coordinates, hit testing, SVG screen matrices, viewport units (`vw/vh/vmin/vmax` → `calc(… / var(--dshzs-scale))`), media-query bounds and `devicePixelRatio`. Every step is guarded on its own, so a missing API degrades one behaviour instead of the whole zoom.

### Stylesheet coverage

Converted declarations follow `--dshzs-scale`, so a scale change only re-derives media-query bounds and no stylesheet is rescanned. New CSS is caught by a `MutationObserver`, the `adoptedStyleSheets` setter, `CSSStyleSheet.insertRule` / `replaceSync`, and a capture-phase `load` listener.

## Install

```bash
# from a local directory
dsh plugin add /path/to/dsh-zoom-scale

# or from the packaged artifact
dsh plugin add ./dsh-zoom-scale-0.2.3.tgz
```

After installation reload DSH (a restart is recommended for the desktop app). The "Interface zoom" row appears under Settings → General.

## Compatibility

- **Do not set `zoom` on the root.** The shim owns `html { zoom }`; a second `html` declaration overwrites it (or is overwritten, depending on cascade order) and desynchronises every conversion. `zoom` on a descendant multiplies with the root zoom, so leave `zoom` alone outside the shim.
- **Do not use `transform: scale()` to zoom.** It multiplies with the root zoom, creates a containing block that re-anchors `position: fixed` overlays (the shim cannot correct that), makes `getBoundingClientRect` disagree with the conversions, and stretches glyphs instead of re-rasterising them.
- **Do not write `--dshzs-scale`.** The shim rewrites it on every change; an inline value on `<html>` wins over the shim's stylesheet and breaks every converted length. Read the variable, never write it.
- **Viewport units are rewritten** in stylesheets and in rules added through `insertRule`, `replaceSync` and `adoptedStyleSheets`. Inline `style` attributes are converted too, but only after they are observed, so put first-paint-critical measurements in stylesheet rules.
- **Colours: use the `--dsw-*` tokens.** Hard-coded colours do not follow the dark theme.
- **To read the current scale**, use `window.__dshzs?.get()` or `html[data-dshzs]` (set by the client half, absent at 100 %). Do not read `documentElement.style.zoom`: in shim mode the zoom lives in a `<style>` element and only the fallback path writes it inline. At 100 % that style is empty and `data-dshzs` is absent — that does not mean the plugin is missing.
- **Do not install a second shim.** `window.__dshzs` has one owner; wrapping the same properties again divides every rect twice. Drive the existing object with `set()`.

## Changelog

<details open>
<summary>0.2.3 (latest)</summary>

- **Geometry**: `IntersectionObserver` entries are converted at the prototype getters — `boundingClientRect`, `intersectionRect` and `rootBounds` now share the CSS-pixel space of `getBoundingClientRect`.
- **Geometry**: shadow roots are scanned and watched through an `attachShadow` hook, and `@import` sheets are walked through `rule.styleSheet`; rules loaded either way are now converted.
- **Fix**: resolution media queries are no longer scaled. The query engine compares the physical display, which zoom does not change, so scaling the bounds only moved them further from the scaled `devicePixelRatio`.
- **Fix**: the settings row divides `devicePixelRatio` only when the head shim is present, so the fallback path no longer reports a 1× display as 80 % at 125 %.
- **Fix**: `useZoomScale` re-syncs on subscribe, closing the window where a scale change between render and effect was lost.
- **Shim**: `scaleViewportUnits` is idempotent on its own output, so a second pass over an already converted declaration cannot nest another `calc()`.
- **Tests**: jsdom unit tests, string-rule tests, a Chromium geometry suite and a benchmark; CI runs the unit job and a browser job.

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
| `index.js` | 宿主（Node） | head 脚本：shim 源码、初始缩放值、桌面窗口还原 |
| `lib/shim.cjs` | 页面，早于任何客户端模块 | 全部几何换算；发布 `window.__dshzs` |
| `client.js` | 页面，作为 Loader 模块 | 控件、偏好读写、语言词条、兜底 shim |

`index.js` 注入一段 head 脚本，shim 因此在任何客户端模块之前安装，并在宿主首次挂载前应用记住的缩放值。`client.js` 在 `window.__dshzs` 存在时驱动它，不存在时才安装兜底 shim，同一个 rect 不会被除两次。

## shim 换算什么

`html { zoom }` 之后，Chromium 在窗口像素里报告 rect、窗口尺寸和指针坐标，而 CSS 长度仍在布局像素里 —— 每个 `position: fixed` 浮层都会漂移。shim 把这些量除回去，大致覆盖：元素与 Range 的 rect、窗口与 `VisualViewport` 尺寸、滚动 API、指针与滚轮坐标、命中测试、SVG 屏幕矩阵、视口单位（`vw/vh/vmin/vmax` → `calc(… / var(--dshzs-scale))`）、媒体查询边界与 `devicePixelRatio`。每一步单独兜底：某个 API 缺失只退化一项行为，不会连带停掉整个缩放。

### 样式表覆盖

换算后的声明通过 `--dshzs-scale` 跟随缩放，所以换档时只需重新推导媒体查询边界，不会重扫样式表。新来的 CSS 由 `MutationObserver`、`adoptedStyleSheets` 的 setter、`CSSStyleSheet.insertRule` / `replaceSync` 以及捕获阶段的 `load` 监听收拢。

## 安装

```bash
# 本地目录
dsh plugin add /path/to/dsh-zoom-scale

# 或安装打包产物
dsh plugin add ./dsh-zoom-scale-0.2.3.tgz
```

安装后重载 DSH（桌面应用建议重启），在 设置 → 通用设置 中即可看到「界面缩放」一行。

## 与其它 CSS / 插件共处

- **不要给根元素写 `zoom`**：`html { zoom }` 归 shim 所有，再写一条会覆盖它（或被它覆盖，取决于层叠顺序），换算随之错位；而**后代元素**上的 `zoom` 会与根缩放相乘，所以 shim 之外不要碰 `zoom`。
- **不要用 `transform: scale()` 做缩放**：它会与根缩放相乘，创建新的包含块使 `position: fixed` 浮层改相对它定位（shim 修正不了），让 `getBoundingClientRect` 与换算结果不一致，而且文字是被拉伸而非重新栅格化。
- **不要写 `--dshzs-scale`**：shim 每次换档都会重写它；写在 `<html>` 内联样式上反而会赢过 shim 的样式表，让所有换算长度失效。请读它，不要写它。
- **视口单位会被改写**：样式表里的 `100vh` 变成 `calc(100vh / var(--dshzs-scale, 1))`，运行时经 `insertRule`、`replaceSync`、`adoptedStyleSheets` 插入的规则同样接管。内联 `style` 也会转换，但要等它被观察到，所以首帧就要准确的尺寸优先写成样式表规则。
- **颜色用 `--dsw-*` 令牌**：硬编码颜色不会跟随暗色主题。
- **判断当前缩放**用 `window.__dshzs?.get()`（百分比）或 `html[data-dshzs]`（由客户端那一半写入，100 % 时不存在）。不要读 `documentElement.style.zoom`：shim 模式下 zoom 写在 `<style>` 里，只有降级路径才写内联；100 % 时那条样式表是空的、也没有 `data-dshzs`，但这不代表插件没装。
- **不要再装一套 shim**：`window.__dshzs` 只有一个持有者，重复包装同一批属性会让每个 rect 被除两次。要接管请调用它的 `set()`。

## 变更记录

<details open>
<summary>0.2.3（最新）</summary>

- **几何**：`IntersectionObserver` 的条目改为在原型 getter 上换算 —— `boundingClientRect`、`intersectionRect`、`rootBounds` 现在与 `getBoundingClientRect` 同处 CSS 像素空间。
- **几何**：shadow root 通过 `attachShadow` 钩子被扫描与监听，`@import` 的样式表改走 `rule.styleSheet` 递归；两条路径进来的规则都会被换算。
- **修复**：分辨率媒体查询不再缩放。查询引擎比较的是物理显示，缩放并不改变它，缩放边界只会让它与放大后的 `devicePixelRatio` 越离越远。
- **修复**：设置行只在 head shim 存在时才除 `devicePixelRatio`，降级路径不再把 1× 屏的 125 % 报成 80 %。
- **修复**：`useZoomScale` 在订阅时补一次同步，堵住 render 与 effect 之间丢换档的窗口。
- **shim**：`scaleViewportUnits` 对自己产出的值幂等，二次处理已换算的声明不会再套一层 `calc()`。
- **测试**：jsdom 单元测试、字符串规则测试、Chromium 几何套件与基准；CI 拆成单元 job 与浏览器 job。

</details>

## 许可

MIT
