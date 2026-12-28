'use strict';
const effortName=value=>prefs.locale==='en'&&value==='none'?'Off':tr(reasoning.label(value));
// Both popovers share this renderer. It never receives the selected text.
let current,menu,fresh,epoch;
function paint(){
  const p=provider(current)||provider(prefs.primary);
  const reusable=p.kind==='web' && p.webMode!=='new' && prefs.webChats?.[p.id];
  const modelRow=x=>{
    const web=x.kind==='web',active=p.id===x.id,primary=prefs.primary===x.id;
    const name=esc(x.name),account=identity(x);
    const mode=web?account.label+' · '+(x.autoSend?tr('自动发送'):tr('手动发送')):(x.model||tr('跟随默认模型'))+(x.effort?` ${tr("· 推理")} `+effortName(x.effort):'');
    const detail=web?account.short:x.model||tr('跟随默认模型');
    return `<div class="row model-entry" data-key="${x.id}">
      <button data-do="use:${x.id}" aria-pressed="${active}" title="${esc(types[x.kind].short)} · ${name} · ${esc(mode)}">
        <span class="entry-logo">${logo(x,17)}</span>
        <span class="model-text"><span class="model-caption row"><span class="clip">${name}</span>${!web&&x.effort?`<em>${tr("推理 ·")} ${esc(effortName(x.effort))}</em>`:''}</span>${detail?`<small class="clip" data-status="${account?.state||''}">${esc(detail)}</small>`:''}</span>
        ${active?icon('check',14):''}</button>
      ${btn('star:'+x.id,'star',primary?tr('当前默认模型'):tr('设为默认模型'),primary?'on':'')}</div>`;
  };
  const groups=providerGroups(prefs.providers,p.kind).map(({kind,rows})=>{
    rows.sort((a,b)=>Number(b.id===p.id)-Number(a.id===p.id));
    return `<section class="menu-section kind-${kind}" data-key="${kind}">
      <div class="menu-title row">${icon(types[kind].icon,14)}${types[kind].name}<span>${rows.length}</span></div>
      <div class="${kind==='web'?'site-grid':'agent-list'}">${rows.map(modelRow).join('')}</div></section>`;
  });
  const pick=`<div class="menu models" role="group" aria-label="${tr("选择模型")}" data-key="models">${groups.join('')}</div>`;
  const more=`<div class="menu actions" role="group" aria-label="${tr("更多操作")}" data-key="more">
    ${reusable?`<button class="once" data-do="fresh" aria-pressed="${fresh}" title="${tr("点击切换，只影响本次划词")}">${icon(fresh?'plus':'message-square-text',15)}${fresh?tr('本次新建会话'):tr('沿用上次会话')}${icon('arrow-left-right',13)}</button>`:''}
    <div class="more-list">${prefs.actions.slice(3).map(a=>`<button data-do="go:${a.id}" title="${esc(a.name)} ${tr("· 右键设置")}">${icon(a.icon,15)}${actionLabel(a)}</button>`).join('')}
    <button data-do="compare">${icon('columns-2',15)}${tr("多模型对比")}</button></div>
    <div class="more-footer"><button data-do="copy">${icon('copy',15)}${tr("复制原文")}</button><button data-do="settings">${icon('settings-2',15)}${tr("偏好设置")}</button></div>
    </div>`;
  const root=$('#root');
  if(document.activeElement?.closest('.menu'))document.activeElement.blur();
  syncMarkup(root,menu==='sites'?pick:more);
  const box=$('.menu');
  box.classList.toggle('long-actions',prefs.actions.slice(3).some(a=>a.name.length>8));
  const active=box.querySelector('.model-entry [aria-pressed=true]');
  if(active)box.scrollTop=Math.max(0,active.offsetTop+active.offsetHeight-box.clientHeight+6);
  else box.scrollTop=0;
  const {width,height}=box.getBoundingClientRect();
  call('menuSize',{epoch,width,height}).catch(errorNote);
}
window.lens.listen((kind,data)=>{
  if(kind!=='menu')return;
  ({current,menu,fresh,epoch}=data);
  applyTheme(data.settings);
  const root=$('#root');
  root.style.setProperty('--available',data.maxHeight+'px');
  root.style.setProperty('--max-width',data.maxWidth+'px');
  paint();
});
function choose(command,id){
  return call('menuCommand',{epoch,command,id});
}
onClick(choose);
document.addEventListener('contextmenu',event=>{
  const b=event.target.closest('[data-do^="go:"]');
  if(!b)return;
  event.preventDefault();
  choose('configure',b.dataset.do.slice(3)).catch(errorNote);
});
document.addEventListener('keydown',event=>{
  if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key)||event.altKey||event.ctrlKey||event.metaKey)return;
  const rows=Array.from(document.querySelectorAll('.menu button:not(.ib):enabled'));
  if(!rows.length)return;
  event.preventDefault();
  const start=rows.indexOf(document.activeElement);
  const i=event.key==='Home'?0:event.key==='End'?rows.length-1:
    event.key==='ArrowDown'?(start+1)%rows.length:start<=0?rows.length-1:start-1;
  rows[i].focus({preventScroll:true});
  rows[i].scrollIntoView({block:'nearest'});
});
document.body.addEventListener('mouseenter',()=>call('hover',true));
document.body.addEventListener('mouseleave',()=>call('hover',false));
