/* 附件落盘：路径安全化、年周目录、时间戳防覆盖、降级与再导出 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..', 'outputs');
const stores = { kv: {}, files: {} };

global.location = { protocol: 'file:' };
global.indexedDB = {
  open() {
    const req = {};
    setTimeout(() => {
      req.result = {
        objectStoreNames: { contains: (name) => !!stores[name] },
        createObjectStore(name) { stores[name] = stores[name] || {}; },
        transaction(name) {
          const tx = {};
          tx.objectStore = () => ({
            put(row) { stores[name][row.id] = row; },
            get(id) {
              const request = {};
              setTimeout(() => {
                request.result = stores[name][id] || null;
                if (request.onsuccess) request.onsuccess();
              }, 0);
              return request;
            }
          });
          setTimeout(() => { if (tx.oncomplete) tx.oncomplete(); }, 0);
          return tx;
        }
      };
      if (req.onupgradeneeded) req.onupgradeneeded();
      if (req.onsuccess) req.onsuccess();
    }, 0);
    return req;
  }
};
const downloads = [];
global.URL = {
  createObjectURL: () => 'blob:attachment-test',
  revokeObjectURL: () => {}
};
global.document = {
  body: { appendChild() {} },
  createElement() {
    return {
      click() { downloads.push({ name: this.download, href: this.href }); },
      remove() {}
    };
  }
};
['util.js', 'attachments.js'].forEach((file) => {
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'js', file), 'utf8'), { filename: file });
});

const F = global.PWB.attachments;
let passed = 0;
let failed = 0;
function check(name, condition, detail) {
  if (condition) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}
function directory(name) {
  return {
    name,
    kind: 'directory',
    children: {},
    async queryPermission() { return 'granted'; },
    async getDirectoryHandle(segment, options) {
      if (!this.children[segment]) {
        if (!options || !options.create) {
          const error = new Error('目录不存在'); error.name = 'NotFoundError'; throw error;
        }
        this.children[segment] = directory(segment);
      }
      return this.children[segment];
    },
    async getFileHandle(fileName, options) {
      if (!this.children[fileName]) {
        if (!options || !options.create) {
          const error = new Error('文件不存在'); error.name = 'NotFoundError'; throw error;
        }
        const file = { name: fileName, kind: 'file', writes: [] };
        this.children[fileName] = {
          name: fileName,
          kind: 'file',
          async createWritable() {
            return {
              async write(blob) { file.writes.push(blob); },
              async close() { file.closed = true; }
            };
          },
          file
        };
      }
      return this.children[fileName];
    }
  };
}

(async () => {
  console.log('\n[1] 路径与降级');
  const safe = F.safeSegment('  中文 计划 / A:*?"<>| . ');
  check('路径保留中文与空格并过滤非法字符', /中文 计划/.test(safe) && !/[<>:"/\\|?*]/.test(safe), safe);
  check('非法字符逐字替换，空路径段使用可读默认值', F.safeSegment('***') === '___' && F.safeSegment('') === '未命名');
  check('ISO 年周跨年计算正确', F.isoWeek(new Date(2026, 0, 1)) === '2026-W01' && F.isoWeek(new Date(2025, 11, 29)) === '2026-W01');
  const unsupported = await F.authorize();
  check('不支持目录选择器时明确降级', !unsupported.ok && unsupported.reason === 'unsupported' && !F.status().supported);
  const task = { parentTitle: '中文 计划/品牌', title: '剪辑: 第 1 条' };
  const fallback = await F.saveForTask(task, [{ name: '成果 终稿.txt' }]);
  check('未授权时只记录原文件名并说明原因', fallback[0].mode === 'name-only' && fallback[0].name === '成果 终稿.txt' && !fallback[0].path && !!fallback[0].reason);

  console.log('\n[2] 实际目录写入与防覆盖');
  const root = directory('工作台');
  await F.setDirectoryHandle(root);
  const records = await F.saveForTask(task, [{ name: '成果 终稿.txt', text: '第一版' }, { name: '成果 终稿.txt', text: '第二版' }]);
  const week = F.isoWeek(new Date());
  const prefix = '工作台/' + week + '/中文 计划_品牌/剪辑_ 第 1 条/';
  check('写入路径为根目录/年-周/父计划/任务/文件名', records.every((r) => r.mode === 'fsa' && r.path.indexOf(prefix) === 0 && r.relativePath.endsWith(r.name)), JSON.stringify(records));
  check('文件名带时间戳前缀且保留原名', records.every((r) => /^\d{8}-\d{6}/.test(r.name) && r.name.endsWith('成果 终稿.txt')), records.map((r) => r.name).join(' | '));
  check('同名附件连续写入不会覆盖', records[0].path !== records[1].path, records.map((r) => r.path).join(' | '));
  const taskDir = root.children[week].children['中文 计划_品牌'].children['剪辑_ 第 1 条'];
  check('mock DirectoryHandle 真实收到两份文件内容', Object.keys(taskDir.children).length === 2 && Object.keys(taskDir.children).every((name) => taskDir.children[name].file.closed && taskDir.children[name].file.writes.length === 1), Object.keys(taskDir.children).join(' | '));

  console.log('\n[3] 权限失败与再导出');
  const denied = directory('只读');
  denied.queryPermission = async () => 'denied';
  await F.setDirectoryHandle(denied);
  const deniedRecord = (await F.saveForTask(task, [{ name: '降级.txt' }]))[0];
  check('目录权限失败自动只存文件名', deniedRecord.mode === 'name-only' && deniedRecord.name === '降级.txt' && /权限/.test(deniedRecord.reason));
  await F.setDirectoryHandle(root);
  const exportResult = await F.exportAttachment(records[0]);
  check('附件可从 IndexedDB 备份再导出', exportResult.ok && downloads.some((x) => x.name === records[0].name), JSON.stringify(exportResult));
  const missing = await F.exportAttachment({ id: 'missing', name: '不存在.txt' });
  check('本机无附件内容时明确提示', !missing.ok && /没有可导出/.test(missing.error));
  const appSource = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
  check('附件路径按钮已接入再导出事件', /case 'export-attachment'[\s\S]{0,500}exportAttachment/.test(appSource));

  console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
