/* AI 适配层：优先 OpenAI 兼容接口，失败自动回退本地规则引擎 */
(function (global) {
  'use strict';

  var U = global.PWB.util;
  var E = global.PWB.engine;

  var A = {};

  A.presets = {
    deepseek: {
      label: 'DeepSeek',
      baseURL: 'https://api.deepseek.com/v1',
      models: ['deepseek-flash', 'deepseek-v4-pro']
    }
  };

  A.normalizeModel = function (value) {
    var cleaned = String(value || '').replace(/\u3000/g, ' ').trim();
    var aliases = { 'deepseek-v4-flash': 'deepseek-flash' };
    var canonical = aliases[cleaned.toLowerCase()] || cleaned;
    A.presets.deepseek.models.forEach(function (name) {
      if (name.toLowerCase() === cleaned.toLowerCase()) canonical = name;
    });
    var corrected = canonical !== cleaned;
    return {
      model: canonical,
      corrected: corrected,
      supported: A.presets.deepseek.models.indexOf(canonical) !== -1,
      message: corrected ? '已将模型名修正为 ' + canonical : ''
    };
  };

  function parseAvailableModels(text) {
    var match = String(text || '').match(/supported API model names are\s+([^."}]+)/i);
    if (!match) return [];
    return match[1].split(/,|，|\band\b/i).map(function (x) { return x.trim(); })
      .filter(function (x) { return /^[a-z0-9._-]+$/i.test(x); });
  }

  A.classifyError = function (error) {
    error = error || {};
    var raw = String(error.body || error.message || error || '');
    var status = Number(error.status || (raw.match(/HTTP\s+(\d{3})/i) || [])[1]) || 0;
    var availableModels = parseAvailableModels(raw);
    var info = { status: status, kind: 'unknown', availableModels: availableModels, suggestedModel: availableModels[0] || '' };
    if (status === 400) {
      info.kind = 'bad_request';
      info.message = 'HTTP 400：模型名或参数不被支持。' + (availableModels.length ? '服务端可用模型：' + availableModels.join('、') + '。' : '') + '请改用可用模型或检查请求参数。';
    } else if (status === 401) {
      info.kind = 'unauthorized';
      info.message = 'HTTP 401：API Key 密钥无效，请重新检查并粘贴正确密钥。';
    } else if (status === 403) {
      info.kind = 'forbidden';
      info.message = 'HTTP 403：当前密钥无权限访问该模型或端点，请检查账号权限。';
    } else if (status === 404) {
      info.kind = 'not_found';
      info.message = 'HTTP 404：端点路径错误，请检查 Base URL 是否包含正确的 /v1 路径。';
    } else if (status === 429) {
      info.kind = 'rate_limited';
      info.message = 'HTTP 429：请求被限流，请稍后重试或降低请求频率。';
    } else if (!status || /Failed to fetch|NetworkError|fetch|abort/i.test(raw)) {
      info.kind = 'network';
      info.message = '网络/跨域失败：请检查网络、Base URL 与浏览器 CORS 设置。';
    } else {
      info.message = (status ? 'HTTP ' + status + '：' : '') + (raw || '在线模型调用失败。');
    }
    return info;
  };

  function configured(settings) {
    return !!(settings && settings.useOnline && settings.baseURL && settings.model && settings.apiKey);
  }

  A.configured = configured;

  A.label = function (settings) {
    return configured(settings) ? '在线模型 · ' + A.normalizeModel(settings.model).model : '本地引擎';
  };

  function normalizeBase(baseURL) {
    var b = String(baseURL || '').trim().replace(/\/+$/, '');
    if (!b) return '';
    if (/\/chat\/completions$/.test(b)) return b;
    if (/\/v1$/.test(b)) return b + '/chat/completions';
    return b + '/v1/chat/completions';
  }

  function extractJSON(text) {
    var s = String(text || '').trim();
    s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    try { return JSON.parse(s); } catch (e) { /* continue */ }
    var start = s.indexOf('{');
    var end = s.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try { return JSON.parse(s.slice(start, end + 1)); } catch (e2) { /* ignore */ }
    }
    throw new Error('模型返回的不是有效 JSON');
  }

  async function requestModel(settings, messages, temperature, maxTokens) {
    if (!global.fetch) throw new Error('当前环境不支持 fetch');
    var controller = global.AbortController ? new global.AbortController() : null;
    var timer = setTimeout(function () { if (controller) controller.abort(); }, 30000);
    var payload = {
      model: A.normalizeModel(settings.model).model,
      temperature: temperature == null ? 0.2 : temperature,
      messages: messages
    };
    if (maxTokens) payload.max_tokens = maxTokens;
    try {
      var res = await global.fetch(normalizeBase(settings.baseURL), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + settings.apiKey
        },
        body: JSON.stringify(payload),
        signal: controller ? controller.signal : undefined
      });
      if (!res.ok) {
        var body = '';
        try { body = await res.text(); } catch (e) { /* ignore */ }
        var httpError = new Error('HTTP ' + res.status);
        httpError.status = res.status;
        httpError.body = body;
        throw httpError;
      }
      var data = await res.json();
      var content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!content) throw new Error('模型未返回内容');
      return { content: content, status: res.status || 200 };
    } finally {
      clearTimeout(timer);
    }
  }

  async function callModel(settings, messages, temperature) {
    var result = await requestModel(settings, messages, temperature);
    return result.content;
  }

  A.testConnection = async function (settings) {
    try {
      var result = await requestModel(settings, [{ role: 'user', content: 'ping' }], 0, 1);
      return { ok: true, status: result.status, summary: 'HTTP ' + result.status + ' · 返回：' + result.content.slice(0, 100) };
    } catch (e) {
      var info = A.classifyError(e);
      return {
        ok: false,
        status: info.status || 0,
        summary: info.message,
        suggestedModel: info.suggestedModel,
        availableModels: info.availableModels
      };
    }
  };

  function sanitizeDrafts(rawTasks) {
    if (!Array.isArray(rawTasks) || !rawTasks.length) return null;
    var drafts = rawTasks.slice(0, 6).map(function (t) {
      if (!t || !t.title) return null;
      var criteria = (Array.isArray(t.criteria) ? t.criteria : []).slice(0, 4).map(function (c) {
        if (typeof c === 'string') return { text: c, critical: false, keywords: [] };
        return {
          text: String(c.text || c.name || ''),
          critical: !!c.critical,
          keywords: Array.isArray(c.keywords) ? c.keywords.filter(function (k) { return typeof k === 'string'; }) : []
        };
      }).filter(function (c) { return c.text; });
      if (criteria.length < 2) return null;
      if (!criteria.some(function (c) { return c.critical; })) criteria[0].critical = true;
      var est = Number(t.estimate);
      if (!isFinite(est) || est <= 0) est = 2;
      return {
        title: String(t.title).slice(0, 60),
        deliverable: String(t.deliverable || '可交付的成果'),
        estimate: Math.max(0.5, U.round1(est)),
        criteria: criteria
      };
    }).filter(Boolean);
    return drafts.length ? drafts : null;
  }

  /** 任务拆解：在线上失败时回退本地 */
  A.breakdown = async function (text, ctx, settings) {
    var local = E.breakdown(text, ctx);
    if (!configured(settings)) return local;

    try {
      var sys = [
        '你是单人手工作台里的任务拆解助手。把用户的一句话工作目标拆成 2–5 个可执行任务。',
        '严格输出 JSON，不要输出解释。JSON 结构：',
        '{"summary":"一句话概述","tasks":[{"title":"任务标题","deliverable":"产出物","estimate":小时数,"criteria":[{"text":"可判定验收点","critical":true或false,"keywords":["2-4个用于核验的中文关键词"]}]}]}',
        '要求：每个任务 2–4 条验收点，至少 1 条 critical；验收点必须具体、可判定；总工时控制在用户要求范围内。'
      ].join('\n');
      var user = '当前日期：' + U.todayISO() + '\n用户任务：' + text;
      var content = await callModel(settings, [
        { role: 'system', content: sys },
        { role: 'user', content: user }
      ], 0.2);
      var data = extractJSON(content);
      var drafts = sanitizeDrafts(data.tasks);
      if (!drafts) throw new Error('模型返回的任务结构不完整');
      var total = U.round1(drafts.reduce(function (s, d) { return s + d.estimate; }, 0));
      return {
        mode: 'online',
        engineLabel: '在线模型 · ' + A.normalizeModel(settings.model).model,
        domain: local.domain,
        domainLabel: local.domainLabel,
        subject: local.subject,
        drafts: drafts,
        total: total,
        targetWeek: local.targetWeek,
        summary: String(data.summary || local.summary),
        replyText: '已通过在线模型拆成 ' + drafts.length + ' 个任务，合计 ' + total + ' 小时。确认前不会写入进度页。'
      };
    } catch (e) {
      local.fallback = A.classifyError(e);
      local.fallbackReason = '在线模型调用失败：' + local.fallback.message + ' 已自动回退本地引擎。';
      return local;
    }
  };

  function enrichReview(task, submission, review) {
    if (!global.PWB.knowledge) return review;
    review.knowledgeRefs = (task.references && task.references.length) ? task.references : global.PWB.knowledge.recommendSync({
      text: task.parentTitle + ' ' + task.title,
      domain: task.domain,
      subtype: task.videoType || task.subtype || ''
    });
    review.compliance = global.PWB.knowledge.submissionCompliance(task, submission);
    var issues = review.compliance.filter(function (x) { return x.severity !== 'pass'; });
    if (issues.length) review.reason += ' 合规提示：' + issues.map(function (x) { return x.location + '——' + x.message; }).join('；');
    return review;
  }

  /** 审核：在线判定结果也要覆盖全部验收点，并由关键项本地复核结论 */
  A.review = async function (task, submission, settings) {
    if (!configured(settings)) return enrichReview(task, submission, E.review(task, submission));

    try {
      var sys = [
        '你是严格但公正的成果审核员。根据任务的验收点逐条判断提交的成果是否通过。',
        '规则：采用盲审，只看成果正文、链接和文件名中的具体证据；不要读取或假设用户自评与验收点勾选。',
        '严格输出 JSON：{"results":[{"id":"验收点id","pass":true或false,"hits":["命中的证据词"],"note":"一句话说明"}],"reason":"总体理由"}',
        '必须覆盖输入中的每一个验收点 id，不得遗漏。'
      ].join('\n');
      var taskPayload = {
        title: task.title,
        deliverable: task.deliverable,
        criteria: task.criteria.map(function (c) { return { id: c.id, text: c.text, critical: !!c.critical }; })
      };
      var reviewChecklist = Array.isArray(task.checklist) ? task.checklist : [];
      taskPayload.checklistSummary = {
        completed: reviewChecklist.filter(function (x) { return x.done; }).length,
        total: reviewChecklist.length,
        note: '仅作辅助，不替代成果证据'
      };
      var subPayload = {
        content: submission.content,
        link: submission.link,
        files: submission.files
      };
      var content = await callModel(settings, [
        { role: 'system', content: sys },
        { role: 'user', content: '任务：\n' + JSON.stringify(taskPayload, null, 2) + '\n\n提交：\n' + JSON.stringify(subPayload, null, 2) }
      ], 0.1);
      var data = extractJSON(content);
      if (!Array.isArray(data.results)) throw new Error('模型返回缺少 results');

      var byId = {};
      data.results.forEach(function (r) { if (r && r.id) byId[r.id] = r; });
      var missingIds = task.criteria.filter(function (c) { return !byId[c.id]; });
      if (missingIds.length) throw new Error('模型未覆盖全部验收点');

      var results = task.criteria.map(function (c) {
        var r = byId[c.id];
        return {
          id: c.id,
          text: c.text,
          critical: !!c.critical,
          pass: !!r.pass,
          hits: Array.isArray(r.hits) ? r.hits.slice(0, 4) : [],
          note: String(r.note || '')
        };
      });
      var criticalFailed = results.filter(function (r) { return r.critical && !r.pass; });
      var missing = results.filter(function (r) { return !r.pass; });
      var passed = results.length - missing.length;
      var verdict = criticalFailed.length ? 'fail' : 'pass';
      var reason = String(data.reason || '');
      if (verdict === 'pass' && criticalFailed.length === 0) {
        reason = (reason ? reason + ' ' : '') + '关键验收点全部命中，判定完成。';
      } else if (verdict === 'fail') {
        reason = (reason ? reason + ' ' : '') + '关键项缺失：' + criticalFailed.map(function (r) { return '「' + r.text + '」'; }).join('、') + '。';
      }
      if (!reason) reason = verdict === 'pass' ? '验收点通过，判定完成。' : '存在关键验收点缺失。';
      if (reviewChecklist.length) {
        reason += ' 清单已完成 ' + taskPayload.checklistSummary.completed + '/' + reviewChecklist.length + '（仅作辅助，不替代成果证据）。';
      }

      return enrichReview(task, submission, {
        verdict: verdict,
        results: results,
        score: { passed: passed, total: results.length },
        missing: missing,
        criticalFailed: criticalFailed,
        reason: reason,
        mode: 'online',
        engineLabel: '在线模型 · ' + settings.model
      });
    } catch (e) {
      var fallback = E.review(task, submission);
      fallback.fallback = A.classifyError(e);
      fallback.fallbackReason = '在线审核调用失败：' + fallback.fallback.message + ' 已自动回退本地引擎。';
      return enrichReview(task, submission, fallback);
    }
  };

  global.PWB = global.PWB || {};
  global.PWB.ai = A;
})(typeof window !== 'undefined' ? window : globalThis);
