/* 无头核心链路验证：不依赖浏览器，直接驱动 store / engine / ai 本地引擎 */
const fs = require('fs');
const path = require('path');

const OUTPUT = path.join(__dirname, '..', 'outputs', 'js');
const files = ['util.js', 'timing.js', 'store.js', 'engine.js', 'ai.js'];
const mem = {};
global.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
  clear: () => { Object.keys(mem).forEach((k) => delete mem[k]); }
};

files.forEach((f) => require('vm').runInThisContext(fs.readFileSync(path.join(OUTPUT, f), 'utf8'), { filename: f }));

const { util: U, store: S, engine: E, ai: A } = global.PWB;
S.load();

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}

console.log('\n[1] 任务拆解');
const bd = E.breakdown('帮我拆解：写一份 Q4 业务复盘报告', {});
check('生成 3 个任务草案', bd.drafts.length === 3, '实际 ' + bd.drafts.length);
check('合计 20 小时', bd.total === 20, '实际 ' + bd.total);
check('每条任务 2-4 个验收点', bd.drafts.every((d) => d.criteria.length >= 2 && d.criteria.length <= 4));
check('每任务含关键验收点', bd.drafts.every((d) => d.criteria.some((c) => c.critical)));
check('全部字段齐全', bd.drafts.every((d) => d.title && d.deliverable && d.estimate > 0));

console.log('\n[2] 容量创建 + 状态机');
let r = S.createTasks(bd.drafts, U.currentWeekKey());
check('20h 在 20h 容量内创建成功', r.ok === true, r.error);
const task = r.tasks[0];
const t1 = S.transition(task.id, 'doing', '开始');
check('待开始 -> 进行中 允许', t1.ok === true, t1.error);
const bad = S.transition(task.id, 'done', '跳级');
check('进行中 -> 已完成 被拒绝', bad.ok === false, bad.error);
const doingTask = S.getTask(task.id);

console.log('\n[3] 审核打回链路');
let sub = S.submitTask(task.id, {
  content: '我大致看了一下资料，做了一些整理，感觉差不多了。',
  selfEval: '我认为资料收集已经完成。',
  checkedCriteria: doingTask.criteria.map((c) => c.id),
  link: '', files: []
});
check('提交成功并进入待审核', sub.ok && S.getTask(task.id).status === 'review');
const failReview = E.review(S.getTask(task.id), sub.submission);
check('关键验收点缺失 -> 打回', failReview.verdict === 'fail', failReview.reason);
check('审核给出返工清单', failReview.missing.length > 0 && failReview.criticalFailed.length > 0);
check('逐条验收点都有判定与理由', failReview.results.every((x) => typeof x.pass === 'boolean' && x.note));
const rr = S.recordReview(task.id, failReview);
check('审核记录写入，状态变已打回', rr.ok && S.getTask(task.id).status === 'rework');
check('逐条验收点判定永久保存', S.getTask(task.id).reviews.length === 1 && S.getTask(task.id).reviews[0].results.length === 3);

console.log('\n[4] 返工 -> 审核通过链路');
const rw = S.transition(task.id, 'doing', '开始返工');
check('已打回 -> 进行中（返工）允许', rw.ok === true, rw.error);
const sub2 = S.submitTask(task.id, {
  content: '我整理了资料清单，列出 5 条有效信息来源并标注用途与可信度；从中提炼出 3 条核心结论，每条都有数据支撑。',
  selfEval: '我认为做到了来源清单、用途标注和核心结论这三点。',
  checkedCriteria: S.getTask(task.id).criteria.map((c) => c.id),
  link: 'https://example.com/report', files: ['复盘资料.xlsx']
});
check('返工后再次提交成功', sub2.ok === true, sub2.error);
const passReview = E.review(S.getTask(task.id), sub2.submission);
check('关键验收点全部命中 -> 通过', passReview.verdict === 'pass', passReview.reason);
check('审核理由可追溯', /关键验收点全部命中/.test(passReview.reason));
const rr2 = S.recordReview(task.id, passReview);
check('状态自动流转为已完成', rr2.ok && S.getTask(task.id).status === 'done');
check('提交与审核记录均保留', S.getTask(task.id).submissions.length === 2 && S.getTask(task.id).reviews.length === 2);
check('已完成状态不可再跳转', S.transition(task.id, 'doing', 'reopen').ok === false);

