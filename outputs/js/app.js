/* 应用编排：事件绑定、对话意图执行、审核流程、设置与数据管理 */
(function (global) {
  'use strict';

  var U = global.PWB.util;
  var S = global.PWB.store;
  var T = global.PWB.timing;
  var E = global.PWB.engine;
  var A = global.PWB.ai;
  var UI = global.PWB.ui;

  var view = {
    route: 'today',
    statusFilter: 'all',
    planWeek: U.currentWeekKey(),
    drawerTaskId: null,
    scrollChat: true,
    busy: false,
    tradeoffLock: false,
    proposalLock: false,
    knowledgeDomain: '',
    knowledgeType: '',
    knowledgeQuery: '',
    knowledgeFolder: 'folder-inbox',
    knowledgeEntryId: null,
    chatAttachments: [],
    timingReminderTaskId: null
  };

  /* ------------------------------------------------------------------ */
  /* 渲染与初始化                                                        */
  /* ------------------------------------------------------------------ */

  function currentSettings() { return S.getState().settings; }

  function toggleTheme() {
    var next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('pwb.workbench.theme', next); } catch (e) { /* 离线或隐私模式下仍可使用当前主题 */ }
    UI.renderShell(S.getState(), view);
  }

  function renderAll() {
    var state = S.getState();
    if (view.route === 'tasks' && !UI.capacity(state, view.planWeek)) view.planWeek = U.currentWeekKey();
    UI.renderShell(state, view);
    if (view.route === 'today') UI.renderToday(state);
    else if (view.route === 'chat') UI.renderChat(state);
    else if (view.route === 'knowledge') UI.renderKnowledge(view);
    else if (view.route === 'settings') UI.renderSettingsPage(state);
    else UI.renderTasks(state, view);
    UI.renderDrawer(state, view);
    if (view.route === 'chat' && view.scrollChat) {
      var log = document.getElementById('chat-log');
      if (log) log.scrollTop = log.scrollHeight;
      view.scrollChat = false;
    }
    updateSendState();
  }

  function updateSendState() {
    var btn = document.getElementById('btn-send');
    if (btn) {
      btn.disabled = view.busy;
      btn.innerHTML = view.busy ? '处理中…' : '发送 ' + UI.icon('send', 'icon-sm');
    }
    updateComposerMeta();
  }

  function updateComposerMeta() {
    var input = document.getElementById('chat-input');
    var meta = document.getElementById('composer-meta');
    if (meta) meta.textContent = (input ? input.value.length : 0) + ' 字 · ' + (view.busy ? '处理中' : 'Enter 发送 · Shift+Enter 换行');
    var list = document.getElementById('chat-attachment-list');
    if (list) list.innerHTML = view.chatAttachments.map(function (file) {
      return '<span title="' + U.escapeHtml(file.name) + '">' + U.escapeHtml(file.name) + '</span>';
    }).join('');
  }

  function seedGreeting() {
    S.addChat({
      role: 'assistant',
      engineLabel: A.label(currentSettings()),
      text: '我是棱镜台的本地 AI。一句话，拆成一整周。把工作说出来，我先拆成带产出物、验收点和工时的任务；你点「确认创建」后才会写进进度页。\n\n也可以直接对我说：新增临时任务、把某个任务改到周三、调整工时、标记完成、查本周剩余，或者问某任务为什么被打回。'
    });
  }

  function navigate(route) {
    if (['today', 'chat', 'tasks', 'knowledge', 'settings'].indexOf(route) === -1) return;
    view.route = route;
    if (route === 'chat') view.scrollChat = true;
    renderAll();
  }

  /* ------------------------------------------------------------------ */
  /* 通用回执                                                            */
  /* ------------------------------------------------------------------ */

  function weekShort(weekKey) {
    if (weekKey === U.currentWeekKey()) return '本周';
    if (weekKey === U.nextWeekKey()) return '下周';
    return U.weekRangeLabel(weekKey);
  }

  function reply(text, opts) {
    return S.addChat(Object.assign({
      role: 'assistant',
      text: text,
      engineLabel: '本地引擎'
    }, opts || {}));
  }

  function receipt(text) {
    return reply(text, { kind: 'receipt', engineLabel: '本地引擎' });
  }

  // 容量回执：基准与加班额度分开表达
  function capacityText(weekKey) {
    var info = S.weekInfo(weekKey);
    if (info.legacy) {
      return weekShort(weekKey) + '已排 ' + info.used + ' / ' + info.max + ' 小时';
    }
    var text = weekShort(weekKey) + '已排 ' + info.used + ' / 基准 ' + info.base + ' / 上限 ' + info.max + ' 小时';
    if (info.overtimeUsed > 0) text += '（其中加班 ' + U.fmtHours(info.overtimeUsed) + '）';
    return text + '；基准剩余 ' + U.fmtHours(info.remainingBase) + '，加班剩余 ' + U.fmtHours(info.remainingOvertime);
  }

  function overtimeNote(overtime) {
    return overtime > 0 ? '，占用加班 ' + U.fmtHours(overtime) : '';
  }

  function restDayText(weekInfo) {
    var rd = weekInfo.config.restDay;
    return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][rd] || '周日';
  }

  function taskListText(list) {
    return list.map(function (t) { return '「' + t.title + '」'; }).join('、');
  }

  /* ------------------------------------------------------------------ */
  /* 对话入口                                                            */
  /* ------------------------------------------------------------------ */

  function sendMessage(text) {
    var value = String(text || '').trim();
    if (!value) return;
    if (view.busy) { UI.toast('上一条还在处理中，稍等一下', 'info'); return; }
    S.addChat({ role: 'user', text: value });
    view.scrollChat = true;
    var input = document.getElementById('chat-input');
    if (input) { input.value = ''; input.style.height = 'auto'; }
    view.chatAttachments = [];
    updateComposerMeta();
    processIntent(value);
  }

  function processIntent(text) {
    var state = S.getState();
    var intent = E.understand(text, state);
    switch (intent.type) {
      case 'breakdown': return handleBreakdown(text);
      case 'add': return handleAdd(intent);
      case 'move': return handleMove(intent);
      case 'estimate': return handleEstimate(intent);
      case 'complete': return handleComplete(intent);
      case 'start': return handleStart(intent);
      case 'cancel': return handleCancel(intent);
      case 'remaining': return handleRemaining(intent);
      case 'why': return handleWhy(intent);
      case 'capacity': return handleCapacity(intent);
      default: return handleHelp();
    }
  }

  function handleHelp() {
    reply('我可以帮你做这些事：\n' +
      '• 拆解任务：「帮我拆解：写一份 Q4 业务复盘报告」\n' +
      '• 新增临时任务：「新增临时任务：整理竞品资料，2 小时」\n' +
      '• 改期：「把周报初稿改到周三」\n' +
      '• 调工时：「把整理资料调整为 3 小时」\n' +
      '• 查容量：「本周还剩多少」\n' +
      '• 问打回：「为什么任务被打回」\n' +
      '也可以说「开始 / 完成 / 取消」某个任务；完成会先引导你提交成果，再走审核。');
  }

  /* ------------------------------------------------------------------ */
  /* 拆解 -> 提案卡片                                                    */
  /* ------------------------------------------------------------------ */

  async function handleBreakdown(text, workflowCtx) {
    view.busy = true;
    updateSendState();
    var pending = S.addChat({
      role: 'assistant',
      pending: true,
      text: '',
      engineLabel: A.label(currentSettings())
    });
    view.scrollChat = true;

    try {
      var result = await A.breakdown(text, workflowCtx || {}, currentSettings());
      if (result.type === 'clarify') {
        S.updateChat(pending.id, {
          pending: false,
          text: result.question,
          card: Object.assign({}, result, { type: 'clarify', status: 'pending' }),
          engineLabel: '本地引擎'
        });
        view.scrollChat = true;
        return;
      }
      var total = U.round1(result.drafts.reduce(function (s, d) { return s + d.estimate; }, 0));
      // 默认落在本周；只有用户明确说「下周」才由拆解结果指定到下周，
      // 本周放不下时由卡片提示，交给用户自己选择切周或调整工时
      var weekKey = result.targetWeek || U.currentWeekKey();
      // 工作流引擎已给出依赖与日期；在线草案缺少日期时由同一排程器补齐
      var plan = global.PWB.planner.schedule(result.drafts, weekKey);
      var drafts = result.drafts.every(function (d) { return !!d.scheduledDay; }) ? result.drafts : plan.drafts;
      var planSummary = result.summary || plan.summary;
      var planOk = result.planOk !== false && planSummary.ok;

      var textReply = result.replyText;
      if (result.fallbackReason) {
        textReply += '\n' + result.fallbackReason;
        UI.toast('在线模型调用失败，已回退本地引擎', 'error');
      }
      var card = {
        type: 'proposal',
        drafts: drafts,
        parentId: result.parentId || U.uid('plan'),
        parentTitle: result.parentTitle || result.subject,
        subject: result.subject,
        domain: result.domain,
        videoType: result.videoType || '',
        variants: result.variants || [],
        selectedVariant: result.selectedVariant || 'standard',
        references: result.references || [],
        compliance: result.compliance || [],
        fallback: result.fallback || null,
        weekKey: weekKey,
        planOk: planOk,
        planSummary: planSummary,
        issues: planSummary.issues || [],
        engineLabel: result.engineLabel || (result.mode === 'online' ? A.label(currentSettings()) : '本地引擎'),
        mode: result.mode || 'local',
        status: 'pending',
        total: total
      };
      S.updateChat(pending.id, { pending: false, text: textReply, card: card, engineLabel: card.engineLabel });
      view.scrollChat = true;
    } catch (e) {
      S.updateChat(pending.id, { pending: false, text: '拆解失败：' + e.message + '。请再试一次。', engineLabel: '本地引擎' });
      UI.toast('拆解失败：' + e.message, 'error');
    } finally {
      view.busy = false;
      updateSendState();
    }
  }

  function confirmProposal(msgId) {
    if (view.proposalLock) return;
    var state = S.getState();
    var msg = state.chat.filter(function (m) { return m.id === msgId; })[0];
    if (!msg || !msg.card || msg.card.type !== 'proposal' || msg.card.status !== 'pending') return;
    var card = msg.card;
    var selected = card.drafts.filter(function (d) { return d.selected !== false; })
      .map(function (d) { return Object.assign({}, d, { source: 'ai' }); });
    if (!selected.length) { UI.toast('请至少选择一条任务', 'info'); return; }
    view.proposalLock = true;
    var result = S.createTasks(selected, card.weekKey, '从对话提案选择性批准');
    view.proposalLock = false;

    if (!result.ok) {
      UI.toast(result.error, 'error');
      reply(result.error + '\n可取消部分选择、切换到另一周，或去进度页调整容量。');
      return;
    }

    S.updateChat(msgId, { card: Object.assign({}, card, { status: 'created', createdCount: result.tasks.length, createdAt: U.nowISO() }) });
    var names = taskListText(result.tasks);
    receipt('已创建 ' + result.tasks.length + ' 个选中任务：' + names + '，排入' + weekShort(card.weekKey) + '。' +
      capacityText(card.weekKey) + '。');
    UI.toast('已创建 ' + result.tasks.length + ' 个任务', 'success');
    view.scrollChat = true;
  }

  function rejectProposal(msgId) {
    var msg = S.getState().chat.filter(function (m) { return m.id === msgId; })[0];
    if (!msg || !msg.card || msg.card.type !== 'proposal' || msg.card.status !== 'pending') return;
    S.updateChat(msgId, { card: Object.assign({}, msg.card, { status: 'rejected', decidedAt: U.nowISO() }) });
    reply('已拒绝整份提案，未写入任何任务。');
    view.scrollChat = true;
  }

  function answerClarify(msgId, value) {
    var msg = S.getState().chat.filter(function (m) { return m.id === msgId; })[0];
    if (!msg || !msg.card || msg.card.type !== 'clarify' || msg.card.status !== 'pending') return;
    var answer = value || msg.card.defaultValue;
    S.updateChat(msgId, { card: Object.assign({}, msg.card, { status: 'done', answer: answer }) });
    handleBreakdown(msg.card.originalText, { videoType: answer, clarified: true });
  }

  function selectVariant(msgId, variantId) {
    var msg = S.getState().chat.filter(function (m) { return m.id === msgId; })[0];
    if (!msg || !msg.card || msg.card.status !== 'pending' || !msg.card.variants) return;
    var variant = msg.card.variants.filter(function (v) { return v.id === variantId; })[0];
    if (!variant) return;
    S.updateChat(msgId, {
      card: Object.assign({}, msg.card, {
        selectedVariant: variantId,
        drafts: variant.drafts,
        planSummary: variant.summary,
        planOk: variant.ok,
        issues: variant.issues
      })
    });
    view.scrollChat = true;
  }

  function updateDraft(msgId, index, patch) {
    var msg = S.getState().chat.filter(function (m) { return m.id === msgId; })[0];
    if (!msg || !msg.card || msg.card.status !== 'pending' || !msg.card.drafts[index]) return;
    var drafts = msg.card.drafts.slice();
    drafts[index] = Object.assign({}, drafts[index], patch);
    S.updateChat(msgId, { card: Object.assign({}, msg.card, { drafts: drafts }) });
  }

  function addDraft(msgId) {
    var msg = S.getState().chat.filter(function (m) { return m.id === msgId; })[0];
    if (!msg || !msg.card || msg.card.status !== 'pending') return;
    var custom = global.PWB.planner.customDraft('新增子任务', 1, null, { parentId: msg.card.parentId, parentTitle: msg.card.parentTitle });
    var planned = global.PWB.planner.schedule(msg.card.drafts.concat([custom]), msg.card.weekKey);
    custom.scheduledDay = planned.drafts[planned.drafts.length - 1].scheduledDay;
    S.updateChat(msgId, { card: Object.assign({}, msg.card, { drafts: msg.card.drafts.concat([custom]) }) });
    view.scrollChat = true;
  }

  /* ------------------------------------------------------------------ */
  /* 临时任务 / 容量取舍                                                 */
  /* ------------------------------------------------------------------ */

  function handleAdd(intent) {
    if (!intent.title) {
      reply('请告诉我临时任务要做什么，例如：「新增临时任务：整理竞品资料，2 小时」。');
      return;
    }
    var state = S.getState();
    var draft = E.makeTempDraft(intent.title, intent.estimate, intent.scheduledDay);
    var weekKey = intent.scheduledDay ? U.weekKeyOfDate(intent.scheduledDay) : U.currentWeekKey();
    if (!weekKey) weekKey = U.currentWeekKey();
    var need = Number(draft.estimate);
    var wi = S.weekInfo(weekKey);

    // 1) 周上限已经放不下 → 直接走取舍
    if (!wi.legacy && wi.used + need > wi.max + 0.001) {
      offerTradeoff(draft, weekKey, state, wi);
      return;
    }

    // 2) 有具体日期按天校验；没日期按「今天 → 其他天」的优先级选落点
    var slot = S.chooseDay(weekKey, need, intent.scheduledDay || null);
    if (!slot.ok) {
      if (slot.code === 'rest_day') {
        reply(U.dayLabel(intent.scheduledDay) + ' 是' + restDayText(wi) + '（休息/规划日），不排工作。可以说「排到本周四」或「下周」。');
      } else {
        offerTradeoff(draft, weekKey, state, wi);
      }
      return;
    }

    // 用户点名了「今天」以外的一天，但那天放不下：不乱挪，交给取舍卡片选择
    if (intent.scheduledDay && intent.scheduledDay !== U.todayISO() &&
        slot.day && slot.day !== intent.scheduledDay && !wi.legacy) {
      draft.scheduledDay = intent.scheduledDay;
      offerTradeoff(draft, weekKey, state, wi);
      return;
    }

    draft.scheduledDay = slot.day || null;
    var r = S.createTask(draft, weekKey, '对话新增临时任务');
    if (!r.ok) { UI.toast(r.error, 'error'); reply(r.error); return; }

    var todayISO = U.todayISO();
    var todayInfo = wi.workdays.filter(function (d) { return d.iso === todayISO; })[0];
    var movedNote = todayInfo && todayInfo.used >= todayInfo.max && slot.day && slot.day !== todayISO
      ? '（今天已排到单日上限，本周内其他工作日还有余额，优先排到 ' + U.dayLabel(slot.day) + '）'
      : '';
    receipt('已创建临时任务「' + draft.title + '」（' + U.fmtHours(need) + '），排到 ' +
      (slot.day ? U.dayLabel(slot.day) : weekShort(weekKey)) + overtimeNote(slot.overtime) + '。' +
      movedNote + capacityText(weekKey) + '。');
    UI.toast('已创建临时任务', 'success');
  }

  function offerTradeoff(draft, weekKey, state, wi) {
    var need = Number(draft.estimate);
    var nextWeekKey = U.toISODate(U.addDays(U.parseISODate(weekKey), 7));
    var nextCap = S.getCapacity(nextWeekKey);
    var suggestion = E.tradeoff(draft, weekKey, state.tasks, wi.max, nextWeekKey, nextCap);
    var hasInWeek = suggestion.options.some(function (o) { return o.action !== 'next'; });
    var card = {
      type: 'tradeoff',
      newDraft: draft,
      weekKey: weekKey,
      info: suggestion,
      options: suggestion.options,
      status: 'pending'
    };
    var overText = suggestion.weeklyOverflow > 0
      ? '本周超配 ' + suggestion.weeklyOverflow + ' 小时。'
      : (suggestion.dayOverflow > 0
        ? U.weekdayName(U.parseISODate(suggestion.targetDay)) + '这一天超 ' + suggestion.dayOverflow + ' 小时，本周整体还有余额。'
        : '');
    reply('「' + draft.title + '」需要 ' + U.fmtHours(need) + '，' + weekShort(weekKey) +
      '已排 ' + wi.used + ' / 上限 ' + wi.max + ' 小时（基准 ' + wi.base + '）。' + overText +
      (hasInWeek ? '下面是本周内可执行的取舍：' : '本周确实容不下，只能延长到下周或调整工时：'), { card: card });
    if (!suggestion.options.length) UI.toast('没有可执行的取舍方案，请先调整工时或容量', 'error');
  }

  function applyTradeoff(msgId, index) {
    if (view.tradeoffLock) return;
    var state = S.getState();
    var msg = state.chat.filter(function (m) { return m.id === msgId; })[0];
    if (!msg || !msg.card || msg.card.type !== 'tradeoff' || msg.card.status !== 'pending') return;
    var card = msg.card;
    var option = (card.options || [])[index];
    if (!option) return;

    view.tradeoffLock = true;
    try {
      var weekKey = card.weekKey;
      var destKey = U.toISODate(U.addDays(U.parseISODate(weekKey), 7));
      var movedNames = [];
      var compressedNames = [];
      var failed = false;
      var createdDay = option.action === 'moveInWeek' ? option.day : null;

      if (option.action === 'rebalance') {
        // 把当天已有任务挪到本周其他天，再让新任务落到原日期
        (option.taskIds || []).forEach(function (id) {
          var t = S.getTask(id);
          if (!t) { failed = true; return; }
          var rc = S.scheduleTask(id, {
            weekStart: weekKey,
            scheduledDay: option.toDay,
            note: '为临时任务腾出位置，移到 ' + U.dayLabel(option.toDay)
          });
          if (rc.ok) movedNames.push(t.title + '（改到 ' + U.shortDayLabel(option.toDay) + '）');
          else failed = true;
        });
        createdDay = option.fromDay || null;
        if (card.newDraft) card.newDraft.scheduledDay = createdDay;
      }

      if (option.action === 'compress') {
        // 本周内压缩工时，不推走任务
        (option.changes || []).forEach(function (ch) {
          var t = S.getTask(ch.id);
          if (!t) { failed = true; return; }
          var before = t.estimate;
          var rc = S.scheduleTask(ch.id, {
            estimate: ch.estimate,
            note: '为临时任务压缩工时 ' + before + 'h → ' + ch.estimate + 'h'
          });
          if (rc.ok) compressedNames.push('「' + t.title + '」' + before + 'h→' + ch.estimate + 'h');
          else failed = true;
        });
        createdDay = option.fromDay || S.chooseDay(weekKey, card.newDraft.estimate).day || null;
      }

      if (option.action === 'move' || option.action === 'cancel') {
        if (option.action === 'move') {
          var destInfo = S.weekInfo(destKey);
          var freeing = option.taskIds.reduce(function (sum, id) {
            var t = state.tasks.filter(function (x) { return x.id === id; })[0];
            return sum + (t ? t.estimate : 0);
          }, 0);
          if (destInfo.used + freeing > destInfo.max + 0.001) {
            UI.toast('下周容量不足以承接这些任务，请先调整下周工时', 'error');
            return;
          }
          option.taskIds.forEach(function (id) {
            var t = S.getTask(id);
            if (!t) return;
            var r = S.scheduleTask(id, {
              weekStart: destKey,
              scheduledDay: null,
              note: '为临时任务腾出容量，顺延到下周'
            });
            if (r.ok) movedNames.push(t.title);
            else failed = true;
          });
        } else {
          option.taskIds.forEach(function (id) {
            var t = S.getTask(id);
            if (!t) return;
            var r = S.cancelTask(id, '为临时任务腾出容量');
            if (r.ok) movedNames.push(t.title);
            else failed = true;
          });
        }
        createdDay = S.chooseDay(weekKey, card.newDraft.estimate).day || null;
      }

      if (failed) {
        UI.toast('部分任务调整失败，请到进度页检查', 'error');
        return;
      }

      var targetWeek = option.action === 'next' ? destKey : weekKey;
      var draft = Object.assign({}, card.newDraft, {
        scheduledDay: option.action === 'next' ? null : createdDay
      });
      var created = S.createTask(draft, targetWeek, '对话插入临时任务');

      if (!created.ok) {
        UI.toast(created.error, 'error');
        reply('插入失败：' + created.error);
        return;
      }

      S.updateChat(msgId, {
        card: Object.assign({}, card, {
          status: 'done',
          appliedLabel: option.label + '，并创建「' + card.newDraft.title + '」'
        })
      });

      var actionText = '';
      if (option.action === 'moveInWeek') actionText = '已把新任务挪到 ' + U.dayLabel(option.day);
      if (option.action === 'rebalance') actionText = '已把' + taskListText(movedNames.map(function (n) { return { title: n }; })) + '在本周内换天';
      if (option.action === 'compress') actionText = '已压缩' + compressedNames.join('、') + '的工时';
      if (option.action === 'move') actionText = '已将' + taskListText(movedNames.map(function (n) { return { title: n }; })) + '顺延到下周';
      if (option.action === 'cancel') actionText = '已取消' + taskListText(movedNames.map(function (n) { return { title: n }; })) + '，释放容量';
      if (option.action === 'next') actionText = '本周未动，';

      var createdTask = created.task;
      var dayInfoAfter = createdTask && createdTask.scheduledDay ? S.dayInfo(createdTask.scheduledDay, targetWeek) : null;
      receipt((actionText ? actionText + '；' : '') + '已创建临时任务「' + card.newDraft.title + '」（' +
        U.fmtHours(card.newDraft.estimate) + '），排到 ' +
        (createdTask && createdTask.scheduledDay ? U.dayLabel(createdTask.scheduledDay) : weekShort(targetWeek)) +
        (dayInfoAfter ? overtimeNote(dayInfoAfter.overtimeUsed) : '') + '。' + capacityText(targetWeek) + '。');
      UI.toast('取舍已执行，临时任务已排入' + weekShort(targetWeek), 'success');
      view.scrollChat = true;
    } finally {
      view.tradeoffLock = false;
    }
  }

  /* ------------------------------------------------------------------ */
  /* 一句话操作                                                          */
  /* ------------------------------------------------------------------ */

  function handleMove(intent) {
    if (!intent.task) {
      reply('没找到要改期的任务。可以点名任务标题，例如：「把周报初稿改到周三」。\n当前任务：' +
        (S.getState().tasks.length ? taskListText(S.getState().tasks.filter(function (t) { return t.status !== 'done' && t.status !== 'canceled'; })) : '暂无'));
      return;
    }
    if (intent.ambiguous) {
      reply('匹配到多个任务，请说得更具体：' + taskListText(intent.candidates) + '。');
      return;
    }
    if (!intent.date) {
      reply('请告诉我要改到哪一天，例如「周三」「11月5日」「下周一」。');
      return;
    }
    var target = U.parseISODate(intent.date.iso);
    if (target < U.startOfDay(new Date())) {
      reply('目标日期 ' + intent.date.label + ' 已经过去，请换一个日期。');
      return;
    }
    var weekKey = U.weekKeyOfDate(intent.date.iso);
    var r = S.scheduleTask(intent.task.id, {
      weekStart: weekKey,
      scheduledDay: intent.date.iso,
      note: '改期到 ' + intent.date.label
    });
    if (!r.ok) {
      reply('未执行改期：' + r.error);
      UI.toast(r.error, 'error');
      return;
    }
    receipt('已将「' + intent.task.title + '」改到 ' + intent.date.label + '（' + weekShort(weekKey) + '）' +
      (r.day ? overtimeNote(r.day.overtimeUsed) : '') + '。' + capacityText(weekKey) + '。');
    UI.toast('已改期到 ' + intent.date.label, 'success');
    if (view.drawerTaskId === intent.task.id) renderAll();
  }

  function handleEstimate(intent) {
    if (!intent.task) {
      reply('没找到要调整工时的任务，请点名标题，例如：「把整理资料调整为 3 小时」。');
      return;
    }
    if (intent.ambiguous) {
      reply('匹配到多个任务，请说得更具体：' + taskListText(intent.candidates) + '。');
      return;
    }
    if (!intent.hours || intent.hours <= 0) {
      reply('请给出新的预估工时，例如「改成 3 小时」。');
      return;
    }
    var r = S.scheduleTask(intent.task.id, {
      estimate: intent.hours,
      note: '工时调整为 ' + intent.hours + ' 小时'
    });
    if (!r.ok) {
      reply('未执行工时调整：' + r.error);
      UI.toast(r.error, 'error');
      return;
    }
    receipt('已将「' + intent.task.title + '」的预估工时调整为 ' + U.fmtHours(intent.hours) + '。' +
      capacityText(intent.task.weekStart) + '。');
    UI.toast('工时已调整', 'success');
  }

  function handleComplete(intent) {
    if (!intent.task) {
      reply('没找到对应任务。请点名标题，例如：「标记整理资料完成」。');
      return;
    }
    if (intent.ambiguous) {
      reply('匹配到多个任务，请说得更具体：' + taskListText(intent.candidates) + '。');
      return;
    }
    var t = intent.task;
    if (t.status === 'todo') {
      reply('「' + t.title + '」还没开始。先点「开始做」，完成后再提交成果并由 AI 审核，状态才会变成已完成。');
      return;
    }
    if (t.status === 'rework') {
      reply('「' + t.title + '」上次被打回。先点「开始返工」，补齐返工清单后再提交成果。');
      return;
    }
    if (t.status === 'review') {
      reply('「' + t.title + '」正在待审核，审核结束后会自动流转为已完成或已打回。');
      return;
    }
    if (t.status === 'done') {
      reply('「' + t.title + '」已经是已完成状态，审核记录在任务详情里可查。');
      return;
    }
    if (t.status === 'canceled') {
      reply('「' + t.title + '」已取消，不能标记完成。');
      return;
    }
    reply('「' + t.title + '」需要提交成果并经过审核，不能直接标记完成。我已打开提交表单。');
    UI.openSubmit(t, S.getState());
  }

  function handleStart(intent) {
    if (!intent.task) { reply('没找到要开始的任务，请点名标题。'); return; }
    if (intent.task.status !== 'todo') {
      reply('「' + intent.task.title + '」当前是「' + UI.statusLabel(intent.task.status) + '」，不能重复开始。');
      return;
    }
    var r = S.transition(intent.task.id, 'doing', '开始执行');
    if (!r.ok) { reply(r.error); return; }
    receipt('已开始「' + intent.task.title + '」，状态：进行中。完成主体工作后提交成果，进入 AI 审核。');
    UI.toast('已开始任务', 'success');
  }

  function handleCancel(intent) {
    if (!intent.task) { reply('没找到要取消的任务，请点名标题。'); return; }
    var r = S.cancelTask(intent.task.id, '对话取消任务');
    if (!r.ok) { reply('未取消：' + r.error); return; }
    receipt('已取消「' + intent.task.title + '」，它不再占用周容量。' + capacityText(intent.task.weekStart) + '。');
    UI.toast('任务已取消', 'info');
  }

  function handleRemaining(intent) {
    var weekKey = intent.weekKey || U.currentWeekKey();
    var info = S.weekInfo(weekKey);
    var today = U.todayISO();
    var tasks = S.getState().tasks.filter(function (t) { return t.weekStart === weekKey && t.status !== 'canceled'; });
    var open = tasks.filter(function (t) { return t.status !== 'done'; });

    if (intent.scope === 'today') {
      var di = info.workdays.filter(function (d) { return d.iso === today; })[0];
      if (!di) {
        reply('今天是' + restDayText(info) + '（休息/规划日），不排工作。\n' + weekSummaryText(weekKey, info) +
          '\n可以说「排到本周一」或「下周」。');
        return;
      }
      var dayLine = '今天（' + U.dayLabel(today) + '）：已排 ' + di.used + ' / 单日上限 ' + di.max +
        ' 小时（基准 ' + di.base + 'h' + (di.used > di.base ? '，占用加班 ' + U.fmtHours(di.overtimeUsed) : '') + '）。\n' +
        '基准剩余 ' + U.fmtHours(di.remainingBase) + '，加班剩余 ' + U.fmtHours(di.remainingOvertime) + '。';
      if (di.used >= di.max) dayLine += '\n今天已到单日上限，新任务会优先排到本周其他还有余额的工作日。';
      reply(dayLine);
      return;
    }

    var line = weekSummaryText(weekKey, info);
    var dayLines = info.workdays.map(function (d) {
      var label = U.weekdayName(U.parseISODate(d.iso));
      return label + ' ' + d.used + '/' + d.max + 'h' + (d.overtimeUsed > 0 ? '（加班 ' + U.fmtHours(d.overtimeUsed) + '）' : '');
    }).join(' · ');
    line += '\n每日：' + dayLines;
    if (tasks.length) {
      line += '\n共 ' + tasks.length + ' 个任务';
      if (open.length) line += '，未完成 ' + open.length + ' 个：' + taskListText(open) + '。';
      else line += '，已全部完成。';
    }
    reply(line + '\n如需临时插入任务，直接说「新增临时任务：…，N 小时」，我会按单日上限和本周余额找落点。');
  }

  function weekSummaryText(weekKey, info) {
    var head = weekShort(weekKey) + '（' + U.weekRangeLabel(weekKey) + '）：已排 ' + info.used +
      ' / 基准 ' + info.base + ' / 上限 ' + info.max + ' 小时';
    if (info.overtimeUsed > 0) head += '（其中加班 ' + U.fmtHours(info.overtimeUsed) + '）';
    return head + '\n基准剩余 ' + U.fmtHours(info.remainingBase) + '，加班剩余 ' + U.fmtHours(info.remainingOvertime) +
      (info.remainingOvertime <= 0 ? '（本周已到上限）' : '');
  }

  function handleWhy(intent) {
    if (!intent.task) {
      var reworks = S.getState().tasks.filter(function (t) { return t.status === 'rework'; });
      reply(reworks.length
        ? '目前被打回的任务有：' + taskListText(reworks) + '。请点名其中一个，我再展开原因。'
        : '目前没有处于「已打回」状态的任务。');
      return;
    }
    var t = intent.task;
    var latest = t.reviews.length ? t.reviews[t.reviews.length - 1] : null;
    if (!latest) {
      reply('「' + t.title + '」还没有审核记录，暂时无法说明打回原因。');
      return;
    }
    var missing = (latest.missing || []).map(function (m) { return '• ' + m.text + (m.critical ? '（关键）' : ''); }).join('\n');
    reply('「' + t.title + '」在 ' + U.fmtTime(latest.at) + ' 被' + (latest.engineLabel || '本地引擎') + '判定为「' +
      (latest.verdict === 'pass' ? '通过' : '打回') + '」。\n原因：' + latest.reason +
      (missing ? '\n未命中验收点：\n' + missing : '') +
      (t.status === 'rework' ? '\n请补齐后再提交；返工清单也保存在任务详情里。' : ''),
      {
        card: {
          type: 'review',
          taskId: t.id,
          verdict: latest.verdict,
          reason: latest.reason,
          missing: latest.missing,
          score: latest.score,
          engineLabel: latest.engineLabel
        }
      });
  }

  function handleCapacity(intent) {
    var cfg = S.getConfig();
    // 新模型不再用「本周一个总工时」，这里只支持调整每日基准，其余去设置页
    if (/每天|每日/.test(intent.raw || '') && intent.hours > 0) {
      S.updateSettings({ dayBaseHours: intent.hours });
      view.planWeek = U.currentWeekKey();
      receipt('已将每日基准工时设为 ' + U.fmtHours(intent.hours) + '，周基准随之变为 ' +
        U.fmtHours(intent.hours * cfg.workDaysPerWeek) + '。' + capacityText(U.currentWeekKey()) + '。');
      UI.toast('每日基准已更新', 'success');
      return;
    }
    reply('容量已改成按天计算：每天基准 ' + cfg.dayBaseHours + 'h + 加班额度 ' + cfg.dayOvertimeHours +
      'h（单日上限 ' + U.round1(cfg.dayBaseHours + cfg.dayOvertimeHours) + 'h），每周 ' + cfg.workDaysPerWeek +
      ' 个工作日，周基准 ' + U.round1(cfg.workDaysPerWeek * cfg.dayBaseHours) + 'h、上限 ' +
      U.round1(cfg.workDaysPerWeek * (cfg.dayBaseHours + cfg.dayOvertimeHours)) + 'h。\n' +
      '要改工作日数 / 每日基准 / 加班上限 / 休息日，请点侧栏「设置」；也可以直接说「每日基准改为 6 小时」。');
  }

  /* ------------------------------------------------------------------ */
  /* 任务状态操作与审核                                                  */
  /* ------------------------------------------------------------------ */

  function startTask(id) {
    var t = S.getTask(id);
    if (!t) return;
    if (t.status !== 'todo') { UI.toast('该任务不能开始', 'error'); return; }
    var r = S.transition(id, 'doing', '开始执行');
    if (!r.ok) { UI.toast(r.error, 'error'); return; }
    var timing = S.startTiming(id);
    if (timing.settled) UI.toast('已结算上一任务：' + T.formatDuration(timing.settled.actualHours), 'info');
    UI.toast('已开始「' + t.title + '」并计时', 'success');
  }

  function reworkTask(id) {
    var t = S.getTask(id);
    if (!t) return;
    if (t.status !== 'rework') { UI.toast('该任务不在已打回状态', 'error'); return; }
    var r = S.transition(id, 'doing', '开始返工');
    if (!r.ok) { UI.toast(r.error, 'error'); return; }
    S.startTiming(id);
    UI.toast('已进入返工并恢复计时，补齐后重新提交', 'success');
  }

  function openSubmitFor(id) {
    var t = S.getTask(id);
    if (!t) return;
    if (t.status === 'todo') { UI.toast('请先开始做，再提交成果', 'info'); return; }
    if (t.status === 'rework') { UI.toast('请先点击「开始返工」，再提交新的成果', 'info'); return; }
    if (t.status !== 'doing') { UI.toast('该任务当前不能提交', 'error'); return; }
    UI.openSubmit(t, S.getState());
  }

  function cancelWithConfirm(id) {
    var t = S.getTask(id);
    if (!t) return;
    if (!global.confirm('确认取消「' + t.title + '」？取消后不再占用周容量。')) return;
    var r = S.cancelTask(id, '手动取消');
    if (!r.ok) { UI.toast(r.error, 'error'); return; }
    UI.toast('任务已取消', 'info');
  }

  async function submitForm(form) {
    var taskId = form.getAttribute('data-task');
    var t = S.getTask(taskId);
    if (!t) return;
    var content = form.elements.content.value.trim();
    var selfEval = form.elements.selfEval.value.trim();
    if (!content) { UI.toast('成果内容不能为空', 'error'); return; }
    if (!selfEval) { UI.toast('请填写一句自评', 'error'); return; }
    var fileInput = form.elements.files;
    var files = fileInput && fileInput.files ? Array.prototype.map.call(fileInput.files, function (f) { return f.name; }) : [];
    var checked = Array.prototype.map.call(form.querySelectorAll('input[name="criteria"]:checked'), function (el) { return el.value; });
    var r = S.submitTask(taskId, {
      content: content,
      link: form.elements.link.value.trim(),
      files: files,
      selfEval: selfEval,
      checkedCriteria: checked
    });
    if (!r.ok) {
      if (r.code === 'compliance_block') {
        var complianceRoot = document.getElementById('submit-compliance');
        if (complianceRoot) complianceRoot.innerHTML = UI.renderComplianceOnly(r.compliance);
      }
      UI.toast(r.error, 'error'); return;
    }
    if (fileInput && fileInput.files && fileInput.files.length && global.PWB.attachments) {
      try {
        var attachmentRecords = await global.PWB.attachments.saveForTask(t, fileInput.files);
        S.attachSubmissionFiles(taskId, r.submission.id, attachmentRecords);
        var savedCount = attachmentRecords.filter(function (x) { return x.mode === 'fsa'; }).length;
        if (savedCount < attachmentRecords.length) UI.toast('部分附件仅记录文件名：请先授权目录或检查浏览器权限', 'info');
        else if (savedCount > 0) UI.toast('附件已写入授权目录并记录路径', 'success');
      } catch (attachmentError) {
        UI.toast('附件落盘失败，已保留文件名：' + attachmentError.message, 'error');
      }
    }
    view.drawerTaskId = taskId;
    UI.closeModal();
    UI.toast('已提交，AI 审核中…', 'info');
    runReview(taskId, r.submission);
  }

  async function runReview(taskId, submission) {
    try {
      await new Promise(function (resolve) { setTimeout(resolve, 500); });
      var state = S.getState();
      var t = S.getTask(taskId);
      if (!t || t.status !== 'review') return;
      var result = await A.review(t, submission, state.settings);
      var recorded = S.recordReview(taskId, result);
      if (!recorded.ok) { UI.toast(recorded.error, 'error'); return; }
      if (result.fallbackReason) UI.toast(result.fallback ? result.fallback.message : '在线审核失败，已回退本地引擎', 'error');

      var pass = result.verdict === 'pass';
      if (pass && global.PWB.knowledge) {
        try { await global.PWB.knowledge.archiveTask(t, submission); }
        catch (archiveError) { UI.toast('成果已归档失败：' + archiveError.message, 'error'); }
      }
      var text = '「' + t.title + '」审核' + (pass ? '通过' : '被打回') + '：' + result.score.passed + '/' + result.score.total +
        ' 个验收点命中。' + (pass ? '任务已自动流转为已完成。' : criticalText(result));
      S.addChat({
        role: 'assistant',
        text: text,
        engineLabel: result.engineLabel,
        card: {
          type: 'review',
          taskId: taskId,
          verdict: result.verdict,
          reason: result.reason,
          missing: result.missing,
          score: result.score,
          engineLabel: result.engineLabel,
          fallback: result.fallback || null
        }
      });
      view.scrollChat = view.route === 'chat';
      UI.toast(pass ? '审核通过，任务已完成' : '审核打回，请查看返工清单', pass ? 'success' : 'error');
      if (!pass) view.drawerTaskId = taskId;
      renderAll();
    } catch (e) {
      UI.toast('审核流程异常：' + e.message, 'error');
    }
  }

  function criticalText(result) {
    var critical = (result.criticalFailed || []).map(function (m) { return '「' + m.text + '」'; }).join('、');
    return critical ? '关键验收点缺失：' + critical + '。' : '请查看返工清单。';
  }

  /* ------------------------------------------------------------------ */
  /* 实时计时与超时提醒                                                  */
  /* ------------------------------------------------------------------ */

  function updateTimingReadouts() {
    var nodes = document.querySelectorAll('[data-timing-task]');
    Array.prototype.forEach.call(nodes, function (node) {
      var task = S.getTask(node.getAttribute('data-timing-task'));
      if (task) node.innerHTML = UI.renderTiming(task);
    });
  }

  function checkTimingReminders() {
    if (document.hidden) return;
    var modalRoot = document.getElementById('modal-root');
    if (modalRoot && modalRoot.innerHTML && !document.getElementById('timing-reminder')) return;
    var active = S.getState().tasks.filter(function (t) { return t.timingState === '计时中'; });
    if (!active.length) { view.timingReminderTaskId = null; return; }
    var task = active[0];
    var reminder = T.reminder(task, S.getConfig(), T.now());
    if (reminder.type === 'early') {
      S.markReminder(task.id, 'early', T.now());
      UI.toast('「' + task.title + '」已到计划工时 ' + S.getConfig().reminderEarlyPct + '%，目前 ' + T.formatDuration(reminder.elapsed), 'info');
    } else if (reminder.type === 'main' && view.timingReminderTaskId !== task.id) {
      view.timingReminderTaskId = task.id;
      S.markReminder(task.id, 'main', T.now());
      UI.openTimingReminder(S.getTask(task.id), S.getConfig());
    }
  }

  function timingTick() {
    if (document.hidden) return;
    updateTimingReadouts();
    checkTimingReminders();
    S.touchTiming(T.now());
  }

  function extendTiming(id, minutes) {
    var task = S.getTask(id);
    var hours = Number(minutes) / 60;
    if (!task || !(hours > 0)) { UI.toast('请输入有效的加长分钟数', 'error'); return; }
    var result = S.extendTiming(id, hours, T.now());
    if (!result.ok) {
      UI.closeModal();
      view.timingReminderTaskId = null;
      reply('计时加长未执行：' + result.error, {
        card: { type: 'timing-overflow', taskId: id, extraHours: hours, error: result.error, status: 'pending' }
      });
      view.route = 'chat';
      renderAll();
      UI.toast('容量不足，已恢复原排期并给出取舍', 'error');
      return;
    }
    UI.closeModal();
    view.timingReminderTaskId = null;
    var movedText = result.moved.map(function (x) { return '「' + x.title + '」' + U.shortDayLabel(x.day); }).join('、');
    receipt('已为「' + task.title + '」加长 ' + T.formatDuration(hours) + '，自动校准排期：' + movedText + '。');
    view.route = 'tasks';
    view.drawerTaskId = id;
    renderAll();
    UI.toast('已加长并顺延后续任务，未超出容量', 'success');
  }

  /* ------------------------------------------------------------------ */
  /* 进度页表单                                                          */
  /* ------------------------------------------------------------------ */

  function quickAdd(form) {
    var title = form.elements.title.value.trim();
    var estimate = Number(form.elements.estimate.value) || 2;
    if (!title) { UI.toast('请填写任务标题', 'error'); return; }
    var draft = E.makeTempDraft(title, estimate);
    var slot = S.chooseDay(view.planWeek, estimate);
    if (!slot.ok) {
      UI.toast('这一周已没有可用工作日，请先在对话页做取舍或切到下周', 'error');
      return;
    }
    draft.scheduledDay = slot.day;
    var r = S.createTask(draft, view.planWeek, '进度页快速排入');
    if (!r.ok) { UI.toast(r.error, 'error'); return; }
    S.addChat({
      role: 'assistant',
      kind: 'receipt',
      text: '已创建「' + draft.title + '」（' + U.fmtHours(estimate) + '），排到 ' + U.dayLabel(slot.day) +
        overtimeNote(slot.overtime) + '。' + capacityText(view.planWeek) + '。',
      engineLabel: '本地引擎'
    });
    form.reset();
    UI.toast('已排入 ' + U.dayLabel(slot.day), 'success');
  }

  /* ------------------------------------------------------------------ */
  /* 设置与数据                                                          */
  /* ------------------------------------------------------------------ */

  function openSettings() {
    if (view.route !== 'settings') {
      view.route = 'settings';
      renderAll();
    }
    updateDirectoryStatus();
    updatePrismSettings();
  }

  function updatePrismSettings() {
    var slider = document.getElementById('background-strength');
    if (!slider || !global.PWB.prism) return;
    var P = global.PWB.prism;
    var status = P.status();
    slider.value = status.strength;
    document.getElementById('background-strength-value').textContent = status.strength + '%';
    document.getElementById('backdrop-status').textContent = status.degraded
      ? '玻璃效果：已降级为实色（当前浏览器不支持 backdrop-filter）'
      : '玻璃效果：已启用；强度同时联动面板与文字蒙层补偿。';
    var theme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    var contrast = P.contrastAt(status.strength, theme);
    document.getElementById('background-contrast-status').textContent = '当前档位对比度：主文 ' + contrast.main + ':1 · 次级 ' + contrast.secondary + ':1';
  }

  function updateDirectoryStatus() {
    var el = document.getElementById('directory-status');
    if (!el || !global.PWB.attachments) return;
    var status = global.PWB.attachments.status();
    el.textContent = status.authorized ? '已授权：' + status.name : (status.supported ? '未授权 · 当前仅记录文件名' : '当前浏览器不支持 · 仅记录文件名');
  }

  async function authorizeDirectory() {
    var result = await global.PWB.attachments.authorize();
    if (result.ok) UI.toast('已授权目录：' + result.name, 'success');
    else if (result.reason === 'AbortError') UI.toast('已取消目录授权，仍只记录文件名', 'info');
    else UI.toast('目录授权不可用，已降级为仅记录文件名', 'error');
    updateDirectoryStatus();
  }

  async function exportAttachment(id) {
    var record = null;
    S.getState().tasks.some(function (task) {
      return task.submissions.some(function (submission) {
        return (submission.attachments || []).some(function (file) {
          if (file.id !== id) return false;
          record = file;
          return true;
        });
      });
    });
    if (!record) { UI.toast('未找到附件记录', 'error'); return; }
    try {
      var result = await global.PWB.attachments.exportAttachment(record);
      if (result.ok) UI.toast('已导出附件：' + record.name, 'success');
      else UI.toast(result.error, 'error');
    } catch (e) {
      UI.toast('附件导出失败：' + e.message, 'error');
    }
  }

  async function testConnection(form) {
    var resultEl = document.getElementById('connection-result');
    var normalized = A.normalizeModel(form.elements.model.value);
    var settings = {
      useOnline: true,
      baseURL: form.elements.baseURL.value.trim(),
      model: normalized.model,
      apiKey: form.elements.apiKey.value.trim()
    };
    if (!settings.baseURL || !settings.model || !settings.apiKey) {
      UI.toast('请先填写 Base URL、Model 和 API Key', 'error'); return;
    }
    if (resultEl) resultEl.textContent = '正在发送最小测试请求…';
    var result = await A.testConnection(settings);
    if (resultEl) {
      resultEl.className = 'connection-result ' + (result.ok ? 'is-ok' : 'is-error');
      resultEl.innerHTML = '<span>' + UI.esc(result.summary) + '</span>' + (!result.ok && result.suggestedModel
        ? '<button type="button" class="text-btn" data-action="use-suggested-model" data-model="' + UI.esc(result.suggestedModel) + '">一键改用 ' + UI.esc(result.suggestedModel) + '</button>' : '');
    }
  }

  function useSuggestedModel(value) {
    var normalized = A.normalizeModel(value);
    if (!normalized.model) return;
    S.updateSettings({ model: normalized.model });
    var form = document.getElementById('settings-form');
    if (form) form.elements.model.value = normalized.model;
    UI.toast('已改用 ' + normalized.model + '，下次在线请求生效', 'success');
  }

  function saveSettings(form) {
    var useOnline = form.elements.useOnline.checked;
    var baseURL = form.elements.baseURL.value.trim();
    var normalized = A.normalizeModel(form.elements.model.value);
    var model = normalized.model;
    var apiKey = form.elements.apiKey.value.trim();
    var workDaysPerWeek = Number(form.elements.workDaysPerWeek.value);
    var dayBaseHours = Number(form.elements.dayBaseHours.value);
    var dayOvertimeHours = Number(form.elements.dayOvertimeHours.value);
    var restDay = Number(form.elements.restDay.value);
    if (useOnline && (!baseURL || !model || !apiKey)) {
      UI.toast('启用在线模型需填写 Base URL、Model 和 API Key', 'error');
      return;
    }
    if (!(workDaysPerWeek >= 1 && workDaysPerWeek <= 7)) {
      UI.toast('每周工作日数需在 1–7 之间', 'error'); return;
    }
    if (!(dayBaseHours >= 0.5 && dayBaseHours <= 12)) {
      UI.toast('每日基准工时需在 0.5–12 之间', 'error'); return;
    }
    if (!(dayOvertimeHours >= 0 && dayOvertimeHours <= 8)) {
      UI.toast('每日加班上限需在 0–8 之间', 'error'); return;
    }
    var cfg = S.updateSettings({
      useOnline: useOnline, baseURL: baseURL, model: model, apiKey: apiKey,
      workDaysPerWeek: workDaysPerWeek,
      dayBaseHours: dayBaseHours,
      dayOvertimeHours: dayOvertimeHours,
      restDay: restDay,
      workStart: form.elements.workStart.value,
      workEnd: form.elements.workEnd.value,
      overtimeUntil: form.elements.overtimeUntil.value,
      reminderEarlyPct: Number(form.elements.reminderEarlyPct.value),
      reminderDuePct: Number(form.elements.reminderDuePct.value),
      snoozeMinutes: Number(form.elements.snoozeMinutes.value)
    });
    UI.closeModal();
    var weekBase = U.round1(cfg.workDaysPerWeek * cfg.dayBaseHours);
    var weekMax = U.round1(cfg.workDaysPerWeek * (cfg.dayBaseHours + cfg.dayOvertimeHours));
    if (useOnline) UI.toast((normalized.message ? normalized.message + '；' : '') + '已保存：周基准 ' + weekBase + 'h，上限 ' + weekMax + 'h，优先走在线模型', 'success');
    else UI.toast((normalized.message ? normalized.message + '；' : '') + '已保存：周基准 ' + weekBase + 'h，上限 ' + weekMax + 'h，当前使用本地引擎', 'success');
  }

  function exportData() {
    U.downloadJSON('personal-workbench-' + U.todayISO() + '.json', S.exportData());
    UI.toast('已导出 JSON 备份', 'success');
  }

  function importFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(String(reader.result));
        var r = S.importData(data);
        if (!r.ok) { UI.toast(r.error, 'error'); return; }
        view.drawerTaskId = null;
        UI.closeModal();
        UI.toast('已导入 ' + r.taskCount + ' 个任务', 'success');
        renderAll();
      } catch (e) {
        UI.toast('导入失败：JSON 解析错误', 'error');
      }
    };
    reader.onerror = function () { UI.toast('读取文件失败', 'error'); };
    reader.readAsText(file);
  }

  function clearAll() {
    if (!global.confirm('确认清空所有任务、对话与设置？此操作不可恢复，建议先导出 JSON。')) return;
    S.reset();
    view.drawerTaskId = null;
    view.planWeek = U.currentWeekKey();
    view.route = 'today';
    view.statusFilter = 'all';
    seedGreeting();
    UI.closeModal();
    UI.toast('数据已清空', 'info');
    renderAll();
  }

  /* ------------------------------------------------------------------ */
  /* 知识库管理                                                          */
  /* ------------------------------------------------------------------ */

  function openKnowledgeEditor(id) {
    if (!id) { UI.openKnowledgeEditor(null, ''); return; }
    var entry = global.PWB.knowledge.list().filter(function (x) { return x.id === id; })[0];
    if (!entry) { UI.toast('知识条目不存在', 'error'); return; }
    if (entry.layer === 'inbox') { UI.toast('收件箱原件只读，请先生成 wiki 条目', 'info'); return; }
    global.PWB.knowledge.getBody(id).then(function (body) {
      UI.openKnowledgeEditor(entry, body);
    }).catch(function (e) { UI.toast('读取正文失败：' + e.message, 'error'); });
  }

  async function saveKnowledge(form) {
    var id = form.getAttribute('data-id');
    try {
      var existing = id ? global.PWB.knowledge.list().filter(function (x) { return x.id === id; })[0] : null;
      var result = await global.PWB.knowledge.upsert({
        id: id || undefined,
        layer: existing ? existing.layer : 'wiki',
        status: form.elements.status.value,
        title: form.elements.title.value.trim(),
        type: form.elements.type.value,
        domain: form.elements.domain.value,
        subtype: form.elements.subtype.value.trim(),
        keywords: U.uniq(form.elements.keywords.value.split(/[,，\n]/).map(function (x) { return x.trim(); }).filter(Boolean)),
        text: form.elements.text.value,
        ruleKind: form.elements.ruleKind.value,
        ruleParams: form.elements.ruleParams.value,
        severity: form.elements.severity.value,
        enabled: form.elements.enabled.checked
      });
      if (!result.ok) { UI.toast(result.error, 'error'); return; }
      UI.closeModal();
      view.knowledgeFolder = result.entry.layer === 'wiki' ? 'folder-wiki' : (result.entry.layer === 'archive' ? 'folder-archive' : 'folder-inbox');
      view.knowledgeEntryId = result.entry.id;
      UI.toast(result.entry.autoJudge ? '已确认 wiki 已保存，参与检索与合规判定' : 'wiki 已保存；未确认前仅参与检索提示', result.entry.autoJudge ? 'success' : 'info');
      renderAll();
    } catch (e) { UI.toast('保存失败：' + e.message, 'error'); }
  }

  async function toggleKnowledge(id, enabled) {
    var result = await global.PWB.knowledge.toggle(id, enabled);
    if (!result.ok) { UI.toast(result.error, 'error'); return; }
    UI.toast(enabled ? '条目已启用' : '条目已停用，不再参与推荐', 'success');
    renderAll();
  }

  async function deleteKnowledge(id) {
    if (!global.confirm('确认删除这条知识？正文与元数据都会从本机移除。')) return;
    var result = await global.PWB.knowledge.remove(id);
    if (!result.ok) { UI.toast(result.error, 'error'); return; }
    UI.toast('知识条目已删除', 'success');
    renderAll();
  }

  async function digestKnowledge(id) {
    var result = await global.PWB.knowledge.digest(Array.isArray(id) ? id : [id]);
    if (!result.ok) { UI.toast(result.error, 'error'); return; }
    if (result.conflict) {
      UI.toast('发现规范冲突，已进入待裁决队列', 'info');
    } else {
      view.knowledgeFolder = 'folder-wiki'; view.knowledgeEntryId = result.entry.id;
      UI.toast('本地整理已生成 draft wiki，尚未参与合规判定', 'success');
    }
    renderAll();
  }
  async function resolveConflict(id, choice) {
    var result = await global.PWB.knowledge.resolveConflict(id, choice);
    if (!result.ok) { UI.toast(result.error, 'error'); return; }
    if (result.entry) { view.knowledgeFolder = 'folder-wiki'; view.knowledgeEntryId = result.entry.id; }
    UI.toast(choice === 'adopt' ? '已采用新资料并生成待确认条目' : '已保留现有规范', 'success');
    renderAll();
  }
  async function setWikiStatus(id, status) {
    var result = await global.PWB.knowledge.setStatus(id, status);
    if (!result.ok) { UI.toast(result.error, 'error'); return; }
    UI.toast(status === 'confirmed' ? '条目已确认，开始参与合规判定' : '条目状态已更新，仍未参与合规判定', 'success');
    renderAll();
  }
  async function mergeKnowledge(id, targetId) {
    var result = await global.PWB.knowledge.merge(id, targetId);
    if (!result.ok) { UI.toast(result.error, 'error'); return; }
    view.knowledgeEntryId = result.entry.id;
    UI.toast('条目已合并并回到待确认', 'success'); renderAll();
  }
  async function digestArchive(domain, subtype) {
    var result = await global.PWB.knowledge.digestArchive(domain, subtype);
    if (!result.ok) { UI.toast(result.error, 'info'); return; }
    if (result.conflict) { UI.toast('归档规范存在冲突，已进入待裁决', 'info'); }
    else { view.knowledgeFolder = 'folder-wiki'; view.knowledgeEntryId = result.entry.id; UI.toast('已按周批量生成主题页', 'success'); }
    renderAll();
  }

  function uploadKnowledge(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = async function () {
      try {
        var result = await global.PWB.knowledge.upload({ name: file.name, text: String(reader.result || '') });
        if (!result.ok) { UI.toast(result.error, 'error'); return; }
        view.knowledgeFolder = 'folder-inbox';
        view.knowledgeEntryId = result.entry.id;
        UI.toast('原件已进入收件箱，可整理为 wiki', 'success');
        renderAll();
      } catch (e) { UI.toast('上传失败：' + e.message, 'error'); }
    };
    reader.onerror = function () { UI.toast('读取文件失败', 'error'); };
    reader.readAsText(file);
  }

  /* ------------------------------------------------------------------ */
  /* 事件绑定                                                            */
  /* ------------------------------------------------------------------ */

  function bindEvents() {
    document.addEventListener('click', function (e) {
      var routeEl = e.target.closest('[data-route]');
      if (routeEl) {
        navigate(routeEl.getAttribute('data-route'));
        return;
      }
      var actionEl = e.target.closest('[data-action]');
      if (actionEl) {
        var action = actionEl.getAttribute('data-action');
        var id = actionEl.getAttribute('data-id');
        switch (action) {
          case 'quick': sendMessage(actionEl.getAttribute('data-text')); break;
          case 'open-task': view.drawerTaskId = id; renderAll(); break;
          case 'close-drawer': view.drawerTaskId = null; renderAll(); break;
          case 'start-task': startTask(id); break;
          case 'submit-task': openSubmitFor(id); break;
          case 'rework-task': reworkTask(id); break;
          case 'cancel-task': cancelWithConfirm(id); break;
          case 'pause-timing': S.pauseTiming(id); UI.toast('已暂停计时', 'info'); break;
          case 'resume-timing': S.resumeTiming(id); UI.toast('已恢复计时', 'success'); break;
          case 'timing-complete': {
            UI.closeModal();
            view.timingReminderTaskId = null;
            view.drawerTaskId = id;
            openSubmitFor(id);
            break;
          }
          case 'timing-extend-open': UI.openTimingExtend(S.getTask(id)); break;
          case 'timing-extend': extendTiming(id, Number(actionEl.getAttribute('data-minutes'))); break;
          case 'timing-extend-custom': {
            var customMinutes = document.getElementById('timing-custom-minutes');
            extendTiming(id, customMinutes ? Number(customMinutes.value) : 0);
            break;
          }
          case 'timing-snooze': {
            var snoozed = S.snoozeTiming(id);
            UI.closeModal();
            view.timingReminderTaskId = null;
            UI.toast('已延后 ' + S.getConfig().snoozeMinutes + ' 分钟，第 ' + snoozed.task.snoozeCount + ' 次', 'info');
            break;
          }
          case 'dismiss-timing-overflow': {
            var overflowMsg = S.getState().chat.filter(function (m) { return m.id === actionEl.getAttribute('data-msg'); })[0];
            if (overflowMsg) S.updateChat(overflowMsg.id, { card: Object.assign({}, overflowMsg.card, { status: 'done', appliedLabel: '保持原工时，未修改排期' }) });
            break;
          }
          case 'confirm-proposal': confirmProposal(actionEl.getAttribute('data-msg')); break;
          case 'reject-proposal': rejectProposal(actionEl.getAttribute('data-msg')); break;
          case 'add-draft': addDraft(actionEl.getAttribute('data-msg')); break;
          case 'answer-clarify': answerClarify(actionEl.getAttribute('data-msg'), actionEl.getAttribute('data-value')); break;
          case 'select-variant': selectVariant(actionEl.getAttribute('data-msg'), actionEl.getAttribute('data-variant')); break;
          case 'apply-tradeoff': applyTradeoff(actionEl.getAttribute('data-msg'), Number(actionEl.getAttribute('data-index'))); break;
          case 'edit-schedule': {
            var t = S.getTask(id);
            if (t) UI.openSchedule(t, S.getState());
            break;
          }
          case 'close-modal': UI.closeModal(); break;
          case 'settings': openSettings(); break;
          case 'test-connection': testConnection(document.getElementById('settings-form')); break;
          case 'authorize-directory': authorizeDirectory(); break;
          case 'reset-background-strength': global.PWB.prism.reset(); updatePrismSettings(); break;
          case 'export-attachment': exportAttachment(id); break;
          case 'use-suggested-model': useSuggestedModel(actionEl.getAttribute('data-model')); break;
          case 'toggle-theme': toggleTheme(); break;
          case 'export': exportData(); break;
          case 'import-trigger': {
            var input = document.getElementById('import-file');
            if (input) input.click();
            break;
          }
          case 'clear-all': clearAll(); break;
          case 'new-knowledge': openKnowledgeEditor(); break;
          case 'edit-knowledge': openKnowledgeEditor(id); break;
          case 'toggle-knowledge': toggleKnowledge(id, actionEl.getAttribute('data-enabled') === 'true'); break;
          case 'delete-knowledge': deleteKnowledge(id); break;
          case 'upload-knowledge': {
            var knowledgeFile = document.getElementById('knowledge-file');
            if (knowledgeFile) knowledgeFile.click();
            break;
          }
          case 'select-knowledge-folder': view.knowledgeFolder = id; view.knowledgeEntryId = null; renderAll(); break;
          case 'select-knowledge-entry': view.knowledgeEntryId = id; renderAll(); break;
          case 'collapse-folder': global.PWB.knowledge.toggleFolder(id); renderAll(); break;
          case 'add-folder': {
            var folderName = global.prompt('文件夹名称');
            if (folderName) {
              var currentFolder = global.PWB.knowledge.folders().filter(function (f) { return f.id === view.knowledgeFolder; })[0];
              var added = global.PWB.knowledge.addFolder(folderName, currentFolder ? currentFolder.layer : 'wiki');
              if (added.ok) view.knowledgeFolder = added.folder.id;
              renderAll();
            }
            break;
          }
          case 'rename-folder': {
            var folder = global.PWB.knowledge.folders().filter(function (f) { return f.id === id; })[0];
            var nextName = global.prompt('重命名文件夹', folder ? folder.name : '');
            if (nextName) { global.PWB.knowledge.renameFolder(id, nextName); renderAll(); }
            break;
          }
          case 'digest-knowledge': digestKnowledge(id); break;
          case 'digest-current-folder': {
            var sourceIds = global.PWB.knowledge.list({ folderId: view.knowledgeFolder, domain: view.knowledgeDomain || '', type: view.knowledgeType || '', text: view.knowledgeQuery || '' })
              .filter(function (entry) { return entry.layer !== 'wiki'; }).map(function (entry) { return entry.id; });
            if (!sourceIds.length) UI.toast('当前目录没有可整理的原件或归档', 'info');
            else digestKnowledge(sourceIds);
            break;
          }
          case 'digest-archive': digestArchive(actionEl.getAttribute('data-domain'), actionEl.getAttribute('data-subtype')); break;
          case 'resolve-conflict': resolveConflict(id, actionEl.getAttribute('data-choice')); break;
          case 'wiki-status': setWikiStatus(id, actionEl.getAttribute('data-status')); break;
          case 'merge-knowledge': mergeKnowledge(id, actionEl.getAttribute('data-target')); break;
          case 'open-citation': UI.openKnowledgeCitation({ sourceId: actionEl.getAttribute('data-source-id'), start: Number(actionEl.getAttribute('data-start')), end: Number(actionEl.getAttribute('data-end')) }); break;
        }
        return;
      }
      var filterEl = e.target.closest('[data-filter-status]');
      if (filterEl) {
        view.statusFilter = filterEl.getAttribute('data-filter-status');
        renderAll();
        return;
      }
      var planEl = e.target.closest('[data-plan-week]');
      if (planEl) {
        view.planWeek = planEl.getAttribute('data-plan-week');
        renderAll();
      }
    });

    document.addEventListener('submit', function (e) {
      var form = e.target;
      if (form.id === 'submit-form') { e.preventDefault(); submitForm(form); return; }
      if (form.id === 'schedule-form') {
        e.preventDefault();
        var taskId = form.getAttribute('data-task');
        var t = S.getTask(taskId);
        if (!t) return;
        var day = form.elements.day.value;
        var week = form.elements.week.value;
        var estimate = Number(form.elements.estimate.value);
        if (!estimate || estimate <= 0) { UI.toast('请输入有效工时', 'error'); return; }
        var r = S.scheduleTask(taskId, {
          scheduledDay: day || null,
          weekStart: week,
          estimate: estimate,
          note: day ? '手动调整到 ' + U.dayLabel(day) : '手动调整排期'
        });
        if (!r.ok) { UI.toast(r.error, 'error'); return; }
        UI.closeModal();
        UI.toast('排期已更新', 'success');
        return;
      }
      if (form.id === 'settings-form') { e.preventDefault(); saveSettings(form); return; }
      if (form.id === 'knowledge-form') { e.preventDefault(); saveKnowledge(form); return; }
      if (form.id === 'knowledge-search-form') {
        e.preventDefault();
        view.knowledgeQuery = form.elements.query.value.trim();
        renderAll();
        return;
      }
      if (form.hasAttribute('data-quick-add')) { e.preventDefault(); quickAdd(form); }
    });

    document.addEventListener('change', function (e) {
      var checkItem = e.target.closest('[data-check-item]');
      if (checkItem) {
        S.toggleChecklist(checkItem.getAttribute('data-task'), checkItem.getAttribute('data-item'), checkItem.checked);
        return;
      }
      var draftEditor = e.target.closest('[data-draft-title],[data-draft-hours],[data-draft-day]');
      if (draftEditor) {
        var editIndex = Number(draftEditor.getAttribute('data-index'));
        var editMsgId = draftEditor.getAttribute('data-msg');
        if (draftEditor.hasAttribute('data-draft-title')) updateDraft(editMsgId, editIndex, { title: draftEditor.value.trim() || '未命名子任务' });
        else if (draftEditor.hasAttribute('data-draft-hours')) updateDraft(editMsgId, editIndex, { estimate: Math.max(0.5, Math.min(11, Number(draftEditor.value) || 1)) });
        else updateDraft(editMsgId, editIndex, { scheduledDay: draftEditor.value || null });
        return;
      }
      var draftCheck = e.target.closest('[data-draft-index]');
      if (draftCheck) {
        var checkMsgId = draftCheck.getAttribute('data-msg');
        var checkMsg = S.getState().chat.filter(function (m) { return m.id === checkMsgId; })[0];
        if (checkMsg && checkMsg.card && checkMsg.card.status === 'pending') {
          var checkDrafts = checkMsg.card.drafts.slice();
          var checkIndex = Number(draftCheck.getAttribute('data-draft-index'));
          if (checkDrafts[checkIndex]) {
            checkDrafts[checkIndex] = Object.assign({}, checkDrafts[checkIndex], { selected: draftCheck.checked });
            S.updateChat(checkMsgId, { card: Object.assign({}, checkMsg.card, { drafts: checkDrafts }) });
          }
        }
        return;
      }
      var propSel = e.target.closest('[data-proposal-week]');
      if (propSel) {
        var msgId = propSel.getAttribute('data-msg');
        var msg = S.getState().chat.filter(function (m) { return m.id === msgId; })[0];
        if (msg && msg.card) {
          var drafts = (msg.card.drafts || []).map(function (d) {
            return Object.assign({}, d, { scheduledDay: null });
          });
          var variants = global.PWB.planner.rhythms(drafts, propSel.value, { domain: msg.card.domain });
          var plan = variants.filter(function (v) { return v.id === (msg.card.selectedVariant || 'standard'); })[0] || variants[1];
          S.updateChat(msgId, {
            card: Object.assign({}, msg.card, { weekKey: propSel.value, variants: variants, drafts: plan.drafts, planOk: plan.ok, planSummary: plan.summary, issues: plan.issues })
          });
        }
        return;
      }
      if (e.target.hasAttribute('data-provider-preset')) {
        if (e.target.value === 'deepseek') {
          var form = document.getElementById('settings-form');
          var preset = A.presets.deepseek;
          form.elements.baseURL.value = preset.baseURL;
          if (preset.models.indexOf(A.normalizeModel(form.elements.model.value).model) === -1) form.elements.model.value = preset.models[0];
          UI.toast('已带出 DeepSeek 端点与合法模型', 'info');
        }
        return;
      }
      if (e.target.hasAttribute('data-knowledge-domain')) {
        view.knowledgeDomain = e.target.value;
        renderAll();
        return;
      }
      if (e.target.hasAttribute('data-knowledge-type')) {
        view.knowledgeType = e.target.value;
        renderAll();
        return;
      }
      if (e.target.hasAttribute('data-knowledge-move')) {
        var moveResult = global.PWB.knowledge.move(e.target.getAttribute('data-id'), e.target.value);
        if (!moveResult.ok) UI.toast(moveResult.error, 'error');
        view.knowledgeFolder = e.target.value;
        renderAll(); return;
      }
      if (e.target.hasAttribute('data-learning-threshold')) {
        global.PWB.knowledge.setLearningThreshold(e.target.value); renderAll(); return;
      }
      if (e.target.id === 'knowledge-file' && e.target.files && e.target.files[0]) {
        uploadKnowledge(e.target.files[0]);
        e.target.value = '';
        return;
      }
      if (e.target.id === 'import-file' && e.target.files && e.target.files[0]) {
        importFile(e.target.files[0]);
        e.target.value = '';
      }
    });

    document.addEventListener('input', function (e) {
      if (e.target.id === 'background-strength' && global.PWB.prism) {
        global.PWB.prism.apply(Number(e.target.value));
        updatePrismSettings();
      }
    });

    document.addEventListener('keydown', function (e) {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('task-row')) {
        e.preventDefault();
        e.target.click();
        return;
      }
      if (e.key === 'Escape') {
        if (document.getElementById('modal-root').innerHTML) { UI.closeModal(); return; }
        if (view.drawerTaskId) { view.drawerTaskId = null; renderAll(); return; }
      }
    });

    var input = document.getElementById('chat-input');
    if (input) {
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          var form = document.getElementById('composer');
          if (form) form.requestSubmit();
        }
      });
      input.addEventListener('input', function () {
        input.style.height = 'auto';
        input.style.height = Math.min(input.scrollHeight, 170) + 'px';
        updateComposerMeta();
      });
    }

    var attachment = document.getElementById('chat-attachment');
    if (attachment) {
      attachment.addEventListener('change', function () {
        view.chatAttachments = Array.prototype.map.call(attachment.files || [], function (file) { return { name: file.name, size: file.size }; });
        updateComposerMeta();
      });
    }

    var composer = document.getElementById('composer');
    if (composer) {
      composer.addEventListener('submit', function (e) {
        e.preventDefault();
        sendMessage(input ? input.value : '');
      });
    }
  }

  /* ------------------------------------------------------------------ */
  /* 启动                                                                */
  /* ------------------------------------------------------------------ */

  async function init() {
    if (global.PWB.prism) global.PWB.prism.init();
    S.load();
    if (global.PWB.knowledge) {
      try { await global.PWB.knowledge.init(); }
      catch (e) { UI.toast('知识正文加载失败，将暂用预览检索：' + e.message, 'error'); }
    }
    if (global.PWB.attachments) {
      try { await global.PWB.attachments.init(); } catch (e) { /* 句柄不可用时仅记录文件名 */ }
    }
    if (!S.getState().chat.length) seedGreeting();
    if (new Date().getDay() === S.getConfig().restDay) view.planWeek = U.nextWeekKey();
    else view.planWeek = U.currentWeekKey();
    S.subscribe(function () { renderAll(); });
    bindEvents();
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { S.touchTiming(T.now()); return; }
      var away = S.reconcileTiming(T.now());
      S.touchTiming(T.now());
      renderAll();
      if (away.summaries.length) UI.toast(away.summaries.map(function (x) { return x.text; }).join('；'), 'info');
      checkTimingReminders();
    });
    global.addEventListener('beforeunload', function () { S.touchTiming(T.now()); });
    var away = S.reconcileTiming(T.now());
    S.touchTiming(T.now());
    renderAll();
    if (away.summaries.length) UI.toast(away.summaries.map(function (x) { return x.text; }).join('；'), 'info');
    checkTimingReminders();
    global.setInterval(timingTick, 30000);
    if (inputPlaceholder()) { /* noop */ }
  }

  function inputPlaceholder() { return true; }

  init();
})(typeof window !== 'undefined' ? window : globalThis);
