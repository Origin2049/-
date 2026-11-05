/* 本地知识库 / 混合检索 / 单次追问 / 合规与弹性排期 */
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
const { util: U, store: S, planner: P } = global.PWB;
let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}
function strictDeps(plan) {
  const byId = {};
  plan.drafts.forEach((d) => { byId[d.workflowId] = d; });
  return plan.drafts.every((d) => (d.dependsOn || []).every((id) => {
    const dep = byId[id];
    if (!dep) return true;
    return d.delivery ? dep.scheduledDay < d.scheduledDay : dep.scheduledDay <= d.scheduledDay;
  }));
}

(async () => {
  console.log('\n[0] 知识库接口');
  const K = global.PWB.knowledge;
  check('本地知识库接口存在', !!K && typeof K.upsert === 'function' && typeof K.recommendSync === 'function');
  if (!K || typeof K.upsert !== 'function') {
    console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
    process.exit(1);
  }

  console.log('\n[0.1] 知识库界面接线');
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'outputs', 'index.html'), 'utf8');
  const appSource = fs.readFileSync(path.join(OUTPUT, 'app.js'), 'utf8');
  const detailSource = fs.readFileSync(path.join(OUTPUT, 'ui-detail.js'), 'utf8');
  const uiSource = fs.readFileSync(path.join(OUTPUT, 'ui.js'), 'utf8');
  check('知识库导航、页面与视图脚本已接入', /data-route="knowledge"/.test(indexHtml) && /id="page-knowledge"/.test(indexHtml) && /js\/ui-knowledge\.js/.test(indexHtml));
  check('应用初始化知识正文并支持知识库路由', /knowledge\.init\(\)/.test(appSource) && /'knowledge'/.test(appSource));
  check('任务详情展示参考知识与合规提示', /renderKnowledgeAdvice/.test(detailSource));
  check('节奏选项标明发布日与工时占用', /发布：/.test(uiSource) && /summary\.total/.test(uiSource));

  console.log('\n[1] 上传规范与类型追问');
  const badUpload = await K.upload({ name: '规范.pdf', text: '口播时长 ≤60s' });
  check('PDF 明确提示暂不支持并引导转 txt', badUpload.ok === false && /粘贴|转 txt/.test(badUpload.error || ''), badUpload.error || '');
  const rule = await K.upsert({
    title: '知识口播发布规范', type: 'rule', domain: 'video', subtype: '知识口播',
    keywords: ['口播', '封面', '时长'], text: '口播时长 ≤60s\n封面必须含标题字',
    source: { kind: 'upload', label: '规则.txt' }
  });
  check('规范正文写入 IndexedDB 读取接口', rule.ok && (await K.getBody(rule.entry.id)).includes('口播时长 ≤60s'));
  const clarify = P.breakdown('本周发两条短视频', {}, {});
  check('未指定类型时先问一个问题', clarify.type === 'clarify' && clarify.question && clarify.options.length >= 3 && clarify.options.length <= 6, JSON.stringify(clarify));
  check('追问不出现目标/验收标准/检查节点', !/你的目标是什么|完成标准是什么|检查节点/.test(JSON.stringify(clarify)));
  check('追问提供知识口播与可跳过默认值', clarify.options.some((x) => x.value === '知识口播') && clarify.defaultValue === '通用口播');

  console.log('\n[2] 同类型推荐与合规位置');
  await K.upsert({
    title: '历史知识口播脚本', type: 'case', domain: 'video', subtype: '知识口播',
    keywords: ['脚本结构', '知识分享'], text: '知识口播：先抛问题，再给三个结论，最后行动建议。时长 55 秒。',
    source: { kind: 'edit', label: '在线编辑' }
  });
  await K.upsert({
    title: '历史剧情测评脚本', type: 'case', domain: 'video', subtype: '剧情测评',
    keywords: ['剧情', '测评'], text: '剧情测评：角色冲突、连续反转和产品体验。时长 80 秒。',
    source: { kind: 'edit', label: '在线编辑' }
  });
  const ruleWiki = await K.digest([rule.entry.id]);
  await K.setStatus(ruleWiki.entry.id, 'confirmed');
  const plan = P.breakdown('下周发两条短视频', { videoType: '知识口播', clarified: true }, {});
  check('只推荐知识口播条目且带分数与理由', plan.references.length > 0 && plan.references.length <= 3 && plan.references.every((x) => x.entry.subtype === '知识口播' && x.score >= 0 && x.reason), JSON.stringify(plan.references));
  check('剧情测评没有混入推荐', !plan.references.some((x) => x.entry.title.includes('剧情测评')));
  check('同类型历史知识口播脚本必须进入推荐', plan.references.some((x) => x.entry.title === '历史知识口播脚本'), JSON.stringify(plan.references.map((x) => ({ title: x.entry.title, similarity: x.similarity, score: x.score }))));
  check('合规提示包含具体子任务/清单位置与规范依据', plan.compliance.length > 0 && plan.compliance.every((x) => x.location && x.ruleTitle && x.message), JSON.stringify(plan.compliance));
  check('包含口播时长规范的位置提示', plan.compliance.some((x) => /60s|60 秒/.test(x.message) && /剪辑|脚本|成片/.test(x.location)), JSON.stringify(plan.compliance));

  console.log('\n[3] 三种弹性节奏');
  check('紧凑/标准/宽裕三种方案都生成', plan.variants.length === 3 && ['compact', 'standard', 'relaxed'].every((id) => plan.variants.some((v) => v.id === id)), plan.variants.map((v) => v.id).join(','));
  const releases = plan.drafts.filter((d) => /发布第/.test(d.title));
  check('两条发布不同日期且严格晚于对应剪辑', releases.length === 2 && releases[0].scheduledDay !== releases[1].scheduledDay && strictDeps(plan), releases.map((x) => `${x.title}:${x.scheduledDay}`).join(' / '));
  check('三种节奏都满足容量与依赖约束', plan.variants.every((v) => v.summary.ok && strictDeps(v) && Object.values(v.summary.byDay).every((h) => h <= 11)), plan.variants.map((v) => `${v.id}:${v.summary.issues.join('|')}`).join(' / '));

  console.log('\n[4] 任务归档、检索与停用删除');
  const created = S.createTasks(plan.drafts, U.nextWeekKey(), '知识库归档测试');
  const publishOne = created.tasks.find((t) => t.workflowId === 'publish-1');
  const publishTwo = created.tasks.find((t) => t.workflowId === 'publish-2');
  const sameDay = S.scheduleTask(publishTwo.id, { scheduledDay: publishOne.scheduledDay, weekStart: U.nextWeekKey(), estimate: publishTwo.estimate });
  check('同一父计划两条发布改到同一天会被拒绝', !sameDay.ok && sameDay.code === 'publish_gap', JSON.stringify(sameDay));
  const editTwo = created.tasks.find((t) => t.workflowId === 'edit-2');
  const inverted = S.scheduleTask(publishTwo.id, { scheduledDay: editTwo.scheduledDay, weekStart: U.nextWeekKey(), estimate: publishTwo.estimate });
  check('手动改期不允许发布早于或等于对应剪辑日期', !inverted.ok && inverted.code === 'dependency', JSON.stringify(inverted));
  const sunday = U.toISODate(U.addDays(U.parseISODate(U.nextWeekKey()), 6));
  const weekend = S.scheduleTask(publishTwo.id, { scheduledDay: sunday, weekStart: U.nextWeekKey(), estimate: publishTwo.estimate, note: '指定周日发布' });
  check('发布任务允许用户指定周日且仍晚于剪辑', weekend.ok && U.parseISODate(S.getTask(publishTwo.id).scheduledDay).getDay() === 0, JSON.stringify(weekend));
  const task = created.tasks.find((t) => t.title.includes('脚本')) || created.tasks[0];
  S.transition(task.id, 'doing', '开始');
  const sub = S.submitTask(task.id, {
    content: '知识口播脚本：先提问，再给出三个结论，最后行动建议。', link: 'https://example.test/script-1',
    selfEval: '脚本已完成', checkedCriteria: task.criteria.map((c) => c.id), files: ['知识口播终稿.txt']
  });
  const archived = await K.archiveTask(task, sub.submission);
  check('完成成果归档到知识库并标记任务来源', archived.ok && archived.entry.source.kind === 'task' && archived.entry.source.taskId === task.id && archived.entry.type === 'case', JSON.stringify(archived.entry && archived.entry.source));
  const archivedBody = await K.getBody(archived.entry.id);
  check('归档正文保留成果链接与上传附件名', archivedBody.includes('https://example.test/script-1') && archivedBody.includes('知识口播终稿.txt'), archivedBody);
  const found = K.recommendSync({ text: '知识口播脚本 三个结论', domain: 'video', subtype: '知识口播' });
  check('下次同类型任务能检索到归档成果', found.some((x) => x.entry.id === archived.entry.id), JSON.stringify(found.map((x) => x.entry.title)));
  const unrelated = await K.upsert({
    title: '烘焙温度记录', type: 'practice', domain: 'video', subtype: '知识口播',
    keywords: ['烤箱'], text: '烤箱预热二百二十度，面糊烘烤三十五分钟。'
  });
  const enabledBefore = K.list({ enabledOnly: true });
  for (const entry of enabledBefore) {
    if (entry.id !== unrelated.entry.id) await K.toggle(entry.id, false);
  }
  const unrelatedFound = K.recommendSync({ text: '知识口播脚本 三个结论', domain: 'video', subtype: '知识口播' });
  check('同领域同类型但文本不相关的条目也不推荐', !unrelatedFound.some((x) => x.entry.id === unrelated.entry.id), JSON.stringify(unrelatedFound.map((x) => ({ title: x.entry.title, similarity: x.similarity, score: x.score }))));
  for (const entry of enabledBefore) {
    if (entry.id !== unrelated.entry.id) await K.toggle(entry.id, true);
  }
  await K.remove(unrelated.entry.id);
  await K.toggle(ruleWiki.entry.id, false);
  const disabledPlan = P.breakdown('本周发两条短视频', { videoType: '知识口播', clarified: true }, {});
  check('停用规范后不再产生该规范的合规提示', !disabledPlan.compliance.some((x) => x.ruleId === rule.entry.id));
  await K.remove(archived.entry.id);
  const afterDelete = K.recommendSync({ text: '知识口播脚本 三个结论', domain: 'video', subtype: '知识口播' });
  check('删除条目后推荐里不再出现', !afterDelete.some((x) => x.entry.id === archived.entry.id));
  check('容量统计提供条目与正文占用提示', typeof K.usage().bodyBytes === 'number' && typeof K.usage().warning === 'boolean');

  console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
