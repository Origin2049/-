/* 流光玻璃设计系统：令牌、刻度、按钮、焦点与降级静态契约 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', 'outputs');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const optional = (file) => fs.existsSync(path.join(ROOT, file)) ? read(file) : '';
const index = read('index.html');
const css = optional('assets/glass.css');
const doc = optional('../docs/GLASS-DESIGN-SYSTEM.md');
let passed = 0, failed = 0;
function check(name, condition, detail) {
  if (condition) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}

check('设计规范文件覆盖主题、配色、三级玻璃、排版、圆角阴影、流光、间距和按钮', ['主题氛围', '配色', '玻璃表面三级', '字体排版', '圆角', '阴影', '高光边', '光晕', '间距系统', '按钮体系'].every((term) => doc.includes(term)));
check('规范给出亮暗差异、正文 4.5 与辅助 4.5 最低对比度', /暗色/.test(doc) && /亮色/.test(doc) && /正文[^4]{0,30}4\.5:1/.test(doc) && /辅助[^4]{0,30}4\.5:1/.test(doc));
check('规范逐项给出四类按钮四态、三种尺寸和图标按钮', ['Primary', 'Secondary', 'Ghost', 'Danger', 'disabled', '大', '中', '小', '图标按钮'].every((term) => doc.includes(term)));
check('glass.css 在结构样式后加载且业务脚本未新增依赖', /assets\/relayout\.css">\s*<link rel="stylesheet" href="assets\/glass\.css">/.test(index));
check('新设计令牌统一使用 --prism 前缀并定义三级玻璃', !css.includes('--ui-') && ['--prism-glass-1-alpha', '--prism-glass-2-alpha', '--prism-glass-3-alpha', '--prism-glass-1-blur', '--prism-glass-2-blur', '--prism-glass-3-blur', '--prism-card-bg', '--prism-float-bg'].every((token) => css.includes(token)));
check('字体、正文行高、焦点色与 150–200ms 过渡令牌完整', ['--prism-font-sans', '--prism-leading-body: 1.5', '--prism-focus-ring', '--prism-motion-fast: 150ms', '--prism-motion-base: 180ms'].every((token) => css.includes(token)));
check('按钮四类型具备 hover/active/disabled 且文字禁止换行和裁剪', ['.primary-btn', '.mini-btn', '.ghost-btn', '.danger-btn', ':hover', ':active', ':disabled', 'white-space: nowrap', 'overflow: visible'].every((rule) => css.includes(rule)));
check('大中小按钮、图标按钮与统一焦点环有明确规格', ['--prism-btn-height-lg: 48px', '--prism-btn-height-md: 40px', '--prism-btn-height-sm: 32px', '.icon-btn', 'outline: 2px solid var(--prism-focus-ring)', 'outline-offset: 4px'].every((rule) => css.includes(rule)));
check('输入、下拉、Tag、开关与列表项同步默认和焦点状态', ['.field input', '.field select', '.status-pill', '.switch-row', '.task-row', '.knowledge-entry', ':focus-visible'].every((rule) => css.includes(rule)));
check('性能降级复用 0% 与 no-backdrop，并限制动画属性', css.includes('html[data-prism-strength="0"]') && css.includes('html.prism-no-backdrop') && css.includes('prefers-reduced-motion') && !/transition:\s*all\b/.test(css) && !/@keyframes[^}]*backdrop-filter/.test(css));

const spacingViolations = [];
const declaration = /(?:^|[;{])\s*((?:margin|padding|gap)(?:-[\w]+)?)\s*:\s*([^;}]+)/gm;
let match;
while ((match = declaration.exec(css))) {
  const value = match[2].trim();
  if (/var\(|calc\(|\bauto\b/.test(value)) continue;
  const numbers = value.match(/-?\d+(?:\.\d+)?px/g) || [];
  if (numbers.some((unit) => ![0, 4, 8, 12, 16, 24, 32, 48].includes(parseFloat(unit)))) spacingViolations.push(match[1] + ':' + value);
  if (/\d/.test(value) && !numbers.length && !/\b0\b/.test(value)) spacingViolations.push(match[1] + ':' + value);
}
check('新增间距声明只使用 0/4/8/12/16/24/32/48 刻度或对应变量', spacingViolations.length === 0, spacingViolations.join(', '));
check('规范声明全应用间距只允许 4/8/12/16/24/32/48 刻度', /4\/8\/12\/16\/24\/32\/48/.test(doc) && /只允许/.test(doc));

console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
process.exit(failed ? 1 : 0);
