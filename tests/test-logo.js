/* 棱镜台新 logo：去文字路径、透明底、品牌/头像与 favicon 接入 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', 'outputs');
const logo = fs.readFileSync(path.join(ROOT, 'assets', 'logo.svg'), 'utf8');
const index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const ui = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
const prism = fs.readFileSync(path.join(ROOT, 'assets', 'prism.css'), 'utf8');
const uiLogoPath = path.join(ROOT, 'assets', 'logo-ui.svg');
const uiLogo = fs.existsSync(uiLogoPath) ? fs.readFileSync(uiLogoPath, 'utf8') : '';
let passed = 0, failed = 0;
function check(name, condition) {
  if (condition) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name); }
}

check('SVG 不含 text/glyph 或底部文字转曲路径', !/<text|<glyph|M200\.824|M323\.304|M435\.8|M559\.816/.test(logo));
check('保留三组星形与透明底', (logo.match(/<use /g) || []).length === 6 && !/<rect[^>]+fill="#ffffff"/.test(logo));
check('裁剪文字区域且保留完整图形 viewBox', /viewBox="150 60 500 440"/.test(logo));
check('SVG 无外部资源与无用命名空间', !/(?:href|src)="https?:|xmlns:xlink|id="logo"|font-family/.test(logo));
check('品牌位和 AI 头像使用本地 UI logo', index.includes('src="assets/logo-ui.svg"') && ui.includes('class="ai-avatar"') && ui.includes('src="assets/logo-ui.svg"'));
check('favicon 同步为本地 SVG', /<link rel="icon" href="assets\/logo\.svg"/.test(index));
check('头像 28/24 两档与中性承托底由变量控制', /--avatar-size:\s*28px/.test(prism) && /--avatar-size-sm:\s*24px/.test(prism) && /--avatar-tray-bg:/.test(prism) && /var\(--avatar-size\)/.test(prism));
check('UI 同形深色青版本不改变任何路径几何', uiLogo && JSON.stringify(Array.from(uiLogo.matchAll(/\bd="([^"]+)"/g), (m) => m[1])) === JSON.stringify(Array.from(logo.matchAll(/\bd="([^"]+)"/g), (m) => m[1])) && uiLogo.includes('fill="#127B8C"') && uiLogo.includes('fill="#1A2B54"') && uiLogo.includes('fill="#285B88"'));
check('深色白托盘与浅色可见托盘分开定义', /--avatar-tray-bg:\s*#fff;/.test(prism) && /:root\[data-theme="light"\][^{]*\{[^}]*--avatar-tray-bg:\s*#CBD7DF;/.test(prism));
check('品牌与头像使用高对比 UI 版本而 favicon 保留原透明 SVG', index.includes('src="assets/logo-ui.svg"') && ui.includes('src="assets/logo-ui.svg"') && /<link rel="icon" href="assets\/logo\.svg"/.test(index));

console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
process.exit(failed ? 1 : 0);
