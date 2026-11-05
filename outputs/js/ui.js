/* 视图层（一）：通用组件、外框、对话页 */
(function (global) {
  'use strict';

  var U = global.PWB.util;
  var S = global.PWB.store;
  var T = global.PWB.timing;
  var UI = global.PWB.ui = global.PWB.ui || {};

  function esc(s) { return U.escapeHtml(s); }
  function h(v) { return U.fmtHours(v); }
  function statusLabel(s) { return (S.STATUS_META[s] || {}).label || s; }

  UI.esc = esc;
  UI.h = h;
  UI.statusLabel = statusLabel;

  /* 内联线性图标：不加载图片、字体图标或外部资源 */
  var ICONS = {
    check: '<path d="M5 12l4 4L19 6"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/>',
    inbox: '<path d="M4 4h16v16H4z"/><path d="M4 14h4l2 3h4l2-3h4"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>'
  };
  UI.icon = function (name, cls) {
    return '<svg class="icon ' + (cls || '') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
      (ICONS[name] || ICONS.info) + '</svg>';
  };

  // 兼容旧调用：返回周容量信息（基准 / 加班 / 上限），cap 保留为周上限
  UI.capacity = function (state, weekKey) {
    var info = S.weekInfo(weekKey || U.currentWeekKey());
    return {
      used: info.used,
      cap: info.max,
      base: info.base,
      max: info.max,
      remaining: info.remaining,
      remainingBase: info.remainingBase,
      remainingOvertime: info.remainingOvertime,
      overtimeUsed: info.overtimeUsed,
      baseUsed: info.baseUsed,
      over: info.over,
      legacy: info.legacy,
      info: info
    };
  };

  UI.statusPill = function (status) {
    return '<span class="status-pill s-' + status + '"><i></i>' + statusLabel(status) + '</span>';
  };

  UI.renderTiming = function (t) {
    var actual = T.actualHours(t, T.now());
    var estimate = Number(t.estimatedHours) || Number(t.estimate) || 0;
    var overdue = actual > estimate && t.timingState !== '已结束';
    var persistent = overdue && t.snoozeCount >= S.getConfig().snoozeLimit;
    var period = t.timingState === '计时中' ? T.period(S.getConfig(), T.now()) : null;
    return '<span class="timing-meta' + (t.timingState === '计时中' ? ' is-running' : '') + (overdue ? ' is-overdue' : '') + '">' +
      '<i></i>' + esc(t.timingState) + (period && period.code === 'overtime' ? ' · 加班' : '') + ' · 已用 ' + T.formatDuration(actual) + ' / 计划 ' + T.formatDuration(estimate) + '</span>' +
      (persistent ? '<em class="timing-overdue-badge">超时 · 待处理</em>' : '');
  };

  UI.listProgress = function (t) {
    var items = Array.isArray(t.checklist) ? t.checklist : [];
    if (items.length) {
      return { completed: items.filter(function (x) { return x.done; }).length, total: items.length, label: '清单' };
    }
    var total = t.criteria.length;
    var completed = 0;
    if (t.status === 'done') completed = total;
    else if (t.reviews && t.reviews.length) {
      var latest = t.reviews[t.reviews.length - 1];
      completed = (latest.results || []).filter(function (r) { return r.pass; }).length;
    }
    return { completed: completed, total: total, label: '验收' };
  };

  function complianceItems(compliance, violationsOnly) {
    var list = (compliance || []).filter(function (x) { return !violationsOnly || x.severity !== 'pass'; });
    if (!list.length) return violationsOnly ? '' : '<p class="advice-empty">没有命中的合规问题。</p>';
    return list.map(function (x) {
      var level = x.severity === 'pass' ? 'pass' : x.severity === 'block' ? 'block' : 'warn';
      var label = level === 'block' ? '阻断' : level === 'warn' ? '提醒' : '符合';
      return '<div class="compliance-item is-' + level + '"><b><em>' + label + '</em>' + esc(x.location) + '</b>' +
        '<span>' + esc(x.message) + '</span><small>依据：' + esc(x.ruleTitle) + '</small></div>';
    }).join('');
  }

  UI.renderComplianceOnly = function (compliance) {
    var html = complianceItems(compliance, true);
    return html ? '<div class="compliance-list submit-compliance-list"><h4>提交前合规检查</h4>' + html + '</div>' : '';
  };

  UI.renderKnowledgeAdvice = function (refs, compliance) {
    refs = refs || [];
    var refHtml = refs.length ? refs.slice(0, 3).map(function (r) {
      var source = (r.citationSources || []).join('、');
      return '<div class="advice-item"><div><b>' + esc(r.entry.title) + '</b><span>' + esc(r.reason) + '</span>' +
        '<small>' + esc((r.layerLabel || '知识库') + ' · ' + (r.statusLabel || '') + (source ? ' · 引用：' + source : '')) + '</small></div><em>' + r.score.toFixed(2) + '</em></div>';
    }).join('') : '<p class="advice-empty">没有相似度达标的知识条目，未做推荐。</p>';
    return '<section class="knowledge-advice"><div class="advice-head"><b>参考与建议</b><span>本地知识库 · 最多 3 条</span></div>' +
      '<div class="advice-list">' + refHtml + '</div>' +
      '<div class="compliance-list"><h4>合规提示</h4>' + complianceItems(compliance, false) + '</div></section>';
  };

  UI.renderFallback = function (fallback) {
    if (!fallback) return '';
    return '<div class="online-fallback"><span>' + esc(fallback.message || '在线调用失败，已回退本地引擎。') + '</span>' +
      (fallback.suggestedModel ? '<button class="text-btn" data-action="use-suggested-model" data-model="' + esc(fallback.suggestedModel) + '">一键改用 ' + esc(fallback.suggestedModel) + '</button>' : '') + '</div>';
  };

  UI.nextAction = function (t) {
    if (t.status === 'todo') return { action: 'start-task', label: '开始做', primary: true };
    if (t.status === 'doing') return { action: 'submit-task', label: '提交成果', primary: true };
    if (t.status === 'rework') return { action: 'rework-task', label: '开始返工', primary: true };
    if (t.status === 'review') return { action: 'open-task', label: '等待审核', primary: false, disabled: true };
    return null;
  };

  /* 外框与侧栏 */
  UI.renderShell = function (state, view) {
    var current = U.currentWeekKey();
    var info = UI.capacity(state, current);
    var pct = info.max > 0 ? Math.min(100, (info.used / info.max) * 100) : 0;

    Array.prototype.forEach.call(document.querySelectorAll('[data-route]'), function (el) {
      el.classList.toggle('is-active', el.getAttribute('data-route') === view.route);
    });
    ['today', 'chat', 'tasks', 'knowledge', 'settings'].forEach(function (r) {
      var page = document.getElementById('page-' + r);
      if (!page) return;
      page.classList.toggle('is-active', view.route === r);
      page.hidden = view.route !== r;
    });

    var railCap = document.getElementById('rail-capacity');
    if (railCap) {
      railCap.innerHTML = '<b>' + info.used + '</b><span>/ 基准 ' + info.base + 'h</span>';
      railCap.title = '本周已排 ' + info.used + 'h，基准 ' + info.base + 'h，上限 ' + info.max + 'h' +
        (info.overtimeUsed > 0 ? '，其中加班 ' + info.overtimeUsed + 'h' : '');
    }
    var fill = document.getElementById('rail-meter-fill');
    if (fill) {
      fill.style.width = pct + '%';
      fill.classList.toggle('is-full', pct >= 100);
    }

    var online = global.PWB.ai.configured(state.settings);
    var label = global.PWB.ai.label(state.settings);
    var railMode = document.getElementById('rail-ai-mode');
    if (railMode) {
      railMode.classList.toggle('is-online', online);
      railMode.querySelector('span').textContent = label;
      railMode.title = online ? '已配置在线模型，失败会自动回退本地引擎' : '无需 API Key 的本地规则引擎';
    }
    Array.prototype.forEach.call(document.querySelectorAll('.mode-chip'), function (el) {
      el.classList.toggle('is-online', online);
      el.innerHTML = '<i></i>' + esc(label);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.today-chip'), function (el) {
      var d = new Date();
      el.textContent = (d.getMonth() + 1) + '月' + d.getDate() + '日 · ' + U.weekdayName(d);
    });
    var titles = { chat: '对话与拆解', today: '今日焦点', tasks: '进度与容量', knowledge: '知识库', settings: '设置' };
    var commandTitle = document.getElementById('command-view-title');
    if (commandTitle) commandTitle.textContent = titles[view.route] || '棱镜台';
    var themeBtn = document.getElementById('btn-theme');
    if (themeBtn) {
      var light = document.documentElement.getAttribute('data-theme') === 'light';
      themeBtn.setAttribute('aria-label', light ? '切换深色主题' : '切换浅色主题');
      themeBtn.title = light ? '切换深色主题' : '切换浅色主题';
    }
  };

  /* 对话页 */
  var QUICK_PROMPTS = [
    '帮我拆解：写一份 Q4 业务复盘报告',
    '今天还能干什么？',
    '本周还剩多少时间？',
    '新增临时任务：整理竞品资料，2 小时',
    '为什么任务被打回？'
  ];

  function renderMessage(m, state) {
    if (m.role === 'user') {
      return '<div class="msg msg-user" data-msg-id="' + m.id + '">' +
        '<div class="msg-body"><div class="bubble-user">' + U.nl2br(m.text) + '</div>' +
        '<div class="msg-meta"><span>' + U.fmtTime(m.at) + '</span></div></div></div>';
    }
    var card = m.card ? renderCard(m.card, m.id, state) : '';
    var engine = m.engineLabel ? '<span class="msg-engine">' + esc(m.engineLabel) + '</span>' : '';
    var body = m.text ? '<div class="bubble-ai">' + U.nl2br(m.text) + '</div>' : '';
    if (m.kind === 'receipt') {
      body = '<div class="receipt"><div class="receipt-label">' + UI.icon('check', 'icon-sm') + ' 操作回执</div><div class="receipt-text">' + U.nl2br(m.text) + '</div></div>';
    }
    if (m.pending) {
      body = '<div class="bubble-ai typing"><i></i><i></i><i></i><span>正在处理</span></div>';
    }
    return '<div class="msg msg-ai" data-msg-id="' + m.id + '">' +
      '<div class="ai-avatar"><img class="logo-mark" src="assets/logo-ui.svg" alt=""></div>' +
      '<div class="msg-body">' + body + card +
      '<div class="msg-meta"><span>' + U.fmtTime(m.at) + '</span>' + engine + '</div></div></div>';
  }

  function renderCard(card, msgId, state) {
    if (!card) return '';
    if (card.type === 'clarify') return renderClarify(card, msgId);
    if (card.type === 'proposal') return renderProposal(card, msgId, state);
    if (card.type === 'tradeoff') return renderTradeoff(card, msgId, state);
    if (card.type === 'timing-overflow') return renderTimingOverflow(card, msgId);
    if (card.type === 'review') return renderReviewCard(card);
    return '';
  }

  function dayText(iso) {
    var d = U.parseISODate(iso);
    if (!d) return '日期待定';
    return U.weekdayName(d) + ' ' + (d.getMonth() + 1) + '/' + d.getDate();
  }

  function renderClarify(card, msgId) {
    if (card.status === 'done') {
      return '<div class="ai-card clarify-card is-done"><div class="card-kicker">类型已确认</div><div class="card-note">按「' + esc(card.answer) + '」继续生成计划。</div></div>';
    }
    return '<div class="ai-card clarify-card"><div class="card-head"><div><div class="card-kicker">只需确认一项</div>' +
      '<div class="card-title">' + esc(card.question) + '</div></div></div>' +
      '<div class="clarify-options">' + card.options.map(function (o) {
        return '<button class="clarify-option" data-action="answer-clarify" data-msg="' + msgId + '" data-value="' + esc(o.value) + '">' + esc(o.label) + '</button>';
      }).join('') + '</div>' +
      '<div class="card-foot"><span class="card-note">选错可返回重选；也可以跳过，使用默认类型。</span>' +
      '<button class="text-btn" data-action="answer-clarify" data-msg="' + msgId + '" data-value="' + esc(card.defaultValue) + '">跳过，按' + esc(card.defaultValue) + '继续</button></div></div>';
  }

  function renderProposal(card, msgId, state) {
    var weekKey = card.weekKey || U.currentWeekKey();
    var info = UI.capacity(state, weekKey);
    var locked = card.status === 'created' || card.status === 'rejected';
    var selected = card.drafts.filter(function (d) { return d.selected !== false; });
    var summary = global.PWB.planner.summarize(selected, weekKey);
    var total = U.round1(card.drafts.reduce(function (s, d) { return s + d.estimate; }, 0));
    var fits = selected.length > 0 && summary.ok;
    var created = card.status === 'created';
    var rejected = card.status === 'rejected';
    var remBase = U.round1(Math.max(0, info.base - summary.usedAfter));
    var remOt = U.round1(Math.max(0, info.max - Math.max(summary.usedAfter, info.base)));
    var byWorkflow = {};
    card.drafts.forEach(function (d) { byWorkflow[d.workflowId] = d; });

    var options = [U.currentWeekKey(), U.nextWeekKey()].map(function (wk, i) {
      return '<option value="' + wk + '"' + (wk === weekKey ? ' selected' : '') + '>' +
        (i === 0 ? '本周' : '下周') + ' · ' + U.weekRangeLabel(wk) + '</option>';
    }).join('');

    function dependencyText(d) {
      if (!d.dependsOn || !d.dependsOn.length) return '无前置';
      return '前置：' + d.dependsOn.map(function (id) {
        return byWorkflow[id] ? byWorkflow[id].title : id;
      }).join('、');
    }

    var groups = {};
    card.drafts.forEach(function (d, i) {
      var key = d.scheduledDay || 'pending';
      if (!groups[key]) groups[key] = [];
      groups[key].push({ draft: d, index: i });
    });
    var draftsHtml = Object.keys(groups).sort(function (a, b) {
      if (a === 'pending') return 1;
      if (b === 'pending') return -1;
      return a < b ? -1 : 1;
    }).map(function (key) {
      var items = groups[key];
      var dayHours = U.round1(items.reduce(function (s, x) { return s + x.draft.estimate; }, 0));
      var rows = items.map(function (item) {
        var d = item.draft;
        var i = item.index;
        var crit = d.criteria.map(function (c) {
          return '<li><span class="crit-dot"></span><span>' + esc(c.text) + '</span>' +
            (c.critical ? '<em class="crit-key">关键</em>' : '') + '</li>';
        }).join('');
        var checklistHtml = (d.checklist && d.checklist.length) ? '<details class="draft-items"><summary>检查清单 <b>' + d.checklist.length + ' 项</b></summary><ul>' +
          d.checklist.map(function (item) {
            return '<li><span>' + esc(item.title) + '</span><small>' + esc(item.standard) + (item.minutes ? ' · 约 ' + item.minutes + ' 分钟' : '') + '</small></li>';
          }).join('') + '</ul></details>' : '';
        return '<div class="draft' + (d.selected === false ? ' is-unselected' : '') + '" data-workflow-id="' + esc(d.workflowId || '') + '">' +
          '<div class="draft-top"><label class="draft-check" title="选择是否创建此任务"><input type="checkbox" data-draft-index="' + i + '" data-msg="' + msgId + '"' +
            (d.selected === false ? '' : ' checked') + (locked ? ' disabled' : '') + '><span class="check-box">' + UI.icon('check') + '</span></label>' +
          '<span class="draft-index">' + String(i + 1).padStart(2, '0') + '</span>' +
          '<input class="draft-title-input" data-draft-title data-index="' + i + '" data-msg="' + msgId + '" value="' + esc(d.title) + '"' + (locked ? ' disabled' : '') + ' aria-label="子任务名称">' +
          '<input class="draft-hours draft-hours-input" type="number" min="0.5" max="11" step="0.5" data-draft-hours data-index="' + i + '" data-msg="' + msgId + '" value="' + d.estimate + '"' + (locked ? ' disabled' : '') + ' aria-label="预计工时"><span class="draft-unit">h</span></div>' +
          '<div class="draft-deliverable">产出：' + esc(d.deliverable) + '</div>' +
          '<div class="draft-schedule"><label>日期 <input type="date" data-draft-day data-index="' + i + '" data-msg="' + msgId + '" value="' + esc(d.scheduledDay || '') + '"' + (locked ? ' disabled' : '') + '></label>' +
          '<span class="draft-dependency">' + esc(dependencyText(d)) + '</span>' + (d.delivery ? '<em class="delivery-tag">交付节点</em>' : '') + '</div>' +
          '<ul class="crit-list">' + crit + '</ul>' + checklistHtml + '</div>';
      }).join('');
      return '<section class="plan-day-group"><div class="plan-day-title"><b>' + esc(dayText(key)) + '</b><span>' + items.length + ' 项 · ' + dayHours + 'h</span></div>' + rows + '</section>';
    }).join('');

    var summaryHtml = '<div class="plan-summary">' +
      '<span><b>' + summary.count + '</b><em>子任务</em></span>' +
      '<span><b>' + summary.total + 'h</b><em>合计工时</em></span>' +
      '<span><b>' + summary.days + '</b><em>占用天数</em></span>' +
      '<span><b>' + summary.busiestHours + 'h</b><em>最重 ' + (summary.busiestDay ? esc(dayText(summary.busiestDay)) : '—') + '</em></span>' +
      '<span class="' + (summary.over > 0 ? 'is-over' : '') + '"><b>' + esc(summary.capacityLabel) + '</b><em>容量校验</em></span></div>';
    var variantHtml = (card.variants && !locked) ? '<div class="variant-tabs">' + card.variants.map(function (v) {
      var publishDays = v.drafts.filter(function (d) { return /^publish-\d+$/.test(d.workflowId || ''); }).map(function (d) { return dayText(d.scheduledDay); });
      var rhythmMeta = '发布：' + (publishDays.length ? publishDays.join('、') : '无发布节点') + ' · 工时 ' + v.summary.total + 'h';
      return '<button class="variant-tab' + ((card.selectedVariant || 'standard') === v.id ? ' is-active' : '') + '" data-action="select-variant" data-msg="' + msgId + '" data-variant="' + v.id + '">' +
        '<b>' + esc(v.label) + '</b><span>' + esc(v.description) + '</span><small>' + esc(rhythmMeta) + '</small></button>';
    }).join('') + '</div>' : '';
    var capLine = '已排 ' + info.used + ' / 基准 ' + info.base + ' / 上限 ' + info.max + 'h · 选中 ' + summary.total + 'h';
    var issueText = summary.issues.length ? summary.issues.join('；') : '';
    var footer;
    if (created) {
      footer = '<div class="card-created"><span>' + UI.icon('check', 'icon-sm') + '已创建 ' + (card.createdCount || selected.length) + ' 个任务并写入进度页</span><button class="text-btn" data-route="tasks">去处理任务' + UI.icon('arrow', 'icon-sm') + '</button></div>';
    } else if (rejected) {
      footer = '<div class="card-created is-rejected"><span>' + UI.icon('close', 'icon-sm') + '已全部拒绝，未写入任何任务</span></div>';
    } else {
      footer = '<div class="card-foot">' +
        '<div class="foot-left"><label class="select-label">排入 <select data-proposal-week data-msg="' + msgId + '">' + options + '</select></label>' +
        '<span class="cap-line ' + (fits ? '' : 'is-over') + '">' + capLine + '</span></div>' +
        '<div class="proposal-actions"><button class="ghost-btn" data-action="reject-proposal" data-msg="' + msgId + '">全部拒绝</button>' +
        '<button class="primary-btn" data-action="confirm-proposal" data-msg="' + msgId + '"' + (fits ? '' : ' disabled') + '>批准选中 ' + selected.length + ' 条</button></div>' +
        '</div>' +
        (!selected.length
          ? '<div class="card-warning">至少选择一条任务才能批准；全部拒绝不会写入任务。</div>'
          : (fits
            ? '<div class="card-note">只创建勾选任务；创建后基准剩余 ' + remBase + 'h，加班剩余 ' + remOt + 'h。确认前不会写入进度页。</div>'
            : '<div class="card-warning">' + esc(issueText || '当前计划无法通过容量或依赖校验，请改期、改工时或取消部分条目。') + '</div>'));
    }

    return '<div class="ai-card proposal-card' + (created ? ' is-created' : '') + (rejected ? ' is-rejected' : '') + '">' +
      '<div class="card-head"><div><div class="card-kicker">领域工作流 · 按天计划</div>' +
      '<div class="card-title">' + esc(card.subject || '待确认的任务') + '</div></div>' +
      '<span class="mode-tag">' + esc(card.engineLabel || '本地引擎') + '</span></div>' +
      UI.renderFallback(card.fallback) + summaryHtml + variantHtml + UI.renderKnowledgeAdvice(card.references, card.compliance) +
      '<div class="draft-list">' + draftsHtml + '</div>' +
      '<div class="proposal-total"><span>共 ' + card.drafts.length + ' 个任务 · 选中 ' + selected.length + ' 个</span><b>' + total + ' 小时</b>' +
      (locked ? '' : '<button class="text-btn" data-action="add-draft" data-msg="' + msgId + '">加一条</button>') + '</div>' +
      footer + '</div>';
  }

  function renderTradeoff(card, msgId) {
    if (card.status === 'done') {
      return '<div class="ai-card tradeoff-card is-done">' +
        '<div class="card-kicker">取舍已执行</div>' +
        '<div class="card-title">' + esc(card.appliedLabel || '已调整排期') + '</div>' +
        '<div class="card-note">临时任务「' + esc(card.newDraft.title) + '」已按选择处理。</div></div>';
    }
    var info = card.info || {};
    var dayFull = (info.dayOverflow || 0) > 0;
    var weekFull = (info.used || 0) + (info.need || 0) > (info.capacity || 0) + 0.001;
    var options = (card.options || []).map(function (o, i) {
      return '<button class="tradeoff-option" data-action="apply-tradeoff" data-msg="' + msgId + '" data-index="' + i + '">' +
        '<span>' + esc(o.label) + '</span><small>' + esc(o.detail || '') + '</small></button>';
    }).join('');
    var desc = '需要 ' + info.need + 'h，本周已排 ' + info.used + ' / 上限 ' + info.capacity +
      'h（基准 ' + info.base + 'h）' + (weekFull ? '，超配 <b>' + info.overflow + 'h</b>' : '') + '。' +
      (dayFull && !weekFull ? '目标日已到单日上限 ' + (info.dayOverflow + info.need) + 'h，可换到本周其他还有余额的工作日。' : '');
    return '<div class="ai-card tradeoff-card">' +
      '<div class="card-head"><div><div class="card-kicker warn">容量不足</div>' +
      '<div class="card-title">' + (dayFull && !weekFull ? '这一天排不下「' : '本周排不下「') + esc(card.newDraft.title) + '」</div></div>' +
      '<span class="hours-badge">' + h(card.newDraft.estimate) + '</span></div>' +
      '<p class="tradeoff-desc">' + desc + '选一个取舍方案，点一下立即执行。</p>' +
      '<div class="tradeoff-options">' + options + '</div>' +
      (options ? '' : '<div class="card-warning">本周无法腾出空间，建议先调整工时或把该任务放到下周。</div>') +
      '<div class="card-note">执行后会写入进度页，并在对话里给出操作回执。</div></div>';
  }

  function renderTimingOverflow(card, msgId) {
    if (card.status === 'done') {
      return '<div class="ai-card tradeoff-card is-done"><div class="card-kicker">计时加长已取消</div><div class="card-note">' + esc(card.appliedLabel || '保持原工时') + '</div></div>';
    }
    return '<div class="ai-card tradeoff-card timing-overflow-card"><div class="card-head"><div><div class="card-kicker warn">加长容量不足</div>' +
      '<div class="card-title">未修改任何排期</div></div><span class="hours-badge">+' + esc(T.formatDuration(card.extraHours)) + '</span></div>' +
      '<p class="tradeoff-desc">' + esc(card.error) + ' 可选择保持原工时，或去进度页调整其他任务后重试。</p>' +
      '<div class="tradeoff-options"><button class="tradeoff-option" data-route="tasks"><span>去进度页取舍</span><small>调整日期、工时或取消低优先级任务</small></button>' +
      '<button class="tradeoff-option" data-action="dismiss-timing-overflow" data-msg="' + msgId + '"><span>保持原工时</span><small>关闭本次加长，不改变任何任务</small></button></div></div>';
  }

  function renderReviewCard(card) {
    var pass = card.verdict === 'pass';
    var missing = (card.missing || []).map(function (m) {
      return '<li>' + esc(m.text) + (m.critical ? '<em class="crit-key">关键</em>' : '') + '</li>';
    }).join('');
    return '<div class="ai-card review-card ' + (pass ? 'is-pass' : 'is-fail') + '">' +
      '<div class="review-head"><span class="ai-avatar ai-avatar-sm verdict-mark"><img class="logo-mark" src="assets/logo-ui.svg" alt=""></span>' +
      '<div><div class="card-kicker">AI 审核 · ' + esc(card.engineLabel || '本地引擎') + '</div>' +
      '<div class="card-title">' + (pass ? '审核通过' : '已打回，需要返工') + '</div></div>' +
      '<span class="score-badge">' + card.score.passed + '/' + card.score.total + '</span></div>' +
      '<p class="review-reason">' + esc(card.reason) + '</p>' + UI.renderFallback(card.fallback) +
      (missing ? '<div class="review-missing"><b>未命中验收点</b><ul>' + missing + '</ul></div>' : '') +
      '<div class="card-foot"><span class="card-note">审核记录已永久保存在任务详情。</span>' +
      '<button class="text-btn" data-action="open-task" data-id="' + card.taskId + '">查看任务' + UI.icon('arrow', 'icon-sm') + '</button></div></div>';
  }

  function renderHistoryMessage(m, state) {
    var card = m.card || {};
    var label = card.status === 'created' ? '已生成计划' : (card.status === 'rejected' ? '已拒绝拆解' : '历史拆解');
    return '<details class="history-plan" data-msg-id="' + m.id + '">' +
      '<summary><span class="history-plan-label">' + UI.icon('check', 'icon-sm') + esc(label) + ' · ' + esc(card.subject || '工作拆解') + '</span>' +
      '<span class="history-plan-view">查看</span></summary>' +
      '<div class="history-plan-content">' + renderMessage(m, state) + '</div></details>';
  }

  UI.renderChat = function (state) {
    var log = document.getElementById('chat-log');
    if (!log) return;
    var messages = state.chat || [];
    var plans = messages.filter(function (m) { return m.card && m.card.type === 'proposal'; });
    var current = plans[plans.length - 1] || null;
    var openHistory = {};
    Array.prototype.forEach.call(log.querySelectorAll('.history-plan[open]'), function (el) {
      openHistory[el.getAttribute('data-msg-id')] = true;
    });
    var conversation = messages.map(function (m) {
      if (m.card && m.card.type === 'proposal') return current && m.id === current.id ? '' : renderHistoryMessage(m, state);
      return renderMessage(m, state);
    }).filter(Boolean).join('');
    log.innerHTML = conversation || '<div class="chat-empty"><span class="empty-mark">' + UI.icon('inbox') + '</span>' +
      '<h3>从一件真实工作开始</h3><p>说出目标、交付物或截止时间，我会先拆解并给出验收点；你确认后才会排入容量。</p>' +
      '<button class="primary-btn" data-action="quick" data-text="帮我拆解：写一份 Q4 业务复盘报告">拆解一个示例任务</button></div>';
    Array.prototype.forEach.call(log.querySelectorAll('.history-plan'), function (el) {
      if (openHistory[el.getAttribute('data-msg-id')]) el.open = true;
    });
    var planLog = document.getElementById('plan-log');
    if (planLog) {
      planLog.innerHTML = current
        ? renderMessage(current, state)
        : '<div class="plan-empty"><span class="card-kicker">AI 工作拆解</span><h3>当前还没有拆解</h3><p>输入一件新工作后，最新计划会显示在这里；较早拆解会收进对话历史，仍可随时回看。</p></div>';
      planLog.setAttribute('data-current-proposal', current ? current.id : '');
    }

    var quick = document.getElementById('quick-row');
    if (quick) {
      quick.innerHTML = QUICK_PROMPTS.map(function (p) {
        return '<button class="quick-chip" data-action="quick" data-text="' + esc(p) + '">' + esc(p) + '</button>';
      }).join('');
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
