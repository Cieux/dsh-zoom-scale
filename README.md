# dsh-zoom-scale

Interface zoom for **DeepSeek Harness (DSH)**. One CSS `zoom` on the document root scales the whole Web / Desktop UI, and a geometry shim converts what that zoom leaves in window pixels back into the CSS pixels layout uses — so menus, tooltips, hover cards and dialogs stay anchored to their triggers at any scale.

## Features

- **Range**: 75 %–200 %, 5 % steps, default 100 %.
- **Entry points**
  - Settings → General → Interface zoom (stepper and reset)
  - Session header `− 125% +` control (click the percentage to reset)
  - `Ctrl` (`⌘` on macOS) + wheel
  - `Ctrl`/`⌘` + `=`, `-`, `0`
- **Remembered**: the value lives in a host-scoped cookie and is mirrored to `localStorage`, so it survives reloads and the desktop shell's per-launch port changes.

## How it works

- `index.js` runs on the host and injects one head script, so the shim is installed before any client module runs.
- `lib/shim.cjs` owns the conversions and publishes `window.__dshzs`; `client.js` registers the controls and drives that object. It installs a fallback shim only when the global is missing, so no rect is ever divided twice.
- The shim converts element and range rects (`getBoundingClientRect`, `getClientRects`), window and `VisualViewport` metrics, scrolling APIs, pointer and wheel coordinates, hit testing (`elementFromPoint` and friends), SVG screen matrices, viewport units (`vw/vh/vmin/vmax` → `calc(… / var(--dshzs-scale))`), media-query bounds and `devicePixelRatio`.
- A converted declaration follows the zoom through `--dshzs-scale`, so a scale change only re-derives media-query bounds; new stylesheets are caught by an observer, the `adoptedStyleSheets` setter, `insertRule` and a load listener.

Every conversion is guarded on its own: a missing API degrades one behaviour instead of taking the whole zoom down.

## Install

```bash
# from a local directory
dsh plugin add /path/to/dsh-zoom-scale

# or from the packaged artifact
dsh plugin add ./dsh-zoom-scale-0.2.0.tgz
```

Reload DSH after installing; a restart is recommended for the desktop app. The **Interface zoom** row appears under Settings → General.

## Development

```bash
npm run check   # node --check on client.js, index.js and lib/shim.cjs
npm test        # shim behaviour under jsdom
```

The published file set is `lib/`, `client.js`, `cordis.patch.yml`, `README.md` and `LICENSE`.

## License

MIT

---

# dsh-zoom-scale（中文）

DeepSeek Harness（DSH）Web / Desktop 界面的整体缩放插件。文档根节点上一句 CSS `zoom` 把整个 UI 按比例缩放，再由一层几何 shim 把缩放后留在窗口像素里的量换算回布局使用的 CSS 像素 —— 菜单、tooltip、hover card、弹窗因此在任何缩放下都贴住各自的触发元素。

## 功能

- **区间**：75 %–200 %，5 % 步进，默认 100 %
- **入口**
  - 设置 → 通用设置 → 界面缩放（步进与重置）
  - 会话头部右侧的 `− 125% +` 控件（点击百分比重置为 100 %）
  - `Ctrl`（macOS 为 `⌘`）+ 滚轮
  - `Ctrl`/`⌘` + `=`、`-`、`0`
- **记忆**：缩放值写在同源 cookie 并镜像到 localStorage，重载后仍在；桌面壳每次启动端口会变，cookie 按 host 保留。

## 实现

- `index.js` 运行在宿主，注入一段 head 脚本，shim 因此在任何客户端模块之前安装。
- `lib/shim.cjs` 负责全部换算并发布 `window.__dshzs`；`client.js` 注册控件并驱动它，仅在该全局缺失时安装兜底 shim，同一个 rect 不会被除两次。
- shim 换算：元素与 Range 的 rect（`getBoundingClientRect`、`getClientRects`）、窗口与 `VisualViewport` 尺寸、滚动 API、指针与滚轮坐标、命中测试（`elementFromPoint` 等）、SVG 屏幕矩阵、视口单位（`vw/vh/vmin/vmax` → `calc(… / var(--dshzs-scale))`）、媒体查询边界与 `devicePixelRatio`。
- 换算后的声明通过 `--dshzs-scale` 跟随缩放，换档时只需重新推导媒体查询边界；新的样式表由 observer、`adoptedStyleSheets` 的 setter、`insertRule` 与 load 监听收拢。

每一步单独兜底：某个 API 缺失只退化一项行为，不会连带停掉整个缩放。

## 安装

```bash
# 本地目录
dsh plugin add /path/to/dsh-zoom-scale

# 或安装打包产物
dsh plugin add ./dsh-zoom-scale-0.2.0.tgz
```

安装后重载 DSH（桌面应用建议重启），在 设置 → 通用设置 里即可看到「界面缩放」一行。

## 开发

```bash
npm run check   # 对 client.js、index.js、lib/shim.cjs 做 node --check
npm test        # jsdom 下的 shim 行为
```

发布内容为 `lib/`、`client.js`、`cordis.patch.yml`、`README.md`、`LICENSE`。

## 许可

MIT
