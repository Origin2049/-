/**
 * 无头浏览器端到端验证（Chrome DevTools Protocol，零依赖）
 * 1) 页面无 JS 报错
 * 2) 链路 A：对话拆解 → 确认创建 → 开始做 → 提交(低质) → 审核打回 → 返工 → 提交(高质) → 已完成
 * 3) 链路 B：设容量 → 排满 → 插临时任务 → 取舍建议 → 一键执行
 * 截图输出到 work/shots/
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const URL_BASE = process.env.PWB_URL || 'http://127.0.0.1:8765/index.html';
const PORT = 9223;
const SHOT_DIR = path.join(__dirname, 'shots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const CHROME = process.env.CHROME_PATH || 'chrome';
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwb-cdp-'));

const jsErrors = [];
const consoleErrors = [];
let panelAuditPages = 0;
let panelAuditChecks = 0;
let panelAuditUnique = 0;
let glassContrastMin = { value: Infinity, label: '', theme: '', strength: 0, text: '' };
const glassButtonStats = {};
const glassUnclassified = new Set();
const glassNowrapIssues = [];
const glassSpacingSamples = {};

let msgId = 0;
let ws;
const pending = new Map();
let loadWaiter = null;

function send(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }
    }, 20000);
  });
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function evalJS(expression) {
  const res = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true
  });
  if (res.exceptionDetails) {
    throw new Error('页面执行异常: ' + (res.exceptionDetails.exception && res.exceptionDetails.exception.description || res.exceptionDetails.text));
  }
  return res.result ? res.result.value : undefined;
}

/** 轮询等待页面内条件成立 */
async function waitFor(expression, label, timeout = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    let ok = false;
    try { ok = await evalJS(expression); } catch (e) { /* 忽略轮询期异常 */ }
    if (ok) return true;
    await sleep(120);
  }
  throw new Error('等待超时：' + label);
}

async function shot(name) {
  if (name.indexOf('c-') === 0 || name.indexOf('wiki-') === 0 || name.indexOf('timing-') === 0 || name.indexOf('prism-') === 0) {
    await evalJS(`(function(){var t=document.getElementById('toast-root');if(t)t.innerHTML='';return true})()`);
    await sleep(80);
  }
  const res = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: name.indexOf('page-') === 0 });
  const file = path.join(SHOT_DIR, name + '.png');
  fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
  return file;
}

async function chat(text) {
  await evalJS(`(function(){
    var i = document.getElementById('chat-input');
    i.value = ${JSON.stringify(text)};
    document.getElementById('composer').requestSubmit();
    return true;
  })()`);
}

function result(name, ok, detail) {
  console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : ''));
  if (!ok) process.exitCode = 1;
  return ok;
}

async function assertStructure(label) {
  const value = await evalJS(`(function(){
    var command=document.querySelector('.command-bar'),head=document.querySelector('.page.is-active .page-head'),panel=document.querySelector('.page.is-active .panel, .page.is-active .conversation-panel, .page.is-active .focus-card, .page.is-active .ai-card, .page.is-active .settings-block');
    return JSON.stringify({command:command&&getComputedStyle(command).position,head:head&&getComputedStyle(head).position,shadow:panel&&getComputedStyle(panel).boxShadow});
  })()`);
  result(label + '：顶栏、页头与工作区层级清晰', JSON.parse(value).command === 'sticky' && JSON.parse(value).head === 'relative' && JSON.parse(value).shadow && JSON.parse(value).shadow !== 'none', value);
}

async function assertPrism(label, selector) {
  const value = await evalJS(`(function(){
    var el=document.querySelector(${JSON.stringify(selector || '.page.is-active .panel, .page.is-active .conversation-panel, .page.is-active .focus-card, .page.is-active .ai-card')}),s=el&&getComputedStyle(el),b=getComputedStyle(document.body,'::before');
    return JSON.stringify({radius:s&&parseFloat(s.borderTopLeftRadius),image:s&&s.backgroundImage,shadow:s&&s.boxShadow,backdrop:b.display,opacity:Number(b.opacity)});
  })()`);
  const v = JSON.parse(value);
  result(label + '：PRISM 玻璃、圆角与背景层生效', v.radius >= 12 && /linear-gradient/.test(v.image || '') && v.shadow && v.shadow !== 'none' && v.backdrop !== 'none' && v.opacity > 0, value);
}

async function auditNavigation(mobile) {
  const raw = await evalJS(`(function(){
    var rail=document.querySelector('.rail'),rr=rail.getBoundingClientRect(),main=document.querySelector('.main').getBoundingClientRect(),brand=rail.querySelector('.brand'),br=brand.getBoundingClientRect(),logo=brand.querySelector('.brand-mark').getBoundingClientRect(),name=brand.querySelector('.brand-name').getBoundingClientRect(),sub=brand.querySelector('.brand-sub').getBoundingClientRect(),nav=rail.querySelector('.nav'),items=Array.from(nav.querySelectorAll('.nav-item')),first=items[0].getBoundingClientRect(),active=nav.querySelector('.is-active'),ps=getComputedStyle(active,'::before'),ar=active.getBoundingClientRect();
    var mobile=${mobile ? 'true' : 'false'};
    var data={rail:{left:rr.left,right:rr.right,top:rr.top,width:rr.width,paddingLeft:parseFloat(getComputedStyle(rail).paddingLeft),paddingRight:parseFloat(getComputedStyle(rail).paddingRight)},main:{left:main.left,top:main.top},brand:{leftInset:logo.left-rr.left,rightInset:rr.right-br.right,gap:name.left-logo.right,centerDelta:Math.abs((logo.top+logo.height/2)-(name.top+name.height/2)),subDelta:Math.abs((name.top+name.height/2)-(sub.top+sub.height/2)),toNav:first.top-br.bottom},items:items.map(function(x){var r=x.getBoundingClientRect(),s=getComputedStyle(x),icon=x.querySelector('.nav-icon').getBoundingClientRect(),label=x.querySelector('.nav-label').getBoundingClientRect();return {paddingLeft:parseFloat(s.paddingLeft),grid:s.gridTemplateColumns,iconLeft:icon.left,iconRight:icon.right,labelLeft:label.left,gap:label.left-icon.right,height:r.height,centerDelta:Math.abs((icon.left+icon.width/2)-(label.left+label.width/2))}}),rowGap:parseFloat(getComputedStyle(nav).rowGap),active:{top:parseFloat(ps.top),bottom:parseFloat(ps.bottom),itemHeight:ar.height,indicatorCenter:ar.top+parseFloat(ps.top)+(ar.height-parseFloat(ps.top)-parseFloat(ps.bottom))/2,itemCenter:ar.top+ar.height/2},bottomGap:rail.querySelector('.rail-card')?rail.querySelector('.rail-card').getBoundingClientRect().top-items[items.length-1].getBoundingClientRect().bottom:null};
    if(mobile){data.mobile={widths:items.map(function(x){return Math.round(x.getBoundingClientRect().width*100)/100}),align:items.map(function(x){return getComputedStyle(x).alignItems}),safeBottom:parseFloat(getComputedStyle(document.querySelector('.main')).paddingBottom)-rr.height,bottom:innerHeight-rr.bottom};}
    return JSON.stringify(data);
  })()`);
  console.log((mobile ? '768' : '1440') + ' 导航几何：' + raw);
  const d = JSON.parse(raw);
  if (!mobile) {
    result('导航品牌基线、间距与侧栏内距一致', d.brand.centerDelta <= 6 && d.brand.subDelta <= 6 && Math.abs(d.brand.gap - 12) <= 1 && Math.abs(d.brand.leftInset - d.brand.rightInset) <= 1, raw);
    result('导航项左内距、图标间距、行高与上下间距统一', d.items.every((x) => x.paddingLeft === 16 && Math.abs(x.gap - 12) <= 1 && x.height === 48) && d.rowGap === 8, raw);
    result('导航选中指示条相对文字行居中', Math.abs(d.active.indicatorCenter - d.active.itemCenter) <= 1, raw);
    result('导航轨与主区顶线、左右边界及首项间距对齐', d.rail.top === d.main.top && Math.abs(d.main.left - d.rail.right - 24) <= 1 && d.brand.toNav === 24 && d.bottomGap >= 24, raw);
  } else {
    const first = d.mobile.widths[0];
    result('768 五栏等宽、图标文字居中并留安全区', d.mobile.widths.every((w) => Math.abs(w - first) <= 1) && d.mobile.align.every((x) => x === 'center') && d.mobile.safeBottom >= 16 && d.mobile.bottom === 0, raw);
  }
  return d;
}

async function assertPlanSurfaceAndAvatars(label) {
  const raw = await evalJS(`(function(){
    var panel=document.getElementById('plan-log'),conversation=document.querySelector('.conversation-panel'),s=getComputedStyle(panel),cs=getComputedStyle(conversation),probe=document.createElement('span');probe.style.cssText='position:fixed;visibility:hidden;background-color:var(--prism-card-bg)';document.body.appendChild(probe);var expected=getComputedStyle(probe).backgroundColor;probe.remove();
    var avatars=Array.from(document.querySelectorAll('#chat-log .msg > .ai-avatar,#plan-log .msg > .ai-avatar')).filter(function(el){var r=el.getBoundingClientRect();return r.width>0&&r.height>0&&!el.closest('details:not([open])')}).map(function(el){var r=el.getBoundingClientRect(),parent=el.closest('.plan-panel,.conversation-panel'),pr=parent.getBoundingClientRect();return {panel:parent.id||parent.className,left:r.left-pr.left,right:pr.right-r.right,top:r.top-pr.top,bottom:pr.bottom-r.bottom,inside:r.left>=pr.left&&r.right<=pr.right&&r.top>=pr.top&&r.bottom<=pr.bottom}});
    return JSON.stringify({exists:panel.getBoundingClientRect().width>0,background:s.backgroundColor,expected:expected,image:s.backgroundImage,radius:s.borderTopLeftRadius,leftRadius:cs.borderTopLeftRadius,padding:parseFloat(s.paddingLeft),paddingRight:parseFloat(s.paddingRight),overflowX:s.overflowX,scrollWidth:panel.scrollWidth,clientWidth:panel.clientWidth,avatars:avatars});
  })()`);
  const v = JSON.parse(raw);
  result(label + '：右侧拆解有同级圆角二级玻璃容器且不被横向裁切', v.exists && v.background === v.expected && !/rgba\(0, 0, 0, 0\)/.test(v.background) && v.image !== 'none' && v.radius === v.leftRadius && v.padding >= 12 && v.paddingRight >= 12 && v.scrollWidth <= v.clientWidth + 1, raw);
  result(label + '：AI 头像完整位于父容器内部并保留统一留白', v.avatars.length > 0 && v.avatars.every((a) => a.inside && a.left >= 12 && a.right >= 12 && a.top >= 12 && a.bottom >= 12), raw);
}

async function auditLogoTrays() {
  const raw = await evalJS(`(async function(){
    var root=document.documentElement,original=root.getAttribute('data-theme')||'dark',reports=[];
    function parse(value){if(value[0]==='#'){var h=value.slice(1);if(h.length===3)h=h.split('').map(function(x){return x+x}).join('');return [parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16)]}var m=String(value).match(/rgba?\\(([^)]+)\\)/),parts=m?m[1].split(',').map(function(x){return Number(x.trim())}):[0,0,0,0];return parts.slice(0,3)}
    function lum(c){return c.map(function(v){v/=255;return v<=0.04045?v/12.92:Math.pow((v+0.055)/1.055,2.4)}).reduce(function(sum,v,i){return sum+v*[0.2126,0.7152,0.0722][i]},0)}
    function ratio(a,b){var x=lum(parse(a)),y=lum(parse(b));return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)}
    var svgText='',originalText='';try{svgText=await fetch('assets/logo-ui.svg').then(function(r){return r.ok?r.text():''})}catch(e){}try{originalText=await fetch('assets/logo.svg').then(function(r){return r.ok?r.text():''})}catch(e){}
    var svg=new DOMParser().parseFromString(svgText,'image/svg+xml'),fills=Array.from(svg.querySelectorAll('g[fill]')).map(function(g){return g.getAttribute('fill')});
    ['dark','light'].forEach(function(theme){
      root.setAttribute('data-theme',theme);
      var brand=document.querySelector('.brand-mark'),avatar=document.querySelector('.msg .ai-avatar'),compact=document.createElement('span');compact.className='ai-avatar ai-avatar-sm';compact.style.cssText='position:fixed;visibility:hidden';document.body.appendChild(compact);
      var bs=getComputedStyle(brand),as=getComputedStyle(avatar),cs=getComputedStyle(compact),body=getComputedStyle(document.body).backgroundColor,expected=theme==='dark'?'rgb(255, 255, 255)':'rgb(203, 215, 223)';
      reports.push({theme:theme,brand:bs.backgroundColor,avatar:as.backgroundColor,compact:cs.backgroundColor,expected:expected,brandSize:parseFloat(bs.width),avatarSize:parseFloat(as.width),compactSize:parseFloat(cs.width),padding:parseFloat(as.paddingLeft),avatarRadius:as.borderTopLeftRadius,page:body,ratios:fills.map(function(fill){return {fill:fill,value:Number(ratio(fill,bs.backgroundColor).toFixed(3))}}),trayPage:Number(ratio(bs.backgroundColor,body).toFixed(3)),sources:Array.from(document.querySelectorAll('.brand-mark .logo-mark,.msg .ai-avatar .logo-mark')).map(function(img){return img.getAttribute('src')})});compact.remove();
    });
    root.setAttribute('data-theme',original);return JSON.stringify({reports:reports,favicon:document.querySelector('link[rel="icon"]').getAttribute('href'),originalCyan:originalText.indexOf('#42C7D8')!==-1});
  })()`);
  const data = JSON.parse(raw);
  console.log('Logo 托盘对比实测：' + JSON.stringify(data.reports));
  result('深浅主题品牌、对话与 24px 紧凑头像托盘及规格统一', data.reports.every((r) => r.brand === r.expected && r.avatar === r.expected && r.compact === r.expected && r.brandSize === 32 && r.avatarSize === 28 && r.compactSize === 24 && r.padding === 3 && r.avatarRadius === '50%' && r.sources.every((src) => src === 'assets/logo-ui.svg')), JSON.stringify(data.reports));
  result('三种星形颜色与深浅托盘对比均不低于 3:1', data.reports.every((r) => r.ratios.length === 3 && r.ratios.every((x) => x.value >= 3)), JSON.stringify(data.reports.map((r) => ({ theme: r.theme, ratios: r.ratios }))));
  result('托盘与页面底色分离且 favicon 保留原透明图形', data.reports[0].trayPage >= 10 && data.reports[1].trayPage >= 1.2 && data.favicon === 'assets/logo.svg' && data.originalCyan, JSON.stringify({ reports: data.reports.map((r) => ({ theme: r.theme, trayPage: r.trayPage })), favicon: data.favicon, originalCyan: data.originalCyan }));
}

async function assertCommandSingleLine(label) {
  const raw = await evalJS(`(function(){
    var el=document.querySelector('.command-view'),brand=el.querySelector('span'),title=el.querySelector('b'),bar=document.querySelector('.command-bar'),foot=bar.querySelector('.rail-foot'),r=el.getBoundingClientRect(),br=brand.getBoundingClientRect(),tr=title.getBoundingClientRect(),fr=foot.getBoundingClientRect(),s=getComputedStyle(el),bs=getComputedStyle(brand),ts=getComputedStyle(title),centerDelta=Math.abs((br.top+br.height/2)-(tr.top+tr.height/2));
    return JSON.stringify({visible:r.width>0&&r.height>0,direction:s.flexDirection,whiteSpace:s.whiteSpace,lines:centerDelta<=2?1:2,centerDelta:centerDelta,clientWidth:el.clientWidth,scrollWidth:el.scrollWidth,brandClient:brand.clientWidth,brandScroll:brand.scrollWidth,titleClient:title.clientWidth,titleScroll:title.scrollWidth,brandOverflow:bs.textOverflow,titleOverflow:ts.textOverflow,adjacent:r.right<=fr.left+1,text:el.textContent.trim()});
  })()`);
  const v = JSON.parse(raw);
  result(label + '：顶栏品牌与页面名单行、居中且不溢出', v.visible && v.direction === 'row' && v.whiteSpace === 'nowrap' && v.lines === 1 && v.centerDelta <= 2 && v.scrollWidth <= v.clientWidth + 1 && v.brandScroll <= v.brandClient + 1 && v.titleScroll <= v.titleClient + 1 && v.brandOverflow !== 'ellipsis' && v.titleOverflow !== 'ellipsis' && v.adjacent && !/PRISM|\b0[1-9]\b/.test(v.text), raw);
}

