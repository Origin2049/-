/* 视图层（三）：任务详情、提交/排期/设置弹窗、Toast */
(function (global) {
  'use strict';

  var U = global.PWB.util;
  var S = global.PWB.store;
  var T = global.PWB.timing;
  var UI = global.PWB.ui = global.PWB.ui || {};
  var esc = UI.esc;
  var h = UI.h;

  function fmtRecordTime(at) {
    return U.fmtTime(at) + ' · ' + U.dayLabel(String(at).slice(0, 10));
  }

  function renderTimingDetail(task) {
    var actual = T.actualHours(task, T.now());
    var estimate = Number(task.estimatedHours) || Number(task.estimate) || 0;
    var ratio = estimate ? actual / estimate : 0;
    var calibration = S.calibrationFor(task);
    var calibrationText = T.calibrationText(calibration);
    return '<div class="timing-detail"><h4>工时 <span class="section-count">' + esc(task.timingState) + '</span></h4>' +
      '<div class="timing-detail-grid">' +
        '<div><span>开始</span><b>' + (task.startAt ? fmtRecordTime(task.startAt) : '—') + '</b></div>' +
        '<div><span>结束</span><b>' + (task.endAt ? fmtRecordTime(task.endAt) : '—') + '</b></div>' +
        '<div><span>实际 / 计划</span><b>' + T.formatDuration(actual) + ' / ' + T.formatDuration(estimate) + '</b></div>' +
        '<div><span>估时偏差</span><b>' + (task.startAt ? U.round1(ratio) + ' 倍' : '—') + '</b></div>' +
      '</div>' +
      '<div class="timing-pauses">暂停 ' + task.pauseRecords.length + ' 次 · 累计扣除 ' + T.formatDuration(task.pausedMs / 3600000) + '</div>' +
      (calibrationText ? '<p class="timing-calibration">' + esc(calibrationText) + '，已用于后续同类模板校准。</p>' : '') + '</div>';
  }

  /* ------------------------------------------------------------------ */
  /* 任务详情抽屉                                                        */
  /* ------------------------------------------------------------------ */

  function renderCriteriaRows(t) {
    return t.criteria.map(function (c, i) {
      return '<div class="detail-crit"><span class="crit-index">' + String(i + 1).padStart(2, '0') + '</span>' +
        '<span class="detail-crit-text">' + esc(c.text) + '</span>' +
        (c.critical ? '<em class="crit-key">关键</em>' : '<em class="crit-soft">辅助</em>') + '</div>';
    }).join('');
  }

  function renderChecklist(t) {
    var items = Array.isArray(t.checklist) ? t.checklist : [];
    if (!items.length) return '';
    var progress = UI.listProgress(t);
    var readOnly = t.status === 'done' || t.status === 'canceled';
    return '<section class="detail-section"><h3>检查清单 <span class="section-count">' + progress.completed + '/' + progress.total + '</span></h3>' +
      '<div class="detail-checklist">' + items.map(function (item) {
        return '<label class="checklist-item' + (item.done ? ' is-done' : '') + '">' +
          '<input type="checkbox" data-check-item data-task="' + t.id + '" data-item="' + item.id + '"' + (item.done ? ' checked' : '') + (readOnly ? ' disabled' : '') + '>' +
          '<span class="check-box">' + UI.icon('check') + '</span>' +
          '<span class="checklist-main"><b>' + esc(item.title) + '</b><span>' + esc(item.standard) + '</span>' +
          (item.doneAt ? '<small>完成于 ' + fmtRecordTime(item.doneAt) + '</small>' : '') + '</span>' +
          (item.minutes ? '<em>约 ' + item.minutes + ' 分钟</em>' : '') + '</label>';
      }).join('') + '</div></section>';
  }

  function renderSubmission(t, sub, idx) {
    var checked = (sub.checkedCriteria || []).map(function (id) {
      var c = t.criteria.filter(function (x) { return x.id === id; })[0];
      return '<span class="check-chip">' + UI.icon('check', 'icon-sm') + esc(c ? c.text : id) + '</span>';
    }).join('');
    var files = (sub.attachments && sub.attachments.length ? sub.attachments.map(function (f) {
      return '<button class="file-chip attachment-path" data-action="export-attachment" data-id="' + esc(f.id) + '" title="点击再导出 · ' + esc(f.path || f.name) + '">' + esc(f.path || f.name) + '</button>';
    }).join('') : (sub.files || []).map(function (f) { return '<span class="file-chip">' + esc(f) + '</span>'; }).join(''));
    var link = sub.link ? (/^https?:/i.test(sub.link)
      ? '<a class="sub-link" href="' + esc(sub.link) + '" target="_blank" rel="noopener">' + esc(sub.link) + '</a>'
      : '<span class="sub-link">' + esc(sub.link) + '</span>') : '';
    return '<div class="sub-block">' +
      '<div class="sub-head"><b>提交 ' + (idx + 1) + '</b><span>' + fmtRecordTime(sub.at) + '</span></div>' +
      '<div class="sub-content">' + U.nl2br(sub.content) + '</div>' +
      (link ? '<div class="sub-line">链接：' + link + '</div>' : '') +
      (files ? '<div class="sub-line">附件：' + files + '</div>' : '') +
      '<div class="sub-eval"><span>自评</span>' + esc(sub.selfEval) + '</div>' +
      (checked ? '<div class="sub-checks"><span>勾选完成：</span>' + checked + '</div>' : '<div class="sub-line muted">未勾选任何验收点</div>') +
      '</div>';
  }

  function renderReviewRecord(r) {
    var pass = r.verdict === 'pass';
    var rows = (r.results || []).map(function (x) {
      var hits = (x.hits || []).length ? '<span class="hits">命中：' + esc(x.hits.join('、')) + '</span>' : '';
      return '<div class="review-row ' + (x.pass ? 'is-pass' : 'is-fail') + '">' +
        '<span class="review-check">' + UI.icon(x.pass ? 'check' : 'close', 'icon-sm') + '</span>' +
        '<div class="review-row-body"><div class="review-row-text">' + esc(x.text) + (x.critical ? '<em class="crit-key">关键</em>' : '') + '</div>' +
        '<div class="review-row-note">' + esc(x.note) + ' ' + hits + '</div></div></div>';
    }).join('');
    return '<article class="review-record ' + (pass ? 'is-pass' : 'is-fail') + '">' +
      '<div class="review-record-head">' +
        '<span class="review-verdict">' + UI.icon(pass ? 'check' : 'close', 'icon-sm') + (pass ? '通过' : '打回') + '</span>' +
        '<span class="review-mode ' + (r.mode === 'online' ? 'is-online' : '') + '">' + esc(r.engineLabel || '本地引擎') + '</span>' +
        '<span class="review-time">' + fmtRecordTime(r.at) + '</span>' +
        '<span class="review-score">' + (r.score ? r.score.passed + '/' + r.score.total : '') + '</span>' +
      '</div>' +
      '<p class="review-record-reason">' + esc(r.reason) + '</p>' +
      '<div class="review-rows">' + rows + '</div></article>';
  }

  UI.renderDrawer = function (state, view) {
    var root = document.getElementById('drawer-root');
    if (!root) return;
    var task = view.drawerTaskId ? state.tasks.filter(function (t) { return t.id === view.drawerTaskId; })[0] : null;
    if (!task) { root.innerHTML = ''; return; }

    var latest = task.reviews.length ? task.reviews[task.reviews.length - 1] : null;
    var callout = '';
    if (task.status === 'rework' && latest) {
      callout = '<div class="callout danger"><div class="callout-title">返工清单</div><ul>' +
        (latest.missing || []).map(function (m) {
          return '<li>' + esc(m.text) + (m.critical ? ' <em class="crit-key">关键</em>' : '') + '</li>';
        }).join('') +
        '</ul><p>' + esc(latest.reason) + '</p></div>';
    }

    var actions = '';
    if (task.status === 'todo') {
      actions = '<button class="primary-btn" data-action="start-task" data-id="' + task.id + '">开始做</button>';
    } else if (task.status === 'doing') {
      actions = '<button class="primary-btn" data-action="submit-task" data-id="' + task.id + '">提交成果</button>';
    } else if (task.status === 'rework') {
      actions = '<button class="primary-btn" data-action="rework-task" data-id="' + task.id + '">开始返工</button>';
    } else if (task.status === 'review') {
      actions = '<button class="primary-btn" disabled>AI 审核中…</button>';
    } else if (task.status === 'done') {
      actions = '<button class="ghost-btn" data-action="close-drawer">关闭</button>';
    } else {
      actions = '<button class="ghost-btn" data-action="close-drawer">关闭</button>';
    }

    var secondary = '';
    if (task.timingState === '计时中') secondary += '<button class="ghost-btn" data-action="pause-timing" data-id="' + task.id + '">暂停计时</button>';
    if (task.timingState === '已暂停') secondary += '<button class="ghost-btn" data-action="resume-timing" data-id="' + task.id + '">恢复计时</button>';
    if (task.status !== 'done' && task.status !== 'canceled') {
      secondary += '<button class="ghost-btn" data-action="edit-schedule" data-id="' + task.id + '">调整排期 / 工时</button>';
    }
    if (['todo', 'doing', 'rework'].indexOf(task.status) !== -1) {
      secondary += '<button class="danger-btn" data-action="cancel-task" data-id="' + task.id + '">取消任务</button>';
    }

    var dayInfo = task.scheduledDay ? S.dayInfo(task.scheduledDay, task.weekStart) : null;
    var scheduleText = task.scheduledDay
      ? U.dayLabel(task.scheduledDay) + (dayInfo && dayInfo.overtimeUsed > 0 ? '（加班 ' + U.fmtHours(dayInfo.overtimeUsed) + '）' : '')
      : '本周 · 日期待定';

    var parentLine = task.parentTitle
      ? '<div class="drawer-parent">所属计划：<b>' + esc(task.parentTitle) + '</b><span>' + esc(scheduleText) + '</span></div>'
      : '';

    var subs = task.submissions.slice().reverse().map(function (s, i) {
      return renderSubmission(task, s, task.submissions.length - i - 1);
    }).join('');
    var reviewItems = task.reviews.slice().reverse().map(renderReviewRecord).join('');
    var reviews = reviewItems ? '<div class="review-timeline">' + reviewItems + '</div>' : '';
    var knowledgeRefs = (task.references && task.references.length) ? task.references : (latest && latest.knowledgeRefs) || [];
    var compliance = (task.compliance && task.compliance.length) ? task.compliance : (latest && latest.compliance) || [];
    var knowledgeAdvice = (knowledgeRefs.length || compliance.length) ? UI.renderKnowledgeAdvice(knowledgeRefs, compliance) : '';
    var history = task.history.slice().reverse().map(function (x) {
      return '<li><span>' + U.fmtTime(x.at) + '</span><b>' + esc(x.note || (x.from ? UI.statusLabel(x.from) + ' → ' + UI.statusLabel(x.to) : '')) + '</b></li>';
    }).join('');

    root.innerHTML = '<div class="drawer-backdrop" data-action="close-drawer"></div>' +
      '<aside class="drawer" role="dialog" aria-modal="true" aria-label="任务详情" tabindex="-1">' +
        '<div class="drawer-top">' +
          '<div class="drawer-kicker">任务详情 · ' + esc(U.weekRangeLabel(task.weekStart)) + '</div>' +
          parentLine +
          '<div class="drawer-title-row">' + UI.statusPill(task.status) +
            '<button class="icon-btn" data-action="close-drawer" aria-label="关闭">' + UI.icon('close') + '</button></div>' +
          '<h2 class="drawer-title">' + esc(task.title) + '</h2>' +
          '<div class="drawer-meta-grid">' +
            '<div><span>预估工时</span><b>' + h(task.estimate) + '</b></div>' +
            '<div><span>排期</span><b>' + esc(scheduleText) + '</b></div>' +
            '<div><span>提交 / 审核</span><b>' + task.submissions.length + ' / ' + task.reviews.length + '</b></div>' +
            '<div><span>创建时间</span><b>' + U.shortDayLabel(String(task.createdAt).slice(0, 10)) + '</b></div>' +
          '</div>' +
        '</div>' +
        '<div class="drawer-body"><div class="drawer-column drawer-left">' +
          callout +
          '<section class="detail-section"><h3>产出物</h3><p class="deliverable-box">' + esc(task.deliverable) + '</p>' + renderTimingDetail(task) + '</section>' +
          '<section class="detail-section"><h3>验收点 <span class="section-count">' + task.criteria.length + '</span></h3>' +
            '<div class="detail-criteria">' + renderCriteriaRows(task) + '</div></section>' +
          renderChecklist(task) + knowledgeAdvice +
          '</div><div class="drawer-column drawer-right">' +
          '<section class="detail-section"><h3>提交记录 <span class="section-count">' + task.submissions.length + '</span></h3>' +
            (subs || '<p class="empty-line">暂无提交记录。开始做 → 提交成果后会显示在这里。</p>') + '</section>' +
          '<section class="detail-section"><h3>审核记录 <span class="section-count">' + task.reviews.length + '</span></h3>' +
            (reviews || '<p class="empty-line">暂无审核记录。提交后 AI 会自动审核并留痕。</p>') + '</section>' +
          '<details class="history-block"><summary>操作历史 <span>' + task.history.length + '</span></summary>' +
            '<ul>' + history + '</ul></details>' +
        '</div></div>' +
        '<div class="drawer-foot"><div class="drawer-actions">' + actions + '</div><div class="drawer-secondary">' + secondary + '</div></div>' +
      '</aside>';
  };

  /* ------------------------------------------------------------------ */
  /* 弹窗                                                                */
  /* ------------------------------------------------------------------ */

  UI.openModal = function (html, cls) {
    var root = document.getElementById('modal-root');
    if (!root) return;
    root.innerHTML = '<div class="modal-backdrop" data-action="close-modal"></div>' +
      '<div class="modal-panel ' + (cls || '') + '" role="dialog" aria-modal="true">' + html + '</div>';
  };

  UI.closeModal = function () {
    var root = document.getElementById('modal-root');
    if (root) root.innerHTML = '';
  };

  UI.openSubmit = function (task, state, prefill) {
    prefill = prefill || {};
    var latest = task.reviews.length ? task.reviews[task.reviews.length - 1] : null;
    var rework = task.status === 'rework' && latest
      ? '<div class="callout danger compact"><div class="callout-title">上次被打回，请补齐</div><ul>' +
        (latest.missing || []).map(function (m) { return '<li>' + esc(m.text) + (m.critical ? '<em class="crit-key">关键</em>' : '') + '</li>'; }).join('') +
        '</ul></div>' : '';

    var missingCritical = (task.checklist || []).filter(function (x) { return x.critical && !x.done; }).length;
    var checklistWarning = missingCritical
      ? '<div class="submit-check-warning">还有 ' + missingCritical + ' 条关键清单未勾选。可以继续提交，但请确认成果内容已覆盖。</div>'
      : '';

    var checks = task.criteria.map(function (c) {
      return '<label class="check-row"><input type="checkbox" name="criteria" value="' + c.id + '">' +
        '<span class="check-box">' + UI.icon('check') + '</span><span class="check-text">' + esc(c.text) + '</span>' +
        (c.critical ? '<em class="crit-key">关键</em>' : '') + '</label>';
    }).join('');

    var online = global.PWB.ai.configured(state.settings);
    var preflight = global.PWB.knowledge ? global.PWB.knowledge.submissionCompliance(task, { content: prefill.content || '' }) : [];
    UI.openModal(
      '<div class="modal-head"><div><div class="card-kicker">提交成果</div><h2>' + esc(task.title) + '</h2></div>' +
      '<button class="icon-btn" data-action="close-modal" aria-label="关闭">' + UI.icon('close') + '</button></div>' +
      '<form id="submit-form" class="modal-form" data-task="' + task.id + '">' +
        rework + checklistWarning + '<div id="submit-compliance">' + UI.renderComplianceOnly(preflight) + '</div>' +
        '<div class="field"><label>成果内容 <em>必填</em></label>' +
          '<textarea name="content" rows="5" placeholder="写下你实际完成的内容、结论或交付说明。审核会在这里找证据。" required>' + esc(prefill.content || '') + '</textarea></div>' +
        '<div class="field-row">' +
          '<div class="field"><label>成果链接 <span>可选</span></label><input name="link" placeholder="https://… 或文档路径" value="' + esc(prefill.link || '') + '"></div>' +
          '<div class="field"><label>附件 <span>只记录文件名</span></label><input name="files" type="file" multiple></div>' +
        '</div>' +
        '<div class="field"><label>一句自评 <em>必填</em></label>' +
          '<input name="selfEval" placeholder="我认为做到了哪几点…" value="' + esc(prefill.selfEval || '') + '" required></div>' +
        '<div class="field"><label>勾选已完成的验收点 <span>审核会核对证据</span></label>' +
          '<div class="check-list">' + checks + '</div></div>' +
        '<div class="submit-note"><span class="dot ' + (online ? 'is-online' : '') + '"></span>' +
          '本次由 <b>' + esc(global.PWB.ai.label(state.settings)) + '</b> 审核。' +
          (online ? '若调用失败会自动回退本地引擎。' : '本地规则引擎会逐条比对关键词证据。') +
        '</div>' +
        '<div class="modal-actions"><button type="button" class="ghost-btn" data-action="close-modal">取消</button>' +
          '<button type="submit" class="primary-btn">提交并审核' + UI.icon('arrow', 'icon-sm') + '</button></div>' +
      '</form>',
      'modal-submit'
    );
  };

  UI.openSchedule = function (task, state) {
    var current = U.currentWeekKey();
    var next = U.nextWeekKey();
    var cfg = S.getConfig();
    var weekValue = task.weekStart;
    var options = [current, next].map(function (wk, i) {
      return '<option value="' + wk + '"' + (wk === weekValue ? ' selected' : '') + '>' + (i === 0 ? '本周' : '下周') + ' · ' + U.weekRangeLabel(wk) + '</option>';
    }).join('');

    UI.openModal(
      '<div class="modal-head"><div><div class="card-kicker">调整排期</div><h2>' + esc(task.title) + '</h2></div>' +
      '<button class="icon-btn" data-action="close-modal" aria-label="关闭">' + UI.icon('close') + '</button></div>' +
      '<form id="schedule-form" class="modal-form" data-task="' + task.id + '">' +
        '<div class="field-row">' +
          '<div class="field"><label>排入周</label><select name="week">' + options + '</select></div>' +
          '<div class="field"><label>具体日期 <span>可选</span></label><input type="date" name="day" value="' + esc(task.scheduledDay || '') + '"></div>' +
        '</div>' +
        '<div class="field"><label>预估工时 <em>小时</em></label><input type="number" name="estimate" min="0.5" max="40" step="0.5" value="' + task.estimate + '"></div>' +
        '<div class="modal-hint">保存时会同时校验具体日期的单日上限（基准 ' + cfg.dayBaseHours + 'h + 加班 ' + cfg.dayOvertimeHours + 'h）与目标周上限；超出会整次拒绝并提示差多少。</div>' +
        '<div class="modal-actions"><button type="button" class="ghost-btn" data-action="close-modal">取消</button>' +
          '<button type="submit" class="primary-btn">保存排期</button></div>' +
      '</form>',
      'modal-small'
    );
  };

  UI.openTimingReminder = function (task, settings) {
    var actual = T.actualHours(task, T.now());
    var period = T.period(settings, T.now());
    var remaining = Math.max(0, settings.snoozeLimit - task.snoozeCount);
    UI.openModal(
      '<div class="modal-head"><div><div class="card-kicker">100% 主提醒 · ' + esc(period.label) + '</div><h2>计划工时已到</h2></div></div>' +
      '<div id="timing-reminder" class="modal-form" data-task="' + task.id + '">' +
        '<div class="timing-reminder-task"><b>' + esc(task.title) + '</b><span>已用 ' + T.formatDuration(actual) + ' / 计划 ' + T.formatDuration(task.estimatedHours || task.estimate) + '</span></div>' +
        '<p class="modal-hint">选择当前进度。加长会重新校验依赖与每日容量；装不下时不会静默超配。</p>' +
        '<div class="timing-reminder-actions">' +
          '<button class="primary-btn" data-action="timing-complete" data-id="' + task.id + '">已完成，去提交成果</button>' +
          '<button class="ghost-btn" data-action="timing-extend-open" data-id="' + task.id + '">未完成，加长工时</button>' +
          '<button class="ghost-btn" data-action="timing-snooze" data-id="' + task.id + '"' + (remaining ? '' : ' disabled') + '>' + settings.snoozeMinutes + ' 分钟后再提醒（剩 ' + remaining + ' 次）</button>' +
        '</div></div>',
      'modal-timing'
    );
  };

  UI.openTimingExtend = function (task) {
    UI.openModal(
      '<div class="modal-head"><div><div class="card-kicker">未完成 · 进度校准</div><h2>加长计划工时</h2></div>' +
      '<button class="icon-btn" data-action="close-modal" aria-label="关闭">' + UI.icon('close') + '</button></div>' +
      '<div id="timing-extend" class="modal-form" data-task="' + task.id + '">' +
        '<div class="timing-reminder-task"><b>' + esc(task.title) + '</b><span>当前计划 ' + T.formatDuration(task.estimatedHours || task.estimate) + '</span></div>' +
        '<div class="timing-extend-options"><button class="ghost-btn" data-action="timing-extend" data-id="' + task.id + '" data-minutes="30">+30 分钟</button>' +
        '<button class="ghost-btn" data-action="timing-extend" data-id="' + task.id + '" data-minutes="60">+1 小时</button></div>' +
        '<div class="field"><label>自定义加长 <span>分钟</span></label><div class="timing-custom"><input id="timing-custom-minutes" type="number" min="15" max="480" step="15" value="90"><button class="primary-btn" data-action="timing-extend-custom" data-id="' + task.id + '">确认加长</button></div></div>' +
        '<p class="modal-hint">后续依赖任务会自动顺延；单日最多 11h，装不下会整次回滚并给出取舍卡片。</p></div>',
      'modal-timing'
    );
  };

  UI.settingsMarkup = function (state) {
    var s = state.settings;
    var online = global.PWB.ai.configured(s);
    var cfg = S.getConfig();
    var deepseek = global.PWB.ai.presets.deepseek;
    var preset = s.baseURL === deepseek.baseURL ? 'deepseek' : 'custom';
    var modelOptions = deepseek.models.map(function (name) { return '<option value="' + name + '">'; }).join('');
    var prismStrength = global.PWB.prism ? global.PWB.prism.value() : 65;
    var restOptions = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'].map(function (name, i) {
      return '<option value="' + i + '"' + (cfg.restDay === i ? ' selected' : '') + '>' + name + '</option>';
    }).join('');
    return '<form id="settings-form" class="modal-form">' +
        '<div class="settings-block prism-settings"><div class="settings-block-head"><span>背景强度</span><output id="background-strength-value" for="background-strength">' + prismStrength + '%</output></div>' +
          '<div class="prism-slider-row"><input id="background-strength" type="range" min="0" max="100" step="5" value="' + prismStrength + '" aria-label="背景强度">' +
          '<button type="button" class="ghost-btn" id="background-strength-reset" data-action="reset-background-strength">恢复默认</button></div>' +
          '<p class="modal-hint" id="backdrop-status">正在检测玻璃效果…</p>' +
          '<p class="modal-hint" id="background-contrast-status"></p></div>' +
        '<div class="settings-block">' +
          '<div class="settings-block-head"><span>容量模型</span><em>周基准 = 工作日数 × 每日基准</em></div>' +
          '<div class="field-row">' +
            '<div class="field"><label>每周工作日数 <span>1–7</span></label><input name="workDaysPerWeek" type="number" min="1" max="7" step="1" value="' + cfg.workDaysPerWeek + '"></div>' +
            '<div class="field"><label>每日基准工时 <span>小时</span></label><input name="dayBaseHours" type="number" min="0.5" max="12" step="0.5" value="' + cfg.dayBaseHours + '"></div>' +
          '</div>' +
          '<div class="field-row">' +
            '<div class="field"><label>每日加班上限 <span>小时</span></label><input name="dayOvertimeHours" type="number" min="0" max="8" step="0.5" value="' + cfg.dayOvertimeHours + '"></div>' +
            '<div class="field"><label>休息 / 规划日</label><select name="restDay">' + restOptions + '</select></div>' +
          '</div>' +
          '<div class="modal-hint">当前：周基准 ' + U.round1(cfg.workDaysPerWeek * cfg.dayBaseHours) + 'h，周上限 ' +
            U.round1(cfg.workDaysPerWeek * (cfg.dayBaseHours + cfg.dayOvertimeHours)) + 'h。默认 6 天 / 8h / 3h / 周日。</div>' +
        '</div>' +
        '<div class="settings-block"><div class="settings-block-head"><span>实时计时与提醒</span><em>按时间戳结算</em></div>' +
          '<div class="field-row"><div class="field"><label>工作开始</label><input name="workStart" type="time" value="' + esc(s.workStart) + '"></div>' +
          '<div class="field"><label>工作结束</label><input name="workEnd" type="time" value="' + esc(s.workEnd) + '"></div></div>' +
          '<div class="field-row"><div class="field"><label>加班可计时至</label><input name="overtimeUntil" type="time" value="' + esc(s.overtimeUntil) + '"></div>' +
          '<div class="field"><label>稍后提醒 <span>分钟 · 最多 2 次</span></label><input name="snoozeMinutes" type="number" min="1" max="180" step="1" value="' + s.snoozeMinutes + '"></div></div>' +
          '<div class="field-row"><div class="field"><label>预告阈值 <span>% 计划工时</span></label><input name="reminderEarlyPct" type="number" min="1" max="99" value="' + s.reminderEarlyPct + '"></div>' +
          '<div class="field"><label>主提醒阈值 <span>% 计划工时</span></label><input name="reminderDuePct" type="number" min="2" max="300" value="' + s.reminderDuePct + '"></div></div>' +
          '<p class="modal-hint">' + esc(s.workEnd) + ' 后计时会标注加班；' + esc(s.overtimeUntil) + ' 后静默。加长档位为 +30 分钟、+1 小时或自定义。</p></div>' +
        '<div class="settings-block"><div class="settings-block-head"><span>在线模型</span><em>在线优先 · 失败回退</em></div>' +
        '<div class="mode-summary ' + (online ? 'is-online' : '') + '"><span class="dot"></span>' +
          '<div><b>当前：' + esc(global.PWB.ai.label(s)) + '</b><p>' +
          (online ? '已启用在线模型；网络或接口失败时会自动回退，并在审核记录里标明实际引擎。' : '未配置在线模型。拆解与审核都由浏览器内的本地规则引擎完成，无需 API Key。') +
          '</p></div></div>' +
        '<label class="switch-row"><input type="checkbox" name="useOnline"' + (s.useOnline ? ' checked' : '') + '>' +
          '<span class="switch"></span><span>优先使用在线模型（OpenAI 兼容接口）</span></label>' +
        '<div class="field"><label>服务预设</label><select name="providerPreset" data-provider-preset><option value="custom"' + (preset === 'custom' ? ' selected' : '') + '>自定义 OpenAI 兼容端点</option><option value="deepseek"' + (preset === 'deepseek' ? ' selected' : '') + '>DeepSeek</option></select></div>' +
        '<div class="field"><label>Base URL</label><input name="baseURL" placeholder="https://api.openai.com/v1" value="' + esc(s.baseURL) + '"></div>' +
        '<div class="field-row">' +
          '<div class="field"><label>Model <span>可选择或手动输入</span></label><input name="model" list="deepseek-model-options" placeholder="deepseek-flash" value="' + esc(s.model) + '"><datalist id="deepseek-model-options">' + modelOptions + '</datalist></div>' +
          '<div class="field"><label>API Key</label><input name="apiKey" type="password" placeholder="sk-…" value="' + esc(s.apiKey) + '"></div>' +
        '</div>' +
        '<div class="modal-hint">配置保存在本机 localStorage。失败会自动回退本地引擎并标明原因，不会冒充在线结果。</div>' +
        '<div id="connection-result" class="connection-result" aria-live="polite"></div></div>' +
      '<div class="settings-block directory-block"><div class="settings-block-head"><span>附件落盘</span><em>真实目录权限由浏览器管理</em></div>' +
        '<div class="directory-actions"><button type="button" class="ghost-btn" data-action="authorize-directory">授权工作台根目录</button><span id="directory-status">正在读取目录状态…</span></div>' +
        '<p class="modal-hint">file:// 已实测可进入目录选择流程；必须由你点击授权。保存路径为「授权目录 / 年-周 / 父计划 / 任务 / 时间戳-原名」。不支持或拒绝授权时仅记录文件名，并明确提示。</p></div>' +
      '<div class="settings-data">' +
        '<div class="settings-data-head"><span>数据</span><span>localStorage · 刷新不丢</span></div>' +
        '<div class="settings-actions">' +
          '<button class="ghost-btn" data-action="export">导出 JSON</button>' +
          '<button class="ghost-btn" data-action="import-trigger">导入 JSON</button>' +
          '<button class="danger-btn" data-action="clear-all">清空数据</button>' +
          '<input type="file" id="import-file" accept="application/json,.json" hidden>' +
        '</div>' +
      '</div>' +
      '<div class="modal-actions"><button type="button" class="ghost-btn" data-action="test-connection">测试连接</button>' +
        '<button type="submit" class="primary-btn">保存设置</button></div>' +
      '</form>';
  };

  UI.renderSettingsPage = function (state) {
    var root = document.getElementById('settings-body');
    if (root) root.innerHTML = UI.settingsMarkup(state);
  };

  UI.openSettings = function (state) {
    UI.openModal('<div class="modal-head"><div><div class="card-kicker">设置</div><h2>容量、AI 与数据</h2></div>' +
      '<button class="icon-btn" data-action="close-modal" aria-label="关闭">' + UI.icon('close') + '</button></div>' +
      UI.settingsMarkup(state), 'modal-settings');
  };

  /* ------------------------------------------------------------------ */
  /* Toast                                                               */
  /* ------------------------------------------------------------------ */

  UI.toast = function (text, type) {
    var root = document.getElementById('toast-root');
    if (!root) return;
    var el = document.createElement('div');
    el.className = 'toast toast-' + (type || 'info');
    var iconName = type === 'error' ? 'alert' : type === 'success' ? 'check' : 'info';
    el.innerHTML = '<span class="toast-mark">' + UI.icon(iconName) + '</span><span>' + esc(text) + '</span>';
    root.appendChild(el);
    setTimeout(function () { el.classList.add('is-out'); }, 3200);
    setTimeout(function () { el.remove(); }, 3800);
  };
})(typeof window !== 'undefined' ? window : globalThis);
