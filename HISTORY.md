# 版本历史

## 0.1.0

首个可安装版本：设置行、会话头部控件、`Ctrl` + 滚轮，以及只存在于 `client.js` 里的几何 shim —— 只换算 `getBoundingClientRect`、窗口尺寸与指针坐标。没有 head 注入，没有视口单位 / 媒体查询 / 命中测试换算，也没有键盘快捷键。

## 0.1.1

**背景**：页面能放大，但 `position: fixed` 的菜单与 tooltip 向左上漂移，离原点越远越明显。

**根因**：两份几何 shim 同时生效 —— 同一个 rect 被除以缩放两次。看起来是定位算错，实际是算了两遍。

**改动**：整份插件首次落库（head 注入、client、CSS、locale），并且 client 的 shim 在 `window.__dshzs` 存在且提供 `set` 时让位。


## 0.1.2

`lib/shim.cjs` 以 head 脚本形式成为唯一主实现；client 那份降级为「只在 head shim 缺失时安装」的路径。浮层不再被除两次，桌面 boot 注入失败时也仍有换算，而不是退化成裸 `zoom`。


## 0.1.3

DSH 大量 CSS 由 CSS-in-JS 在运行时插入，静态扫描样式表看不到：

- 接管 `CSSStyleSheet.insertRule` / `replaceSync`，插入即转换；`@media` 前导保留原文，换档时重新推导；
- 认领 `Ctrl`/`⌘` + `=`、`-`、`0`；
- 滚轮累计保留余数并识别 `deltaMode`（行 / 页）；
- 支持 `1e3vw` 这类指数写法。

**新坑**：宿主的页面缩放与菜单加速键会抢同一批按键，所以处理器需要 `preventDefault`，并要对已被处理的按键让路。


## 0.1.4

一批积累的修复：

| 问题 | 改法 |
|---|---|
| 每次换档都全量重扫样式表 | 全量扫描只在安装时做一次；换档只重新推导媒体查询边界 |
| 每次调用都新建 `RegExp` | 预编译；`matchMedia` 路径在 20 万次调用下从约 36 ms 降到约 6 ms |
| `load` 监听处理所有资源 | 只关心 `LINK` / `STYLE` |
| `nativeViewArea` 用选择器 | 改为读属性，避免走选择器引擎 |
| `WeakRef` 集合永不释放 | `FinalizationRegistry` 清理 |
| 设置行显示 250 % 的显示器缩放 | 把 shim 乘上的 `devicePixelRatio` 再除回去 |
| `Config.scale` 50–200/步 1 与 client 的 75–200/步 5 冲突 | 两边对齐 |
| 没有读屏播报 | 加 `role="status" aria-live="polite"` |
| 没有自动化测试 | `node:test` + jsdom + CI |

**流程教训**：所有修复都是等有人报错才做，没有一条测试能提前拦住。

## 0.1.5

**风险**：`index.js` 把约 28 KB 的 shim 源码字符串化塞进 `<head>`（0.1.5 时约 27 KB，现在是 28.6 KB）。源码里只要出现一个 `</script`，HTML 就被截断，整段脚本静默失效。

**改动**：`escapeScriptText()` 转义 `</script`；新增注入契约测试，断言只有一个 head 脚本、能独立执行、且位于 module script 之前。

> 那个测试没有随代码进入本仓库 —— 当前仓库里没有任何测试套件。

## 0.2.0

**几何**：换算面扩大 —— 滚动 API（`scroll`、`scrollTo`、`scrollBy`）、`currentCSSZoom`、`getScreenCTM`、`caretRangeFromPoint`、`caretPositionFromPoint`、`elementsFromPoint`，以及完整的指针/滚轮字段。

**桌面**：head 脚本在桌面壳从 `dshzs:window` 还原窗口包围盒时保持缩放已应用。

**兜底**：client 那份继续保留，仅在 `window.__dshzs` 缺失时安装。