async function auditPanelSurfaces(label) {
  const raw = await evalJS(`(function(){
    var root=document.documentElement,originalTheme=root.getAttribute('data-theme')||'dark',originalStrength=window.PWB.prism.value(),selector='.rail,.page.is-active .panel,.page.is-active .plan-panel,.page.is-active .conversation-panel,.page.is-active .focus-card,.page.is-active .ai-card,.page.is-active .summary-cell,.page.is-active .settings-block,.page.is-active .settings-data,.page.is-active .empty-state,.page.is-active .chat-empty,.page.is-active .plan-empty,.page.is-active .knowledge-entry,.page.is-active .task-group,.page.is-active .day-row,.drawer,.modal-panel,.toast',issues=[],checks=0,unique=0,imageLayers=0;
    function parse(value){var m=String(value).match(/rgba?\\(([^)]+)\\)/),parts=m?m[1].split(',').map(function(x){return Number(x.trim())}):[0,0,0,0];return parts}
    function composite(fg,bg){var a=fg.length>3?fg[3]:1;return [fg[0]*a+bg[0]*(1-a),fg[1]*a+bg[1]*(1-a),fg[2]*a+bg[2]*(1-a)]}
    ['dark','light'].forEach(function(theme){
      root.setAttribute('data-theme',theme);
      [0,50,100].forEach(function(strength){
        window.PWB.prism.apply(strength,false);
        var probe=document.createElement('span');probe.className='panel audit-probe';probe.style.cssText='position:fixed;visibility:hidden';document.body.appendChild(probe);function expectedFor(el){var level=el.matches('.plan-panel .proposal-card')?'panel':el.matches('.drawer,.modal-panel,.toast')?'float':el.matches('.plan-panel,.focus-card,.ai-card,.summary-cell,.settings-block,.settings-data,.knowledge-entry,.task-group,.day-row')?'card':'panel',solid=strength===0||root.classList.contains('prism-no-backdrop'),token='var(--prism-'+level+(solid?'-solid':'-bg')+')';probe.style.backgroundColor='';probe.style.backgroundColor=token;return getComputedStyle(probe).backgroundColor}
        var bodyColor=parse(getComputedStyle(document.body).backgroundColor),topLayer=Array.from(document.querySelectorAll('.modal-panel,.drawer,.toast')).filter(function(el){var r=el.getBoundingClientRect();return r.width>0&&r.height>0&&!el.closest('details:not([open])')}).pop(),panels=topLayer?[topLayer]:Array.from(document.querySelectorAll(selector)).filter(function(el){var r=el.getBoundingClientRect();return r.width>0&&r.height>0&&!el.closest('details:not([open])')});
        if(theme==='dark'&&strength===0)unique+=panels.length;
        panels.forEach(function(el){if(el.getAnimations)el.getAnimations().forEach(function(a){try{a.finish()}catch(e){}});var s=getComputedStyle(el),rgba=parse(s.backgroundColor),alpha=rgba.length>3?rgba[3]:1,opacity=parseFloat(s.opacity),effectiveAlpha=alpha*opacity,image=s.backgroundImage,mixed=composite([rgba[0],rgba[1],rgba[2],effectiveAlpha],bodyColor),delta=Math.sqrt(mixed.reduce(function(sum,v,i){return sum+Math.pow(v-bodyColor[i],2)},0)),r=el.getBoundingClientRect(),hit=(r.left+r.width/2>=0&&r.left+r.width/2<innerWidth&&r.top+r.height/2>=0&&r.top+r.height/2<innerHeight)?document.elementFromPoint(r.left+r.width/2,r.top+r.height/2):null,reasons=[],expected=expectedFor(el);checks++;if(image!=='none')imageLayers++;
          if(effectiveAlpha===0)reasons.push('透明');if(delta<6)reasons.push('ΔE='+delta.toFixed(2));if(s.backgroundColor!==expected)reasons.push('非统一token='+s.backgroundColor);if(image!=='none'&&image.indexOf('linear-gradient(')!==0)reasons.push('非统一背景图层='+image);if(hit&&s.pointerEvents!=='none'&&!(el===hit||el.contains(hit)||hit.contains(el)))reasons.push('被遮挡');if(opacity<0.05)reasons.push('opacity='+s.opacity);
          if(reasons.length)issues.push({theme:theme,strength:strength,cls:el.className,color:s.backgroundColor,image:image,opacity:opacity,effectiveAlpha:effectiveAlpha,mixed:mixed,expected:expected,hit:hit?String(hit.className||hit.tagName):'',reason:reasons.join('/')});
        });probe.remove();
      });
    });
    root.setAttribute('data-theme',originalTheme);window.PWB.prism.apply(originalStrength,false);return JSON.stringify({checks:checks,unique:unique,imageLayers:imageLayers,issues:issues});
  })()`);
  const data = JSON.parse(raw);
  panelAuditPages++;
  panelAuditChecks += data.checks;
  panelAuditUnique += data.unique;
  console.log('面板底色实测｜' + label + '｜' + data.unique + ' 个面板 / ' + data.checks + ' 次状态检查 / ' + data.imageLayers + ' 次背景图层读取｜问题 ' + data.issues.length + '｜' + JSON.stringify(data.issues.slice(0, 12)));
  result(label + '：全部面板有统一可见底色且未被遮挡', data.issues.length === 0, JSON.stringify(data.issues.slice(0, 20)));
  await assertCommandSingleLine(label);
  await auditGlassSystem(label);
  return data;
}

async function auditGlassSystem(label) {
  const raw = await evalJS(`(function(){
    var root=document.documentElement,originalTheme=root.getAttribute('data-theme')||'dark',originalStrength=window.PWB.prism.value(),allowed=[0,4,8,12,16,24,32,48],spacingIssues=[],contrastIssues=[],samples={},inventory={},unclassified=[],nowrapIssues=[],min={value:Infinity,theme:'',strength:0,text:'',cls:''},motion=document.createElement('style');motion.textContent='*,*::before,*::after{transition:none!important;animation:none!important}';document.head.appendChild(motion);
    var surfaceSelector='.rail,.page.is-active .page-head,.page.is-active .panel,.page.is-active .plan-panel,.page.is-active .conversation-panel,.page.is-active .focus-card,.page.is-active .ai-card,.page.is-active .summary-cell,.page.is-active .settings-block,.page.is-active .settings-data,.page.is-active .empty-state,.page.is-active .chat-empty,.page.is-active .plan-empty,.page.is-active .knowledge-entry,.page.is-active .task-group,.page.is-active .day-row,.drawer,.modal-panel,.toast';
    var spacingSelector='.app,.rail,.main,.command-bar,.page.is-active,.page.is-active .page-head,.page.is-active .chat-shell,.page.is-active .plan-panel,.page.is-active .panel-bar,.page.is-active #chat-log,.page.is-active .quick-row,.page.is-active .composer,.page.is-active .today-overview,.page.is-active .focus-card,.page.is-active .today-bottom,.page.is-active .summary-cell,.page.is-active .capacity-metrics,.page.is-active .panel,.page.is-active .planner,.page.is-active .day-list,.page.is-active .day-row,.page.is-active .knowledge-layout,.page.is-active .knowledge-tree,.page.is-active .knowledge-list-panel,.page.is-active .knowledge-detail-panel,.page.is-active .knowledge-toolbar,.page.is-active #settings-form,.page.is-active .settings-block,.page.is-active .settings-data,.drawer-column,.modal-head,.modal-form,.modal-actions';
    var sampleSelectors=['.app','.page.is-active','.page.is-active .chat-shell','.page.is-active .today-overview','.page.is-active .today-bottom','.page.is-active .capacity-metrics','.page.is-active .knowledge-layout','.page.is-active #settings-form','.drawer-column'];
    function parse(value){var m=String(value).match(/rgba?\\(([^)]+)\\)/),parts=m?m[1].split(',').map(function(x){return Number(x.trim())}):[0,0,0,0];return parts}
    function composite(fg,bg){var a=fg.length>3?fg[3]:1;return [fg[0]*a+bg[0]*(1-a),fg[1]*a+bg[1]*(1-a),fg[2]*a+bg[2]*(1-a)]}
    function luminance(c){return c.map(function(v){v/=255;return v<=0.04045?v/12.92:Math.pow((v+0.055)/1.055,2.4)}).reduce(function(sum,v,i){return sum+v*[0.2126,0.7152,0.0722][i]},0)}
    function contrast(a,b){var x=luminance(a),y=luminance(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)}
    function typeOf(el){if(el.matches('.primary-btn'))return 'Primary';if(el.matches('.danger-btn'))return 'Danger';if(el.matches('.icon-btn'))return 'Icon';if(el.matches('.nav-item'))return 'Navigation';if(el.matches('.task-row,.knowledge-list-entry'))return 'List';if(el.matches('.tradeoff-option,.clarify-option'))return 'Option';if(el.matches('.mini-btn,.quick-chip,.variant-tab,.week-tab,.filter-chip,.plan-chip'))return 'Secondary';if(el.matches('.ghost-btn,.text-btn,.rail-link,.attachment-btn,.focus-title,.folder-select,.folder-edit,.folder-toggle,.citation-link'))return 'Ghost';return 'Unclassified'}
    ['dark','light'].forEach(function(theme){
      root.setAttribute('data-theme',theme);
      [0,50,100].forEach(function(strength){
        window.PWB.prism.apply(strength,false);
        var bodyColor=parse(getComputedStyle(document.body).backgroundColor),topLayer=Array.from(document.querySelectorAll('.modal-panel,.drawer,.toast')).filter(function(el){var r=el.getBoundingClientRect();return r.width>0&&r.height>0&&!el.closest('details:not([open])')}).pop();
        if(theme==='dark'&&strength===0){
          Array.from(document.querySelectorAll(spacingSelector)).filter(function(el){var r=el.getBoundingClientRect();return r.width>0&&r.height>0&&!el.closest('details:not([open])')}).forEach(function(el){
            var selector=spacingSelector.split(',').filter(function(q){try{return el.matches(q)}catch(e){return false}}).pop(),s=getComputedStyle(el),props=['paddingTop','paddingRight','paddingBottom','paddingLeft','marginTop','marginRight','marginBottom','marginLeft','rowGap','columnGap'];
            if(el.classList.contains('main'))props=props.filter(function(p){return p!=='paddingBottom'});
            props.forEach(function(p){var value=parseFloat(s[p]);if(isFinite(value)&&allowed.indexOf(Math.round(value*100)/100)===-1)spacingIssues.push({selector:selector,property:p,value:value})});
            if(sampleSelectors.indexOf(selector)!==-1)samples[selector]={padding:[s.paddingTop,s.paddingRight,s.paddingBottom,s.paddingLeft].join(' '),gap:s.rowGap+' / '+s.columnGap};
          });
          var scope=topLayer||document;
          Array.from(scope.querySelectorAll('button,[role="button"],.attachment-btn')).filter(function(el){var r=el.getBoundingClientRect();return r.width>0&&r.height>0&&!el.closest('details:not([open])')}).forEach(function(el){var type=typeOf(el),s=getComputedStyle(el);inventory[type]=(inventory[type]||0)+1;if(type==='Unclassified')unclassified.push({cls:String(el.className),text:(el.textContent||'').trim().slice(0,40)});if(el.tagName==='BUTTON'&&['List','Option'].indexOf(type)===-1&&(s.whiteSpace!=='nowrap'||s.overflow!=='visible'))nowrapIssues.push({cls:String(el.className),whiteSpace:s.whiteSpace,overflow:s.overflow})});
        }
        var surfaces=topLayer?[topLayer]:Array.from(document.querySelectorAll(surfaceSelector)).filter(function(el){var r=el.getBoundingClientRect();return r.width>0&&r.height>0&&!el.closest('details:not([open])')});
        surfaces.forEach(function(el){
          var ps=getComputedStyle(el),rgba=parse(ps.backgroundColor),alpha=(rgba.length>3?rgba[3]:1)*parseFloat(ps.opacity),bg=alpha===0?bodyColor.slice(0,3):composite([rgba[0],rgba[1],rgba[2],alpha],bodyColor),texts=Array.from(el.querySelectorAll('h1,h2,h3,h4,p,label,span,small,strong,b,em,li'));
          texts.filter(function(x){var r=x.getBoundingClientRect();return r.width>0&&r.height>0&&(x.textContent||'').trim()&&!x.closest('details:not([open])')&&!x.closest('button,[disabled],.is-disabled,.is-unselected')&&x.closest(surfaceSelector)===el}).forEach(function(x){
            var s=getComputedStyle(x),localBg=bg,node=x;
            while(node&&node!==el){var bs=getComputedStyle(node),bc=parse(bs.backgroundColor),ba=(bc.length>3?bc[3]:1)*parseFloat(bs.opacity);if(ba>0)localBg=composite([bc[0],bc[1],bc[2],ba],localBg);node=node.parentElement}
            var c=parse(s.color),a=(c.length>3?c[3]:1)*parseFloat(s.opacity),fg=composite([c[0],c[1],c[2],a],localBg),size=parseFloat(s.fontSize),weight=parseInt(s.fontWeight,10)||400,threshold=size>=24||(size>=18.66&&weight>=700)?3:4.5,value=contrast(fg,localBg),text=(x.textContent||'').trim().replace(/\s+/g,' ').slice(0,60);
            if(value<threshold)contrastIssues.push({theme:theme,strength:strength,cls:String(x.className),text:text,value:Number(value.toFixed(2)),threshold:threshold,fg:fg,bg:localBg});
            if(value<min.value)min={value:value,theme:theme,strength:strength,text:text,cls:String(x.className)};
          });
        });
      });
    });
    root.setAttribute('data-theme',originalTheme);window.PWB.prism.apply(originalStrength,false);motion.remove();return JSON.stringify({spacingIssues:spacingIssues,contrastIssues:contrastIssues,samples:samples,inventory:inventory,unclassified:unclassified,nowrapIssues:nowrapIssues,min:min});
  })()`);
  const data = JSON.parse(raw);
  Object.keys(data.inventory).forEach((key) => { glassButtonStats[key] = (glassButtonStats[key] || 0) + data.inventory[key]; });
  data.unclassified.forEach((item) => glassUnclassified.add(JSON.stringify(item)));
  data.nowrapIssues.forEach((item) => glassNowrapIssues.push(label + ':' + JSON.stringify(item)));
  Object.assign(glassSpacingSamples, data.samples);
  if (data.min && data.min.value < glassContrastMin.value) glassContrastMin = Object.assign({ label }, data.min);
  console.log('玻璃间距实测｜' + label + '｜' + JSON.stringify(data.samples));
  result(label + '：玻璃层正文与辅助文字对比度达标', data.contrastIssues.length === 0, JSON.stringify(data.contrastIssues.slice(0, 8)));
  result(label + '：关键间距仅使用 4px 基准刻度', data.spacingIssues.length === 0, JSON.stringify(data.spacingIssues.slice(0, 12)));
  return data;
}

async function auditButtonSystem() {
  await evalJS(`(function(){var old=document.getElementById('glass-button-probes');if(old)old.remove();var wrap=document.createElement('div');wrap.id='glass-button-probes';wrap.style.cssText='position:fixed;left:-10000px;top:0';wrap.innerHTML='<style>#glass-button-probes *{transition:none!important;animation:none!important}</style><button id="glass-probe-primary" class="primary-btn">主要</button><button id="glass-probe-secondary" class="mini-btn">次要</button><button id="glass-probe-ghost" class="ghost-btn">幽灵</button><button id="glass-probe-danger" class="danger-btn">危险</button><button id="glass-probe-icon" class="icon-btn" aria-label="图标">•</button><button id="glass-probe-large" class="primary-btn btn-lg">大按钮</button><button id="glass-probe-small" class="mini-btn btn-sm">小按钮</button>';document.body.appendChild(wrap);return true})()`);
  await send('DOM.enable');
  await send('CSS.enable');
  async function force(id, pseudo) {
    const doc = await send('DOM.getDocument', { depth: 1 });
    const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#' + id });
    await send('CSS.forcePseudoState', { nodeId: node.nodeId, forcedPseudoClasses: pseudo ? [pseudo] : [] });
  }
  async function read(id) {
    const raw = await evalJS(`(function(){var el=document.getElementById('${id}'),s=getComputedStyle(el);return JSON.stringify({background:s.backgroundColor,color:s.color,border:s.borderColor,shadow:s.boxShadow,transform:s.transform,opacity:parseFloat(s.opacity),cursor:s.cursor,whiteSpace:s.whiteSpace,overflow:s.overflow,height:parseFloat(s.height),outline:s.outlineStyle,width:parseFloat(s.outlineWidth),offset:parseFloat(s.outlineOffset),focus:el.matches(':focus-visible')})})()`);
    return JSON.parse(raw);
  }
  const types = ['primary', 'secondary', 'ghost', 'danger'];
  for (const type of types) {
    const id = 'glass-probe-' + type;
    const normal = await read(id);
    await force(id, 'hover'); await sleep(220);
    const hover = await read(id);
    await force(id, 'active'); await sleep(220);
    const active = await read(id);
    await force(id, null);
    await evalJS(`document.getElementById('${id}').disabled=true;true`);
    await sleep(220);
    const disabled = await read(id);
    result(type + ' 按钮默认/hover/active/disabled 四态真实生效', JSON.stringify(hover) !== JSON.stringify(normal) && (active.transform !== hover.transform || active.background !== hover.background) && disabled.opacity < 1 && disabled.cursor === 'not-allowed' && disabled.transform === 'none', JSON.stringify({ normal, hover, active, disabled }));
    await evalJS(`document.getElementById('${id}').disabled=false;true`);
  }
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  let focusOk = true;
  const focusDetails = [];
  for (const id of ['glass-probe-primary', 'glass-probe-secondary', 'glass-probe-ghost', 'glass-probe-danger', 'glass-probe-icon']) {
    await evalJS(`document.getElementById('${id}').focus();true`);
    const state = await read(id);
    focusDetails.push({ id, focus: state.focus, outline: state.outline, width: state.width, offset: state.offset });
    if (!state.focus || state.outline !== 'solid' || state.width < 2 || state.offset < 2) focusOk = false;
  }
  result('按钮与图标按钮均有清晰 focus-visible 焦点环', focusOk, JSON.stringify(focusDetails));
  const large = await read('glass-probe-large'), medium = await read('glass-probe-primary'), small = await read('glass-probe-small'), icon = await read('glass-probe-icon');
  const allText = await Promise.all(['glass-probe-primary', 'glass-probe-secondary', 'glass-probe-ghost', 'glass-probe-danger', 'glass-probe-large', 'glass-probe-small'].map(read));
  result('按钮大中小尺寸及禁止文字换行/裁剪生效', large.height === 48 && medium.height === 40 && small.height === 32 && icon.height === 32 && allText.every((s) => s.whiteSpace === 'nowrap' && s.overflow === 'visible'), JSON.stringify({ large: large.height, medium: medium.height, small: small.height, icon: icon.height }));
  await evalJS(`(function(){var probe=document.getElementById('glass-button-probes');if(probe)probe.remove();if(document.activeElement)document.activeElement.blur();window.scrollTo(0,0);document.querySelectorAll('.page,.main,.chat-shell,.conversation-panel').forEach(function(el){el.scrollTop=0;el.scrollLeft=0});return true})()`);
}

async function assertCleanText(label) {
  const text = await evalJS(`document.body.innerText`);
  const hits = String(text || '').match(/�|锟斤拷|Ã|â€/g) || [];
  result(label + '：无 U+FFFD 或常见 mojibake', hits.length === 0, hits.join(','));
}

