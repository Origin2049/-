/* PRISM 结构重排：方案稿栅格、区块顺序与独立设置页 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', 'outputs');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
let passed = 0, failed = 0;
function check(name, condition, detail) {
  if (condition) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}
const index = read('index.html');
const css = read('assets/relayout.css');
const today = read('js/ui-today.js');
const tasks = read('js/ui-tasks.js');
const detail = read('js/ui-detail.js');
const app = read('js/app.js');

check('218px 侧栏包含品牌且顶栏位于主内容', /<aside class="rail">[\s\S]*class="brand command-brand"[\s\S]*<main class="main">[\s\S]*<header class="command-bar">/.test(index));
check('主导航包含独立设置第五路由与设置页', index.includes('data-route="settings"') && index.includes('id="page-settings"') && /'settings'/.test(app));
check('对话具有面板头并采用方案 60:40', index.includes('panel-bar') && /1\.2fr/.test(css) && /minmax\(360px, \.8fr\)/.test(css));
check('今日为主焦点 + 次焦点列 + 三底部面板', /today-overview/.test(today) && /focus-side/.test(today) && /today-bottom/.test(today) && /今日剩余/.test(today) && /待批准/.test(today) && /待裁决/.test(today));
check('容量为三个 KPI 且周 meter 位于日行之后', /capacity-metrics/.test(tasks) && /本周已排/.test(tasks) && /基准占用/.test(tasks) && /加班容量/.test(tasks) && /repeat\(3, 1fr\)/.test(css));
check('详情使用显式左右列而非 nth 位置分配', /drawer-column drawer-left/.test(detail) && /drawer-column drawer-right/.test(detail));
check('知识三栏使用方案 190/270/自适应', /190px 270px minmax\(0, 1fr\)/.test(css));
check('设置表单支持独立双列页面', /UI\.renderSettingsPage/.test(detail) && /settings-page-grid/.test(css));
check('768 使用底部五栏导航和单列设置', /position: fixed/.test(css) && /@media \(max-width: 768px\)/.test(css) && /bottom: var\(--space-0\)/.test(css));
check('正式版加载结构重排资源', index.includes('assets/relayout.css'));

console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
process.exit(failed ? 1 : 0);
