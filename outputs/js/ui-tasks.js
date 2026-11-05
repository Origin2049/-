/* 视图层（二）：工作进度页 */
(function (global) {
  'use strict';

  var U = global.PWB.util;
  var S = global.PWB.store;
  var UI = global.PWB.ui = global.PWB.ui || {};
  var esc = UI.esc;
  var h = UI.h;

  function sortTasks(list) {
    return list.slice().sort(function (a, b) {
      var oa = S.STATUS_META[a.status] ? S.STATUS_META[a.status].order : 9;
      var ob = S.STATUS_META[b.status] ? S.STATUS_META[b.status].order : 9;
      if (oa !== ob) return oa - ob;
      var da = a.scheduledDay || '9999-99-99';
      var db = b.scheduledDay || '9999-99-99';
      return da < db ? -1 : da > db ? 1 : 0;
    });
  }

  function acceptanceProgress(t) {
    var p = UI.listProgress(t);
    return { passed: p.completed, total: p.total, label: p.label, pct: p.total ? Math.min(100, p.completed / p.total * 100) : 0 };
  }

  function renderTaskRow(t) {
    var na = UI.nextAction(t);
    var actionBtn = '';
    if (na && na.disabled) {
      actionBtn = '<button class="mini-btn is-muted" disabled>等待审核</button>';
    } else if (na) {
      actionBtn = '<button class="mini-btn is-primary" data-action="' + na.action + '" data-id="' + t.id + '">' + na.label + '</button>';
    }
    var day = t.scheduledDay ? U.shortDayLabel(t.scheduledDay) : '日期待定';
    var progress = acceptanceProgress(t);
    return '<div class="task-row" data-action="open-task" data-id="' + t.id + '" data-status="' + t.status + '" tabindex="0" role="button" aria-label="打开任务：' + esc(t.title) + '">' +
      '<span class="status-rail s-' + t.status + '"></span>' +
      '<div class="task-main">' +
      '<div class="task-top">' + UI.statusPill(t.status) + '<h3>' + esc(t.title) + '</h3></div>' +
      '<div class="task-meta"><span class="ellipsis">产出：' + esc(t.deliverable) + '</span>' +
      '<span class="criteria-progress" title="最近一次审核验收点进度"><span class="criteria-track"><i style="width:' + progress.pct + '%"></i></span><b>' + progress.label + ' ' + progress.passed + '/' + progress.total + '</b></span>' +
      '<span class="timing-readout" data-timing-task="' + t.id + '">' + UI.renderTiming(t) + '</span></div>' +
      '</div>' +
      '<div class="task-time"><b>' + h(t.estimate) + '</b><span>' + day + '</span></div>' +
      '<div class="task-end">' + actionBtn + '<span class="row-arrow">' + UI.icon('arrow', 'icon-sm') + '</span></div></div>';
  }

  function renderParentGroups(list) {
    var parents = {};
    list.forEach(function (t) {
      var key = t.parentId || '__legacy__';
      if (!parents[key]) parents[key] = [];
      parents[key].push(t);
    });
    return Object.keys(parents).map(function (key) {
      var items = parents[key];
      if (key === '__legacy__') return items.map(renderTaskRow).join('');
      var completed = 0;
      var total = 0;
      items.forEach(function (t) {
        var p = UI.listProgress(t);
        completed += p.completed;
        total += p.total;
      });
      var title = items[0].parentTitle || '未命名计划';
      return '<details class="parent-group"><summary><span class="parent-caret">›</span><b>' + esc(title) + '</b>' +
        '<span class="parent-progress">清单 ' + completed + '/' + total + '</span><em>' + items.length + ' 项工作</em></summary>' +
        '<div class="parent-task-list">' + items.map(renderTaskRow).join('') + '</div></details>';
    }).join('');
  }

  UI.renderTasks = function (state, view) {
    var body = document.getElementById('tasks-body');
    if (!body) return;
    var current = U.currentWeekKey();
    var next = U.nextWeekKey();
    var planWeek = view.planWeek || current;
    var info = UI.capacity(state, planWeek);
    var wi = info.info;
    var all = state.tasks || [];
    var counts = { all: all.length, todo: 0, doing: 0, review: 0, done: 0, rework: 0, canceled: 0 };
    all.forEach(function (t) { counts[t.status] = (counts[t.status] || 0) + 1; });

    var filter = view.statusFilter || 'all';
    var filtered = filter === 'all' ? all : all.filter(function (t) { return t.status === filter; });
    var currentList = filtered.filter(function (t) { return t.weekStart === current; });
    var nextList = filtered.filter(function (t) { return t.weekStart === next; });
    var archiveList = filtered.filter(function (t) { return t.weekStart !== current && t.weekStart !== next; });

    var planTasks = sortTasks(all.filter(function (t) { return t.weekStart === planWeek && t.status !== 'canceled'; }));
    var today = U.todayISO();

    function chip(t) {
      return '<button class="plan-chip" data-action="open-task" data-id="' + t.id + '">' +
        '<span class="dot s-' + t.status + '"></span>' +
        '<span class="plan-chip-title">' + esc(t.title) + '</span>' +
        '<span class="plan-chip-hours">' + h(t.estimate) + '</span></button>';
    }

    var dayRows = wi.workdays.map(function (d) {
      var date = U.parseISODate(d.iso);
      var isToday = d.iso === today;
      var basePct = d.max > 0 ? Math.min(100, (d.base / d.max) * 100) : 0;
      var baseFill = d.max > 0 ? Math.min(100, (Math.min(d.used, d.base) / d.max) * 100) : 0;
      var otFill = d.max > 0 ? Math.min(100 - basePct, (Math.min(d.overtimeUsed, d.overtimeBudget) / d.max) * 100) : 0;
      var costText, costCls = '';
      if (d.over > 0) { costText = '超限 ' + h(d.over); costCls = ' is-over'; }
      else if (d.overtimeUsed > 0) { costText = '加班 ' + h(d.overtimeUsed); costCls = ' is-ot'; }
      else if (d.used <= 0) { costText = '空闲'; costCls = ' is-idle'; }
      else { costText = '基准内'; }
      var chips = planTasks.filter(function (t) { return t.scheduledDay === d.iso; }).map(chip).join('');
      return '<div class="day-row' + (isToday ? ' is-today' : '') + costCls + '">' +
        '<div class="day-head"><b>' + U.weekdayName(date) + '</b><span>' + (date.getMonth() + 1) + '/' + date.getDate() +
          '</span>' + (isToday ? '<em class="day-today-tag">今天</em>' : '') + '</div>' +
        '<div class="day-track' + (d.over > 0 ? ' is-over' : '') + '" role="img" aria-label="' + U.weekdayName(date) + '已排 ' + d.used + ' 小时，基准 ' + d.base + ' 小时，加班 ' + d.overtimeUsed + ' 小时">' +
          '<span class="day-fill day-base-fill" style="width:' + baseFill + '%"></span>' +
          '<span class="day-fill day-ot-fill" style="left:' + basePct + '%;width:' + otFill + '%"></span>' +
          '<span class="day-base-line" style="left:' + basePct + '%" title="基准线 ' + d.base + 'h"></span>' +
        '</div>' +
        '<div class="day-cost"><b>' + d.used + '</b><span>/' + d.max + 'h</span><em' + (costCls ? ' class="' + costCls.trim() + '"' : '') + '>' + costText + '</em></div>' +
        '<div class="day-tasks">' + (chips || '<span class="day-empty">—</span>') + '</div>' +
      '</div>';
    }).join('');

    var restRows = (wi.restDays || []).map(function (d) {
      var date = U.parseISODate(d.iso);
      return '<div class="day-row is-rest is-over">' +
        '<div class="day-head"><b>' + U.weekdayName(date) + '</b><span>' + (date.getMonth() + 1) + '/' + date.getDate() + '</span></div>' +
        '<div class="day-track is-over"></div>' +
        '<div class="day-cost"><b>' + d.used + '</b><span>/0h</span><em class="is-over">休息日占用</em></div>' +
        '<div class="day-tasks">' + planTasks.filter(function (t) { return t.scheduledDay === d.iso; }).map(chip).join('') + '</div>' +
      '</div>';
    }).join('');

    var unassigned = planTasks.filter(function (t) { return !t.scheduledDay; });
    var unassignedRow = unassigned.length
      ? '<div class="day-row is-rest">' +
        '<div class="day-head"><b>待定</b><span>未排日期</span></div>' +
        '<div class="day-track"></div>' +
        '<div class="day-cost"><b>' + U.round1(unassigned.reduce(function (s, t) { return s + t.estimate; }, 0)) + '</b><span>h</span></div>' +
        '<div class="day-tasks">' + unassigned.map(chip).join('') + '</div></div>'
      : '';

    var filters = [
      ['all', '全部'], ['todo', '待开始'], ['doing', '进行中'], ['review', '待审核'],
      ['done', '已完成'], ['rework', '已打回'], ['canceled', '已取消']
    ].map(function (f) {
      return '<button class="filter-chip' + (filter === f[0] ? ' is-active' : '') + '" data-filter-status="' + f[0] + '">' +
        f[1] + '<span>' + counts[f[0]] + '</span></button>';
    }).join('');

    function group(title, sub, list, cls) {
      if (!list.length) return '';
      var hours = U.round1(list.reduce(function (s, t) { return s + t.estimate; }, 0));
      return '<section class="task-group ' + (cls || '') + '">' +
        '<div class="group-head"><div><h2>' + title + '</h2><span>' + sub + '</span></div>' +
        '<span class="group-meta">' + list.length + ' 个任务 · ' + hours + 'h</span></div>' +
        '<div class="task-table">' + renderParentGroups(sortTasks(list)) + '</div></section>';
    }

    var emptyBlock = '';
    if (!all.length) {
      emptyBlock = '<div class="empty-state"><span class="empty-mark">' + UI.icon('inbox') + '</span><h3>从第一项可验收的工作开始</h3>' +
        '<p>先去对话页说出你的工作，我会拆成带产出物、验收点和工时的任务。确认创建后，这里会生成按天排期。</p>' +
        '<button class="primary-btn" data-route="chat">去对话页拆解' + UI.icon('arrow', 'icon-sm') + '</button></div>';
    } else if (!filtered.length) {
      emptyBlock = '<div class="empty-state compact"><span class="empty-mark">' + UI.icon('inbox') + '</span><h3>当前筛选下没有任务</h3>' +
        '<p>「' + UI.statusLabel(filter) + '」状态暂时为空，可查看全部任务或去对话页新增。</p>' +
        '<button class="ghost-btn" data-filter-status="all">查看全部任务</button></div>';
    }

    var curInfo = UI.capacity(state, current);
    var curWi = curInfo.info;
    var doingCount = all.filter(function (t) { return t.status === 'doing'; }).length;
    var reviewCount = all.filter(function (t) { return t.status === 'review'; }).length;
    var reworkCount = all.filter(function (t) { return t.status === 'rework'; }).length;
    var weekBasePct = wi.max > 0 ? Math.min(100, wi.base / wi.max * 100) : 0;
    var weekBaseFill = wi.max > 0 ? Math.min(100, Math.min(wi.used, wi.base) / wi.max * 100) : 0;
    var weekOtFill = wi.max > 0 ? Math.min(100 - weekBasePct, wi.overtimeUsed / wi.max * 100) : 0;
    var weekOverFill = wi.max > 0 && wi.over > 0 ? Math.min(100, wi.over / wi.max * 100) : 0;

    body.innerHTML =
      '<div class="summary-row capacity-metrics">' +
        '<div class="summary-cell"><span class="summary-label">本周已排</span><div class="summary-value"><b>' + curWi.used + '</b><em>/ ' + curWi.max + 'h</em></div><span class="summary-sub">周上沿剩余 ' + U.fmtHours(curWi.remainingBase + curWi.remainingOvertime) + '</span></div>' +
        '<div class="summary-cell"><span class="summary-label">基准占用</span><div class="summary-value"><b>' + Math.min(curWi.used, curWi.base) + '</b><em>/ ' + curWi.base + 'h</em></div><span class="summary-sub">基准剩余 ' + U.fmtHours(curWi.remainingBase) + '</span></div>' +
        '<div class="summary-cell"><span class="summary-label">加班容量</span><div class="summary-value"><b>' + curWi.overtimeUsed + '</b><em>/ ' + (curWi.max - curWi.base) + 'h</em></div><span class="summary-sub">加班剩余 ' + U.fmtHours(curWi.remainingOvertime) + '</span></div>' +
      '</div>' +

      '<section class="panel planner">' +
        '<div class="panel-head">' +
          '<div class="week-tabs">' +
            '<button class="week-tab' + (planWeek === current ? ' is-active' : '') + '" data-plan-week="' + current + '">本周<span>' + U.weekRangeLabel(current) + '</span></button>' +
            '<button class="week-tab' + (planWeek === next ? ' is-active' : '') + '" data-plan-week="' + next + '">下周<span>' + U.weekRangeLabel(next) + '</span></button>' +
          '</div>' +
          '<div class="week-total">' +
            '<div class="week-total-main">已排 <b>' + wi.used + '</b><span>/</span>基准 <b>' + wi.base + '</b><span>/</span>上限 <b>' + wi.max + '</b><em>h</em></div>' +
            '<div class="week-total-sub">其中加班 ' + wi.overtimeUsed + 'h · 基准剩余 ' + wi.remainingBase + 'h · 加班剩余 ' + wi.remainingOvertime + 'h</div>' +
          '</div>' +
        '</div>' +
        '<div class="day-grid day-list">' + dayRows + restRows + unassignedRow + '</div>' +
        '<div class="meter-wrap week-total">' +
          '<div class="meter" role="img" aria-label="本周已排 ' + wi.used + ' 小时，基准 ' + wi.base + ' 小时，加班 ' + wi.overtimeUsed + ' 小时，上限 ' + wi.max + ' 小时">' +
            '<span class="meter-fill meter-base-fill" style="width:' + weekBaseFill + '%"></span>' +
            '<span class="meter-fill meter-ot-fill" style="left:' + weekBasePct + '%;width:' + weekOtFill + '%"></span>' +
            (weekOverFill ? '<span class="meter-fill meter-over-fill" style="right:0;width:' + weekOverFill + '%"></span>' : '') +
            '<span class="meter-base-mark" style="left:' + weekBasePct + '%" title="周基准 ' + wi.base + 'h"></span></div>' +
          '<div class="meter-caption"><span><i class="meter-legend"><i class="legend-swatch"></i>基准</i><i class="meter-legend"><i class="legend-swatch is-ot"></i>加班</i>已排 <b>' + wi.used + '</b> / 上限 <b>' + wi.max + '</b>h</span>' +
          '<span class="' + (wi.over > 0 ? 'is-full-text' : '') + '">' + (wi.over > 0 ? '超出上限 ' + wi.over + 'h' : '基准剩余 ' + wi.remainingBase + 'h · 加班剩余 ' + wi.remainingOvertime + 'h') + '</span></div>' +
        '</div>' +
        '<div class="planner-foot">' +
          '<form class="quick-add" data-quick-add>' +
            '<input name="title" maxlength="60" aria-label="快速任务标题" placeholder="快速排入一个任务…" required>' +
            '<input name="estimate" type="number" min="0.5" max="11" step="0.5" value="2" title="预估工时" aria-label="预估工时">' +
            '<button class="mini-btn is-primary" type="submit">排入</button>' +
          '</form>' +
          '<span class="planner-note">每天基准 ' + wi.config.dayBaseHours + 'h，加班额度 ' + wi.config.dayOvertimeHours + 'h；单日超过 ' + (wi.config.dayBaseHours + wi.config.dayOvertimeHours) + 'h 会被拦截</span>' +
        '</div>' +
      '</section>' +

      '<div class="toolbar">' +
        '<div class="filters">' + filters + '</div>' +
        '<span class="state-machine">状态机：待开始 → 进行中 → 待审核 → 已完成 / 已打回 → 返工</span>' +
      '</div>' +

      emptyBlock +
      group('本周', U.weekRangeLabel(current) + ' · 当前周', currentList, 'is-current') +
      group('下周', U.weekRangeLabel(next) + ' · 规划中', nextList, 'is-next') +
      group('已归档', '其他周与历史任务', archiveList, 'is-archive');
  };
})(typeof window !== 'undefined' ? window : globalThis);
