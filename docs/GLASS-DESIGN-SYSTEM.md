# 棱镜台 · 流光玻璃设计系统

本规范只使用 `--prism-*` 令牌。实现位于 `assets/glass.css`，在 `tokens.css`、`style.css`、`prism.css`、`relayout.css` 之后局部覆盖；不改变业务 DOM、路由、数据与状态机。

## 1. 主题氛围

| 模式 | 氛围 | 玻璃处理 | 文字处理 |
|---|---|---|---|
| 暗色 | 深海军蓝底、青色冷光与少量暖橙折射 | 高光边更清楚，一级容器不透明度随背景强度为 86%–68%，二级卡片为 78%–60%，浮层固定 94% | 主文 `#f4f8fc`，辅助文使用高亮灰蓝，不用低透明白色 |
| 亮色 | 柔和、干净的雾白底，降低光斑饱和度 | 白色高光更柔，阴影更浅；一级容器 `#f7fafc`，二级卡片与浮层以白色区分 | 主文 `#172331`，辅助文加深至 `#4b5f6d`，禁止发灰 |

两模式都保持「背景层 → 玻璃容器 → 内容层」。`backdrop-filter` 只作用于容器下方背景，不给文字或图标设置 `filter`。

## 2. 配色

### 2.1 品牌与语义色

| 令牌 | 暗色 | 亮色 | 用途 |
|---|---|---|---|
| `--prism-brand` | `#63d3e9` | `#187586` | 品牌、选中、信息 |
| `--prism-success` | `#6dcc9e` | `#287b53` | 成功、完成 |
| `--prism-warning` | `#f0c875` | `#99600b` | 警告、临期 |
| `--prism-danger` | `#ef8992` | `#c83e50` | 错误、危险操作 |
| `--prism-info` | `#63d3e9` | `#187586` | 信息、在线状态 |

语义色同时配合文字、图标或形状，不只用颜色表达状态。正文与辅助文字在对应玻璃底上的最低对比度均为 **4.5:1**。

### 2.2 背景层

- 暗色底层：`linear-gradient(128deg, #07182e, #0b3c68 42%, #122c65 69%, #54253a)`。
- 暖光斑：椭圆中心 `89% 4%`，`rgba(255,157,65,.96)` 至透明，边界 43%。
- 冷光斑：椭圆中心 `3% 93%`，`rgba(62,201,207,.8)` 至透明，边界 55%。
- 蓝色光斑：椭圆中心 `63% 74%`，`rgba(36,92,177,.74)` 至透明，边界 48%。
- 流光带：`115vmax × 38vmax`，位于 `left:-18vmax; top:12vh`，固定 `blur(20px)`；动画只改变 `transform`。
- 亮色使用同色系的低饱和版本：暖光 alpha ≤ .48、冷光 alpha ≤ .36，底层保持 `#edf2f5` 的雾白感。
- 光斑均为 CSS 静态渐变；模糊半径不参与动画。

## 3. 玻璃表面三级

不透明度指 alpha；透明度为 `1-alpha`。一级随背景强度滑块联动，确保 0% 时可走实色降级。

| 级别 | 典型容器 | Alpha | Blur | 高光边 | 前景文字 |
|---|---|---:|---:|---|---|
| 一级 `--prism-panel-bg` | 侧栏、顶栏、会话、主面板、知识三栏 | 86%–68% | `--prism-glass-1-blur: 24px` | `rgba(218,244,255,.22)`；亮色 `rgba(255,255,255,.72)` | `--ink` / `--muted` |
| 二级 `--prism-card-bg` | 焦点卡、KPI、设置卡、日行、任务组 | 78%–60% | `--prism-glass-2-blur: 16px` | `rgba(218,244,255,.18)`；亮色 `rgba(255,255,255,.76)` | `--ink` / `--muted` |
| 三级 `--prism-float-bg` | 模态、抽屉、toast、粘性操作条 | 94% | `--prism-glass-3-blur: 20px` | `rgba(218,244,255,.30)`；亮色 `rgba(255,255,255,.88)` | `--ink`，辅助文仍需 4.5:1 |