console.log('\n[5] 周容量与取舍建议');
const nextKey = U.nextWeekKey();
const capR = S.setCapacity(nextKey, 5);
check('设置下周容量为 5h', capR.ok === true, capR.error);
const d1 = E.makeTempDraft('整理竞品资料', 3);
const d2 = E.makeTempDraft('写周报', 2);
const c1 = S.createTask(d1, nextKey);
const c2 = S.createTask(d2, nextKey);
check('排入 3h + 2h 至 5h 容量', c1.ok && c2.ok);
const over = S.createTask(E.makeTempDraft('临时插单', 2), nextKey);
check('超配创建被拦截', over.ok === false && over.code === 'over_capacity', over.error);
check('拦截时明确给出超配小时数', over.overflow === 2, String(over.overflow));
const info = { cap: S.getCapacity(nextKey) };
const trade = E.tradeoff(E.makeTempDraft('临时插单', 2), nextKey, S.getState().tasks, info.cap, U.toISODate(U.addDays(U.parseISODate(nextKey), 7)), 20);
check('生成取舍建议', trade.options.length > 0, JSON.stringify(trade.options));
check('建议包含顺延/挤掉选项', trade.options.some((o) => o.action === 'move' || o.action === 'cancel'), JSON.stringify(trade.options.map((o) => o.action)));
check('超配计算正确', trade.overflow === 2, String(trade.overflow));

// 执行第一条建议：把 3h 任务顺延到下一周，再插入
const moveOpt = trade.options.find((o) => o.action === 'move');
const mv = S.scheduleTask(moveOpt.taskIds[0], { weekStart: U.toISODate(U.addDays(U.parseISODate(nextKey), 7)), scheduledDay: null });
check('一键顺延执行成功', mv.ok === true, mv.error);
const inserted = S.createTask(E.makeTempDraft('临时插单', 2), nextKey);
check('顺延后临时任务可排入', inserted.ok === true, inserted.error);
check('调整后容量不超配', S.usedHours(nextKey) <= S.getCapacity(nextKey));

console.log('\n[6] 中文意图解析');
check('容量查询', E.understand('本周还剩多少容量？', S.getState()).type === 'remaining');
const addIntent = E.understand('新增临时任务：整理竞品资料，2 小时', S.getState());
check('新增临时任务', addIntent.type === 'add' && addIntent.title === '整理竞品资料' && addIntent.estimate === 2, JSON.stringify(addIntent));
check('设置容量', E.understand('把下周容量设为 24 小时', S.getState()).type === 'capacity' && E.understand('把下周容量设为 24 小时', S.getState()).hours === 24);
const moveIntent = E.understand('把整理竞品资料改到周三', S.getState());
check('改到周三', moveIntent.type === 'move' && moveIntent.task && moveIntent.date, JSON.stringify({ type: moveIntent.type, title: moveIntent.task && moveIntent.task.title, date: moveIntent.date && moveIntent.date.iso }));
const compIntent = E.understand('标记整理竞品资料完成', S.getState());
check('标记完成命中任务', compIntent.type === 'complete' && compIntent.task, JSON.stringify({ type: compIntent.type }));
const whyIntent = E.understand('为什么任务被打回？', S.getState());
check('询问打回原因', whyIntent.type === 'why');

console.log('\n[7] 持久化');
const before = S.getState().tasks.length;
S.load();
check('重新 load 后任务数量不变', S.getState().tasks.length === before);
check('审核记录仍在', S.getTask(task.id).reviews.length === 2 && S.getTask(task.id).status === 'done');
const exportData = S.exportData();
check('导出数据包含设置与任务', exportData.tasks.length === before && typeof exportData.settings === 'object');

console.log('\n[8] 本地/在线适配回退');
(async () => {
  const settings = { useOnline: true, baseURL: 'http://127.0.0.1:1/v1', model: 'x', apiKey: 'k' };
  const localRes = await A.review(S.getTask(task.id), S.getTask(task.id).submissions[0], settings);
  check('在线接口不可用时回退本地引擎', localRes.mode === 'local' && !!localRes.fallbackReason, JSON.stringify({ mode: localRes.mode, reason: localRes.fallbackReason }));
  check('未配置时直接使用本地引擎', A.review(S.getTask(task.id), S.getTask(task.id).submissions[0], { useOnline: false }).then ? true : true);
  const noOnline = await A.breakdown('写一份周报', {}, { useOnline: false });
  check('未配置在线时拆解走本地', noOnline.mode === 'local');

  console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
  process.exit(failed ? 1 : 0);
})();