## 0.2.1

- 重复安装会先卸载上一个 shim；`dispose()` 幂等，倒序原地执行 undo（不反转数组），且只在自己仍持有 `window.__dshzs` 时才清除它。
- head shim 出现后，客户端兜底在下一次 `applyZoom` 时立即卸载让位。
- `currentCSSZoom` 在 100 % 时返回原生值，不再触发同步布局。

## 0.2.2

- 几何兜底缓存 layout→visual 系数，不再每次读取都做除法。
- 不含长度或分辨率边界的 `matchMedia` 查询在任何分配之前直接返回原生列表。
- 一批 DOM 变更合并为每个 microtask 一次样式表扫描；叶子节点跳过 `[style]` 子树查询。

## 0.2.3

- `IntersectionObserver` 的条目改为在原型 getter 上换算：`boundingClientRect`、`intersectionRect`、`rootBounds` 与 `getBoundingClientRect` 同处 CSS 像素空间（之前三者混着 1× 与 1.25× 两种尺度）。
- shadow root 通过 `attachShadow` 钩子被扫描与监听；`@import` 的样式表改走 `rule.styleSheet` 递归。两条路径进来的规则都会被换算。
- 分辨率媒体查询不再缩放 —— 查询引擎比较的是物理显示，缩放不改变它；缩放边界只会让它与放大后的 `devicePixelRatio` 越离越远。
- 设置行只在 head shim 存在时才除 `devicePixelRatio`，降级路径不再把 1× 屏的 125 % 报成 80 %；`useZoomScale` 在订阅时补一次同步，堵住 render 与 effect 之间丢换档的窗口。
- `scaleViewportUnits` 对自身输出幂等，二次处理已换算的声明不会再套一层 `calc()`。
- 三套测试（字符串规则、jsdom、Chromium 几何）与基准入仓；CI 拆成单元 job 与浏览器 job。

## 0.2.4

- `matchMedia` 替身改为共享原型 + `STATE` symbol：每次调用不再定义 7 个描述符，序列化文本按 source 缓存（上限 128 条），`onchange` 作为真实 listener 运行。
- 100 % 时不再全量扫描样式表：首次真正换档（或 `requestIdleCallback` 超时预热）才 prime；shadow root 的首次扫描同样并入 prime。
- `patch()` 遇到「原属性是访问器、新描述符带 `value`」时保留调用方给的那一半，不再抛 `TypeError`。
- 媒体查询列表改弱引用（`WeakMap` 存文本 + `WeakRef` 集合遍历），CSS-in-JS 反复增删样式表不再累积。
- `getClientRects()` 返回 `DOMRectList` 形状的普通对象：`Array.isArray()` 恒定，不再对数组 `setPrototypeOf`。
- 几何套件新增「100 % 挂载后再换档」用例，守住 prime 路径与直接以该档安装的结果一致。

## 0.2.5

- 兜底 shim 写过的内联 `zoom` 在 head shim 接管时归还：此前它压过 shim 的样式表，换档只改 `--dshzs-scale`、绘制的 zoom 不变。
- 种子与 `set()` 对非有限/非正值回落到 100 %：`Config.scale` 的类型是 `number | undefined`，此前会把它拼进页面产生 `zoom: NaN`。
- 两条回归测试：`installScaleShim(undefined)` 与 `set(NaN)` / `set(0)`。
- `engines.dsh` 声明最低 DSH 版本 `>=0.2.1-rc.3`（head 脚本依赖 `webserver/index-inject`）；patch id 由 `zoom` 改为 `dsh-zoom-scale`。
- 头部百分比按钮的 `aria-label` 改为「当前缩放 N%，按下重置为 100%」。
- 插件卸载时 `restoreZoom` 调用 `shim.dispose()`，不再只 `set(100)` 把 30+ 个 patch 留在页面里。
- `html[data-dshzs]` 改由 shim 的 `set()` 发布；client 只在降级路径写。
- 回归测试：`the shim publishes the current scale on the root element`（jsdom 13/13）。
- 性能：缩放后的原生 `MediaQueryList` 按查询串复用（上限 64，超限清空）；`matchMedia` 列表在 GC 后自动清理（`set()` 仍保留防御性 sweep）；`currentCSSZoom` 对未挂载元素先用 `isConnected` 短路。

