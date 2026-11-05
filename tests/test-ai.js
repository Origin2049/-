/* 在线模型：模型名规范化、错误分类、连接测试与本地回退（全部伪造响应） */
const fs = require('fs');
const path = require('path');
const OUTPUT = path.join(__dirname, '..', 'outputs', 'js');
const mem = {};
global.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
  clear: () => { Object.keys(mem).forEach((k) => delete mem[k]); }
};
['util.js', 'timing.js', 'store.js', 'knowledge.js', 'planner.js', 'engine.js', 'ai.js'].forEach((f) => {
  require('vm').runInThisContext(fs.readFileSync(path.join(OUTPUT, f), 'utf8'), { filename: f });
});
const A = global.PWB.ai;
let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}
const base = { useOnline: true, baseURL: 'https://example.test/v1', model: 'deepseek-v4-Flash', apiKey: 'secret-key' };
const originalFetch = global.fetch;
function httpError(status, body) {
  return async () => ({ ok: false, status, text: async () => body });
}
function success(body, inspect) {
  return async (url, opts) => {
    if (inspect) inspect(url, opts);
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
}
function normalized(name) {
  return typeof A.normalizeModel === 'function' ? A.normalizeModel(name) : { model: name };
}

(async () => {
  console.log('\n[1] 模型名规范化与预设');
  check('deepseek-v4-Flash 自动纠正为 deepseek-flash', normalized('deepseek-v4-Flash').model === 'deepseek-flash', JSON.stringify(normalized('deepseek-v4-Flash')));
  check('DeepSeek-Flash 不区分大小写纠正', normalized('DeepSeek-Flash').model === 'deepseek-flash', JSON.stringify(normalized('DeepSeek-Flash')));
  check('全角空格与首尾空格被清理', normalized('　 deepseek-v4-pro 　').model === 'deepseek-v4-pro', JSON.stringify(normalized('　 deepseek-v4-pro 　')));
  check('自动纠正带界面可用提示', /修正为 deepseek-flash/.test(normalized('deepseek-v4-Flash').message || ''), normalized('deepseek-v4-Flash').message || '');
  check('DeepSeek 预设提供合法端点和两个模型', A.presets && /deepseek/.test(A.presets.deepseek.baseURL) && A.presets.deepseek.models.join(',') === 'deepseek-flash,deepseek-v4-pro', JSON.stringify(A.presets || {}));

  console.log('\n[1.1] 设置与回执界面接线');
  const settingsView = fs.readFileSync(path.join(OUTPUT, 'ui-detail.js'), 'utf8');
  const appSource = fs.readFileSync(path.join(OUTPUT, 'app.js'), 'utf8');
  const uiSource = fs.readFileSync(path.join(OUTPUT, 'ui.js'), 'utf8');
  check('设置页提供 DeepSeek 预设、合法模型下拉与测试连接', /data-provider-preset/.test(settingsView) && /deepseek-model-options/.test(settingsView) && /data-action="test-connection"/.test(settingsView));
  check('保存前规范化模型并支持一键改用建议模型', /normalizeModel/.test(appSource) && /use-suggested-model/.test(appSource));
  check('回退卡片呈现修复原因与一键操作', /renderFallback/.test(uiSource) && /suggestedModel/.test(uiSource));

  console.log('\n[2] 伪造 HTTP 错误与本地回退');
  global.fetch = httpError(400, '{"error":{"message":"The supported API model names are deepseek-flash, deepseek-v4-pro, but you passed deepseek-v4-Flash"}}');
  const bad400 = await A.breakdown('写一份周报', {}, base);
  check('400 回退本地并翻译为模型名/参数问题', bad400.mode === 'local' && /模型名|参数/.test(bad400.fallbackReason || ''), bad400.fallbackReason || '');
  check('400 列出服务端可用模型并提供一键替换值', /deepseek-flash/.test(bad400.fallbackReason || '') && /deepseek-v4-pro/.test(bad400.fallbackReason || '') && bad400.fallback && bad400.fallback.suggestedModel === 'deepseek-flash', JSON.stringify(bad400.fallback || {}));

  global.fetch = httpError(401, '{"error":{"message":"invalid key"}}');
  const bad401 = await A.breakdown('写一份周报', {}, base);
  check('401 提示密钥无效且回退本地', bad401.mode === 'local' && /密钥/.test(bad401.fallbackReason || ''), bad401.fallbackReason || '');

  global.fetch = httpError(429, '{"error":{"message":"rate limited"}}');
  const bad429 = await A.breakdown('写一份周报', {}, base);
  check('429 提示限流且回退本地', bad429.mode === 'local' && /限流/.test(bad429.fallbackReason || ''), bad429.fallbackReason || '');

  global.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const badNetwork = await A.breakdown('写一份周报', {}, base);
  check('网络失败明确提示网络/跨域且回退本地', badNetwork.mode === 'local' && /网络|跨域/.test(badNetwork.fallbackReason || ''), badNetwork.fallbackReason || '');

  const reviewTask = { id: 't1', title: '测试任务', deliverable: '成果', domain: 'generic', videoType: '', criteria: [{ id: 'c1', text: '包含甲', critical: true, keywords: ['甲'] }], checklist: [], references: [] };
  const submission = { content: '包含甲', link: '', files: [], selfEval: '', checkedCriteria: [] };
  global.fetch = httpError(400, '{"error":{"message":"The supported API model names are deepseek-flash, deepseek-v4-pro, but you passed deepseek-v4-Flash"}}');
  const review400 = await A.review(reviewTask, submission, base);
  check('在线审核 400 同样回退且不能冒充在线结果', review400.mode === 'local' && /模型名|参数/.test(review400.fallbackReason || '') && review400.engineLabel !== '在线模型 · deepseek-v4-Flash', review400.fallbackReason || '');

  if (typeof A.classifyError === 'function') {
    check('403 分类为无权限', /无权限/.test(A.classifyError({ status: 403, body: '' }).message), A.classifyError({ status: 403, body: '' }).message);
    check('404 分类为端点路径错误', /端点路径/.test(A.classifyError({ status: 404, body: '' }).message), A.classifyError({ status: 404, body: '' }).message);
  } else {
    check('403 分类为无权限', false, 'classifyError 不存在');
    check('404 分类为端点路径错误', false, 'classifyError 不存在');
  }

  console.log('\n[3] 最小连接测试');
  let sentModel = '';
  let sentMessages = [];
  global.fetch = success({ choices: [{ message: { content: 'pong' } }] }, (url, opts) => {
    const body = JSON.parse(opts.body);
    sentModel = body.model;
    sentMessages = body.messages;
  });
  const connected = typeof A.testConnection === 'function' ? await A.testConnection(base) : null;
  check('连接测试规范化实际请求模型名', sentModel === 'deepseek-flash', sentModel);
  check('连接测试只发最小请求并返回 HTTP 状态与摘要', !!connected && connected.ok && connected.status === 200 && /pong/.test(connected.summary || '') && sentMessages.length === 1, JSON.stringify(connected || {}));
  check('连接测试结果不回显密钥', !!connected && !/secret-key/.test(JSON.stringify(connected)), JSON.stringify(connected || {}));

  global.fetch = httpError(400, '{"error":{"message":"The supported API model names are deepseek-flash, deepseek-v4-pro, but you passed deepseek-v4-Flash"}}');
  const failedConnection = typeof A.testConnection === 'function' ? await A.testConnection(base) : null;
  check('连接测试 400 返回可用模型与一键改用的值', !!failedConnection && !failedConnection.ok && failedConnection.status === 400 && failedConnection.suggestedModel === 'deepseek-flash' && /deepseek-v4-pro/.test(failedConnection.summary || ''), JSON.stringify(failedConnection || {}));

  global.fetch = originalFetch;
  console.log('\n结果：' + passed + ' 通过，' + failed + ' 失败');
  process.exit(failed ? 1 : 0);
})().catch((e) => { global.fetch = originalFetch; console.error(e); process.exit(1); });
