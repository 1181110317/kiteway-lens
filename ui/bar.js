'use strict';
let current,menu='',serial,lastLayout='',fresh=false;
function paint(){
  const p=provider(current)||provider(prefs.primary);
  const reusable=p.kind==='web' && p.webMode!=='new' && prefs.webChats?.[p.id];
  const action=a=>`<button data-do="go:${a.id}" title="${esc(a.name)} · ${esc(p.name)} ${tr("· 右键设置")}" aria-label="${esc(a.name)}">${icon(a.icon,16)}${prefs.labels?actionLabel(a):''}</button>`;
  const root=$('#root');
  syncMarkup(root,`<section class="rail" aria-label="${tr("划词工具栏")}">${prefs.actions.slice(0,3).map(action).join('')}<i class="vline"></i>
     <button data-do="toggle:sites" aria-haspopup="true" aria-expanded="${menu==='sites'}" class="source" aria-label="${tr("切换本次模型")}" title="${tr("本次使用")} ${types[p.kind].short} · ${esc(p.name)}${reusable?(fresh?` ${tr("· 新会话")}`:` ${tr("· 沿用上次")}`):''} ${tr("· 点击切换")}">${logo(p,18)}${prefs.labels?`<span class="clip">${esc(p.name)}</span>`+(p.kind==='web'?'':typeTag(p.kind)):''}${icon('chevron-down',13)}</button>
     <button class="ib" data-do="toggle:more" aria-expanded="${menu==='more'}" aria-haspopup="true" title="${tr("更多操作")}" aria-label="${tr("更多操作")}">${icon('ellipsis',17)}</button>
     ${btn('dismiss','x',tr('关闭'))}</section>`);
  const r=$('.rail').getBoundingClientRect();
  const anchor=menu?$('[data-do="toggle:'+menu+'"]').getBoundingClientRect():null;
  const layout={serial,w:r.width,h:r.height,menu,current:p.id,fresh,anchor:anchor?.right,revision:prefs.revision};
  const key=JSON.stringify(layout);
  if(key===lastLayout)return;
  lastLayout=key;
  call('layout',layout).catch(errorNote);
}
window.lens.listen((kind,state)=>{
  if(kind==='menu-command'){
    if(state.serial===serial&&menu)run(state.command,state.id).catch(errorNote);
    return;
  }
  if(kind==='offer'){
    current=state.primary;menu='';fresh=false;serial=state.serial;
  }
  if(kind==='offer'||kind==='state'){
    $('#root').classList.toggle('icons-only',!state.labels);
    applyTheme(state);
    if(!provider(current))current=prefs.primary;
    if(current) paint();
  }
});
document.addEventListener('contextmenu',event=>{
  const b=event.target.closest('[data-do^="go:"]');
  if(!b)return;
  event.preventDefault();
  call('configureAction',b.dataset.do.split(':')[1]).catch(errorNote);
});
async function run(k,id){
  if(k==='collapse'){menu='';paint();return;}
  if(k==='configure')return call('configureAction',id);
  if(k==='toggle'){menu=menu===id?'':id;paint();}
  if(k==='fresh'){fresh=!fresh;paint();}
  if(k==='use'||k==='star'){
    current=id;menu='';fresh=false;paint();
    if(k==='star') await call('primary',id);
  }
  if(k==='go'||k==='compare') await call('begin',{action:id||'ask',provider:current,compare:k==='compare',fresh});
  if(['copy','dismiss','settings'].includes(k)) await call(k);
}
onClick(run);
document.body.addEventListener('mouseenter',()=>call('hover',true));
document.body.addEventListener('mouseleave',()=>call('hover',false));
