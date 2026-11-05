/* 编码、字体与旧存档乱码回归 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', 'outputs');
const OUTPUT = path.join(ROOT, 'js');
const mem = {};
global.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
  clear: () => { Object.keys(mem).forEach((k) => delete mem[k]); }
};
['util.js', 'timing.js', 'store.js', 'knowledge.js'].forEach((f) => {
  require('vm').runInThisContext(fs.readFileSync(path.join(OUTPUT, f), 'utf8'), { filename: f });
});
const { util: U, store: S } = global.PWB;
let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}
const files = [path.join(ROOT, 'index.html')]
  .concat(fs.readdirSync(OUTPUT).filter(f => f.endsWith('.js')).map(f => path.join(OUTPUT, f)))
  .concat(fs.readdirSync(path.join(ROOT, 'assets')).filter(f => f.endsWith('.css')).map(f => path.join(ROOT, 'assets', f)));

console.log('\n[1] 文件编码与字体');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
check('HTML 以 doctype 开始且 head 首选 UTF-8', /^\s*<!DOCTYPE html>/i.test(html) && /<head>\s*<meta charset="UTF-8">/i.test(html));
check('HTML/JS/CSS 均为合法 UTF-8 且无 BOM', files.every((file) => {
  const bytes = fs.readFileSync(file);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return true; } catch (e) { return false; }
}));
check('源码不含 U+FFFD 或常见 mojibake', files.every((file) => !/�|锟斤拷|Ã|â€/.test(fs.readFileSync(file, 'utf8'))));
const tokens = fs.readFileSync(path.join(ROOT, 'assets', 'tokens.css'), 'utf8');
check('字体栈包含中文回退', /--sans:[^;]*PingFang SC[^;]*Microsoft YaHei[^;]*sans-serif/.test(tokens));

console.log('\n[2] 旧存档清洗');
check('文本清洗移除坏字符并保留正常中文', typeof U.cleanText === 'function' && (() => {
  const cleaned = U.cleanText('正常中文�锟斤拷Ã¢â‚¬与符号→·×');
  return cleaned.includes('正常中文') && cleaned.includes('→·×') && !/�|锟斤拷|Ã|â€/.test(cleaned);
})(), typeof U.cleanText === 'function' ? U.cleanText('正常中文�锟斤拷Ã¢â‚¬与符号→·×') : 'cleanText 不存在');
check('递归清洗保留结构与密钥原值', typeof U.cleanData === 'function' && (() => {
  const data = U.cleanData({ title: '正常锟斤拷', nested: [{ text: 'Ã¢' }], apiKey: 'Ã¢keep' });
  return data.title === '正常' && !/Ã/.test(data.nested[0].text) && data.apiKey === 'Ã¢keep';
})(), 'cleanData 不存在或行为不符');
localStorage.setItem('pwb.workbench.v1', JSON.stringify({
  version: 2,
  tasks: [{ id: 'bad', title: '旧任务�', deliverable: '成果', estimate: 1, status: 'todo', weekStart: U.currentWeekKey(), criteria: [] }],
  chat: [{ id: 'c1', role: 'assistant', text: '旧回执锟斤拷Ã¢' }],
  weeks: {}, settings: { useOnline: false }
}));
S.load();
check('load 清洗旧任务和对话中的乱码', !/�|锟斤拷|Ã|â€/.test(S.getState().tasks[0].title) && !/�|锟斤拷|Ã|â€/.test(S.getState().chat[0].text), S.getState().tasks[0].title + ' / ' + S.getState().chat[0].text);

console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
process.exit(failed ? 1 : 0);
