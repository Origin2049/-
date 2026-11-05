/* PRISM 背景偏好：强度持久化、联动补偿、对比度计算与玻璃降级 */
(function (global) {
  'use strict';
  var KEY = 'pwb.workbench.prism';
  var DEFAULT = 65;
  var current = DEFAULT;
  var supported = true;
  var degraded = false;
  var P = {};

  var PALETTE = {
    dark: {
      base: [6, 20, 38], backdrop: [239, 127, 53], panel: [13, 35, 58], scrim: [4, 14, 26],
      text: [244, 248, 252], secondary: [197, 211, 223]
    },
    light: {
      base: [237, 242, 245], backdrop: [239, 127, 53], panel: [237, 242, 245], scrim: [255, 255, 255],
      text: [23, 35, 49], secondary: [70, 91, 107]
    }
  };
  function clamp(value) {
    var n = Math.round(Number(value));
    if (!isFinite(n)) return DEFAULT;
    return Math.max(0, Math.min(100, n));
  }
  function mix(top, bottom, alpha) {
    return top.map(function (channel, i) { return channel * alpha + bottom[i] * (1 - alpha); });
  }
  function luminance(rgb) {
    var channels = rgb.map(function (value) {
      var c = value / 255;
      return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  }
  function ratio(a, b) {
    var l1 = luminance(a), l2 = luminance(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function rounded(value) { return Math.round(value * 100) / 100; }
  function contrastAt(strength, theme) {
    var s = clamp(strength) / 100;
    var p = PALETTE[theme === 'light' ? 'light' : 'dark'];
    var backdrop = s ? mix(p.backdrop, p.base, s) : p.base;
    var panelAlpha = 0.86 - s * 0.18;
    var scrimAlpha = s * (theme === 'light' ? 0.45 : 0.38);
    var panel = mix(p.panel, backdrop, panelAlpha);
    var surface = mix(p.scrim, panel, scrimAlpha);
    return {
      strength: clamp(strength),
      main: rounded(ratio(p.text, surface)),
      secondary: rounded(ratio(p.secondary, surface)),
      panelAlpha: rounded(panelAlpha),
      scrimAlpha: rounded(scrimAlpha),
      surface: surface.map(Math.round)
    };
  }
  function detectSupport() {
    if (!global.CSS || typeof global.CSS.supports !== 'function') return false;
    return global.CSS.supports('(backdrop-filter: blur(1px))') || global.CSS.supports('(-webkit-backdrop-filter: blur(1px))');
  }
  function root() { return global.document && global.document.documentElement; }
  function apply(value, persist) {
    current = clamp(value);
    var s = current / 100;
    var contrast = contrastAt(current, 'dark');
    var el = root();
    if (el) {
      el.dataset.prismStrength = String(current);
      el.style.setProperty('--prism-strength', String(s));
      el.style.setProperty('--prism-panel-alpha', degraded ? '1' : String(contrast.panelAlpha));
      el.style.setProperty('--prism-scrim-alpha', String(contrast.scrimAlpha));
      el.style.setProperty('--prism-backdrop-visibility', current === 0 ? '0' : '1');
      if (degraded) el.classList.add('prism-no-backdrop');
      else el.classList.remove('prism-no-backdrop');
    }
    if (persist !== false) {
      try { if (global.localStorage) global.localStorage.setItem(KEY, String(current)); } catch (e) { /* 隐私模式下仅当前页生效 */ }
    }
    return current;
  }
  function init() {
    supported = detectSupport();
    degraded = !supported;
    var saved = DEFAULT;
    try {
      var raw = global.localStorage ? global.localStorage.getItem(KEY) : null;
      if (raw !== null && raw !== '') saved = clamp(raw);
    } catch (e) { saved = DEFAULT; }
    apply(saved, false);
    return P.status();
  }
  P.STORAGE_KEY = KEY;
  P.DEFAULT_STRENGTH = DEFAULT;
  P.value = function () { return current; };
  P.apply = apply;
  P.reset = function () { return apply(DEFAULT, true); };
  P.init = init;
  P.status = function () { return { strength: current, supported: supported, degraded: degraded }; };
  P.contrastAt = contrastAt;
  P.contrastReport = function (theme) {
    return [0, 25, 50, 75, 100].map(function (strength) { return contrastAt(strength, theme || 'dark'); });
  };
  global.PWB = global.PWB || {};
  global.PWB.prism = P;
})(typeof window !== 'undefined' ? window : globalThis);
