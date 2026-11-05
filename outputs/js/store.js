/* 数据层：localStorage 持久化 + 任务状态机 + 周容量约束 */
(function (global) {
  'use strict';

  var U = global.PWB.util;
  var T = global.PWB.timing;
  var KEY = 'pwb.workbench.v1';

  var ALLOWED = {
    todo: ['doing', 'canceled'],
    doing: ['review', 'canceled'],
    review: ['done', 'rework'],
    rework: ['doing', 'canceled'],
    done: [],
    canceled: []
  };

  var STATUS_META = {
    todo: { label: '待开始', order: 0 },
    doing: { label: '进行中', order: 1 },
    review: { label: '待审核', order: 2 },
    done: { label: '已完成', order: 3 },
    rework: { label: '已打回', order: 4 },
    canceled: { label: '已取消', order: 5 }
  };

  var listeners = [];
  var memory = null;
  var state = null;

  function readRaw() {
    try {
      return global.localStorage ? global.localStorage.getItem(KEY) : memory;
    } catch (e) {
      return memory;
    }
  }

  function writeRaw(str) {
    memory = str;
    try {
      if (global.localStorage) global.localStorage.setItem(KEY, str);
    } catch (e) {
      /* 隐私模式下可能写入失败，内存仍可用 */
    }
  }

  function defaults() {
    return {
      version: 2,
      createdAt: U.nowISO(),
      updatedAt: U.nowISO(),
      tasks: [],
      chat: [],
      weeks: {},
      timingCalibration: {},
      timingMeta: { lastSeenAt: null },
      settings: Object.assign(T.defaults(), {
        useOnline: false,
        baseURL: '',
        model: 'gpt-4o-mini',
        apiKey: '',
        workDaysPerWeek: 6,
        dayBaseHours: 8,
        dayOvertimeHours: 3,
        restDay: 0,
        defaultCapacity: 20
      })
    };
  }

  function clampNumber(value, min, max, fallback) {
    var n = Number(value);
    if (!isFinite(n)) n = fallback;
    return U.round1(Math.min(max, Math.max(min, n)));
  }

  // 容量配置：兼容旧字段，非法值一律回落到新默认值
  function sanitizeSettings(raw) {
    var s = Object.assign({}, defaults().settings, raw || {});
    s.workDaysPerWeek = Math.round(clampNumber(s.workDaysPerWeek, 1, 7, 6));
    s.dayBaseHours = clampNumber(s.dayBaseHours, 0.5, 12, 8);
    s.dayOvertimeHours = clampNumber(s.dayOvertimeHours, 0, 8, 3);
    s.restDay = Math.round(clampNumber(s.restDay, 0, 6, 0));
    s.defaultCapacity = clampNumber(s.defaultCapacity, 0.5, 168, 20);
    return T.sanitizeSettings(s);
  }

  function normalizeChecklist(items) {
    return (Array.isArray(items) ? items : []).map(function (x, i) {
      var item = x && typeof x === 'object' ? x : { title: String(x || '') };
      return {
        id: item.id || U.uid('ci'),
        title: String(item.title || '未命名清单项'),
        standard: String(item.standard || item.title || '完成并可检查'),
        minutes: Number(item.minutes) > 0 ? Number(item.minutes) : null,
        critical: item.critical !== false,
        done: !!item.done,
        doneAt: item.done && item.doneAt ? item.doneAt : null
      };
    });
  }

  function normalizeState(raw) {
    var s = raw && typeof raw === 'object' ? raw : {};
    var base = defaults();
    var legacyVersion = Number(s.version) || 1;
    s.version = 2;
    s.createdAt = s.createdAt || base.createdAt;
    s.updatedAt = s.updatedAt || base.updatedAt;
    s.tasks = Array.isArray(s.tasks) ? s.tasks : [];
    s.chat = Array.isArray(s.chat) ? s.chat : [];
    s.weeks = s.weeks && typeof s.weeks === 'object' ? s.weeks : {};
    s.timingCalibration = s.timingCalibration && typeof s.timingCalibration === 'object' ? s.timingCalibration : {};
    s.timingMeta = s.timingMeta && typeof s.timingMeta === 'object' ? s.timingMeta : { lastSeenAt: null };
    s.settings = sanitizeSettings(s.settings);

    // v1 存档只有「每周一个可用工时」。升级到按天模型时丢弃该单一上限，
    // 交给新的工作日/基准/加班默认值，避免旧容量把新一周压成负数。
    if (legacyVersion < 2) {
      Object.keys(s.weeks).forEach(function (k) {
        if (s.weeks[k] && typeof s.weeks[k].capacity === 'number') delete s.weeks[k].capacity;
      });
    }

    s.tasks = s.tasks.filter(function (t) { return t && t.id && t.title; }).map(function (t) {
      t.criteria = Array.isArray(t.criteria) ? t.criteria : [];
      t.criteria = t.criteria.map(function (c) {
        if (typeof c === 'string') c = { text: c };
        return {
          id: c.id || U.uid('c'),
          text: String(c.text || ''),
          critical: !!c.critical,
          keywords: Array.isArray(c.keywords) ? c.keywords : []
        };
      });
      if (!t.criteria.some(function (c) { return c.critical; }) && t.criteria.length) {
        t.criteria[0].critical = true;
      }
      t.status = ALLOWED[t.status] ? t.status : 'todo';
      t.estimate = Math.max(0.5, Number(t.estimate) || 1);
      t.scheduledDay = t.scheduledDay && U.parseISODate(t.scheduledDay) ? t.scheduledDay : null;
      t.weekStart = (t.scheduledDay && U.weekKeyOfDate(t.scheduledDay)) || t.weekStart || U.currentWeekKey();
      // 兼容旧存档：吸收焦点所需的 why / priority / dueDate 与交付分类字段
      t.why = String(t.why || t.deliverable || '完成交付并通过验收');
      t.priority = /^P[0-3]$/.test(t.priority || '') ? t.priority : 'P2';
      t.dueDate = t.dueDate && U.parseISODate(t.dueDate) ? t.dueDate : (t.scheduledDay || null);
      t.kind = t.kind === 'progress' ? 'progress' : 'output';
      t.deliverableType = ['file', 'link', 'text', 'record'].indexOf(t.deliverableType) !== -1 ? t.deliverableType : 'text';
      t.source = t.source === 'ai' ? 'ai' : 'user';
      t.workflowId = String(t.workflowId || '');
      t.domain = String(t.domain || 'generic');
      t.videoType = String(t.videoType || '');
      t.references = Array.isArray(t.references) ? t.references : [];
      t.compliance = Array.isArray(t.compliance) ? t.compliance : [];
      t.parentId = String(t.parentId || '');
      t.parentTitle = String(t.parentTitle || '');
      t.dependsOn = Array.isArray(t.dependsOn) ? t.dependsOn.map(String) : [];
      t.delivery = !!t.delivery;
      t.allowRestDay = !!t.allowRestDay || /^publish-\d+$/.test(t.workflowId);
      t.checklist = normalizeChecklist(t.checklist);
      t.submissions = Array.isArray(t.submissions) ? t.submissions : [];
      t.reviews = Array.isArray(t.reviews) ? t.reviews : [];
      t.history = Array.isArray(t.history) ? t.history : [];
      return T.normalizeTask(t);
    });

    s.chat = s.chat.filter(function (m) { return m && m.id && m.role; });
    return s;
  }

  function load() {
    var raw = readRaw();
    if (!raw) {
      state = defaults();
      writeRaw(JSON.stringify(state));
      return state;
    }
    try {
      state = normalizeState(U.cleanData(JSON.parse(raw)));
    } catch (e) {
      state = defaults();
    }
    return state;
  }

  function getState() { return state || load(); }

  function persist() { writeRaw(JSON.stringify(state)); }

  function notify() {
    listeners.slice().forEach(function (fn) {
      try { fn(state); } catch (e) { console.error('[store listener]', e); }
    });
  }

  function commit(fn) {
    var result = fn(state);
    state.updatedAt = U.nowISO();
    persist();
    notify();
    return result;
  }

  function subscribe(fn) {
    listeners.push(fn);
    return function () {
      listeners = listeners.filter(function (x) { return x !== fn; });
    };
  }

  function getTask(id) {
    return getState().tasks.filter(function (t) { return t.id === id; })[0] || null;
  }

  function getConfig() {
    return sanitizeSettings(getState().settings);
  }

  // 该周是否仍在使用 v1 的「单一周上限」兼容字段
  function legacyCapacityOf(weekKey) {
    var w = getState().weeks[weekKey];
    return w && typeof w.capacity === 'number' ? w.capacity : null;
  }

  // 默认周一至周六为工作日、周日休息；可以用 settings 覆盖
  function buildWorkdays(weekKey, cfg) {
    var start = U.parseISODate(weekKey);
    if (!start) return [];
    var days = [];
    for (var i = 0; i < 7; i++) {
      var d = U.addDays(start, i);
      if (d.getDay() === cfg.restDay) continue;
      days.push(U.toISODate(d));
    }
    return days.slice(0, cfg.workDaysPerWeek);
  }

  /**
   * 单日容量：基准 / 加班额度 / 单日上限。
   * used 仅统计明确落到这一天（scheduledDay）的任务。
   */
  function dayInfo(dayISO, weekKey, excludeId, virtual, cfgOverride) {
    var cfg = cfgOverride || getConfig();
    var wk = weekKey || U.weekKeyOfDate(dayISO);
    var workdays = buildWorkdays(wk, cfg);
    var workday = workdays.indexOf(dayISO) !== -1;
    var base = workday ? cfg.dayBaseHours : 0;
    var overtimeBudget = workday ? cfg.dayOvertimeHours : 0;
    var max = U.round1(base + overtimeBudget);
    var used = U.round1(getState().tasks.reduce(function (sum, t) {
      if (t.weekStart !== wk || t.scheduledDay !== dayISO) return sum;
      if (t.status === 'canceled') return sum;
      if (excludeId && t.id === excludeId) return sum;
      return sum + Number(t.estimate || 0);
    }, 0) + Number((virtual && virtual[dayISO]) || 0));

    return {
      iso: dayISO,
      workday: workday,
      base: base,
      overtimeBudget: overtimeBudget,
      max: max,
      used: used,
      baseUsed: U.round1(Math.min(used, base)),
      overtimeUsed: U.round1(Math.max(0, used - base)),
      remainingBase: U.round1(Math.max(0, base - used)),
      remainingOvertime: U.round1(Math.max(0, max - Math.max(used, base))),
      over: U.round1(Math.max(0, used - max))
    };
  }

  /**
   * 周容量：基准 = 工作日 × 每日基准；上限 = 基准 + 加班额度。
   * 兼容旧存档的单一 capacity：该周按硬上限处理（新数据不再写入）。
   */
  function weekInfo(weekKey) {
    var cfg = getConfig();
    var workdays = buildWorkdays(weekKey, cfg);
    var legacy = legacyCapacityOf(weekKey);
    var base = legacy !== null ? U.round1(legacy) : U.round1(workdays.length * cfg.dayBaseHours);
    var max = legacy !== null ? U.round1(legacy) : U.round1(workdays.length * (cfg.dayBaseHours + cfg.dayOvertimeHours));
    var used = usedHours(weekKey);
    var baseUsed = U.round1(Math.min(used, base));
    var overtimeUsed = U.round1(Math.max(0, used - base));
    var remainingBase = U.round1(Math.max(0, base - used));
    var remainingOvertime = U.round1(Math.max(0, max - Math.max(used, base)));
    var over = U.round1(Math.max(0, used - max));

    var days = workdays.map(function (iso) {
      return dayInfo(iso, weekKey, null, null, cfg);
    });
    // 休息日若已有历史任务，也返回出来，避免数据消失
    var restDays = [];
    var start = U.parseISODate(weekKey);
    for (var i = 0; i < 7; i++) {
      var iso = U.toISODate(U.addDays(start, i));
      if (workdays.indexOf(iso) === -1) {
        var di = dayInfo(iso, weekKey, null, null, cfg);
        if (di.used > 0) restDays.push(di);
      }
    }

    return {
      weekKey: weekKey,
      legacy: legacy !== null,
      config: cfg,
      workdays: days,
      restDays: restDays,
      base: base,
      max: max,
      capacity: max,
      used: used,
      baseUsed: baseUsed,
      overtimeUsed: overtimeUsed,
      remaining: U.round1(Math.max(0, max - used)),
      remainingBase: remainingBase,
      remainingOvertime: remainingOvertime,
      over: over
    };
  }

  function getCapacity(weekKey) {
    return weekInfo(weekKey).max;
  }

  function usedHours(weekKey, excludeId) {
    return U.round1(getState().tasks.reduce(function (sum, t) {
      if (t.weekStart !== weekKey) return sum;
      if (t.status === 'canceled') return sum;
      if (excludeId && t.id === excludeId) return sum;
      return sum + Number(t.estimate || 0);
    }, 0));
  }

  function capacityInfo(weekKey) {
    return weekInfo(weekKey);
  }

  /**
   * 选一个能放下 hours 的工作日。
   * 顺序：指定日 → 今天（≤单日上限）→ 本周其他日的基准余额 → 其他日的加班余额。
   */
  function chooseDay(weekKey, hours, preferredDay, opts) {
    opts = opts || {};
    var need = Math.max(0, Number(hours) || 0);
    var cfg = getConfig();
    if (legacyCapacityOf(weekKey) !== null) {
      return { ok: true, day: preferredDay || null, overtime: 0, legacy: true };
    }
    var wk = weekKey || U.currentWeekKey();
    var wi = weekInfo(wk);
    var workdays = wi.workdays.map(function (d) { return d.iso; });
    var virtual = opts.virtual || {};
    var today = U.todayISO();

    function tryDay(iso) {
      var di = dayInfo(iso, wk, opts.excludeId, virtual, cfg);
      if (di.workday && di.used + need <= di.max + 1e-9) {
        return { ok: true, day: iso, overtime: U.round1(Math.max(0, di.used + need - di.base)) };
      }
      return null;
    }

    if (preferredDay) {
      var pd = dayInfo(preferredDay, wk, opts.excludeId, virtual, cfg);
      if (!pd.workday) return { ok: false, code: 'rest_day', day: preferredDay, error: '这一天是休息日，不能排工作' };
      var hit = tryDay(preferredDay);
      if (hit) return hit;
    } else if (workdays.indexOf(today) !== -1) {
      var todayHit = tryDay(today);
      if (todayHit) return todayHit;
    }

    // 今天之后的工作日优先，其次才是本周更早的日子
    var ordered = workdays.filter(function (iso) { return iso !== preferredDay; });
    ordered.sort(function (a, b) {
      var pa = a < today ? 1 : 0;
      var pb = b < today ? 1 : 0;
      if (pa !== pb) return pa - pb;
      return a < b ? -1 : a > b ? 1 : 0;
    });

    for (var i = 0; i < ordered.length; i++) {
      var di = dayInfo(ordered[i], wk, opts.excludeId, virtual, cfg);
      if (di.used + need <= di.base + 1e-9) return { ok: true, day: ordered[i], overtime: 0 };
    }
    for (var j = 0; j < ordered.length; j++) {
      var dj = dayInfo(ordered[j], wk, opts.excludeId, virtual, cfg);
      if (dj.used + need <= dj.max + 1e-9) {
        return { ok: true, day: ordered[j], overtime: U.round1(Math.max(0, dj.used + need - dj.base)) };
      }
    }
    return { ok: false, code: 'no_slot', error: '本周所有工作日都已排到单日上限' };
  }

  /** 为一组任务草案依次分配具体日期（不写库） */
  function planDrafts(weekKey, drafts, opts) {
    opts = opts || {};
    var virtual = {};
    var list = drafts || [];
    var assignments = list.map(function (d) {
      var slot = chooseDay(weekKey, Number(d.estimate) || 0, d.scheduledDay || null, {
        virtual: virtual,
        excludeId: opts.excludeId
      });
      if (slot.ok && slot.day) virtual[slot.day] = U.round1((virtual[slot.day] || 0) + (Number(d.estimate) || 0));
      return slot.ok ? slot.day : null;
    });
    return {
      ok: assignments.every(function (d) { return !!d; }),
      assignments: assignments,
      week: weekInfo(weekKey)
    };
  }

  function makeTask(draft, weekKey) {
    var criteria = (draft.criteria && draft.criteria.length ? draft.criteria : [
      { text: '产出达到可用状态', keywords: ['完成', '可用'], critical: true }
    ]).map(function (c) {
      return {
        id: U.uid('c'),
        text: String(c.text || ''),
        critical: !!c.critical,
        keywords: Array.isArray(c.keywords) ? c.keywords : []
      };
    });
    var now = U.nowISO();
    return T.normalizeTask({
      id: U.uid('t'),
      title: String(draft.title || '未命名任务').trim(),
      deliverable: String(draft.deliverable || '可交付的成果').trim(),
      why: String(draft.why || draft.deliverable || '完成交付并通过验收').trim(),
      priority: /^P[0-3]$/.test(draft.priority || '') ? draft.priority : 'P2',
      dueDate: draft.dueDate || draft.scheduledDay || null,
      kind: draft.kind === 'progress' ? 'progress' : 'output',
      deliverableType: ['file', 'link', 'text', 'record'].indexOf(draft.deliverableType) !== -1 ? draft.deliverableType : 'text',
      source: draft.source === 'ai' ? 'ai' : 'user',
      workflowId: String(draft.workflowId || ''),
      domain: String(draft.domain || 'generic'),
      videoType: String(draft.videoType || ''),
      references: Array.isArray(draft.references) ? draft.references : [],
      compliance: Array.isArray(draft.compliance) ? draft.compliance : [],
      parentId: String(draft.parentId || ''),
      parentTitle: String(draft.parentTitle || ''),
      dependsOn: Array.isArray(draft.dependsOn) ? draft.dependsOn.slice() : [],
      delivery: !!draft.delivery,
      allowRestDay: !!draft.allowRestDay,
      checklist: normalizeChecklist(draft.checklist),
      criteria: criteria,
      estimate: Math.max(0.5, U.round1(Number(draft.estimate) || 1)),
      status: 'todo',
      weekStart: weekKey,
      scheduledDay: draft.scheduledDay || null,
      submissions: [],
      reviews: [],
      history: [{ at: now, from: null, to: 'todo', note: '创建任务' }],
      createdAt: now,
      updatedAt: now
    });
  }

  // 批量创建前统一校验容量，避免部分写入
  function createTasks(drafts, weekKey, note) {
    weekKey = weekKey || U.currentWeekKey();
    var list = (drafts || []).filter(function (d) { return d && d.title; });
    if (!list.length) return { ok: false, error: '没有可创建的任务' };
    var total = U.round1(list.reduce(function (s, d) { return s + (Number(d.estimate) || 0); }, 0));
    var used = usedHours(weekKey);
    var wi = weekInfo(weekKey);
    if (used + total > wi.max + 1e-9) {
      return {
        ok: false,
        code: 'over_capacity',
        error: '容量不足：' + U.weekRangeLabel(weekKey) + ' 已排 ' + used + ' / 上限 ' + wi.max + ' 小时，再排 ' + total + ' 小时将超配 ' + U.round1(used + total - wi.max) + ' 小时。',
        overflow: U.round1(used + total - wi.max),
        used: used,
        capacity: wi.max,
        total: total
      };
    }

    var legacy = wi.legacy;
    var virtual = {};
    var assignments = [];
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      var est = Number(d.estimate) || 0;
      var day = d.scheduledDay || null;
      if (!legacy) {
        if (day) {
          if (U.weekKeyOfDate(day) !== weekKey) {
            return { ok: false, code: 'day_out_of_week', error: '任务日期 ' + day + ' 不在目标周 ' + U.weekRangeLabel(weekKey) + ' 内。' };
          }
          var di = dayInfo(day, weekKey, null, virtual);
          if (!di.workday && !d.allowRestDay) return { ok: false, code: 'rest_day', error: U.dayLabel(day) + ' 是休息日，不能排工作。' };
          var taskDayMax = !di.workday && d.allowRestDay ? 11 : di.max;
          if (di.used + est > taskDayMax + 1e-9) {
            return {
              ok: false,
              code: 'day_over',
              day: day,
              error: U.dayLabel(day) + ' 已排 ' + di.used + ' / 单日上限 ' + taskDayMax + ' 小时，再排 ' + est + ' 小时将超 ' + U.round1(di.used + est - taskDayMax) + ' 小时。',
              overflow: U.round1(di.used + est - taskDayMax)
            };
          }
        } else {
          var slot = chooseDay(weekKey, est, null, { virtual: virtual });
          if (slot.ok && slot.day) day = slot.day;
        }
        if (day) virtual[day] = U.round1((virtual[day] || 0) + est);
      }
      assignments.push(day);
    }

    var releaseDays = {};
    for (var ri = 0; ri < list.length; ri++) {
      if (/^publish-\d+$/.test(list[ri].workflowId) && assignments[ri]) {
        var releaseKey = (list[ri].parentId || '') + '@' + assignments[ri];
        if (releaseDays[releaseKey]) return { ok: false, code: 'publish_gap', error: '同一父计划的两条发布不能安排在同一天。' };
        releaseDays[releaseKey] = true;
      }
    }

    var tasks = list.map(function (d, idx) {
      return makeTask(Object.assign({}, d, { scheduledDay: assignments[idx] || null }), weekKey);
    });
    commit(function (s) {
      tasks.forEach(function (t) {
        if (note) t.history[0].note = note;
        s.tasks.push(t);
      });
    });
    return {
      ok: true,
      tasks: tasks,
      usedAfter: U.round1(used + total),
      capacity: wi.max,
      total: total,
      assignments: assignments
    };
  }

  function createTask(draft, weekKey, note) {
    var r = createTasks([draft], weekKey, note);
    return r.ok ? { ok: true, task: r.tasks[0], usedAfter: r.usedAfter, capacity: r.capacity } : r;
  }

  function transition(id, to, note) {
    var t = getTask(id);
    if (!t) return { ok: false, error: '任务不存在' };
    var allowed = ALLOWED[t.status] || [];
    if (allowed.indexOf(to) === -1) {
      return { ok: false, error: '状态不能从「' + STATUS_META[t.status].label + '」直接变为「' + (STATUS_META[to] ? STATUS_META[to].label : to) + '」' };
    }
    var from = t.status;
    commit(function () {
      t.status = to;
      t.updatedAt = U.nowISO();
      t.history.push({ at: U.nowISO(), from: from, to: to, note: note || '' });
    });
    return { ok: true, task: t, from: from, to: to };
  }

  function toggleChecklist(id, itemId, done) {
    var t = getTask(id);
    if (!t) return { ok: false, error: '任务不存在' };
    var item = (t.checklist || []).filter(function (x) { return x.id === itemId; })[0];
    if (!item) return { ok: false, error: '清单项不存在' };
    var next = done !== false;
    if (item.done === next) return { ok: true, task: t, item: item, unchanged: true };
    commit(function () {
      item.done = next;
      item.doneAt = next ? U.nowISO() : null;
      t.updatedAt = U.nowISO();
      t.history.push({ at: U.nowISO(), from: t.status, to: t.status, note: (next ? '完成清单「' : '取消清单「') + item.title + '」' });
    });
    var completed = t.checklist.filter(function (x) { return x.done; }).length;
    return { ok: true, task: t, item: item, progress: { completed: completed, total: t.checklist.length } };
  }

  function startTiming(id, now) {
    var t = getTask(id);
    if (!t) return { ok: false, error: '任务不存在' };
    var at = T.iso(now == null ? Date.now() : now);
    var settled = null;
    commit(function (s) {
      s.tasks.forEach(function (other) {
        if (other.id !== t.id && other.timingState === '计时中') {
          T.pause(other, at);
          other.history.push({ at: at, from: other.status, to: other.status, note: '切换到其他任务，自动结算 ' + T.formatDuration(other.actualHours) });
          settled = { id: other.id, title: other.title, actualHours: other.actualHours };
        }
      });
      if (t.timingState === '已暂停') T.resume(t, at);
      else if (t.timingState === '已结束' && t.startAt) {
        t.timingState = '已暂停';
        t.pauseStartedAt = t.endAt;
        t.endAt = null;
        t.pauseRecords.push({ startAt: t.pauseStartedAt, endAt: null, ms: 0 });
        T.resume(t, at);
      } else T.start(t, at);
      t.history.push({ at: at, from: t.status, to: t.status, note: settled ? '开始新计时，已结算上一任务' : '开始计时' });
    });
    return { ok: true, task: t, settled: settled };
  }

  function pauseTiming(id, now) {
    var t = getTask(id);
    if (!t) return { ok: false, error: '任务不存在' };
    var at = T.iso(now == null ? Date.now() : now);
    commit(function () {
      T.pause(t, at);
      t.history.push({ at: at, from: t.status, to: t.status, note: '暂停计时，已用 ' + T.formatDuration(t.actualHours) });
    });
    return { ok: true, task: t };
  }

  function resumeTiming(id, now) {
    var t = getTask(id);
    if (!t) return { ok: false, error: '任务不存在' };
    var at = T.iso(now == null ? Date.now() : now);
    var settled = null;
    commit(function (s) {
      s.tasks.forEach(function (other) {
        if (other.id !== t.id && other.timingState === '计时中') {
          T.pause(other, at);
          other.history.push({ at: at, from: other.status, to: other.status, note: '恢复其他任务，自动结算 ' + T.formatDuration(other.actualHours) });
          settled = { id: other.id, title: other.title, actualHours: other.actualHours };
        }
      });
      T.resume(t, at);
      t.history.push({ at: at, from: t.status, to: t.status, note: '恢复计时，暂停时长已扣除' });
    });
    return { ok: true, task: t, settled: settled };
  }

  function stopTiming(id, now) {
    var t = getTask(id);
    if (!t) return { ok: false, error: '任务不存在' };
    var at = T.iso(now == null ? Date.now() : now);
    commit(function () {
      T.stop(t, at);
      t.history.push({ at: at, from: t.status, to: t.status, note: '结束计时，实际 ' + T.formatDuration(t.actualHours) });
    });
    return { ok: true, task: t };
  }

  function markReminder(id, stage, now) {
    var t = getTask(id);
    if (!t) return { ok: false, error: '任务不存在' };
    var at = T.iso(now == null ? Date.now() : now);
    commit(function () {
      t.reminderStage = stage;
      t.lastReminderAt = at;
      if (stage === 'main') t.nextReminderAt = null;
    });
    return { ok: true, task: t };
  }

  function snoozeTiming(id, now) {
    var t = getTask(id);
    if (!t) return { ok: false, error: '任务不存在' };
    var at = T.iso(now == null ? Date.now() : now);
    commit(function () {
      T.snooze(t, getConfig(), at);
      t.history.push({ at: at, from: t.status, to: t.status, note: '稍后提醒，第 ' + t.snoozeCount + ' 次' });
    });
    return { ok: true, task: t };
  }

  function touchTiming(now) {
    var at = T.iso(now == null ? Date.now() : now);
    var s = getState();
    s.timingMeta.lastSeenAt = at;
    if (global.localStorage) {
      var raw = global.localStorage.getItem(KEY);
      if (!raw) return null;
      try {
        var stored = JSON.parse(raw);
        stored.timingMeta = stored.timingMeta && typeof stored.timingMeta === 'object' ? stored.timingMeta : {};
        stored.timingMeta.lastSeenAt = at;
        global.localStorage.setItem(KEY, JSON.stringify(stored));
      } catch (e) { return null; }
    } else persist();
    return at;
  }

  function reconcileTiming(now) {
    var at = T.iso(now == null ? Date.now() : now);
    var s = getState();
    var previous = s.timingMeta.lastSeenAt;
    var summaries = [];
    if (previous) {
      var awayMs = Math.max(0, Date.parse(at) - Date.parse(previous));
      s.tasks.forEach(function (t) {
        if (t.timingState !== '计时中' || t.awaySummaryAt === previous) return;
        var text = T.awaySummary(t, getConfig(), awayMs, at);
        if (!text) return;
        t.awaySummaryAt = previous;
        t.history.push({ at: at, from: t.status, to: t.status, note: text });
        summaries.push({ taskId: t.id, text: text });
      });
    }
    if (summaries.length) commit(function () {});
    return { ok: true, summaries: summaries, previous: previous };
  }

  function submitTask(id, data, now) {
    var t = getTask(id);
    if (!t) return { ok: false, error: '任务不存在' };
    if (t.status !== 'doing') {
      return { ok: false, error: '只有「进行中」的任务可以提交成果' };
    }
    var submittedAt = T.iso(now == null ? Date.now() : now);
    var submission = {
      id: U.uid('s'),
      at: submittedAt,
      content: String(data.content || '').trim(),
      link: String(data.link || '').trim(),
      files: Array.isArray(data.files) ? data.files : [],
      attachments: Array.isArray(data.attachments) ? data.attachments : [],
      selfEval: String(data.selfEval || '').trim(),
      checkedCriteria: Array.isArray(data.checkedCriteria) ? data.checkedCriteria.slice() : []
    };
    if (!submission.content) return { ok: false, error: '成果内容不能为空' };
    if (!submission.selfEval) return { ok: false, error: '请填写一句自评' };
    if (global.PWB.knowledge) {
      submission.compliance = global.PWB.knowledge.submissionCompliance(t, submission);
      var blocks = submission.compliance.filter(function (x) { return x.severity === 'block'; });
      if (blocks.length) {
        return {
          ok: false,
          code: 'compliance_block',
          error: '阻断规则未通过：' + blocks[0].location + '——' + blocks[0].message,
          compliance: submission.compliance
        };
      }
    }
    commit(function () {
      T.stop(t, submittedAt);
      submission.actualHours = t.actualHours;
      submission.endAt = submittedAt;
      t.submissions.push(submission);
      t.status = 'review';
      t.updatedAt = U.nowISO();
      t.history.push({ at: submittedAt, from: 'doing', to: 'review', note: '提交成果，进入 AI 审核；实际工时 ' + T.formatDuration(t.actualHours) });
    });
    return { ok: true, task: t, submission: submission };
  }

  function attachSubmissionFiles(id, submissionId, attachments) {
    var t = getTask(id);
    if (!t) return { ok: false, error: '任务不存在' };
    var submission = t.submissions.filter(function (x) { return x.id === submissionId; })[0];
    if (!submission) return { ok: false, error: '提交记录不存在' };
    commit(function () {
      submission.attachments = Array.isArray(attachments) ? attachments : [];
      t.updatedAt = U.nowISO();
    });
    return { ok: true, attachments: submission.attachments };
  }

  function recordReview(id, review) {
    var t = getTask(id);
    if (!t) return { ok: false, error: '任务不存在' };
    if (t.status !== 'review') return { ok: false, error: '任务当前不在待审核状态' };
    var next = review.verdict === 'pass' ? 'done' : 'rework';
    var stored = {
      id: U.uid('r'),
      at: U.nowISO(),
      verdict: review.verdict,
      mode: review.mode === 'online' ? 'online' : 'local',
      engineLabel: review.engineLabel || (review.mode === 'online' ? '在线模型' : '本地引擎'),
      reason: review.reason || '',
      score: review.score || { passed: 0, total: t.criteria.length },
      results: (review.results || []).map(function (r) {
        var c = t.criteria.filter(function (x) { return x.id === r.id; })[0];
        return {
          criterionId: r.id,
          text: c ? c.text : (r.text || ''),
          critical: c ? !!c.critical : false,
          pass: !!r.pass,
          hits: Array.isArray(r.hits) ? r.hits : [],
          note: r.note || ''
        };
      }),
      missing: review.missing || [],
      knowledgeRefs: Array.isArray(review.knowledgeRefs) ? review.knowledgeRefs : [],
      compliance: Array.isArray(review.compliance) ? review.compliance : []
    };
    commit(function (s) {
      t.reviews.push(stored);
      t.status = next;
      t.updatedAt = U.nowISO();
      t.history.push({
        at: U.nowISO(),
        from: 'review',
        to: next,
        note: '审核' + (review.verdict === 'pass' ? '通过' : '打回') + '（' + stored.engineLabel + '）'
      });
      if (next === 'done' && t.actualHours > 0) {
        var key = T.calibrationKey(t);
        var entry = s.timingCalibration[key] || { count: 0, ratioSum: 0, averageRatio: 1 };
        var ratio = t.actualHours / (Number(t.estimatedHours) || t.estimate);
        entry.count += 1;
        entry.ratioSum += ratio;
        entry.averageRatio = Math.round(entry.ratioSum / entry.count * 100) / 100;
        entry.updatedAt = U.nowISO();
        s.timingCalibration[key] = entry;
        t.timingRatio = Math.round(ratio * 100) / 100;
      }
    });
    return { ok: true, task: t, review: stored };
  }

  // 兼容旧接口：给某一周设置单一硬上限（仅供历史数据/脚本使用）
  function setCapacity(weekKey, hours) {
    var h = Number(hours);
    if (!isFinite(h) || h < 0) return { ok: false, error: '请输入有效的非负小时数' };
    h = U.round1(h);
    var used = usedHours(weekKey);
    if (h < used) {
      return {
        ok: false,
        code: 'below_used',
        error: '该周已排 ' + used + ' 小时，单周上限不能低于 ' + used + ' 小时（需先移出任务）',
        used: used
      };
    }
    commit(function (s) {
      s.weeks[weekKey] = s.weeks[weekKey] || {};
      s.weeks[weekKey].capacity = h;
    });
    return { ok: true, weekKey: weekKey, capacity: h, used: used, remaining: U.round1(Math.max(0, h - used)) };
  }

  // 调整排期 / 工时：按天 + 按周双重校验，超单日上限整次拒绝
  function scheduleTask(id, patch) {
    var t = getTask(id);
    if (!t) return { ok: false, error: '任务不存在' };
    var scheduledDay;
    if (patch.scheduledDay !== undefined) scheduledDay = patch.scheduledDay || null;
    else if (patch.weekStart && patch.weekStart !== t.weekStart) scheduledDay = null;
    else scheduledDay = t.scheduledDay || null;
    var targetWeek = patch.weekStart || (scheduledDay ? U.weekKeyOfDate(scheduledDay) : t.weekStart);
    if (scheduledDay && U.weekKeyOfDate(scheduledDay) !== targetWeek) {
      return { ok: false, code: 'day_out_of_week', error: '具体日期与目标周不一致，请重新选择。' };
    }
    var newEstimate = patch.estimate !== undefined ? Math.max(0.5, U.round1(Number(patch.estimate) || 0)) : t.estimate;
    var sameWeek = targetWeek === t.weekStart;
    var wi = weekInfo(targetWeek);
    if (scheduledDay) {
      var siblings = getState().tasks.filter(function (x) {
        return x.id !== t.id && x.status !== 'canceled' && (x.parentId || '') === (t.parentId || '');
      });
      if (t.parentId && /^publish-\d+$/.test(t.workflowId)) {
        var sameRelease = siblings.some(function (x) {
          return /^publish-\d+$/.test(x.workflowId) && x.scheduledDay === scheduledDay;
        });
        if (sameRelease) return { ok: false, code: 'publish_gap', error: '同一父计划的两条发布不能安排在同一天。' };
      }
      for (var di = 0; di < t.dependsOn.length; di++) {
        var dependency = siblings.filter(function (x) { return x.workflowId === t.dependsOn[di]; })[0];
        if (dependency && dependency.scheduledDay && (t.delivery ? scheduledDay <= dependency.scheduledDay : scheduledDay < dependency.scheduledDay)) {
          return { ok: false, code: 'dependency', error: '「' + t.title + '」' + (t.delivery ? '必须晚于' : '不能早于') + '前置「' + dependency.title + '」。' };
        }
      }
      for (var si = 0; si < siblings.length; si++) {
        var successor = siblings[si];
        if (successor.dependsOn.indexOf(t.workflowId) !== -1 && successor.scheduledDay && (successor.delivery ? successor.scheduledDay <= scheduledDay : successor.scheduledDay < scheduledDay)) {
          return { ok: false, code: 'dependency', error: '调整后会使「' + successor.title + '」早于或未晚于前置「' + t.title + '」。' };
        }
      }
    }
    var usedTarget = usedHours(targetWeek, t.id);

    if (usedTarget + newEstimate > wi.max + 1e-9) {
      return {
        ok: false,
        code: 'over_capacity',
        error: '目标周「' + U.weekRangeLabel(targetWeek) + '」超过上限：已排 ' + usedTarget + ' / 上限 ' + wi.max + ' 小时，再排 ' + newEstimate + ' 小时会超配 ' + U.round1(usedTarget + newEstimate - wi.max) + ' 小时。',
        overflow: U.round1(usedTarget + newEstimate - wi.max),
        used: usedTarget,
        capacity: wi.max
      };
    }

    var dayAfter = null;
    if (!wi.legacy && scheduledDay) {
      var di = dayInfo(scheduledDay, targetWeek, t.id);
      if (!di.workday && !t.allowRestDay) {
        return { ok: false, code: 'rest_day', day: scheduledDay, error: U.dayLabel(scheduledDay) + ' 是休息日，不能排工作。' };
      }
      var taskDayMax = !di.workday && t.allowRestDay ? 11 : di.max;
      if (di.used + newEstimate > taskDayMax + 1e-9) {
        return {
          ok: false,
          code: 'day_over',
          day: scheduledDay,
          error: U.dayLabel(scheduledDay) + ' 已排 ' + di.used + ' / 单日上限 ' + taskDayMax + ' 小时，再排 ' + newEstimate + ' 小时将超 ' + U.round1(di.used + newEstimate - taskDayMax) + ' 小时。',
          overflow: U.round1(di.used + newEstimate - taskDayMax)
        };
      }
      dayAfter = {
        day: scheduledDay,
        usedAfter: U.round1(di.used + newEstimate),
        overtime: U.round1(Math.max(0, di.used + newEstimate - di.base)),
        base: di.base,
        max: taskDayMax
      };
    }

    var fromWeek = t.weekStart;
    commit(function () {
      if (patch.estimate !== undefined) { t.estimate = newEstimate; t.estimatedHours = newEstimate; }
      if (patch.weekStart || scheduledDay) t.weekStart = targetWeek;
      if (patch.scheduledDay !== undefined || (patch.weekStart && !scheduledDay)) t.scheduledDay = scheduledDay;
      if (patch.title) t.title = patch.title;
      if (patch.deliverable) t.deliverable = patch.deliverable;
      t.updatedAt = U.nowISO();
      t.history.push({
        at: U.nowISO(),
        from: t.status,
        to: t.status,
        note: patch.note || (fromWeek !== targetWeek ? '排期移至 ' + U.weekRangeLabel(targetWeek) : '更新排期/工时')
      });
    });
    return {
      ok: true,
      task: t,
      usedAfter: U.round1(usedTarget + newEstimate),
      capacity: wi.max,
      sameWeek: sameWeek,
      day: dayAfter
    };
  }

  function extendTiming(id, extraHours, now) {
    var target = getTask(id);
    var extra = Number(extraHours);
    if (!target) return { ok: false, error: '任务不存在' };
    if (!(extra > 0)) return { ok: false, error: '加长时长必须大于 0' };
    var at = T.iso(now == null ? Date.now() : now);
    var snapshot = JSON.parse(JSON.stringify(getState()));
    var weekKey = target.weekStart;
    var originalDay = target.scheduledDay;
    var newEstimate = U.round1(target.estimate + extra);
    var affected = [];
    var dependencyIds = [target.workflowId];
    var searching = true;
    while (searching && target.parentId) {
      searching = false;
      getState().tasks.forEach(function (t) {
        if (t.id === target.id || t.status !== 'todo' || (t.parentId || '') !== (target.parentId || '')) return;
        if (affected.indexOf(t) !== -1 || !t.dependsOn.some(function (id) { return dependencyIds.indexOf(id) !== -1; })) return;
        affected.push(t);
        dependencyIds.push(t.workflowId);
        searching = true;
      });
    }
    affected.sort(function (a, b) { return String(a.scheduledDay || '').localeCompare(String(b.scheduledDay || '')); });
    var originalDays = {};
    affected.forEach(function (t) { originalDays[t.id] = t.scheduledDay; t.scheduledDay = null; });

    function rollback(code, error) {
      state = snapshot;
      persist();
      notify();
      return { ok: false, code: code || 'timing_overflow', error: error, weekKey: weekKey, extraHours: extra };
    }
    function findDay(task, earliest, estimate) {
      var start = U.parseISODate(weekKey);
      for (var i = 0; i < 7; i++) {
        var iso = U.toISODate(U.addDays(start, i));
        if (earliest && iso < earliest) continue;
        var di = dayInfo(iso, weekKey, task.id);
        if (!di.workday && !task.allowRestDay) continue;
        var dayMax = !di.workday && task.allowRestDay ? 11 : di.max;
        if (di.used + estimate <= dayMax + 1e-9) return iso;
      }
      return null;
    }

    var targetDay = findDay(target, originalDay || weekKey, newEstimate);
    if (!targetDay) return rollback('timing_overflow', '本周没有能容纳加长工时的日期，未修改任何排期。');
    var targetResult = scheduleTask(id, {
      estimate: newEstimate,
      scheduledDay: targetDay,
      note: '计时加长 ' + U.fmtHours(extra) + '，' + target.estimate + 'h → ' + newEstimate + 'h'
    });
    if (!targetResult.ok) return rollback(targetResult.code, targetResult.error);
    var moved = [{ id: id, title: target.title, day: targetDay }];

    for (var i = 0; i < affected.length; i++) {
      var task = affected[i];
      var earliest = originalDays[task.id] || originalDay || weekKey;
      for (var d = 0; d < task.dependsOn.length; d++) {
        var dependency = getState().tasks.filter(function (x) {
          return (x.parentId || '') === (task.parentId || '') && x.workflowId === task.dependsOn[d];
        })[0];
        if (dependency && dependency.scheduledDay) {
          var required = dependency.scheduledDay;
          if (task.delivery) required = U.toISODate(U.addDays(U.parseISODate(required), 1));
          if (required > earliest) earliest = required;
        }
      }
      var day = findDay(task, earliest, task.estimate);
      if (!day) return rollback('timing_overflow', '后续任务「' + task.title + '」无法顺延：容量不足，已恢复原排期。');
      var result = scheduleTask(task.id, {
        scheduledDay: day,
        note: '计时加长后自动顺延到 ' + U.dayLabel(day)
      });
      if (!result.ok) return rollback(result.code, result.error);
      moved.push({ id: task.id, title: task.title, day: day });
    }
    commit(function () {
      target.reminderStage = '';
      target.snoozeCount = 0;
      target.nextReminderAt = null;
      target.history.push({ at: at, from: target.status, to: target.status, note: '超时加长完成，自动校准 ' + Math.max(0, moved.length - 1) + ' 条后续任务' });
    });
    return { ok: true, task: target, moved: moved, extraHours: extra };
  }

  function calibrationFor(task) {
    if (!task) return null;
    return getState().timingCalibration[T.calibrationKey(task)] || null;
  }

  function cancelTask(id, note) {
    return transition(id, 'canceled', note || '手动取消');
  }

  function updateTask(id, patch) {
    var t = getTask(id);
    if (!t) return { ok: false, error: '任务不存在' };
    commit(function () {
      Object.keys(patch || {}).forEach(function (k) { t[k] = patch[k]; });
      t.updatedAt = U.nowISO();
    });
    return { ok: true, task: t };
  }

  function addChat(message) {
    var msg = Object.assign({
      id: U.uid('m'),
      at: U.nowISO(),
      role: 'assistant',
      text: ''
    }, message || {});
    commit(function (s) { s.chat.push(msg); });
    return msg;
  }

  function updateChat(id, patch) {
    var m = getState().chat.filter(function (x) { return x.id === id; })[0];
    if (!m) return null;
    commit(function () {
      if (patch.card) m.card = patch.card;
      if (patch.text !== undefined) m.text = patch.text;
      if (patch.kind !== undefined) m.kind = patch.kind;
      if (patch.pending !== undefined) m.pending = patch.pending;
    });
    return m;
  }

  function clearChat() {
    commit(function (s) { s.chat = []; });
  }

  function updateSettings(patch) {
    commit(function (s) { s.settings = sanitizeSettings(Object.assign({}, s.settings, patch || {})); });
    return getState().settings;
  }

  function exportData() {
    return JSON.parse(JSON.stringify(getState()));
  }

  function importData(data) {
    if (!data || typeof data !== 'object' || !Array.isArray(data.tasks)) {
      return { ok: false, error: '文件格式不正确：缺少 tasks 数组' };
    }
    try {
      var next = normalizeState(data);
      state = next;
      persist();
      notify();
      return { ok: true, taskCount: next.tasks.length };
    } catch (e) {
      return { ok: false, error: '导入失败：' + e.message };
    }
  }

  function reset() {
    state = defaults();
    writeRaw(JSON.stringify(state));
    notify();
    return state;
  }

  global.PWB = global.PWB || {};
  global.PWB.store = {
    KEY: KEY,
    STATUS_META: STATUS_META,
    ALLOWED: ALLOWED,
    load: load,
    getState: getState,
    subscribe: subscribe,
    getTask: getTask,
    getConfig: getConfig,
    getCapacity: getCapacity,
    usedHours: usedHours,
    capacityInfo: capacityInfo,
    weekInfo: weekInfo,
    dayInfo: dayInfo,
    chooseDay: chooseDay,
    planDrafts: planDrafts,
    buildWorkdays: buildWorkdays,
    createTasks: createTasks,
    createTask: createTask,
    transition: transition,
    toggleChecklist: toggleChecklist,
    startTiming: startTiming,
    pauseTiming: pauseTiming,
    resumeTiming: resumeTiming,
    stopTiming: stopTiming,
    markReminder: markReminder,
    snoozeTiming: snoozeTiming,
    touchTiming: touchTiming,
    reconcileTiming: reconcileTiming,
    extendTiming: extendTiming,
    calibrationFor: calibrationFor,
    submitTask: submitTask,
    attachSubmissionFiles: attachSubmissionFiles,
    recordReview: recordReview,
    scheduleTask: scheduleTask,
    setCapacity: setCapacity,
    cancelTask: cancelTask,
    updateTask: updateTask,
    addChat: addChat,
    updateChat: updateChat,
    clearChat: clearChat,
    updateSettings: updateSettings,
    exportData: exportData,
    importData: importData,
    reset: reset
  };
})(typeof window !== 'undefined' ? window : globalThis);
