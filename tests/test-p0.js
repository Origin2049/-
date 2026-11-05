/* P0 新增能力回归：今日焦点 / 盲审 / 数据补全 / 设计令牌 */
const fs = require('fs');
const path = require('path');
const OUTPUT = path.join(__dirname, '..', 'outputs');
const mem = {};
global.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
  clear: () => { Object.keys(mem).forEach((k) => delete mem[k]); }
};
['util.js', 'timing.js', 'store.js', 'engine.js', 'ai.js'].forEach((f) => {
  require('vm').runInThisContext(fs.readFileSync(path.join(OUTPUT, 'js', f), 'utf8'), { filename: f });
});
const { util: U, store: S, engine: E, ai: A } = global.PWB;
let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}

console.log('\n[1] 今日焦点与告警');
const today = U.todayISO();
const tomorrow = U.toISODate(U.addDays(U.parseISODate(today), 1));
const nextWeek = U.toISODate(U.addDays(U.parseISODate(today), 7));
const mocks = [
  { id: 'todo', title: '今日待办', status: 'todo', scheduledDay: today, dueDate: tomorrow, priority: 'P1', createdAt: '2026-01-01' },
  { id: 'doing', title: '进行中', status: 'doing', scheduledDay: today, dueDate: tomorrow, priority: 'P2', createdAt: '2026-01-02' },
  { id: 'rework', title: '返工', status: 'rework', scheduledDay: today, dueDate: tomorrow, priority: 'P2', createdAt: '2026-01-03' },
  { id: 'review', title: '审核中', status: 'review', scheduledDay: today, priority: 'P0' },
  { id: 'done', title: '已完成', status: 'done', scheduledDay: today, priority: 'P0' },
  { id: 'future', title: '未来任务', status: 'todo', scheduledDay: nextWeek, priority: 'P0' }
];
const focus = E.pickFocus(mocks, today);
check('焦点最多 3 件且 doing → rework → todo', focus.length === 3 && focus.map((t) => t.id).join(',') === 'doing,rework,todo', focus.map((t) => t.id).join(','));
check('review / done / 未来 todo 不进入焦点', !focus.some((t) => ['review', 'done', 'future'].includes(t.id)));
check('明日到期告警指向未开始任务', E.todayAlert(mocks, today) === '「今日待办」明天到期，仍未开始', E.todayAlert(mocks, today));
const overdue = Object.assign({}, mocks[0], { dueDate: '2020-01-01' });
check('逾期告警优先于其他告警', /已超过到期日/.test(E.todayAlert([overdue, mocks[1], mocks[2]], today)));

console.log('\n[2] 本地与在线盲审');
const reviewTask = {
  title: '盲审任务', deliverable: '文本',
  criteria: [{ id: 'c1', text: '包含甲乙两个证据', critical: true, keywords: ['甲', '乙'] }]
};
const blind = E.review(reviewTask, {
  content: '正文只有甲，长度足够用于验证', selfEval: '乙', checkedCriteria: ['c1'], link: '', files: []
});
check('自评中的证据词不计入本地审核命中', blind.results[0].pass === false && blind.results[0].hits.join(',') === '甲', JSON.stringify(blind.results[0]));
const evidenceOnly = E.review(reviewTask, {
  content: '正文包含甲和乙，交付证据充分', selfEval: '', checkedCriteria: [], link: '', files: []
});
check('不勾选也可凭真实成果证据通过', evidenceOnly.verdict === 'pass' && evidenceOnly.results[0].pass === true);

(async () => {
  let requestBody = '';
  const originalFetch = global.fetch;
  global.fetch = async (url, opts) => {
    requestBody = String(opts.body || '');
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify({ results: [{ id: 'c1', pass: false, hits: [], note: '证据不足' }], reason: '证据不足' }) } }] })
    };
  };
  await A.review(reviewTask, {
    content: '在线审核正文', selfEval: '不应出现的自评密语', checkedCriteria: ['c1'], link: '', files: []
  }, { useOnline: true, baseURL: 'https://example.test/v1', model: 'mock', apiKey: 'k' });
  global.fetch = originalFetch;
  check('在线审核请求不携带自评和勾选字段', requestBody.indexOf('selfEval') === -1 && requestBody.indexOf('checkedCriteria') === -1 && requestBody.indexOf('不应出现的自评密语') === -1, requestBody.slice(0, 240));

  console.log('\n[3] 新任务与旧存档字段补全');
  S.reset();
  const created = S.createTask(E.makeTempDraft('字段检查', 2, today), U.currentWeekKey(), 'P0 测试');
  check('新任务带 why / priority / dueDate / kind / source', created.ok && created.task.why && created.task.priority === 'P2' && created.task.dueDate === today && created.task.kind === 'output' && created.task.source === 'user');
  const legacy = {
    version: 1,
    tasks: [{ id: 'old', title: '旧任务', deliverable: '旧交付', estimate: 2, status: 'todo', weekStart: U.currentWeekKey(), criteria: [{ text: '完成' }] }],
    chat: [], weeks: {}, settings: { useOnline: false, defaultCapacity: 20 }
  };
  legacy.weeks[U.currentWeekKey()] = { capacity: 20 };
  const imported = S.importData(legacy);
  const old = imported.ok ? S.getTask('old') : null;
  check('旧存档平滑补齐焦点字段且不丢任务', !!old && old.why === '旧交付' && old.priority === 'P2' && old.kind === 'output' && old.source === 'user', imported.error || '');

  console.log('\n[4] 设计令牌静态约束');
  const css = fs.readFileSync(path.join(OUTPUT, 'assets', 'style.css'), 'utf8');
  check('组件 CSS 无 hex 或硬编码 RGB', !/#[0-9a-fA-F]{3,8}|rgba\([0-9]/.test(css));
  check('字号 / 间距 / 圆角不绕过令牌', !/(padding|margin|gap)[^:]*:[^;]*[0-9]px|font-size:[^;]*[0-9]px|border-radius:[^;]*[0-9]px/.test(css));
  check('阴影与动效时长不绕过令牌', !/box-shadow:[^;]*[0-9]px|transition:[^;]*\.[0-9]+s|animation:[^;]*\.[0-9]+s/.test(css));
  const tokens = fs.readFileSync(path.join(OUTPUT, 'assets', 'tokens.css'), 'utf8');
  check('令牌覆盖颜色 / 字体 / 间距 / 圆角 / 阴影 / 动效', ['--accent:', '--sans:', '--space-1:', '--radius:', '--shadow:', '--duration-base:'].every((x) => tokens.includes(x)));

  console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