## 0.2.6

- `schemastery` 改为可选解析（`createRequire` + `try/catch`），不再是顶层 import：只装本插件的干净 profile 里没有它（它是宿主内部的 peer 依赖），原来的 import 会让整个插件加载失败。缺省时 `Config` 为 `{}`，`apply` 读取降到 `config?.scale?.get?.() ?? 100`。
- `engines.dsh` 放宽为 `>=0.1.7-rc.1`：查证过 0.1.7-rc.1 的包已提供 `webserver/index-inject`，并用隔离环境（独立 `DSH_HOME`、独立 0.1.7 CLI、端口 5999）验证了 head 注入、client 条目与 bundle 可达；0.1.0–0.1.6 未验证。
- 实机验证：在**没有 schemastery** 的干净 profile 里，修复后 head 脚本与 client 条目都正常注入。

## 0.2.7

- `escapeScriptText` 移到 `lib/util.cjs`，可以单独测试；顺带补上「`</script` 位于源码末尾」的漏转义（原 lookahead 只认 `[\s/>]`）。
- 新增 `lib/zoom-constants.cjs`：持久化键与缩放范围单点定义；`index.js` 直接引用，`client.js`（IIFE）保留字面量，由 `test/constants.test.mjs` 守住不漂移。
- 命名统一：`client.js` 的 `SCALE_KEY` / `SCALE_COOKIE` / `LOCALE_NAMESPACE`，shim 的 `SCALE_PROPERTY` / `MEDIA_QUERY_STATE`（Symbol 描述改为 `dshzs:mediaQuery`）。
- 新测试：`util`（3）、字典 key 一致（1）、常量漂移（2）。

## 0.2.8

- 修复：没有 `schemastery` 时 `Config` 导出 `{}` —— Cordis 把 truthy 的 `Config` 当 schema，在 `apply` 之前调 `Config['~standard'].validate()`，空对象让 fiber 被拒（插件装着但从不运行）。兜底改为 `undefined`。
- `restoreZoom` 在页面契约持有者没有 `dispose` 时回落到 `set(100)`，不再在清理中途抛错。
- `settle()` 在宿主没有 `requestAnimationFrame` 时跳过补帧，不再从 `set()` 抛出去。
- `dispose()` 摘掉 stand-in 挂在原生 `MediaQueryList` 上的 `change` relay。
- 新测试：`test/inject.test.mjs`（端到端求值组装后的 head 脚本，2 条）、`test/config.test.mjs`（Config 形状，2 条）。
- 升级提示：0.2.5 起 bundle patch 的 id 是 `dsh-zoom-scale`，但 profile 自己的 `cordis.patch.yml` 不会自动迁移；若仍写着 `- id: zoom`，那条覆盖的是一个不存在的条目，插件会静默不加载（实机表现为 `window.__dshzs` 为 `undefined`）。改 id 后重启即可。
- 设置行与头部控件共用一份样式表：`apply` 里用 `ctx.effect` 注入一次，组件不再各自渲染 `<style>`（两者同时挂载时曾带重复副本，每次重挂载还会重建）。
- Ctrl+滚轮的一步改为跟随累计增量的方向，不再用本次事件的 `deltaY`：手势中途反向时，残留份额不会再朝反方向消耗。
- 剩余 P3 项（P3-11 降级一致性测试、P3-14 `createClient` 可测化、P3-15 两份 shim 合一）都依赖「client.js 可测化 + 构建期共享源码」，留给 0.2.9 的独立批次。

## 0.2.9

