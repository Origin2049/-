/* 领域工作流拆解器验收：数量复制 / 依赖 / 按天排程 / 模板覆盖 */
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
['util.js', 'timing.js', 'store.js', 'planner.js', 'engine.js', 'ai.js'].forEach((f) => {
  require('vm').runInThisContext(fs.readFileSync(path.join(OUTPUT, f), 'utf8'), { filename: f });
});
const { util: U, store: S, planner: P, engine: E } = global.PWB;
let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}

console.log('\n[0] 新拆解接口');
check('领域工作流模板库接口存在', !!P && typeof P.breakdown === 'function');
check('一句短视频工作直接进入拆解而非帮助', E.understand('下周要发两条短视频', S.getState()).type === 'breakdown', E.understand('下周要发两条短视频', S.getState()).type);
check('一句首页设计直接进入拆解而非帮助', E.understand('这周三前做完一版产品首页设计', S.getState()).type === 'breakdown', E.understand('这周三前做完一版产品首页设计', S.getState()).type);
if (!P || typeof P.breakdown !== 'function') {
  console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
  process.exit(1);
}

function datesValid(plan, weekKey) {
  return plan.drafts.every((d) => d.scheduledDay && U.parseISODate(d.scheduledDay) && U.weekKeyOfDate(d.scheduledDay) === weekKey);
}
function dailyMax(plan) {
  const byDay = {};
  plan.drafts.forEach((d) => { byDay[d.scheduledDay] = (byDay[d.scheduledDay] || 0) + d.estimate; });
  return Math.max.apply(null, Object.values(byDay).concat([0]));
}
function dependenciesValid(plan) {
  const byId = {};
  plan.drafts.forEach((d) => { byId[d.workflowId] = d; });
  return plan.drafts.every((d) => (d.dependsOn || []).every((id) => {
    const dep = byId[id];
    return dep && (d.delivery ? dep.scheduledDay < d.scheduledDay : dep.scheduledDay <= d.scheduledDay);
  }));
}

console.log('\n[1] 下周要发两条短视频');
const video = P.breakdown('下周要发两条短视频', { videoType: '知识口播', clarified: true }, {});
console.log(JSON.stringify({ count: video.drafts.length, total: video.total, drafts: video.drafts.map((d) => ({ title: d.title, day: d.scheduledDay, hours: d.estimate, dependsOn: d.dependsOn })) }, null, 2));
check('至少 6 项且包含拍摄 / 剪辑 / 发布', video.drafts.length >= 6 && ['拍摄', '剪辑', '发布'].every((x) => video.drafts.some((d) => d.title.includes(x))));
check('两条视频各自有剪辑任务', video.drafts.filter((d) => /剪辑第\s*[12]\s*条/.test(d.title)).length === 2, video.drafts.map((d) => d.title).join(' / '));
check('两条视频各自有发布任务', video.drafts.filter((d) => /发布第\s*[12]\s*条/.test(d.title)).length === 2, video.drafts.map((d) => d.title).join(' / '));
check('全部落在下周合法日期并允许周末发布', datesValid(video, U.nextWeekKey()));
check('总工时 8–20h 且不超单日 11h', video.total >= 8 && video.total <= 20 && dailyMax(video) <= 11, `total=${video.total}, maxDay=${dailyMax(video)}`);
check('同一天不存在发布早于对应剪辑的依赖倒置', dependenciesValid(video));
check('汇总含总项数 / 工时 / 天数 / 最重的一天', video.summary && video.summary.count === video.drafts.length && video.summary.total === video.total && video.summary.days >= 1 && video.summary.busiestDay && video.summary.busiestHours > 0);
const createdVideo = S.createTasks(video.drafts, U.nextWeekKey(), '短视频工作流验收');
check('确认后按对应日期落库且容量正确', createdVideo.ok && createdVideo.tasks.every((t) => U.weekKeyOfDate(t.scheduledDay) === U.nextWeekKey()) && S.weekInfo(U.nextWeekKey()).used === video.total, createdVideo.error || '');

