/* 本地知识库：localStorage 元数据 + IndexedDB 正文 + 本地混合检索 */
(function (global) {
  'use strict';

  var U = global.PWB.util;
  var META_KEY = 'pwb.knowledge.v1';
  var DB_NAME = 'pwb-knowledge-v1';
  var bodyCache = {};
  var dbPromise = null;
  var K = {};

  function now() { return U.nowISO(); }
  function readMeta() {
    try {
      var raw = global.localStorage ? global.localStorage.getItem(META_KEY) : null;
      var list = raw ? U.cleanData(JSON.parse(raw)) : [];
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }
  function writeMeta(list) {
    if (global.localStorage) global.localStorage.setItem(META_KEY, JSON.stringify(list));
  }
  function byteLength(text) {
    if (global.TextEncoder) return new global.TextEncoder().encode(String(text || '')).length;
    return String(text || '').length;
  }

  var FOLDER_KEY = 'pwb.knowledge.folders.v1';
  var CONFLICT_KEY = 'pwb.knowledge.conflicts.v1';
  var LEARNING_KEY = 'pwb.knowledge.learning.v1';
  var MIGRATION_KEY = 'pwb.knowledge.migration.v1';
  var LAYERS = ['inbox', 'wiki', 'archive'];
  var STATUS_LABELS = { draft: 'draft', pending: '待确认', confirmed: '已确认' };

  function readJSON(key, fallback) {
    try {
      var raw = global.localStorage ? global.localStorage.getItem(key) : null;
      return raw ? U.cleanData(JSON.parse(raw)) : fallback;
    } catch (e) { return fallback; }
  }
  function writeJSON(key, value) {
    if (global.localStorage) global.localStorage.setItem(key, JSON.stringify(value));
  }
  function defaultFolders() {
    return [
      { id: 'folder-inbox', name: '收件箱', layer: 'inbox', parentId: null, system: true, expanded: true },
      { id: 'folder-wiki', name: 'AI 知识库', layer: 'wiki', parentId: null, system: true, expanded: true },
      { id: 'folder-archive', name: '工作归档', layer: 'archive', parentId: null, system: true, expanded: true }
    ];
  }
  function ensureFolders() {
    var list = readJSON(FOLDER_KEY, []);
    var changed = false;
    defaultFolders().forEach(function (root) {
      if (!list.some(function (f) { return f.id === root.id; })) { list.push(root); changed = true; }
    });
    if (changed || !Array.isArray(list)) writeJSON(FOLDER_KEY, Array.isArray(list) ? list : defaultFolders());
    return Array.isArray(list) ? list : defaultFolders();
  }
  function folderIdFor(layer, domain, subtype) {
    var list = ensureFolders();
    if (layer !== 'archive') return 'folder-' + layer;
    var domainId = 'archive-' + (domain || 'generic');
    if (!list.some(function (f) { return f.id === domainId; })) {
      list.push({ id: domainId, name: domain || 'generic', layer: 'archive', parentId: 'folder-archive', domain: domain || 'generic', system: true, expanded: true });
    }
    if (!subtype) { writeJSON(FOLDER_KEY, list); return domainId; }
    var subtypeId = domainId + '-' + subtype;
    if (!list.some(function (f) { return f.id === subtypeId; })) {
      list.push({ id: subtypeId, name: subtype, layer: 'archive', parentId: domainId, domain: domain || 'generic', subtype: subtype, system: true, expanded: true });
    }
    writeJSON(FOLDER_KEY, list);
    return subtypeId;
  }
  function folderDescendants(id) {
    var list = ensureFolders();
    var ids = [id];
    list.forEach(function (f) { if (f.parentId === id) ids = ids.concat(folderDescendants(f.id)); });
    return ids;
  }
  K.folders = function () {
    var entries = readMeta();
    return ensureFolders().map(function (folder) {
      var ids = folderDescendants(folder.id);
      return Object.assign({}, folder, { count: entries.filter(function (e) { return ids.indexOf(e.folderId) !== -1; }).length });
    });
  };
  K.addFolder = function (name, layer, parentId) {
    name = String(name || '').trim();
    if (!name || LAYERS.indexOf(layer) === -1) return { ok: false, error: '文件夹名称或层级无效' };
    var list = ensureFolders();
    var folder = { id: U.uid('folder'), name: name, layer: layer, parentId: parentId || 'folder-' + layer, system: false, expanded: true };
    list.push(folder); writeJSON(FOLDER_KEY, list);
    return { ok: true, folder: folder };
  };
  K.renameFolder = function (id, name) {
    var list = ensureFolders();
    var folder = list.filter(function (f) { return f.id === id; })[0];
    if (!folder || folder.system || !String(name || '').trim()) return { ok: false, error: '系统文件夹不可重命名' };
    folder.name = String(name).trim(); writeJSON(FOLDER_KEY, list);
    return { ok: true, folder: folder };
  };
  K.toggleFolder = function (id) {
    var list = ensureFolders();
    var folder = list.filter(function (f) { return f.id === id; })[0];
    if (!folder) return { ok: false };
    folder.expanded = folder.expanded === false; writeJSON(FOLDER_KEY, list);
    return { ok: true, expanded: folder.expanded };
  };
  K.move = function (id, folderId) {
    var list = readMeta();
    var entry = list.filter(function (e) { return e.id === id; })[0];
    var folder = ensureFolders().filter(function (f) { return f.id === folderId; })[0];
    if (!entry || !folder || entry.layer !== folder.layer) return { ok: false, error: '只能在同一层级内移动条目' };
    entry.folderId = folderId; entry.updatedAt = now(); writeMeta(list);
    return { ok: true, entry: entry };
  };
  K.migrationReport = function () { return readJSON(MIGRATION_KEY, { migrated: 0, at: null }); };

  function openDb() {
    if (!global.indexedDB) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req = global.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('bodies')) db.createObjectStore('bodies', { keyPath: 'id' });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    return dbPromise;
  }
  function idbPut(id, record) {
    return openDb().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('bodies', 'readwrite');
        tx.objectStore('bodies').put(record);
        tx.oncomplete = function () { resolve(record); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }
  function idbGet(id) {
    return openDb().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve, reject) {
        var req = db.transaction('bodies', 'readonly').objectStore('bodies').get(id);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }
  function idbDelete(id) {
    return openDb().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('bodies', 'readwrite');
        tx.objectStore('bodies').delete(id);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }
  function idbAll() {
    return openDb().then(function (db) {
      if (!db) return [];
      return new Promise(function (resolve, reject) {
        var req = db.transaction('bodies', 'readonly').objectStore('bodies').getAll();
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  K.init = async function () {
    ensureFolders();
    var rows = await idbAll();
    rows.forEach(function (row) { if (row && row.id) bodyCache[row.id] = U.cleanText(row.content); });
    var list = readMeta();
    var changed = false;
    var migrated = 0;
    list.forEach(function (entry) {
      if (LAYERS.indexOf(entry.layer) === -1) {
        entry.layer = 'inbox'; entry.folderId = 'folder-inbox'; entry.readOnly = true;
        entry.importedAt = entry.importedAt || entry.createdAt || now(); entry.status = '';
        migrated++; changed = true;
      }
      entry.folderId = entry.folderId || folderIdFor(entry.layer, entry.domain, entry.subtype);
      if (entry.layer === 'inbox') entry.readOnly = true;
      if (entry.layer === 'wiki' && !entry.status) { entry.status = 'draft'; changed = true; }
      if (entry.type === 'rule' && !Array.isArray(entry.rules)) {
        entry.rules = parseNaturalRules(bodyCache[entry.bodyKey] || entry.preview || '', entry.id);
        changed = true;
      } else if (entry.type !== 'rule' && !Array.isArray(entry.rules)) {
        entry.rules = [];
        changed = true;
      }
      var autoJudge = entry.layer === 'wiki' && entry.status === 'confirmed' && entry.type === 'rule' && entry.rules.length > 0;
      if (entry.autoJudge !== autoJudge || !entry.judgeLabel) {
        entry.autoJudge = autoJudge;
        entry.judgeLabel = autoJudge ? '可自动判定' : '仅检索';
        changed = true;
      }
    });
    if (migrated) writeJSON(MIGRATION_KEY, { migrated: migrated, at: now() });
    if (changed) writeMeta(list);
    return true;
  };

  K.list = function (filter) {
    filter = filter || {};
    return readMeta().filter(function (e) {
      if (filter.layer && e.layer !== filter.layer) return false;
      if (filter.folderId && folderDescendants(filter.folderId).indexOf(e.folderId) === -1) return false;
      if (filter.domain && e.domain !== filter.domain) return false;
      if (filter.type && e.type !== filter.type) return false;
      if (filter.enabledOnly && !e.enabled) return false;
      if (filter.text) {
        var q = U.norm(filter.text);
        var hay = U.norm([e.title, e.preview, (e.keywords || []).join(' ')].join(' '));
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    }).sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); });
  };

  K.getBody = async function (id) {
    var entry = readMeta().filter(function (e) { return e.id === id; })[0];
    if (!entry) return '';
    if (bodyCache[entry.bodyKey] != null) return bodyCache[entry.bodyKey];
    var row = await idbGet(entry.bodyKey);
    var text = row && row.content != null ? U.cleanText(row.content) : U.cleanText(entry.preview || '');
    bodyCache[entry.bodyKey] = text;
    return text;
  };

  K.upsert = async function (input) {
    input = input || {};
    var text = U.cleanText(input.text == null ? '' : input.text);
    if (!text.trim() && !input.id) return { ok: false, error: '知识正文不能为空' };
    var list = readMeta();
    var id = input.id || U.uid('kb');
    var index = list.findIndex(function (e) { return e.id === id; });
    var old = index >= 0 ? list[index] : null;
    if (old && old.layer === 'inbox') return { ok: false, error: '收件箱原件只读；请先生成 wiki 条目' };
    if (!text.trim() && old) text = await K.getBody(id);
    var timestamp = now();
    var entryType = ['rule', 'practice', 'case'].indexOf(input.type) !== -1 ? input.type : (old ? old.type : 'practice');
    var layer = LAYERS.indexOf(input.layer) !== -1 ? input.layer : (old ? old.layer : 'inbox');
    var status = layer === 'wiki' ? (['draft', 'pending', 'confirmed'].indexOf(input.status) !== -1 ? input.status : (old && old.status) || 'draft') : '';
    var structuredRules = entryType === 'rule'
      ? (input.ruleKind ? [makeRule(input.ruleKind, input.scope, input.ruleParams, input.severity, id)].filter(Boolean) : parseNaturalRules(text, id))
      : [];
    var domain = String(input.domain || (old && old.domain) || 'generic');
    var subtype = String(input.subtype == null ? (old && old.subtype || '') : input.subtype);
    var autoJudge = layer === 'wiki' && status === 'confirmed' && structuredRules.length > 0;
    var entry = {
      id: id,
      bodyKey: old ? old.bodyKey : 'body:' + id,
      title: String(input.title || (old && old.title) || '未命名知识').trim(),
      type: entryType,
      layer: layer,
      folderId: input.folderId || (old && old.folderId) || folderIdFor(layer, domain, subtype),
      status: status,
      readOnly: layer === 'inbox',
      importedAt: layer === 'inbox' ? ((old && old.importedAt) || timestamp) : null,
      domain: domain,
      subtype: subtype,
      keywords: Array.isArray(input.keywords) ? input.keywords.map(String).slice(0, 12) : (old ? old.keywords || [] : []),
      preview: text.replace(/\s+/g, ' ').trim().slice(0, 500),
      bytes: byteLength(text),
      enabled: input.enabled == null ? (old ? old.enabled !== false : true) : !!input.enabled,
      rules: structuredRules,
      autoJudge: autoJudge,
      judgeLabel: autoJudge ? '可自动判定' : '仅检索',
      summary: String(input.summary || (old && old.summary) || ''),
      points: Array.isArray(input.points) ? input.points : (old && old.points || []),
      scope: String(input.scope || (old && old.scope) || ''),
      citations: Array.isArray(input.citations) ? input.citations : (old && old.citations || []),
      sourceIds: Array.isArray(input.sourceIds) ? input.sourceIds : (old && old.sourceIds || []),
      mode: input.mode || (old && old.mode) || 'local',
      archiveKey: input.archiveKey || (old && old.archiveKey) || '',
      sourceWeek: input.sourceWeek || (old && old.sourceWeek) || '',
      processed: input.processed == null ? !!(old && old.processed) : !!input.processed,
      source: input.source || (old && old.source) || { kind: 'edit', label: '在线编辑' },
      createdAt: old ? old.createdAt : timestamp,
      updatedAt: timestamp,
      editHistory: (old && old.editHistory || []).concat([{ at: timestamp, kind: input.source && input.source.kind || 'edit' }])
    };
    bodyCache[entry.bodyKey] = text;
    await idbPut(entry.bodyKey, { id: entry.bodyKey, content: text, bytes: entry.bytes, updatedAt: timestamp });
    if (index >= 0) list[index] = entry;
    else list.push(entry);
    writeMeta(list);
    return { ok: true, entry: entry };
  };

  K.upload = async function (input) {
    input = input || {};
    var name = String(input.name || '粘贴文本');
    if (!/\.(txt|md|json|csv)$/i.test(name)) {
      return { ok: false, error: '暂不支持 docx/pdf，请粘贴文本或转 txt 后上传（支持 .txt/.md/.json/.csv）。' };
    }
    var text = String(input.text || '');
    var inferredDomain = input.domain || (/口播|短视频|视频/.test(text) ? 'video' : 'generic');
    var inferredSubtype = input.subtype == null ? (/知识口播|口播/.test(text) ? '知识口播' : '') : input.subtype;
    return K.upsert(Object.assign({}, input, {
      title: input.title || name.replace(/\.[^.]+$/, ''),
      text: text,
      domain: inferredDomain,
      subtype: inferredSubtype,
      type: input.type || (/≤|<=|不超过|必须|禁止|规范|禁用/.test(text) ? 'rule' : 'practice'),
      source: { kind: 'upload', label: name }
    }));
  };

  K.update = async function (id, patch) {
    patch = patch || {};
    patch.id = id;
    return K.upsert(patch);
  };
  K.toggle = async function (id, enabled) {
    var list = readMeta();
    var index = list.findIndex(function (e) { return e.id === id; });
    if (index < 0) return { ok: false, error: '条目不存在' };
    list[index].enabled = !!enabled;
    list[index].updatedAt = now();
    writeMeta(list);
    return { ok: true, entry: list[index] };
  };
  K.remove = async function (id) {
    var list = readMeta();
    var entry = list.filter(function (e) { return e.id === id; })[0];
    if (!entry) return { ok: false, error: '条目不存在' };
    writeMeta(list.filter(function (e) { return e.id !== id; }));
    delete bodyCache[entry.bodyKey];
    await idbDelete(entry.bodyKey);
    return { ok: true };
  };

  /* 本地整理：结构抽取、来源锚点、冲突队列与用户显式合并 */
  function entryText(entry) { return bodyCache[entry.bodyKey] || entry.preview || ''; }
  function segments(text) {
    var out = [];
    var re = /[^。！？\n]+[。！？]?/g;
    var match;
    while ((match = re.exec(String(text || '')))) {
      var raw = match[0];
      var value = raw.trim();
      if (value.length < 4) continue;
      var leading = raw.length - raw.replace(/^\s+/, '').length;
      out.push({ text: value, start: match.index + leading, end: match.index + leading + value.length });
    }
    return out;
  }
  function citationFor(sourceId, point) {
    return { sourceId: sourceId, start: point.start, end: point.end, snippet: point.text };
  }
  K.getCitation = async function (citation) {
    citation = citation || {};
    var entry = readMeta().filter(function (e) { return e.id === citation.sourceId; })[0];
    if (!entry) return null;
    var body = await K.getBody(entry.id);
    var start = Math.max(0, Math.min(body.length, Number(citation.start) || 0));
    var end = Math.max(start, Math.min(body.length, Number(citation.end) || start));
    return { sourceId: entry.id, entry: entry, start: start, end: end, snippet: body.slice(start, end), body: body };
  };
  function durationRules(text, sourceId) {
    return parseNaturalRules(text, sourceId).filter(function (r) { return r.kind === 'duration_max'; });
  }
  K.digest = async function (sourceIds) {
    var sources = readMeta().filter(function (e) { return (sourceIds || []).indexOf(e.id) !== -1 && e.layer !== 'wiki'; });
    if (!sources.length) return { ok: false, error: '请选择至少一份收件箱或归档资料' };
    var points = [];
    sources.forEach(function (source) {
      segments(entryText(source)).slice(0, 3).forEach(function (point) {
        points.push(Object.assign({}, point, { sourceId: source.id }));
      });
    });
    points = points.slice(0, 8);
    var domain = sources[0].domain || 'generic';
    var subtype = sources[0].subtype || '';
    var topic = subtype || domain;
    var citations = sources.map(function (source) {
      var point = points.filter(function (p) { return p.sourceId === source.id; })[0];
      return point ? citationFor(source.id, point) : null;
    }).filter(Boolean);
    var incoming = {
      title: topic + '：主题整理',
      type: sources.some(function (s) { return s.type === 'rule'; }) ? 'rule' : (sources[0].type || 'practice'),
      domain: domain,
      subtype: subtype,
      keywords: U.uniq([topic, domain, '主题整理']).filter(Boolean),
      text: points.map(function (p) { return p.text; }).join('\n'),
      summary: '围绕「' + topic + '」整理出 ' + points.length + ' 条可执行要点，聚合 ' + sources.length + ' 份资料。',
      points: points,
      scope: '适用于 ' + domain + (subtype ? ' / ' + subtype : '') + ' 的计划、执行与审核；本地结构抽取，不做未确认的语义推断。',
      citations: citations,
      sourceIds: sources.map(function (s) { return s.id; }),
      mode: 'local',
      source: { kind: 'digest', label: '本地整理' }
    };
    var incomingDurations = durationRules(incoming.text, 'incoming');
    var existing = readMeta().filter(function (e) {
      return e.layer === 'wiki' && e.status !== 'draft' && e.enabled && e.domain === domain && e.subtype === subtype && e.type === 'rule';
    });
    for (var i = 0; i < existing.length; i++) {
      var currentDurations = durationRules(entryText(existing[i]), existing[i].id);
      for (var j = 0; j < incomingDurations.length && currentDurations.length; j++) {
        if (incomingDurations[j].params.seconds !== currentDurations[0].params.seconds) {
          var conflict = {
            id: U.uid('conflict'), status: 'pending', topic: '口播时长上限',
            existingId: existing[i].id, existingValue: currentDurations[0].params.seconds,
            incomingValue: incomingDurations[j].params.seconds,
            existingSource: existing[i].title, incomingSource: sources.map(function (s) { return s.title; }).join('、'),
            incoming: incoming, createdAt: now()
          };
          var queue = readJSON(CONFLICT_KEY, []); queue.push(conflict); writeJSON(CONFLICT_KEY, queue);
          return { ok: true, conflict: conflict };
        }
      }
    }
    return K.upsert(Object.assign({}, incoming, { layer: 'wiki', status: 'draft' }));
  };
  K.setStatus = async function (id, status) {
    if (['draft', 'pending', 'confirmed'].indexOf(status) === -1) return { ok: false, error: '未知条目状态' };
    var list = readMeta();
    var entry = list.filter(function (e) { return e.id === id && e.layer === 'wiki'; })[0];
    if (!entry) return { ok: false, error: 'wiki 条目不存在' };
    entry.status = status; entry.updatedAt = now();
    entry.autoJudge = status === 'confirmed' && entry.type === 'rule' && entry.rules.length > 0;
    entry.judgeLabel = entry.autoJudge ? '可自动判定' : '仅检索';
    writeMeta(list);
    return { ok: true, entry: entry };
  };
  K.conflicts = function () { return readJSON(CONFLICT_KEY, []); };
  K.resolveConflict = async function (id, choice) {
    var queue = readJSON(CONFLICT_KEY, []);
    var conflict = queue.filter(function (x) { return x.id === id && x.status === 'pending'; })[0];
    if (!conflict || ['keep', 'adopt'].indexOf(choice) === -1) return { ok: false, error: '冲突不存在或已裁决' };
    var created = null;
    if (choice === 'adopt') {
      await K.toggle(conflict.existingId, false);
      created = await K.upsert(Object.assign({}, conflict.incoming, { layer: 'wiki', status: 'pending' }));
      if (!created.ok) return created;
    }
    conflict.status = 'resolved'; conflict.resolution = choice; conflict.resolvedAt = now();
    writeJSON(CONFLICT_KEY, queue);
    return { ok: true, entry: created && created.entry, conflict: conflict };
  };
  function textSimilarity(a, b) {
    var left = U.uniq(tokens(a)), right = U.uniq(tokens(b));
    if (!left.length || !right.length) return 0;
    var hits = left.filter(function (x) { return right.indexOf(x) !== -1; }).length;
    return Math.round(hits / U.uniq(left.concat(right)).length * 100) / 100;
  }
  K.mergeSuggestions = function (id) {
    var base = readMeta().filter(function (e) { return e.id === id && e.layer === 'wiki'; })[0];
    if (!base) return [];
    return readMeta().filter(function (e) {
      return e.layer === 'wiki' && e.id !== id && e.domain === base.domain && e.subtype === base.subtype;
    }).map(function (entry) {
      var score = textSimilarity(entryText(base) + ' ' + base.title, entryText(entry) + ' ' + entry.title);
      var baseText = (base.points || []).map(function (p) { return p.text || p; });
      var otherText = (entry.points || []).map(function (p) { return p.text || p; });
      return {
        targetId: entry.id, title: entry.title, score: score,
        differences: baseText.filter(function (x) { return otherText.indexOf(x) === -1; }).concat(otherText.filter(function (x) { return baseText.indexOf(x) === -1; })).slice(0, 4)
      };
    }).filter(function (x) { return x.score >= 0.08; }).sort(function (a, b) { return b.score - a.score; });
  };
  K.merge = async function (id, targetId) {
    var list = readMeta();
    var base = list.filter(function (e) { return e.id === id && e.layer === 'wiki'; })[0];
    var target = list.filter(function (e) { return e.id === targetId && e.layer === 'wiki'; })[0];
    if (!base || !target) return { ok: false, error: '合并条目不存在' };
    var points = (base.points || []).concat(target.points || []);
    var seen = {};
    points = points.filter(function (p) { var key = p.text || p; if (seen[key]) return false; seen[key] = true; return true; });
    var citations = (base.citations || []).concat(target.citations || []);
    var citationSeen = {};
    citations = citations.filter(function (c) { var key = c.sourceId + ':' + c.start + ':' + c.end; if (citationSeen[key]) return false; citationSeen[key] = true; return true; });
    var result = await K.upsert({
      id: id, title: base.title, type: base.type, domain: base.domain, subtype: base.subtype,
      text: points.map(function (p) { return p.text || p; }).join('\n'), summary: base.summary + ' 已合并「' + target.title + '」。',
      points: points, scope: base.scope, citations: citations, sourceIds: U.uniq((base.sourceIds || []).concat(target.sourceIds || [])),
      status: 'pending', mode: 'local'
    });
    if (result.ok) await K.remove(targetId);
    return result;
  };

  function hashText(text) {
    var hash = 2166136261;
    String(text || '').split('').forEach(function (ch) { hash ^= ch.charCodeAt(0); hash = Math.imul(hash, 16777619); });
    return (hash >>> 0).toString(36);
  }
  K.archiveTask = async function (task, submission) {
    if (!task || !submission) return { ok: false, error: '缺少任务或成果' };
    var text = '成果正文：\n' + String(submission.content || '') + '\n\n成果链接：' + String(submission.link || '无') +
      '\n上传附件：' + ((submission.files || []).join('、') || '无');
    var domain = task.domain || 'generic';
    var subtype = task.videoType || task.subtype || '';
    var archiveKey = hashText(domain + '|' + subtype + '|' + U.norm(text));
    var existing = readMeta().filter(function (e) { return e.layer === 'archive' && e.archiveKey === archiveKey; })[0];
    if (existing) {
      var list = readMeta();
      var current = list.filter(function (e) { return e.id === existing.id; })[0];
      current.taskIds = U.uniq((current.taskIds || [current.source.taskId]).concat(task.id));
      writeMeta(list);
      return { ok: true, entry: current, deduplicated: true };
    }
    return K.upsert({
      title: task.title + '｜成果归档', type: 'case', layer: 'archive', domain: domain, subtype: subtype,
      keywords: U.uniq([task.parentTitle, task.title, domain].filter(Boolean)).slice(0, 12), text: text,
      archiveKey: archiveKey, sourceWeek: U.currentWeekKey(), processed: false,
      source: { kind: 'task', taskId: task.id, taskIds: [task.id], label: '任务归档', at: now() }
    });
  };
  K.setLearningThreshold = function (value) {
    var config = readJSON(LEARNING_KEY, { threshold: 2 });
    config.threshold = Math.max(1, Math.min(20, Number(value) || 2)); writeJSON(LEARNING_KEY, config);
    return config;
  };
  K.learningStatus = function (domain, subtype) {
    var config = readJSON(LEARNING_KEY, { threshold: 2 });
    var weekKey = U.currentWeekKey();
    var pending = readMeta().filter(function (e) {
      return e.layer === 'archive' && !e.processed && e.sourceWeek === weekKey && e.domain === domain && (e.subtype || '') === (subtype || '');
    });
    return { pending: pending.length, threshold: config.threshold || 2, weekKey: weekKey, entries: pending };
  };
  K.digestArchive = function (domain, subtype) {
    var status = K.learningStatus(domain, subtype);
    if (status.pending < status.threshold) return { ok: false, error: '同类周归档未达到提炼阈值（' + status.pending + '/' + status.threshold + '）' };
    return K.digest(status.entries.map(function (e) { return e.id; })).then(function (result) {
      if (result.ok && result.entry) {
        var list = readMeta();
        list.forEach(function (e) { if (status.entries.some(function (x) { return x.id === e.id; })) e.processed = true; });
        var wiki = list.filter(function (e) { return e.id === result.entry.id; })[0];
        wiki.sourceWeek = status.weekKey; writeMeta(list); result.entry = wiki;
      }
      return result;
    });
  };

  K.usage = function () {
    var list = readMeta();
    var bodyBytes = list.reduce(function (s, e) { return s + (Number(e.bytes) || 0); }, 0);
    var metaBytes = byteLength(JSON.stringify(list));
    var warning = bodyBytes > 4 * 1024 * 1024 || list.length > 200;
    return {
      entries: list.length,
      enabled: list.filter(function (e) { return e.enabled; }).length,
      bodyBytes: bodyBytes,
      metaBytes: metaBytes,
      warning: warning,
      text: warning ? '知识库占用较高，可停用或删除旧条目' : '数据只存本机，正文保存在 IndexedDB'
    };
  };

  /* 中文单字/双字 n-gram + 英数词，TF-IDF 余弦 */
  function tokens(text) {
    var s = U.norm(text).replace(/\s+/g, '');
    var out = [];
    var cjk = s.match(/[㐀-鿿]/g) || [];
    out = out.concat(cjk);
    for (var i = 0; i < cjk.length - 1; i++) out.push(cjk[i] + cjk[i + 1]);
    var words = String(text || '').toLowerCase().match(/[a-z0-9_-]{2,}/g) || [];
    return out.concat(words);
  }
  function counts(list) {
    var map = Object.create(null);
    list.forEach(function (x) { map[x] = (map[x] || 0) + 1; });
    return map;
  }
  function cosine(queryText, entryText, documents) {
    var q = counts(tokens(queryText));
    var d = counts(tokens(entryText));
    var qKeys = Object.keys(q);
    if (!qKeys.length || !Object.keys(d).length) return 0;
    var df = Object.create(null);
    documents.forEach(function (doc) {
      Object.keys(doc).forEach(function (k) { df[k] = (df[k] || 0) + 1; });
    });
    var n = documents.length;
    function weight(tf, k) {
      var idf = Math.log((n + 1) / ((df[k] || 0) + 1)) + 1;
      return (1 + Math.log(tf)) * idf;
    }
    var dot = 0, qn = 0, dn = 0;
    qKeys.forEach(function (k) {
      var qw = weight(q[k], k);
      qn += qw * qw;
      if (d[k]) dot += qw * weight(d[k], k);
    });
    Object.keys(d).forEach(function (k) { var w = weight(d[k], k); dn += w * w; });
    return dot && qn && dn ? dot / (Math.sqrt(qn) * Math.sqrt(dn)) : 0;
  }

  K.recommendSync = function (query) {
    query = query || {};
    var enabled = readMeta().filter(function (e) { return e.enabled; });
    var docs = enabled.map(function (e) {
      var text = (bodyCache[e.bodyKey] || e.preview || '') + ' ' + e.title + ' ' + (e.keywords || []).join(' ');
      return counts(tokens(text));
    });
    var scored = [];
    enabled.forEach(function (e, index) {
      if (query.domain && e.domain !== query.domain && e.domain !== 'general') return;
      if (query.subtype && e.subtype && e.subtype !== query.subtype) return;
      var text = (bodyCache[e.bodyKey] || e.preview || '') + ' ' + e.title + ' ' + (e.keywords || []).join(' ');
      var sim = cosine(query.text || '', text, docs);
      var tags = (query.tags || []).concat(query.domain || [], query.subtype || []).filter(Boolean);
      var hits = (e.keywords || []).filter(function (k) { return tags.indexOf(k) !== -1; });
      var score = sim * 0.75 + (query.domain && e.domain === query.domain ? 0.1 : 0) +
        (query.subtype && e.subtype === query.subtype ? 0.1 : 0) + Math.min(0.05, hits.length * 0.025);
      score = Math.round(score * 100) / 100;
      if (sim < 0.03 || score < 0.18) return;
      var reasons = [];
      if (query.domain && e.domain === query.domain) reasons.push('同领域');
      if (query.subtype && e.subtype === query.subtype) reasons.push(query.subtype);
      if (sim > 0) reasons.push('文本相似 ' + sim.toFixed(2));
      if (hits.length) reasons.push('标签命中 ' + hits.join('/'));
      scored.push({ entry: e, score: score, similarity: Math.round(sim * 100) / 100, reason: reasons.join(' / ') || '内容相关' });
    });
    var all = readMeta();
    var wiki = scored.filter(function (r) { return r.entry.layer === 'wiki'; }).sort(function (a, b) { return b.score - a.score; });
    var evidence = scored.filter(function (r) { return r.entry.layer !== 'wiki'; }).sort(function (a, b) { return b.score - a.score; });
    return wiki.concat(evidence).slice(0, 3).map(function (result) {
      var entry = result.entry;
      return Object.assign({}, result, {
        statusLabel: entry.layer === 'wiki' ? (STATUS_LABELS[entry.status] || entry.status) : (entry.layer === 'inbox' ? '原始件' : '工作归档'),
        layerLabel: entry.layer === 'wiki' ? 'AI 知识库' : (entry.layer === 'inbox' ? '收件箱' : '工作归档'),
        citationSources: entry.layer === 'wiki' ? (entry.citations || []).map(function (c) {
          var source = all.filter(function (e) { return e.id === c.sourceId; })[0];
          return source ? source.title : c.sourceId;
        }) : [entry.title]
      });
    });
  };

  var RULE_KINDS = ['duration_max', 'forbidden_terms', 'required_terms', 'required_elements', 'word_count', 'deadline_rule'];
  var DEFAULT_SCOPES = {
    duration_max: 'both', forbidden_terms: 'both', required_terms: 'both',
    required_elements: 'both', word_count: 'both', deadline_rule: 'plan'
  };

  function splitList(value) {
    if (Array.isArray(value)) return value.map(String).map(function (x) { return x.trim(); }).filter(Boolean);
    return String(value || '').replace(/[“”「」]/g, '').split(/[、,，;；\n]+/)
      .map(function (x) { return x.trim(); }).filter(Boolean);
  }
  function normalizeElements(value) {
    return splitList(value).map(function (x) {
      if (/封面.*标题/.test(x)) return '封面标题字';
      if (/片尾.*引导/.test(x)) return '片尾引导';
      if (/字幕/.test(x)) return '字幕';
      return x;
    });
  }
  function normalizeParams(kind, params) {
    var source = params && typeof params === 'object' ? params : {};
    if (kind === 'duration_max') return { seconds: Number(source.seconds || params) || 0 };
    if (kind === 'forbidden_terms' || kind === 'required_terms') return { terms: splitList(source.terms || params) };
    if (kind === 'required_elements') return { elements: normalizeElements(source.elements || params) };
    if (kind === 'word_count') {
      var range = String(source.min == null && source.max == null ? params || '' : '').match(/(\d+)\s*[-–~到至]\s*(\d+)/);
      return {
        min: Number(source.min != null ? source.min : range ? range[1] : 0) || 0,
        max: Number(source.max != null ? source.max : range ? range[2] : 0) || 0
      };
    }
    if (kind === 'deadline_rule') {
      var text = String(source.task ? '' : params || '');
      var match = text.match(/发布前\s*(\d+)\s*天完成(.+)/);
      return {
        days: Number(source.days || (match && match[1]) || params) || 1,
        node: String(source.node || '发布'),
        task: String(source.task || (match && match[2]) || '二审').trim()
      };
    }
    return source;
  }
  function makeRule(kind, scope, params, severity, sourceId) {
    if (RULE_KINDS.indexOf(kind) === -1) return null;
    return {
      kind: kind,
      scope: scope || DEFAULT_SCOPES[kind],
      params: normalizeParams(kind, params),
      severity: severity === 'block' ? 'block' : 'warn',
      sourceId: sourceId
    };
  }

  function maxDuration(text) {
    var m = String(text).match(/(?:口播|视频)(?:时长)?\s*(?:≤|<=|不超过|少于)\s*(\d+)\s*(?:s|秒)/i);
    return m ? Number(m[1]) : null;
  }
  function parseNaturalRules(text, sourceId) {
    var out = [];
    String(text || '').split(/\n+/).forEach(function (line) {
      var max = maxDuration(line);
      if (max) out.push(makeRule('duration_max', 'both', { seconds: max }, 'warn', sourceId));
      var match = line.match(/(?:禁用词|禁止出现)\s*[:：]\s*(.+)/);
      if (match) out.push(makeRule('forbidden_terms', 'submission', { terms: splitList(match[1]) }, 'warn', sourceId));
      match = line.match(/(?:必须出现|必含词)\s*[:：]\s*(.+)/);
      if (match) out.push(makeRule('required_terms', 'both', { terms: splitList(match[1]) }, 'warn', sourceId));
      if (/封面.*(?:必须|需要|须).*标题|封面必须含标题字/.test(line)) {
        out.push(makeRule('required_elements', 'both', { elements: ['封面标题字'] }, 'warn', sourceId));
      } else {
        match = line.match(/必须包含\s*[:：]?\s*(.+)/);
        if (match) out.push(makeRule('required_elements', 'both', { elements: normalizeElements(match[1]) }, 'warn', sourceId));
      }
      match = line.match(/字数\s*(\d+\s*[-–~到至]\s*\d+)\s*字?/);
      if (match) out.push(makeRule('word_count', 'both', match[1], 'warn', sourceId));
      match = line.match(/发布前\s*(\d+)\s*天完成(.+)/);
      if (match) out.push(makeRule('deadline_rule', 'plan', { days: Number(match[1]), node: '发布', task: match[2].trim() }, 'warn', sourceId));
    });
    return out.filter(function (rule) {
      if (!rule) return false;
      if (rule.kind === 'duration_max') return rule.params.seconds > 0;
      if (rule.kind === 'forbidden_terms' || rule.kind === 'required_terms') return rule.params.terms.length > 0;
      if (rule.kind === 'required_elements') return rule.params.elements.length > 0;
      if (rule.kind === 'word_count') return rule.params.max > 0;
      return true;
    });
  }
  K.parseNaturalRules = parseNaturalRules;

  function matchingRules(ctx) {
    ctx = ctx || {};
    return readMeta().filter(function (e) {
      if (!e.enabled || e.type !== 'rule' || e.layer !== 'wiki' || e.status !== 'confirmed') return false;
      if (ctx.domain && e.domain !== ctx.domain && e.domain !== 'general') return false;
      if (ctx.subtype && e.subtype && e.subtype !== ctx.subtype) return false;
      return true;
    });
  }
  function rulesForEntry(entry) {
    if (Array.isArray(entry.rules)) return entry.rules.filter(Boolean);
    return parseNaturalRules(bodyCache[entry.bodyKey] || entry.preview || '', entry.id);
  }
  function finding(entry, rule, severity, location, actual, expected, message) {
    return {
      kind: rule.kind,
      severity: severity,
      ruleSeverity: rule.severity,
      location: location,
      actual: actual,
      expected: expected,
      ruleId: entry.id,
      sourceId: rule.sourceId || entry.id,
      ruleTitle: entry.title,
      message: message
    };
  }
  function result(entry, rule, passed, location, actual, expected, message) {
    return finding(entry, rule, passed ? 'pass' : rule.severity, location, actual, expected, message);
  }
  function paragraphLocation(content, needle, taskTitle) {
    var paragraphs = String(content || '').split(/\n+/);
    for (var i = 0; i < paragraphs.length; i++) {
      if (!needle || paragraphs[i].indexOf(needle) !== -1) return taskTitle + ' / 成果第 ' + (i + 1) + ' 段';
    }
    return taskTitle + ' / 成果正文';
  }
  function elementCovered(text, element) {
    var value = String(text || '');
    if (element === '封面标题字') return /封面标题字|封面[^。\n]{0,16}标题|标题[^。\n]{0,16}封面/.test(value);
    if (element === '片尾引导') return /片尾引导|片尾.*(?:行动|关注|引导)|行动引导/.test(value);
    if (element === '字幕') return /字幕/.test(value);
    return value.indexOf(element) !== -1;
  }
  function charCount(text) { return String(text || '').replace(/\s+/g, '').length; }
  function durationIn(text) {
    var match = String(text || '').match(/(\d+)\s*(?:s|秒)/i);
    return match ? Number(match[1]) : 0;
  }

  function checkSubmissionRule(entry, rule, task, content) {
    var out = [];
    var p = rule.params;
    if (rule.kind === 'duration_max') {
      var seconds = durationIn(content);
      if (!seconds) {
        out.push(finding(entry, rule, 'warn', task.title + ' / 成果正文', '未注明', p.seconds + 's', '未注明视频时长，无法验证上限 ' + p.seconds + 's'));
      } else {
        out.push(result(entry, rule, seconds <= p.seconds, paragraphLocation(content, String(seconds), task.title), seconds, p.seconds,
          seconds <= p.seconds ? '实际 ' + seconds + 's，符合时长上限 ' + p.seconds + 's' : '实际 ' + seconds + 's，超过时长上限 ' + p.seconds + 's'));
      }
    } else if (rule.kind === 'forbidden_terms') {
      var hits = p.terms.filter(function (term) { return content.indexOf(term) !== -1; });
      if (!hits.length) out.push(result(entry, rule, true, task.title + ' / 成果正文', '未命中', '禁用词', '未出现禁用表达'));
      hits.forEach(function (term) {
        out.push(result(entry, rule, false, paragraphLocation(content, term, task.title), term, '禁用「' + term + '」', '实际出现禁用表达「' + term + '」'));
      });
    } else if (rule.kind === 'required_terms') {
      p.terms.forEach(function (term) {
        var covered = content.indexOf(term) !== -1;
        out.push(result(entry, rule, covered, paragraphLocation(content, covered ? term : '', task.title), covered ? '已出现' : term, '必须出现「' + term + '」',
          covered ? '已出现必需表达「' + term + '」' : '实际缺少必需表达「' + term + '」'));
      });
    } else if (rule.kind === 'required_elements') {
      p.elements.forEach(function (element) {
        var covered = elementCovered(content, element);
        out.push(result(entry, rule, covered, task.title + ' / 成果要素', covered ? '已说明' : element, element,
          covered ? '已包含组件「' + element + '」' : '实际缺少组件「' + element + '」'));
      });
    } else if (rule.kind === 'word_count') {
      var count = charCount(content);
      var expected = p.min + '–' + p.max + ' 字';
      var covered = count >= p.min && count <= p.max;
      out.push(result(entry, rule, covered, task.title + ' / 成果正文', count, expected,
        covered ? '实际 ' + count + ' 字，符合 ' + expected : '实际 ' + count + ' 字，超出要求 ' + expected));
    }
    return out;
  }

  function checklistText(draft) {
    return [draft.title, draft.deliverable].concat((draft.checklist || []).map(function (x) { return x.title + ' ' + x.standard; })).join(' ');
  }
  function checkPlanRule(entry, rule, drafts, ctx) {
    var out = [];
    var p = rule.params;
    if (rule.kind === 'duration_max') {
      drafts.filter(function (d) { return /^edit-/.test(d.workflowId || ''); }).forEach(function (d) {
        var seconds = Number(ctx.durationSeconds) || durationIn(checklistText(d));
        if (!seconds) return;
        var item = (d.checklist || []).filter(function (x) { return /导出|成片|时长/.test(x.title + x.standard); })[0] || d.checklist[0] || { title: '成片' };
        out.push(result(entry, rule, seconds <= p.seconds, d.title + ' / ' + item.title, seconds, p.seconds,
          seconds <= p.seconds ? '已按『口播 ≤' + p.seconds + 's』设置成片判定标准' : '实际 ' + seconds + 's，超过时长上限 ' + p.seconds + 's'));
      });
    } else if (rule.kind === 'forbidden_terms') {
      drafts.forEach(function (d) {
        var text = checklistText(d);
        p.terms.forEach(function (term) {
          if (text.indexOf(term) !== -1) out.push(result(entry, rule, false, d.title, term, '禁用「' + term + '」', '计划中出现禁用表达「' + term + '」'));
        });
      });
    } else if (rule.kind === 'required_terms') {
      var allText = drafts.map(checklistText).join(' ');
      p.terms.forEach(function (term) {
        if (allText.indexOf(term) === -1) {
          var target = drafts.filter(function (d) { return d.delivery; })[0] || drafts[0];
          if (target) out.push(result(entry, rule, false, target.title, term, '必须出现「' + term + '」', '计划未安排必需表达「' + term + '」'));
        }
      });
    } else if (rule.kind === 'required_elements') {
      p.elements.forEach(function (element) {
        var targets = drafts.filter(function (d) {
          if (element === '封面标题字') return d.workflowId === 'cover';
          if (element === '字幕' || element === '片尾引导') return /^edit-/.test(d.workflowId || '');
          return true;
        });
        targets.forEach(function (d) {
          var items = d.checklist || [];
          var item = items.filter(function (x) { return elementCovered(x.title + x.standard, element); })[0];
          out.push(result(entry, rule, !!item, d.title + ' / ' + (items[0] ? items[0].title : '成果要素'), item ? '已安排' : element, element,
            item ? '清单已包含组件「' + element + '」' : '清单未明确组件「' + element + '」'));
        });
      });
    } else if (rule.kind === 'word_count') {
      drafts.filter(function (d) { return /script|write/.test(d.workflowId || ''); }).forEach(function (d) {
        var match = checklistText(d).match(/(\d+)\s*字/);
        if (!match) return;
        var count = Number(match[1]);
        var expected = p.min + '–' + p.max + ' 字';
        out.push(result(entry, rule, count >= p.min && count <= p.max, d.title, count, expected,
          count >= p.min && count <= p.max ? '计划字数符合 ' + expected : '计划字数 ' + count + ' 超出 ' + expected));
      });
    } else if (rule.kind === 'deadline_rule') {
      var publishes = drafts.filter(function (d) { return /^publish-/.test(d.workflowId || '') && d.scheduledDay; });
      var reviews = drafts.filter(function (d) { return d.title.indexOf(p.task) !== -1 && d.scheduledDay; });
      publishes.forEach(function (publish) {
        var expectedDay = U.toISODate(U.addDays(U.parseISODate(publish.scheduledDay), -p.days));
        var review = reviews.slice().sort(function (a, b) { return a.scheduledDay < b.scheduledDay ? 1 : -1; })[0];
        var covered = !!review && review.scheduledDay <= expectedDay;
        out.push(result(entry, rule, covered, (review ? review.title : publish.title) + ' → ' + publish.title,
          review ? review.scheduledDay : '未安排', '不晚于 ' + expectedDay,
          covered ? p.task + '已在' + p.node + '前 ' + p.days + ' 天完成' : p.task + '未在' + p.node + '前 ' + p.days + ' 天完成'));
      });
    }
    return out;
  }

  K.checkPlan = function (drafts, ctx) {
    ctx = ctx || {};
    var out = [];
    matchingRules(ctx).forEach(function (entry) {
      rulesForEntry(entry).forEach(function (rule) {
        if (rule.scope !== 'submission') out = out.concat(checkPlanRule(entry, rule, drafts || [], ctx));
      });
    });
    return out;
  };

  K.submissionCompliance = function (task, submission) {
    var ctx = { domain: task.domain, subtype: task.videoType || task.subtype };
    var out = [];
    var content = String(submission.content || '');
    matchingRules(ctx).forEach(function (entry) {
      rulesForEntry(entry).forEach(function (rule) {
        if (rule.scope !== 'plan') out = out.concat(checkSubmissionRule(entry, rule, task, content));
      });
    });
    return out;
  };

  global.PWB = global.PWB || {};
  global.PWB.knowledge = K;
})(typeof window !== 'undefined' ? window : globalThis);