会话容器禁用大面积实时 `backdrop-filter`，保留玻璃色层，避免固定输入区包含块与性能问题。0% 强度和不支持 backdrop 时分别使用 `--prism-panel-solid`、`--prism-card-solid`、`--prism-float-solid`。

## 4. 字体排版

- `--prism-font-sans: "Segoe UI Variable", "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, "Segoe UI", sans-serif`。
- `--prism-font-mono: "Cascadia Code", "SFMono-Regular", Consolas, monospace`。
- 不加载外部字体。

| 层级 | 令牌与字号 | 字重 | 行高 | 最低对比度 |
|---|---|---:|---:|---:|
| 主标题 | `--prism-text-h1: 30px` | 650 | 1.25 | 3.0:1（大号文字）；实现仍尽量达到 4.5:1 |
| 二级标题 | `--prism-text-h2: 20px` | 650 | 1.35 | 4.5:1 |
| 三级标题 | `--prism-text-h3: 16px` | 600 | 1.4 | 4.5:1 |
| 正文 | `--prism-text-body: 14px` | 400 | `--prism-leading-body: 1.5` | **正文最低 4.5:1** |
| 辅助 | `--prism-text-aux: 12px` | 400–600 | 1.5 | **辅助文字最低 4.5:1** |

## 5. 圆角刻度、阴影层级、高光边

### 圆角

- 控件 `--prism-radius-control: 12px`。
- 内层卡 `--prism-radius-inner: 16px`。
- 主面板 `--prism-radius-panel: 24px`。
- 模态 `--prism-radius-modal: 28px`；小屏主面板降为 16px。

### 阴影

- 一级：`inset 0 1px 0 rgba(255,255,255,.22)` + `0 24px 64px rgba(0,8,29,.24)`。
- 二级：`inset 0 1px 0 rgba(255,255,255,.16)` + `0 12px 32px rgba(0,8,29,.18)`。
- 三级：`inset 0 1px 0 rgba(255,255,255,.28)` + `0 32px 80px rgba(0,8,29,.36)`。
- 亮色外阴影 alpha 分别降为 .08 / .07 / .14。

### 高光边方向

- 亮面固定左上：`inset 1px 1px 0` 或顶边 `inset 0 1px 0`。
- 暗面固定右下：`inset -1px -1px 0 rgba(0,0,0,.12)`。
- 1px 边由 `border` 与 inset box-shadow 共同完成，不使用粗分隔线。

## 6. 光晕 / 流光

- 按钮伪元素使用 110deg 线性高光带，hover 时仅动画 `transform: translateX()` 与 `opacity`，同时扫过表面和高光边。
- hover 边框提高品牌色 alpha，active 收回并降低外阴影；focus 使用独立实线焦点环。
- 正式版采用 CSS-only 扫光，不增加逐像素 pointermove 监听；这样保持业务脚本零侵入。
- 允许动画：`transform`、`opacity`。颜色、背景和阴影只做 150–200ms 过渡。
- 禁止动画：`filter`、`backdrop-filter`、大面积 `background-position`、布局尺寸。
- `prefers-reduced-motion` 下关闭流光与所有非必要动画。

## 7. 间距系统

只定义以下令牌：

```css
--prism-space-4: 4px;
--prism-space-8: 8px;
--prism-space-12: 12px;
--prism-space-16: 16px;
--prism-space-24: 24px;
--prism-space-32: 32px;
--prism-space-48: 48px;
```

**全应用新增与覆盖的 margin、padding、gap 只允许从 4/8/12/16/24/32/48 取值，或使用 0；安全区允许用这些令牌做 calc 加法组合。** 不允许继续引入 6/7/10/13/14/18/19/20/22/28px 等非刻度间距。

## 8. 按钮体系

统一 `--prism-motion-fast: 150ms`、`--prism-motion-base: 180ms`，easing 为 `ease`；流光可用 320ms。所有按钮文字 `white-space: nowrap; overflow: visible; text-overflow: clip`，不换行、不裁剪。

### 8.1 四类型 × 四态

