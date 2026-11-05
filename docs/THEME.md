# 主题与换皮说明

当前主题为“高密度指挥中心”：近黑深蓝底、冷青面板、四角括号、斜切分区标题和发光数据。视觉语言来自两张本地参考图（未随仓库分发），不引入全息地球、3D 底座或无意义图表。

## 文件分工

- `assets/tokens.css`：**唯一设计令牌真源**。颜色、RGB 通道、字体、字号、间距、圆角、阴影、光效和动效时长都在这里。
- `assets/style.css`：组件布局、状态和响应式规则。组件内不写 hex、硬编码 RGB、固定阴影或动效时长；间距和字号引用令牌。
- `index.html`：先加载 `tokens.css`，再加载 `style.css`；`<html data-theme="dark|light">` 决定主题。
- `js/ui*.js`：只组合语义 class，例如 `s-review`、`is-over`、`focus-card`，不在脚本里设置颜色。

## 令牌分组

| 分组 | 主要令牌 | 用途 |
| --- | --- | --- |
| 基础表面 | `--bg`、`--bg-deep`、`--surface[-2/-3]`、`--panel-bg`、`--panel-border[-hover]` | 页面与悬浮面板层级 |
| 背景氛围 | `--body-bg`、`--grid-line`、`--grid-size`、`--top-line` | 深蓝渐变、24px 细网格、顶部青色亮线 |
| 主色与文字 | `--accent`、`--accent-rgb`、`--ink`、`--muted`、`--faint` | 正文和交互强调；正文不加发光 |
| 状态 | `--todo`、`--doing`、`--review`、`--done`、`--rework`、`--canceled` 及 `*-rgb` | 固定状态语义 |
| 参考图装饰 | `--corner-color`、`--corner-size`、`--section-bg`、`--section-cut` | 四角括号与斜切标题条 |
| 数据与容量 | `--numeric`、`--numeric-glow`、`--capacity-base`、`--overtime`、`--overtime-rgb`、`--glow-overtime` | 发光数字、基准/加班/超限容量段 |
| 字体 | `--sans`、`--mono`、`--text-*`、`--leading-body` | 正文系统无衬线、数据等宽字体 |
| 间距 | `--space-0` 至 `--space-16` | padding / margin / gap；布局宽高等结构尺寸仍在组件中 |
| 圆角 | `--radius*`、`--radius-pill`、复合气泡令牌 | 面板、按钮、消息和标签 |
| 阴影/光效 | `--shadow*`、`--inner-*`、`--glow-*`、`--ring-*`、`--panel-hover-glow` | 静态光效，不对大区域使用 blur |
| 动效 | `--duration-*`、`--delay-*` | 面板 300ms 入场、数字 200ms 闪亮、审核扫描与超限脉冲 |

## 参考图对应关系

- **ref-01 的分区标题、发光指标和柱状/折线感**：转为斜切标题条、等宽发光数字，以及真实周容量分段条；不复制其 3D 山体与底座。
- **ref-02 的高密度面板、环形刻度和冷蓝光效**：转为四角括号、细描边和局部光效；不添加无数据环图。任务卡、审核时间轴和对话提案仍承载原有真实信息。
- **可用性收敛**：发光只用于数值与状态；正文和次级文字不加 text-shadow。窄屏关闭网格和角标并降低光效；`prefers-reduced-motion` 下停用入场、扫描和脉冲。

## 换风格时改哪里

1. **只换颜色、字体、圆角、光效**：改 `assets/tokens.css` 的 `:root`；需要浅色适配时同步改 `[data-theme="light"]`。
2. **调整密度**：先改 `--space-*` 与 `--text-*`，不要逐组件改 padding 或 font-size。
3. **更换角标/标题语言**：改参考图装饰令牌；只有需要改变标题布局时，才改 `assets/style.css` 的“指挥中心换皮”分区。
4. **改变业务布局**：分别修改“今日焦点与选择性提案”“周容量”“任务筛选与任务卡”“审核时间轴”，不要动业务 JS 的状态与数据契约。
5. 改完后运行 `node tests/test-core.js`、`node tests/test-scheduling.js`、`node tests/test-p0.js`；需要完整浏览器验收时运行 `node tests/verify-ui.cjs`（截图仅在本机生成，不入库）。

无需构建、无需字体或图片 CDN，双击 `index.html` 即可验证主题。
