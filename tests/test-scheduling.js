/* 排期规则回归测试：临时任务默认落本周 / 超配时给本周内取舍 */
const fs = require('fs');
const path = require('path');

const OUTPUT = path.join(__dirname, '..', 'outputs', 'js');
const mem = {};
global.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
  clear: () => { Object.keys(mem).forEach((k) => delete mem[k]); }
};

['util.js', 'timing.js', 'store.js', 'engine.js', 'ai.js'].forEach((f) =>
  require('vm').runInThisContext(fs.readFileSync(path.join(OUTPUT, f), 'utf8'), { filename: f }));

const { util: U, store: S, engine: E } = global.PWB;

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}

/** 按 app.js handleAdd 的规则解析临时任务的落点 */
function resolveAddWeek(intent) {
  var weekKey = intent.scheduledDay ? U.weekKeyOfDate(intent.scheduledDay) : U.currentWeekKey();
  return weekKey || U.currentWeekKey();
}

const CURRENT = U.currentWeekKey();
const NEXT = U.nextWeekKey();

function seedTasks(weekKey, specs) {
  S.createTasks(specs.map((s, i) => ({
    title: (s.title || '任务') + ' ' + i,
    deliverable: '交付物',
    estimate: s.estimate,
    criteria: [{ t: 1 }]
  })).map((d) => ({
    ...d,
    criteria: [{ text: '产出可用结果', keywords: ['完成'], critical: true }]
  })), weekKey);
}

function reset() {
  S.reset();
  S.setCapacity(CURRENT, 20);
  S.setCapacity(NEXT, 20);
}

console.log('\n[1] 临时任务默认落在本周（未说明下周）');
reset();
seedTasks(CURRENT, [{ estimate: 8 }, { estimate: 6 }]); // 已排 14 / 20
['新增临时任务：整理竞品资料，2 小时',
 '这周加个任务：整理竞品资料，2 小时',
 '新增临时任务：整理竞品资料，今天，2 小时'].forEach((text) => {
  const intent = E.understand(text, S.getState());
  check('意图识别为新增临时任务：' + text, intent.type === 'add', '实际 ' + intent.type);
  const week = resolveAddWeek(intent);
  check('落点在本周（' + text + '）', week === CURRENT, '实际 ' + week + ' / 本周 ' + CURRENT);
  const r = S.createTask(E.makeTempDraft(intent.title, intent.estimate, intent.scheduledDay), week, '测试');
  check('通过本周容量校验（' + text + '）', r.ok === true, r.error);
});

console.log('\n[2] 日期解析：这周 / 本周 必须就近落在今天之后');
const thisWeek = U.parseDateExpression('这周');
const benWeek = U.parseDateExpression('本周');
check('「这周」解析成功', !!thisWeek);
check('「本周」解析成功', !!benWeek);
check('「这周」不早于今天', thisWeek && thisWeek.iso >= U.todayISO(), thisWeek && thisWeek.iso);
check('「本周」不早于今天', benWeek && benWeek.iso >= U.todayISO(), benWeek && benWeek.iso);
check('「这周」归属当前周', thisWeek && U.weekKeyOfDate(thisWeek.iso) === CURRENT);
check('「下周」仍归属下一周', U.parseDateExpression('下周').iso === NEXT, U.parseDateExpression('下周').iso);

console.log('\n[3] 「推到周四」这类改期走同一个移动意图');
const moveIntent = E.understand('把周报初稿推到周四', {
  tasks: [{ id: 'x1', title: '周报初稿', status: 'todo', weekStart: CURRENT, estimate: 2, criteria: [] }]
});
check('识别为改排期意图', moveIntent.type === 'move', '实际 ' + moveIntent.type);
check('解析出目标日期', !!moveIntent.date, moveIntent.date && moveIntent.date.iso);

console.log('\n[4] 本周已满：候选方案必须包含本周内取舍');
reset();
S.setCapacity(CURRENT, 5);
seedTasks(CURRENT, [{ estimate: 1 }, { estimate: 1 }, { estimate: 1 }, { estimate: 1 }, { estimate: 1 }]);
seedTasks(NEXT, []);
const draft = E.makeTempDraft('临时插单', 2);
const info = S.capacityInfo(CURRENT);
const nextInfo = S.capacityInfo(NEXT);
const suggestion = E.tradeoff(draft, CURRENT, S.getState().tasks, info.capacity, NEXT, nextInfo.capacity);
check('计算得出超配 2h', suggestion.overflow === 2, '实际 ' + suggestion.overflow);
check('给出至少一个本周内方案', suggestion.options.some((o) => o.action !== 'next'),
  JSON.stringify(suggestion.options.map((o) => o.label)));
check('包含压缩工时方案', suggestion.options.some((o) => o.action === 'compress'),
  JSON.stringify(suggestion.options.map((o) => o.label)));
check('「延长到下周」说明本周差多少小时',
  suggestion.options.filter((o) => o.action === 'next').every((o) => /还差 2h/.test(o.detail)),
  JSON.stringify(suggestion.options.filter((o) => o.action === 'next')));