| 类型 | 状态 | 背景 | 文字 | 边框与高光 | 阴影 / 光晕 |
|---|---|---|---|---|---|
| Primary | 默认 | 青蓝渐变，基色 `#9debf0` | `#073042` | `rgba(255,255,255,.58)`，顶部内高光 | `0 8px 22px rgba(76,207,221,.18)` |
| Primary | hover | 基色 `#b2f3f6`，扫光进入 | `#073042` | 边框 alpha .78 | 外光晕增强，向上 1px |
| Primary | active | 基色 `#78cddc` | `#073042` | 内高光增强 | 外阴影减弱，向下 1px |
| Primary | disabled | 中性灰蓝实色 | `--faint` | 中性边，无扫光 | 无阴影，opacity .52 |
| Secondary | 默认 | `rgba(17,44,70,.78)`；亮色 `rgba(255,255,255,.78)` | `--ink` | 中性高光边 | 二级小阴影 |
| Secondary | hover | 品牌色 alpha .16 | `--ink` | 品牌边 alpha .55 | 小光晕，向上 1px |
| Secondary | active | 品牌色 alpha .24 | `--ink` | 品牌边 alpha .75 | 阴影收回，向下 1px |
| Secondary | disabled | 中性灰蓝实色 | `--faint` | 中性边 | 无阴影，opacity .52 |
| Ghost(Text) | 默认 | 透明 | `--muted` / 文本按钮 `--accent` | 透明边 | 无 |
| Ghost(Text) | hover | 品牌色 alpha .08 | `--ink` | 品牌边 alpha .35 | 轻内高光，向上 1px |
| Ghost(Text) | active | 品牌色 alpha .16 | `--ink` | 品牌边 alpha .55 | 向下 1px |
| Ghost(Text) | disabled | 透明 | `--faint` | 透明边 | 无阴影，opacity .52 |
| Danger | 默认 | 错误色 alpha .08 | `--prism-danger` | 错误色 alpha .35 | 无 |
| Danger | hover | 错误色 alpha .16 | `--prism-danger` | 错误色 alpha .58 | 小错误色光晕，向上 1px |
| Danger | active | 错误色 alpha .24 | `--prism-danger` | 错误色 alpha .78 | 阴影收回，向下 1px |
| Danger | disabled | 中性灰蓝实色 | `--faint` | 中性边 | 无阴影，opacity .52 |

### 8.2 尺寸

| 尺寸 | 高度 | 横向内边距 | 字号 | 圆角 |
|---|---:|---:|---:|---:|
| 大 `.btn-lg` | `--prism-btn-height-lg: 48px` | 24px | 16px | 16px |
| 中 `.btn-md` / 默认 | `--prism-btn-height-md: 40px` | 16px | 14px | 12px |
| 小 `.btn-sm` | `--prism-btn-height-sm: 32px` | 12px | 12px | 12px |

### 8.3 图标按钮

- 小：32×32px；中：40×40px；大：48×48px。
- 图标 16px，视觉重量与文字按钮的 650 字重对齐。
- 默认使用 Secondary 表面，hover/active/focus/disabled 与文字按钮同步。
- 必须保留 `aria-label` 或 `title`，不能只靠图形猜测含义。

## 9. 其他组件与可访问性

- 输入框、原生 select：40px 最小高度、12px 圆角、清晰 hover/focus/active/disabled；原生下拉弹层的字体、选项窗和滚动条由浏览器/OS 接管，只能控制触发器外观。
- checkbox、switch：真实 input 保持可聚焦，焦点环绘制在可视替身旁，偏移 4px。
- Tag：中性或语义色薄底 + 文字 + 边框，不仅靠透明度区分。
- 列表项：hover 只改变边框、背景、transform；active 收回；disabled 降低 opacity 并不响应点击。
- 所有交互元素 `:focus-visible` 使用 **2px 实线 `--prism-focus-ring`，offset 4px**；焦点环不是光晕的替代品。

## 10. 性能与降级

- 一级 blur 24px、二级 16px、三级 20px；会话大面积区域不启用实时 backdrop。
- 光斑是静态 CSS 渐变，只有 `transform` 缓慢漂移；模糊半径固定。
- `html.prism-no-backdrop` 与强度 0% 都切换到对应实色 token，并移除背景图与 backdrop-filter。
- 768 和 reduced-motion 关闭流光带动画；低性能设备可直接复用现有设置中的 0% 强度路径。
