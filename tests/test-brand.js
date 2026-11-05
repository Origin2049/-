/* 棱镜台品牌：命名、主 slogan、空状态、署名与本地 mark */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', 'outputs');
const index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
const ui = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
const today = fs.readFileSync(path.join(ROOT, 'js', 'ui-today.js'), 'utf8');
const relayout = fs.readFileSync(path.join(ROOT, 'assets', 'relayout.css'), 'utf8');
let passed = 0, failed = 0;
function check(name, condition) {
  if (condition) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name); }
}

check('浏览器 title 与描述统一为棱镜台', index.includes('<title>棱镜台 · 本地 AI 工作台</title>') && index.includes('棱镜台：本地 AI 工作台'));
check('侧栏主名、PRISM 小副标与主 slogan 完整', /class="brand-name">棱镜台/.test(index) && /class="brand-sub">PRISM</.test(index) && /class="brand-slogan">一句话，拆成一整周。/.test(index));
check('面包屑和两处署名统一品牌', index.includes('<span>棱镜台 / </span>') && (index.match(/棱镜台 · 数据只存本机/g) || []).length >= 2);
check('问候与今日空状态使用棱镜台', app.includes('我是棱镜台的本地 AI') && today.includes('在棱镜台，从一件真实工作开始'));
check('界面不再使用通用个人工作台称谓', !index.includes('个人工作台') && !app.includes('个人工作台') && !ui.includes('个人工作台') && !today.includes('个人工作台'));
check('favicon 与 logo 均为本地 SVG，无外链资产', index.includes('<link rel="icon" href="assets/logo.svg">') && index.includes('class="logo-mark" src="assets/logo-ui.svg"') && !/<link[^>]+href="https?:/.test(index) && !/<img[^>]+src="https?:/.test(index));
check('品牌锁版同排且名称、PRISM 不换行', /\.rail \.brand \{[^}]*flex-direction: row/.test(relayout) && /\.rail \.brand-name[^}]*white-space: nowrap/.test(relayout) && /\.rail \.brand-sub[^}]*white-space: nowrap/.test(relayout));

console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
process.exit(failed ? 1 : 0);
