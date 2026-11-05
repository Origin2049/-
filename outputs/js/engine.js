/* 本地规则引擎：任务拆解、中文意图解析、按验收点判定审核 */
(function (global) {
  'use strict';

  var U = global.PWB.util;
  var E = {};

  /* ------------------------------------------------------------------ */
  /* 模板库                                                              */
  /* ------------------------------------------------------------------ */

  var TEMPLATES = {
    report: {
      label: '写作 / 报告',
      tasks: [
        {
          title: '梳理资料与明确结论',
          deliverable: '资料清单 + 关键结论摘要',
          weight: 0.3,
          criteria: [
            { text: '列出不少于 5 条有效信息来源', keywords: ['来源', '资料', '信息', '清单'], critical: true },
            { text: '每条来源标注用途与可信度', keywords: ['用途', '可信', '标注', '出处'], critical: false },
            { text: '提炼至少 3 条核心结论', keywords: ['结论', '核心', '发现'], critical: true }
          ]
        },
        {
          title: '搭建结构并完成初稿',
          deliverable: '报告初稿（含目录与正文）',
          weight: 0.45,
          criteria: [
            { text: '包含背景、现状、问题、建议四个部分', keywords: ['背景', '现状', '问题', '建议'], critical: true },
            { text: '每个结论都有数据或事实支撑', keywords: ['数据', '事实', '支撑', '案例'], critical: true },
            { text: '正文不少于 1500 字', keywords: ['正文', '篇幅', '1500', '字'], critical: false }
          ]
        },
        {
          title: '核对数据并交付终稿',
          deliverable: '可交付终稿（含图表与引用）',
          weight: 0.25,
          criteria: [
            { text: '关键数据与引用来源一致', keywords: ['数据', '引用', '来源', '一致', '核对'], critical: true },
            { text: '无错别字与明显格式问题', keywords: ['错别字', '格式', '校对', '排版'], critical: false },
            { text: '附 3 条可执行建议', keywords: ['建议', '行动', '执行', '下一步'], critical: true }
          ]
        }
      ]
    },
    deck: {
      label: '演示 / 汇报',
      tasks: [
        {
          title: '明确受众与叙事主线',
          deliverable: '汇报提纲（受众、核心信息、故事线）',
          weight: 0.25,
          criteria: [
            { text: '明确受众对象与决策诉求', keywords: ['受众', '对象', '听众', '决策'], critical: true },
            { text: '提炼不超过 3 条核心信息', keywords: ['核心', '信息', '观点'], critical: true },
            { text: '给出从头到尾的叙事结构', keywords: ['故事', '主线', '结构', '顺序'], critical: false }
          ]
        },
        {
          title: '制作幻灯片初稿',
          deliverable: '10–15 页的 PPT 初稿',
          weight: 0.5,
          criteria: [
            { text: '页数控制在 10–15 页', keywords: ['10', '15', '页', '幻灯片'], critical: false },
            { text: '每页只讲一个观点且标题清楚', keywords: ['观点', '标题', '每页'], critical: true },
            { text: '关键论点配图表、案例或数据', keywords: ['图表', '案例', '数据'], critical: true }
          ]
        },
        {
          title: '试讲演练并定稿',
          deliverable: '定稿文件 + 讲稿备注',
          weight: 0.25,
          criteria: [
            { text: '能在 5 分钟内讲完主线', keywords: ['分钟', '讲完', '试讲', '演练'], critical: true },
            { text: '每页有讲稿备注或提示', keywords: ['备注', '讲稿', '提示'], critical: false },
            { text: '口径与数据无错漏', keywords: ['口径', '错漏', '错别字', '校对'], critical: true }
          ]
        }
      ]
    },
    design: {
      label: '设计 / 视觉',
      tasks: [
        {
          title: '收集参考并确定方向',
          deliverable: '参考板 + 风格方向说明',
          weight: 0.25,
          criteria: [
            { text: '收集不少于 5 个有效参考案例', keywords: ['参考', '案例', '收集'], critical: true },
            { text: '明确视觉方向与调性关键词', keywords: ['方向', '风格', '调性'], critical: true },
            { text: '说明目标受众与使用场景', keywords: ['受众', '场景', '使用'], critical: false }
          ]
        },
        {
          title: '完成首版视觉稿',
          deliverable: '首版视觉稿（含核心页面/画面）',
          weight: 0.5,
          criteria: [
            { text: '覆盖全部核心页面或画面', keywords: ['首版', '页面', '画面', '覆盖'], critical: true },
            { text: '信息层级与布局清晰', keywords: ['层级', '布局', '信息'], critical: true },
            { text: '颜色、字体符合风格方向', keywords: ['颜色', '字体', '规范'], critical: false }
          ]
        },
        {
          title: '标注规范并交付',
          deliverable: '带标注的交付包 + 使用说明',
          weight: 0.25,
          criteria: [
            { text: '完成尺寸、间距与素材标注', keywords: ['标注', '尺寸', '间距', '切图'], critical: true },
            { text: '附简短使用说明', keywords: ['说明', '使用', '规范'], critical: false },
            { text: '交付前完成一致性自查', keywords: ['自查', '一致', '检查'], critical: true }
          ]
        }
      ]
    },
    code: {
      label: '开发 / 实现',
      tasks: [
        {
          title: '明确需求与验收标准',
          deliverable: '需求说明 + 验收清单',
          weight: 0.2,
          criteria: [
            { text: '写清功能范围与不做的事', keywords: ['范围', '需求', '边界'], critical: true },
            { text: '列出可验证的验收标准', keywords: ['验收', '标准', '通过'], critical: true },
            { text: '确认接口、数据与异常约束', keywords: ['接口', '数据', '异常', '约束'], critical: false }
          ]
        },
        {
          title: '实现核心功能',
          deliverable: '可运行的核心功能代码',
          weight: 0.55,
          criteria: [
            { text: '核心功能按需求实现并可运行', keywords: ['实现', '功能', '运行', '代码'], critical: true },
            { text: '完成关键接口联调', keywords: ['联调', '接口', '集成'], critical: true },
            { text: '补充至少 3 个测试用例或自测记录', keywords: ['测试', '用例', '自测'], critical: false }
          ]
        },
        {
          title: '自查、整理并交付',
          deliverable: '交付包 + 变更说明',
          weight: 0.25,
          criteria: [
            { text: '主流程自测通过并记录结果', keywords: ['自测', '通过', '记录'], critical: true },
            { text: '整理变更说明或使用文档', keywords: ['说明', '文档', '变更'], critical: false },
            { text: '无阻塞性错误与明显回归', keywords: ['错误', '回归', '阻塞', '日志'], critical: true }
          ]
        }
      ]
    },
    learning: {
      label: '学习 / 研究',
      tasks: [
        {
          title: '拆解学习目标与资料',
          deliverable: '学习计划 + 资料清单',
          weight: 0.25,
          criteria: [
            { text: '明确学习目标与范围', keywords: ['目标', '范围', '计划'], critical: true },
            { text: '列出章节安排与时间预算', keywords: ['章节', '时间', '安排'], critical: false },
            { text: '整理出待解决的问题清单', keywords: ['问题', '疑问', '清单'], critical: true }
          ]
        },
        {
          title: '完成主体学习与笔记',
          deliverable: '学习笔记 + 练习记录',
          weight: 0.5,
          criteria: [
            { text: '覆盖计划中的全部章节', keywords: ['章节', '覆盖', '学习'], critical: true },
            { text: '每个知识点有总结或例子', keywords: ['知识点', '总结', '例子'], critical: true },
            { text: '完成至少 3 次练习或实践', keywords: ['练习', '实践', '案例'], critical: false }
          ]
        },
        {
          title: '输出总结并自测',
          deliverable: '一页总结 + 自测结果',
          weight: 0.25,
          criteria: [
            { text: '用一页纸总结核心内容', keywords: ['总结', '一页', '输出'], critical: true },
            { text: '完成自测并记录薄弱点', keywords: ['自测', '薄弱', '错题'], critical: true },
            { text: '给出下一步应用计划', keywords: ['应用', '下一步', '计划'], critical: false }
          ]
        }
      ]
    },
    ops: {
      label: '整理 / 事务',
      tasks: [
        {
          title: '明确目标与范围',
          deliverable: '目标说明 + 事项清单',
          weight: 0.25,
          criteria: [
            { text: '写清目标与完成标准', keywords: ['目标', '标准', '完成'], critical: true },
            { text: '拆出可执行事项清单', keywords: ['清单', '事项', '拆解'], critical: true },
            { text: '标注截止时间与优先级', keywords: ['截止', '时间', '优先级'], critical: false }
          ]
        },
        {
          title: '完成主体工作',
          deliverable: '整理好的成果或材料',
          weight: 0.5,
          criteria: [
            { text: '完成清单中的主体事项', keywords: ['完成', '事项', '主体'], critical: true },
            { text: '保留过程记录或材料', keywords: ['记录', '过程', '材料'], critical: false },
            { text: '处理过程中的问题与风险', keywords: ['问题', '风险', '处理'], critical: true }
          ]
        },
        {
          title: '检查并交付归档',
          deliverable: '最终成果 + 归档记录',
          weight: 0.25,
          criteria: [
            { text: '逐项检查并完成自查', keywords: ['检查', '核对', '自查'], critical: true },
            { text: '成果已提交或归档', keywords: ['交付', '提交', '归档'], critical: true },
            { text: '附简短说明或总结', keywords: ['说明', '总结', '记录'], critical: false }
          ]
        }
      ]
    },
    marketing: {
      label: '运营 / 活动',
      tasks: [
        {
          title: '明确目标与受众',
          deliverable: '活动目标 + 受众画像',
          weight: 0.25,
          criteria: [
            { text: '写清可量化的活动目标', keywords: ['目标', '量化', '指标'], critical: true },
            { text: '明确目标受众与核心卖点', keywords: ['受众', '卖点', '人群'], critical: true },
            { text: '确认渠道与资源预算', keywords: ['渠道', '预算', '资源'], critical: false }
          ]
        },
        {
          title: '产出方案与物料',
          deliverable: '活动方案 + 核心物料',
          weight: 0.5,
          criteria: [
            { text: '方案包含流程、时间与分工', keywords: ['流程', '时间', '分工'], critical: true },
            { text: '完成海报、文案等核心物料', keywords: ['海报', '文案', '物料'], critical: true },
            { text: '关键信息在各渠道一致', keywords: ['一致', '信息', '渠道'], critical: false }
          ]
        },
        {
          title: '执行上线并复盘',
          deliverable: '上线记录 + 复盘结论',
          weight: 0.25,
          criteria: [
            { text: '按计划完成发布或上线', keywords: ['发布', '上线', '执行'], critical: true },
            { text: '记录关键数据与反馈', keywords: ['数据', '反馈', '记录'], critical: true },
            { text: '给出至少 1 条优化动作', keywords: ['优化', '复盘', '下一步'], critical: false }
          ]
        }
      ]
    },
    general: {
      label: '通用任务',
      tasks: [
        {
          title: '明确目标与完成标准',
          deliverable: '目标说明 + 完成标准',
          weight: 0.25,
          criteria: [
            { text: '写清目标与范围', keywords: ['目标', '范围', '写清'], critical: true },
            { text: '定义可检查的完成标准', keywords: ['标准', '完成', '检查'], critical: true },
            { text: '确认时间与优先级', keywords: ['时间', '优先级', '截止'], critical: false }
          ]
        },
        {
          title: '完成主体工作',
          deliverable: '可检查的过程产出',
          weight: 0.5,
          criteria: [
            { text: '主体工作按要求完成', keywords: ['完成', '主体', '要求'], critical: true },
            { text: '留下过程记录或草稿', keywords: ['记录', '草稿', '过程'], critical: false },
            { text: '处理遇到的问题', keywords: ['问题', '处理', '解决'], critical: true }
          ]
        },
        {
          title: '检查、整理并交付',
          deliverable: '最终成果 + 交付说明',
          weight: 0.25,
          criteria: [
            { text: '逐项自查并修正问题', keywords: ['自查', '修正', '检查'], critical: true },
            { text: '成果达到可用状态', keywords: ['可用', '成果', '完成'], critical: true },
            { text: '附一句交付说明', keywords: ['说明', '总结', '交付'], critical: false }
          ]
        }
      ]
    }
  };

  var DOMAIN_ORDER = ['deck', 'design', 'code', 'marketing', 'learning', 'report', 'ops'];

  var DOMAIN_TESTS = {
    deck: /ppt|幻灯片|演示|汇报|演讲|路演|deck|幻灯片/i,
    design: /设计|视觉|海报|ui|ux|原型|品牌|banner|封面/i,
    code: /开发|代码|接口|api|bug|前端|后端|部署|网站|脚本|程序|测试|重构/i,
    marketing: /运营|活动|营销|推广|投放|增长|直播|社群|内容规划/i,
    learning: /学习|课程|读书|复习|备考|研究|论文|知识|训练/i,
    report: /报告|复盘|分析|方案|调研|总结|周报|月报|文档|白皮书|提案/i,
    ops: /整理|归档|清单|数据|表格|流程|采购|报销|安排|事务/i
  };

  function pickDomain(text) {
    for (var i = 0; i < DOMAIN_ORDER.length; i++) {
      var key = DOMAIN_ORDER[i];
      if (DOMAIN_TESTS[key].test(text)) return key;
    }
    return 'general';
  }

  function extractSubject(text) {
    var s = String(text || '')
      .replace(/(总共|共计|大约|大概|预计|需要)?\s*\d+(\.\d+)?\s*(个)?(小时|钟头|h|H)/g, '')
      .replace(/(下周|本周|这周|周末)/g, '')
      .replace(/^(帮我|请|麻烦|我想要|我想|我要|我需要|需要|计划)/, '')
      .replace(/(拆解|拆成|拆分为|规划|安排|做成|写成|做一份|做一版|写一份|写一版|一份|一版|一个|任务)/g, '')
      .replace(/^[，,。.；;：:\s]+|[，,。.；;：:\s]+$/g, '')
      .replace(/^的/, '');
    s = s.replace(/\s{2,}/g, ' ').trim();
    return s.slice(0, 24) || '这项工作';
  }

  function parseHours(text) {
    var m = String(text || '').match(/(\d+(?:\.\d+)?)\s*(个)?\s*(小时|钟头|h|H)/);
    if (m) return Math.max(0.5, Number(m[1]));
    if (/半个(小时|钟头)/.test(text)) return 0.5;
    return null;
  }

  function scaleEstimates(tasks, totalHours) {
    var weights = tasks.map(function (t) { return t.weight || 1 / tasks.length; });
    var sumW = weights.reduce(function (a, b) { return a + b; }, 0);
    var total = totalHours || 20;
    return tasks.map(function (t, i) {
      var v = total * (weights[i] / sumW);
      return Object.assign({}, t, { estimate: Math.max(0.5, U.round1(v)) });
    });
  }

  E.TEMPLATES = TEMPLATES;

  /** 把一段自然语言拆成任务草案（不写库） */
  function legacyBreakdown(text, ctx) {
    ctx = ctx || {};
    var domainKey = pickDomain(text);
    var template = TEMPLATES[domainKey] || TEMPLATES.general;
    var subject = extractSubject(text);
    var hours = parseHours(text);
    var totalHours = hours || 20;
    var draftList = scaleEstimates(template.tasks, totalHours);
    var targetWeek = /下周/.test(text) ? U.nextWeekKey() : U.currentWeekKey();

    var drafts = draftList.map(function (t) {
      return {
        title: t.title,
        deliverable: t.deliverable,
        estimate: t.estimate,
        criteria: t.criteria.map(function (c) {
          return { text: c.text, critical: !!c.critical, keywords: c.keywords.slice() };
        })
      };
    });

    var total = U.round1(drafts.reduce(function (s, d) { return s + d.estimate; }, 0));
    return {
      mode: 'local',
      domain: domainKey,
      domainLabel: template.label,
      subject: subject,
      drafts: drafts,
      total: total,
      targetWeek: targetWeek,
      summary: '围绕「' + subject + '」拆成 ' + drafts.length + ' 个任务，合计 ' + total + ' 小时。',
      replyText: '我把它拆成 ' + drafts.length + ' 个可执行任务，合计 ' + total + ' 小时。确认前不会写入进度页。'
    };
  }

  /** 优先使用领域工作流；独立加载 engine.js 时保留旧引擎作为离线兜底 */
  E.breakdown = function (text, ctx) {
    if (global.PWB.planner && typeof global.PWB.planner.breakdown === 'function') {
      return global.PWB.planner.breakdown(text, ctx);
    }
    return legacyBreakdown(text, ctx);
  };

  /* ------------------------------------------------------------------ */
  /* 意图解析                                                            */
  /* ------------------------------------------------------------------ */

  var STOP_COMMAND_WORDS = /(新增|添加|插入|加一个|加个|临时任务|任务|帮我|请|麻烦|把|将|这个|那个|一下|的|给|我)/g;

  function matchTask(query, tasks, statusFilter) {
    var list = tasks.filter(function (t) {
      if (!t) return false;
      if (statusFilter && statusFilter.indexOf(t.status) === -1) return false;
      return true;
    });
    var q = U.norm(query);
    var scored = [];
    list.forEach(function (t) {
      var title = U.norm(t.title);
      var score = 0;
      if (q.indexOf(title) !== -1 && title.length >= 2) score = 100;
      else {
        var tb = U.bigrams(t.title);
        var qb = {};
        U.bigrams(q).forEach(function (b) { qb[b] = 1; });
        tb.forEach(function (b) { if (qb[b] && !/任务|一个|这个|那个/.test(b)) score += 1; });
        // 标题前两字命中，给一点额外权重
        if (title.length >= 2 && q.indexOf(title.slice(0, 2)) !== -1) score += 2;
      }
      if (score > 0) scored.push({ task: t, score: score });
    });
    scored.sort(function (a, b) { return b.score - a.score; });
    if (!scored.length) return { task: null, ambiguous: false, candidates: [] };
    if (scored.length > 1 && scored[0].score === scored[1].score && scored[0].score < 100) {
      return { task: scored[0].task, ambiguous: true, candidates: scored.slice(0, 4).map(function (x) { return x.task; }) };
    }
    return { task: scored[0].task, ambiguous: false, candidates: scored.slice(0, 4).map(function (x) { return x.task; }) };
  }

  function explicitTitle(query) {
    var q = String(query || '');
    var m = q.match(/(?:把|将)?[「“"']?([^「」“”"'，,。；;：:]{2,30})[」”"']?(?:改到|移到|挪到|安排到|推迟到|提前到|调到|放到)/);
    if (m) return m[1].replace(STOP_COMMAND_WORDS, '').trim();
    return q;
  }

  function weekFromText(text) {
    if (/下周/.test(text)) return U.nextWeekKey();
    return U.currentWeekKey();
  }

  function cleanTempTitle(text) {
    var title = String(text || '')
      .replace(/(下周|本周|这周|明天|今天|后天)/g, '')
      .replace(/(总共|共计|大约|大概|预计|需要)?\s*\d+(\.\d+)?\s*(个)?(小时|钟头|h|H)/g, '')
      .replace(/^(帮我|请|麻烦|给我)/, '')
      .replace(/(新增|添加|插入|加)(一个|个)?(临时)?任务[：:，,\s]*/, '')
      .replace(/^临时任务[：:，,\s]*/, '')
      .replace(/^任务[：:，,\s]*/, '')
      .replace(/排入(本周|下周)/g, '')
      .replace(/排到(本周|下周)/g, '')
      .replace(/^[：:，,\s]+|[：:，,。.；;\s]+$/g, '');
    var d = U.parseDateExpression(text);
    if (d && d.raw) title = title.replace(d.raw, '');
    title = title.replace(/^[：:，,\s]+|[：:，,。.；;\s]+$/g, '').trim();
    return title.slice(0, 60);
  }

  function tempDraft(title, estimate, scheduledDay) {
    var tokens = U.bigrams(title).filter(function (b, i, arr) {
      if (/任务|一个|这个|那个/.test(b)) return false;
      return arr.indexOf(b) === i;
    });
    var kws = [];
    for (var i = 0; i < tokens.length && kws.length < 4; i += 2) kws.push(tokens[i]);
    if (!kws.length) kws = [title.slice(0, 4)];
    return {
      title: title,
      deliverable: '「' + title + '」的可交付结果',
      estimate: estimate,
      scheduledDay: scheduledDay || null,
      criteria: [
        {
          text: '产出「' + title + '」的可用结果',
          keywords: kws.concat(['完成', '产出']),
          critical: true
        },
        {
          text: '完成自查并留下可检查记录',
          keywords: ['自查', '检查', '记录', '说明'],
          critical: true
        }
      ]
    };
  }

  /**
   * 理解一句话指令。返回 intent 对象；不直接改数据。
   * 可能的 type: breakdown / add / move / estimate / complete / start /
   * cancel / remaining / why / capacity / help
   */
  E.understand = function (text, state) {
    var raw = String(text || '').trim();
    var tasks = (state && state.tasks) || [];
    if (!raw) return { type: 'help', reason: 'empty' };

    // 1. 设置某周容量
    if (/(容量|可用工时|工时上限)/.test(raw) && /(设|改|调|定|为|变成)/.test(raw)) {
      var cm = raw.match(/(\d+(?:\.\d+)?)/);
      if (cm) return { type: 'capacity', weekKey: weekFromText(raw), hours: Number(cm[1]), raw: raw };
    }

    // 2. 查看容量 / 剩余（今天 / 本周分开回答）
    if (/(还剩|剩余|还差|用了多少|余量|排满|容量情况|空闲|还能.*(干|做|安排)|今天.*(多少|时间)|本周.*(多少|情况|怎么样)|下周.*(多少|情况|怎么样))/.test(raw)) {
      var scope = /(今天|今日)/.test(raw) ? 'today' : 'week';
      return { type: 'remaining', scope: scope, weekKey: weekFromText(raw), raw: raw };
    }

    // 3. 询问打回原因
    if (/(为什么|为何|什么原因).*(打回|驳回|返工|没通过|未通过)/.test(raw) ||
        /(打回|驳回|返工).*(原因|清单|为什么)/.test(raw)) {
      var wm = matchTask(raw, tasks, ['rework', 'done', 'review']);
      if (!wm.task) {
        var reworks = tasks.filter(function (t) { return t.status === 'rework'; });
        if (reworks.length === 1) wm.task = reworks[0];
      }
      return { type: 'why', task: wm.task, ambiguous: wm.ambiguous, candidates: wm.candidates, raw: raw };
    }

    // 4. 新增临时任务
    if (/(新增|添加|插入|加一个|加个|临时任务)/.test(raw) && !/(完成|改到|移到)/.test(raw)) {
      var title = cleanTempTitle(raw);
      var hours = parseHours(raw);
      var date = U.parseDateExpression(raw);
      return {
        type: 'add',
        title: title,
        estimate: hours || 2,
        scheduledDay: date ? date.iso : null,
        raw: raw
      };
    }

    // 5. 改排期
    if (/(改到|移到|挪到|安排到|推迟到|推后到|推到|提前到|延到|延期到|调到|放到)/.test(raw)) {
      var date2 = U.parseDateExpression(raw);
      var mm = matchTask(explicitTitle(raw), tasks, ['todo', 'doing', 'review', 'rework']);
      return {
        type: 'move',
        task: mm.task,
        ambiguous: mm.ambiguous,
        candidates: mm.candidates,
        date: date2,
        raw: raw
      };
    }

    // 6. 调整工时
    if (/(工时|时长)/.test(raw) || /(改成|改为|设为|调整到)\s*\d+(?:\.\d+)?\s*(小时|h)/.test(raw)) {
      var hm = raw.match(/(\d+(?:\.\d+)?)\s*(小时|h|H)/);
      var em = matchTask(raw, tasks, ['todo', 'doing', 'rework', 'review']);
      return {
        type: 'estimate',
        task: em.task,
        ambiguous: em.ambiguous,
        candidates: em.candidates,
        hours: hm ? Number(hm[1]) : null,
        raw: raw
      };
    }

    // 7. 标记完成（会引导去提交成果，而不是直接改状态）
    if (/(标记|勾掉|设为完成|标记完成)/.test(raw) || /^(完成|做完|搞完)\s+/.test(raw)) {
      var fm = matchTask(raw, tasks, ['todo', 'doing', 'review', 'rework', 'done']);
      return { type: 'complete', task: fm.task, ambiguous: fm.ambiguous, candidates: fm.candidates, raw: raw };
    }

    // 8. 开始做
    if (/^(开始|启动)\s*/.test(raw)) {
      var sm = matchTask(raw, tasks, ['todo']);
      return { type: 'start', task: sm.task, ambiguous: sm.ambiguous, candidates: sm.candidates, raw: raw };
    }

    // 9. 取消
    if (/(取消|不做了|放弃)/.test(raw)) {
      var xm = matchTask(raw, tasks, ['todo', 'doing', 'review', 'rework']);
      return { type: 'cancel', task: xm.task, ambiguous: xm.ambiguous, candidates: xm.candidates, raw: raw };
    }

    // 10. 任务拆解
    if (/(拆解|拆成|拆分|规划|排期|安排|计划|帮我|写一份|做一份|做一版|整理|复盘|调研|设计|开发|制作)/.test(raw) ||
        /(报告|方案|ppt|幻灯片|周报|月报|文档|页面|功能|活动|课程|论文|海报)/i.test(raw) ||
        /(短视频|视频|推文|小红书|公众号|拍摄|剪辑)/i.test(raw) ||
        raw.length >= 24) {
      return { type: 'breakdown', text: raw, raw: raw };
    }

    return { type: 'help', raw: raw };
  };

  /* ------------------------------------------------------------------ */
  /* 审核                                                                */
  /* ------------------------------------------------------------------ */

  function deriveKeywords(text) {
    var parts = String(text || '').split(/[、，,。；;：:（）()\/\s]+/).filter(function (p) { return p.length >= 2; });
    var out = [];
    parts.forEach(function (p) {
      var cleaned = p.replace(/(不少于|至少|不超过|包含|能够|可以|以及|或者|并且|每个|每条|全部|清晰|完成|列出|写明|给出|确认|附|条|个)/g, ' ');
      cleaned.split(/\s+/).forEach(function (seg) {
        var s = seg.replace(/的|了|与|和|并|在|中|对|为|有/g, '').trim();
        if (s.length >= 2) out.push(s.slice(0, 8));
      });
    });
    out = U.uniq(out);
    return out.slice(0, 4);
  }

  function criterionKeywords(c) {
    if (Array.isArray(c.keywords) && c.keywords.length) return c.keywords;
    return deriveKeywords(c.text);
  }

  /**
   * 本地盲审：只读成果正文、链接与文件名，不读取自评或勾选。
   * 正文至少 8 字；每项命中 2 个证据词（或唯一关键词命中）才通过；关键项缺失则打回。
   */
  E.review = function (task, submission) {
    var content = String(submission.content || '');
    var evidenceText = U.norm([
      content,
      submission.link || '',
      (submission.files || []).join(' ')
    ].join(' '));
    var contentLen = content.replace(/\s/g, '').length;

    var results = task.criteria.map(function (c) {
      var kws = criterionKeywords(c);
      var hits = kws.filter(function (k) { return k && evidenceText.indexOf(U.norm(k)) !== -1; });
      var pass = false;
      var note = '';

      if (contentLen < 8) {
        pass = false;
        note = '成果正文过短（少于 8 字），无法验证';
      } else if (hits.length >= 2 || (kws.length === 1 && hits.length === 1)) {
        pass = true;
        note = '成果中命中 ' + hits.length + ' 个证据词（' + hits.slice(0, 3).join('、') + '）';
      } else {
        note = '成果中缺少充分证据（可写到：' + kws.slice(0, 3).join('、') + '）';
      }

      return {
        id: c.id,
        text: c.text,
        critical: !!c.critical,
        pass: pass,
        hits: U.uniq(hits).slice(0, 4),
        note: note
      };
    });

    var passed = results.filter(function (r) { return r.pass; }).length;
    var criticalResults = results.filter(function (r) { return r.critical; });
    var criticalFailed = criticalResults.filter(function (r) { return !r.pass; });
    var missing = results.filter(function (r) { return !r.pass; });
    var verdict = criticalFailed.length ? 'fail' : 'pass';

    var reason;
    if (verdict === 'pass') {
      reason = '关键验收点全部命中（' + (criticalResults.length - criticalFailed.length) + '/' + criticalResults.length + '），判定完成。';
      var nonCriticalMissing = missing.filter(function (r) { return !r.critical; });
      if (nonCriticalMissing.length) {
        reason += ' 另有 ' + nonCriticalMissing.length + ' 条非关键验收点未命中，已记录但不影响通过。';
      }
    } else {
      reason = '存在 ' + criticalFailed.length + ' 条关键验收点缺失：' + criticalFailed.map(function (r) { return '「' + r.text + '」'; }).join('、') + '。请按返工清单补齐后重新提交。';
    }

    var checklist = Array.isArray(task.checklist) ? task.checklist : [];
    if (checklist.length) {
      reason += ' 清单已完成 ' + checklist.filter(function (x) { return x.done; }).length + '/' + checklist.length + '（仅作辅助，不替代成果证据）。';
    }

    return {
      verdict: verdict,
      results: results,
      score: { passed: passed, total: results.length },
      missing: missing,
      criticalFailed: criticalFailed,
      reason: reason,
      mode: 'local',
      engineLabel: '本地引擎'
    };
  };

  /**
   * 生成临时任务的取舍建议。
   * 原则：先在本周内找落点（挪到其他天 / 挪走已有任务 / 压缩工时），
   * 再把「顺延到下周」放在最后，并写清本周到底差多少小时。
   */
  E.tradeoff = function (newDraft, weekKey, tasks, capacity, nextWeekKey, nextCapacity) {
    var MIN_HOURS = 0.5;
    var Need = global.PWB.store;
    var need = Number(newDraft.estimate) || 0;
    var wi = Need.weekInfo(weekKey);
    var used = wi.used;
    var weeklyMax = wi.max;
    var weeklyBase = wi.base;
    var active = tasks.filter(function (t) {
      return t.weekStart === weekKey && t.status !== 'canceled';
    });
    // 已完成任务不能压缩/取消，但仍占用容量
    var flexible = active.filter(function (t) { return t.status !== 'done'; });

    var workdays = wi.workdays.map(function (d) { return d.iso; });
    var today = U.todayISO();
    var targetDay = newDraft.scheduledDay && workdays.indexOf(newDraft.scheduledDay) !== -1
      ? newDraft.scheduledDay
      : (workdays.indexOf(today) !== -1 ? today : workdays[0]);
    var targetInfo = targetDay ? Need.dayInfo(targetDay, weekKey) : null;
    var dayOverflow = targetInfo ? U.round1(Math.max(0, targetInfo.used + need - targetInfo.max)) : 0;
    var weeklyOverflow = U.round1(Math.max(0, used + need - weeklyMax));
    var overflow = Math.max(dayOverflow, weeklyOverflow);
    var remaining = U.round1(Math.max(0, weeklyMax - used));

    var options = [];
    var nextUsed = U.round1(tasks.reduce(function (s, t) {
      return t.weekStart === nextWeekKey && t.status !== 'canceled' ? s + t.estimate : s;
    }, 0));

    function dayName(iso) {
      var d = U.parseISODate(iso);
      return d ? U.weekdayName(d) + ' ' + (d.getMonth() + 1) + '/' + d.getDate() : iso;
    }
    function clock(overtime) {
      return '9:00-' + (18 + Math.max(0, Math.round(overtime))) + ':00';
    }
    function overtimeText(overtime) {
      return overtime > 0 ? '占用加班 ' + overtime + 'h' : '在基准内';
    }
    function descAfter(iso, hours) {
      var di = Need.dayInfo(iso, weekKey);
      var after = U.round1(di.used + hours);
      var ot = U.round1(Math.max(0, after - di.base));
      return { after: after, overtime: ot, text: dayName(iso) + ' 排入后 ' + after + '/' + di.max + 'h（' + clock(ot) + '，' + overtimeText(ot) + '）' };
    }

    // 方案零：单日上限已满时，先把新任务挪到本周其他还有余额的工作日
    if (targetInfo && dayOverflow > 0) {
      workdays.filter(function (iso) { return iso !== targetDay; }).forEach(function (iso) {
        var di = Need.dayInfo(iso, weekKey);
        if (di.used + need <= di.max + 1e-9) {
          var after = descAfter(iso, need);
          options.push({
            action: 'moveInWeek',
            day: iso,
            label: '把新任务挪到' + dayName(iso) + '（' + clock(after.overtime) + '，' + overtimeText(after.overtime) + '）',
            detail: after.text + '；不推到下周'
          });
        }
      });
    }

    // 方案一：挪走当天已有任务，给新任务腾位置（在本周内换天）
    if (targetInfo) {
      var onTarget = flexible.filter(function (t) { return t.scheduledDay === targetDay; })
        .sort(function (a, b) { return b.estimate - a.estimate; });
      onTarget.forEach(function (t) {
        if (options.filter(function (o) { return o.action === 'rebalance'; }).length >= 2) return;
        if (targetInfo.used - t.estimate + need > targetInfo.max + 1e-9) return;
        var dests = workdays.filter(function (iso) {
          if (iso === targetDay) return false;
          var di = Need.dayInfo(iso, weekKey);
          return di.used + t.estimate <= di.max + 1e-9;
        }).sort(function (a, b) {
          var da = Need.dayInfo(a, weekKey);
          var db = Need.dayInfo(b, weekKey);
          var fa = da.used + t.estimate <= da.base ? 0 : 1;
          var fb = db.used + t.estimate <= db.base ? 0 : 1;
          return fa !== fb ? fa - fb : (a < b ? -1 : 1);
        });
        if (!dests.length) return;
        var dest = dests[0];
        var destAfter = descAfter(dest, t.estimate);
        var targetAfter = descAfter(targetDay, need);
        options.push({
          action: 'rebalance',
          taskIds: [t.id],
          fromDay: targetDay,
          toDay: dest,
          label: '把「' + t.title + '」从' + dayName(targetDay) + '挪到' + dayName(dest) + '（' + clock(destAfter.overtime) + '，' + overtimeText(destAfter.overtime) + '）',
          detail: '今天腾出 ' + t.estimate + 'h，新任务可排下；' + targetAfter.text + '。本周内消化'
        });
      });
    }

    // 方案二：本周内压缩工时（先试单个任务，再试多个任务合计）
    var shrinkable = flexible.filter(function (t) {
      return t.estimate > MIN_HOURS + 1e-9;
    }).sort(function (a, b) { return b.estimate - a.estimate; });

    function fitsAfterCompress(changes) {
      var freedWeek = 0;
      var freedTarget = 0;
      changes.forEach(function (ch) {
        var t = active.filter(function (x) { return x.id === ch.id; })[0];
        if (!t) return;
        freedWeek += t.estimate - ch.estimate;
        if (targetDay && t.scheduledDay === targetDay) freedTarget += t.estimate - ch.estimate;
      });
      var weekOk = used - freedWeek + need <= weeklyMax + 1e-9;
      var dayOk = !targetInfo || targetInfo.used - freedTarget + need <= targetInfo.max + 1e-9;
      return weekOk && dayOk;
    }

    shrinkable.forEach(function (t) {
      if (options.filter(function (o) { return o.action === 'compress'; }).length >= 2) return;
      var targetHours = U.round1(Math.max(MIN_HOURS, t.estimate - overflow));
      if (t.estimate - targetHours < overflow - 1e-9) return;
      var changes = [{ id: t.id, estimate: targetHours }];
      if (!fitsAfterCompress(changes)) return;
      var afterWeek = U.round1(used - (t.estimate - targetHours) + need);
      options.push({
        action: 'compress',
        changes: changes,
        label: '把「' + t.title + '」的工时从 ' + t.estimate + 'h 压到 ' + targetHours + 'h',
        detail: '本周内消化，压缩后为 ' + afterWeek + '/' + weeklyMax + 'h（基准 ' + weeklyBase + 'h）'
      });
    });

    if (!options.some(function (o) { return o.action === 'compress'; })) {
      var changes = [];
      var freedWeek = 0;
      var freedTarget = 0;
      var ordered = shrinkable.slice().sort(function (a, b) {
        var ta = targetDay && a.scheduledDay === targetDay ? 0 : 1;
        var tb = targetDay && b.scheduledDay === targetDay ? 0 : 1;
        return ta !== tb ? ta - tb : b.estimate - a.estimate;
      });
      for (var si = 0; si < ordered.length && (freedWeek < overflow - 1e-9 || (targetInfo && freedTarget < dayOverflow - 1e-9)); si++) {
        var st = ordered[si];
        var needCut = Math.max(overflow - freedWeek, targetInfo && st.scheduledDay === targetDay ? dayOverflow - freedTarget : 0);
        var cut = U.round1(Math.min(st.estimate - MIN_HOURS, needCut));
        if (cut > 1e-9) {
          changes.push({ id: st.id, estimate: U.round1(st.estimate - cut) });
          freedWeek = U.round1(freedWeek + cut);
          if (st.scheduledDay === targetDay) freedTarget = U.round1(freedTarget + cut);
        }
      }
      if (changes.length && fitsAfterCompress(changes)) {
        options.push({
          action: 'compress',
          changes: changes,
          label: '压缩 ' + changes.length + ' 个任务的工时共 ' + U.round1(freedWeek) + 'h',
          detail: '本周内消化，不把工作推到下周'
        });
      }
    }

    // 方案三：挤掉本周占用最大的任务（取消，可在进度页重建）
    var biggest = (targetInfo
      ? flexible.filter(function (t) { return t.scheduledDay === targetDay; })
      : flexible).slice().sort(function (a, b) { return b.estimate - a.estimate; })[0]
      || flexible.slice().sort(function (a, b) { return b.estimate - a.estimate; })[0];
    if (biggest) {
      var afterCancelWeek = U.round1(used - biggest.estimate + need);
      var afterCancelDay = targetInfo && biggest.scheduledDay === targetDay
        ? U.round1(targetInfo.used - biggest.estimate + need) : (targetInfo ? targetInfo.used + need : 0);
      if (afterCancelWeek <= weeklyMax + 1e-9 && (!targetInfo || afterCancelDay <= targetInfo.max + 1e-9)) {
        options.push({
          action: 'cancel',
          taskIds: [biggest.id],
          label: '挤掉「' + biggest.title + '」',
          detail: '取消该任务释放 ' + biggest.estimate + 'h（可在进度页重新创建），本周变为 ' + afterCancelWeek + '/' + weeklyMax + 'h'
        });
      }
    }

    // 方案四：把已有任务顺延到下周（需下周装得下）
    flexible.slice().sort(function (a, b) { return b.estimate - a.estimate; }).forEach(function (t) {
      if (options.filter(function (o) { return o.action === 'move'; }).length >= 3) return;
      var dayFreed = targetInfo && t.scheduledDay === targetDay;
      if (used - t.estimate + need <= weeklyMax + 1e-9 &&
          (!dayFreed || targetInfo.used - t.estimate + need <= targetInfo.max + 1e-9) &&
          nextUsed + t.estimate <= nextCapacity + 1e-9) {
        options.push({
          action: 'move',
          taskIds: [t.id],
          label: '把「' + t.title + '」顺延到下周',
          detail: (weeklyOverflow > 0 ? '本周还差 ' + weeklyOverflow + 'h；' : '本周整体不超，但当天已到单日上限；') +
            '释放 ' + t.estimate + 'h 后本周为 ' + U.round1(used - t.estimate + need) + '/' + weeklyMax + 'h，下周 ' + U.round1(nextUsed + t.estimate) + '/' + nextCapacity + 'h'
        });
      }
    });

    // 单个任务不够时，再尝试两两顺延
    if (!options.some(function (o) { return o.action === 'move'; })) {
      for (var i = 0; i < flexible.length; i++) {
        for (var j = i + 1; j < flexible.length; j++) {
          var pair = U.round1(flexible[i].estimate + flexible[j].estimate);
          var pairFreesDay = targetInfo &&
            (flexible[i].scheduledDay === targetDay || flexible[j].scheduledDay === targetDay);
          if (used - pair + need <= weeklyMax + 1e-9 &&
              (!pairFreesDay || targetInfo.used - pair + need <= targetInfo.max + 1e-9) &&
              nextUsed + pair <= nextCapacity + 1e-9) {
            options.push({
              action: 'move',
              taskIds: [flexible[i].id, flexible[j].id],
              label: '把「' + flexible[i].title + '」和「' + flexible[j].title + '」顺延到下周',
              detail: (weeklyOverflow > 0 ? '本周还差 ' + weeklyOverflow + 'h；' : '本周整体不超，但当天已到单日上限；') +
                '合计释放 ' + pair + 'h'
            });
            i = flexible.length;
            break;
          }
        }
      }
    }

    // 本周确实容不下：明确说清差多少小时，再提供「延长到下周」
    if (nextUsed + need <= nextCapacity + 1e-9) {
      options.push({
        action: 'next',
        taskIds: [],
        label: weeklyOverflow > 0 ? '本周容不下，延长到下周' : '不换天，改为下周排入',
        detail: (weeklyOverflow > 0
          ? '本周还差 ' + weeklyOverflow + 'h（已排 ' + used + '/上限 ' + weeklyMax + 'h）'
          : '本周整体还剩 ' + remaining + 'h，但 ' + dayName(targetDay) + ' 已到单日上限 ' + (targetInfo ? targetInfo.max : 0) + 'h') +
          '；下周已排 ' + nextUsed + '/' + nextCapacity + 'h，排入后 ' + U.round1(nextUsed + need) + '/' + nextCapacity + 'h'
      });
    }

    return {
      used: used,
      capacity: weeklyMax,
      base: weeklyBase,
      remaining: remaining,
      need: need,
      overflow: overflow,
      dayOverflow: dayOverflow,
      targetDay: targetDay,
      options: options
    };
  };

  /* 今日焦点：只排序和告警，不改任务状态 */
  E.pickFocus = function (tasks, today) {
    var now = today || U.todayISO();
    var rank = { doing: 0, rework: 1, todo: 2 };
    var priority = { P0: 0, P1: 1, P2: 2, P3: 3 };
    return (tasks || []).filter(function (t) {
      if (rank[t.status] == null) return false;
      if (t.status === 'todo' && t.scheduledDay && t.scheduledDay > now) return false;
      return true;
    }).slice().sort(function (a, b) {
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      var da = a.dueDate || a.scheduledDay || '9999-12-31';
      var db = b.dueDate || b.scheduledDay || '9999-12-31';
      if (da !== db) return da < db ? -1 : 1;
      var pa = priority[a.priority] == null ? 2 : priority[a.priority];
      var pb = priority[b.priority] == null ? 2 : priority[b.priority];
      if (pa !== pb) return pa - pb;
      return String(a.createdAt || '') < String(b.createdAt || '') ? -1 : 1;
    }).slice(0, 3);
  };

  E.todayAlert = function (tasks, today) {
    var now = today || U.todayISO();
    var active = (tasks || []).filter(function (t) {
      return ['done', 'canceled', 'review'].indexOf(t.status) === -1;
    });
    var overdue = active.filter(function (t) { return t.dueDate && t.dueDate < now; })
      .sort(function (a, b) { return a.dueDate < b.dueDate ? -1 : 1; })[0];
    if (overdue) return '「' + overdue.title + '」已超过到期日，先处理或重排';
    var stalled = active.filter(function (t) {
      return t.status === 'doing' && t.scheduledDay && U.addDays(U.parseISODate(t.scheduledDay), 3) <= U.parseISODate(now);
    })[0];
    if (stalled) return '「' + stalled.title + '」已进行 3 天以上，先提交或重排';
    var tomorrow = U.toISODate(U.addDays(U.parseISODate(now), 1));
    var dueTomorrow = active.filter(function (t) { return t.status === 'todo' && t.dueDate === tomorrow; })[0];
    if (dueTomorrow) return '「' + dueTomorrow.title + '」明天到期，仍未开始';
    return null;
  };

  E.makeTempDraft = function (title, estimate, scheduledDay) {
    return tempDraft(title, estimate, scheduledDay);
  };

  global.PWB = global.PWB || {};
  global.PWB.engine = E;
})(typeof window !== 'undefined' ? window : globalThis);
