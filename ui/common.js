'use strict';
const $=selector=>document.querySelector(selector);
const $$=selector=>Array.from(document.querySelectorAll(selector));
const call=(name,data)=>window.lens.call(name,data);
let prefs;
const tr=key=>lensLocale.text(prefs?.locale,key);
const originalTitle=document.title;
const provider=id=>prefs.providers.find(p=>p.id===id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=(key,size=17)=>`<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round">${glyphs[key]||''}</svg>`;
const logo=(p,size=20)=>{
  if(p.custom)return p.icon?`<img class="logo" src="${esc(p.icon)}" width="${size}" height="${size}" alt="">`:
    `<span class="api-ico">${icon('globe',size)}</span>`;
  if(p.logo==='yuanbao') return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24"><path fill="#08b382" d="M3 5q.6-2 3-2h12q3 0 3 3v10q0 3-3 3h-4l-5 3v-3H6q-3 0-3-3Z"/><path d="M7 8.5h10m-9 6 3-3 2 2 3-3" stroke="white" stroke-linecap="round" stroke-width="2" fill="none"/></svg>`;
  if(!p.logo) return `<span class="api-ico">${icon(p.kind==='agent'?'bot':'plug-zap',size)}</span>`;
  return `<img class="logo ${p.logo}" src="../assets/${p.logo}.svg" width="${size}" height="${size}" alt="">`;
};
const btn=(id,glyph,title,kind='')=>`<button type="button" class="ib ${kind}" data-do="${id}" aria-label="${esc(title)}" title="${esc(title)}">${icon(glyph)}</button>`;
const checked=x=>x?'checked':'';
const actionLabel=a=>`<span class="clip action-label">${esc(a.name)}</span>`;
const types={
  web:{get name(){return tr('网页模型')},get short(){return tr('网页')},icon:'globe',get caption(){return tr('在官网对话')}},
  api:{get name(){return tr('API 模型')},short:'API',icon:'plug-zap',get caption(){return tr('通过接口回答')}},
  agent:{name:'Agent',short:'Agent',icon:'bot',get caption(){return tr('通过本机程序回答')}}
};
function providerGroups(list,active){
  const order=Object.keys(types).sort((a,b)=>Number(b===active)-Number(a===active));
  return order.map(kind=>({kind,rows:list.filter(p=>p.kind===kind)})).filter(group=>group.rows.length);
}
function typeTag(kind){
  return `<small class="kind-badge kind-${kind}">${types[kind].short}</small>`;
}
function identity(p){
  if(p?.kind!=='web')return null;
  const info=p.account;
  const name=info?.name||'';
  if(info?.state==='signed')return {state:'signed',short:name||tr('已登录'),label:name?`${tr("已登录 ·")} `+name:tr('已登录'),action:tr('账号')};
  if(info?.state==='last')return {state:'last',short:name?`${tr("上次 ·")} `+name:tr('上次已登录'),label:name?`${tr("上次 ·")} `+name:tr('上次已登录，待确认'),action:tr('查看')};
  if(info?.state==='guest')return {state:'guest',short:'',label:tr('未登录'),action:tr('登录')};
  if(p.accountOpen)return {state:'checking',short:'',label:p.id==='deepseek'?tr('请展开官网侧栏'):tr('请在官网确认账号'),action:tr('查看')};
  if(p.status==='failed')return {state:'failed',short:'',label:tr('打开失败'),action:tr('重试')};
  if(prefs.sites?.[p.id]?.remembered||p.status==='open')return {state:'unknown',short:'',label:tr('账号待确认'),action:tr('查看')};
  return {state:'idle',short:'',label:new URL(p.home).host,action:tr('登录')};
}
function applyTheme(state) {
  prefs=state;
  document.documentElement.lang=state.locale||'zh-CN';
  document.title=tr(originalTitle);
  const attrs=document.documentElement.dataset;
  const theme=state.theme==='system'?(scheme.matches?'dark':'light'):state.theme;
  if(attrs.theme!==theme) attrs.theme=theme;
  if(attrs.size!==String(state.size)) attrs.size=state.size;
}
// Parse new markup off-screen. Keys distinguish sibling controls and messages
// so an inserted row doesn't take the place of the user's focused control.
function nodeKey(node){
  if(node.nodeType!==1)return node.nodeName;
  return node.localName+':'+(node.id||node.dataset.key||node.dataset.do||node.dataset.pref||node.dataset.webStatus||'');
}
function syncNode(node,next){
  if(node.isEqualNode(next))return;
  if(node.nodeType!==1){node.nodeValue=next.nodeValue;return;}
  for(const name of node.getAttributeNames()){
    if(!next.hasAttribute(name))node.removeAttribute(name);
  }
  for(const {name,value} of next.attributes){
    if(node.getAttribute(name)!==value)node.setAttribute(name,value);
  }
  // Text fields own their live value and composition. Clear them explicitly on send.
  if(node.localName==='textarea')return;
  syncChildren(node,next);
  if(node.localName==='input' && node.type==='checkbox')node.checked=node.defaultChecked;
  if(node.localName==='select'){
    const option=node.querySelector('option[selected]');
    if(option && node.value!==option.value)node.value=option.value;
  }
}
function syncChildren(parent,source){
  const groups=new Map();
  for(const child of parent.childNodes){
    const key=nodeKey(child);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(child);
  }
  const pairs=Array.from(source.childNodes,next=>[groups.get(nodeKey(next))?.shift(),next]);
  for(const unused of groups.values())for(const child of unused)child.remove();
  let at=parent.firstChild;
  for(const [child,next] of pairs){
    if(!child){parent.insertBefore(next,at);continue;}
    if(child!==at)parent.moveBefore(child,at);
    syncNode(child,next);
    at=child.nextSibling;
  }
}
function markup(html){
  const template=document.createElement('template');
  template.innerHTML=html.trim();
  return template.content;
}
function syncMarkup(parent,html){
  syncChildren(parent,markup(html));
}
function setText(el,text){
  if(el.textContent!==text)el.textContent=text;
}
const scheme=matchMedia('(prefers-color-scheme: dark)');
scheme.addEventListener('change',()=>{if(prefs) applyTheme(prefs);});
function shortcutText(s) {
  return s.replace('CommandOrControl',prefs.platform==='darwin'?'⌘':'Ctrl').replace('Space',tr('空格')).replaceAll('+',' + ');
}
let toastTimer;
function note(text){
  clearTimeout(toastTimer);
  const toast=$('#toast');
  toast.textContent=text;toast.hidden=false;
  toastTimer=setTimeout(()=>toast.hidden=true,3200);
}
function errorNote(e){ note(e.message||tr('操作失败，请重试。')); }
function onClick(handler) {
  document.addEventListener('click',event=>{
    const b=event.target.closest('button[data-do]');
    if(!b || b.disabled) return;
    const [key,id]=b.dataset.do.split(':');
    Promise.resolve(handler(key,id,b)).catch(errorNote);
  });
}