async function main() {
  // 1. 启动无头 Chrome
  const chrome = spawn(CHROME, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--hide-scrollbars',
    '--window-size=1440,900',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + userDataDir,
    'about:blank'
  ], { stdio: 'ignore' });

  // 2. 等调试端口就绪
  let targets = null;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + PORT + '/json/list');
      targets = await r.json();
      if (targets && targets.length) break;
    } catch (e) { /* 尚未启动 */ }
    await sleep(250);
  }
  if (!targets || !targets.length) throw new Error('Chrome 调试端口未就绪');
  const page = targets.find(t => t.type === 'page');
  if (!page) throw new Error('未找到 page target');

  // 3. 连接页面 target
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('WebSocket 连接失败')); });

  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      jsErrors.push((d.exception && d.exception.description) || d.text);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(msg.params.args.map(a => a.value || a.description || '').join(' '));
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      const e = msg.params.entry;
      if (e.source === 'javascript') jsErrors.push(e.text);
    }
    if (msg.method === 'Page.loadEventFired' && loadWaiter) { loadWaiter(); loadWaiter = null; }
    if (msg.method === 'Page.javascriptDialogOpening') {
      send('Page.handleJavaScriptDialog', { accept: true });
    }
  };

  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  async function goto(url) {
    const loaded = new Promise((res, rej) => {
      loadWaiter = res;
      setTimeout(() => rej(new Error('页面加载超时')), 15000);
    });
    await send('Page.navigate', { url });
    await loaded;
    await sleep(400);
  }

  await goto(URL_BASE);

  const meta = await evalJS(`JSON.stringify({ title: document.title, hasPWB: !!window.PWB, tasks: window.PWB.store.getState().tasks.length })`);
  console.log('页面信息：' + meta);
  const initialToday = await evalJS(`JSON.stringify({
    active: document.querySelector('.nav-item.is-active').getAttribute('data-route'),
    empty: (document.querySelector('#today-body') || {}).textContent || ''
  })`);
  result('默认进入今日焦点并提供下一步动作', JSON.parse(initialToday).active === 'today' && /去对话拆解/.test(JSON.parse(initialToday).empty), initialToday);
  const shellLayout = await evalJS(`(function(){var r=document.querySelector('.rail').getBoundingClientRect();return JSON.stringify({width:Math.round(r.width),brand:!!document.querySelector('.rail .brand'),topbarInMain:!!document.querySelector('.main > .command-bar'),routes:Array.from(document.querySelectorAll('.rail .nav-item')).map(function(x){return x.getAttribute('data-route')}).join(',')})})()`);
  result('全局为 218px 侧栏且导航与方案同序', JSON.parse(shellLayout).width === 218 && JSON.parse(shellLayout).brand && JSON.parse(shellLayout).topbarInMain && JSON.parse(shellLayout).routes === 'chat,today,tasks,knowledge,settings', shellLayout);
  const brandLayout = await evalJS(`(function(){var b=document.querySelector('.rail .brand'),logo=b.querySelector('.brand-mark').getBoundingClientRect(),name=b.querySelector('.brand-name').getBoundingClientRect(),sub=b.querySelector('.brand-sub').getBoundingClientRect(),box=b.getBoundingClientRect();return JSON.stringify({logoCenter:logo.top+logo.height/2,nameCenter:name.top+name.height/2,subCenter:sub.top+sub.height/2,aligned:Math.abs((logo.top+logo.height/2)-(name.top+name.height/2))<6&&Math.abs((name.top+name.height/2)-(sub.top+sub.height/2))<6,inside:logo.left>=box.left&&sub.right<=box.right+1,nowrap:getComputedStyle(b.querySelector('.brand-name')).whiteSpace==='nowrap'})})()`);
  result('品牌 logo、名称与 PRISM 同排且 218px 内不裁切', JSON.parse(brandLayout).aligned && JSON.parse(brandLayout).inside && JSON.parse(brandLayout).nowrap, brandLayout);
  await auditNavigation(false);
  await auditPanelSurfaces('今日空状态');
  await shot('c-1440-today-empty');
  await evalJS(`document.querySelector('.nav-item[data-route="chat"]').click()`);
  await sleep(200);
  await auditPanelSurfaces('对话空状态');
  await evalJS(`window.PWB.ui.toast('异常态底色验收','error');true`);
  await sleep(80);
  await auditPanelSurfaces('异常提示 toast');
  await evalJS(`document.getElementById('toast-root').innerHTML='';true`);

  /* ============================================================ */
  /* 链路 A：拆解 → 创建 → 执行 → 提交 → 打回 → 返工 → 通过      */
  /* ============================================================ */

  await chat('帮我拆解：写一份 Q4 业务复盘报告，总共 12 小时');
  await waitFor(`!!document.querySelector('.proposal-card')`, '拆解提案卡片出现');
  const proposal = await evalJS(`(function(){
    var c = document.querySelector('.proposal-card');
    var drafts = window.PWB.store.getState();
    return JSON.stringify({
      drafts: c.querySelectorAll('.draft').length,
      criteria: c.querySelectorAll('.crit-list li').length,
      totalText: (c.querySelector('.proposal-total b') || {}).textContent || '',
      weekText: (c.querySelector('[data-proposal-week] option:checked') || {}).textContent || ''
    });
  })()`);
  console.log('提案卡片：' + proposal);
  result('对话页生成任务拆解卡片', JSON.parse(proposal).drafts >= 2, proposal);
  await shot('c-1440-proposal');
  await shot('c-1440-chat');
  await shot('page-1440-chat');
  await evalJS(`document.documentElement.setAttribute('data-theme','light');true`);
  await sleep(250);
  await shot('brand-light-chat');
  await evalJS(`document.documentElement.setAttribute('data-theme','dark');true`);
  await sleep(250);
  await shot('brand-dark-chat');
  const prismLevels = {};
  for (const level of [0, 70, 100]) {
    await evalJS(`window.PWB.prism.apply(${level});true`);
    await sleep(100);
    prismLevels[level] = await evalJS(`(function(){var b=getComputedStyle(document.body,'::before'),p=getComputedStyle(document.querySelector('.conversation-panel'));return JSON.stringify({display:b.display,opacity:Number(b.opacity),panelAlpha:getComputedStyle(document.documentElement).getPropertyValue('--prism-panel-alpha').trim(),radius:parseFloat(p.borderTopLeftRadius)})})()`);
    await shot('prism-' + level + '-chat');
  }
  result('背景 0% 退化为无背景光斑的实底', JSON.parse(prismLevels[0]).display === 'none' && JSON.parse(prismLevels[0]).opacity === 0, prismLevels[0]);
  result('背景 70% 与 100% 联动强度、面板和文字蒙层', JSON.parse(prismLevels[70]).opacity === 0.7 && JSON.parse(prismLevels[100]).opacity === 1 && Number(JSON.parse(prismLevels[100]).panelAlpha) < Number(JSON.parse(prismLevels[70]).panelAlpha), JSON.stringify(prismLevels));
  await evalJS(`document.documentElement.setAttribute('data-theme','light');true`);
  for (const level of [0, 100]) {
    await evalJS(`window.PWB.prism.apply(${level});true`);
    await sleep(250);
    await shot('prism-light-' + level + '-chat');
  }
  await evalJS(`document.documentElement.setAttribute('data-theme','dark');window.PWB.prism.apply(65);true`);
  await sleep(250);
  const chatColumns1440 = await evalJS(`(function(){
    var l=document.querySelector('.conversation-panel').getBoundingClientRect(),r=document.querySelector('.plan-panel').getBoundingClientRect(),c=document.getElementById('composer').getBoundingClientRect(),u=document.querySelector('#chat-log .msg-user .bubble-user').getBoundingClientRect();
    return JSON.stringify({left:Math.round(l.width),right:Math.round(r.width),composer:Math.round(c.width),ratio:l.width/(l.width+r.width),composerTop:Math.round(c.top),composerBottom:Math.round(c.bottom),viewport:innerHeight,composerVisible:c.top>=0&&c.bottom<=innerHeight,userBubbleUnclipped:u.right<=l.right});
  })()`);
  const cc1440 = JSON.parse(chatColumns1440);
  console.log('1440 对话栏像素：' + chatColumns1440);
  result('1440 对话左右栏约为 60:40 且右栏保留最小宽度', cc1440.ratio >= 0.58 && cc1440.ratio <= 0.62 && cc1440.right >= 360, chatColumns1440);
  result('1440 输入区跟随加宽后的会话栏且首屏可见', Math.abs(cc1440.composer - cc1440.left) <= 40 && cc1440.composerVisible, chatColumns1440);
  result('加宽后的用户消息气泡完整显示不裁切', cc1440.userBubbleUnclipped, chatColumns1440);
  await assertStructure('对话页');
  result('对话为会话面板头 → 消息 → 输入，右侧为拆解区', await evalJS(`document.querySelector('.conversation-panel').firstElementChild.classList.contains('panel-bar')&&document.querySelector('.conversation-panel').lastElementChild.id==='composer'&&document.querySelector('.chat-shell').lastElementChild.id==='plan-log'`));
  await assertPrism('对话页');
  await auditPanelSurfaces('对话页');
  await auditButtonSystem();
  await auditLogoTrays();
  await assertCleanText('对话与拆解');
  await send('Emulation.setDeviceMetricsOverride', { width: 768, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  const chatColumns768 = await evalJS(`(function(){var l=document.querySelector('.conversation-panel').getBoundingClientRect(),r=document.querySelector('.plan-panel').getBoundingClientRect();return JSON.stringify({left:Math.round(l.width),right:Math.round(r.width),singleColumn:getComputedStyle(document.querySelector('.chat-shell')).gridTemplateColumns.split(' ').length===1,planTop:Math.round(r.top),planBottom:Math.round(r.bottom),pageBottom:Math.round(document.querySelector('#page-chat').getBoundingClientRect().bottom),scrollHeight:document.documentElement.scrollHeight,pageOverflow:getComputedStyle(document.querySelector('#page-chat')).overflow,childHeight:document.querySelector('.plan-panel').firstElementChild?Math.round(document.querySelector('.plan-panel').firstElementChild.getBoundingClientRect().height):-1,cardHeight:document.querySelector('.plan-panel .proposal-card')?Math.round(document.querySelector('.plan-panel .proposal-card').getBoundingClientRect().height):-1,childDisplay:document.querySelector('.plan-panel').firstElementChild?getComputedStyle(document.querySelector('.plan-panel').firstElementChild).display:'none',cardPosition:document.querySelector('.plan-panel .proposal-card')?getComputedStyle(document.querySelector('.plan-panel .proposal-card')).position:'none'})})()`);
  console.log('768 对话栏像素：' + chatColumns768);
  result('768 会话与拆解保持等宽单列', JSON.parse(chatColumns768).singleColumn && Math.abs(JSON.parse(chatColumns768).left - JSON.parse(chatColumns768).right) <= 2, chatColumns768);
  result('768 使用底部五栏导航', await evalJS(`(function(){var r=document.querySelector('.rail'),s=getComputedStyle(r);return s.position==='fixed'&&Math.abs(r.getBoundingClientRect().bottom-innerHeight)<=1&&r.querySelectorAll('.nav-item').length===5})()`));
  await auditNavigation(true);
  await auditPanelSurfaces('768 对话与底栏');
  result('768 下方拆解计划可通过页面滚动完整访问', await evalJS(`(function(){var p=document.querySelector('.plan-panel'),c=document.querySelector('.conversation-panel');return p.getBoundingClientRect().top>=c.getBoundingClientRect().bottom-1&&p.getBoundingClientRect().height>=200&&document.documentElement.scrollHeight>=p.getBoundingClientRect().bottom+window.scrollY-1})()`));
  await shot('c-768-chat');
  await shot('page-768-chat');
  result('768 对话与拆解无页面横向溢出', await evalJS(`document.documentElement.scrollWidth <= window.innerWidth + 1`));
  result('768 输入栏首屏可见且未被遮挡', await evalJS(`(function(){var r=document.getElementById('composer').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&document.elementFromPoint(Math.max(0,r.left+20),Math.min(innerHeight-1,r.top+20))!==null})()`));
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(150);

  await evalJS(`document.querySelector('.draft-check input[data-draft-index="1"]').click()`);
  await waitFor(`(function(){var b=document.querySelector('[data-action="confirm-proposal"]');return b && /批准选中 2 条/.test(b.textContent)})()`, '取消一条后更新批准数');
  result('提案支持取消单条并只批准选中项', true);
  await evalJS(`document.querySelector('[data-action="confirm-proposal"]').click()`);
  await waitFor(`window.PWB.store.getState().tasks.length > 0`, '任务写入 store');
  await waitFor(`!!document.querySelector('.card-created')`, '创建回执卡片');
  const created = await evalJS(`JSON.stringify({
    tasks: window.PWB.store.getState().tasks.map(function(t){ return {id:t.id, title:t.title, status:t.status, source:t.source}; }),
    receipt: (Array.from(document.querySelectorAll('.msg.receipt, .receipt')).pop() || {}).textContent || ''
  })`);
  console.log('创建后：' + created);
  result('确认后写入进度页并给出容量回执',
    JSON.parse(created).tasks.length === 2 && JSON.parse(created).tasks.every(function(t){return t.source==='ai'}) && /已创建/.test(JSON.parse(created).receipt || ''), created);

  // 进入进度页
  await evalJS(`document.querySelector('.nav-item[data-route="tasks"]').click()`);
  await sleep(300);
  const tasksView = await evalJS(`JSON.stringify({
    rows: document.querySelectorAll('.task-row').length,
    groups: document.querySelectorAll('.task-group').length,
    capacity: document.querySelector('#rail-capacity b').textContent
  })`);
  console.log('进度页：' + tasksView);
  result('进度页渲染任务与容量', JSON.parse(tasksView).rows >= 2, tasksView);

  // 打开第一个任务详情并开始做
  await evalJS(`document.querySelector('.task-row').click()`);
  await waitFor(`!!document.querySelector('.drawer')`, '任务详情抽屉');
  await evalJS(`document.querySelector('.drawer [data-action="start-task"]').click()`);
  await waitFor(`window.PWB.store.getState().tasks.some(function(t){return t.status==='doing'})`, '任务进入进行中');
  result('待开始 → 进行中（状态机点击通过）', true);

  // 提交低质量成果（正文过短 + 不勾选验收点）→ 应被打回
  await evalJS(`document.querySelector('.drawer [data-action="submit-task"]').click()`);
  await waitFor(`!!document.getElementById('submit-form')`, '提交成果弹窗');
  await sleep(220);
  await auditPanelSurfaces('提交成果弹窗');
  await evalJS(`(function(){
    var f = document.getElementById('submit-form');
    f.elements.content.value = '草稿，还没做完';
    f.elements.selfEval.value = '先写了一点';
    f.requestSubmit();
    return true;
  })()`);
  await waitFor(`(function(){
    var t = window.PWB.store.getState().tasks.filter(function(x){return x.reviews.length>0})[0];
    return !!t && t.status === 'rework';
  })()`, '低质量成果被打回', 12000);
  const rejected = await evalJS(`(function(){
    var t = window.PWB.store.getState().tasks.filter(function(x){return x.reviews.length>0})[0];
    var r = t.reviews[t.reviews.length-1];
    return JSON.stringify({status:t.status, verdict:r.verdict, engine:r.engineLabel,
      passed:r.results.filter(function(x){return x.pass}).length, total:r.results.length,
      missing:r.missing.length, reason:r.reason});
  })()`);
  console.log('打回记录：' + rejected);
  const rj = JSON.parse(rejected);
  result('AI 审核逐条判定并打回 + 记录留痕',
    rj.verdict === 'fail' && rj.passed < rj.total && rj.missing > 0, rejected);
  result('审核记录标注引擎来源', rj.engine === '本地引擎', rj.engine);

  await shot('01-rejected');

  // 抽屉应自动打开在打回任务上；点击开始返工 → 重新提交含证据的成果
  await waitFor(`!!document.querySelector('.drawer [data-action="rework-task"]')`, '返工按钮出现');
  await evalJS(`document.querySelector('.drawer [data-action="rework-task"]').click()`);
  await waitFor(`window.PWB.store.getState().tasks.some(function(t){return t.status==='doing'})`, '返工进入进行中');
  result('已打回 → 开始返工 → 进行中', true);

  await evalJS(`document.querySelector('.drawer [data-action="submit-task"]').click()`);
  await waitFor(`!!document.getElementById('submit-form')`, '返工提交弹窗');
  const filled = await evalJS(`(function(){
    var f = document.getElementById('submit-form');
    var tid = f.getAttribute('data-task');
    var t = window.PWB.store.getTask(tid);
    // 用任务自身的验收点文本与证据词组成成果，模拟"真的做完了"
    var body = t.criteria.map(function(c){
      return c.text + '：' + (c.keywords || []).slice(0,3).join('、') + ' 已核对完成。';
    }).join('\\n');
    f.elements.content.value = body;
    f.elements.link.value = 'https://example.com/q4-review';
    f.elements.selfEval.value = '验收点全部完成，数据已核对';
    f.querySelectorAll('input[name="criteria"]').forEach(function(el){ el.checked = true; });
    f.requestSubmit();
    return JSON.stringify({taskId:tid, bytes: body.length});
  })()`);
  console.log('第二次提交：' + filled);
  await waitFor(`window.PWB.store.getState().tasks.some(function(t){return t.status==='done'})`, '审核通过并完成', 12000);
  const passed = await evalJS(`(function(){
    var t = window.PWB.store.getState().tasks.filter(function(x){return x.status==='done'})[0];
    var r = t.reviews[t.reviews.length-1];
    return JSON.stringify({status:t.status, verdict:r.verdict, engine:r.engineLabel,
      reviews:t.reviews.length, submissions:t.submissions.length,
      score:r.score.passed + '/' + r.score.total});
  })()`);
  console.log('通过记录：' + passed);
  const pj = JSON.parse(passed);
  result('返工后审核通过 → 已完成，历史记录保留',
    pj.status === 'done' && pj.verdict === 'pass' && pj.reviews >= 2 && pj.submissions >= 2, passed);

  await waitFor(`window.PWB.knowledge.list().some(function(e){return e.source && e.source.kind==='task'})`, '完成成果自动归档');
  const archivedResult = await evalJS(`(async function(){
    var e=window.PWB.knowledge.list().filter(function(x){return x.source&&x.source.kind==='task'})[0];
    var body=await window.PWB.knowledge.getBody(e.id);
    return JSON.stringify({kind:e.source.kind,taskId:e.source.taskId,type:e.type,body:body});
  })()`);
  const ar = JSON.parse(archivedResult);
  result('完成任务自动归档脚本/成果与链接并保留任务来源',
    ar.kind === 'task' && !!ar.taskId && ar.type === 'case' && /https:\/\/example.com\/q4-review/.test(ar.body), archivedResult);

  // 终态不可再跳转
  const guard = await evalJS(`(function(){
    var t = window.PWB.store.getState().tasks.filter(function(x){return x.status==='done'})[0];
    var r = window.PWB.store.transition(t.id, 'doing');
    return JSON.stringify({ok:r.ok, error:r.error||''});
  })()`);
  console.log('终态保护：' + guard);
  result('已完成状态禁止非法跳转', JSON.parse(guard).ok === false, guard);

  await evalJS(`document.querySelector('.nav-item[data-route="tasks"]').click()`);
  await evalJS(`(function(){var b=document.querySelector('.drawer .icon-btn[data-action="close-drawer"]');if(b)b.click();return true})()`);
  await sleep(400);
  await shot('02-tasks-done');
  await shot('c-1440-tasks');

  const taskCardVisual = await evalJS(`JSON.stringify({
    progress: Array.from(document.querySelectorAll('.criteria-progress b')).map(function(x){return x.textContent}),
    icons: document.querySelectorAll('svg.icon').length,
    images: Array.from(document.images).filter(function(img){return !img.classList.contains('logo-mark')}).length
  })`);
  const tcv = JSON.parse(taskCardVisual);
  result('任务卡直接展示验收点进度且图标均为内联 SVG',
    tcv.progress.some(function(x){return /(验收|清单)\s*\d+\/\d+/.test(x)}) && tcv.icons > 0 && tcv.images === 0, taskCardVisual);

  // 键盘打开已完成任务，检查双节点审核时间轴并截图
  await evalJS(`(function(){
    var row = document.querySelector('.task-row[data-status="done"]');
    row.focus();
    row.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
    return true;
  })()`);
  await waitFor(`document.querySelectorAll('.review-timeline .review-record').length >= 2`, '审核时间轴出现');
  const timeline = await evalJS(`JSON.stringify({
    records: document.querySelectorAll('.review-timeline .review-record').length,
    pass: document.querySelectorAll('.review-timeline .review-record.is-pass').length,
    fail: document.querySelectorAll('.review-timeline .review-record.is-fail').length,
    keyboardDrawer: !!document.querySelector('.drawer')
  })`);
  result('键盘 Enter 可打开任务卡，审核记录形成通过/打回时间轴',
    JSON.parse(timeline).keyboardDrawer && JSON.parse(timeline).pass >= 1 && JSON.parse(timeline).fail >= 1, timeline);
  await evalJS(`document.querySelector('.detail-checklist').scrollIntoView({block:'center'}); true`);
  await sleep(200);
  await shot('c-1440-detail-checklist');
  await shot('page-1440-detail');
  await assertStructure('任务详情');
  await assertPrism('任务详情', '.drawer');
  await auditPanelSurfaces('任务详情');
  const detailSameScreen = await evalJS(`(function(){var d=document.querySelector('.drawer').getBoundingClientRect(),c=document.querySelector('.detail-checklist').getBoundingClientRect(),r=document.querySelector('.review-timeline').getBoundingClientRect();return JSON.stringify({drawer:d.width,columns:getComputedStyle(document.querySelector('.drawer-body')).gridTemplateColumns.split(' ').length,checklistVisible:c.top>=d.top&&c.top<d.bottom,reviewVisible:r.top>=d.top&&r.top<d.bottom})})()`);
  result('大尺寸弹窗内检查清单与审核时间轴同屏', JSON.parse(detailSameScreen).drawer > 900 && JSON.parse(detailSameScreen).columns === 2 && JSON.parse(detailSameScreen).checklistVisible && JSON.parse(detailSameScreen).reviewVisible, detailSameScreen);
  result('详情显式左清单右提交审核', await evalJS(`document.querySelector('.drawer-body').firstElementChild.classList.contains('drawer-left')&&document.querySelector('.drawer-left .detail-checklist')&&document.querySelector('.drawer-right .review-timeline')`));
  await assertCleanText('任务详情检查清单');
  await send('Emulation.setDeviceMetricsOverride', { width: 768, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  await shot('c-768-detail-checklist');
  await shot('page-768-detail');
  result('768 任务清单纵向流无页面横向溢出', await evalJS(`document.documentElement.scrollWidth <= window.innerWidth + 1`));
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(150);
  await evalJS(`document.querySelector('.review-timeline').scrollIntoView({block:'center'}); true`);
  await sleep(250);
  await shot('c-1440-timeline');
  await shot('page-1440-timeline');
  await assertStructure('审核时间轴');
  await assertPrism('审核时间轴', '.drawer');
  await auditPanelSurfaces('审核时间轴');
  await assertCleanText('审核时间轴');
  await send('Emulation.setDeviceMetricsOverride', { width: 768, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(250);
  await shot('c-768-timeline');
  await shot('page-768-timeline');
  const drawerOverflow = await evalJS(`document.documentElement.scrollWidth <= window.innerWidth + 1`);
  result('768 宽度审核抽屉无页面横向溢出', drawerOverflow === true);
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await evalJS(`document.querySelector('.drawer .icon-btn[data-action="close-drawer"]').click()`);
  await sleep(200);

  // 整份拒绝不落任务，再回到今日检查焦点投影
  await evalJS(`document.querySelector('.nav-item[data-route="chat"]').click()`);
  const beforeReject = await evalJS(`window.PWB.store.getState().tasks.length`);
  await chat('帮我拆解：写一份 Q4 业务复盘报告，总共 8 小时');
  await waitFor(`!!document.querySelector('.proposal-card:not(.is-created)')`, '第二份待批准提案');
  await evalJS(`document.querySelector('.proposal-card:not(.is-created) [data-action="reject-proposal"]').click()`);
  await waitFor(`!!document.querySelector('.proposal-card.is-rejected')`, '整份拒绝状态');
  const rejectState = await evalJS(`JSON.stringify({count:window.PWB.store.getState().tasks.length,text:document.querySelector('.proposal-card.is-rejected').textContent})`);
  result('整份拒绝后任务数不变', JSON.parse(rejectState).count === beforeReject && /未写入任何任务/.test(JSON.parse(rejectState).text), rejectState);

  await evalJS(`(function(){
    var u=window.PWB.util,s=window.PWB.store,e=window.PWB.engine;
    s.createTask(e.makeTempDraft('今日焦点验证',1,u.todayISO()),u.currentWeekKey(),'今日焦点测试');
    s.createTask(e.makeTempDraft('今日次焦点验证',1,u.todayISO()),u.currentWeekKey(),'今日次焦点测试');
    document.querySelector('.nav-item[data-route="today"]').click();
    return true;
  })()`);
  await waitFor(`document.querySelectorAll('#today-body .focus-card').length > 0`, '今日焦点卡出现');
  const todayView = await evalJS(`JSON.stringify({
    count: document.querySelectorAll('#today-body .focus-card').length,
    statuses: Array.from(document.querySelectorAll('#today-body .focus-card')).map(function(x){return x.getAttribute('data-status')})
  })`);
  result('今日最多三件且不投影 review / done', JSON.parse(todayView).count <= 3 && JSON.parse(todayView).statuses.every(function(s){return ['review','done','canceled'].indexOf(s)===-1}), todayView);
  const todayLayout = await evalJS(`JSON.stringify({hero:document.querySelectorAll('.today-overview > .focus-hero').length,side:document.querySelectorAll('.focus-side > .focus-small').length,bottom:document.querySelectorAll('.today-bottom > .summary-cell').length,columns:getComputedStyle(document.querySelector('.today-overview')).gridTemplateColumns.split(' ').length})`);
  result('今日为主焦点 + 次焦点列 + 三底部面板', JSON.parse(todayLayout).hero === 1 && JSON.parse(todayLayout).side === JSON.parse(todayView).count - 1 && JSON.parse(todayLayout).bottom === 3 && JSON.parse(todayLayout).columns === 2, todayLayout);
  await shot('c-1440-today');
  await shot('page-1440-today');
  await assertStructure('今日焦点');
  await assertPrism('今日焦点');
  await auditPanelSurfaces('今日焦点');
  await assertCleanText('今日焦点');
  await send('Emulation.setDeviceMetricsOverride', { width: 768, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  await shot('c-768-today');
  await shot('page-768-today');
  result('768 今日焦点无页面横向溢出', await evalJS(`document.documentElement.scrollWidth <= window.innerWidth + 1`));
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  /* ============================================================ */
  /* 链路 B：按天容量 / 周视图 / 今天还能干什么 / 满日换天优先     */
  /* ============================================================ */

  await evalJS(`localStorage.clear(); true`);
  await goto(URL_BASE);

  // B1 默认配置：6 / 8 / 3 / 周日
  const cfgB = await evalJS(`JSON.stringify(window.PWB.store.getConfig())`);
  const cb = JSON.parse(cfgB);
  console.log('默认配置：' + cfgB);
  result('默认容量配置 = 6 个工作日 / 每日 8h / 加班 3h / 周日休息',
    cb.workDaysPerWeek === 6 && cb.dayBaseHours === 8 && cb.dayOvertimeHours === 3 && cb.restDay === 0, cfgB);

  // B2 周视图：6 个工作日 + 已排 / 基准 48 / 上限 66
  await evalJS(`document.querySelector('.nav-item[data-route="tasks"]').click()`);
  await waitFor(`document.querySelectorAll('.day-row').length > 0`, '周视图渲染');
  await evalJS(`(function(){
    var cur = window.PWB.util.currentWeekKey();
    var btn = document.querySelector('[data-plan-week="' + cur + '"]');
    if (btn) btn.click();
    return true;
  })()`);
  await waitFor(`document.querySelectorAll('.day-row:not(.is-rest)').length === 6`, '周视图 6 个工作日');
  const grid = await evalJS(`JSON.stringify({
    days: Array.from(document.querySelectorAll('.day-row:not(.is-rest) .day-head b')).map(function(x){return x.textContent}),
    total: (document.querySelector('.week-total') || {}).textContent || '',
    note: (document.querySelector('.planner-note') || {}).textContent || ''
  })`);
  console.log('周视图：' + grid);
  const gj = JSON.parse(grid);
  result('周视图列出 6 个工作日（周一至周六）',
    gj.days.length === 6 && gj.days[0] === '周一' && gj.days[5] === '周六', JSON.stringify(gj.days));
  result('本周合计显示 已排 / 基准 48 / 上限 66',
    /基准\s*48/.test(gj.total) && /上限\s*66/.test(gj.total), gj.total);
  result('说明文案标注每日基准 8h + 加班额度 3h',
    /每天基准 8h/.test(gj.note) && /加班额度 3h/.test(gj.note), gj.note);
  await shot('03-week-grid');

  const themeBase = await evalJS(`JSON.stringify({
    theme: document.documentElement.getAttribute('data-theme'),
    accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
    bg: getComputedStyle(document.body).backgroundColor
  })`);
  result('默认进入深色科技主题并启用冷青主色',
    JSON.parse(themeBase).theme === 'dark' && JSON.parse(themeBase).accent === '#63d3e9', themeBase);
  await evalJS(`document.querySelector('[data-action="toggle-theme"]').click()`);
  const lightTheme = await evalJS(`document.documentElement.getAttribute('data-theme')`);
  result('可切换浅色主题', lightTheme === 'light', lightTheme);
  await evalJS(`document.querySelector('[data-action="toggle-theme"]').click()`);
  result('可切回默认深色主题', await evalJS(`document.documentElement.getAttribute('data-theme')`) === 'dark');

  // B3 设置页四项可编辑，默认 6 / 8 / 3 / 周日
  await evalJS(`document.querySelector('[data-action="settings"]').click()`);
  await waitFor(`!!document.getElementById('settings-form')`, '设置弹窗');
  const setVals = await evalJS(`(function(){
    var f = document.getElementById('settings-form');
    return JSON.stringify({
      wd: f.elements.workDaysPerWeek.value,
      base: f.elements.dayBaseHours.value,
      ot: f.elements.dayOvertimeHours.value,
      rest: f.elements.restDay.value,
      restText: f.elements.restDay.options[f.elements.restDay.selectedIndex].textContent,
      hint: Array.from(f.querySelectorAll('.modal-hint')).map(function(x){return x.textContent}).find(function(x){return /周基准/.test(x)}) || ''
    });
  })()`);
  console.log('设置页：' + setVals);
  const sv = JSON.parse(setVals);
  result('设置页可编辑工作日数 / 每日基准 / 加班上限 / 休息日',
    sv.wd === '6' && sv.base === '8' && sv.ot === '3' && sv.rest === '0' && sv.restText === '周日', setVals);
  result('设置页提示当前周基准 48h / 上限 66h',
    /周基准 48h/.test(sv.hint) && /周上限 66h/.test(sv.hint), sv.hint);
  await shot('c-1440-settings');
  await shot('page-1440-settings');
  await assertStructure('设置');
  const settingsLayout = await evalJS(`JSON.stringify({route:document.querySelector('.nav-item.is-active').getAttribute('data-route'),columns:getComputedStyle(document.getElementById('settings-form')).gridTemplateColumns.split(' ').length,heads:Array.from(document.querySelectorAll('#settings-form > .settings-block, #settings-form > .settings-data')).map(function(x){return x.textContent.slice(0,8)}),modal:document.getElementById('modal-root').innerHTML})`);
  result('设置为独立双列页且偏好/容量/计时/模型/附件/数据同层', JSON.parse(settingsLayout).route === 'settings' && JSON.parse(settingsLayout).columns === 2 && JSON.parse(settingsLayout).heads.length === 6 && !JSON.parse(settingsLayout).modal, settingsLayout);
  const panelSurfaces = await evalJS(`JSON.stringify(Array.from(document.querySelectorAll('#settings-form > .settings-block, #settings-form > .settings-data')).map(function(x){var s=getComputedStyle(x);return {color:s.backgroundColor,image:s.backgroundImage}}))`);
  result('相邻设置面板统一底色与玻璃 token', JSON.parse(panelSurfaces).every(function(x){return x.color===JSON.parse(panelSurfaces)[0].color&&x.image===JSON.parse(panelSurfaces)[0].image}), panelSurfaces);
  await assertPrism('设置', '.settings-page-grid .settings-block');
  await auditPanelSurfaces('设置');
  await assertCleanText('设置');
  await send('Emulation.setDeviceMetricsOverride', { width: 768, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  await shot('c-768-settings');
  await shot('page-768-settings');
  result('768 设置弹窗无页面横向溢出', await evalJS(`document.documentElement.scrollWidth <= window.innerWidth + 1`));
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(150);
  await evalJS(`(function(){
    var f=document.getElementById('settings-form');
    f.elements.providerPreset.value='deepseek';f.elements.providerPreset.dispatchEvent(new Event('change',{bubbles:true}));
    f.elements.useOnline.checked=true;f.elements.apiKey.value='browser-fake-key';f.elements.model.value='deepseek-v4-Flash';
    window.__originalFetch=window.fetch;
    window.fetch=async function(){return {ok:false,status:400,text:async function(){return '{"error":{"message":"The supported API model names are deepseek-flash, deepseek-v4-pro, but you passed deepseek-v4-Flash"}}'}}};
    return true;
  })()`);
  const presetUi = await evalJS(`JSON.stringify({
    url:document.getElementById('settings-form').elements.baseURL.value,
    models:document.querySelectorAll('#deepseek-model-options option').length
  })`);
  result('DeepSeek 预设自动带出端点与两个合法模型', JSON.parse(presetUi).url === 'https://api.deepseek.com/v1' && JSON.parse(presetUi).models === 2, presetUi);
  await evalJS(`document.querySelector('[data-action="test-connection"]').click()`);
  await waitFor(`/deepseek-v4-pro/.test(document.getElementById('connection-result').textContent)`, '连接测试显示 400 可用模型');
  result('测试连接显示 HTTP 400 修复结论且不回显密钥', await evalJS(`/HTTP 400/.test(document.getElementById('connection-result').textContent) && !/browser-fake-key/.test(document.getElementById('connection-result').textContent)`));
  await evalJS(`document.querySelector('#connection-result [data-action="use-suggested-model"]').click()`);
  await waitFor(`window.PWB.store.getState().settings.model === 'deepseek-flash'`, '一键改用建议模型');
  await evalJS(`(function(){var f=document.getElementById('settings-form');f.elements.model.value='deepseek-v4-Flash';f.requestSubmit();return true})()`);
  await waitFor(`window.PWB.store.getState().settings.model === 'deepseek-flash'`, '保存设置并纠正模型名');
  const correctedSettings = await evalJS(`JSON.stringify({model:window.PWB.store.getState().settings.model,toast:document.getElementById('toast-root').textContent})`);
  result('保存时纠正大小写变体并提示修正结果', JSON.parse(correctedSettings).model === 'deepseek-flash' && /已将模型名修正为 deepseek-flash/.test(JSON.parse(correctedSettings).toast), correctedSettings);
  await evalJS(`document.querySelector('[data-action="settings"]').click()`);
  const prismContrast = await evalJS(`JSON.stringify({dark:window.PWB.prism.contrastReport('dark'),light:window.PWB.prism.contrastReport('light')})`);
  result('浏览器五档深浅主题主文与次级对比度均达标', JSON.parse(prismContrast).dark.every(function(x){return x.main>=4.5&&x.secondary>=4.5}) && JSON.parse(prismContrast).light.every(function(x){return x.main>=4.5&&x.secondary>=4.5}), prismContrast);
  await evalJS(`(function(){var x=document.getElementById('background-strength');x.value='70';x.dispatchEvent(new Event('input',{bubbles:true}));window.PWB.prism.init();return true})()`);
  result('背景强度滑块实时生效并持久化到 localStorage', await evalJS(`window.PWB.prism.value()===70&&localStorage.getItem(window.PWB.prism.STORAGE_KEY)==='70'&&document.documentElement.dataset.prismStrength==='70'`));
  await evalJS(`document.getElementById('background-strength-reset').click()`);
  result('恢复默认背景强度为 65%', await evalJS(`window.PWB.prism.value()===65&&document.getElementById('background-strength').value==='65'`));
  await evalJS(`(function(){window.__prismCssSupports=window.CSS.supports;window.CSS.supports=function(){return false};window.PWB.prism.init();document.querySelector('[data-action="settings"]').click();return true})()`);
  result('不支持 backdrop-filter 时设置页显示实色降级', await evalJS(`window.PWB.prism.status().degraded&&document.getElementById('backdrop-status').textContent.includes('已降级为实色')`));
  await evalJS(`document.getElementById('toast-root').innerHTML='';true`);
  await auditPanelSurfaces('无 backdrop 降级');
  await evalJS(`(function(){window.CSS.supports=window.__prismCssSupports;window.PWB.prism.init();document.querySelector('[data-action="settings"]').click();return true})()`);
  result('玻璃支持恢复后退出降级状态', await evalJS(`!window.PWB.prism.status().degraded&&document.getElementById('backdrop-status').textContent.includes('已启用')`));
  await evalJS(`document.querySelector('.nav-item[data-route="chat"]').click()`);
  await evalJS(`window.fetch=window.__originalFetch;true`);
  await sleep(150);

  // B4 问答：今天 / 本周的剩余时间，区分基准剩余与加班剩余
  await evalJS(`document.querySelector('.nav-item[data-route="chat"]').click()`);
  await sleep(250);

  await chat('今天还能干什么？');
  await waitFor(`(function(){
    var bubbles = Array.from(document.querySelectorAll('.msg-ai .bubble-ai'));
    return bubbles.some(function(b){ return /基准剩余/.test(b.textContent) && /加班剩余/.test(b.textContent); });
  })()`, '今天剩余时间问答');
  const todayAnswer = await evalJS(`(function(){
    var bubbles = Array.from(document.querySelectorAll('.msg-ai .bubble-ai'));
    for (var i = bubbles.length - 1; i >= 0; i--) {
      var t = bubbles[i].textContent;
      if (/基准剩余/.test(t) && /加班剩余/.test(t)) return t;
    }
    return '';
  })()`);
  console.log('今天还能干什么：' + todayAnswer);
  result('「今天还能干什么」区分基准剩余与加班剩余',
    /基准剩余/.test(todayAnswer) && /加班剩余/.test(todayAnswer), todayAnswer);

  await chat('本周还剩多少时间？');
  await waitFor(`(function(){
    var bubbles = Array.from(document.querySelectorAll('.msg-ai .bubble-ai'));
    return bubbles.some(function(b){ return /基准剩余/.test(b.textContent) && /每日：/.test(b.textContent); });
  })()`, '本周剩余时间问答');
  const weekAnswer = await evalJS(`(function(){
    var bubbles = Array.from(document.querySelectorAll('.msg-ai .bubble-ai'));
    for (var i = bubbles.length - 1; i >= 0; i--) {
      var t = bubbles[i].textContent;
      if (/每日：/.test(t)) return t;
    }
    return '';
  })()`);
  console.log('本周还剩多少：' + weekAnswer);
  result('「本周还剩多少」按 48/66 回答并列出每日余额',
    /基准 48/.test(weekAnswer) && /上限 66/.test(weekAnswer) && /加班剩余/.test(weekAnswer), weekAnswer);
  await shot('04-remaining-answer');

  // B5 某天已满 11h：临时任务优先换到本周其他工作日，而不是直接顺延下周
  const seeded = await evalJS(`(function(){
    var u = window.PWB.util, s = window.PWB.store;
    var wk = u.currentWeekKey();
    var days = s.buildWorkdays(wk, s.getConfig());
    var fullDay = days.indexOf(u.todayISO()) !== -1 ? u.todayISO() : days[0];
    var r = s.createTask(window.PWB.engine.makeTempDraft('占满一天', 11, fullDay), wk, 'headless seed');
    return JSON.stringify({ week: wk, fullDay: fullDay, ok: r.ok, error: r.error || '' });
  })()`);
  console.log('占满一天：' + seeded);
  const sd = JSON.parse(seeded);
  result('单日 11h 可正常排满（不报警）', sd.ok === true, seeded);

  await chat('新增临时任务：整理竞品资料，2 小时');
  await waitFor(`window.PWB.store.getState().tasks.some(function(t){return t.title==='整理竞品资料'})`, '临时任务落位');
  const placed = await evalJS(`(function(){
    var u = window.PWB.util, s = window.PWB.store;
    var t = s.getState().tasks.filter(function(x){return x.title==='整理竞品资料'})[0];
    var receipt = (Array.from(document.querySelectorAll('.receipt-text')).pop() || {}).textContent || '';
    return JSON.stringify({
      week: t.weekStart,
      day: t.scheduledDay,
      currentWeek: u.currentWeekKey(),
      receipt: receipt
    });
  })()`);
  console.log('临时任务落位：' + placed);
  const pj2 = JSON.parse(placed);
  result('某天已满时任务仍落在本周，且换到其他工作日',
    pj2.week === pj2.currentWeek && pj2.day !== sd.fullDay && pj2.day !== null, placed);
  result('回执不把任务说成顺延下周',
    /排到/.test(pj2.receipt) && !/下周/.test(pj2.receipt), pj2.receipt);

  await evalJS(`document.querySelector('.nav-item[data-route="tasks"]').click()`);
  await sleep(300);
  await evalJS(`(function(){
    var cur = window.PWB.util.currentWeekKey();
    var btn = document.querySelector('[data-plan-week="' + cur + '"]');
    if (btn) btn.click();
    return true;
  })()`);
  await waitFor(`document.querySelectorAll('.day-row:not(.is-rest)').length === 6`, '排入后的周视图');
  const gridAfter = await evalJS(`JSON.stringify({
    total: (document.querySelector('.week-total') || {}).textContent || '',
    costs: Array.from(document.querySelectorAll('.day-row .day-cost')).map(function(x){ return x.textContent; }),
    tasks: window.PWB.store.getState().tasks.length
  })`);
  console.log('排入后周视图：' + gridAfter);
  const ga = JSON.parse(gridAfter);
  result('本周合计变为 已排 13 / 基准 48 / 上限 66',
    /已排\s*13/.test(ga.total) && /基准\s*48/.test(ga.total) && /上限\s*66/.test(ga.total), ga.total);
  result('日网格区分加班区与基准内',
    ga.costs.some(function (c) { return /加班\s*3h/.test(c); }) &&
    ga.costs.some(function (c) { return /基准内/.test(c); }), JSON.stringify(ga.costs));
  await shot('05-week-grid-filled');
  await evalJS(`document.querySelector('#page-tasks').scrollTop=0;true`);
  await sleep(200);
  await shot('c-1440-capacity');
  await shot('page-1440-capacity');
  await assertStructure('进度与容量');
  const capacityLayout = await evalJS(`(function(){var p=document.querySelector('.planner');return JSON.stringify({kpi:document.querySelectorAll('.capacity-metrics > .summary-cell').length,dayBeforeMeter:!!(p.querySelector('.day-list')&&p.querySelector('.meter-wrap.week-total')&&Array.from(p.children).indexOf(p.querySelector('.day-list'))<Array.from(p.children).indexOf(p.querySelector('.meter-wrap.week-total')))})})()`);
  result('容量为三 KPI 且周 meter 位于每日列表之后', JSON.parse(capacityLayout).kpi === 3 && JSON.parse(capacityLayout).dayBeforeMeter, capacityLayout);
  await assertPrism('进度与容量');
  await auditPanelSurfaces('进度与容量');
  await assertCleanText('进度与容量');
  const meterVisual = await evalJS(`JSON.stringify({
    weekBase: !!document.querySelector('.meter-base-fill'),
    weekOvertime: !!document.querySelector('.meter-ot-fill'),
    dayTracks: document.querySelectorAll('.day-track').length,
    striped: getComputedStyle(document.querySelector('.meter-ot-fill')).backgroundImage.indexOf('repeating-linear-gradient') !== -1
  })`);
  result('容量仪表区分基准段、斜纹加班段与每日计量条',
    JSON.parse(meterVisual).weekBase && JSON.parse(meterVisual).weekOvertime && JSON.parse(meterVisual).dayTracks >= 6 && JSON.parse(meterVisual).striped, meterVisual);
  await send('Emulation.setDeviceMetricsOverride', { width: 768, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(250);
  await shot('c-768-capacity');
  await shot('page-768-capacity');
  const narrowOverflow = await evalJS(`document.documentElement.scrollWidth <= window.innerWidth + 1`);
  result('768 宽度容量仪表与顶栏无页面横向溢出', narrowOverflow === true);
  await evalJS(`(function(){var g=document.querySelector('.task-group'); if(g)g.scrollIntoView({block:'start'}); return true})()`);
  await sleep(200);
  await shot('c-768-tasks');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  // B6 localStorage 持久化 + 刷新不丢
  const persisted = await evalJS(`!!localStorage.getItem('pwb.workbench.v1')`);
  result('数据写入 localStorage', persisted === true);
  await goto(URL_BASE);
  await sleep(400);
  const afterReload = await evalJS(`JSON.stringify({
    tasks: window.PWB.store.getState().tasks.length,
    version: window.PWB.store.getState().version
  })`);
  console.log('刷新后：' + afterReload);
  result('刷新后数据不丢', JSON.parse(afterReload).tasks === ga.tasks, afterReload);

  // B7 整周排满 66h：临时任务必须给取舍，选择后才写入
  await evalJS(`localStorage.clear(); true`);
  await goto(URL_BASE);
  const fullWeek = await evalJS(`(function(){
    var u=window.PWB.util,s=window.PWB.store,e=window.PWB.engine,wk=u.currentWeekKey();
    var days=s.buildWorkdays(wk,s.getConfig()), results=[];
    days.forEach(function(day){results.push(s.createTask(e.makeTempDraft('整周占用 '+day,11,day),wk,'整周容量测试').ok)});
    return JSON.stringify({ok:results.every(Boolean),used:s.weekInfo(wk).used,days:days.length});
  })()`);
  result('整周六个工作日可排至 66h 上限', JSON.parse(fullWeek).ok && JSON.parse(fullWeek).used === 66, fullWeek);
  await evalJS(`document.querySelector('.nav-item[data-route="chat"]').click()`);
  await chat('新增临时任务：容量取舍验证，2 小时');
  await waitFor(`!!document.querySelector('.tradeoff-card .tradeoff-option')`, '整周排满后的取舍卡');
  const tradeoffOptions = await evalJS(`document.querySelectorAll('.tradeoff-card .tradeoff-option').length`);
  result('容量排满后给出可执行取舍方案', tradeoffOptions > 0, String(tradeoffOptions));
  await shot('c-1440-tradeoff');
  await evalJS(`document.querySelector('.tradeoff-card .tradeoff-option').click()`);
  await waitFor(`window.PWB.store.getState().tasks.some(function(t){return t.title==='容量取舍验证'})`, '取舍执行并创建任务');
  const tradeoffApplied = await evalJS(`JSON.stringify({
    used:window.PWB.store.getState().tasks.filter(function(t){return t.weekStart===window.PWB.util.currentWeekKey()&&t.status!=='canceled'}).reduce(function(s,t){return s+t.estimate},0),
    done:!!document.querySelector('.tradeoff-card.is-done')
  })`);
  result('执行取舍后新任务落本周且不超 66h', JSON.parse(tradeoffApplied).used <= 66 && JSON.parse(tradeoffApplied).done, tradeoffApplied);

  // B8 旧存档（20h 单一容量）迁移后容量正常
  await evalJS(`(function(){
    var u = window.PWB.util;
    var legacy = {
      version: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      tasks: [{ id: 't_old', title: '旧存档任务', deliverable: '旧交付物', estimate: 10, status: 'todo', weekStart: u.currentWeekKey(), criteria: [{ text: '完成' }] }],
      chat: [],
      weeks: {},
      settings: { useOnline: false, defaultCapacity: 20 }
    };
    legacy.weeks[u.currentWeekKey()] = { capacity: 20 };
    localStorage.setItem('pwb.workbench.v1', JSON.stringify(legacy));
    return true;
  })()`);
  await goto(URL_BASE);
  const migrated = await evalJS(`(function(){
    var u = window.PWB.util, s = window.PWB.store;
    var info = s.weekInfo(u.currentWeekKey());
    return JSON.stringify({
      version: s.getState().version,
      base: info.base,
      max: info.max,
      used: info.used,
      remainingBase: info.remainingBase,
      remainingOvertime: info.remainingOvertime,
      tasks: s.getState().tasks.length,
      legacyFlag: info.legacy
    });
  })()`);
  console.log('旧存档迁移：' + migrated);
  const mj = JSON.parse(migrated);
  result('旧存档迁移后按新模型计算（48/66），剩余不为负',
    mj.version === 2 && mj.base === 48 && mj.max === 66 && mj.legacyFlag === false &&
    mj.used === 10 && mj.remainingBase === 38 && mj.remainingOvertime === 18 && mj.tasks === 1, migrated);
  await shot('06-migrated');

  await evalJS(`(function(){
    window.PWB.store.updateSettings({useOnline:true,baseURL:'https://example.test/v1',model:'deepseek-v4-Flash',apiKey:'fake-key'});
    window.__originalFetch=window.fetch;
    window.fetch=async function(){return {ok:false,status:400,text:async function(){return '{"error":{"message":"The supported API model names are deepseek-flash, deepseek-v4-pro, but you passed deepseek-v4-Flash"}}'}}};
    document.querySelector('.nav-item[data-route="chat"]').click();return true;
  })()`);
  await chat('写一份周报');
  await waitFor(`!!document.querySelector('.proposal-card .online-fallback')`, '400 回退修复卡出现');
  const fallbackCard = await evalJS(`JSON.stringify({
    text:document.querySelector('.proposal-card .online-fallback').textContent,
    engine:document.querySelector('.proposal-card .mode-tag').textContent,
    mode:window.PWB.store.getState().chat.slice().reverse().find(function(m){return m.card&&m.card.type==='proposal'}).card.mode
  })`);
  result('400 回执明确本地回退、可用模型与修复方式', /本地引擎/.test(JSON.parse(fallbackCard).engine) && JSON.parse(fallbackCard).mode === 'local' && /deepseek-flash/.test(JSON.parse(fallbackCard).text) && /deepseek-v4-pro/.test(JSON.parse(fallbackCard).text), fallbackCard);
  await chat('再写一份竞品分析简报');
  await waitFor(`document.querySelectorAll('.proposal-card').length >= 2`, '同时存在多张计划卡');
  const overlapCount = await evalJS(`(function(){
    var cards=Array.from(document.querySelectorAll('.proposal-card')).map(function(x){return x.getBoundingClientRect()}),hits=0;
    for(var i=0;i<cards.length;i++)for(var j=i+1;j<cards.length;j++){
      var a=cards[i],b=cards[j];if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>2&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>2)hits++;
    }return JSON.stringify({cards:cards.length,overlaps:hits});
  })()`);
  result('多张计划卡不占同一网格位置、不重叠', JSON.parse(overlapCount).cards >= 2 && JSON.parse(overlapCount).overlaps === 0, overlapCount);
  const composerLayout = await evalJS(`(function(){var c=document.getElementById('composer'),r=c.getBoundingClientRect();return JSON.stringify({top:Math.round(r.top),bottom:Math.round(r.bottom),viewport:innerHeight,visible:r.top>=0&&r.bottom<=innerHeight,textarea:!!document.getElementById('chat-input'),send:!!document.getElementById('btn-send'),attachment:!!document.getElementById('chat-attachment'),meta:(document.getElementById('composer-meta')||{}).textContent||''})})()`);
  result('多计划时输入区仍在首屏，含多行输入、发送、附件与字数状态', JSON.parse(composerLayout).visible && JSON.parse(composerLayout).textarea && JSON.parse(composerLayout).send && JSON.parse(composerLayout).attachment && /字/.test(JSON.parse(composerLayout).meta), composerLayout);
  await evalJS(`(function(){var x=document.getElementById('chat-attachment'),dt=new DataTransfer();dt.items.add(new File(['输入区附件'],'输入验收.txt',{type:'text/plain'}));x.files=dt.files;x.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
  result('对话附件入口可选择并显示真实文件名', await evalJS(`document.getElementById('chat-attachment-list').textContent.includes('输入验收.txt')`));
  await evalJS(`(function(){var i=document.getElementById('chat-input');i.value='新增临时任务：输入区验收，0.5 小时\\n第二行备注';i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',shiftKey:false,bubbles:true}));return true})()`);
  await waitFor(`window.PWB.store.getState().chat.some(function(m){return m.role==='user'&&m.text.indexOf('输入区验收')!==-1&&m.text.indexOf('第二行备注')!==-1})`, '多行输入 Enter 真实发送');
  result('多行输入可通过 Enter 真实发送', true);
  await evalJS(`document.querySelector('.proposal-card .online-fallback [data-action="use-suggested-model"]').click()`);
  await waitFor(`window.PWB.store.getState().settings.model === 'deepseek-flash'`, '回退卡一键改用模型');
  result('回退卡可一键改用 deepseek-flash', true);
  await evalJS(`window.fetch=window.__originalFetch;true`);

  // C 知识库管理 + 领域工作流：上传/编辑 → 单次追问 → 推荐合规 → 弹性计划
  await evalJS(`localStorage.clear(); true`);
  await goto(URL_BASE);
  await evalJS(`document.querySelector('.nav-item[data-route="knowledge"]').click()`);
  await waitFor(`!!document.querySelector('#page-knowledge.is-active .knowledge-toolbar')`, '知识库页面渲染');
  const knowledgeEmpty = await evalJS(`JSON.stringify({
    privacy:document.querySelector('.knowledge-usage').textContent,
    note:document.querySelector('.knowledge-upload-note').textContent,
    empty:document.querySelector('#knowledge-body .empty-state').textContent
  })`);
  result('知识库页明确本地存储与 docx/pdf 暂不支持',
    /数据只存本机/.test(JSON.parse(knowledgeEmpty).privacy) && /docx \/ pdf 暂不支持/.test(JSON.parse(knowledgeEmpty).note), knowledgeEmpty);

  await evalJS(`document.querySelector('[data-action="new-knowledge"]').click()`);
  await waitFor(`!!document.getElementById('knowledge-form')`, '新建知识弹窗');
  await evalJS(`(function(){
    var f=document.getElementById('knowledge-form');
    f.elements.title.value='知识口播发布规范';f.elements.type.value='rule';f.elements.domain.value='video';
    f.elements.subtype.value='知识口播';f.elements.keywords.value='口播，封面，时长';f.elements.status.value='confirmed';
    f.elements.text.value='口播时长 ≤60s\\n封面必须含标题字';f.requestSubmit();return true;
  })()`);
  await waitFor(`window.PWB.knowledge.list().some(function(e){return e.title==='知识口播发布规范'&&e.status==='confirmed'})`, '规范在线保存');
  result('知识库支持在线新建规范并即时生效', true);

  await evalJS(`(function(){
    var input=document.getElementById('knowledge-file'),dt=new DataTransfer();
    dt.items.add(new File(['知识口播：先抛问题，再给三个结论，最后行动建议。时长 55 秒。'],'历史知识口播.txt',{type:'text/plain'}));
    input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true;
  })()`);
  await waitFor(`window.PWB.knowledge.list().some(function(e){return e.source&&e.source.kind==='upload'})`, '文本上传归档');
  result('知识库支持 txt 上传并标记用户上传来源', true);
  const uploadedId = await evalJS(`window.PWB.knowledge.list().find(function(e){return e.title==='历史知识口播'}).id`);
  await evalJS(`document.querySelector('.knowledge-detail-panel [data-action="digest-knowledge"]').click()`);
  await waitFor(`window.PWB.knowledge.list().some(function(e){return e.layer==='wiki'&&(e.sourceIds||[]).indexOf(${JSON.stringify(uploadedId)})!==-1})`, '原件整理为 wiki');
  await evalJS(`document.querySelector('.knowledge-detail-panel [data-action="edit-knowledge"]').click()`);
  await waitFor(`!!document.getElementById('knowledge-form')`, 'wiki 编辑弹窗');
  await evalJS(`(function(){
    var f=document.getElementById('knowledge-form');f.elements.title.value='历史知识口播';f.elements.type.value='case';f.elements.domain.value='video';
    f.elements.subtype.value='知识口播';f.elements.keywords.value='脚本结构，知识分享';f.requestSubmit();return true;
  })()`);
  await waitFor(`window.PWB.knowledge.list().some(function(e){return e.title==='历史知识口播'&&e.layer==='wiki'&&e.domain==='video'&&e.type==='case'&&e.subtype==='知识口播'})`, 'wiki 领域标签更新');
  const editedUpload = await evalJS(`JSON.stringify(window.PWB.knowledge.list().filter(function(e){return e.title==='历史知识口播'&&e.layer==='wiki'})[0])`);
  result('编辑保留原始引用并写入领域/类型/关键词', JSON.parse(editedUpload).source.kind === 'digest' && JSON.parse(editedUpload).citations.length === 1 && JSON.parse(editedUpload).keywords.length === 2, editedUpload);

  await evalJS(`window.PWB.knowledge.upsert({title:'历史剧情测评脚本',type:'case',domain:'video',subtype:'剧情测评',keywords:['剧情','测评'],text:'剧情测评：角色冲突、连续反转和产品体验。时长 80 秒。'})`);
  await evalJS(`document.querySelector('.nav-item[data-route="chat"]').click();document.querySelector('.nav-item[data-route="knowledge"]').click()`);
  await waitFor(`document.querySelectorAll('.knowledge-list-entry').length === 2`, '两条 wiki 测试条目显示');
  await evalJS(`(function(){var x=document.querySelector('[data-knowledge-domain]');x.value='video';x.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
  await evalJS(`(function(){var x=document.querySelector('[data-knowledge-type]');x.value='case';x.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
  await evalJS(`(function(){var f=document.getElementById('knowledge-search-form');f.elements.query.value='历史知识';f.requestSubmit();return true})()`);
  await waitFor(`document.querySelectorAll('.knowledge-list-entry').length === 1`, '领域类型搜索组合筛选');
  const filteredKnowledge = await evalJS(`document.querySelector('.knowledge-list-entry b').textContent`);
  result('知识库支持领域/类型筛选与搜索', filteredKnowledge === '历史知识口播', filteredKnowledge);
  await evalJS(`(function(){var f=document.getElementById('knowledge-search-form');f.elements.query.value='';f.requestSubmit();return true})()`);
  await evalJS(`(function(){var x=document.querySelector('[data-knowledge-type]');x.value='';x.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
  await evalJS(`(function(){var x=document.querySelector('[data-knowledge-domain]');x.value='';x.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
  await shot('c-1440-knowledge');
  await shot('page-1440-knowledge');
  await assertStructure('知识库');
  result('知识库为目录 → 条目 → 详情三栏', await evalJS(`(function(){var l=document.querySelector('.knowledge-layout');return l.children[0].classList.contains('knowledge-tree')&&l.children[1].classList.contains('knowledge-list-panel')&&l.children[2].classList.contains('knowledge-detail-panel')&&getComputedStyle(l).gridTemplateColumns.split(' ').length===3})()`));
  await assertPrism('知识库', '.knowledge-detail-panel');
  await auditPanelSurfaces('知识库');
  await assertCleanText('知识库');
  await send('Emulation.setDeviceMetricsOverride', { width: 768, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  result('768 宽度知识库无页面横向溢出', await evalJS(`document.documentElement.scrollWidth <= window.innerWidth + 1`));
  await shot('c-768-knowledge');
  await shot('page-768-knowledge');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  await evalJS(`document.querySelector('.nav-item[data-route="chat"]').click()`);
  await chat('下周要发两条短视频');
  await waitFor(`!!document.querySelector('.clarify-card:not(.is-done)')`, '短视频类型单次追问');
  const clarifyUi = await evalJS(`JSON.stringify({
    pending:document.querySelectorAll('.clarify-card:not(.is-done)').length,
    options:document.querySelectorAll('.clarify-card:not(.is-done) .clarify-option').length,
    text:document.querySelector('.clarify-card:not(.is-done)').textContent
  })`);
  result('短视频只追问一个类型问题且不询问目标/验收标准',
    JSON.parse(clarifyUi).pending === 1 && JSON.parse(clarifyUi).options >= 3 && JSON.parse(clarifyUi).options <= 6 && !/你的目标是什么|完成标准是什么|检查节点/.test(JSON.parse(clarifyUi).text), clarifyUi);
  await evalJS(`document.querySelector('.clarify-card:not(.is-done) [data-value="知识口播"]').click()`);
  await waitFor(`document.querySelectorAll('.proposal-card .draft').length === 7`, '两条短视频七项计划');
  const workflowPlan = await evalJS(`JSON.stringify({
    count:document.querySelectorAll('.proposal-card .draft').length,
    days:document.querySelectorAll('.plan-day-group').length,
    edits:Array.from(document.querySelectorAll('.draft-title-input')).filter(function(x){return /剪辑第/.test(x.value)}).length,
    publishes:Array.from(document.querySelectorAll('.draft-title-input')).filter(function(x){return /发布第/.test(x.value)}).length,
    summary:document.querySelector('.plan-summary').textContent
  })`);
  result('两条短视频直接生成七项按天计划', JSON.parse(workflowPlan).count === 7 && JSON.parse(workflowPlan).edits === 2 && JSON.parse(workflowPlan).publishes === 2 && /12.5h/.test(JSON.parse(workflowPlan).summary), workflowPlan);
  const knowledgeAdvice = await evalJS(`(function(){
    var c=document.querySelector('.proposal-card:not(.is-created)');
    return JSON.stringify({
      refs:c.querySelectorAll('.advice-item').length,
      refText:c.querySelector('.advice-list').textContent,
      scores:Array.from(c.querySelectorAll('.advice-item em')).map(function(x){return x.textContent}),
      compliance:c.querySelector('.compliance-list').textContent,
      variants:Array.from(c.querySelectorAll('.variant-tab')).map(function(x){return x.textContent}),
      publishDays:(function(){
        var card=window.PWB.store.getState().chat.slice().reverse().find(function(m){return m.card&&m.card.type==='proposal'}).card;
        return card.drafts.filter(function(d){return /^publish-/.test(d.workflowId)}).map(function(d){return d.scheduledDay});
      })()
    });
  })()`);
  const ka = JSON.parse(knowledgeAdvice);
  result('计划只推荐同类型知识且最多 3 条并带分数理由',
    ka.refs > 0 && ka.refs <= 3 && /历史知识口播/.test(ka.refText) && !/剧情测评/.test(ka.refText) && ka.scores.every(function(x){return /^\d+\.\d{2}$/.test(x)}), knowledgeAdvice);
  result('计划合规提示指出子任务/清单位置与规范依据',
    /剪辑第|封面/.test(ka.compliance) && /导出并复检成片|制作封面终稿/.test(ka.compliance) && /依据：知识口播发布规范/.test(ka.compliance) && /60s|60 秒/.test(ka.compliance), ka.compliance);
  result('三种节奏均标明发布日与工时且两条发布不同日',
    ka.variants.length === 3 && ka.variants.every(function(x){return /发布：/.test(x)&&/工时 12.5h/.test(x)}) && ka.publishDays[0] !== ka.publishDays[1], knowledgeAdvice);
  await evalJS(`document.querySelector('[data-action="select-variant"][data-variant="relaxed"]').click()`);
  await waitFor(`window.PWB.store.getState().chat.slice().reverse().find(function(m){return m.card&&m.card.type==='proposal'}).card.selectedVariant==='relaxed'`, '切换到宽裕节奏');
  result('节奏方案可切换且宽裕版仍通过容量与依赖校验', await evalJS(`window.PWB.store.getState().chat.slice().reverse().find(function(m){return m.card&&m.card.type==='proposal'}).card.planOk`));
  await evalJS(`document.querySelector('[data-action="select-variant"][data-variant="standard"]').click()`);
  await waitFor(`window.PWB.store.getState().chat.slice().reverse().find(function(m){return m.card&&m.card.type==='proposal'}).card.selectedVariant==='standard'`, '切回标准节奏');
  const previewChecklist = await evalJS(`(function(){
    var d=Array.from(document.querySelectorAll('.draft')).find(function(x){return x.querySelector('.draft-title-input').value.includes('拍摄')});
    if(!d)return JSON.stringify({count:0,text:''});
    var details=d.querySelector('.draft-items');details.open=true;
    return JSON.stringify({count:details.querySelectorAll('li').length,text:details.textContent});
  })()`);
  result('计划预览展开拍摄清单且包含真实物料', JSON.parse(previewChecklist).count >= 5 && /脚本/.test(JSON.parse(previewChecklist).text) && /设备|麦克风|补光灯/.test(JSON.parse(previewChecklist).text) && /服装|妆造/.test(JSON.parse(previewChecklist).text) && /场地|背景|光线/.test(JSON.parse(previewChecklist).text), previewChecklist);
  await shot('c-1440-workflow');

  const oldTotal = await evalJS(`window.PWB.store.getState().chat.slice().reverse().find(function(m){return m.card&&m.card.type==='proposal'}).card.drafts.reduce(function(s,d){return s+d.estimate},0)`);
  await evalJS(`(function(){var x=document.querySelector('[data-draft-hours][data-index="0"]');x.value='2.5';x.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
  await waitFor(`document.querySelector('.plan-summary').textContent.includes('13h')`, '改工时后合计实时更新');
  result('单条改工时实时重算总工时', oldTotal === 12.5);
  await evalJS(`(function(){var x=document.querySelector('[data-draft-hours][data-index="0"]');x.value='2';x.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
  const movedDay = await evalJS(`(function(){
    var u=window.PWB.util,s=window.PWB.store;
    var day=s.buildWorkdays(u.nextWeekKey(),s.getConfig())[1],x=document.querySelector('[data-draft-day][data-index="1"]');
    x.value=day;x.dispatchEvent(new Event('change',{bubbles:true}));return day;
  })()`);
  const movedSummary = await evalJS(`(function(){
    var u=window.PWB.util,p=window.PWB.planner;
    var card=window.PWB.store.getState().chat.slice().reverse().find(function(m){return m.card&&m.card.type==='proposal'}).card;
    return JSON.stringify(p.summarize(card.drafts,u.nextWeekKey()));
  })()`);
  result('单条改期实时重算每日容量占用', JSON.parse(movedSummary).byDay[movedDay] === 6 && JSON.parse(movedSummary).ok, movedSummary);
  await evalJS(`(function(){var u=window.PWB.util,s=window.PWB.store,day=s.buildWorkdays(u.nextWeekKey(),s.getConfig())[0],x=document.querySelector('[data-draft-day][data-index="1"]');x.value=day;x.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
  await evalJS(`document.querySelector('.proposal-card:not(.is-created) [data-action="add-draft"]').click()`);
  await waitFor(`document.querySelectorAll('.proposal-card .draft').length === 8`, '计划卡新增一条');
  result('计划卡支持加一条', true);
  await evalJS(`document.querySelector('.draft-check input[data-draft-index="7"]').click()`);
  await waitFor(`/批准选中 7 条/.test(document.querySelector('[data-action="confirm-proposal"]').textContent)`, '取消新增条目后仍为七项');
  await evalJS(`document.querySelector('[data-action="confirm-proposal"]').click()`);
  await waitFor(`window.PWB.store.getState().tasks.length === 7`, '工作流七项确认落库');
  const workflowCreated = await evalJS(`JSON.stringify({
    count:window.PWB.store.getState().tasks.length,
    used:window.PWB.store.weekInfo(window.PWB.util.nextWeekKey()).used,
    deps:window.PWB.store.getState().tasks.every(function(t){return Array.isArray(t.dependsOn)}),
    days:window.PWB.store.getState().tasks.every(function(t){return t.weekStart===window.PWB.util.nextWeekKey()})
  })`);
  result('确认后七项按天落库且容量与依赖保留', JSON.parse(workflowCreated).used === 12.5 && JSON.parse(workflowCreated).deps && JSON.parse(workflowCreated).days, workflowCreated);

  // 三层视图：父计划折叠 → 详情清单 → 勾选留痕与父级进度
  await evalJS(`document.querySelector('.nav-item[data-route="tasks"]').click()`);
  await waitFor(`document.querySelectorAll('.parent-group').length > 0`, '父计划折叠分组出现');
  const parentSummary = await evalJS(`document.querySelector('.parent-group > summary').textContent`);
  result('父计划折叠视图显示清单完成 x/y', /清单\s*0\/30/.test(parentSummary), parentSummary);
  await evalJS(`(function(){
    var p=document.querySelector('.parent-group');p.open=true;
    var row=Array.from(p.querySelectorAll('.task-row')).find(function(x){return x.querySelector('h3').textContent.includes('拍摄')});row.click();return true;
  })()`);
  await waitFor(`document.querySelectorAll('.detail-checklist .checklist-item').length >= 5`, '详情显示拍摄清单');
  const detailParent = await evalJS(`JSON.stringify({parent:(document.querySelector('.drawer-parent')||{}).textContent||'',count:document.querySelectorAll('.detail-checklist .checklist-item').length})`);
  result('详情头显示父计划与日期及完整清单', /下周要发两条短视频/.test(JSON.parse(detailParent).parent) && JSON.parse(detailParent).count === 9, detailParent);
  const detailKnowledge = await evalJS(`JSON.stringify({
    refs:document.querySelectorAll('.drawer .advice-item').length,
    text:(document.querySelector('.drawer .knowledge-advice')||{}).textContent||''
  })`);
  result('任务详情显示参考知识、相似度与合规位置依据',
    JSON.parse(detailKnowledge).refs > 0 && JSON.parse(detailKnowledge).refs <= 3 && /依据：知识口播发布规范/.test(JSON.parse(detailKnowledge).text) && /剪辑第|封面/.test(JSON.parse(detailKnowledge).text), detailKnowledge);
  await evalJS(`document.querySelector('.detail-checklist input[data-check-item]').click()`);
  await waitFor(`document.querySelector('.detail-section .section-count') && document.querySelector('.detail-checklist .checklist-item.is-done')`, '清单勾选完成');
  await evalJS(`document.querySelector('.drawer .icon-btn[data-action="close-drawer"]').click()`);
  const parentAfterCheck = await evalJS(`document.querySelector('.parent-group > summary').textContent`);
  result('勾选后父计划进度实时变为 1/30', /清单\s*1\/30/.test(parentAfterCheck), parentAfterCheck);

  await evalJS(`document.querySelector('.nav-item[data-route="knowledge"]').click()`);
  await waitFor(`document.querySelectorAll('.knowledge-list-entry').length === 2`, '返回 wiki 目录');
  await evalJS(`(function(){
    var entry=Array.from(document.querySelectorAll('.knowledge-list-entry')).find(function(x){return /知识口播发布规范/.test(x.textContent)});entry.click();return true;
  })()`);
  await evalJS(`document.querySelector('.knowledge-detail-panel [data-action="toggle-knowledge"]').click()`);
  await waitFor(`window.PWB.knowledge.list().some(function(e){return e.title==='知识口播发布规范'&&!e.enabled})`, '停用规范');
  result('知识库条目可停用且界面即时更新', await evalJS(`!!document.querySelector('.knowledge-list-entry.is-disabled')`));
  await evalJS(`document.querySelector('[data-action="select-knowledge-folder"][data-id="folder-inbox"]').click()`);
  await evalJS(`(function(){
    var entry=Array.from(document.querySelectorAll('.knowledge-list-entry')).find(function(x){return /历史剧情测评脚本/.test(x.textContent)});entry.click();return true;
  })()`);
  await evalJS(`document.querySelector('.knowledge-detail-panel [data-action="delete-knowledge"]').click()`);
  await waitFor(`!window.PWB.knowledge.list().some(function(e){return e.title==='历史剧情测评脚本'})`, '删除知识条目');
  result('知识库条目可删除且列表即时移除', await evalJS(`!Array.from(document.querySelectorAll('.knowledge-list-entry b')).some(function(x){return x.textContent==='历史剧情测评脚本'})`));

  // D 结构化规则：可判定标记、block 阻止提交、warn 放行留痕
  await evalJS(`localStorage.clear(); true`);
  await goto(URL_BASE);
  await evalJS(`document.querySelector('.nav-item[data-route="knowledge"]').click()`);
  await evalJS(`document.querySelector('[data-action="new-knowledge"]').click()`);
  await waitFor(`!!document.getElementById('knowledge-form')`, '结构化规则编辑器');
  await evalJS(`(function(){
    var f=document.getElementById('knowledge-form');f.elements.title.value='品牌绝对化禁用词';f.elements.type.value='rule';f.elements.domain.value='video';
    f.elements.subtype.value='知识口播';f.elements.ruleKind.value='forbidden_terms';f.elements.ruleParams.value='绝对有效';f.elements.severity.value='block';f.elements.status.value='confirmed';
    f.elements.text.value='结构化品牌禁用规则';f.requestSubmit();return true;
  })()`);
  await waitFor(`window.PWB.knowledge.list().some(function(e){return e.title==='品牌绝对化禁用词'&&e.autoJudge})`, '结构化规则保存并启用自动判定');
  result('规范列表显示可自动判定标记', await evalJS(`Array.from(document.querySelectorAll('.knowledge-judge')).some(function(x){return x.textContent==='可自动判定'})`));
  await evalJS(`window.PWB.knowledge.upsert({title:'文风建议',type:'rule',domain:'video',layer:'wiki',status:'draft',text:'文风自然，像真实用户聊天，避免生硬。'})`);
  await evalJS(`document.querySelector('.nav-item[data-route="chat"]').click();document.querySelector('.nav-item[data-route="knowledge"]').click()`);
  await waitFor(`window.PWB.knowledge.list().length===2`, '仅检索条目保存');
  await evalJS(`(function(){var entry=Array.from(document.querySelectorAll('.knowledge-list-entry')).find(function(x){return /文风建议/.test(x.textContent)});entry.click();return true})()`);
  result('无法解析的自然语言明确显示仅检索', await evalJS(`Array.from(document.querySelectorAll('.knowledge-judge')).some(function(x){return x.textContent==='仅检索'})`));

  await evalJS(`(function(){
    var u=window.PWB.util,s=window.PWB.store,e=window.PWB.engine;
    var r=s.createTask(Object.assign(e.makeTempDraft('规则阻断成果',1,u.todayISO()),{domain:'video',videoType:'知识口播'}),u.currentWeekKey(),'规则浏览器测试');
    s.transition(r.task.id,'doing','开始');document.querySelector('.nav-item[data-route="tasks"]').click();return true;
  })()`);
  await waitFor(`document.querySelectorAll('.task-row').length===1`, '规则测试任务显示');
  await evalJS(`document.querySelector('.task-row').click()`);
  await waitFor(`!!document.querySelector('.drawer [data-action="submit-task"]')`, '打开规则任务详情');
  await evalJS(`document.querySelector('.drawer [data-action="submit-task"]').click()`);
  await waitFor(`!!document.getElementById('submit-form')`, '提交前规则检查弹窗');
  await evalJS(`(function(){var f=document.getElementById('submit-form');f.elements.content.value='第一段正常。\\n第二段宣称绝对有效。';f.elements.selfEval.value='已完成';f.requestSubmit();return true})()`);
  await waitFor(`!!document.querySelector('#submit-compliance .compliance-item.is-block')`, 'block 阻断提示显示');
  const blockedUi = await evalJS(`(function(){
    var t=window.PWB.store.getState().tasks[0];return JSON.stringify({status:t.status,submissions:t.submissions.length,modal:!!document.getElementById('submit-form'),text:document.getElementById('submit-compliance').textContent});
  })()`);
  result('block 在弹窗定位成果段落并阻止提交', JSON.parse(blockedUi).status === 'doing' && JSON.parse(blockedUi).submissions === 0 && JSON.parse(blockedUi).modal && /第 2 段/.test(JSON.parse(blockedUi).text) && /绝对有效/.test(JSON.parse(blockedUi).text) && /品牌绝对化禁用词/.test(JSON.parse(blockedUi).text), blockedUi);
  await shot('c-1440-rule-block');

  await evalJS(`(async function(){
    var k=window.PWB.knowledge,block=k.list().filter(function(e){return e.title==='品牌绝对化禁用词'})[0];await k.toggle(block.id,false);
    await k.upsert({title:'绝对化表达提醒',type:'rule',domain:'video',subtype:'知识口播',layer:'wiki',status:'confirmed',text:'结构化提醒',ruleKind:'forbidden_terms',ruleParams:{terms:['绝对有效']},severity:'warn'});return true;
  })()`);
  await evalJS(`document.getElementById('submit-form').requestSubmit()`);
  await waitFor(`window.PWB.store.getState().tasks[0].submissions.length===1`, 'warn 允许成果提交');
  await waitFor(`window.PWB.store.getState().tasks[0].reviews.length===1`, 'warn 审核留痕', 12000);
  const warnedUi = await evalJS(`(function(){
    var t=window.PWB.store.getState().tasks[0];return JSON.stringify({status:t.status,submission:t.submissions[0].compliance,review:t.reviews[0].compliance,drawer:(document.querySelector('.drawer .knowledge-advice')||{}).textContent||''});
  })()`);
  result('warn 放行并写入成果与审核记录且详情显示提醒', JSON.parse(warnedUi).submission.some(function(x){return x.severity==='warn'}) && JSON.parse(warnedUi).review.some(function(x){return x.severity==='warn'}) && /提醒/.test(JSON.parse(warnedUi).drawer) && /绝对化表达提醒/.test(JSON.parse(warnedUi).drawer), warnedUi);

  // E 三层知识体系：迁移 → 双资料消化 → 状态门控 → 冲突 → 审核归档 → 刷新
  await evalJS(`(function(){
    localStorage.clear();localStorage.setItem('pwb.knowledge.v1',JSON.stringify([{id:'legacy-flat',bodyKey:'body:legacy-flat',title:'旧平面资料',type:'practice',domain:'generic',preview:'旧版通用建议',enabled:true,source:{kind:'upload',label:'legacy.txt'},createdAt:'2026-01-01',updatedAt:'2026-01-01'}]));return true;
  })()`);
  await goto(URL_BASE);
  await evalJS(`document.querySelector('.nav-item[data-route="knowledge"]').click()`);
  await waitFor(`!!document.querySelector('.migration-banner')`, '旧平面知识迁移提示');
  const treeInitial = await evalJS(`JSON.stringify({
    migration:document.querySelector('.migration-banner').textContent,
    roots:Array.from(document.querySelectorAll('.folder-row')).filter(function(x){return /收件箱|AI 知识库|工作归档/.test(x.textContent)}).length,
    legacy:window.PWB.knowledge.list().find(function(e){return e.id==='legacy-flat'}).layer
  })`);
  result('旧平面数据迁移进收件箱且三层目录可见', /1 条/.test(JSON.parse(treeInitial).migration) && JSON.parse(treeInitial).roots >= 3 && JSON.parse(treeInitial).legacy === 'inbox', treeInitial);

  async function uploadText(name, text) {
    await evalJS(`(function(){var input=document.getElementById('knowledge-file'),dt=new DataTransfer();dt.items.add(new File([${JSON.stringify(text)}],${JSON.stringify(name)},{type:'text/plain'}));input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
    await waitFor(`window.PWB.knowledge.list().some(function(e){return e.title===${JSON.stringify(name.replace(/\.[^.]+$/, ''))}&&e.layer==='inbox'})`, '导入 ' + name);
  }
  await uploadText('口播规范.txt', '知识口播时长 ≤60s。\n封面必须含标题字。\n先给结论，再解释原因。');
  await uploadText('口播技巧.txt', '知识口播开头先抛问题。\n每条只表达一个核心观点。\n结尾保留行动引导。');
  result('两份原始资料进入只读收件箱', await evalJS(`window.PWB.knowledge.list().filter(function(e){return e.layer==='inbox'&&e.readOnly}).length === 3`));
  await evalJS(`(function(){var f=document.getElementById('knowledge-search-form');f.elements.query.value='知识口播';f.requestSubmit();return true})()`);
  await evalJS(`document.querySelector('[data-action="digest-current-folder"]').click()`);
  await waitFor(`window.PWB.knowledge.list().some(function(e){return e.layer==='wiki'&&e.status==='draft'&&(e.citations||[]).length===2})`, '双资料生成 wiki');
  const wikiDraft = await evalJS(`JSON.stringify(window.PWB.knowledge.list().find(function(e){return e.layer==='wiki'&&e.status==='draft'}))`);
  result('双资料生成主题 wiki，含摘要要点范围与双引用', JSON.parse(wikiDraft).summary && JSON.parse(wikiDraft).points.length >= 3 && JSON.parse(wikiDraft).scope && JSON.parse(wikiDraft).citations.length === 2, wikiDraft);
  await shot('wiki-detail');
  await evalJS(`document.querySelector('.citation-link').click()`);
  await waitFor(`!!document.getElementById('citation-fragment')`, '引用原文定位');
  const citationText = await evalJS(`document.getElementById('citation-fragment').textContent`);
  result('引用可点回原件并定位字符片段', JSON.parse(wikiDraft).citations[0].snippet === citationText, citationText);
  await shot('wiki-citation');
  await evalJS(`document.querySelector('#modal-root [data-action="close-modal"]').click()`);

  await evalJS(`document.querySelector('[data-action="wiki-status"][data-status="pending"]').click()`);
  await waitFor(`window.PWB.knowledge.list().some(function(e){return e.layer==='wiki'&&e.status==='pending'})`, 'wiki 送待确认');
  const pendingCompliance = await evalJS(`window.PWB.knowledge.submissionCompliance({title:'视频成果',domain:'video',videoType:'知识口播'},{content:'75s 成片'}).length`);
  result('待确认 wiki 不参与合规判定', pendingCompliance === 0, String(pendingCompliance));
  await evalJS(`document.querySelector('[data-action="select-knowledge-folder"][data-id="folder-inbox"]').click()`);
  await uploadText('新规范.txt', '知识口播时长 ≤75s。\n封面必须含标题字。');
  await evalJS(`document.querySelector('.knowledge-detail-panel [data-action="digest-knowledge"]').click()`);
  await waitFor(`!!document.querySelector('.conflict-card')`, '时长规范冲突待裁决');
  result('冲突列出双方值与来源且不覆盖旧条目', await evalJS(`document.querySelector('.conflict-card').textContent.includes('60s')&&document.querySelector('.conflict-card').textContent.includes('75s')&&window.PWB.knowledge.conflicts().filter(function(x){return x.status==='pending'}).length===1`));
  await shot('wiki-conflict');
  await evalJS(`document.querySelector('.conflict-card [data-choice="adopt"]').click()`);
  await waitFor(`window.PWB.knowledge.list().some(function(e){return e.layer==='wiki'&&e.status==='pending'&&e.preview.indexOf('75s')!==-1})`, '采用新规范生成待确认条目');
  await evalJS(`document.querySelector('.knowledge-detail-panel [data-action="wiki-status"][data-status="confirmed"]').click()`);
  await waitFor(`window.PWB.knowledge.list().some(function(e){return e.layer==='wiki'&&e.status==='confirmed'&&e.preview.indexOf('75s')!==-1&&e.autoJudge})`, '确认后允许判定');
  const confirmedRule = await evalJS(`JSON.stringify(window.PWB.knowledge.submissionCompliance({title:'视频成果',domain:'video',videoType:'知识口播'},{content:'75s 成片，封面标题字齐全。'}))`);
  result('裁决并确认后新规参与合规且保留来源', JSON.parse(confirmedRule).some(function(x){return x.kind==='duration_max'&&x.severity==='pass'&&x.actual===75}), confirmedRule);

  await evalJS(`(function(){
    var u=window.PWB.util,s=window.PWB.store,e=window.PWB.engine;
    var r=s.createTask(Object.assign(e.makeTempDraft('视频成果归档',1,u.todayISO()),{domain:'video',videoType:'知识口播'}),u.currentWeekKey(),'wiki 归档验收');s.transition(r.task.id,'doing','开始');
    document.querySelector('.nav-item[data-route="tasks"]').click();return true;
  })()`);
  await evalJS(`document.querySelector('.task-row').click()`);
  await evalJS(`document.querySelector('.drawer [data-action="submit-task"]').click()`);
  await waitFor(`!!document.getElementById('submit-form')`, 'wiki 成果提交');
  await evalJS(`(function(){var f=document.getElementById('submit-form');f.elements.content.value='视频成果归档 已完成产出，60s 成片，封面标题字和字幕齐全，已自查并留下可检查记录。';f.elements.selfEval.value='完成';f.requestSubmit();return true})()`);
  await waitFor(`window.PWB.store.getState().tasks[0].status==='done'`, '审核通过后自动归档', 12000);
  const archiveInfo = await evalJS(`JSON.stringify(window.PWB.knowledge.list().filter(function(e){return e.layer==='archive'}))`);
  result('审核通过自动归档到领域/子类型文件夹', JSON.parse(archiveInfo).length === 1 && /知识口播/.test(JSON.parse(archiveInfo)[0].folderId), archiveInfo);
  await evalJS(`(function(){var b=document.querySelector('.drawer [data-action="close-drawer"]');if(b)b.click();return true})()`);
  await evalJS(`document.querySelector('.nav-item[data-route="knowledge"]').click()`);
  await evalJS(`(function(){var f=document.getElementById('knowledge-search-form');f.elements.query.value='';f.requestSubmit();return true})()`);
  await evalJS(`document.querySelector('[data-action="select-knowledge-folder"][data-id="folder-archive"]').click()`);
  await shot('wiki-archive');
  const beforeDedup = await evalJS(`window.PWB.knowledge.list().filter(function(e){return e.layer==='archive'}).length`);
  await evalJS(`(async function(){var t=window.PWB.store.getState().tasks[0];await window.PWB.knowledge.archiveTask(t,t.submissions[0]);return true})()`);
  result('重复归档去重且不新增碎片条目', await evalJS(`window.PWB.knowledge.list().filter(function(e){return e.layer==='archive'}).length`) === beforeDedup);

  await goto(URL_BASE);
  await evalJS(`document.querySelector('.nav-item[data-route="knowledge"]').click();document.querySelector('[data-action="select-knowledge-folder"][data-id="folder-wiki"]').click()`);
  await waitFor(`document.querySelectorAll('.citation-link').length > 0`, '刷新后 wiki 引用仍在');
  const wikiPersisted = await evalJS(`JSON.stringify({folders:window.PWB.knowledge.folders().length,citations:document.querySelectorAll('.citation-link').length,archives:window.PWB.knowledge.list().filter(function(e){return e.layer==='archive'}).length})`);
  result('刷新后目录、归档与引用保持', JSON.parse(wikiPersisted).folders >= 5 && JSON.parse(wikiPersisted).citations > 0 && JSON.parse(wikiPersisted).archives === 1, wikiPersisted);
  await shot('wiki-1440-tree');
  await send('Emulation.setDeviceMetricsOverride', { width: 768, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  result('768 三层目录重排无横向溢出', await evalJS(`document.documentElement.scrollWidth <= window.innerWidth + 1 && getComputedStyle(document.querySelector('.knowledge-layout')).gridTemplateColumns.split(' ').length === 1`));
  await shot('wiki-768-tree');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const fileUrl = 'file:' + '//' + '/' + path.join(__dirname, '..', 'outputs', 'index.html').replace(/\\/g, '/');
  await goto(fileUrl);
  await evalJS(`document.querySelector('.nav-item[data-route="knowledge"]').click()`);
  await waitFor(`window.PWB.knowledge.folders().length >= 3 && !!document.querySelector('.knowledge-layout')`, 'file:// 三层知识目录');
  result('file:// 双击打开后目录与本地知识层可用', await evalJS(`window.PWB.knowledge.folders().filter(function(f){return !f.parentId}).length === 3`));

  /* P2：file:// 设置授权、提交落盘、路径展示与真实再导出 */
  const downloadDir = path.join(SHOT_DIR, 'downloads');
  fs.mkdirSync(downloadDir, { recursive: true });
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir });
  await evalJS(`(function(){
    class MockDirectory {
      constructor(name){this.name=name;this.kind='directory';this.children={}}
      async queryPermission(){return 'granted'}
      async getDirectoryHandle(segment,options){
        if(!this.children[segment]){
          if(!options||!options.create){var e=new Error('目录不存在');e.name='NotFoundError';throw e}
          this.children[segment]=new MockDirectory(segment);
        }
        return this.children[segment];
      }
      async getFileHandle(name,options){
        if(!this.children[name]){
          if(!options||!options.create){var e=new Error('文件不存在');e.name='NotFoundError';throw e}
          var data={name:name,writes:[],closed:false};
          this.children[name]={name:name,kind:'file',data:data,createWritable:async function(){return {write:async function(blob){data.writes.push(blob)},close:async function(){data.closed=true}}}};
        }
        return this.children[name];
      }
    }
    window.__pwbTestRoot=new MockDirectory('工作台');
    window.showDirectoryPicker=async function(){return window.__pwbTestRoot};
    document.querySelector('[data-action="settings"]').click();return true;
  })()`);
  await waitFor(`!!document.getElementById('directory-status')`, 'file:// 附件目录设置');
  await evalJS(`document.querySelector('[data-action="authorize-directory"]').click()`);
  await waitFor(`window.PWB.attachments.status().authorized && document.getElementById('directory-status').textContent.includes('工作台')`, '目录授权状态');
  result('file:// 设置页可授权工作台根目录并显示状态', await evalJS(`window.PWB.attachments.status().protocol==='file:'&&document.getElementById('directory-status').textContent.includes('已授权：工作台')`));
  await shot('p2-file-settings');
  await evalJS(`(function(){
    var u=window.PWB.util,s=window.PWB.store,e=window.PWB.engine;
    var r=s.createTask(Object.assign(e.makeTempDraft('附件落盘 验收',1,u.todayISO()),{parentTitle:'中文 计划/品牌'}),u.currentWeekKey(),'附件验收');
    window.__pwbAttachmentTaskId=r.task.id;s.transition(r.task.id,'doing','开始');
    document.querySelector('.nav-item[data-route="tasks"]').click();return true;
  })()`);
  await evalJS(`(function(){var row=Array.from(document.querySelectorAll('.task-row')).find(function(x){return x.textContent.includes('附件落盘 验收')});row.click();return true})()`);
  await evalJS(`document.querySelector('.drawer [data-action="submit-task"]').click()`);
  await waitFor(`!!document.getElementById('submit-form')`, '附件成果提交');
  await evalJS(`(function(){
    var f=document.getElementById('submit-form'),t=window.PWB.store.getTask(window.__pwbAttachmentTaskId);
    f.elements.content.value=t.criteria.map(function(c){return c.text+'：已完成，'+(c.keywords||[]).join('、')+'，证据齐全。'}).join('\\n');
    f.elements.selfEval.value='附件与成果均已完成';
    f.querySelectorAll('input[name="criteria"]').forEach(function(x){x.checked=true});
    var dt=new DataTransfer();dt.items.add(new File(['附件落盘内容'],'成果 终稿.txt',{type:'text/plain'}));f.elements.files.files=dt.files;
    f.requestSubmit();return true;
  })()`);
  await waitFor(`(function(){var t=window.PWB.store.getTask(window.__pwbAttachmentTaskId);return t.submissions.length&&t.submissions[0].attachments&&t.submissions[0].attachments.length===1})()`, '附件写入并记录路径');
  const attachmentRecord = await evalJS(`JSON.stringify(window.PWB.store.getTask(window.__pwbAttachmentTaskId).submissions[0].attachments[0])`);
  const attachment = JSON.parse(attachmentRecord);
  result('提交附件按年周/父计划/任务落盘并记录真实相对路径', attachment.mode === 'fsa' && attachment.path.indexOf('工作台/') === 0 && attachment.relativePath.includes('/中文 计划_品牌/附件落盘 验收/') && attachment.name.endsWith('成果 终稿.txt'), attachmentRecord);
  await waitFor(`!!document.querySelector('.drawer .attachment-path')`, '详情附件路径按钮');
  result('任务详情可点击显示附件完整路径', await evalJS(`document.querySelector('.drawer .attachment-path').textContent.includes('工作台/')`));
  await shot('p2-1440-attachment');
  await evalJS(`document.querySelector('.drawer .attachment-path').click()`);
  let downloaded = false;
  for (let i = 0; i < 50; i++) {
    if (fs.existsSync(path.join(downloadDir, attachment.name))) { downloaded = true; break; }
    await sleep(100);
  }
  result('点击路径可从本机备份真实再导出', downloaded && fs.readFileSync(path.join(downloadDir, attachment.name), 'utf8') === '附件落盘内容', attachment.name);
  await send('Emulation.setDeviceMetricsOverride', { width: 768, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  result('768 附件路径与详情无页面横向溢出', await evalJS(`document.documentElement.scrollWidth <= innerWidth + 1`));
  await shot('p2-768-attachment');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  /* 实时计时：设置、超时弹窗、snooze、顺延、校准与 768 */
  await evalJS(`(function(){
    var s=window.PWB.store,e=window.PWB.engine,u=window.PWB.util;s.reset();
    var r=s.createTask(e.makeTempDraft('超时提醒验收',1,u.todayISO()),u.currentWeekKey(),'计时 UI 验收');
    window.__timingTaskId=r.task.id;s.transition(r.task.id,'doing','开始');
    s.startTiming(r.task.id,new Date(Date.now()-75*60000).toISOString());
    document.querySelector('[data-action="settings"]').click();return true;
  })()`);
  await waitFor(`!!document.getElementById('settings-form')`, '计时设置弹窗');
  const timingSettings = await evalJS(`JSON.stringify({start:document.getElementById('settings-form').elements.workStart.value,end:document.getElementById('settings-form').elements.workEnd.value,overtime:document.getElementById('settings-form').elements.overtimeUntil.value,early:document.getElementById('settings-form').elements.reminderEarlyPct.value,snooze:document.getElementById('settings-form').elements.snoozeMinutes.value})`);
  result('设置包含工作时段与提醒默认值', JSON.parse(timingSettings).start === '09:00' && JSON.parse(timingSettings).end === '18:00' && JSON.parse(timingSettings).overtime === '21:00' && JSON.parse(timingSettings).early === '80' && JSON.parse(timingSettings).snooze === '15', timingSettings);
  await shot('timing-settings');
  await evalJS(`document.querySelector('.nav-item[data-route="tasks"]').click()`);
  const timingReadout = await evalJS(`document.querySelector('.task-row .timing-meta').textContent`);
  result('任务行显示计时状态与实际/计划耗时', /计时中/.test(timingReadout) && /已用/.test(timingReadout) && /计划 1h/.test(timingReadout), timingReadout);
  await evalJS(`document.querySelector('.task-row').click()`);
  result('详情工时区块显示开始、实际和偏差', await evalJS(`document.querySelector('.timing-detail').textContent.includes('开始')&&document.querySelector('.timing-detail').textContent.includes('实际 / 计划')&&document.querySelector('.timing-detail').textContent.includes('估时偏差')`));
  await evalJS(`(function(){document.querySelector('.drawer [data-action="close-drawer"]').click();window.PWB.store.updateSettings({workStart:'00:00',workEnd:'23:00',overtimeUntil:'23:59'});document.dispatchEvent(new Event('visibilitychange'));return true})()`);
  await sleep(200);
  result('100% 主提醒弹窗真实出现且提供三种选择', await evalJS(`!!document.getElementById('timing-reminder')&&!!document.querySelector('[data-action="timing-complete"]')&&!!document.querySelector('[data-action="timing-extend-open"]')&&!!document.querySelector('[data-action="timing-snooze"]')`));
  await shot('timing-1440-reminder');
  await send('Emulation.setDeviceMetricsOverride', { width: 768, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(150);
  result('768 超时弹窗无横向溢出', await evalJS(`document.documentElement.scrollWidth <= innerWidth + 1`));
  await shot('timing-768-reminder');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await evalJS(`document.querySelector('[data-action="timing-snooze"]').click()`);
  result('稍后提醒写入次数和下次提醒时间', await evalJS(`window.PWB.store.getTask(window.__timingTaskId).snoozeCount===1&&!!window.PWB.store.getTask(window.__timingTaskId).nextReminderAt`));
  await evalJS(`(function(){var s=window.PWB.store;s.updateTask(window.__timingTaskId,{nextReminderAt:null,reminderStage:'snooze'});document.dispatchEvent(new Event('visibilitychange'));return true})()`);
  await sleep(150);
  result('snooze 到点后主提醒可再次出现', await evalJS(`!!document.getElementById('timing-reminder')`));
  await evalJS(`document.querySelector('[data-action="timing-extend-open"]').click();document.querySelector('[data-action="timing-extend"][data-minutes="30"]').click()`);
  result('未完成可加 30 分钟并写回计划工时', await evalJS(`window.PWB.store.getTask(window.__timingTaskId).estimate===1.5&&window.PWB.store.getTask(window.__timingTaskId).history.some(function(h){return /计时加长/.test(h.note)})`));
  await evalJS(`(function(){
    var s=window.PWB.store,t=s.getTask(window.__timingTaskId),r=s.submitTask(t.id,{content:'已完成全部产出并留下可检查证据，完成、可用、来源、结论齐全。',selfEval:'完成',checkedCriteria:[],link:'',files:[]});
    s.recordReview(t.id,{verdict:'pass',mode:'local',reason:'通过',results:[],score:{passed:1,total:1}});return true;
  })()`);
  result('审核通过后详情展示同类估时偏差', await evalJS(`document.querySelector('.timing-calibration')&&document.querySelector('.timing-calibration').textContent.includes('这类任务')`));

  await evalJS(`(function(){
    var s=window.PWB.store,e=window.PWB.engine,u=window.PWB.util;s.reset();s.updateSettings({workStart:'00:00',workEnd:'23:00',overtimeUntil:'23:59'});
    var wk=u.nextWeekKey(),days=s.buildWorkdays(wk,s.getConfig()),p={parentId:'timing-ui-plan',parentTitle:'超时顺延计划',domain:'generic'};
    function d(title,hours,day,extra){return Object.assign(e.makeTempDraft(title,hours,day),extra||{})}
    var r=s.createTasks([d('占位',1,days[0],p),d('前置',10,days[0],Object.assign({workflowId:'a'},p)),d('后续一',2,days[1],Object.assign({workflowId:'b',dependsOn:['a']},p)),d('后续二',2,days[2],Object.assign({workflowId:'c',dependsOn:['b']},p))],wk,'超时顺延 UI');
    var t=r.tasks.find(function(x){return x.workflowId==='a'});window.__cascadeTaskId=t.id;s.transition(t.id,'doing','开始');s.startTiming(t.id,new Date(Date.now()-11*3600000).toISOString());
    document.dispatchEvent(new Event('visibilitychange'));return true;
  })()`);
  await sleep(150);
  result('超时任务可通过弹窗进入加长流程', await evalJS(`!!document.getElementById('timing-reminder')`));
  await evalJS(`document.querySelector('[data-action="timing-extend-open"]').click();document.querySelector('[data-action="timing-extend"][data-minutes="60"]').click()`);
  const cascadeUi = await evalJS(`(function(){var s=window.PWB.store,t=s.getTask(window.__cascadeTaskId),all=s.getState().tasks.filter(function(x){return x.parentId==='timing-ui-plan'&&['a','b','c'].indexOf(x.workflowId)!==-1});return JSON.stringify({estimate:t.estimate,days:all.map(function(x){return x.scheduledDay}),history:all.every(function(x){return x.history.some(function(h){return /计时加长|自动顺延/.test(h.note)})}),over:s.getState().tasks.some(function(x){return s.dayInfo(x.scheduledDay,x.weekStart).used>11})})})()`);
  result('加长后后续任务自动顺延且不超单日容量', JSON.parse(cascadeUi).estimate === 11 && JSON.parse(cascadeUi).history && !JSON.parse(cascadeUi).over, cascadeUi);
  await evalJS(`(function(){var b=document.querySelector('.drawer [data-action="close-drawer"]');if(b)b.click();var wk=window.PWB.util.nextWeekKey(),tab=document.querySelector('[data-plan-week="'+wk+'"]');if(tab)tab.click();document.querySelectorAll('.parent-group').forEach(function(x){x.open=true});return true})()`);
  await shot('timing-1440-cascade');

  await evalJS(`(function(){
    var s=window.PWB.store,e=window.PWB.engine,u=window.PWB.util;s.reset();s.updateSettings({workStart:'00:00',workEnd:'23:00',overtimeUntil:'23:59'});
    var wk=u.nextWeekKey(),days=s.buildWorkdays(wk,s.getConfig()),list=[];
    function d(title,hours,day,extra){return Object.assign(e.makeTempDraft(title,hours,day),extra||{})}
    list.push(d('满周目标',10,days[0],{workflowId:'full-a',parentId:'full-ui',parentTitle:'满周'}));list.push(d('占位',1,days[0],{parentId:'full-ui',parentTitle:'满周'}));
    for(var i=1;i<6;i++)list.push(d('满日 '+i,11,days[i],{parentId:'full-ui',parentTitle:'满周'}));
    var r=s.createTasks(list,wk,'超时回滚 UI'),t=r.tasks[0];window.__overflowTaskId=t.id;s.transition(t.id,'doing','开始');s.startTiming(t.id,new Date(Date.now()-11*3600000).toISOString());document.dispatchEvent(new Event('visibilitychange'));return true;
  })()`);
  await sleep(150);
  await evalJS(`document.querySelector('[data-action="timing-extend-open"]').click();document.querySelector('[data-action="timing-extend"][data-minutes="60"]').click()`);
  result('顺延超配时显示取舍卡片且整次回滚', await evalJS(`!!document.querySelector('.timing-overflow-card')&&window.PWB.store.getTask(window.__overflowTaskId).estimate===10`));
  await shot('timing-overflow-card');
  await evalJS(`window.PWB.store.reset();true`);

  /* 短计划也必须撑满右栏，不能只在顶部漂浮一张小卡 */
  await evalJS(`(function(){
    var s=window.PWB.store,e=window.PWB.engine,u=window.PWB.util,b=document.querySelector('.drawer [data-action="close-drawer"]');if(b)b.click();s.clearChat();
    var d=e.breakdown('写一份周报',{}).drafts[0];d.scheduledDay=u.todayISO();
    s.addChat({role:'assistant',text:'短计划留白验收',engineLabel:'本地引擎',card:{type:'proposal',drafts:[d],parentTitle:'短计划',subject:'短计划',domain:'longform',variants:[],selectedVariant:'standard',references:[],compliance:[],weekKey:u.currentWeekKey(),planOk:true,status:'created',createdCount:1,total:d.estimate}});
    document.querySelector('.nav-item[data-route="chat"]').click();return true;
  })()`);
  await waitFor(`document.querySelectorAll('#plan-log .proposal-card').length===1`, '短计划渲染');
  const shortPlanGap = await evalJS(`(function(){
    var shell=document.querySelector('.chat-shell').getBoundingClientRect(),p=document.querySelector('.plan-panel').getBoundingClientRect(),c=document.querySelector('#plan-log .proposal-card'),r=c.getBoundingClientRect(),blocks=Array.from(c.children).filter(function(x){return x.getBoundingClientRect().height>0}).map(function(x){return x.getBoundingClientRect()}).sort(function(a,b){return a.top-b.top}),gaps=[],cursor=r.top;
    blocks.forEach(function(b){gaps.push(Math.max(0,b.top-cursor));cursor=Math.max(cursor,b.bottom)});gaps.push(Math.max(0,shell.bottom-r.bottom));
    return JSON.stringify({shell:Math.round(shell.height),panel:Math.round(p.height),card:Math.round(r.height),tail:Math.max(0,Math.round(shell.bottom-r.bottom)),largestGap:Math.round(Math.max.apply(null,gaps))});
  })()`);
  result('短计划卡片自然撑满且右栏无超过 120px 连续空白带', JSON.parse(shortPlanGap).tail <= 120 && JSON.parse(shortPlanGap).largestGap <= 120, shortPlanGap);
  await shot('c-layout-short-plan');

  /* 多轮拆解：右侧仅当前一份，旧拆解进入历史回执并可展开 */
  await evalJS(`(function(){
    var s=window.PWB.store,old=s.getState().chat.filter(function(m){return m.card&&m.card.type==='proposal'}).pop(),card=JSON.parse(JSON.stringify(old.card));
    window.__historyOldId=old.id;card.subject='当前拆解验收';card.status='pending';
    s.addChat({role:'user',text:'再拆解一项新的工作'});
    var latest=s.addChat({role:'assistant',text:'新的拆解已生成，上一份已转入历史。',engineLabel:'本地引擎',card:card});window.__historyLatestId=latest.id;window.__historyChatCount=s.getState().chat.length;window.scrollTo(0,0);return true;
  })()`);
  await sleep(150);
  const historyDefault = await evalJS(`(function(){var panel=document.getElementById('plan-log'),histories=Array.from(document.querySelectorAll('#chat-log .history-plan')),current=panel.querySelector(':scope > .msg');return JSON.stringify({currentCount:panel.querySelectorAll('.proposal-card').length,currentId:current&&current.getAttribute('data-msg-id'),expectedId:window.__historyLatestId,historyCount:histories.length,historyOpen:histories.filter(function(x){return x.open}).length,dataPreserved:window.PWB.store.getState().chat.length===window.__historyChatCount&&!!window.PWB.store.getState().chat.find(function(x){return x.id===window.__historyOldId})})})()`);
  result('默认只渲染一份当前拆解，旧拆解折叠为历史回执', JSON.parse(historyDefault).currentCount === 1 && JSON.parse(historyDefault).currentId === JSON.parse(historyDefault).expectedId && JSON.parse(historyDefault).historyCount === 1 && JSON.parse(historyDefault).historyOpen === 0 && JSON.parse(historyDefault).dataPreserved, historyDefault);
  await assertPlanSurfaceAndAvatars('多轮历史拆解');
  await auditPanelSurfaces('多轮历史拆解');
  await shot('page-1440-chat-history');
  await send('Emulation.setDeviceMetricsOverride', { width: 768, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  await assertPlanSurfaceAndAvatars('768 多轮历史拆解');
  await shot('page-768-chat-history');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  const historyOpen = await evalJS(`(function(){var details=document.querySelector('#chat-log .history-plan');if(!details)return JSON.stringify({ok:false});details.querySelector('summary').click();details.scrollIntoView({block:'nearest'});var card=details.querySelector('.proposal-card'),r=card.getBoundingClientRect(),panel=document.getElementById('plan-log'),current=panel.querySelector(':scope > .msg');return JSON.stringify({ok:details.open&&r.height>0&&current.getAttribute('data-msg-id')===window.__historyLatestId&&window.PWB.store.getState().chat.length===window.__historyChatCount,open:details.open,height:r.height,currentCount:panel.querySelectorAll('.proposal-card').length})})()`);
  result('历史拆解可展开回看且不复制到当前面板、不删除数据', JSON.parse(historyOpen).ok && JSON.parse(historyOpen).currentCount === 1, historyOpen);
  await shot('page-1440-history-open');

  /* ============================================================ */
  /* 结论                                                          */
  /* ============================================================ */
  console.log('面板底色覆盖：' + panelAuditPages + ' 个视图状态，' + panelAuditUnique + ' 个面板，' + panelAuditChecks + ' 次主题/强度检查');
  console.log('玻璃最低文字对比度：' + JSON.stringify(glassContrastMin));
  console.log('可见按钮与操作分布：' + JSON.stringify(glassButtonStats));
  result('全站可见按钮均已分类且文字不换行、不裁剪', glassUnclassified.size === 0 && glassNowrapIssues.length === 0, JSON.stringify({ unclassified: Array.from(glassUnclassified).slice(0, 8), nowrap: glassNowrapIssues.slice(0, 8) }));
  const uniqueJsErrors = jsErrors.filter((v, i, a) => a.indexOf(v) === i);
  console.log('\nJS 异常：' + (uniqueJsErrors.length ? uniqueJsErrors.join(' || ') : '无'));
  console.log('console.error：' + (consoleErrors.length ? consoleErrors.join(' || ') : '无'));
  result('页面无 JS 报错', uniqueJsErrors.length === 0 && consoleErrors.length === 0,
    uniqueJsErrors.concat(consoleErrors).join(' | ') || '0 error');

  ws.close();
  chrome.kill();
  console.log('\n截图目录：' + SHOT_DIR);
}

main().catch(async (e) => {
  console.error('验证脚本异常：' + e.message);
  console.log('已捕获 JS 异常：' + (jsErrors.length ? jsErrors.join(' || ') : '无'));
  try { fs.writeFileSync(path.join(SHOT_DIR, 'error.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } catch (_) {}
  process.exitCode = 1;
  process.exit();
});
