/* 三层知识目录、wiki 条目、引用回溯与冲突裁决 */
(function (global) {
  'use strict';
  var U = global.PWB.util;
  var K = global.PWB.knowledge;
  var UI = global.PWB.ui = global.PWB.ui || {};
  var esc = UI.esc;
  var TYPE_LABELS = { rule: '规范 / 合规', practice: '技巧 / 最佳实践', case: '案例 / 产出' };
  var LAYER_LABELS = { inbox: '收件箱', wiki: 'AI 知识库', archive: '工作归档' };
  var STATUS_LABELS = { draft: 'draft', pending: '待确认', confirmed: '已确认' };
  var DOMAIN_LABELS = { video: '短视频', content: '内容', longform: '长文 / 报告', deck: '演示', design: '设计', code: '开发', course: '课程', event: '活动', sales: '销售', general: '通用 / 跨领域', generic: '其他' };
  var DOMAIN_OPTIONS = ['video', 'content', 'longform', 'deck', 'design', 'code', 'course', 'event', 'sales', 'general', 'generic'];
  function options(values, current, labels) {
    return values.map(function (value) { return '<option value="' + esc(value) + '"' + (value === current ? ' selected' : '') + '>' + esc((labels || {})[value] || value) + '</option>'; }).join('');
  }
  function sourceText(entry) {
    var source = entry.source || {};
    if (source.kind === 'upload') return '用户上传 · ' + (source.label || '本地文件');
    if (source.kind === 'task') return '任务归档 · ' + (source.taskId || '历史任务');
    if (source.kind === 'digest') return '本地整理';
    return '在线编辑';
  }
  function bytesText(bytes) {
    var n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
    return n + ' B';
  }
  function folderTree(view) {
    var folders = K.folders();
    function row(folder, depth) {
      var selected = view.knowledgeFolder === folder.id;
      var children = folders.filter(function (f) { return f.parentId === folder.id; });
      var html = '<div class="folder-node"><div class="folder-row' + (selected ? ' is-active' : '') + '" style="--depth:' + depth + '">' +
        '<button class="folder-toggle" data-action="collapse-folder" data-id="' + esc(folder.id) + '" aria-label="折叠或展开">' + (children.length ? (folder.expanded === false ? '+' : '−') : '·') + '</button>' +
        '<button class="folder-select" data-action="select-knowledge-folder" data-id="' + esc(folder.id) + '"><span>' + esc(folder.name) + '</span><b>' + folder.count + '</b></button>' +
        (!folder.system ? '<button class="folder-edit" data-action="rename-folder" data-id="' + esc(folder.id) + '" title="重命名">改名</button>' : '') + '</div>';
      if (folder.expanded !== false) html += children.map(function (child) { return row(child, depth + 1); }).join('');
      return html + '</div>';
    }
    return folders.filter(function (f) { return !f.parentId; }).map(function (root) { return row(root, 0); }).join('');
  }
  function conflictQueue() {
    var pending = K.conflicts().filter(function (x) { return x.status === 'pending'; });
    if (!pending.length) return '';
    return '<section class="conflict-queue panel"><div class="panel-head"><div><span class="card-kicker">CONFLICT / 待裁决</span><h2>新资料与已有规范冲突</h2></div><span>' + pending.length + ' 项</span></div>' + pending.map(function (x) {
      return '<article class="conflict-card"><b>' + esc(x.topic) + '：' + x.existingValue + 's ↔ ' + x.incomingValue + 's</b><div class="conflict-sides"><p><span>现有条目</span>' + esc(x.existingSource) + ' · ' + x.existingValue + 's</p><p><span>新资料</span>' + esc(x.incomingSource) + ' · ' + x.incomingValue + 's</p></div><div class="card-actions"><button class="ghost-btn" data-action="resolve-conflict" data-id="' + esc(x.id) + '" data-choice="keep">保留现有</button><button class="primary-btn" data-action="resolve-conflict" data-id="' + esc(x.id) + '" data-choice="adopt">采用新资料并待确认</button></div></article>';
    }).join('') + '</section>';
  }
  function detail(entry) {
    if (!entry) return '<div class="empty-state compact"><h3>选择一条内容</h3><p>查看 wiki 摘要、要点、适用范围与来源引用。</p></div>';
    var head = '<div class="knowledge-detail-head"><div><span class="knowledge-type is-' + esc(entry.type) + '">' + esc(LAYER_LABELS[entry.layer]) + '</span><h2>' + esc(entry.title) + '</h2><p>' + esc(TYPE_LABELS[entry.type]) + ' · ' + esc(DOMAIN_LABELS[entry.domain] || entry.domain) + (entry.subtype ? ' / ' + esc(entry.subtype) : '') + '</p></div>' +
      (entry.layer === 'wiki' ? '<span class="wiki-status is-' + esc(entry.status) + '">' + esc(STATUS_LABELS[entry.status]) + '</span><span class="knowledge-judge">' + esc(entry.judgeLabel || '仅检索') + '</span>' : '<span class="wiki-status">' + (entry.readOnly ? '原件只读' : '已归档') + '</span>') + '</div>';
    var move = '<div class="knowledge-move"><label>所在文件夹<select data-knowledge-move data-id="' + esc(entry.id) + '">' + K.folders().filter(function (f) { return f.layer === entry.layer; }).map(function (f) { return '<option value="' + esc(f.id) + '"' + (f.id === entry.folderId ? ' selected' : '') + '>' + esc(f.name) + '</option>'; }).join('') + '</select></label></div>';
    if (entry.layer !== 'wiki') {
      var learning = entry.layer === 'archive' ? K.learningStatus(entry.domain, entry.subtype) : null;
      return head + move + '<dl class="source-facts"><div><dt>来源</dt><dd>' + esc(sourceText(entry)) + '</dd></div><div><dt>导入 / 归档时间</dt><dd>' + esc(String(entry.importedAt || entry.createdAt || '').replace('T', ' ').slice(0, 16)) + '</dd></div><div><dt>正文</dt><dd>' + bytesText(entry.bytes) + ' · IndexedDB</dd></div></dl><p class="source-original">' + esc(entry.preview || '') + '</p>' +
        (learning ? '<div class="learning-box"><b>按周批量提炼 · ' + esc(learning.weekKey) + '</b><p>同类未提炼 ' + learning.pending + ' / 阈值 ' + learning.threshold + '；重复归档不增加计数。</p><label>提炼阈值<input type="number" min="1" max="20" value="' + learning.threshold + '" data-learning-threshold></label><button class="ghost-btn" data-action="digest-archive" data-domain="' + esc(entry.domain) + '" data-subtype="' + esc(entry.subtype || '') + '">按周生成主题页</button></div>' : '') +
        '<div class="card-actions"><button class="primary-btn" data-action="digest-knowledge" data-id="' + esc(entry.id) + '">整理为 wiki 条目</button><button class="ghost-btn" data-action="delete-knowledge" data-id="' + esc(entry.id) + '">删除</button></div>';
    }
    var points = (entry.points || []).map(function (p) { return '<li>' + esc(p.text || p) + '</li>'; }).join('');
    var citations = (entry.citations || []).map(function (c, i) {
      return '<button class="citation-link" data-action="open-citation" data-source-id="' + esc(c.sourceId) + '" data-start="' + c.start + '" data-end="' + c.end + '">[' + (i + 1) + '] ' + esc(c.snippet || '查看原文') + '<span>' + esc(c.sourceId) + ' · ' + c.start + '–' + c.end + '</span></button>';
    }).join('');
    var suggestions = K.mergeSuggestions(entry.id).slice(0, 2).map(function (s) {
      return '<div class="merge-suggestion"><b>可合并：' + esc(s.title) + ' <em>' + s.score.toFixed(2) + '</em></b><p>差异：' + esc(s.differences.join('；') || '仅表述差异') + '</p><button class="text-btn" data-action="merge-knowledge" data-id="' + esc(entry.id) + '" data-target="' + esc(s.targetId) + '">合并此条目</button></div>';
    }).join('');
    var actions = '<div class="card-actions">' +
      (entry.status === 'draft' ? '<button class="ghost-btn" data-action="wiki-status" data-id="' + esc(entry.id) + '" data-status="pending">送待确认</button>' : '') +
      (entry.status !== 'confirmed' ? '<button class="primary-btn" data-action="wiki-status" data-id="' + esc(entry.id) + '" data-status="confirmed">确认并允许判定</button>' : '<span class="tag good">已参与合规</span>') +
      '<button class="ghost-btn" data-action="edit-knowledge" data-id="' + esc(entry.id) + '">编辑</button><button class="ghost-btn" data-action="toggle-knowledge" data-id="' + esc(entry.id) + '" data-enabled="' + (entry.enabled ? 'false' : 'true') + '">' + (entry.enabled ? '停用' : '启用') + '</button><button class="ghost-btn" data-action="delete-knowledge" data-id="' + esc(entry.id) + '">删除</button></div>';
    return head + move + '<section class="wiki-section"><h3>摘要</h3><p>' + esc(entry.summary || entry.preview) + '</p></section><section class="wiki-section"><h3>要点 / 步骤 / 规范</h3><ol class="wiki-points">' + points + '</ol></section><section class="wiki-section"><h3>适用范围</h3><p>' + esc(entry.scope || '未注明') + '</p></section><section class="wiki-section"><h3>来源引用 · 可回溯</h3>' + (citations || '<p>暂无引用</p>') + '</section>' + suggestions + actions;
  }
  UI.renderKnowledge = function (view) {
    var root = document.getElementById('knowledge-body');
    if (!root) return;
    view.knowledgeFolder = view.knowledgeFolder || 'folder-inbox';
    var list = K.list({ folderId: view.knowledgeFolder, domain: view.knowledgeDomain || '', type: view.knowledgeType || '', text: view.knowledgeQuery || '' });
    var selected = list.filter(function (e) { return e.id === view.knowledgeEntryId; })[0] || list[0] || null;
    view.knowledgeEntryId = selected ? selected.id : null;
    var usage = K.usage();
    var migration = K.migrationReport();
    var cards = list.map(function (entry) {
      return '<button class="knowledge-list-entry' + (selected && selected.id === entry.id ? ' is-active' : '') + (!entry.enabled ? ' is-disabled' : '') + '" data-action="select-knowledge-entry" data-id="' + esc(entry.id) + '"><span>' + esc(LAYER_LABELS[entry.layer]) + (entry.layer === 'wiki' ? ' · ' + esc(STATUS_LABELS[entry.status]) : '') + '</span><b>' + esc(entry.title) + '</b><p>' + esc(entry.summary || entry.preview || '') + '</p><small>' + esc(sourceText(entry)) + '</small></button>';
    }).join('');
    root.innerHTML = (migration.migrated ? '<div class="migration-banner">已将 ' + migration.migrated + ' 条旧平面知识自动迁移到「收件箱」，原始数据未删除。</div>' : '') + conflictQueue() +
      '<div class="knowledge-toolbar panel"><form id="knowledge-search-form" class="knowledge-search"><input name="query" value="' + esc(view.knowledgeQuery || '') + '" placeholder="搜索当前目录" aria-label="搜索知识库"><button class="ghost-btn" type="submit">搜索</button></form>' +
      '<select data-knowledge-domain><option value="">全部领域</option>' + options(DOMAIN_OPTIONS, view.knowledgeDomain || '', DOMAIN_LABELS) + '</select><select data-knowledge-type><option value="">全部类型</option>' + options(['rule', 'practice', 'case'], view.knowledgeType || '', TYPE_LABELS) + '</select>' +
      '<button class="ghost-btn" data-action="add-folder">新建文件夹</button><button class="ghost-btn" data-action="upload-knowledge">导入原件</button><button class="ghost-btn" data-action="digest-current-folder">整理当前目录</button><button class="primary-btn" data-action="new-knowledge">新建 wiki</button><input type="file" id="knowledge-file" accept=".txt,.md,.json,.csv" hidden></div>' +
      '<div class="knowledge-usage"><span>数据只存本机 · 默认只从 AI 知识库检索，原始层仅补证据</span><span>' + usage.entries + ' 条 · ' + bytesText(usage.bodyBytes) + '</span></div><p class="knowledge-upload-note">支持 .txt / .md / .json / .csv；docx / pdf 暂不支持，请粘贴文本或转 txt。</p>' +
      '<div class="knowledge-layout"><aside class="knowledge-tree panel"><div class="panel-head"><div><span class="card-kicker">目录</span><h2>三层知识</h2></div></div>' + folderTree(view) + '</aside>' +
      '<section class="knowledge-list-panel panel"><div class="panel-head"><div><span class="card-kicker">条目</span><h2>' + list.length + ' 项</h2></div></div><div class="knowledge-list">' + (cards || '<div class="empty-state compact"><p>此目录暂无条目</p></div>') + '</div></section>' +
      '<section class="knowledge-detail-panel panel">' + detail(selected) + '</section></div>';
  };
  UI.openKnowledgeCitation = function (citation) {
    return K.getCitation(citation).then(function (data) {
      if (!data) { UI.toast('来源条目不存在', 'error'); return; }
      UI.openModal('<div class="modal-head"><div><div class="card-kicker">来源回溯 · ' + esc(data.sourceId) + '</div><h2>' + esc(data.entry.title) + '</h2></div><button class="icon-btn" data-action="close-modal">' + UI.icon('close') + '</button></div><div class="modal-form"><p class="modal-hint">字符区间 ' + data.start + '–' + data.end + ' · 原始文件只读</p><pre class="citation-source">' + esc(data.body.slice(0, data.start)) + '<mark id="citation-fragment">' + esc(data.body.slice(data.start, data.end)) + '</mark>' + esc(data.body.slice(data.end)) + '</pre></div>', 'modal-citation');
      setTimeout(function () { var mark = document.getElementById('citation-fragment'); if (mark) mark.scrollIntoView({ block: 'center' }); }, 50);
    });
  };
  function ruleParamText(rule) {
    if (!rule) return '';
    var p = rule.params || {};
    if (rule.kind === 'duration_max') return p.seconds || '';
    if (rule.kind === 'forbidden_terms' || rule.kind === 'required_terms') return (p.terms || []).join('，');
    if (rule.kind === 'required_elements') return (p.elements || []).join('，');
    if (rule.kind === 'word_count') return (p.min || 0) + '-' + (p.max || 0);
    if (rule.kind === 'deadline_rule') return '发布前' + (p.days || 1) + '天完成' + (p.task || '二审');
    return '';
  }
  UI.openKnowledgeEditor = function (entry, body) {
    entry = entry || null;
    var existingRule = entry && entry.rules && entry.rules.length ? entry.rules[0] : null;
    UI.openModal('<div class="modal-head"><div><div class="card-kicker">AI 知识库 / wiki</div><h2>' + (entry ? '编辑 wiki 条目' : '新建 wiki 条目') + '</h2></div><button class="icon-btn" data-action="close-modal">' + UI.icon('close') + '</button></div>' +
      '<form id="knowledge-form" class="modal-form"' + (entry ? ' data-id="' + esc(entry.id) + '"' : '') + '><div class="field"><label>标题</label><input name="title" value="' + esc(entry ? entry.title : '') + '" required></div>' +
      '<div class="field-row"><div class="field"><label>类型</label><select name="type">' + options(['rule', 'practice', 'case'], entry ? entry.type : 'practice', TYPE_LABELS) + '</select></div><div class="field"><label>领域</label><select name="domain">' + options(DOMAIN_OPTIONS, entry ? entry.domain : 'general', DOMAIN_LABELS) + '</select></div></div>' +
      '<div class="field-row"><div class="field"><label>子类型</label><input name="subtype" value="' + esc(entry ? entry.subtype || '' : '') + '"></div><div class="field"><label>状态</label><select name="status">' + options(['draft', 'pending', 'confirmed'], entry ? entry.status : 'draft', STATUS_LABELS) + '</select></div></div>' +
      '<div class="rule-builder"><div class="field-row"><div class="field"><label>规则类型</label><select name="ruleKind"><option value="">自然语言解析</option>' + options(['duration_max', 'forbidden_terms', 'required_terms', 'required_elements', 'word_count', 'deadline_rule'], existingRule ? existingRule.kind : '', { duration_max: '时长上限', forbidden_terms: '禁用词', required_terms: '必含词', required_elements: '必含组件', word_count: '字数区间', deadline_rule: '节点前完成' }) + '</select></div><div class="field"><label>严重程度</label><select name="severity"><option value="warn">warn</option><option value="block"' + (existingRule && existingRule.severity === 'block' ? ' selected' : '') + '>block</option></select></div></div><div class="field"><label>规则参数</label><input name="ruleParams" value="' + esc(ruleParamText(existingRule)) + '"></div><div class="modal-hint">只有已确认 wiki 参与合规；其他状态只用于检索提示。</div></div>' +
      '<div class="field"><label>关键词</label><input name="keywords" value="' + esc(entry ? (entry.keywords || []).join('，') : '') + '"></div><div class="field"><label>要点正文</label><textarea name="text" rows="10" required>' + esc(body || '') + '</textarea></div><label class="switch-row"><input type="checkbox" name="enabled"' + (!entry || entry.enabled ? ' checked' : '') + '><span class="switch"></span><span>启用条目</span></label><div class="modal-actions"><button type="button" class="ghost-btn" data-action="close-modal">取消</button><button type="submit" class="primary-btn">保存 wiki</button></div></form>', 'modal-knowledge');
  };
})(typeof window !== 'undefined' ? window : globalThis);
