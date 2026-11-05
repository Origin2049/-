/* 视图层：今日焦点。只投影任务，不引入第二套状态或数据 */
(function (global) {
  'use strict';

  var U = global.PWB.util;
  var E = global.PWB.engine;
  var UI = global.PWB.ui = global.PWB.ui || {};
  var esc = UI.esc;

  function focusCard(t, index, primary) {
    var action = UI.nextAction(t);
    var button = '';
    if (action && !action.disabled) {
      button = '<button class="mini-btn is-primary" data-action="' + action.action + '" data-id="' + t.id + '">' + action.label + '</button>';
    }
    var criteria = t.criteria.slice(0, 2).map(function (c) {
      return '<li><span class="crit-dot"></span><span>' + esc(c.text) + '</span></li>';
    }).join('');
    var remaining = t.criteria.length > 2 ? '<span class="focus-more">另有 ' + (t.criteria.length - 2) + ' 条验收</span>' : '';
    var due = t.dueDate ? U.shortDayLabel(t.dueDate) : '无截止';
    var progress = UI.listProgress(t);
    return '<article class="focus-card ' + (primary ? 'focus-hero' : 'focus-small') + '" data-status="' + t.status + '">' +
      '<div class="focus-card-top">' + UI.statusPill(t.status) + '<span class="priority-badge p-' + String(t.priority || 'P2').toLowerCase() + '">' + esc(t.priority || 'P2') + '</span></div>' +
      '<button class="focus-title" data-action="open-task" data-id="' + t.id + '">' + esc(t.title) + '</button>' +
      '<p class="focus-why">为什么做：' + esc(t.why || t.deliverable) + '</p>' +
      '<ul class="focus-criteria">' + criteria + '</ul>' + remaining +
      '<span class="focus-list-progress">' + progress.label + ' ' + progress.completed + '/' + progress.total + '</span>' +
      '<span class="timing-readout" data-timing-task="' + t.id + '">' + UI.renderTiming(t) + '</span>' +
      '<div class="focus-foot"><span class="focus-numbers"><b>' + UI.h(t.estimate) + '</b><span>到期 ' + esc(due) + '</span></span>' + button + '</div>' +
      '</article>';
  }

  UI.renderToday = function (state) {
    var body = document.getElementById('today-body');
    if (!body) return;
    var tasks = state.tasks || [];
    var focus = E.pickFocus(tasks, U.todayISO());
    var alert = E.todayAlert(tasks, U.todayISO());
    var allClosed = tasks.length > 0 && tasks.every(function (t) { return t.status === 'done' || t.status === 'canceled'; });
    var waiting = !allClosed && !focus.length && tasks.some(function (t) { return t.status === 'review'; });

    var content;
    if (focus.length) {
      var remainingHours = U.round1(focus.reduce(function (sum, t) { return sum + t.estimate; }, 0));
      var pendingProposals = state.chat.filter(function (m) { return m.card && m.card.type === 'proposal' && m.card.status === 'pending'; }).length;
      var conflicts = global.PWB.knowledge ? global.PWB.knowledge.conflicts().length : 0;
      content = '<div class="today-overview count-' + focus.length + '">' + focusCard(focus[0], 0, true) +
        '<div class="focus-side">' + focus.slice(1).map(function (t, i) { return focusCard(t, i + 1, false); }).join('') + '</div></div>' +
        '<div class="summary-row today-bottom">' +
          '<div class="summary-cell"><div class="summary-label">今日剩余</div><div class="summary-value"><b>' + U.fmtHours(remainingHours) + '</b></div><div class="summary-note">' + focus.length + ' 件焦点任务 · 已完成不计入</div></div>' +
          '<div class="summary-cell"><div class="summary-label">待批准</div><div class="summary-value"><b>' + pendingProposals + '</b><span>份</span></div><div class="summary-note">确认提案后才会写入进度</div></div>' +
          '<div class="summary-cell"><div class="summary-label">待裁决</div><div class="summary-value"><b>' + conflicts + '</b><span>条</span></div><div class="summary-note">知识冲突不会静默覆盖</div></div>' +
        '</div>';
    } else {
      var title = allClosed ? '今天的任务已全部完成' : waiting ? '任务正在审核，无需重复提交' : '今天还没有待执行任务';
      var text = allClosed ? '可以去进度页复盘，或把下一件事说清楚。' : waiting ? '审核结果会自动留痕；等待期间可以先拆解下一件事。' : '在棱镜台，从一件真实工作开始，确认提案后再按容量落到具体日期。';
      content = '<div class="empty-state today-empty"><span class="empty-mark">' + UI.icon('inbox') + '</span><h3>' + title + '</h3><p>' + text + '</p>' +
        '<div class="empty-actions"><button class="primary-btn" data-route="chat">去对话拆解' + UI.icon('arrow', 'icon-sm') + '</button>' +
        (tasks.length ? '<button class="ghost-btn" data-route="tasks">查看工作进度</button>' : '') + '</div></div>';
    }

    body.innerHTML = (alert ? '<div class="today-alert" role="status"><span class="today-alert-mark">' + UI.icon('alert') + '</span><div><b>先处理这一条</b><span>' + esc(alert) + '</span></div></div>' : '') + content;
  };
})(typeof window !== 'undefined' ? window : globalThis);
