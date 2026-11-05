/* 可判定规范：六类规则、自然语言解析、计划/提交校验与 block/warn */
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
['util.js', 'timing.js', 'store.js', 'knowledge.js', 'planner.js', 'engine.js', 'ai.js'].forEach((f) => {
  require('vm').runInThisContext(fs.readFileSync(path.join(OUTPUT, f), 'utf8'), { filename: f });
});
const { util: U, store: S, knowledge: K, engine: E } = global.PWB;
let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}
function resetKnowledge() { localStorage.removeItem('pwb.knowledge.v1'); }
async function addRule(title, kind, params, severity) {
  const result = await K.upsert({
    title, type: 'rule', domain: 'video', subtype: '知识口播', text: '结构化规则',
    layer: 'wiki', status: 'confirmed', ruleKind: kind, ruleParams: params, severity: severity || 'warn'
  });
  return result.entry;
}
const task = { id: 'task-video', title: '剪辑第 1 条视频', domain: 'video', videoType: '知识口播', references: [], criteria: [], checklist: [] };
function submission(content) { return { content, link: '', files: [], selfEval: '完成', checkedCriteria: [] }; }
function violations(results, kind) { return results.filter((x) => x.kind === kind && x.severity !== 'pass'); }

(async () => {
  console.log('\n[1] 规则结构与 duration_max');
  const duration = await addRule('口播时长规范', 'duration_max', { seconds: 60 }, 'block');
  const durationRule = (duration.rules || [])[0];
  check('结构化规则保存 kind/scope/params/severity/sourceId', !!durationRule && durationRule.kind === 'duration_max' && !!durationRule.scope && durationRule.params.seconds === 60 && durationRule.severity === 'block' && durationRule.sourceId === duration.id, JSON.stringify(durationRule || {}));
  const durationHit = violations(K.submissionCompliance(task, submission('成片时长 75 秒，已导出。')), 'duration_max');
  check('duration_max 命中时带实际值、阈值、位置与 block', durationHit.length === 1 && durationHit[0].actual === 75 && durationHit[0].expected === 60 && durationHit[0].severity === 'block' && /成果第 1 段/.test(durationHit[0].location), JSON.stringify(durationHit));
  check('duration_max 不超标时不产生违规', violations(K.submissionCompliance(task, submission('成片时长 50 秒，已导出。')), 'duration_max').length === 0);
  const planDuration = K.checkPlan([{ workflowId: 'edit-1', title: '剪辑第 1 条视频', deliverable: '75 秒成片', checklist: [{ title: '导出成片', standard: '75 秒' }] }], { domain: 'video', subtype: '知识口播', durationSeconds: 75 });
  check('计划生成同样识别 75s 超 60s', violations(planDuration, 'duration_max').some((x) => x.actual === 75 && x.expected === 60 && x.severity === 'block'), JSON.stringify(planDuration));

  console.log('\n[2] forbidden_terms / required_terms');
  resetKnowledge();
  await addRule('品牌禁用词', 'forbidden_terms', { terms: ['绝对有效', '全网最低'] }, 'block');
  const forbiddenHit = violations(K.submissionCompliance(task, submission('第一段正常。\n第二段宣称绝对有效。')), 'forbidden_terms');
  check('forbidden_terms 定位到成果具体段落', forbiddenHit.length === 1 && forbiddenHit[0].actual === '绝对有效' && /第 2 段/.test(forbiddenHit[0].location) && forbiddenHit[0].severity === 'block', JSON.stringify(forbiddenHit));
  check('forbidden_terms 未命中时不产生违规', violations(K.submissionCompliance(task, submission('客观说明产品参数。')), 'forbidden_terms').length === 0);

  resetKnowledge();
  await addRule('必须交代来源与行动', 'required_terms', { terms: ['数据来源', '行动建议'] }, 'warn');
  const requiredHit = violations(K.submissionCompliance(task, submission('正文包含行动建议，但漏掉另一项。')), 'required_terms');
  check('required_terms 缺少要素时给出实际缺失与 warn', requiredHit.length === 1 && requiredHit[0].actual === '数据来源' && requiredHit[0].severity === 'warn', JSON.stringify(requiredHit));
  check('required_terms 全部出现时不产生违规', violations(K.submissionCompliance(task, submission('数据来源已标注，行动建议已给出。')), 'required_terms').length === 0);

  console.log('\n[3] required_elements / word_count');
  resetKnowledge();
  await addRule('成片组件规范', 'required_elements', { elements: ['封面标题字', '字幕'] }, 'block');
  const elementsHit = violations(K.submissionCompliance(task, submission('只有口播正文，没有说明其他组件。')), 'required_elements');
  check('required_elements 检出缺失封面标题字与字幕', elementsHit.length === 2 && elementsHit.every((x) => x.severity === 'block' && x.expected), JSON.stringify(elementsHit));
  check('required_elements 已说明时不产生违规', violations(K.submissionCompliance(task, submission('封面标题字已核对，字幕无错字。')), 'required_elements').length === 0);
  const coverPlan = K.checkPlan([{ workflowId: 'cover', title: '制作封面', deliverable: '封面', checklist: [{ title: '制作封面终稿', standard: '仅放产品图' }] }], { domain: 'video', subtype: '知识口播' });
  check('计划清单缺少封面标题字时自动判定', violations(coverPlan, 'required_elements').some((x) => x.expected === '封面标题字'), JSON.stringify(coverPlan));

  resetKnowledge();
  await addRule('脚本文案字数', 'word_count', { min: 10, max: 20 }, 'warn');
  const wordHit = violations(K.submissionCompliance(task, submission('太短')), 'word_count');
  check('word_count 低于区间时带实际字数与上下限', wordHit.length === 1 && wordHit[0].actual === 2 && wordHit[0].expected === '10–20 字' && wordHit[0].severity === 'warn', JSON.stringify(wordHit));
  check('word_count 位于区间时不产生违规', violations(K.submissionCompliance(task, submission('一二三四五六七八九十')), 'word_count').length === 0);

  console.log('\n[4] deadline_rule');
  resetKnowledge();
  await addRule('发布前二审', 'deadline_rule', { days: 1, node: '发布', task: '二审' }, 'block');
  const publish = { workflowId: 'publish-1', title: '发布第 1 条视频', deliverable: '发布链接', scheduledDay: '2026-11-13', checklist: [] };
  const lateReview = { workflowId: 'review', title: '完成二审', deliverable: '二审记录', scheduledDay: '2026-11-13', checklist: [] };
  const earlyReview = Object.assign({}, lateReview, { scheduledDay: '2026-11-12' });
  const deadlineHit = violations(K.checkPlan([publish, lateReview], { domain: 'video', subtype: '知识口播' }), 'deadline_rule');
  check('deadline_rule 二审晚于发布前 1 天时阻断', deadlineHit.length === 1 && deadlineHit[0].severity === 'block' && /二审/.test(deadlineHit[0].location) && !!deadlineHit[0].actual && !!deadlineHit[0].expected, JSON.stringify(deadlineHit));
  check('deadline_rule 提前完成时不产生违规', violations(K.checkPlan([publish, earlyReview], { domain: 'video', subtype: '知识口播' }), 'deadline_rule').length === 0);

  console.log('\n[5] 自然语言解析与仅检索');
  resetKnowledge();
  const natural = await K.upsert({
    title: '综合视频规范', type: 'rule', domain: 'video', subtype: '知识口播',
    text: '口播时长 ≤60s\n禁用词：绝对有效、全网最低\n必须出现：数据来源、行动建议\n封面必须含标题字\n字数 100-300 字\n发布前1天完成二审'
  });
  const naturalKinds = (natural.entry.rules || []).map((x) => x.kind).sort().join(',');
  check('自然语言可解析六类结构化规则', naturalKinds === 'deadline_rule,duration_max,forbidden_terms,required_elements,required_terms,word_count', naturalKinds);
  const prose = await K.upsert({ title: '文风建议', type: 'rule', domain: 'video', text: '文风自然，像真实用户聊天，避免生硬。' });
  check('自然语言解析失败明确标记仅检索', prose.entry.autoJudge === false && prose.entry.judgeLabel === '仅检索' && (prose.entry.rules || []).length === 0, JSON.stringify({ autoJudge: prose.entry.autoJudge, judgeLabel: prose.entry.judgeLabel, rules: prose.entry.rules }));
  check('仅检索条目不参与自动判定', K.submissionCompliance(task, submission('任意成果')).every((x) => x.ruleId !== prose.entry.id));
  localStorage.setItem('pwb.knowledge.v1', JSON.stringify([{ id: 'legacy-rule', bodyKey: 'body:legacy-rule', title: '旧时长规范', type: 'rule', domain: 'video', subtype: '知识口播', preview: '口播时长 ≤60s', enabled: true }]));
  await K.init();
  const migrated = K.list().filter((x) => x.id === 'legacy-rule')[0];
  const migratedWiki = await K.digest([migrated.id]);
  await K.setStatus(migratedWiki.entry.id, 'confirmed');
  const migratedActive = K.list().find((x) => x.id === migratedWiki.entry.id);
  check('旧规范迁移到收件箱，消化确认后才可判定', migrated.layer === 'inbox' && migrated.autoJudge === false && migratedActive.autoJudge === true && migratedActive.judgeLabel === '可自动判定' && (migratedActive.rules || []).some((x) => x.kind === 'duration_max'), JSON.stringify(migratedActive || {}));

  console.log('\n[6] block 阻止提交，warn 放行并留痕');
  resetKnowledge();
  await addRule('禁止绝对化承诺', 'forbidden_terms', { terms: ['绝对有效'] }, 'block');
  const created = S.createTask(Object.assign(E.makeTempDraft('视频成果提交', 1, U.todayISO()), { domain: 'video', videoType: '知识口播' }), U.currentWeekKey(), '规则提交测试');
  S.transition(created.task.id, 'doing', '开始');
  const blocked = S.submitTask(created.task.id, submission('这里宣称绝对有效。'));
  check('block 规则阻止提交且任务保持进行中', !blocked.ok && blocked.code === 'compliance_block' && S.getTask(created.task.id).status === 'doing' && S.getTask(created.task.id).submissions.length === 0, JSON.stringify(blocked));
  resetKnowledge();
  await addRule('绝对化表达提醒', 'forbidden_terms', { terms: ['绝对有效'] }, 'warn');
  const warned = S.submitTask(created.task.id, submission('这里宣称绝对有效。'));
  check('warn 规则允许提交并在成果留痕', warned.ok && S.getTask(created.task.id).status === 'review' && (warned.submission.compliance || []).some((x) => x.severity === 'warn'), JSON.stringify(warned));

  console.log('\n[7] 规则界面');
  const knowledgeUi = fs.readFileSync(path.join(OUTPUT, 'ui-knowledge.js'), 'utf8');
  const ui = fs.readFileSync(path.join(OUTPUT, 'ui.js'), 'utf8');
  const style = fs.readFileSync(path.join(OUTPUT, '..', 'assets', 'style.css'), 'utf8');
  check('列表与编辑器展示状态门控和结构化规则参数', /wiki-status|STATUS_LABELS/.test(knowledgeUi) && /ruleKind/.test(knowledgeUi) && /ruleParams/.test(knowledgeUi));
  check('合规结果区分 block 与 warn 样式', /level === 'block'/.test(ui) && /level === 'warn'/.test(ui) && /\.compliance-item\.is-block/.test(style) && /\.compliance-item\.is-warn/.test(style));

  console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