- Ctrl+滚轮的方向回到「本次事件」，滚动立即跟手；累加器只决定够不够一步。0.2.8 用累计值定方向，反向手势有滞后感。
- `normalizeScale(null)` 返回默认 100 %（`Number(null)` 是 0，此前会夹到 75 %）。
- 偏好数学收进 `lib/prefs.cjs`（`normalizeScale` / `parseStoredScale` / `parseCookieScale`）+ 边界测试；`client.js` 保留内联副本，`test/prefs.test.mjs` 用正则从源码提取函数并对比行为。
- 新 `browser/fallback.mjs`：在 125/150/200 % 下对比 client 降级 shim 与 `lib/shim.cjs` 的 rect、窗口尺寸、指针坐标（Playwright，CI 的 browser job 跑）。
- `npm run check` 覆盖 `lib/util.cjs` / `lib/zoom-constants.cjs` / `lib/prefs.cjs`；`test:browser` 同时跑 geometry 与 fallback。
- 两份 shim 合一：`client.js` 改为构建产物（`client.src.js` + `scripts/build-client.mjs`），降级路径直接内联 `lib/shim.cjs`，手写的 rect / innerWidth / 指针副本删除；CI 增加 `build-client.mjs --check` 防止提交的产物过期。`client.js` 从 40 KB 涨到 83 KB，`pnpm pack` 走 `prepack` 自动重建。

## 0.2.10

- **现象**（2026-12-18 用户反馈）：DSH 0.3.0 新增的「会话面板」在缩放后消失，只在 75 / 100 / 125 / 150 % 等档位出现。
- **根因**：面板的停靠判定读 `ResizeObserverEntry.contentRect.width >= 1`，探针是一个 `width: 1px` 的隐藏元素（`.dockProbe`）。Chromium 的像素吸附让 1 px 在 `zoom` 下报成 0.984375（63/64），于是除整档外都 `< 1`，判定「放不下」→ 面板隐藏。shim 之前只换算 `getBoundingClientRect`，未处理 `ResizeObserverEntry`。
- **语义**：`ResizeObserver` 的 `contentRect` / `contentBoxSize` / `borderBoxSize` 本来就在布局 CSS 像素里（不能用除 z 去换算），要修正的只是被吸附掉的 `1`。
- **修复**：`lib/shim.cjs` 新增 `snap()`（与整数差 < 0.02 px 吸附回该整数）；`rect()`（`getBoundingClientRect`）与新增的 `resize observer entries` 补丁（`contentRect` 返回 `DOMRectReadOnly`，`contentBoxSize` / `borderBoxSize` 返回冻结的 `{inlineSize, blockSize}` 数组）都使用它。10.4 px 这类真实小数不受影响；探针宽 0（确实没空间）仍会被判为 insufficient。
- **测试**：`browser/geometry.mjs` 增两条 —— 1 px 探针在 11 个缩放档都读 1 px；110 % 下 10.4 px 不被吸附。
- **隔离复验**（DSH 0.3.0-rc.4，verify030，真实窗口 3848 px 宽）：75–200 % 共 19 档 `[data-session-panel]` 全部 `docked`；1100 px 窄视口下 100 / 110 / 125 % 仍正确隐藏。

## 已知缺口

- 0.2.6 的降级 `Config` 路径当时没有可加载性验证，直到 0.2.7 复查才发现；0.2.8 的 `test/config.test.mjs` 与 `test/inject.test.mjs` 补上了这两层。
- 桌面窗口记忆是**预留接口**：只读 `dshzs:window`，本插件从不写入，所以未实装。需要时改装 `dsh-window-bounds`（全平台）或 `dsh-window-state`（仅 Windows），详见 README。
- 0.1.3 提到的「对已被处理的按键让路」（`event.defaultPrevented`）在当前 `handleZoomKey` 里不存在：它只做 `preventDefault()` + `stopPropagation()`，不判断前面是否已处理。
