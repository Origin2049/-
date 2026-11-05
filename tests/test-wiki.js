/* 三层知识目录、wiki 消化、状态门控、冲突与周批量学习 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', 'outputs', 'js');
const mem = {};
global.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
  clear: () => { Object.keys(mem).forEach((k) => delete mem[k]); }
};
const idb = {};
global.indexedDB = {
  open() {
    const req = {};
    setTimeout(() => {
      req.result = {
        objectStoreNames: { contains: () => true },
        transaction() {
          const tx = {};
          tx.objectStore = () => ({
            put(row) { idb[row.id] = row; },
            get() { const r = {}; setTimeout(() => { r.result = idb[arguments[0]] || null; if (r.onsuccess) r.onsuccess(); }, 0); return r; },
            delete(id) { delete idb[id]; },
            getAll() { const r = {}; setTimeout(() => { r.result = Object.values(idb); if (r.onsuccess) r.onsuccess(); }, 0); return r; }
          });
          setTimeout(() => { if (tx.oncomplete) tx.oncomplete(); }, 0);
          return tx;
        }
      };
      if (req.onsuccess) req.onsuccess();
    }, 0);
    return req;
  }
};
['util.js', 'timing.js', 'store.js', 'knowledge.js', 'planner.js'].forEach((f) => {
  require('vm').runInThisContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), { filename: f });
});
const { util: U, store: S, knowledge: K, planner: P } = global.PWB;
let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}
(async () => {
  console.log('\n[1] 旧平面数据迁移与三层目录');
  localStorage.setItem('pwb.knowledge.v1', JSON.stringify([{
    id: 'legacy', bodyKey: 'body:legacy', title: '旧规范', type: 'rule', domain: 'video', subtype: '知识口播',
    keywords: [], preview: '口播 ≤60s', bytes: 20, enabled: true, rules: [], source: { kind: 'upload', label: 'old.txt' }, createdAt: '2026-01-01', updatedAt: '2026-01-01'
  }]));
  await K.init();
  check('旧条目不丢失并自动进入收件箱', K.list().length === 1 && K.list()[0].layer === 'inbox' && K.list()[0].title === '旧规范');
  check('迁移报告说明数量，三类根目录可见', K.migrationReport().migrated === 1 && ['inbox', 'wiki', 'archive'].every((layer) => K.folders().some((f) => f.layer === layer && !f.parentId)));
  localStorage.clear(); Object.keys(idb).forEach((k) => delete idb[k]); await K.init();

  console.log('\n[2] 两份资料生成主题 wiki 与引用回溯');
  const a = await K.upload({ name: '口播规范.txt', text: '知识口播时长 ≤60s。\n封面必须含标题字。\n先给结论，再解释原因。', domain: 'video', subtype: '知识口播', type: 'rule' });
  const b = await K.upload({ name: '口播技巧.txt', text: '知识口播开头先抛问题。\n每条只表达一个核心观点。\n结尾保留行动引导。', domain: 'video', subtype: '知识口播', type: 'practice' });
  check('导入原件只读且保留来源与导入时间', a.entry.layer === 'inbox' && a.entry.readOnly && a.entry.source.kind === 'upload' && !!a.entry.importedAt);
  const wiki = await K.digest([a.entry.id, b.entry.id]);
  check('本地整理生成主题条目而非复制原文', wiki.ok && wiki.entry.layer === 'wiki' && wiki.entry.status === 'draft' && wiki.entry.mode === 'local' && wiki.entry.summary && wiki.entry.points.length >= 3 && wiki.entry.text !== (await K.getBody(a.entry.id)));
  check('wiki 有适用范围和双来源引用', wiki.entry.scope && wiki.entry.citations.length === 2 && wiki.entry.citations.every((c) => c.start >= 0 && c.end > c.start));
  const citation = await K.getCitation(wiki.entry.citations[0]);
  const sourceBody = await K.getBody(citation.sourceId);
  check('引用按 sourceId + 字符区间定位原片段', citation.entry.id === citation.sourceId && citation.snippet === sourceBody.slice(citation.start, citation.end));

  console.log('\n[3] 状态门控与分层推荐');
  let plan = P.breakdown('下周发两条75秒短视频', { videoType: '知识口播', clarified: true }, {});
  check('draft 只检索不参与合规判定', plan.compliance.length === 0 && plan.references.some((r) => r.entry.id === wiki.entry.id));
  await K.setStatus(wiki.entry.id, 'pending');
  plan = P.breakdown('下周发两条75秒短视频', { videoType: '知识口播', clarified: true }, {});
  check('待确认仍不参与合规，推荐明确标记状态', plan.compliance.length === 0 && plan.references.find((r) => r.entry.id === wiki.entry.id).statusLabel === '待确认');
  await K.setStatus(wiki.entry.id, 'confirmed');
  plan = P.breakdown('下周发两条75秒短视频', { videoType: '知识口播', clarified: true }, {});
  check('已确认 wiki 才参与合规并带引用来源', plan.compliance.some((x) => x.sourceId === wiki.entry.id) && plan.references.find((r) => r.entry.id === wiki.entry.id).citationSources.length === 2);

  console.log('\n[4] 冲突裁决不覆盖与合并建议');
  const conflicting = await K.upload({ name: '新规范.txt', text: '知识口播时长 ≤75s。\n封面必须含标题字。', domain: 'video', subtype: '知识口播', type: 'rule' });
  const oldTitle = K.list().find((e) => e.id === wiki.entry.id).title;
  const conflict = await K.digest([conflicting.entry.id]);
  check('矛盾进入待裁决且不静默覆盖旧条目', conflict.ok && conflict.conflict && K.conflicts().length === 1 && K.list().find((e) => e.id === wiki.entry.id).title === oldTitle);
  const resolved = await K.resolveConflict(conflict.conflict.id, 'adopt');
  check('采用新资料后仅生成待确认条目，旧条目被明确停用', resolved.ok && resolved.entry.status === 'pending' && !K.list().find((e) => e.id === wiki.entry.id).enabled);
  await K.setStatus(resolved.entry.id, 'confirmed');
  plan = P.breakdown('下周发两条75秒短视频', { videoType: '知识口播', clarified: true }, {});
  check('裁决并确认后新规生效', plan.compliance.some((x) => x.sourceId === resolved.entry.id && x.severity === 'pass'));
  const similar = await K.upsert({ title: '知识口播补充技巧', type: 'practice', domain: 'video', subtype: '知识口播', layer: 'wiki', status: 'draft', text: '知识口播开头先抛问题，每条只表达一个核心观点。' });
  const suggestions = K.mergeSuggestions(resolved.entry.id);
  check('相似条目只建议合并且显示分数与差异', suggestions.length > 0 && suggestions[0].score > 0 && Array.isArray(suggestions[0].differences));
  if (suggestions.length) {
    const merged = await K.merge(resolved.entry.id, suggestions[0].targetId);
    check('用户执行合并后汇总引用并回到待确认', merged.ok && merged.entry.status === 'pending' && merged.entry.citations.length >= 1);
  } else check('用户执行合并后汇总引用并回到待确认', false, '没有合并建议');

  console.log('\n[5] 文件夹、归档去重与周批量学习');
  const folder = K.addFolder('品牌项目', 'wiki').folder;
  const renamed = K.renameFolder(folder.id, '品牌 A');
  K.move(resolved.entry.id, folder.id);
  check('自建文件夹可重命名、移动并更新树计数', renamed.ok && K.folders().find((f) => f.id === folder.id).name === '品牌 A' && K.list({ folderId: folder.id }).length === 1 && K.folders().find((f) => f.id === folder.id).count === 1);
  const task = { id: 'task-a', title: '剪辑第 1 条视频', parentTitle: '下周两条短视频', domain: 'video', videoType: '知识口播', estimate: 2.5, status: 'done', submissions: [], reviews: [], history: [] };
  const submission = { content: '60s 成片，字幕和封面标题字齐全。', link: 'https://example.com/a', files: [] };
  const archived1 = await K.archiveTask(task, submission);
  const archived2 = await K.archiveTask(task, submission);
  check('任务归档进入领域/子类型文件夹且重复归档去重', archived1.ok && archived1.entry.layer === 'archive' && K.list().filter((e) => e.layer === 'archive').length === 1 && archived2.entry.id === archived1.entry.id && K.folders().some((f) => f.domain === 'video' && f.subtype === '知识口播'));
  check('阈值未达到时不生成主题页', K.learningStatus('video', '知识口播').pending === 1 && !K.digestArchive('video', '知识口播').ok);
  const task2 = Object.assign({}, task, { id: 'task-b', title: '剪辑第 2 条视频' });
  await K.archiveTask(task2, { content: '55s 成片，字幕完整，已复检。', link: 'https://example.com/b', files: [] });
  const weekly = await K.digestArchive('video', '知识口播');
  check('同周同类达到阈值才批量提炼', weekly.ok && weekly.entry.layer === 'wiki' && weekly.entry.sourceWeek === U.currentWeekKey() && weekly.entry.citations.length === 2, JSON.stringify(weekly));

  console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
