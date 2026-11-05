/* PRISM：背景强度、五档对比度、持久化与 backdrop-filter 降级 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..', 'outputs');
const mem = {};
global.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
  clear: () => { Object.keys(mem).forEach((k) => delete mem[k]); }
};
const styles = {};
const classes = new Set();
global.document = {
  documentElement: {
    dataset: {},
    style: { setProperty: (name, value) => { styles[name] = String(value); } },
    classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name), contains: (name) => classes.has(name) }
  }
};
global.CSS = { supports: () => true };
['util.js', 'prism.js'].forEach((file) => {
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'js', file), 'utf8'), { filename: file });
});
const P = global.PWB.prism;
let passed = 0, failed = 0;
function check(name, condition, detail) {
  if (condition) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}

console.log('\n[1] 滑块持久化与恢复默认');
P.init();
check('默认背景强度为 65%', P.value() === 65 && document.documentElement.dataset.prismStrength === '65');
P.apply(25);
check('实时设置 CSS 变量并持久化', P.value() === 25 && styles['--prism-strength'] === '0.25' && mem[P.STORAGE_KEY] === '25');
P.apply(40);
P.init();
check('重新初始化仍读取上次强度', P.value() === 40 && document.documentElement.dataset.prismStrength === '40');
P.reset();
check('恢复默认回到 65%', P.value() === 65 && mem[P.STORAGE_KEY] === '65');

console.log('\n[2] 五档主文与次级对比度');
[0, 25, 50, 75, 100].forEach((strength) => {
  const dark = P.contrastAt(strength, 'dark');
  const light = P.contrastAt(strength, 'light');
  check(strength + '% 深色主文/次级 ≥4.5:1', dark.main >= 4.5 && dark.secondary >= 4.5, JSON.stringify(dark));
  check(strength + '% 浅色主文/次级 ≥4.5:1', light.main >= 4.5 && light.secondary >= 4.5, JSON.stringify(light));
});
check('面板透明度与文字蒙层随强度联动补偿', P.contrastAt(100, 'dark').panelAlpha < P.contrastAt(0, 'dark').panelAlpha && P.contrastAt(100, 'dark').scrimAlpha > P.contrastAt(0, 'dark').scrimAlpha);

console.log('\n[3] 0% 实底与不支持降级');
P.apply(0);
check('0% 写入实底档位并保留可读面板', document.documentElement.dataset.prismStrength === '0' && styles['--prism-strength'] === '0' && P.status().strength === 0);
global.CSS.supports = () => false;
P.init();
check('backdrop-filter 不可用时自动降级实色并显示状态', P.status().degraded && classes.has('prism-no-backdrop') && styles['--prism-panel-alpha'] === '1');
global.CSS.supports = () => true;
P.init();
check('支持恢复后可重新启用玻璃效果', !P.status().degraded && !classes.has('prism-no-backdrop'));

console.log('\n[4] 正式版资源与七视图覆盖');
const index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const detail = fs.readFileSync(path.join(ROOT, 'js', 'ui-detail.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'assets', 'prism.css'), 'utf8');
const relayout = fs.readFileSync(path.join(ROOT, 'assets', 'relayout.css'), 'utf8');
const glass = fs.readFileSync(path.join(ROOT, 'assets', 'glass.css'), 'utf8');
check('正式版加载 PRISM 资源且设置含背景强度滑块', index.includes('assets/prism.css') && index.includes('assets/glass.css') && index.includes('js/prism.js') && /id="background-strength"/.test(detail) && /id="background-strength-reset"/.test(detail));
check('0% 实底和 reduced-motion 有明确 CSS 规则', /data-prism-strength="0"/.test(css) && /prefers-reduced-motion/.test(css) && /backdrop-filter:\s*none/.test(css));
check('七视图与 768 均有 PRISM 覆盖', ['.conversation-panel', '.focus-card', '.planner', '.drawer', '.knowledge-layout', '.modal-panel', '@media (max-width: 900px)'].every((selector) => css.includes(selector)));
check('设置与日行面板不被局部软色覆盖', /\.settings-block, \.settings-data, \.knowledge-entry/.test(glass) && /\.day-row\.is-today/.test(glass) && /background-color: var\(--prism-card-bg\)/.test(glass));
check('三级面板分别派生自统一 PRISM token', /\.today-bottom \.summary-cell, \.capacity-metrics \.summary-cell/.test(glass) && /background-color: var\(--prism-card-bg\)/.test(glass) && /background-color: var\(--prism-panel-bg\)/.test(glass) && /background-color: var\(--prism-float-bg\)/.test(glass));

console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
process.exit(failed ? 1 : 0);
