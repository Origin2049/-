/* 实时计时：可控时钟、暂停恢复、补算、提醒、顺延与估时校准 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..', 'outputs', 'js');
const mem = {};
global.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
  clear: () => { Object.keys(mem).forEach((k) => delete mem[k]); }
};
['util.js', 'timing.js', 'store.js', 'planner.js', 'engine.js'].forEach((file) => {
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), { filename: file });
});
const { util: U, timing: T, store: S, planner: P, engine: E } = global.PWB;
let passed = 0, failed = 0;
function check(name, condition, detail) {
  if (condition) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}
function at(minutes) { return new Date(Date.parse('2026-11-02T09:00:00+08:00') + minutes * 60000).toISOString(); }
function draft(title, hours, day, extra) {
  return Object.assign(E.makeTempDraft(title, hours, day), extra || {});
}
function submitData() {
  return { content: '已完成全部产出并留下可检查证据，完成、可用、来源、结论齐全。', selfEval: '完成', checkedCriteria: [], link: '', files: [] };
}

console.log('\n[1] 字段迁移、开始与排他计时');
S.reset();
let cfg = S.getConfig();
check('默认工作时段、加班截止与提醒配置', cfg.workStart === '09:00' && cfg.workEnd === '18:00' && cfg.overtimeUntil === '21:00' && cfg.reminderEarlyPct === 80 && cfg.reminderDuePct === 100 && cfg.snoozeMinutes === 15 && cfg.snoozeLimit === 2, JSON.stringify(cfg));
const legacy = S.importData({ version: 2, tasks: [{ id: 'old', title: '旧任务', estimate: 2, status: 'todo', criteria: [] }], chat: [], weeks: {}, settings: {} });
const old = S.getTask('old');
check('旧任务补齐计时字段且保持未开始', legacy.ok && old.startAt === null && old.endAt === null && old.pausedMs === 0 && old.actualHours === 0 && old.timingState === '未开始' && old.estimatedHours === 2 && Array.isArray(old.pauseRecords));
S.reset();
const a = S.createTask(draft('任务 A', 2, U.todayISO()), U.currentWeekKey()).task;
S.transition(a.id, 'doing', '开始');
const started = S.startTiming(a.id, at(0));
check('开始记录 startAt 并进入计时中', started.ok && S.getTask(a.id).startAt === at(0) && S.getTask(a.id).timingState === '计时中');
check('实际耗时由时间戳差值计算', Math.abs(T.actualHours(S.getTask(a.id), at(80)) - 80 / 60) < 1e-9);
const b = S.createTask(draft('任务 B', 1, U.todayISO()), U.currentWeekKey()).task;
S.transition(b.id, 'doing', '开始');
const switched = S.startTiming(b.id, at(80));
check('开始新任务自动结算上一个且仅一个计时中', switched.ok && switched.settled && Math.abs(switched.settled.actualHours - 80 / 60) < 1e-9 && S.getTask(a.id).timingState === '已暂停' && S.getState().tasks.filter((t) => t.timingState === '计时中').length === 1);

console.log('\n[2] 暂停恢复、提交结算与跨午夜');
const paused = S.pauseTiming(b.id, at(110));
check('暂停结算当前耗时并记录暂停起点', paused.ok && Math.abs(S.getTask(b.id).actualHours - 0.5) < 1e-9 && S.getTask(b.id).timingState === '已暂停' && S.getTask(b.id).pauseRecords.length === 1);
const resumed = S.resumeTiming(b.id, at(130));
check('恢复累计 pausedMs，暂停 20 分钟不计时', resumed.ok && S.getTask(b.id).pausedMs === 20 * 60000 && Math.abs(T.actualHours(S.getTask(b.id), at(160)) - 1) < 1e-9);
const submitted = S.submitTask(b.id, submitData(), at(160));
check('提交记录 endAt/actualHours 并结束计时', submitted.ok && S.getTask(b.id).endAt === at(160) && S.getTask(b.id).actualHours === 1 && S.getTask(b.id).timingState === '已结束' && S.getTask(b.id).status === 'review');
const c = S.createTask(draft('任务 C', 1, U.todayISO()), U.currentWeekKey()).task;
S.transition(c.id, 'doing', '开始');S.startTiming(c.id, at(150));
const resumedOther = S.resumeTiming(a.id, at(160));
check('恢复旧任务也会自动暂停当前任务', resumedOther.ok && resumedOther.settled && S.getTask(c.id).timingState === '已暂停' && S.getTask(a.id).timingState === '计时中' && S.getState().tasks.filter((t) => t.timingState === '计时中').length === 1);
const midnight = { startAt: '2026-11-02T15:00:00.000Z', endAt: null, pausedMs: 0, actualHours: 0, timingState: '计时中' };
check('跨午夜按绝对时间差结算', Math.abs(T.actualHours(midnight, '2026-11-02T17:00:00.000Z') - 2) < 1e-9);

console.log('\n[3] 离开补算与一次性汇总');
S.reset();
const awayTask = S.createTask(draft('离开任务', 0.5, U.todayISO()), U.currentWeekKey()).task;
S.transition(awayTask.id, 'doing', '开始');
S.startTiming(awayTask.id, at(0));
S.touchTiming(at(0));
const away1 = S.reconcileTiming(at(40));
check('离开 40 分钟补算并提示超时 10 分钟', away1.ok && away1.summaries.length === 1 && /离开 40 分钟/.test(away1.summaries[0].text) && /超时 10 分钟/.test(away1.summaries[0].text), JSON.stringify(away1));
S.touchTiming(at(40));
const away2 = S.reconcileTiming(at(41));
check('同一离开区间只汇总一次', away2.ok && away2.summaries.length === 0);

console.log('\n[4] 工作时段、80/100% 提醒与 snooze 限次');
const reminderTask = { startAt: at(0), pausedMs: 0, actualHours: 0, timingState: '计时中', estimate: 2, estimatedHours: 2, reminderStage: '', snoozeCount: 0, nextReminderAt: null };
cfg = S.getConfig();
check('80% 仅给轻提示', T.reminder(reminderTask, cfg, at(96)).type === 'early');
reminderTask.reminderStage = 'early';
check('100% 给主提醒且加班区间明确标注', T.reminder(reminderTask, cfg, at(120)).type === 'main' && T.period(cfg, at(600)).code === 'overtime');
check('时段外不弹提醒', T.reminder(reminderTask, cfg, at(13 * 60)).type === 'none');
const snoozed1 = T.snooze(reminderTask, cfg, at(120));
check('第一次稍后提醒为 15 分钟', snoozed1.snoozeCount === 1 && reminderTask.nextReminderAt === at(135) && T.reminder(reminderTask, cfg, at(134)).type === 'none');
check('到点后允许第二次主提醒', T.reminder(reminderTask, cfg, at(135)).type === 'main');
T.snooze(reminderTask, cfg, at(135));
check('两次后转常驻角标不再无限弹窗', T.reminder(reminderTask, cfg, at(150)).type === 'badge');

console.log('\n[5] 加长自动顺延与超配回滚');
S.reset();
const wk = U.nextWeekKey();
const days = S.buildWorkdays(wk, S.getConfig());
const parent = { parentId: 'p-timing', parentTitle: '计时顺延计划', domain: 'generic' };
const created = S.createTasks([
  draft('占位', 1, days[0], parent),
  draft('前置', 10, days[0], Object.assign({ workflowId: 'a' }, parent)),
  draft('后续一', 2, days[1], Object.assign({ workflowId: 'b', dependsOn: ['a'] }, parent)),
  draft('后续二', 2, days[2], Object.assign({ workflowId: 'c', dependsOn: ['b'] }, parent))
], wk, '计时顺延测试');
const target = created.tasks.find((t) => t.workflowId === 'a');
const cascaded = S.extendTiming(target.id, 1, at(0));
const after = S.getState().tasks.filter((t) => t.parentId === 'p-timing' && ['a', 'b', 'c'].includes(t.workflowId));
check('加长后按依赖和单日容量自动顺延后续任务', cascaded.ok && S.getTask(target.id).estimate === 11 && after.find((t) => t.workflowId === 'a').scheduledDay === days[1] && after.find((t) => t.workflowId === 'b').scheduledDay === days[2] && after.find((t) => t.workflowId === 'c').scheduledDay === days[2] && days.every((day) => S.dayInfo(day, wk).used <= 11), JSON.stringify(cascaded));
check('顺延结果写入操作历史', after.every((t) => t.history.some((h) => /计时加长|自动顺延/.test(h.note || ''))));
S.reset();
const fullDrafts = [draft('目标', 10, days[0], { workflowId: 'full-a', parentId: 'full', parentTitle: '满周' }), draft('同日占位', 1, days[0], { parentId: 'full', parentTitle: '满周' })];
for (let i = 1; i < 6; i++) fullDrafts.push(draft('满日 ' + i, 11, days[i], { parentId: 'full', parentTitle: '满周' }));
const full = S.createTasks(fullDrafts, wk, '满周回滚测试');
const fullTarget = full.tasks[0];
const beforeDay = fullTarget.scheduledDay;
const blocked = S.extendTiming(fullTarget.id, 1, at(0));
check('顺延装不下时整次回滚且不静默超配', !blocked.ok && S.getTask(fullTarget.id).estimate === 10 && S.getTask(fullTarget.id).scheduledDay === beforeDay && S.weekInfo(wk).used === 66, JSON.stringify(blocked));

console.log('\n[6] 审核后偏差累计、模板校准与导出');
S.reset();
const calibrationTask = S.createTask(draft('校准任务', 1, U.todayISO(), { domain: 'longform', workflowId: 'research', kind: 'output' }), U.currentWeekKey()).task;
S.transition(calibrationTask.id, 'doing', '开始');
S.startTiming(calibrationTask.id, at(0));
S.submitTask(calibrationTask.id, submitData(), at(120));
const passedReview = S.recordReview(calibrationTask.id, { verdict: 'pass', mode: 'local', reason: '通过', results: [], score: { passed: 1, total: 1 } });
const calibration = S.calibrationFor(calibrationTask);
check('审核通过后累计 actual/estimate 偏差', passedReview.ok && calibration && calibration.count === 1 && calibration.averageRatio === 2, JSON.stringify(calibration));
const calibrated = T.applyCalibration([{ title: '同类新任务', estimate: 1, domain: 'longform', workflowId: 'research', kind: 'output' }], S.getState().timingCalibration);
check('后续同类模板按历史偏差校准并标注', calibrated[0].estimate === 2 && calibrated[0].timingCalibrated === 2);
const calibratedPlan = P.breakdown('写一份业务复盘报告', {});
check('规划器实际应用同类历史校准', calibratedPlan.drafts.find((d) => d.workflowId === 'research').estimate === 12 && calibratedPlan.drafts.find((d) => d.workflowId === 'research').timingCalibrated === 2, JSON.stringify(calibratedPlan.drafts.map((d) => ({ id: d.workflowId, estimate: d.estimate }))));
const exported = S.exportData();
const exportedTask = exported.tasks.find((t) => t.id === calibrationTask.id);
check('导出包含工时、暂停记录与校准数据', exportedTask.actualHours === 2 && Array.isArray(exportedTask.pauseRecords) && exported.timingCalibration && exported.settings.workStart === '09:00');

console.log('\n[7] 设置、任务工时与提醒界面接线');
const detailUi = fs.readFileSync(path.join(ROOT, 'ui-detail.js'), 'utf8');
const taskUi = fs.readFileSync(path.join(ROOT, 'ui-tasks.js'), 'utf8');
const appUi = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
check('设置提供工作时段、提醒阈值和稍后提醒配置', /name="workStart"/.test(detailUi) && /name="workEnd"/.test(detailUi) && /name="overtimeUntil"/.test(detailUi) && /name="reminderEarlyPct"/.test(detailUi) && /name="snoozeMinutes"/.test(detailUi));
check('任务行与详情显示实时工时和偏差', /data-timing-task/.test(taskUi) && /timing-detail/.test(detailUi) && /calibrationText/.test(detailUi));
check('超时弹窗提供完成、加长和稍后提醒操作', /id="timing-reminder"/.test(detailUi) && /timing-complete/.test(detailUi) && /timing-extend-open/.test(detailUi) && /timing-snooze/.test(detailUi) && /checkTimingReminders/.test(appUi));

console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
process.exit(failed ? 1 : 0);