// 执行压缩方案后，临时任务应能落在本周
const compress = suggestion.options.filter((o) => o.action === 'compress')[0];
let compressOk = true;
compress.changes.forEach((ch) => {
  const r = S.scheduleTask(ch.id, { estimate: ch.estimate, note: '测试压缩' });
  if (!r.ok) compressOk = false;
});
check('压缩工时方案可执行', compressOk);
const created = S.createTask(draft, CURRENT, '测试插入');
check('压缩后临时任务落在本周且通过容量校验', created.ok === true, created.error);
check('本周总工时不超过容量', S.usedHours(CURRENT) <= S.getCapacity(CURRENT) + 1e-9,
  S.usedHours(CURRENT) + '/' + S.getCapacity(CURRENT));

console.log('\n[5] 拆解默认本周，明确说下周才去下周');
reset();
const bd1 = E.breakdown('帮我拆解：写一份 Q4 业务复盘报告', {});
const bd2 = E.breakdown('帮我拆解下周的 Q4 业务复盘报告', {});
check('未说下周 -> 本周', bd1.targetWeek === CURRENT, bd1.targetWeek);
check('明确说下周 -> 下周', bd2.targetWeek === NEXT, bd2.targetWeek);

/* ------------------------------------------------------------------ */
/* 新容量模型：按天基准 + 加班额度                                     */
/* ------------------------------------------------------------------ */

function fresh() { S.reset(); }

console.log('\n[6] 按天容量：8h 基准不报警 / 9h 标加班 / 12h 拦截');
fresh();
const CFG = S.getConfig();
const WD = S.buildWorkdays(CURRENT, CFG);
check('默认每周 6 个工作日', CFG.workDaysPerWeek === 6 && WD.length === 6, WD.join(','));
check('默认每日 8h 基准 / 3h 加班 / 周日休息',
  CFG.dayBaseHours === 8 && CFG.dayOvertimeHours === 3 && CFG.restDay === 0, JSON.stringify(CFG));

function addOn(day, hours) {
  return S.createTask(E.makeTempDraft('单日任务 ' + hours, hours, day), CURRENT, '测试按天排期');
}

const r8 = addOn(WD[0], 8);
const di8 = S.dayInfo(WD[0], CURRENT);
check('8h 创建成功（不报警）', r8.ok === true, r8.error);
check('8h 正好在基准内：无加班、加班额度仍剩 3h',
  di8.used === 8 && di8.overtimeUsed === 0 && di8.remainingBase === 0 && di8.remainingOvertime === 3,
  JSON.stringify(di8));

fresh();
const r9 = addOn(WD[0], 9);
const di9 = S.dayInfo(WD[0], CURRENT);
check('9h 创建成功', r9.ok === true, r9.error);
check('9h 标记占用加班 1h', di9.overtimeUsed === 1 && di9.remainingOvertime === 2, JSON.stringify(di9));

fresh();
const r12 = addOn(WD[0], 12);
check('12h 被单日上限拦截', r12.ok === false && r12.code === 'day_over', JSON.stringify(r12));
check('拦截时明确超出 1h', r12.overflow === 1 && /超 1 小时/.test(r12.error || ''), r12.error);

console.log('\n[7] 周容量：6 个工作日 = 48h 基准 / 66h 上限');
fresh();
let wi = S.weekInfo(CURRENT);
check('周基准 48h、周上限 66h', wi.base === 48 && wi.max === 66, wi.base + '/' + wi.max);
check('每个工作日基准 8h、上限 11h', wi.workdays.every((d) => d.base === 8 && d.max === 11 && d.workday));
check('默认工作日为周一至周六',
  wi.workdays.map((d) => U.parseISODate(d.iso).getDay()).join(',') === '1,2,3,4,5,6');

S.createTasks(WD.map((day, i) => E.makeTempDraft('基准占用 ' + i, 8, day)), CURRENT, '测试');
wi = S.weekInfo(CURRENT);
check('周一至周六各 8h，合计 48h 基准', wi.used === 48 && wi.baseUsed === 48 && wi.overtimeUsed === 0, JSON.stringify({ used: wi.used, baseUsed: wi.baseUsed }));
check('48h 时基准剩余 0、加班剩余 18h', wi.remainingBase === 0 && wi.remainingOvertime === 18, JSON.stringify(wi));

S.createTasks(WD.map((day, i) => E.makeTempDraft('加班占用 ' + i, 3, day)), CURRENT, '测试');
wi = S.weekInfo(CURRENT);
check('每天再加 3h 达到 66h 上限', wi.used === 66 && wi.overtimeUsed === 18 && wi.remaining === 0, JSON.stringify(wi));
const r67 = addOn(WD[0], 1);
check('超过 66h 周上限被拦截',
  r67.ok === false && r67.code === 'over_capacity' && r67.overflow === 1, JSON.stringify(r67));

