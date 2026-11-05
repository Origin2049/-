/* 领域工作流拆解器：模板步骤 → 数量复制 → 依赖校验 → 按天容量排程 */
(function (global) {
  'use strict';

  var U = global.PWB.util;
  var S = global.PWB.store;
  var T = global.PWB.timing;
  var P = { templates: {} };

  function criteria(title, deliverable, delivery) {
    return [
      { text: '完成「' + deliverable + '」并可交下一步使用', critical: true, keywords: [deliverable.slice(0, 8), '完成', '产出'] },
      { text: delivery ? '交付物已发布或交付，并留下可检查链接/记录' : '完成自查并留下可检查记录', critical: !!delivery, keywords: delivery ? ['交付', '发布', '链接', '记录'] : ['自查', '检查', '记录'] }
    ];
  }

  function s(id, title, deliverable, hours, deps, offset, extra) {
    return Object.assign({ id: id, title: title, deliverable: deliverable, hours: hours, deps: deps || [], offset: offset || 0 }, extra || {});
  }

  /* 检查清单生成器：每条都有具体动作、判定标准、可选分钟数与关键标记 */
  function ci(title, standard, minutes, critical) {
    return { title: title, standard: standard, minutes: minutes || null, critical: critical !== false };
  }

  var SPECIAL_CHECKLISTS = {
    'video:script': function (count) {
      return [
        ci('确认脚本终稿', '脚本定稿：' + count + ' 条，各 ≤300 字', 30),
        ci('整理分镜或提词稿', '分镜/提词稿：' + count + ' 份，含镜头顺序与完整口播', 25),
        ci('登记 BGM 与素材授权', 'BGM、图片、字体授权来源逐项留链接或截图', 15),
        ci('备妥账号发布物料', '封面模板 ' + count + ' 套、标签 ' + count + ' 组，账号可登录', 20)
      ];
    },
    'video:shoot': function (count) {
      return [
        ci('确认脚本终稿', '脚本定稿：' + count + ' 条，各 ≤300 字', 15),
        ci('核对分镜或提词稿', '分镜/提词稿：' + count + ' 份，镜头顺序与口播一致', 15),
        ci('核对拍摄设备', '手机/相机、麦克风、补光灯、三脚架逐项可用', 15),
        ci('检查电量与存储卡', '电池满电，存储卡剩余可录时长 ≥2 小时', 10),
        ci('完成服装与妆造', '出镜服装与妆造完成，无细纹、反光或明显色差', 20),
        ci('检查场地背景与光线', '背景无杂物，主光均匀，试拍 10 秒画面通过', 15),
        ci('按脚本摆放道具', '脚本所列道具逐项备齐并放到指定位置', 10),
        ci('留档 BGM 与素材授权', 'BGM、图片、字体授权截图或链接已归档', 10),
        ci('核对账号与发布物料', '账号可登录，封面模板与标签库可编辑使用', 10)
      ];
    },
    'video:edit': function (n, item) {
      return [
        ci('筛选并命名素材', '第 ' + item + ' 条素材按镜头顺序命名，废片已剔除', 20),
        ci('完成粗剪与节奏调整', '第 ' + item + ' 条粗剪完成，时长 ≤60 秒且无黑帧', 45),
        ci('校对字幕与音频', '字幕无错字，人声清晰，音频峰值 ≤-3dB', 25),
        ci('导出并复检成片', '第 ' + item + ' 条导出 1080p MP4，完整回看通过', 20)
      ];
    },
    'video:cover': function (count) {
      return [
        ci('制作封面终稿', '封面 ' + count + ' 张，标题清晰且安全区无遮挡', 25),
        ci('写好发布文案与标签', '发布文案 ' + count + ' 条，各含行动引导与匹配标签', 20),
        ci('核对字体与图片授权', '封面字体、图片、模板授权来源已登记', 10)
      ];
    },
    'video:publish': function (n, item) {
      return [
        ci('复核成片与封面', '第 ' + item + ' 条视频、封面、文案为同一终版', 10),
        ci('检查账号与可见范围', '发布账号正确，可见范围与发布时间已确认', 5),
        ci('留存发布链接与截图', '第 ' + item + ' 条发布链接与后台截图已归档', 5)
      ];
    },
    'design:wireframe': function () {
      return [
        ci('拆解参考竞品', '记录 ≥3 个竞品的首屏结构、主按钮与信息顺序', 30),
        ci('核对素材与图片', 'Logo、产品图、图标素材齐全，来源与授权明确', 20),
        ci('确定字体与色板', '中文/英文字体、主色、状态色和正文对比度已确定', 15),
        ci('梳理页面文案', '首屏标题、副标题、核心卖点与 CTA 文案已定稿', 25),
        ci('画出页面结构线框', '首屏、功能区、页脚线框完整且可讲解', 30)
      ];
    },
    'design:visual': function () {
      return [
        ci('完成首屏视觉稿', '首屏包含主标题、核心卖点、主按钮与真实素材', 60),
        ci('补齐组件状态', '按钮、导航、表单覆盖默认/hover/禁用状态', 35),
        ci('检查桌面与窄屏布局', '1440 与 768 宽度无溢出、无遮挡', 30)
      ];
    },
    'design:deliver': function () {
      return [
        ci('替换终稿素材', '页面无占位图、无假文案，字体与图片可正常使用', 20),
        ci('补齐标注与切图', '间距、字号、色值、切图与图标标注完整', 25),
        ci('复核设计交付包', '源文件、预览图、字体/素材说明可独立打开', 15)
      ];
    }
  };

  var DOMAIN_CHECKLISTS = {
    content: ['核对选题与事实来源', '完成内容初稿与配图', '校对并留存发布记录'],
    longform: ['登记 ≥5 条资料来源与用途', '完成对比维度与核心结论', '校对引用并交付终稿'],
    deck: ['确认受众与决策诉求', '完成页面与图表制作', '试讲并交付演示终稿'],
    code: ['列出技术验收点与边界', '实现功能并处理异常', '完成回归并交付可运行版本'],
    course: ['整理学习目标与知识地图', '完成练习与综合作品', '复盘并交付学习成果'],
    event: ['确认流程、场地与物料', '完成报名与现场执行', '整理影像并交付活动复盘'],
    sales: ['记录客户诉求与决策链', '准备方案、案例与报价', '确认异议并交付跟进计划'],
    generic: ['列出交付规格与验收标准', '核对所需素材及来源', '完成成果并留存自检记录']
  };

  function buildChecklist(domain, step, n, workflowId, totalCount) {
    var key = domain + ':' + step.id;
    var raw = SPECIAL_CHECKLISTS[key]
      ? SPECIAL_CHECKLISTS[key](totalCount || 1, n)
      : (DOMAIN_CHECKLISTS[domain] || DOMAIN_CHECKLISTS.generic).map(function (title, i) {
        return ci(title, title + '：已完成且可检查', 20 + i * 10);
      });
    return raw.map(function (x, i) {
      return {
        id: workflowId + '-c' + (i + 1),
        title: x.title,
        standard: x.standard,
        minutes: x.minutes,
        critical: x.critical !== false,
        done: false,
        doneAt: null
      };
    });
  }

  /* 模板字段：步骤、估时、依赖、首选工作序位、按数量复制、交付节点 */
  P.templates.video = {
    label: '短视频 / 内容制作',
    match: /短视频|视频号|拍摄|剪辑/,
    steps: [
      s('script', '确定选题并写完两条视频脚本', '两条视频的选题与拍摄脚本', 2, [], 0),
      s('shoot', '完成出镜与素材拍摄', '可用视频素材包', 3.5, ['script'], 0),
      s('edit', '剪辑第 {n} 条视频', '第 {n} 条视频成片', 2.5, ['shoot'], [1, 4, 4, 4, 4, 4], { repeat: true }),
      s('cover', '制作封面并写好发布文案', '封面图与发布文案', 1, ['script'], 2),
      s('publish', '发布第 {n} 条视频', '第 {n} 条视频发布链接与记录', 0.5, function (n) { return ['edit-' + n, 'cover']; }, [2, 4, 4, 4, 4, 4], { repeat: true, delivery: true })
    ]
  };
  P.templates.content = {
    label: '内容发布',
    match: /推文|文章发布|笔记|公众号|内容发布/,
    steps: [
      s('research', '核对选题与事实资料', '选题清单与事实来源', 1.5, [], 0),
      s('write', '撰写第 {n} 篇推文', '第 {n} 篇推文初稿', 2, ['research'], [1, 2, 3, 4, 4, 4], { repeat: true }),
      s('assets', '制作配图并检查排版', '配图与排版检查记录', 1, ['research'], 1),
      s('publish', '发布第 {n} 篇推文', '第 {n} 篇推文发布链接', 0.5, function (n) { return ['write-' + n, 'assets']; }, [2, 3, 4, 4, 4, 4], { repeat: true, delivery: true })
    ]
  };
  P.templates.longform = {
    label: '长文 / 分析报告',
    match: /长文|报告|竞品分析|调研|复盘|写作/,
    steps: [
      s('research', '收集竞品与事实资料', '竞品清单与事实来源', 2, [], 0),
      s('analyze', '对比功能、策略与关键差异', '竞品对比表与核心结论', 3, ['research'], 1),
      s('write', '撰写竞品分析报告', '结构完整的分析报告初稿', 3, ['analyze'], 2),
      s('deliver', '校对数据并交付终稿', '可交付的竞品分析终稿', 1, ['write'], 2, { delivery: true })
    ]
  };
  P.templates.deck = {
    label: '演示 / 汇报',
    match: /PPT|幻灯片|演示|汇报|路演/i,
    steps: [
      s('outline', '明确受众并搭建汇报大纲', '受众分析与汇报大纲', 2, [], 0),
      s('draft', '制作演示文稿初稿', '演示文稿初稿', 4, ['outline'], 1),
      s('visual', '补齐图表并统一视觉', '图表与统一视觉版式', 2, ['draft'], 2),
      s('rehearse', '试讲并交付演示终稿', '演示终稿与讲稿备注', 2, ['visual'], 3, { delivery: true })
    ]
  };
  P.templates.design = {
    label: '设计 / 视觉交付',
    match: /设计|首页|海报|视觉|页面稿/,
    steps: [
      s('wireframe', '梳理需求并画出页面结构', '需求清单与页面线框', 2, [], 0),
      s('visual', '完成产品首页视觉设计', '产品首页视觉初稿', 4, ['wireframe'], 1),
      s('deliver', '检查标注并交付设计稿', '带标注的设计交付稿', 2, ['visual'], 2, { delivery: true })
    ]
  };
  P.templates.code = {
    label: '代码 / 产品开发',
    match: /开发|代码|功能|接口|小程序|网站|系统|修复/,
    steps: [
      s('spec', '确认需求并列出技术验收点', '需求说明与技术验收点', 2, [], 0),
      s('scaffold', '搭建数据流与页面骨架', '可运行的页面骨架', 3, ['spec'], 0),
      s('implement', '实现核心功能与异常处理', '核心功能与异常处理代码', 4, ['scaffold'], 1),
      s('test', '完成联调与回归测试', '联调记录与回归测试结果', 3, ['implement'], 2),
      s('release', '整理说明并交付可运行版本', '可运行版本与交付说明', 2, ['test'], 3, { delivery: true })
    ]
  };
  P.templates.course = {
    label: '课程 / 学习',
    match: /课程|学习|培训|教学|训练营/,
    steps: [
      s('map', '梳理学习目标与知识地图', '学习目标与知识地图', 2, [], 0),
      s('study', '完成核心内容学习与练习', '学习笔记与练习结果', 3, ['map'], 1),
      s('project', '完成综合应用作品', '综合应用作品', 3, ['study'], 2),
      s('review', '复盘并交付学习成果', '学习成果与复盘记录', 2, ['project'], 3, { delivery: true })
    ]
  };
  P.templates.event = {
    label: '活动 / 策划执行',
    match: /活动|策划|展会|发布会|沙龙/,
    steps: [
      s('brief', '明确活动目标与流程', '活动目标与流程表', 2, [], 0),
      s('resource', '确认场地、嘉宾与物料', '资源确认清单与物料表', 3, ['brief'], 1),
      s('promote', '完成活动预热与报名', '预热内容与报名名单', 4, ['resource'], 2),
      s('execute', '执行活动并记录现场', '现场执行与影像记录', 4, ['promote'], 3),
      s('recap', '整理复盘并交付活动总结', '活动复盘与成果总结', 3, ['execute'], 4, { delivery: true })
    ]
  };
  P.templates.sales = {
    label: '客户 / 销售跟进',
    match: /客户|销售|报价|商机|跟进|续约/,
    steps: [
      s('discovery', '核对客户现状与关键诉求', '客户诉求与决策链记录', 1.5, [], 0),
      s('solution', '整理方案、案例与报价', '客户方案、案例与报价单', 2, ['discovery'], 1),
      s('meeting', '完成客户沟通并确认异议', '会议纪要与客户异议清单', 3, ['solution'], 2),
      s('close', '跟进结论并交付下一步计划', '跟进结论与下一步行动表', 1.5, ['meeting'], 3, { delivery: true })
    ]
  };
  P.templates.generic = {
    label: '通用工作流',
    match: /./,
    steps: [
      s('prepare', '列出交付规格并核对素材来源', '交付规格与素材来源清单', 1.5, [], 0),
      s('execute', '制作主体成果并完成自检', '主体工作成果与自查记录', 3, ['prepare'], 1),
      s('deliver', '检查并交付最终成果', '可交付最终成果', 1.5, ['execute'], 2, { delivery: true })
    ]
  };

  function quantity(text) {
    var m = String(text).match(/([一二两三四五六七八九十\d]+)\s*(?:条|篇|个|份)/);
    if (!m) return 1;
    var map = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
    var n = map[m[1]] || Number(m[1]) || 1;
    return Math.max(1, Math.min(6, n));
  }

  function explicitHours(text) {
    var m = String(text).match(/(?:总共|合计|共计|大约|大概|预计|需要)?\s*(\d+(?:\.\d+)?)\s*(?:个)?(?:小时|钟头|h|H)/);
    return m ? Number(m[1]) : null;
  }

  function pickTemplate(text) {
    if (P.templates.video.match.test(text)) return ['video', P.templates.video];
    if (P.templates.content.match.test(text)) return ['content', P.templates.content];
    if (P.templates.deck.match.test(text)) return ['deck', P.templates.deck];
    if (P.templates.design.match.test(text)) return ['design', P.templates.design];
    if (P.templates.longform.match.test(text)) return ['longform', P.templates.longform];
    if (P.templates.course.match.test(text)) return ['course', P.templates.course];
    if (P.templates.event.match.test(text)) return ['event', P.templates.event];
    if (P.templates.sales.match.test(text)) return ['sales', P.templates.sales];
    if (P.templates.code.match.test(text)) return ['code', P.templates.code];
    return ['generic', P.templates.generic];
  }

  function deadlineOffset(text, weekKey) {
    var m = String(text).match(/(这周|本周|下周)周?([一二三四五六日])前/);
    if (!m) return null;
    var day = '一二三四五六日'.indexOf(m[2]) + 1;
    if (weekKey === U.currentWeekKey()) {
      var today = U.parseISODate(U.todayISO()).getDay();
      if (day < today) return -1;
    }
    return day - 1;
  }

  function autoDraft(step, n, domain, totalCount) {
    var workflowId = step.id + (step.repeat ? '-' + n : '');
    var title = step.title.replace(/\{n\}/g, n);
    var deliverable = step.deliverable.replace(/\{n\}/g, n);
    var deps = typeof step.deps === 'function' ? step.deps(n) : step.deps.slice();
    var offset = Array.isArray(step.offset) ? step.offset[Math.min(n - 1, step.offset.length - 1)] : step.offset;
    return {
      workflowId: workflowId,
      title: title,
      deliverable: deliverable,
      estimate: step.hours,
      dependsOn: deps,
      delivery: !!step.delivery,
      allowRestDay: step.id === 'publish',
      preferredOffset: offset,
      scheduledDay: null,
      checklist: buildChecklist(domain, step, n, workflowId, totalCount),
      criteria: criteria(title, deliverable, !!step.delivery)
    };
  }

  function scaleToTotal(drafts, target) {
    if (!target) return drafts;
    var sum = drafts.reduce(function (x, d) { return x + d.estimate; }, 0);
    if (!sum) return drafts;
    var out = drafts.map(function (d) {
      return Object.assign({}, d, { estimate: Math.max(0.5, U.round1(d.estimate * target / sum)) });
    });
    var rounded = U.round1(out.reduce(function (x, d) { return x + d.estimate; }, 0));
    if (rounded !== target && out.length) {
      var last = out[out.length - 1];
      last.estimate = Math.max(0.5, U.round1(last.estimate + target - rounded));
    }
    return out;
  }

  /* 兼容既有业务复盘模板：保留熟悉的验收点与总工时权重 */
  function reviewDrafts(text) {
    var raw = [
      { workflowId: 'research', title: '梳理资料与明确结论', deliverable: '资料清单 + 关键结论摘要', estimate: 6, dependsOn: [], preferredOffset: 0, delivery: false, criteria: [
        { text: '列出不少于 5 条有效信息来源', keywords: ['来源', '资料', '信息', '清单'], critical: true },
        { text: '每条来源标注用途与可信度', keywords: ['用途', '可信', '标注', '出处'], critical: false },
        { text: '提炼至少 3 条核心结论', keywords: ['结论', '核心', '发现'], critical: true }
      ] },
      { workflowId: 'draft', title: '搭建结构并完成初稿', deliverable: '报告初稿（含目录与正文）', estimate: 9, dependsOn: ['research'], preferredOffset: 1, delivery: false, criteria: [
        { text: '包含背景、现状、问题、建议四个部分', keywords: ['背景', '现状', '问题', '建议'], critical: true },
        { text: '每个结论都有数据或事实支撑', keywords: ['数据', '事实', '支撑', '案例'], critical: true },
        { text: '正文不少于 1500 字', keywords: ['正文', '篇幅', '1500', '字'], critical: false }
      ] },
      { workflowId: 'deliver', title: '核对数据并交付终稿', deliverable: '可交付终稿（含图表与引用）', estimate: 5, dependsOn: ['draft'], preferredOffset: 2, delivery: true, criteria: [
        { text: '关键数据与引用来源一致', keywords: ['数据', '引用', '来源', '一致', '核对'], critical: true },
        { text: '无错别字与明显格式问题', keywords: ['错别字', '格式', '校对', '排版'], critical: false },
        { text: '附 3 条可执行建议', keywords: ['建议', '行动', '执行', '下一步'], critical: true }
      ] }
    ];
    return scaleToTotal(raw, explicitHours(text) || 20);
  }

  function startOffset(weekKey, workdays) {
    if (weekKey !== U.currentWeekKey()) return 0;
    var idx = workdays.indexOf(U.todayISO());
    return idx < 0 ? workdays.length : idx;
  }

  function schedule(drafts, weekKey, options) {
    options = options || {};
    var cfg = S.getConfig();
    var workdays = S.buildWorkdays(weekKey, cfg);
    var start = U.parseISODate(weekKey);
    var allDays = [];
    for (var ai = 0; ai < 7; ai++) allDays.push(U.toISODate(U.addDays(start, ai)));
    var first = startOffset(weekKey, allDays);
    var last = options.deadlineOffset == null ? 6 : Math.min(6, options.deadlineOffset);
    var used = allDays.map(function (iso) { return S.dayInfo(iso, weekKey, null, null, cfg).used; });
    var byId = {};
    var issues = [];
    var assignments = drafts.map(function () { return null; });

    drafts.forEach(function (d, idx) { byId[d.workflowId] = idx; });
    drafts.forEach(function (d, idx) {
      var earliest = Math.max(first, Number(d.preferredOffset) || 0);
      (d.dependsOn || []).forEach(function (id) {
        if (byId[id] != null && assignments[byId[id]] != null) {
          earliest = Math.max(earliest, assignments[byId[id]] + (d.delivery ? 1 : 0));
        }
      });
      var taskLast = d.allowRestDay ? last : Math.min(last, workdays.length - 1);
      if (earliest > taskLast) {
        issues.push('「' + d.title + '」无法在要求日期前安排');
        return;
      }
      var chosen = -1;
      var i;
      for (i = earliest; i <= taskLast; i++) {
        if (workdays.indexOf(allDays[i]) === -1) continue;
        var baseInfo = S.dayInfo(allDays[i], weekKey, null, null, cfg);
        if (used[i] + d.estimate <= baseInfo.base + 1e-9) { chosen = i; break; }
      }
      if (chosen < 0) {
        for (i = earliest; i <= taskLast; i++) {
          if (!d.allowRestDay && workdays.indexOf(allDays[i]) === -1) continue;
          var maxInfo = S.dayInfo(allDays[i], weekKey, null, null, cfg);
          var dayMax = d.allowRestDay && workdays.indexOf(allDays[i]) === -1 ? 11 : maxInfo.max;
          if (used[i] + d.estimate <= dayMax + 1e-9) { chosen = i; break; }
        }
      }
      if (chosen < 0) {
        issues.push('「' + d.title + '」需要 ' + d.estimate + 'h，后续日期放不下');
      } else {
        assignments[idx] = chosen;
        used[chosen] = U.round1(used[chosen] + d.estimate);
      }
    });

    var out = drafts.map(function (d, idx) {
      return Object.assign({}, d, { scheduledDay: assignments[idx] == null ? null : allDays[assignments[idx]] });
    });
    var summary = summarize(out, weekKey);
    if (summary.over > 0) issues.push('合计超周上限 ' + summary.over + 'h');
    summary.issues = (summary.issues || []).concat(issues);
    summary.ok = summary.ok && issues.length === 0;
    return { ok: summary.ok, drafts: out, assignments: assignments, summary: summary, issues: summary.issues };
  }

  function summarize(drafts, weekKey) {
    var wi = S.weekInfo(weekKey);
    var byDay = {};
    var valid = true;
    var issues = [];
    var workdays = S.buildWorkdays(weekKey, S.getConfig());
    var byId = {};
    drafts.forEach(function (d) { byId[d.workflowId] = d; });
    drafts.forEach(function (d) {
      var validWeekDay = d.scheduledDay && U.weekKeyOfDate(d.scheduledDay) === weekKey;
      if (!validWeekDay || (!d.allowRestDay && workdays.indexOf(d.scheduledDay) === -1)) {
        valid = false;
        issues.push('「' + d.title + '」日期不合法或超出目标周');
      } else {
        byDay[d.scheduledDay] = U.round1((byDay[d.scheduledDay] || 0) + d.estimate);
      }
      (d.dependsOn || []).forEach(function (id) {
        var dep = byId[id];
        if (dep && dep.scheduledDay && d.scheduledDay && (d.delivery ? dep.scheduledDay >= d.scheduledDay : dep.scheduledDay > d.scheduledDay)) {
          valid = false;
          issues.push('「' + d.title + '」' + (d.delivery ? '必须晚于' : '不能早于') + '前置「' + dep.title + '」');
        }
      });
    });
    Object.keys(byDay).forEach(function (iso) {
      var di = S.dayInfo(iso, weekKey);
      var hasRestRelease = drafts.some(function (d) { return d.allowRestDay && d.scheduledDay === iso; });
      var dayMax = hasRestRelease && workdays.indexOf(iso) === -1 ? 11 : di.max;
      if (di.used + byDay[iso] > dayMax + 1e-9) {
        valid = false;
        issues.push(U.dayLabel(iso) + ' 超单日上限 ' + U.round1(di.used + byDay[iso] - dayMax) + 'h');
      }
    });
    var releases = drafts.filter(function (d) { return /^publish-\d+$/.test(d.workflowId) && d.scheduledDay; })
      .sort(function (a, b) { return a.scheduledDay < b.scheduledDay ? -1 : 1; });
    for (var ri = 1; ri < releases.length; ri++) {
      if (releases[ri].scheduledDay === releases[ri - 1].scheduledDay) {
        valid = false;
        issues.push('同一父计划的两条发布不能安排在同一天');
        break;
      }
    }
    var total = U.round1(drafts.reduce(function (s, d) { return s + (Number(d.estimate) || 0); }, 0));
    var over = U.round1(Math.max(0, wi.used + total - wi.max));
    if (over > 0) valid = false;
    var days = Object.keys(byDay).sort();
    var busiestDay = days[0] || null;
    var busiestHours = 0;
    days.forEach(function (iso) {
      if (byDay[iso] > busiestHours) { busiestDay = iso; busiestHours = byDay[iso]; }
    });
    return {
      count: drafts.length,
      total: total,
      days: days.length,
      busiestDay: busiestDay,
      busiestHours: busiestHours,
      byDay: byDay,
      usedBefore: wi.used,
      usedAfter: U.round1(wi.used + total),
      base: wi.base,
      max: wi.max,
      over: over,
      capacityLabel: over > 0 ? '超配 ' + over + 'h' : '未超配',
      ok: valid,
      issues: issues
    };
  }

  P.summarize = summarize;
  P.schedule = schedule;

  function rhythms(drafts, weekKey, options) {
    options = options || {};
    var presets = [
      { id: 'compact', label: '紧凑版', description: '工作日连续推进，发布间隔 ≥1 天', edit: [1, 2, 3, 4, 4, 4], cover: 1, publish: [2, 4, 5, 6, 6, 6], script: 0, shoot: 0 },
      { id: 'standard', label: '标准版', description: '拍摄与发布错峰，推荐间隔 ≥2 天', edit: [1, 2, 3, 4, 4, 4], cover: 2, publish: [2, 4, 5, 6, 6, 6], script: 0, shoot: 0 },
      { id: 'relaxed', label: '宽裕版', description: '增加剪辑与发布时间，发布可延至周末', edit: [2, 4, 4, 4, 4, 4], cover: 3, publish: [4, 5, 6, 6, 6, 6], script: 0, shoot: 1 }
    ];
    return presets.map(function (preset) {
      var adjusted = drafts.map(function (d) {
        var copy = Object.assign({}, d);
        if (options.domain === 'video') {
          if (d.workflowId === 'script') copy.preferredOffset = preset.script;
          else if (d.workflowId === 'shoot') copy.preferredOffset = preset.shoot;
          else if (d.workflowId === 'cover') copy.preferredOffset = preset.cover;
          else if (d.workflowId.indexOf('edit-') === 0) {
            var editIndex = Number(d.workflowId.split('-')[1]) - 1;
            copy.preferredOffset = preset.edit[Math.min(editIndex, preset.edit.length - 1)];
          } else if (d.workflowId.indexOf('publish-') === 0) {
            var publishIndex = Number(d.workflowId.split('-')[1]) - 1;
            copy.preferredOffset = preset.publish[Math.min(publishIndex, preset.publish.length - 1)];
          }
        }
        return copy;
      });
      var scheduled = schedule(adjusted, weekKey, options);
      return {
        id: preset.id,
        label: preset.label,
        description: preset.description,
        drafts: scheduled.drafts,
        summary: scheduled.summary,
        ok: scheduled.ok,
        issues: scheduled.issues
      };
    });
  }

  P.rhythms = rhythms;

  P.customDraft = function (title, estimate, scheduledDay, parent) {
    var name = String(title || '新增子任务').trim() || '新增子任务';
    var deliverable = '「' + name + '」的可交付结果';
    var workflowId = U.uid('custom');
    parent = parent || {};
    return {
      workflowId: workflowId,
      parentId: parent.parentId || '',
      parentTitle: parent.parentTitle || '',
      title: name,
      deliverable: deliverable,
      estimate: Math.max(0.5, Number(estimate) || 1),
      dependsOn: [],
      delivery: false,
      preferredOffset: 0,
      scheduledDay: scheduledDay || null,
      checklist: buildChecklist('generic', { id: 'custom' }, 1, workflowId, 1),
      criteria: criteria(name, deliverable, false)
    };
  };

  function hasVideoType(text) {
    return /知识口播|剧情|测评|教程|Vlog|vlog|通用口播/.test(String(text || ''));
  }
  function durationSeconds(text) {
    var m = String(text || '').match(/(\d+)\s*(?:s|秒)/i);
    return m ? Number(m[1]) : 0;
  }

  P.breakdown = function (text, ctx, knowledge) {
    ctx = ctx || {};
    var picked = pickTemplate(text);
    var key = picked[0];
    var template = picked[1];
    var count = quantity(text);
    var targetWeek = /下周/.test(text) ? U.nextWeekKey() : U.currentWeekKey();
    if ((key === 'video' || key === 'content') && !ctx.clarified && !ctx.videoType && !hasVideoType(text)) {
      return {
        type: 'clarify',
        question: '这条内容属于哪种视频类型？',
        options: [
          { value: '知识口播', label: '知识口播' },
          { value: '剧情', label: '剧情' },
          { value: '测评', label: '测评' },
          { value: '教程', label: '教程' },
          { value: 'Vlog', label: 'Vlog' }
        ],
        defaultValue: '通用口播',
        originalText: text,
        domain: key,
        domainLabel: template.label,
        targetWeek: targetWeek,
        knowledge: knowledge || {}
      };
    }
    var drafts = [];
    if (key === 'longform' && /复盘/.test(text)) {
      drafts = reviewDrafts(text);
    } else {
      template.steps.forEach(function (step) {
        var copies = step.repeat ? count : 1;
        for (var n = 1; n <= copies; n++) drafts.push(autoDraft(step, n, key, count));
      });
      var totalHours = explicitHours(text);
      if (totalHours) drafts = scaleToTotal(drafts, totalHours);
      else if (/详细|深入|长报告|完整版/.test(text)) drafts = scaleToTotal(drafts, U.round1(drafts.reduce(function (s, d) { return s + d.estimate; }, 0) * 1.4));
      else if (/简要|短篇|一页|快版/.test(text)) drafts = scaleToTotal(drafts, U.round1(drafts.reduce(function (s, d) { return s + d.estimate; }, 0) * 0.7));
    }
    drafts = drafts.map(function (d) {
      if (d.checklist) return d;
      var pseudoStep = { id: d.workflowId };
      return Object.assign({}, d, { checklist: buildChecklist(key, pseudoStep, 1, d.workflowId, count) });
    });
    drafts = T.applyCalibration(drafts.map(function (d) {
      return Object.assign({}, d, { domain: key, videoType: ctx.videoType || '' });
    }), S.getState().timingCalibration);
    var variants = rhythms(drafts, targetWeek, { domain: key, deadlineOffset: deadlineOffset(text, targetWeek) });
    var scheduled = variants[1];
    var summary = scheduled.summary;
    var total = summary.total;
    var subject = String(text).replace(/^(帮我|请|麻烦|给我)/, '').trim().slice(0, 60);
    var parentId = U.uid('plan');
    variants = variants.map(function (variant) {
      variant.drafts = variant.drafts.map(function (d) {
        return Object.assign({}, d, { parentId: parentId, parentTitle: subject, domain: key, videoType: ctx.videoType || '' });
      });
      return variant;
    });
    scheduled = variants[1];
    var retrievalText = [text, ctx.videoType || '', template.label]
      .concat(drafts.map(function (d) { return d.title; })).join(' ');
    var references = global.PWB.knowledge ? global.PWB.knowledge.recommendSync({
      text: retrievalText,
      domain: key,
      subtype: ctx.videoType || '',
      tags: [template.label]
    }) : [];
    var compliance = global.PWB.knowledge ? global.PWB.knowledge.checkPlan(scheduled.drafts, {
      domain: key,
      subtype: ctx.videoType || '',
      durationSeconds: durationSeconds(text)
    }) : [];
    scheduled.drafts = scheduled.drafts.map(function (d) {
      return Object.assign({}, d, { references: references, compliance: compliance });
    });
    variants[1] = scheduled;
    return {
      mode: 'local',
      domain: key,
      domainLabel: template.label,
      subject: subject,
      parentId: parentId,
      parentTitle: subject,
      videoType: ctx.videoType || '',
      drafts: scheduled.drafts,
      variants: variants,
      selectedVariant: 'standard',
      references: references,
      compliance: compliance,
      total: total,
      targetWeek: targetWeek,
      summary: summary,
      planOk: scheduled.ok,
      issues: scheduled.issues,
      knowledge: knowledge || {},
      replyText: '已直接拆成 ' + summary.count + ' 项，合计 ' + total + ' 小时，占用 ' + summary.days + ' 天；' +
        (summary.busiestDay ? '最重 ' + U.dayLabel(summary.busiestDay) + ' ' + summary.busiestHours + 'h，' : '') +
        (summary.over > 0 ? '超配 ' + summary.over + 'h，需要调整。' : '当前容量未超配。') + '确认前不会写入进度页。'
    };
  };

  global.PWB = global.PWB || {};
  global.PWB.planner = P;
})(typeof window !== 'undefined' ? window : globalThis);
