'use strict';
let view='home',previous='home',draft='',preferred,expanded=false,dialogAction;
const root=$('#root');
const sample='A good question opens new doors.';
function header(){
  if(view==='chat'&&chat.reading)return readingHeader();
  const historyLabel=`${tr("历史记录 ·")} `+(prefs.platform==='darwin'?'⌘':'Ctrl')+' + H';
  return `<header class="${view}-header"><div class="row title">${view==='home'?
    `<img src="../lens.svg" width="26" height="26" alt="">${prefs.locale==='en'?'<strong><span class="brand-prefix">Kiteway </span>Lens</strong>':'<strong>拾句</strong><span class="wordmark">Kiteway Lens</span>'}`:
    btn('back','arrow-left',tr('返回'))+(view==='chat'?chatTitle():`<strong>${tr("偏好设置")}</strong>`)}</div>
    <span class="spacer"></span>
    ${view==='home'?`<button class="status ${prefs.monitoring?'live':''}" aria-pressed="${prefs.monitoring}" data-do="enable"><i></i>${prefs.monitoring?tr('划词已开启'):tr('开启自动划词')}</button>`:''}
    ${view==='chat'?chatActions():''}
    ${view==='settings'?`<button class="link switch-locale" data-do="switch-locale" aria-label="Language / 语言">${icon('languages',15)}${prefs.locale==='en'?'简体中文':'English'}</button>`:''}
    <div class="row window-tools">${view==='settings'?'':`<button class="ib history-btn" data-do="history" title="${historyLabel}" aria-label="${historyLabel}">${icon('rotate-ccw-clock')}<span>${tr("历史")}</span></button>`}${view==='settings'?'':btn('settings','settings-2',tr('偏好设置'))}
      ${btn('pin',prefs.pinned?'pin-off':'pin',prefs.pinned?tr('取消置顶'):tr('窗口置顶'),prefs.pinned?'on':'')}
      <i class="vline"></i>${btn('minimize','minus',tr('最小化'))+btn('maximize',expanded?'minimize-2':'maximize-2',expanded?tr('还原'):tr('放大'))+btn('close','x',prefs.clearOnClose?tr('收起并清空当前窗口'):tr('收起到托盘，保留当前内容'),'danger-hover')}
    </div>
  </header>`;
}
function syncHeader(){
  const el=$('header');
  if(el)syncNode(el,markup(header()).firstElementChild);
}
function showModal(title,body,footer='',submit=null){
  const el=$('dialog')||document.createElement('dialog');
  if(el.open)cancelCatalog();
  el.style.removeProperty('height');
  el.setAttribute('aria-label',title);
  el.replaceChildren(markup(`<div class="modal-head between"><h2>${esc(title)}</h2>${btn('dismiss','x',tr('关闭'))}</div>
  <div class="modal-body">${body}</div>${footer?`<div class="modal-bottom row">${footer}</div>`:''}<div id="modal-error" role="alert" hidden></div>`));
  dialogAction=submit;
  if(!el.open){
    el.addEventListener('cancel',e=>{e.preventDefault();closeModal();});
    el.addEventListener('click',e=>{if(e.target===el)closeModal();});
    document.body.append(el);
    el.showModal();
    syncViewport();
  }else el.querySelector('[autofocus],button')?.focus({preventScroll:true});
}
function cancelCatalog(){
  if($('#agent-model,#switch-model,[data-model-list]'))call('cancelAgentProbe').catch(errorNote);
}
function closeModal(restorePage=true){
  cancelCatalog();
  const el=$('dialog');
  if(el){el.close();el.remove();if(restorePage)layoutSites();}
  dialogAction=null;
}
function failure(e){
  if(!$('#modal-error')) return errorNote(e);
  $('#modal-error').textContent=e.message;$('#modal-error').hidden=false;
}
const submitBtn=(label=tr('保存'))=>`<span class="spacer"></span><button data-do="dismiss">${tr("取消")}</button><button data-do="confirm" class="primary">${label}</button>`;
function confirmChoice(title,description,label,run){
  showModal(title,`<p>${esc(description)}</p>`,submitBtn(label),run);
}
function picker(ids,compare,apply,saveOnly=false){
  const choices=new Set(ids);
  function line(p){
    const web=p.kind==='web',primary=p.id===prefs.primary;
    const meta=web?statusTag(p,true):`<small class="inactive-model clip">${esc(modelLabel(p))}</small>`;
    const field=`<input type="${compare?'checkbox':'radio'}" name="model" id="pick-${p.id}" value="${p.id}" aria-label="${esc(p.name)}" ${checked(choices.has(p.id))}>`;
    return `<section class="pick-item ${web?'web-item':'direct-item'}" data-provider="${p.id}">
      <label class="choice" title="${esc(p.name+' · '+(web?webStatus(p):modelLabel(p)))}">
        <span class="pick-logo">${logo(p,web?20:22)}</span>
        <span class="clip pick-copy"><b class="clip">${esc(p.name)}</b>${meta}</span>
        ${primary?`<small class="pick-default" aria-label="${tr("默认服务")}" title="${tr("默认服务")}">${icon('star',12)}<span>${tr("默认")}</span></small>`:''}
        ${field}
      </label>
      ${web?webSelect(p):pickConnection(p)}
    </section>`;
  }
  // Only sort at open time so a radio change never moves the pointer target.
  const groups=providerGroups(prefs.providers,provider(ids[0])?.kind).map(({kind,rows})=>{
    const type=types[kind];
    rows.sort((a,b)=>Number(choices.has(b.id))-Number(choices.has(a.id)));
    return `<section class="pick-group kind-${kind}" data-group="${kind}">
      <div class="pick-heading">${icon(type.icon,15)}<h3>${type.name}</h3>
      <small>${type.caption}</small></div>
      <div class="${kind==='web'?'pick-web':'pick-direct'}">${rows.map(line).join('')}</div></section>`;
  });
  const makePrimary=compare?'':`<label class="checkline picker-primary" title="${tr("将所选服务和模型用于下次划词")}"><input type="checkbox" id="pick-primary">${tr("设为划词默认")}</label>`;
  const query=`<div class="pick-search">${icon('search',16)}<input id="provider-filter" type="search" aria-label="${tr("查找模型")}" maxlength="120" placeholder="${tr("搜索服务、账号或模型")}">
    ${compare?'<small id="picked-count" aria-live="polite"></small>':''}</div>`;
  showModal(compare?tr('选择对比模型'):tr('选择模型'),`<div class="provider-picker">
    ${query}${groups.join('')}<p class="pick-empty" hidden>${tr("没有匹配的服务")}</p></div>`,
    `<button class="link" data-do="providers">${icon('settings-2')}${tr("管理模型")}</button>${makePrimary}${submitBtn(saveOnly?tr('保存'):compare?tr('开始对比'):view==='chat'?tr('切换'):tr('确定'))}`,
    async()=>{
      if(compare && choices.size<2) throw new Error(tr('请至少选择两个模型。'));
      const selected=[...choices];
      for(const el of $$('dialog [data-model-list]')){
        const id=el.dataset.modelList;
        if(choices.has(id)&&el.options.length)await changeModel(provider(id),el.value,el.effortControl?.value());
      }
      if(compare) await patch({compare:selected});
      else if($('#pick-primary')?.checked&&prefs.primary!==selected[0])await patch({primary:selected[0]});
      await apply(selected);
    });
  syncWebStatus();
  const filter=$('#provider-filter'),counter=$('#picked-count');
  const modal=filter.closest('dialog');
  const body=modal.querySelector('.modal-body');
  modal.querySelector('.modal-head h2').after(filter.closest('.pick-search'));
  modal.style.height=modal.getBoundingClientRect().height+'px';
  const updateCount=()=>{
    if(counter)setText(counter,`${tr("已选")} `+choices.size+' / 3');
    const primary=$('#pick-primary');
    if(primary)primary.checked=primary.disabled=choices.has(prefs.primary);
  };
  updateCount();
  filter.addEventListener('input',()=>{
    const term=filter.value.toLowerCase().trim();
    let shown=0;
    for(const group of document.querySelectorAll('.pick-group')){
      let any=false;
      for(const item of group.querySelectorAll('[data-provider]')){
        const p=provider(item.dataset.provider);
        const data=catalogs.get(p.id);
        const key=[p.name,p.kind,types[p.kind].name,p.model,webName(p),identity(p)?.short,data?.current].join(' ').toLowerCase();
        item.hidden=!key.includes(term)&&!data?.models.some(m=>(m.name+' '+m.id).toLowerCase().includes(term));
        if(!item.hidden){any=true;shown++;}
      }
      group.hidden=!any;
    }
    $('.pick-empty').hidden=!!shown;
    $('dialog [data-do=confirm]').disabled=!compare&&!$('dialog .pick-item:not([hidden]) input:checked');
    body.scrollTop=0;
  });
  function webName(p){return p.kind==='web'?new URL(p.home).host:p.engine;}
  function refresh(id){
    if(provider(id).kind!=='web')return loadConnection(id);
  }
  for(const id of choices)refresh(id);
  $$('dialog [name=model]').forEach(input=>input.addEventListener('change',()=>{
    $('#modal-error').hidden=true;
    if(!compare){choices.clear();$('dialog [data-do=confirm]').disabled=false;}
    if(input.checked && choices.size===3){input.checked=false;return failure(new Error(tr('最多可同时对比三个模型。')));}
    if(input.checked){choices.add(input.value);refresh(input.value);}else choices.delete(input.value);
    updateCount();
    if(input.checked&&provider(input.value)?.kind!=='web')
      input.closest('.pick-item').scrollIntoView({block:'nearest'});
  }));
}
// Saved preferences are available when the call resolves.
const patch=values=>call('patch',values);
function update(state){
  const old=prefs;
  if(old&&state.revision<old.revision)return;
  applyTheme(state);
  if(chat&&state.recentMode==='off')chat.private=true;
  if(old && (old.pinned!==state.pinned || old.monitoring!==state.monitoring || old.clearOnClose!==state.clearOnClose))syncHeader();
  syncWebStatus();
  if(view==='home' && $('#notice')) {
    setText($('#notice'),prefs.warning);
    $('#notice').hidden=!prefs.warning;
  }
}
function home(){
  const p=provider(preferred)||provider(prefs.primary);
  const mainActions=prefs.actions.slice(0,3);
  const submit=p.kind!=='web'?tr('发送'):p.autoSend?tr('发送到官网'):tr('打开官网');
  const services=[['providers','web',tr('网页模型')],['api','api',tr('API 模型')],['agents','agent','Agent']];
  const identityLine=p.kind==='web'?[identity(p).short,modelLabel(p)].filter(Boolean).join(' · '):'';
  const keyHint=prefs.shortcut&&prefs.shortcutBound?shortcutText(prefs.shortcut):'';
  const model=esc(p.kind==='api'?p.model:p.kind==='agent'?agentLabel(p):modelLabel(p));
  const reuse=p.webMode!=='new' && prefs.webChats?.[p.id];
  return `<section class="home scroll" data-key="home"><div class="wrap">
    <div id="notice" class="warn" ${prefs.warning?'':'hidden'}>${esc(prefs.warning)}</div>
    <section class="composer" aria-label="${tr("处理文本")}">
      <div class="between compose-heading section-heading">
        <button class="provider-choice" data-do="choose" title="${tr("换模型 ·")} ${esc(p.name)} · ${p.kind==='web'?esc(identityLine):model}">${logo(p,24)}
          <span class="provider-info"><span class="row"><b class="clip">${esc(p.name)}</b>${typeTag(p.kind)}${icon('chevron-down',13)}</span>
            <small class="clip home-identity" ${p.kind==='web'?'data-identity="'+p.id+'"':''}>${p.kind==='web'?esc(identityLine):model}</small>
          </span>
        </button>
        <div class="row compose-options">
          ${p.kind==='api'?quickEffort(p):''}
          ${p.kind==='agent'?`<button class="session-choice home-effort" data-do="home-effort:${p.id}" aria-label="${tr("设置模型和推理强度")}" title="${tr("模型和推理强度")}">${icon('sliders-horizontal',14)}<span>${tr("推理 ·")} ${esc(effortCaption(p))}</span>${icon('chevron-down',12)}</button>`:''}
          ${p.kind==='web'?`<button class="session-choice ${reuse?'continuing':''}" data-do="session:${p.id}" title="${tr("自动发送与网页会话 ·")} ${modeName(p.webMode)}">
            ${icon(reuse?'message-square-text':'plus',14)}${reuse?tr('续上次'):tr('新会话')}${icon('chevron-down',12)}</button>`:''}
          <button class="compare-choice" data-do="compare" title="${tr("对比多个模型")}">${icon('columns-2',16)}${tr("对比")}</button>
        </div>
      </div>
      <textarea aria-label="${tr("原文")}" id="draft" maxlength="${prefs.maxSelection}" placeholder="${tr("输入问题，或粘贴要处理的文字…")}">${esc(draft)}</textarea>
      <div class="row home-actions">
        ${prefs.actions.slice(0,4).map(a=>`<button data-do="draft:${a.id}" title="${esc(a.name)} ${tr("· 右键设置")}">${icon(a.icon,16)}${actionLabel(a)}</button>`).join('')}
        ${btn('extra:draft','ellipsis',tr('更多操作'))}<span class="spacer"></span>
        ${p.kind==='web'?`<button class="direct-entry" data-do="direct-entry" title="${tr("用 Agent 或 API 直接回答，可设为划词默认")}">${icon('zap',15)}${tr("直接回答")}</button>`:
          `<span class="send-hint">${prefs.platform==='darwin'?'⌘':'Ctrl'} + Enter</span>`}
        <button class="primary send" data-do="send-draft" aria-label="${submit}" title="${p.kind==='web'?(p.autoSend?tr('在当前官网尝试发送一次'):tr('在拾句内打开官网，由你发送')):tr('直接提问')} · ${prefs.platform==='darwin'?'⌘':'Ctrl'} + Enter"><span>${submit}</span>${icon(p.kind==='web'?'arrow-right':'arrow-up',17)}</button>
      </div>
    </section>
    <section class="preview" aria-label="${tr("划词体验")}">
      <div class="preview-info">
        <h2>${icon('scan-text',18)}${tr("划词体验")}</h2>
        <p>${prefs.monitoring?`${tr("在其他应用中选中文字，")}<br>${tr("即可使用划词工具栏。")}`:`${tr("点击示例中的操作，")}<br>${tr("也可以在标题栏开启划词。")}`}</p>
        ${keyHint?`<kbd title="${tr("划词快捷键")}">`+icon('keyboard',14)+esc(keyHint)+'</kbd>':''}
      </div>
      <div class="preview-demo">
        <div class="example"><span>${esc(sample)}</span><i>${icon('mouse-pointer-2',23)}</i></div>
      <div class="rail">${mainActions.map(a=>`<button data-do="demo:${a.id}" title="${tr("用示例体验")}${esc(a.name)} ${tr("· 右键设置")}">${icon(a.icon)}${prefs.labels?actionLabel(a):''}</button>`).join('')}
        <i class="vline"></i><button class="source" data-do="choose" title="${tr("切换模型")}">${logo(p,18)}${icon('chevron-down',13)}</button>${btn('extra:demo','ellipsis',tr('更多操作'))}</div>
      </div>
    </section>
    <div class="home-bottom" role="navigation" aria-label="${tr("模型管理")}">
      ${services.map(([key,kind,label])=>`<button data-do="${key}" class="kind-${kind}">${icon(types[kind].icon,17)}${label}${icon('chevron-right',14)}</button>`).join('')}
    </div>
  </div></section>`;
}
function render(){
  if(view==='chat')captureReading(chat);
  else feedObserver.disconnect();
  syncMarkup(root,header()+(view==='settings'?settings():view==='chat'?chatView():home()));
  syncWebStatus();layoutSites();
  if(view==='settings'&&settingTab==='agents')scanAgents();
  if(view==='home')void loadHomeModel();
  if(view==='chat')restoreReading(chat);
}
function openSettings(tab){
  closeModal();
  if(view==='chat')captureReading(chat);
  if(view!=='settings'){previous=view;view='settings';}
  if(tab) settingTab=tab;
  render();

}
async function back(){
  $('#toast').hidden=true;
  if(view==='settings'){
    view=previous;
    if(view==='chat' && chat){
      chat.ids=chat.ids.filter(id=>provider(id));
      if(!chat.ids.length){view='home';chat=null;await call('end');}
      else chat.pending=chat.ids.filter(id=>provider(id)?.kind!=='web' && (chat.pending?.includes(id) || !chat.thread[id]));
    }
  } else if(view==='chat'){
    view='home';chat=null;
    await call('end');
  } else return call('hide');
  render();
}
async function runDraft(id,demo,compare=false){
  const text=demo?sample:draft.trim();
  if(!text){$('#draft')?.focus();return note(tr('请先输入或粘贴文字。'));}
  const ids=[provider(preferred)?.id||prefs.primary];
  const start=async selected=>{
    await call('end');
    if(selected.length>1)await call('columns',selected.length);
    await beginChat({action:id,text,ids:selected,compare:false,demo});
  };
  if(compare) picker(prefs.compare,true,start);
  else await start(ids);
}
document.addEventListener('contextmenu',e=>{
  const action=e.target.closest('[data-do^="draft:"],[data-do^="demo:"]');
  if(!action)return;
  e.preventDefault();
  const id=action.dataset.do.split(':')[1];
  openSettings('prompts');editPrompt(id);
});
document.addEventListener('input',e=>{
  if(e.target.id==='draft') draft=e.target.value;
  if(e.target.id==='followup' && chat) chat.follow=e.target.value;
});
document.addEventListener('keydown',event=>{
  // Allow the topmost picker or dialog to consume Escape before navigating back.
  if(event.isComposing||event.defaultPrevented||$('select:open,dialog[open]'))return;
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='h'){
    event.preventDefault();
    if(!event.repeat)showHistory().catch(failure);
    return;
  }
  if(event.key==='Escape'){
    event.preventDefault();
    if(view==='chat'&&chat.reading){chat.reading=false;render();return;}
    if(!event.repeat)back().catch(errorNote);
    return;
  }
  if(event.key!=='Enter')return;
  if(event.target.id==='followup'&&!event.shiftKey){
    event.preventDefault();$('#send-follow')?.click();
  } else if(event.ctrlKey||event.metaKey){
    if(event.target.id==='draft') runDraft('direct',false).catch(errorNote);
  }
});
onClick(async(k,id,b)=>{
  try {
    if(k==='dismiss') return closeModal();
    if(k==='history')return await showHistory();
    if(k==='copy-code'){
      const code=b.closest('.code-block')?.querySelector('pre code');
      if(!code)return;
      await call('copy',code.textContent);
      if(b.isConnected){
        syncMarkup(b,icon('check',13)+tr('已复制'));
        setTimeout(()=>{if(b.isConnected)syncMarkup(b,icon('copy',13)+tr('复制代码'));},1700);
      }
      return;
    }
    if(k==='direct-entry')return await directPicker();
    if(k==='direct-api')return openSettings('api');
    if(k.startsWith('recent-'))return await recentClick(k,id,b);
    if(k==='confirm' && dialogAction){
      const action=dialogAction;
      if(b.dataset.submitting)return;
      b.dataset.submitting='true';
      try {await action(); if(action===dialogAction) closeModal();} finally {delete b.dataset.submitting;}
      return;
    }
    if(k==='back') return await back();
    if(k==='session')return webSession(id);
    if(k==='reload-web')return await call('reloadWeb',id);
    if(k==='new-thread'){
      const current=view==='chat'?chat:null;
      if(current && busy())return;
      const ids=id?[id]:current?.ids||[];
      for(const key of ids)if(provider(key)?.kind==='web')await call('forgetWebChat',key);
      closeModal();
      if(current && chat===current){
        preferred=ids[0];
        draft=current.follow||'';
        await back();
      }else render();
      $('#draft')?.focus();
      note(tr('下次将打开官网首页，历史记录由网站管理。'));
      return;
    }
    if(k==='login') return await call('login',id);

    if(k==='disconnect') return disconnect(id);
    if(k==='settings') return openSettings();
    if(k==='agents')return openSettings('agents');
    if(k==='send-draft')return await runDraft('direct',false);
    if(k==='use-connection'&&previous==='home'){
      preferred=id;await back();$('#draft')?.focus();return;
    }
    if(k==='refresh-list')return loadConnection(id,true);
    if(k==='providers'||k==='api'){
      openSettings(k==='api'?'api':'web');
      return;
    }
    if(k==='close') return await call('hide');
    if(['pin','minimize','maximize','quit'].includes(k)) return await call(k);
    if(k==='enable'){
      await patch({enabled:!prefs.monitoring});render();return;
    }
    if(k==='home-effort')return switchConnection(id);
    if(k==='choose') return picker([provider(preferred)?.id||prefs.primary],false,([id])=>{preferred=id;render();});
    if(k==='extra') return showModal(tr('更多操作'),`<div class="extras">${prefs.actions.slice(id==='demo'?3:4).map(a=>`<button data-do="${id}:${a.id}" title="${esc(a.name)}">${icon(a.icon)}${actionLabel(a)}</button>`).join('')}
      <button data-do="edit-prompts">${icon('settings-2')}${tr("操作与提示词")}</button></div>`);
    if(k==='edit-prompts')return openSettings('prompts');
    if(k==='draft'||k==='demo'||k==='compare'){
      closeModal();return await runDraft(id||'ask',k==='demo',k==='compare');
    }
    if(view==='settings') return await settingsClick(k,id,b);
    if(view==='chat') return await chatClick(k,id,b);
  } catch(e) {failure(e);}
});
window.lens.listen((kind,data)=>{
  if(kind==='checkpoint'){
    if($('dialog')||$('input:focus,select:focus')&&view==='settings'||
       chat&&(busy()||chat.delivery||chat.ids.some(id=>provider(id)?.kind==='web')))return null;
    if(view==='settings'&&$$('input,textarea').some(e=>e.value!==e.defaultValue&&e.type!=='checkbox'))return null;
    return {view,previous,draft,preferred,settingTab,chat,serial,
      scroll:$$('.feed,.settings-body').map(el=>el.scrollTop)};
  }
  if(kind==='state') update(data);
  if(kind==='web-resize')queueViewport(true);
  if(kind==='clear'){
    if($('#draft')){$('#draft').value='';$('#draft').defaultValue='';}
    closeModal(false);catalogs.clear();draft='';preferred=null;chat=null;view='home';previous='home';$('#toast').hidden=true;render();
  }
  if(kind==='configure-action'){openSettings('prompts');editPrompt(data);}
  if(kind==='view' && data==='settings') openSettings();
  if(kind==='view' && data==='history')showHistory().catch(failure);
  if(kind==='maximized'&&expanded!==data){expanded=data;syncHeader();}
  if(kind==='action-error')note(data);
  if(kind==='begin'){
    closeModal(false);
    beginChat(data).catch(errorNote).then(()=>call('present',data.presentation)).catch(errorNote);
  }
  if(kind==='chunk') receive(data);
});
call('state').then(state=>{
  update(state);
  const memory=window.lens.resume?.();
  if(memory)({view,previous,draft,preferred,settingTab,chat,serial}=memory);
  render();
  if(memory)$$('.feed,.settings-body').forEach((el,i)=>{el.scrollTop=memory.scroll[i]||0;});
  window.lens.mounted?.();
}).catch(e=>{errorNote(e);window.lens.mounted?.();});