const cfgCustom = S.updateSettings({ workDaysPerWeek: 5, restDay: 6 });
const wi5 = S.weekInfo(CURRENT);
check('工作日数 / 休息日可配置：5 天 -> 基准 40h / 上限 55h',
  cfgCustom.workDaysPerWeek === 5 && cfgCustom.restDay === 6 && wi5.base === 40 && wi5.max === 55 && wi5.workdays.length === 5,
  wi5.base + '/' + wi5.max);
fresh();

console.log('\n[8] 某天已满：先换到本周其他工作日，而不是直接顺延下周');
fresh();
const wd8 = S.buildWorkdays(CURRENT, S.getConfig());
const fullDay = wd8[0];
S.createTask(E.makeTempDraft('满日任务', 11, fullDay), CURRENT, '测试');
S.createTasks(wd8.slice(1).map((day, i) => E.makeTempDraft('基准已满 ' + i, 8, day)), CURRENT, '测试');

const pick = S.chooseDay(CURRENT, 2, fullDay);
check('目标日已满 11h 时换到本周另一工作日',
  pick.ok && pick.day && pick.day !== fullDay && U.weekKeyOfDate(pick.day) === CURRENT,
  JSON.stringify(pick));
check('其他日的基准已满，落点标记占用加班 2h', pick.overtime === 2, JSON.stringify(pick));

fresh();
const fullDay2 = S.buildWorkdays(CURRENT, S.getConfig())[0];
const baseFree = S.buildWorkdays(CURRENT, S.getConfig())[1];
S.createTask(E.makeTempDraft('满日任务', 11, fullDay2), CURRENT, '测试');
S.createTasks(S.buildWorkdays(CURRENT, S.getConfig()).slice(2).map((day, i) => E.makeTempDraft('基准已满 ' + i, 8, day)), CURRENT, '测试');
const pick2 = S.chooseDay(CURRENT, 2, fullDay2);
check('优先落到仍有基准余额的那一天（不占加班）',
  pick2.ok && pick2.day === baseFree && pick2.overtime === 0, JSON.stringify(pick2));

const draftMove = E.makeTempDraft('临时插单', 2, fullDay);
const sugg = E.tradeoff(draftMove, CURRENT, S.getState().tasks, S.getCapacity(CURRENT), NEXT, S.getCapacity(NEXT));
check('取舍首选项是「挪到本周某天」',
  sugg.options[0] && sugg.options[0].action === 'moveInWeek' && U.weekKeyOfDate(sugg.options[0].day) === CURRENT,
  JSON.stringify(sugg.options.map((o) => o.action)));
check('换天方案写清后果（加班/基准、时段）',
  /占用加班 2h|在基准内/.test(sugg.options[0].label + sugg.options[0].detail), sugg.options[0].label);
check('本周整体有余额时，不会说成「本周还差」',
  sugg.options.filter((o) => o.action === 'next').every((o) => /本周整体还剩/.test(o.detail)),
  JSON.stringify(sugg.options.filter((o) => o.action === 'next')));

console.log('\n[9] 旧存档（20h 单一容量）迁移');
const legacySave = {
  version: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  tasks: [
    { id: 't_old1', title: '旧任务一', deliverable: '旧交付物', estimate: 10, status: 'todo', weekStart: CURRENT, criteria: [{ text: '完成' }] },
    { id: 't_old2', title: '旧任务二', deliverable: '旧交付物', estimate: 10, status: 'doing', weekStart: CURRENT, criteria: [{ text: '完成' }] }
  ],
  chat: [],
  weeks: { [CURRENT]: { capacity: 20 } },
  settings: { useOnline: false, defaultCapacity: 20 }
};
global.localStorage.setItem(S.KEY, JSON.stringify(legacySave));
const migrated = S.load();
check('旧存档升级后 version = 2', migrated.version === 2, String(migrated.version));
check('旧单一周容量字段已移除', !('capacity' in (migrated.weeks[CURRENT] || {})), JSON.stringify(migrated.weeks[CURRENT]));
const migCfg = S.getConfig();
check('旧设置按新默认值补全（6 / 8 / 3 / 周日）',
  migCfg.workDaysPerWeek === 6 && migCfg.dayBaseHours === 8 && migCfg.dayOvertimeHours === 3 && migCfg.restDay === 0,
  JSON.stringify(migCfg));
const migInfo = S.weekInfo(CURRENT);
check('迁移后按新模型计算容量：基准 48h / 上限 66h',
  migInfo.base === 48 && migInfo.max === 66 && migInfo.legacy === false, migInfo.base + '/' + migInfo.max);
check('迁移后已排 20h，剩余不为负',
  migInfo.used === 20 && migInfo.remaining === 46 && migInfo.remainingBase === 28 && migInfo.remainingOvertime === 18,
  JSON.stringify(migInfo));
check('迁移后旧任务仍保留，日期待定',
  migrated.tasks.length === 2 && migrated.tasks.every((t) => t.weekStart === CURRENT && !t.scheduledDay),
  JSON.stringify(migrated.tasks.map((t) => ({ w: t.weekStart, d: t.scheduledDay }))));

console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
process.exit(failed ? 1 : 0);
