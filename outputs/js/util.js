/* 通用工具：日期、文本、DOM 小助手（无依赖） */
(function (global) {
  'use strict';

  var U = {};

  U.pad = function (n) { return n < 10 ? '0' + n : '' + n; };

  U.startOfDay = function (d) {
    var x = new Date(d);
    x.setHours(0, 0, 0, 0);
    return x;
  };

  // 本地日期 -> YYYY-MM-DD（避免 toISOString 的时区偏移）
  U.toISODate = function (d) {
    var x = new Date(d);
    return x.getFullYear() + '-' + U.pad(x.getMonth() + 1) + '-' + U.pad(x.getDate());
  };

  U.parseISODate = function (s) {
    var m = String(s || '').match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
  };

  U.addDays = function (d, n) {
    var x = new Date(d);
    x.setDate(x.getDate() + n);
    return x;
  };

  // 周一为一周起点
  U.weekStartOf = function (d) {
    var x = U.startOfDay(d);
    var offset = (x.getDay() + 6) % 7;
    return U.startOfDay(U.addDays(x, -offset));
  };

  U.currentWeekKey = function () { return U.toISODate(U.weekStartOf(new Date())); };

  U.nextWeekKey = function () { return U.toISODate(U.addDays(U.parseISODate(U.currentWeekKey()), 7)); };

  U.weekKeyOfDate = function (iso) {
    var d = U.parseISODate(iso);
    return d ? U.toISODate(U.weekStartOf(d)) : null;
  };

  U.weekRangeLabel = function (weekKey) {
    var s = U.parseISODate(weekKey);
    if (!s) return '';
    var e = U.addDays(s, 6);
    return (s.getMonth() + 1) + '.' + s.getDate() + ' – ' + (e.getMonth() + 1) + '.' + e.getDate();
  };

  U.weekdayName = function (d) {
    return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
  };

  U.dayLabel = function (iso) {
    var d = U.parseISODate(iso);
    if (!d) return '未指定日期';
    var today = U.startOfDay(new Date());
    if (d.getTime() === today.getTime()) return '今天 · ' + U.weekdayName(d);
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 · ' + U.weekdayName(d);
  };

  U.shortDayLabel = function (iso) {
    var d = U.parseISODate(iso);
    if (!d) return '待定';
    return (d.getMonth() + 1) + '/' + d.getDate();
  };

  U.fmtTime = function (d) {
    var x = d ? new Date(d) : new Date();
    return U.pad(x.getHours()) + ':' + U.pad(x.getMinutes());
  };

  U.nowISO = function () { return new Date().toISOString(); };

  U.uid = function (prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  };

  U.escapeHtml = function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  // 只清理明确的损坏序列；正常中文、常用符号与密钥字段保持原样。
  U.cleanText = function (value) {
    var text = String(value == null ? '' : value);
    var symbols = {
      '\u00e2\u20ac\u0153': '“', '\u00e2\u20ac\u201d': '”', '\u00e2\u20ac\u02dc': '‘', '\u00e2\u20ac\u2122': '’',
      '\u00e2\u20ac\u2013': '–', '\u00e2\u20ac\u2014': '—', '\u00e2\u20ac\u00a2': '•', '\u00e2\u20ac\u00a6': '…'
    };
    Object.keys(symbols).forEach(function (key) { text = text.split(key).join(symbols[key]); });
    return text.replace(/\ufffd|\u951f\u65a4\u62f7/g, '').replace(/\u00c3[\s\S]?/g, '').replace(/\u00e2\u20ac[\s\S]?/g, '');
  };

  U.cleanData = function (value, key) {
    if (key === 'apiKey') return value;
    if (typeof value === 'string') return U.cleanText(value);
    if (Array.isArray(value)) return value.map(function (item) { return U.cleanData(item); });
    if (value && typeof value === 'object') {
      var out = {};
      Object.keys(value).forEach(function (name) { out[name] = U.cleanData(value[name], name); });
      return out;
    }
    return value;
  };

  U.nl2br = function (s) { return U.escapeHtml(s).replace(/\n/g, '<br>'); };

  U.norm = function (s) {
    return String(s || '').toLowerCase().replace(/[\s\u3000]/g, '');
  };

  // 中文二元组，用于轻量相似度判断
  U.bigrams = function (s) {
    var str = U.norm(s).replace(/[^\u4e00-\u9fa5a-z0-9]/g, '');
    var out = [];
    for (var i = 0; i < str.length - 1; i++) out.push(str.slice(i, i + 2));
    return out;
  };

  U.uniq = function (arr) {
    var seen = {}, out = [];
    arr.forEach(function (x) { if (!seen[x]) { seen[x] = 1; out.push(x); } });
    return out;
  };

  U.clamp = function (n, min, max) { return Math.min(max, Math.max(min, n)); };

  U.round1 = function (n) { return Math.round(Number(n) * 10) / 10; };

  U.fmtHours = function (n) {
    var v = U.round1(n);
    return (v % 1 === 0 ? String(v) : v.toFixed(1)) + 'h';
  };

  U.todayISO = function () { return U.toISODate(new Date()); };

  /**
   * 解析中文日期表达，返回 { iso, label, raw } 或 null。
   * 支持：今天/明天/后天、本周三/周三/下周三、11月5日、11/5、下周。
   */
  U.parseDateExpression = function (text) {
    var src = String(text || '');
    var today = U.startOfDay(new Date());
    var baseWeek = U.weekStartOf(today);
    var raw = null, date = null;

    var rel = src.match(/(今天|今日|明天|明日|后天|大后天)/);
    if (rel) {
      raw = rel[0];
      var offsets = { '今天': 0, '今日': 0, '明天': 1, '明日': 1, '后天': 2, '大后天': 3 };
      date = U.addDays(today, offsets[raw]);
    }

    if (!date) {
      var mday = src.match(/(下下周|下周|本周|这周)?\s*周([一二三四五六日天])/);
      if (mday) {
        raw = mday[0];
        var idx = '一二三四五六日'.indexOf(mday[2]);
        if (mday[2] === '天' || mday[2] === '日') idx = 6;
        var prefix = mday[1] || '';
        var start = baseWeek;
        if (prefix === '下周') start = U.addDays(baseWeek, 7);
        if (prefix === '下下周') start = U.addDays(baseWeek, 14);
        date = U.addDays(start, idx);
        if (!prefix && date < today) date = U.addDays(date, 7);
      }
    }

    if (!date) {
      var md = src.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/);
      if (md) {
        raw = md[0];
        date = new Date(today.getFullYear(), Number(md[1]) - 1, Number(md[2]));
      }
    }

    if (!date) {
      var ms = src.match(/(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/);
      if (ms) {
        raw = ms[0];
        date = new Date(Number(ms[1]), Number(ms[2]) - 1, Number(ms[3]));
      }
    }

    if (!date) {
      var m2 = src.match(/(?:^|[^\d])(\d{1,2})[\/\-](\d{1,2})(?:[^\d]|$)/);
      if (m2) {
        raw = m2[0];
        date = new Date(today.getFullYear(), Number(m2[1]) - 1, Number(m2[2]));
      }
    }

    if (!date) {
      var mw = src.match(/(下周|本周|这周)(?!\s*周[一二三四五六日天])/);
      if (mw) {
        raw = mw[0];
        // 「本周 / 这周」不带具体星期时落在今天，而不是已过去的周一
        date = mw[0] === '下周' ? U.addDays(baseWeek, 7) : (today < baseWeek ? baseWeek : today);
      }
    }

    if (!date || isNaN(date.getTime())) return null;
    date = U.startOfDay(date);
    return { iso: U.toISODate(date), date: date, label: U.dayLabel(U.toISODate(date)), raw: raw || '' };
  };

  U.downloadJSON = function (filename, data) {
    var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  };

  global.PWB = global.PWB || {};
  global.PWB.util = U;
})(typeof window !== 'undefined' ? window : globalThis);
