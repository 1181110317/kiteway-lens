'use strict';
const lensLocale=require('./ui/locale.js');
const protocols=require('./ui/protocols.js');
const reasoning=require('./ui/reasoning.js');
const {agentRecord}=require('./kiteway/agents.cjs');
const {scopeChoices,programNames,normalizeScope,excluded,inScope}=require('./scope.cjs');
const sites = [
  ['gpt','ChatGPT','https://chatgpt.com/','openai'],
  ['deepseek','DeepSeek','https://chat.deepseek.com/','deepseek-color'],
  ['yuanbao','腾讯元宝','https://yuanbao.tencent.com/chat/','yuanbao'],
  ['gemini','Gemini','https://gemini.google.com/app','gemini-color'],
  ['claude','Claude','https://claude.ai/new','claude-color'],
  ['kimi','Kimi','https://www.kimi.com/','kimi-color'],
  ['qwen','通义千问','https://www.qianwen.com/','qwen-color'],
].map(([id,name,home,logo])=>({id,name,home,logo,kind:'web'}));

const actions = [
  {id:'translate',name:'翻译',icon:'languages',prompt:'请把以下文字翻译为{语言}，保留段落结构、专业术语和原意。'},
  {id:'ask',name:'提问',icon:'message-circle-question-mark',prompt:'请回答下面的问题。如果原文是词语或陈述，请解释其含义。'},
  {id:'summary',name:'总结',icon:'text-align-start',prompt:'请提炼这段文字的核心结论和关键依据。'},
  {id:'explain',name:'解释',icon:'book-open',prompt:'解释下面的话。'},
  {id:'rewrite',name:'润色',icon:'pen-line',prompt:'请润色以下文字，保留原意和事实。'},
  {id:'todo',name:'提取待办',icon:'list-checks',prompt:'请从原文提取可执行的待办事项，列出已提及的负责人、时间和依赖。缺失的信息不要猜测。'},
  {id:'direct',name:'直接提问',icon:'send-horizontal',prompt:''},
  {id:'custom',name:'自定义',icon:'wand-sparkles',prompt:'请从以下文字整理出值得继续研究的三个问题，并给出简要回答。'},
];
const actionIds=actions.map(a=>a.id);
function actionOrder(value){
  // Preserve saved positions when a future release adds or retires a tool.
  const known=Array.isArray(value)?value.filter(id=>actionIds.includes(id)):[];
  return [...new Set([...known,...actionIds])];
}
const actionConfig=require('./ui/actions.js');
const {languages}=actionConfig;
const hotkeys = ['CommandOrControl+Shift+Space','Alt+Shift+Q','Alt+Space','CommandOrControl+Shift+L',''];
const defaultSettings = {
  enabled:false, fallback:false, browserFallback:false, min:1, blocked:'', scope:['all'],scopeApps:'',duration:10, shortcut:hotkeys[0],
  theme:'system',size:15, primary:'deepseek',compare:['deepseek','gpt'],webMode:'new',
  recentMode:'session',clearOnClose:false,
  locale:'zh-CN',language:'auto', actionOptions:{}, review:false, labels:true, sites:{}, customSites:[], prompts:{}, promptTitles:{}, apis:[],agents:[],
};
const maxSelection = 24000;
const maxPrompt = 30000;
function clean(s,n=128){return typeof s==='string'?s.trim().slice(0,n):'';}
function check(ok,message){if(!ok) throw new Error(message);}
const localHost=host=>['localhost','127.0.0.1','[::1]'].includes(host);
function siteAddress(value){
  const raw=typeof value==='string'?value.trim():'';
  check(raw && raw.length<=2048 && !/[\s\\]/.test(raw),'请填写完整的聊天页面网址。');
  let url;
  try{
    const local=/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(raw);
    url=new URL(/^https?:\/\//i.test(raw)?raw:(local?'http://':'https://')+raw);
  }catch{}
  check(url && !url.username && !url.password && !url.hostname.includes('..') &&
    (url.protocol==='https:' || (url.protocol==='http:' && localHost(url.hostname))) &&
    (localHost(url.hostname) || url.hostname.includes('.') || url.hostname.startsWith('[')),
    '请填写 HTTPS 聊天网址。本机 localhost 或 127.0.0.1 可用 HTTP。');
  const keys=[...url.searchParams.keys(),...new URLSearchParams(url.hash.slice(1).split('?').at(-1)).keys()];
  check(!keys.some(k=>/^(?:(?:access|id|refresh|auth)[_-]?)?token$|^(?:api[_-]?key|code|key|password|secret|authorization|session(?:id)?)$/i.test(k)),
    '请勿保存含登录信息的链接。');
  return url.href;
}
function customSite(raw){
  const home=siteAddress(raw.home),url=new URL(home);
  const name=clean(raw.name,40)||url.host.slice(0,40);
  const loginOrigin=raw.loginOrigin?new URL(siteAddress(raw.loginOrigin)).origin:'';
  const icon=raw.icon||'';
  check(!icon || (typeof icon==='string' && icon.length<24000 && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(icon)),
    '图标无效，请重新获取。');
  return {id:raw.id,name,home,kind:'web',custom:true,loginOrigin,icon};
}
const webSites=cfg=>[...cfg.customSites,...sites];
const webZoom=[75,80,85,90,95,100,110,120];
const webModes=['new','reuse','remember'];
// Consumer Claude access requires an explicitly permitted integration.
// Match by host, so adding an alias cannot silently change that boundary.
function allowsWebSend(site){
  return !/(^|\.)(claude\.ai|claude\.com|anthropic\.com)$/i.test(new URL(site.home).hostname.replace(/\.$/,''));
}
function webModeFor(cfg,id){
  const mode=cfg.sites[id]?.mode;
  return webModes.includes(mode)?mode:cfg.webMode;
}
function webUrl(site,value) {
  const raw=clean(value,2048);
  if(!raw) return site.home;
  let u;
  try {u=new URL(raw);} catch {}
  check(u && u.origin===new URL(site.home).origin && !u.username && !u.password,
    '请使用 '+new URL(site.home).hostname+' 的完整 HTTPS 网址。');
  check(!/(?:^|[?#&])(access_token|id_token|refresh_token|api[_-]?key|code|token|password|secret)=/i.test(u.search+u.hash),
    '请勿保存含登录信息的链接。');
  return u.href;
}
function endpoint(value,protocol='openai') {
  let url;
  check(typeof protocol==='string' && Object.hasOwn(protocols.names,protocol),'请选择支持的 API 协议。');
  check(typeof value==='string' && value.length<=2048,'请检查接口地址。');
  try {url=new URL(clean(value,2048));} catch {}
  check(url && !url.username && !url.password && !/[?#]/.test(url.href)
    && (url.protocol==='https:' || (url.protocol==='http:' && localHost(url.hostname))),
    '请填写 HTTPS 接口地址，本机 localhost 或 127.0.0.1 可使用 HTTP。请勿在网址中放置凭据。');
  return protocols.base(url.href,protocol);
}
function providerRecord(raw) {
  const name=clean(raw.name,40),model=clean(raw.model,180);
  check(name,'请填写显示名称。');
  check(model,'请读取并选择模型。接口不提供列表时可展开手动指定。');
  const protocol=raw.protocol??'openai',maxTokens=Number(raw.maxTokens||0);
  check(Number.isInteger(maxTokens) && maxTokens>=0 && maxTokens<=1000000,'请填写有效的输出上限。');
  check(protocol!=='gemini'||!['.','..'].includes(model.replace(/^models\//,'')),'请检查模型 ID。');
  return {id:raw.id,name,model,protocol,effort:reasoning.validate(protocol,model,raw.effort),stream:raw.stream!==false,maxTokens,
    base:endpoint(raw.base,protocol),secret:clean(raw.secret,18000)};
}
function normalize(input={}) {
  const cfg={...defaultSettings, actionOptions:{},sites:{},customSites:[],prompts:{},promptTitles:{},apis:[],agents:[]};
  for(const key of ['enabled','fallback','labels','review','clearOnClose']) if(typeof input[key]==='boolean') cfg[key]=input[key];
  cfg.browserFallback=input.browserFallback===true&&!cfg.fallback;
  for(const [key,allowed] of Object.entries({
    locale:['zh-CN','en'],recentMode:['off','session','disk'],webMode:webModes,language:actionConfig.modes,shortcut:hotkeys,theme:['system','light','dark','mint','sand'],size:[14,15,16,18],duration:[5,10,20,0],min:[1,2,3,5,10],
  })) if(allowed.includes(input[key])) cfg[key]=input[key];
  cfg.actionOrder=actionOrder(input.actionOrder);
  cfg.blocked=clean(input.blocked,2000);
  cfg.scope=normalizeScope(input.scope);
  cfg.scopeApps=programNames(clean(input.scopeApps,4000)).join('\n');
  for(const item of (Array.isArray(input.customSites)?input.customSites:[])){
    if(/^web-[0-9a-f-]{36}$/.test(item?.id) && !cfg.customSites.some(s=>s.id===item.id)) cfg.customSites.push(customSite(item));
  }
  for(const s of webSites(cfg)) {
    const item=input.sites?.[s.id]||{};
    // Old "ready" flags and free-form model notes were never verified by a site.
    cfg.sites[s.id]={url:s.custom?s.home:webUrl(s,item.url),selectedModel:clean(item.selectedModel,100),
      zoom:webZoom.includes(item.zoom)?item.zoom:90,
      remembered:item.remembered===true,autoSend:item.autoSend===true&&allowsWebSend(s),mode:webModes.includes(item.mode)?item.mode:'default'};
  }
  for(const a of actions) {
    cfg.actionOptions[a.id]=actionConfig.options(a.id,input.actionOptions?.[a.id]);
    const title=clean(input.promptTitles?.[a.id],24).replace(/[\r\n\t]+/g,' ');
    if(title && title!==a.name)cfg.promptTitles[a.id]=title;
    const raw=input.prompts?.[a.id];
    if(typeof raw==='string'){
      // Earlier releases stored the trailing selection slot in the instruction.
      // Only strip the standalone suffix. Inline slots keep their exact position.
      const body=clean(raw,3500).replaceAll('{text}','{原文}').replaceAll('{language}','{语言}').replaceAll('〔目标语言〕','{语言}').replaceAll('〔原文〕','{原文}');
      const single=body.indexOf('{原文}')===body.lastIndexOf('{原文}');
      const prompt=single?body.replace(/(?:^|\r?\n\r?\n)\{原文\}$/,'').trimEnd():body;
      if(prompt!==a.prompt)cfg.prompts[a.id]=prompt;
    }
  }
  for(const item of (Array.isArray(input.apis)?input.apis:[])) {
    if(/^api-[0-9a-f-]{36}$/.test(item?.id) && !cfg.apis.some(a=>a.id===item.id)) cfg.apis.push(providerRecord(item));
  }
  for(const item of (Array.isArray(input.agents)?input.agents:[])){
    if(/^agent-[0-9a-f-]{36}$/.test(item?.id)&&!cfg.agents.some(a=>a.id===item.id))cfg.agents.push(agentRecord(item));
  }
  const ids=new Set([...webSites(cfg),...cfg.apis,...cfg.agents].map(p=>p.id));
  if(ids.has(input.primary)) cfg.primary=input.primary;
  const compare=Array.isArray(input.compare)?input.compare:defaultSettings.compare;
  cfg.compare=[...new Set(compare.filter(id=>ids.has(id)))].slice(0,3);
  if(cfg.compare.length<2) cfg.compare=[cfg.primary,sites.find(s=>s.id!==cfg.primary).id];
  return cfg;
}
function snapshot(cfg,webState={}) {
  const tr=key=>lensLocale.text(cfg.locale,key);
  const apis=cfg.apis.map(({secret,...api})=>({...api,hasKey:!!secret,kind:'api'}));
  const {customSites,...prefs}=cfg;
  return {...prefs,copyMode:cfg.fallback?'scope':cfg.browserFallback?'browser':'off',apis,providers:[...webSites(cfg).map(site=>({...site,name:site.custom?site.name:tr(site.name),model:'',webMode:webModeFor(cfg,site.id),
      canAutoSend:allowsWebSend(site),autoSend:cfg.sites[site.id]?.autoSend===true,
      status:'idle',...webState[site.id]})),...apis,...cfg.agents],
    actions:cfg.actionOrder.map(id=>actions.find(a=>a.id===id)).map(a=>({...a,prompt:tr(a.prompt),defaultName:tr(a.name),name:cfg.promptTitles[a.id]||tr(a.name),
      template:cfg.prompts[a.id]??tr(a.prompt),edited:!!cfg.promptTitles[a.id] || Object.hasOwn(cfg.prompts,a.id) || actionConfig.changed(a.id,cfg.actionOptions[a.id]) || (a.id==='translate' && cfg.language!=='auto')})),
    languages,hotkeys,webZoom,scopeChoices:scopeChoices.map(x=>({...x,name:tr(x.name),hint:tr(x.hint)})),maxSelection,maxPrompt};
}
function promptFor(cfg,id,text,language,overrides) {
  const a=actions.find(x=>x.id===id);
  check(a,'请选择处理方式。');
  const tr=key=>lensLocale.text(cfg.locale,key);
  let template=cfg.prompts[id]??tr(a.prompt);
  const o=actionConfig.options(id,{...cfg.actionOptions[id],...overrides});
  const mode=actionConfig.modes.includes(language)?language:cfg.language;
  const output=id==='translate'||template.includes('{语言}')?
    tr(actionConfig.target(text,mode,id==='translate'?o:cfg.actionOptions.translate)):'';
  const custom=Object.hasOwn(cfg.prompts,id)||id==='direct'||id==='custom';
  let rules=actionConfig.instructions(id,o,custom,cfg.locale);
  if(id==='translate'&&!template.includes('{语言}'))rules=tr('请将原文翻译为')+output+(cfg.locale==='en'?'. ':'。')+rules;
  if(rules){
    if(template.includes('{原文}'))template=rules+'\n'+template;
    else template=[template,rules].filter(Boolean).join('\n');
  }
  if(!template)return text;
  if(!template.includes('{原文}')) template+='\n\n{原文}';
  return template.replace(/\{(原文|语言)\}/g,(_,key)=>key==='原文'?text:output);
}
function selectText(data,cfg) {
  const text=typeof data?.text==='string'?data.text.trim():'';
  if(!text || text.length<cfg.min || text.length>maxSelection || !inScope(data?.programName,cfg)) return '';
  return text;
}
function place(point,area,width,height,gap=14) {
  const w=Math.min(width,area.width),h=Math.min(height,area.height);
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(Math.round(n),hi));
  let y=point.y+gap;
  if(y+h>area.y+area.height && point.y-h-gap>=area.y) y=point.y-h-gap;
  return {x:clamp(point.x-w/2,area.x,area.x+area.width-w),y:clamp(y,area.y,area.y+area.height-h),width:w,height:h};
}
function toolbarBounds(point,area,{w,h,railWidth,railHeight},above,browser=false){
  const rail=place(point,area,Math.ceil(railWidth),Math.ceil(railHeight),10);
  // Browsers commonly put a translate/copy bubble just below the endpoint.
  if(browser){
    const top=point.y-rail.height-24;
    rail.y=Math.round(top>=area.y?top:Math.min(point.y+40,area.y+area.height-rail.height));
  }
  const width=Math.min(area.width,540,Math.ceil(w)),height=Math.min(area.height,600,Math.ceil(h));
  const x=rail.x+rail.width-width;
  const y=above?rail.y+rail.height-height:rail.y;
  return {x:Math.max(area.x,Math.min(x,area.x+area.width-width)),
    y:Math.max(area.y,Math.min(y,area.y+area.height-height)),width,height};
}
// Place the menu against its trigger, on the side away from the selection
// when possible. The rail is already positioned and must never move.
function menuSpace(rail,area){
  const above=Math.max(0,rail.y-area.y-5);
  const below=Math.max(0,area.y+area.height-rail.y-rail.height-5);
  return {above,below,maxHeight:Math.min(458,Math.max(above,below)),maxWidth:Math.min(320,area.width)};
}
function menuBounds(rail,area,anchor,size,preferAbove){
  const {above,below,maxWidth,maxHeight}=menuSpace(rail,area);
  const width=Math.min(maxWidth,Math.ceil(size.width));
  const height=Math.min(maxHeight,Math.ceil(size.height));
  const up=preferAbove?above>=height:below<height;
  const x=Math.round(rail.x+Math.min(anchor,rail.width)-width);
  return {x:Math.max(area.x,Math.min(x,area.x+area.width-width)),
    y:up?rail.y-height-5:rail.y+rail.height+5,width,height};
}
// Round the native surface on Windows without a transparent compositor.
function toolbarShape(parts){
  if(!Array.isArray(parts)||!parts.length||parts.length>2)return [];
  const shape=[];
  for(const rect of parts){
    if(!rect||![rect.x,rect.y,rect.width,rect.height].every(Number.isFinite)||
       rect.width<24||rect.height<24||rect.width>600||rect.height>600||
       rect.x<0||rect.y<0||rect.x>600||rect.y>600)return [];
    const x=Math.round(rect.x),y=Math.round(rect.y);
    const width=Math.round(rect.width),height=Math.round(rect.height),radius=11;
    shape.push({x,y:y+radius,width,height:height-2*radius});
    for(let dy=0;dy<radius;dy++){
      const inset=Math.round(radius-Math.sqrt(radius**2-(radius-dy-0.5)**2));
      for(const row of [y+dy,y+height-1-dy])shape.push({x:x+inset,y:row,width:width-2*inset,height:1});
    }
  }
  return shape;
}
module.exports={actions,sites,webSites,webModeFor,allowsWebSend,siteAddress,customSite,normalize,snapshot,promptFor,endpoint,providerRecord,excluded,selectText,place,toolbarBounds,toolbarShape,menuSpace,menuBounds,clean,check,maxPrompt,maxSelection};
