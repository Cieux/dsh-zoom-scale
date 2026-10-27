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
dsh plugin add ./dsh-zoom-scale-0.2.0.tgz
```

After installation reload DSH (a restart is recommended for the desktop app). The "Interface zoom" row appears under Settings → General.

## Changelog

<details open>
<summary>0.2.0 (latest)</summary>

- **Rename**: the whole surface is `dshzs` now — `window.__dshzs`, `--dshzs-scale`, and the `dshzs:*` storage keys.
- **Geometry**: more of the page is converted — scrolling APIs (`scroll`, `scrollTo`, `scrollBy`), `currentCSSZoom`, `getScreenCTM`, `caretRangeFromPoint`, `caretPositionFromPoint`, `elementsFromPoint`, and the full pointer/wheel field set.
- **Desktop**: the head script keeps the zoom applied while the shell restores its window bounds from `dshzs:window`.
- **Inject**: the head script still escapes every `</script` before it is spliced in, and runs with the configured seed scale so the first paint is never at the wrong ratio.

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
dsh plugin add ./dsh-zoom-scale-0.2.0.tgz
```

安装后重载 DSH（桌面应用建议重启），在 设置 → 通用设置 中即可看到「界面缩放」一行。

## 变更记录

<details open>
<summary>0.2.0（最新）</summary>

- **重命名**：整套接口统一为 `dshzs` —— `window.__dshzs`、`--dshzs-scale` 与 `dshzs:*` 存储键。
- **几何**：覆盖更多面 —— 滚动 API（`scroll`、`scrollTo`、`scrollBy`）、`currentCSSZoom`、`getScreenCTM`、`caretRangeFromPoint`、`caretPositionFromPoint`、`elementsFromPoint`，以及完整的指针/滚轮字段。
- **桌面**：head 脚本在桌面壳从 `dshzs:window` 还原窗口包围盒时保持缩放已应用。
- **注入**：head 脚本拼接前仍会转义所有 `</script`，并带着配置的初始缩放值运行，首帧不会以错误比例绘制。

</details>

## 许可

MIT
