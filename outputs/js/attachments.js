/* 附件本地落盘：File System Access + IndexedDB 句柄/备份，失败降级为文件名 */
(function (global) {
  'use strict';
  var U = global.PWB.util;
  var DB_NAME = 'pwb-attachments-v1';
  var rootHandle = null;
  var dbPromise = null;
  var blobCache = {};
  var F = {};

  function openDb() {
    if (!global.indexedDB) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req = global.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    return dbPromise;
  }
  function put(store, record) {
    return openDb().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(record);
        tx.oncomplete = function () { resolve(record); }; tx.onerror = function () { reject(tx.error); };
      });
    });
  }
  function get(store, id) {
    return openDb().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve, reject) {
        var req = db.transaction(store, 'readonly').objectStore(store).get(id);
        req.onsuccess = function () { resolve(req.result || null); }; req.onerror = function () { reject(req.error); };
      });
    });
  }
  function safeSegment(value) {
    var text = String(value || '').replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').replace(/\s+/g, ' ').replace(/[. ]+$/g, '').trim();
    return (text || '未命名').slice(0, 80);
  }
  function isoWeek(date) {
    var d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    var day = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - day);
    var yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    var week = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
    return d.getUTCFullYear() + '-W' + U.pad(week);
  }
  function timestamp() {
    var d = new Date();
    return String(d.getFullYear()) + U.pad(d.getMonth() + 1) + U.pad(d.getDate()) + '-' + U.pad(d.getHours()) + U.pad(d.getMinutes()) + U.pad(d.getSeconds());
  }
  async function permission(handle) {
    if (!handle) return false;
    if (!handle.queryPermission) return true;
    var result = await handle.queryPermission({ mode: 'readwrite' });
    if (result === 'granted') return true;
    if (result === 'prompt' && handle.requestPermission) return (await handle.requestPermission({ mode: 'readwrite' })) === 'granted';
    return false;
  }
  F.safeSegment = safeSegment;
  F.isoWeek = isoWeek;
  F.setDirectoryHandle = async function (handle) {
    rootHandle = handle || null;
    if (rootHandle) await put('kv', { id: 'root', handle: rootHandle });
    return rootHandle;
  };
  F.init = async function () {
    var saved = await get('kv', 'root');
    if (saved && saved.handle) rootHandle = saved.handle;
    return F.status();
  };
  F.status = function () {
    return { supported: typeof global.showDirectoryPicker === 'function', authorized: !!rootHandle, name: rootHandle ? rootHandle.name : '', protocol: global.location ? global.location.protocol : 'file:' };
  };
  F.authorize = async function () {
    if (typeof global.showDirectoryPicker !== 'function') return { ok: false, reason: 'unsupported' };
    try {
      var handle = await global.showDirectoryPicker({ mode: 'readwrite' });
      await F.setDirectoryHandle(handle);
      return { ok: true, name: handle.name };
    } catch (e) {
      return { ok: false, reason: e.name || 'Error', message: e.message || String(e) };
    }
  };
  async function saveOne(task, file) {
    var id = U.uid('att');
    var originalName = String(file.name || '未命名附件');
    var record = { id: id, name: originalName, mode: 'name-only', path: '', relativePath: '', reason: '' };
    blobCache[id] = file;
    if (!rootHandle || !(await permission(rootHandle))) {
      record.reason = rootHandle ? '目录权限未授予' : '未授权工作台根目录';
      return record;
    }
    var week = isoWeek(new Date());
    var parent = safeSegment(task.parentTitle || '未分组计划');
    var taskName = safeSegment(task.title);
    var stamp = timestamp();
    var fileName = stamp + '-' + originalName;
    try {
      var weekDir = await rootHandle.getDirectoryHandle(week, { create: true });
      var parentDir = await weekDir.getDirectoryHandle(parent, { create: true });
      var taskDir = await parentDir.getDirectoryHandle(taskName, { create: true });
      var suffix = 1;
      while (true) {
        try { await taskDir.getFileHandle(fileName); }
        catch (e) {
          if (e.name !== 'NotFoundError') throw e;
          break;
        }
        suffix += 1;
        fileName = stamp + '-' + suffix + '-' + originalName;
      }
      var fileHandle = await taskDir.getFileHandle(fileName, { create: true });
      var writable = await fileHandle.createWritable();
      await writable.write(file);
      await writable.close();
      record.mode = 'fsa';
      record.name = fileName;
      record.relativePath = [week, parent, taskName, fileName].join('/');
      record.path = rootHandle.name + '/' + record.relativePath;
    } catch (e) {
      record.reason = e.message || String(e);
    }
    await put('files', { id: id, blob: file, name: record.name, path: record.path, updatedAt: U.nowISO() });
    return record;
  }
  F.saveForTask = async function (task, fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    var out = [];
    for (var i = 0; i < files.length; i++) out.push(await saveOne(task, files[i]));
    return out;
  };
  F.exportAttachment = async function (record) {
    var saved = record && record.id ? await get('files', record.id) : null;
    var blob = saved && saved.blob ? saved.blob : (record && blobCache[record.id]);
    if (!blob) return { ok: false, error: '本机没有可导出的附件内容' };
    if (global.document && global.URL && global.URL.createObjectURL) {
      var url = global.URL.createObjectURL(blob);
      var a = global.document.createElement('a');
      a.href = url; a.download = record.name || saved.name || '附件';
      global.document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { global.URL.revokeObjectURL(url); }, 1000);
    }
    return { ok: true, blob: blob, name: record.name };
  };

  global.PWB = global.PWB || {};
  global.PWB.attachments = F;
})(typeof window !== 'undefined' ? window : globalThis);
