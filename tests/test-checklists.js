/* 父计划 → 子任务 → 检查清单：结构、领域物料与勾选留痕 */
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

console.log('\n[1] 两条短视频：具体任务与拍摄物料');
const plan = P.breakdown('下周我要发两条短视频', { videoType: '知识口播', clarified: true }, {});
check('没有明确交付物/准备资料/推进/沟通协调等空壳任务名', plan.drafts.every((d) => !/(明确交付物|准备资料|推进事项|沟通协调)/.test(d.title)), plan.drafts.map((d) => d.title).join(' / '));
const shoot = plan.drafts.find((d) => d.title.includes('拍摄')) || { checklist: [] };
check('拍摄准备清单至少 5 条', Array.isArray(shoot.checklist) && shoot.checklist.length >= 5, String((shoot.checklist || []).length));
const shootText = (shoot.checklist || []).map((x) => x.title + ' ' + x.standard).join(' | ');
check('清单包含脚本、设备、服装与场景物料', /脚本/.test(shootText) && /设备|麦克风|补光灯|三脚架/.test(shootText) && /服装|妆造/.test(shootText) && /场地|背景|光线/.test(shootText), shootText);
check('每条清单都有判定标准', (shoot.checklist || []).length > 0 && shoot.checklist.every((x) => x.title && x.standard), shootText);
check('所有子任务都指向同一个父计划 id 与名称', plan.parentId && plan.parentTitle && plan.drafts.every((d) => d.parentId === plan.parentId && d.parentTitle === plan.parentTitle), `${plan.parentId} / ${plan.parentTitle}`);
check('每个子任务都有至少 3 条清单', plan.drafts.every((d) => Array.isArray(d.checklist) && d.checklist.length >= 3), plan.drafts.map((d) => `${d.title}:${(d.checklist || []).length}`).join(' / '));

console.log('\n[2] 产品首页设计：准备清单不是空泛参考');
const design = P.breakdown('这周三前做完一版产品首页设计', {}, {});
const designText = design.drafts.map((d) => (d.checklist || []).map((x) => x.title + ' ' + x.standard).join(' | ')).join(' | ');
check('设计清单包含参考竞品、素材/图片、字体与色板、文案梳理', /竞品/.test(designText) && /素材|图片/.test(designText) && /字体|色板/.test(designText) && /文案/.test(designText), designText);

console.log('\n[3] 勾选、进度与留痕');
const created = S.createTasks(plan.drafts, U.nextWeekKey(), '三层清单验收');
check('父计划任务按原结构落库', created.ok && created.tasks.every((t) => t.parentId === plan.parentId && Array.isArray(t.checklist)), created.error || '');
const createdShoot = created.ok ? created.tasks.find((t) => t.title.includes('拍摄')) : null;
check('清单勾选接口存在', typeof S.toggleChecklist === 'function');
if (createdShoot && typeof S.toggleChecklist === 'function') {
  const first = createdShoot.checklist[0];
  const toggled = S.toggleChecklist(createdShoot.id, first.id, true);
  const after = S.getTask(createdShoot.id);
  check('勾选后清单进度与完成时间正确', toggled.ok && after.checklist[0].done && after.checklist[0].doneAt, JSON.stringify(toggled));
  check('勾选动作写入任务历史', after.history.some((h) => h.note && h.note.includes(first.title)), first.title);
  const review = E.review(after, { content: '只有简单记录', link: '', files: [], selfEval: '', checkedCriteria: [] });
  check('清单完成只作辅助说明，不替代成果证据', review.verdict === 'fail' && /清单/.test(review.reason), review.reason);
}

console.log('\n[4] 通用兜底也不能退化为空壳');
const generic = P.breakdown('本周整理一次季度资料', {}, {});
check('通用模板每个子任务至少 3 条清单', generic.drafts.every((d) => (d.checklist || []).length >= 3), generic.drafts.map((d) => `${d.title}:${(d.checklist || []).length}`).join(' / '));

console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
process.exit(failed ? 1 : 0);