console.log('\n[2] 下周写一份竞品分析报告');
const report = P.breakdown('下周写一份竞品分析报告', {}, {});
check('报告拆成至少 3 步并有明确写作/分析动作', report.drafts.length >= 3 && report.drafts.some((d) => /分析|竞品/.test(d.title)) && report.drafts.some((d) => /写|报告|终稿/.test(d.title)));
check('报告有交付节点且日期在下周', report.drafts.some((d) => d.delivery) && datesValid(report, U.nextWeekKey()));
check('报告依赖顺序合法且单日不超限', dependenciesValid(report) && dailyMax(report) <= 11);

console.log('\n[3] 下周六前做完一版产品首页设计');
const design = P.breakdown('下周六前做完一版产品首页设计', {}, {});
check('首页设计拆成至少 3 步并有交付节点', design.drafts.length >= 3 && design.drafts.some((d) => d.delivery));
check('设计步骤包含结构/视觉/交付动作', design.drafts.some((d) => /结构|框架|线框|需求/.test(d.title)) && design.drafts.some((d) => /视觉|设计|页面/.test(d.title)) && design.drafts.some((d) => /交付|标注|定稿/.test(d.title)), design.drafts.map((d) => d.title).join(' / '));
check('设计全部排在下周周六前且日期合法', datesValid(design, U.nextWeekKey()) && design.drafts.every((d) => U.parseISODate(d.scheduledDay).getDay() <= 6 && d.scheduledDay >= U.todayISO()), design.drafts.map((d) => d.scheduledDay).join(','));
check('设计依赖顺序合法且单日不超限', dependenciesValid(design) && dailyMax(design) <= 11);

console.log('\n[4] 模板覆盖、数量缩放与知识库接口');
check('至少覆盖短视频/长文/演示/设计/代码/课程/活动/销售/通用', ['video', 'longform', 'deck', 'design', 'code', 'course', 'event', 'sales', 'generic'].every((k) => P.templates[k]));
const posts = P.breakdown('下周发布三篇推文', { videoType: '通用口播', clarified: true }, {});
check('三篇推文按数量复制发布类步骤', posts.drafts.filter((d) => /发布第\s*[123]\s*篇/.test(d.title)).length === 3, posts.drafts.map((d) => d.title).join(' / '));
const oneVideo = P.breakdown('下周发一条短视频', { videoType: '知识口播', clarified: true }, {});
check('数量从 1 到 3 时总工时随之缩放', posts.total > 0 && video.total > oneVideo.total, `one=${oneVideo.total}, two=${video.total}`);
check('knowledge 默认空实现且允许注入上下文对象', !!P.breakdown('下周发一条短视频', { videoType: '知识口播', clarified: true }, {}).knowledge && Object.keys(P.breakdown('下周发一条短视频', { videoType: '知识口播', clarified: true }, {}).knowledge).length === 0 && !!P.breakdown('下周发一条短视频', { videoType: '知识口播', clarified: true }, { habits: {} }).knowledge.habits);

console.log('\n[5] 改期重算必须计入当天已有任务');
S.reset();
const occupiedDay = S.buildWorkdays(U.nextWeekKey(), S.getConfig())[0];
const occupied = S.createTask(E.makeTempDraft('已有工作 8h', 8, occupiedDay), U.nextWeekKey(), '容量边界');
const constrained = P.breakdown('下周要发两条短视频', { videoType: '知识口播', clarified: true }, {});
constrained.drafts[1].scheduledDay = occupiedDay;
const constrainedSummary = P.summarize(constrained.drafts, U.nextWeekKey());
check('已有 8h 时同日再放脚本与拍摄会判定超单日上限', occupied.ok && constrainedSummary.ok === false && constrainedSummary.issues.some((x) => x.includes('超单日上限')), JSON.stringify(constrainedSummary.issues));

console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
process.exit(failed ? 1 : 0);
