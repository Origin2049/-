/* 参考图视觉重构：结构、令牌、对比度与响应式静态验收 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', 'outputs');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'assets', 'style.css'), 'utf8');
const relayout = fs.readFileSync(path.join(ROOT, 'assets', 'relayout.css'), 'utf8');
const tokens = fs.readFileSync(path.join(ROOT, 'assets', 'tokens.css'), 'utf8');
let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}
function token(name) {
  const m = tokens.match(new RegExp('--' + name + '\\s*:\\s*([^;]+);'));
  return m ? m[1].trim() : '';
}
function rgb(hex) {
  const value = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);
}
function luminance(hex) {
  const channels = rgb(hex).map((v) => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}
function contrast(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

console.log('\n[1] 方案侧栏与主内容顶栏');
check('主骨架为 rail 在前、主内容内 command-bar 在后', /<aside class="rail"[\s\S]*<main class="main">[\s\S]*<header class="command-bar"/.test(html));
check('指挥栏包含品牌、当前视图与真实引擎状态', /command-brand/.test(html) && /command-view/.test(html) && /id="rail-ai-mode"/.test(html));
check('布局使用指挥栏与导航轨语义尺寸令牌', /--command-height/.test(css) && /--rail-width/.test(css) && /grid-template-rows:[^;]*command-height/.test(css));

console.log('\n[2] C 稿色层与容器形态');
check('令牌采用 C 稿灰蓝与青色', token('bg').toLowerCase() === '#08111c' && token('accent').toLowerCase() === '#63d3e9');
check('C 面板使用 4–8px 圆角且关闭切角装饰', token('radius') === '6px' && /C \/ Balanced[\s\S]*?clip-path: none/.test(css) && /body::after, \.command-view/.test(css));
check('样式组件无硬编码颜色', !/#[0-9a-fA-F]{3,8}|rgba?\(\s*\d/.test(css));

console.log('\n[3] 可读性与 768 重排');
check('主文字与背景对比度至少 4.5:1', contrast(token('ink'), token('bg')) >= 4.5, String(contrast(token('ink'), token('bg'))));
check('次文字与面板对比度至少 4.5:1', contrast(token('muted'), token('surface')) >= 4.5, String(contrast(token('muted'), token('surface'))));
check('768 改为底部五栏导航', /@media \(max-width: 768px\)[\s\S]*\.rail \{ position: fixed/.test(relayout) && /grid-template-columns: repeat\(5, minmax\(0, 1fr\)\)/.test(relayout));
check('保留减少动态效果设置', /prefers-reduced-motion/.test(css));

console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
process.exit(failed ? 1 : 0);
