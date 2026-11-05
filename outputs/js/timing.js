/* 实时计时：纯时间戳计算、提醒状态、工作时段与估时偏差校准 */
(function (global) {
  'use strict';
  var U = global.PWB.util;
  var T = {};
  var STATES = ['未开始', '计时中', '已暂停', '已结束'];

  function defaults() {
    return {
      workStart: '09:00',
      workEnd: '18:00',
      overtimeUntil: '21:00',
      reminderEarlyPct: 80,
      reminderDuePct: 100,
      snoozeMinutes: 15,
      snoozeLimit: 2
    };
  }
  function date(value) { return value instanceof Date ? value : new Date(value == null ? Date.now() : value); }
  function ms(value) { return date(value).getTime(); }
  function iso(value) { return date(value).toISOString(); }
  function validDate(value) { return value && !isNaN(ms(value)); }
  function timeMinutes(value, fallback) {
    var m = String(value || '').match(/^(\d{2}):(\d{2})$/);
    if (!m) return fallback;
    var n = Number(m[1]) * 60 + Number(m[2]);
    return n >= 0 && n < 1440 && Number(m[1]) < 24 && Number(m[2]) < 60 ? n : fallback;
  }
  function sanitizeSettings(raw) {
    var s = Object.assign({}, defaults(), raw || {});
    var start = timeMinutes(s.workStart, 540);
    var end = timeMinutes(s.workEnd, 1080);
    var overtime = timeMinutes(s.overtimeUntil, 1260);
    if (!(start < end && end <= overtime)) {
      start = 540; end = 1080; overtime = 1260;
    }
    s.workStart = U.pad(Math.floor(start / 60)) + ':' + U.pad(start % 60);
    s.workEnd = U.pad(Math.floor(end / 60)) + ':' + U.pad(end % 60);
    s.overtimeUntil = U.pad(Math.floor(overtime / 60)) + ':' + U.pad(overtime % 60);
    s.reminderEarlyPct = Math.max(1, Math.min(99, Number(s.reminderEarlyPct) || 80));
    s.reminderDuePct = Math.max(s.reminderEarlyPct + 1, Math.min(300, Number(s.reminderDuePct) || 100));
    s.snoozeMinutes = Math.max(1, Math.min(180, Number(s.snoozeMinutes) || 15));
    s.snoozeLimit = Math.max(0, Math.min(10, Math.round(Number(s.snoozeLimit))));
    if (!isFinite(s.snoozeLimit)) s.snoozeLimit = 2;
    return s;
  }
  function normalizeTask(t) {
    t.startAt = validDate(t.startAt) ? iso(t.startAt) : null;
    t.endAt = validDate(t.endAt) ? iso(t.endAt) : null;
    t.pausedMs = Math.max(0, Number(t.pausedMs) || 0);
    t.estimatedHours = Math.max(0.1, Number(t.estimatedHours) || Number(t.estimate) || 1);
    t.actualHours = Math.max(0, Number(t.actualHours) || 0);
    t.timingState = STATES.indexOf(t.timingState) !== -1 ? t.timingState : '未开始';
    t.pauseStartedAt = validDate(t.pauseStartedAt) ? iso(t.pauseStartedAt) : null;
    t.pauseRecords = Array.isArray(t.pauseRecords) ? t.pauseRecords : [];
    t.reminderStage = String(t.reminderStage || '');
    t.snoozeCount = Math.max(0, Math.round(Number(t.snoozeCount) || 0));
    t.nextReminderAt = validDate(t.nextReminderAt) ? iso(t.nextReminderAt) : null;
    t.lastReminderAt = validDate(t.lastReminderAt) ? iso(t.lastReminderAt) : null;
    t.awaySummaryAt = validDate(t.awaySummaryAt) ? iso(t.awaySummaryAt) : null;
    return t;
  }
  function elapsedMs(t, now) {
    if (!t.startAt) return Math.max(0, Number(t.actualHours) || 0) * 3600000;
    var end = now;
    if (t.timingState === '已暂停') end = t.pauseStartedAt || now;
    else if (t.timingState === '已结束' && t.endAt) end = t.endAt;
    return Math.max(0, ms(end) - ms(t.startAt) - (Number(t.pausedMs) || 0));
  }
  function actualHours(t, now) { return elapsedMs(t, now) / 3600000; }
  function resetReminders(t) {
    t.reminderStage = '';
    t.snoozeCount = 0;
    t.nextReminderAt = null;
    t.lastReminderAt = null;
    t.awaySummaryAt = null;
  }
  function start(t, now) {
    t.startAt = iso(now);
    t.endAt = null;
    t.pausedMs = 0;
    t.actualHours = 0;
    t.pauseStartedAt = null;
    t.pauseRecords = [];
    t.timingState = '计时中';
    resetReminders(t);
    return t;
  }
  function pause(t, now) {
    if (t.timingState !== '计时中') return t;
    t.actualHours = actualHours(t, now);
    t.pauseStartedAt = iso(now);
    t.timingState = '已暂停';
    t.pauseRecords.push({ startAt: iso(now), endAt: null, ms: 0 });
    return t;
  }
  function resume(t, now) {
    if (t.timingState !== '已暂停') return t;
    var pausedAt = t.pauseStartedAt || now;
    var duration = Math.max(0, ms(now) - ms(pausedAt));
    t.pausedMs += duration;
    if (t.pauseRecords.length) {
      var record = t.pauseRecords[t.pauseRecords.length - 1];
      record.endAt = iso(now);
      record.ms = duration;
    }
    t.pauseStartedAt = null;
    t.timingState = '计时中';
    return t;
  }
  function stop(t, now) {
    t.actualHours = actualHours(t, now);
    if (t.timingState === '已暂停' && t.pauseRecords.length) {
      var record = t.pauseRecords[t.pauseRecords.length - 1];
      record.endAt = iso(now);
      record.ms = Math.max(0, ms(now) - ms(t.pauseStartedAt || now));
    }
    t.endAt = iso(now);
    t.pauseStartedAt = null;
    t.timingState = '已结束';
    return t;
  }
  function period(settings, now) {
    var s = sanitizeSettings(settings);
    var d = date(now);
    var minute = d.getHours() * 60 + d.getMinutes();
    var start = timeMinutes(s.workStart, 540);
    var end = timeMinutes(s.workEnd, 1080);
    var overtime = timeMinutes(s.overtimeUntil, 1260);
    if (minute < start || minute >= overtime) return { code: 'off', label: '时段外' };
    if (minute >= end) return { code: 'overtime', label: '加班' };
    return { code: 'work', label: '工作时段' };
  }
  function reminder(t, settings, now) {
    if (t.timingState !== '计时中' || !t.startAt) return { type: 'none', reason: 'inactive' };
    var p = period(settings, now);
    if (p.code === 'off') return { type: 'none', reason: 'off-hours', period: p };
    if (t.nextReminderAt && ms(now) < ms(t.nextReminderAt)) return { type: 'none', reason: 'snoozed', period: p };
    var estimate = Number(t.estimatedHours) || Number(t.estimate) || 1;
    var elapsed = actualHours(t, now);
    var duePct = Number(settings.reminderDuePct) || 100;
    var earlyPct = Number(settings.reminderEarlyPct) || 80;
    if (elapsed >= estimate * duePct / 100) {
      if ((Number(t.snoozeCount) || 0) >= (Number(settings.snoozeLimit))) return { type: 'badge', period: p, elapsed: elapsed };
      if (t.reminderStage === 'main') return { type: 'badge', period: p, elapsed: elapsed };
      return { type: 'main', period: p, elapsed: elapsed };
    }
    if (elapsed >= estimate * earlyPct / 100 && !t.reminderStage) return { type: 'early', period: p, elapsed: elapsed };
    return { type: 'none', reason: 'below-threshold', period: p, elapsed: elapsed };
  }
  function snooze(t, settings, now) {
    var s = sanitizeSettings(settings);
    t.snoozeCount = Math.min(s.snoozeLimit, (Number(t.snoozeCount) || 0) + 1);
    t.nextReminderAt = iso(ms(now) + s.snoozeMinutes * 60000);
    t.lastReminderAt = iso(now);
    t.reminderStage = 'snooze';
    return t;
  }
  function formatDuration(hours) {
    var minutes = Math.max(0, Math.round((Number(hours) || 0) * 60));
    var h = Math.floor(minutes / 60);
    var m = minutes % 60;
    return h ? h + 'h' + (m ? U.pad(m) + 'm' : '') : m + 'm';
  }
  function awaySummary(t, settings, awayMs, now) {
    if (t.timingState !== '计时中' || awayMs < 5 * 60000) return '';
    var awayMinutes = Math.round(awayMs / 60000);
    var estimate = Number(t.estimatedHours) || Number(t.estimate) || 1;
    var overtime = Math.max(0, actualHours(t, now) - estimate);
    if (overtime > 0) return '离开 ' + awayMinutes + ' 分钟，该任务已超时 ' + Math.round(overtime * 60) + ' 分钟';
    return '离开 ' + awayMinutes + ' 分钟，已补算实际耗时 ' + formatDuration(actualHours(t, now));
  }
  function calibrationKey(t) {
    return [String(t.domain || 'generic'), String(t.videoType || ''), String(t.workflowId || t.kind || 'output')].join('|');
  }
  function calibrationText(entry) {
    if (!entry || !entry.count) return '';
    var ratio = Number(entry.averageRatio) || 1;
    if (ratio > 1.05) return '这类任务平均超估 ' + U.round1(ratio) + ' 倍';
    if (ratio < 0.95) return '这类任务平均实际为估时 ' + U.round1(ratio) + ' 倍';
    return '这类任务平均估时较准确';
  }
  function applyCalibration(drafts, calibration) {
    var data = calibration || {};
    return (drafts || []).map(function (d) {
      var entry = data[calibrationKey(d)];
      if (!entry || !entry.count || !(Number(entry.averageRatio) > 0)) return d;
      var ratio = Number(entry.averageRatio);
      return Object.assign({}, d, {
        estimate: Math.max(0.5, U.round1(d.estimate * ratio)),
        timingCalibrated: ratio,
        timingCalibrationText: calibrationText(entry)
      });
    });
  }

  T.now = function () { return Date.now(); };
  T.defaults = defaults;
  T.sanitizeSettings = sanitizeSettings;
  T.normalizeTask = normalizeTask;
  T.elapsedMs = elapsedMs;
  T.actualHours = actualHours;
  T.start = start;
  T.pause = pause;
  T.resume = resume;
  T.stop = stop;
  T.period = period;
  T.reminder = reminder;
  T.snooze = snooze;
  T.formatDuration = formatDuration;
  T.awaySummary = awaySummary;
  T.calibrationKey = calibrationKey;
  T.calibrationText = calibrationText;
  T.applyCalibration = applyCalibration;
  T.iso = iso;
  global.PWB = global.PWB || {};
  global.PWB.timing = T;
})(typeof window !== 'undefined' ? window : globalThis);
