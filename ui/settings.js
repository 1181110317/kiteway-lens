'use strict';
const sections=[
  ['web','globe','网页模型'],['api','plug-zap','API 模型'],['agents','bot','Agent'],['actions','scan-text','划词与快捷键'],
  ['prompts','message-square-text','操作与提示词'],['style','palette','外观'],['privacy','shield-check','隐私与数据'],
];
let settingTab='web';
const themes=[['system','跟随系统'],['light','雾白'],['dark','夜幕'],['mint','薄荷'],['sand','暖杏']];
const toggle=(key,label,on=prefs[key])=>`<label class="switch"><input type="checkbox" role="switch" aria-label="${label}" data-pref="${key}" ${checked(on)}><i></i></label>`;
const prefIcons={'界面语言':'languages','发送前确认':'circle-check','自动划词':'scan-text','划词范围':'app-window','划词快捷键':'keyboard','最短选区':'type',
  '自动收起':'clock-3','默认翻译为':'languages','兼容复制模式':'clipboard-copy','显示工具名称':'eye','正文大小':'a-large-small',
  '应用排除名单':'bell-off','关闭时清空窗口':'app-window','问答历史':'rotate-ccw-clock','管理记录':'lock-keyhole','恢复默认偏好':'rotate-ccw','网页会话':'message-square-text'};
const setting=(title,description,control)=>`<div class="pref row"><span class="pref-icon">${icon(prefIcons[title],17)}</span>
  <div class="pref-detail"><b>${tr(title)}</b>${description?`<p>${description}</p>`:''}</div>${control}</div>`;
const settingSelect=(key,label,options)=>`<select id="pref-${key}" aria-label="${label}" data-pref="${key}">${options.map(([id,name])=>`<option value="${id}" ${prefs[key]===id?'selected':''}>${key==='locale'?name:tr(name)}</option>`).join('')}</select>`;
const list=(...items)=>`<section class="set-list">${items.join('')}</section>`;
const hint=text=>`<p class="hint">${text}</p>`;
const webStatus=p=>identity(p).label;
function statusTag(p,compact=false){
  const info=identity(p);
  return `<small class="web-status clip" data-web-status="${p.id}" ${compact?'data-compact':''} data-status="${info.state}" title="${esc(info.label)}">${esc(compact&&info.state==='signed'?info.short:info.label)}</small>`;
}
function webSelect(p){
  return `<div class="row web-options"><button class="link" data-do="login:${p.id}" title="${esc(p.name)} ${tr("· 查看官网账号")}" aria-label="${esc(p.name)} ${tr("· 查看官网账号")}">${icon('arrow-up-right',14)}</button></div>`;
}
function accountButton(p){
  const info=identity(p);
  return `<button data-do="login:${p.id}" class="account-btn" data-account="${p.id}" data-status="${info.state}" title="${tr("在官网查看或切换账号")}">
    <span>${info.action}</span>${icon('arrow-up-right',12)}</button>`;
}
function syncWebStatus(){
  for(const el of $$('[data-web-status]')){
    const p=provider(el.dataset.webStatus);
    if(p?.kind!=='web')continue;
    const info=identity(p);
    el.dataset.status=info.state;
    el.title=info.label;
    setText(el,el.hasAttribute('data-compact')&&info.state==='signed'?info.short:info.label);
  }
  for(const el of $$('[data-account]')){
    const p=provider(el.dataset.account);
    if(p?.kind!=='web')continue;
    const info=identity(p);
    el.dataset.status=info.state;
    el.title=p.name+' · '+info.label+` ${tr("· 在官网管理账号")}`;
    setText(el.querySelector('span'),info.action);
  }
  for(const el of $$('[data-identity]')){
    const p=provider(el.dataset.identity);
    if(p?.kind!=='web')continue;
    const info=identity(p);
    el.dataset.status=info.state;
    el.title=info.label;
    if(el.classList.contains('home-identity')){
      setText(el,[info.short,modelLabel(p)].filter(Boolean).join(' · '));
    }else{
      setText(el,info.short);
      el.hidden=!info.short;
    }
  }
  for(const el of $$('[data-address]')){
    const p=provider(el.dataset.address);
    if(p){
      const host=p.host||new URL(p.home).host;
      setText(el,host);
      el.classList.toggle('external-host',!!el.dataset.origin&&host!==el.dataset.origin);
    }
  }
  for(const el of $$('[data-web-view]')){
    const failed=provider(el.dataset.webView)?.status==='failed';
    el.querySelector('.web-placeholder').hidden=failed;
    el.querySelector('.web-failure').hidden=!failed;
  }
}
function modelRow(p){
  const active=prefs.primary===p.id,name=esc(p.name);
  const send=p.canAutoSend?`<label class="auto-line" title="${tr("在可见官网尝试发送一次")}">
    <span>${tr("自动发送")}</span><span class="switch"><input type="checkbox" role="switch" data-send-site="${p.id}" aria-label="${name} ${tr("自动发送")}" ${checked(p.autoSend)}><i></i></span></label>`:
    `<span class="auto-line manual-only" title="${tr("此网站限制自动访问，需手动发送")}">${tr("仅手动")}</span>`;
  return `<div class="model row site-row" data-key="${p.id}">
    <span class="model-icon">${logo(p,21)}</span>
    <div class="clip site-title" title="${esc(p.name+' · '+new URL(p.home).host)}"><b class="clip">${name}</b>${statusTag(p)}</div>
    ${send}
    <button data-do="site:${p.id}" class="model-menu" title="${tr("网页设置 · 账号、会话、缩放和自动发送")}"><span class="clip">${modeName(p.webMode)}</span>${icon('chevron-down',12)}</button>
    <div class="row site-tools">
      ${accountButton(p)}
      ${btn('default:'+p.id,'star',active?tr('当前默认模型'):tr('设为默认模型'),active?'on':'')}
      ${p.custom?btn('edit-site:'+p.id,'pencil',`${tr("编辑或移除")} `+p.name):''}
      ${btn('disconnect:'+p.id,'log-out',`${tr("退出")} `+p.name+` ${tr("的本机登录")}`,'danger-hover')}
    </div>
  </div>`;
}
function webSettings(){
  return `<div class="web-default between">
    <label for="pref-webMode">${tr("默认会话")}</label>
    ${settingSelect('webMode',tr('网页会话'),chatModes)}
    <span class="spacer"></span>
    <button class="link" data-do="preset-compare">${icon('columns-2',15)}${tr("常用对比")}</button>
  </div>
  <p class="delivery-help">${icon('info',14)}<span>${tr("自动发送仅用于单模型，每次提交一次。请先确认官网允许，以免账号受限。")}</span></p>
  <section class="site-table">
    <div class="site-head" aria-hidden="true"><span>${tr("网站与账号")}</span><span>${tr("自动发送")}</span><span>${tr("会话方式")}</span><span>${tr("管理")}</span></div>
    ${prefs.providers.filter(p=>p.kind==='web').map(modelRow).join('')}
  </section>`;
}
function promptText(text){
  if(prefs.locale==='en')return text.replaceAll('{原文}','{text}').replaceAll('{语言}','{language}');
  return text.replaceAll('{原文}','〔原文〕').replaceAll('{语言}','〔目标语言〕');
}
function languageName(lang){
  return tr(({'简体中文':'简中','繁體中文':'繁中'})[lang]||lang);
}
function optionSummary(id,values,language=prefs.language){
  const details=actionConfig.fields[id].filter(f=>!f.key.startsWith('from'))
    .map(f=>values[f.key]).filter(v=>!['跟随提示词','不限制'].includes(v)).map(tr);
  if(id==='translate')details.unshift(language==='auto'?tr('自动互译 ·')+' '+languageName(values.fromOther)+' ⇄ '+tr(values.fromChinese):tr('译为')+tr(language));
  if(id==='summary'&&values.size==='一句话')details.shift();
  if(id==='rewrite'&&values.degree==='仅纠错')details.shift();
  return details.join(' · ')||(id==='explain'?tr('解释原文'):prefs.actions.find(a=>a.id===id)?.template?tr('按提示词处理'):tr('仅使用原文'));
}
function promptRow(a,index){
  const summary=optionSummary(a.id,prefs.actionOptions[a.id]);
  const preview=summary===tr('按提示词处理')&&a.id==='custom'?tr('自定义指令'):summary;
  const arrow=(direction,disable)=>`<button class="ib" data-do="move-${direction}:${a.id}" title="${direction==='up'?tr('上移'):tr('下移')}${esc(a.name)}" aria-label="${direction==='up'?tr('上移'):tr('下移')}${esc(a.name)}" ${disable?'disabled':''}>${icon('chevron-'+direction,15)}</button>`;
  return `<div class="tool-row row" data-key="${a.id}" data-tool="${a.id}">
    <span class="grip" title="${tr("按住拖动排序")}">${icon('grip-vertical',16)}</span>
    <button class="prompt-row row" data-do="template:${a.id}" title="${esc(a.name+' · '+preview)}">
      <span class="prompt-icon">${icon(a.icon,17)}</span><span class="clip"><b class="clip">${esc(a.name)}</b><small class="clip">${esc(preview)}</small></span>
      ${a.edited?`<small class="tag">${tr("已编辑")}</small>`:''}</button>
    <div class="tool-moves row">${arrow('up',index===0)}${arrow('down',index===prefs.actions.length-1)}</div>
    ${btn('edit-tool:'+a.id,'chevron-right',tr('编辑')+a.name)}
  </div>`;
}
function promptSettings(){
  return `<div class="tool-order">
    <div class="between"><h3>${tr("划词工具栏")}</h3><small>${tr("拖动或用箭头调整前三项")}</small></div>
    <div class="tool-group">${prefs.actions.slice(0,3).map(promptRow).join('')}</div>
    <div class="between"><h3>${tr("更多操作")}</h3></div>
    <div class="tool-group">${prefs.actions.slice(3).map((a,i)=>promptRow(a,i+3)).join('')}</div></div>`;
}
async function moveAction(id,to){
  const order=[...prefs.actionOrder],from=order.indexOf(id);
  if(from<0||from===to||to<0||to>=order.length)return;
  order.splice(from,1);
  order.splice(to,0,id);
  await patch({actionOrder:order});
  if(view!=='settings'||settingTab!=='prompts')return;
  render();
  $('div[data-tool="'+id+'"]')?.scrollIntoView({block:'nearest'});
}
// Pointer capture keeps a drag alive when it crosses the two groups or the scroll edge.
document.addEventListener('pointerdown',event=>{
  const grip=event.target.closest('.grip');
  if(!grip||event.button!==0||!event.isPrimary)return;
  const row=grip.closest('[data-tool]'),area=row.closest('.settings-body'),items=$$('[data-tool]');
  const from=items.indexOf(row),pointer=event.pointerId;
  let y=event.clientY,target=from,frame;
  function track(){
    if(!grip.isConnected)return finish();
    const bounds=area.getBoundingClientRect();
    const speed=Math.max(-12,Math.min(12,Math.min(0,y-bounds.top-32)+Math.max(0,y-bounds.bottom+32)));
    if(speed)area.scrollTop+=speed;
    let next=from;
    items.forEach((item,i)=>{
      const rect=item.getBoundingClientRect(),center=rect.top+rect.height/2;
      if(i<from&&y<center)next=Math.min(i,next);
      if(i>from&&y>center)next=i;
    });
    if(next!==target){
      delete items[target].dataset.drop;
      if(next!==from)items[next].dataset.drop=next<from?'before':'after';
      target=next;
    }
    frame=requestAnimationFrame(track);
  }
  function move(e){if(e.pointerId===pointer)y=e.clientY;}
  function finish(e){
    if(e&&e.pointerId!==pointer)return;
    cancelAnimationFrame(frame);
    grip.removeEventListener('pointermove',move);
    for(const type of ['pointerup','pointercancel','lostpointercapture'])grip.removeEventListener(type,finish);
    row.classList.remove('dragging');
    delete items[target].dataset.drop;
    if(e?.type==='pointerup'&&grip.isConnected){
      const b=area.getBoundingClientRect();
      if(e.clientX>=b.left&&e.clientX<=b.right)moveAction(row.dataset.tool,target).catch(errorNote);
    }
  }
  event.preventDefault();
  grip.setPointerCapture(pointer);
  row.classList.add('dragging');
  grip.addEventListener('pointermove',move);
  for(const type of ['pointerup','pointercancel','lostpointercapture'])grip.addEventListener(type,finish);
  track();
});
function optionList(choices,value,defaultName){
  return choices.map(v=>`<option value="${esc(v)}" ${value===v?'selected':''}>${esc(tr(v==='auto'?'自动互译':v==='跟随提示词'&&defaultName?defaultName:v))}</option>`).join('');
}
function actionFields(id,values,language){
  const translate=id==='translate';
  const custom=Object.hasOwn(prefs.prompts,id);
  const replyDefault=custom?'':({ask:tr('默认 · 中文'),summary:tr('默认 · 中文'),rewrite:tr('默认 · 原文语言')})[id];
  const fields=actionConfig.fields[id].map(({key,label,choices})=>
    `<label class="action-field" data-field="${key}">${tr(label)}<select data-option="${key}">${optionList(choices,values[key],key==='reply'?replyDefault:'')}</select></label>`);
  return `<div class="action-fields" data-config="${id}">
    ${translate?`<div class="translation-controls">
      <label class="between"><b>${icon('languages',17)}${tr("翻译为")}</b><select id="translation-target">${optionList(actionConfig.modes,language)}</select></label>
      <div class="auto-pair">${fields.splice(0,2).join('')}</div>
      <p class="direction-note" id="direction-note"></p>
    </div>`:''}
    <div class="option-grid">${fields.join('')}</div>
  </div>`;
}
function readOptions(){
  const values=Object.fromEntries($$('[data-option]').map(el=>[el.dataset.option,el.value]));
  return {values,language:$('#translation-target')?.value};
}
function refreshActionFields(){
  const id=$('.action-fields').dataset.config;
  const {values,language}=readOptions();
  if(id==='translate'){
    const current=view==='chat'?chat:null,automatic=language==='auto';
    $('.auto-pair').hidden=!automatic;
    const source=current&&actionConfig.isChinese(current.text)?tr('中文'):tr('外语');
    if(prefs.locale==='en'&&current){
      const target=tr(actionConfig.target(current.text,language,values));
      setText($('#direction-note'),(automatic?source+' → ':'Translate to ')+target);
    }else setText($('#direction-note'),current?
      (automatic?tr('本次识别为')+source+'，':tr('本次'))+tr('将译为')+actionConfig.target(current.text,language,values)+'。':
      automatic?tr('根据选中文字自动判断方向，英语和其他外语按右侧设置翻译。'):tr('所有选区都将译为')+tr(language)+(prefs.locale==='en'?'.':'。'));
  }
  if($('#template'))updatePromptHint();
  if(id==='summary')$('[data-option="format"]').disabled=values.size==='一句话';
  if(id==='rewrite')$('[data-option="style"]').disabled=values.degree==='仅纠错';
}
function bindActionFields(){
  $('.action-fields').addEventListener('change',refreshActionFields);
  refreshActionFields();
}
function resetFields(id,values,language){
  for(const el of $$('[data-option]'))el.value=values[el.dataset.option];
  if(id==='translate')$('#translation-target').value=language;
  refreshActionFields();
}
function optionPatch(id,{values,language}){
  return {actionOptions:{[id]:values},...(id==='translate'?{language}:{})};
}
function updatePromptHint(){
  const text=$('#template').value.trim();
  const inline=text.includes('〔原文〕')||text.includes('{原文}')||text.includes('{text}');
  const id=$('.action-fields').dataset.config;
  const translate=id==='translate';
  const extra=actionConfig.changed(id,readOptions().values);
  setText($('#source-hint'),translate&&!text.includes('〔目标语言〕')&&!text.includes('{语言}')&&!text.includes('{language}')?tr('将自动补充翻译方向和原文'):
    !text?(extra?tr('按所选设置处理原文'):tr('只发送选中的原文')):inline?tr('原文将插入标记所在的位置'):tr('选中的原文会自动接在这里'));
}
function editPrompt(id){
  const a=prefs.actions.find(item=>item.id===id);
  const plain=['explain','direct','custom'].includes(id);
  showModal(a.name+` ${tr("· 操作设置")}`,`
    <label class="action-title">${tr("标题")}<input id="template-title" maxlength="24" placeholder="${tr("输入操作名称")}" value="${esc(a.name)}"></label>
    ${actionFields(id,prefs.actionOptions[id],prefs.language)}
    <details class="instruction-editor${plain?' plain':''}" ${plain?'open':''}>
      <summary>${tr("编辑提示词")}</summary>
      <div class="instruction">
        <textarea rows="4" id="template" aria-label="${tr("提示词")}" aria-describedby="source-hint" maxlength="3500" placeholder="${tr("写下你希望模型怎么处理这段文字…")}">${esc(promptText(a.template))}</textarea>
        <div class="source-slot row">${icon('file-text',16)}<span id="source-hint"></span></div>
      </div>
    </details>`,`<button data-do="template-reset:${id}">${tr("恢复默认")}</button>`+submitBtn(),async()=>{
      const title=$('#template-title').value.trim();
      if(!title){$('#template-title').focus();throw new Error(tr('请填写提示词标题。'));}
      const body=$('#template').value.trim();
      await patch({...optionPatch(id,readOptions()),promptTitles:{[id]:title===a.defaultName?'':title},
        prompts:{[id]:body===promptText(a.prompt)?null:body}});
      if(chat){
        if(chat.options)chat.options[id]=prefs.actionOptions[id];
        if(id==='translate')chat.language=prefs.language;
        if(chat.action===id)await composeChat(chat);
      }
      render();
    });
  bindActionFields();
  $('#template').addEventListener('input',updatePromptHint);
  updatePromptHint();
}
function currentOptions(){
  const current=chat,id=current.action;
  const a=prefs.actions.find(item=>item.id===id);
  const send=selected().some(p=>p.kind!=='web')&&!prefs.review;
  showModal(tr('本次')+a.name,actionFields(id,current.options[id],current.language)+
    `<label class="checkline remember-options"><input type="checkbox" id="remember-options">${tr("设为此操作的默认设置")}</label>`,
    `<button data-do="load-defaults:${id}">${tr("使用默认")}</button>`+submitBtn(send?tr('应用并回答'):tr('应用')),async()=>{
      if(chat!==current||busy())return;
      const settings=readOptions();
      if($('#remember-options').checked)await patch(optionPatch(id,settings));
      if(chat!==current)return;
      current.options[id]=settings.values;
      if(id==='translate')current.language=settings.language;
      const prev=current.prompt;
      if(await composeChat(current)){
        if(prev!==current.prompt)startAnswers();
        else render();
      }
    });
  bindActionFields();
}
function scopeSummary(scope){
  if(scope.includes('all'))return tr('所有应用');
  const labels=scope.map(key=>key==='custom'?tr('指定应用'):prefs.scopeChoices.find(x=>x.id===key)?.name);
  if(!labels.length)return tr('请选择范围');
  return labels.length===1?tr('仅')+labels[0]:labels.join('、');
}
function scopeSetting(){
  const summary=scopeSummary(prefs.scope);
  const many=prefs.scope.length>2;
  return setting('划词范围',many?summary:tr('选择显示划词工具栏的应用，可多选。'),
    `<button class="outline scope-button" data-do="scope" title="${esc(summary)}"><span class="clip">${many?`${tr("已选")} `+prefs.scope.length+` ${tr("项")}`:esc(summary)}</span>${icon('chevron-down',14)}</button>`);
}
function editScope(){
  const box=id=>`<input type="checkbox" name="scope" value="${id}" ${checked(prefs.scope.includes(id))}>`;
  const sample=prefs.platform==='win32'?tr('例如 reader.exe'):prefs.platform==='darwin'?tr('例如 com.apple.Preview'):tr('例如 evince');
  showModal(tr('划词范围'),`<p class="scope-hint">${tr("可多选。排除名单中的应用始终不会显示工具栏。")}</p>
    <div class="scope-grid">
      <label class="scope-card scope-all">${icon('layers-2',17)}<b>${tr("所有应用")}</b><small>${tr("默认")}</small><span class="spacer"></span>${box('all')}</label>
      ${prefs.scopeChoices.map(item=>`<label class="scope-card">${icon(item.icon,17)}<span class="clip"><b>${item.name}</b>
        <small class="clip" title="${esc(item.hint)}">${esc(item.hint)}</small></span>${box(item.id)}</label>`).join('')}
    </div>
    <div class="scope-custom">
      <div class="between"><label>${box('custom')}<b>${tr("指定应用")}</b></label>
      <button type="button" id="pick-scope-apps" class="link">${icon('plus',14)}${tr("选择程序")}</button></div>
      <textarea rows="2" maxlength="4000" id="scope-apps" aria-label="${tr("指定应用名称")}" placeholder="${tr("也可直接填写程序名，每行一个，")}${sample}">${esc(prefs.scopeApps)}</textarea>
    </div>`,`<small class="clip" id="scope-summary" aria-live="polite"></small>${submitBtn()}`,async()=>{
      await call('saveScope',{scope:selectedScope(),scopeApps:apps.value});
      render();
    });
  const boxes=$$('dialog input[name=scope]'),all=boxes[0],custom=boxes.at(-1);
  const apps=$('#scope-apps'),pick=$('#pick-scope-apps');
  const selectedScope=()=>boxes.filter(box=>box.checked).map(box=>box.value);
  function syncScope(){
    const scope=selectedScope();
    setText($('#scope-summary'),scopeSummary(scope));
    $('dialog [data-do="confirm"]').disabled=!scope.length;
    $('#modal-error').hidden=true;
  }
  function addCustom(){
    custom.checked=true;all.checked=false;syncScope();
  }
  for(const el of boxes)el.addEventListener('change',()=>{
    if(el===all){
      for(const box of boxes)box.checked=box===all;
    }else if(el.checked)all.checked=false;
    syncScope();
  });
  apps.addEventListener('input',addCustom);
  pick.addEventListener('click',async()=>{
    pick.disabled=true;
    try{
      const names=await call('pickScopeApps');
      if(!names.length || !apps.isConnected)return;
      const value=[...new Set([...apps.value.split('\n'),...names].filter(Boolean))].join('\n');
      if(value.length>apps.maxLength)throw new Error(tr('指定应用过多，请精简列表。'));
      apps.value=value;apps.scrollTop=apps.scrollHeight;addCustom();
    }catch(err){if(pick.isConnected)failure(err);}
    finally{pick.disabled=false;}
  });
  syncScope();
}
const chatModes=[['new','每次新建'],['reuse','沿用上次'],['remember','跨重启沿用']];
const modeName=mode=>tr(chatModes.find(([key])=>key===mode)?.[1]);
const modeHints={
  new:'每次打开官网首页，历史记录由网站管理。',
  reuse:'保留这个网站的页面，直到锁屏或退出拾句。',
  remember:'在本机加密保存可恢复的对话网址。没有独立链接时仅在本次运行期间沿用。'
};
function sessionFields(p){
  const mode=prefs.sites[p.id].mode;
  const choices=[['default',`${tr("跟随全局 ·")} `+modeName(prefs.webMode)],...chatModes];
  return `<label class="session-field between">${tr("网页会话")}<select id="site-mode">${choices.map(([key,label])=>
    `<option value="${key}" ${key===mode?'selected':''}>${tr(label)}</option>`).join('')}</select></label>
    <p class="hint" id="mode-hint">${tr(modeHints[p.webMode])}</p>`;
}
document.addEventListener('change',event=>{
  if(event.target.id==='site-mode')setText($('#mode-hint'),tr(modeHints[event.target.value]||modeHints[prefs.webMode]));
});
function webSession(id){
  const p=provider(id),state=prefs.webChats?.[id];
  const status=state==='saved'?tr('下次会打开上次保存的官网会话链接。'):
    state==='linked'?tr('已保存官网会话链接。重启后可以尝试接续。'):
    state==='live' && p.webMode==='remember'?tr('当前网页仅在本次运行期间可接续。'):
    state==='live'?tr('已打开官网页面。'):tr('下次提问将打开官网页面。');
  const delivery=p.canAutoSend?`<section class="site-send-option"><label class="between"><b>${icon('zap',15)}${tr("自动发送")}</b>
    <span class="switch"><input id="site-autosend" type="checkbox" role="switch" aria-label="${tr("自动发送")}" ${checked(p.autoSend)}><i></i></span></label>
    <p class="hint">${tr("单独提问或翻译时，向当前官网提交一次。请先确认网站允许自动操作，账号可能受限。")}</p></section>`:
    hint(tr('此网站限制自动访问，请在官网手动发送。'));
  const account=`<div class="profile-summary row">${logo(p,22)}<div class="clip"><b class="clip">${esc(p.name)}</b>${statusTag(p)}</div><span class="spacer"></span>${accountButton(p)}</div>`;
  showModal(tr('网页设置'),account+delivery+sessionFields(p)+
    `<label class="session-field between">${tr("网页缩放")}<select id="site-zoom">${prefs.webZoom.map(n=>
      `<option value="${n}" ${prefs.sites[id].zoom===n?'selected':''}>${n}%</option>`).join('')}</select></label>
    ${state?`<div class="session-note"><p>${status}</p></div>`:''}
    <p class="hint">${p.canAutoSend?tr('账号显示名在本机加密保存，退出登录后清除。'):tr('请在官网内查看和切换账号。')}</p>`,
    (state?`<button class="link" data-do="new-thread:${id}">${icon('plus',16)}${tr("新建会话")}</button>`:'')+submitBtn(),async()=>{
      const mode=$('#site-mode').value;
      const autoSend=$('#site-autosend')?.checked===true;
      const zoom=Number($('#site-zoom').value);
      await patch({sites:{[id]:{...prefs.sites[id],mode,autoSend,zoom}}});
      render();
    });
}
function settingsSection(){
  switch(settingTab){
    case 'web':return webSettings();
    case 'api':return apiSettings();
    case 'agents':return agentSettings();
    case 'actions':return (prefs.warning?`<p class="warn">${esc(prefs.warning)}</p>`:'')+
      list(setting('自动划词',tr('选中文字后，在光标旁显示工具栏。'),toggle('enabled',tr('自动划词'),prefs.monitoring)),
        scopeSetting(),
        setting('划词快捷键',prefs.shortcut&&!prefs.shortcutBound?tr('快捷键被占用或系统不支持，请更换。'):tr('开启划词时读取选区，关闭时打开主窗口。'),settingSelect('shortcut',tr('快捷键'),prefs.hotkeys.map(s=>[s,s?shortcutText(s):prefs.locale==='en'?'Off':'关闭']))),
        setting('最短选区',tr('选区太短或超过 24,000 字时不弹出。'),settingSelect('min',tr('最短选区'),[1,2,3,5,10].map(i=>[i,i+` ${tr("字符")}`]))),
        setting('自动收起',tr('鼠标悬停时暂停计时。'),settingSelect('duration',tr('自动收起'),[[5,tr('5 秒')],[10,tr('10 秒')],[20,tr('20 秒')],[0,tr('只在点外部时')]])),
      )+`<h3>${tr("提问与翻译")}</h3>`+
        list(setting('发送前确认',tr('发送前预览原文，含自动发送的网站。'),toggle('review',tr('发送前确认'))),
        setting('默认翻译为',tr('可在「操作与提示词」中设置互译语言。'),settingSelect('language',tr('默认翻译为'),actionConfig.modes.map(l=>[l,l==='auto'?tr('自动互译'):l]))))+
        `<h3>${tr("取词兼容性")}</h3>`+
        (prefs.platform==='linux'?hint(tr('Linux 使用主选区。Wayland 下若无法读取选区，请在主窗口粘贴。')):
          prefs.platform==='win32'?list(setting('兼容复制模式',tr('取词失败时尝试复制并还原剪贴板，可能触发网页复制事件或留下剪贴板历史。默认关闭。'),
            settingSelect('copyMode',tr('兼容复制模式'),[['off',prefs.locale==='en'?'Off':'关闭'],['browser',tr('仅浏览器')],['scope',tr('全部划词范围')]]))):
          list(setting('兼容复制模式',tr('辅助功能无法取词时尝试模拟复制。可能影响剪贴板和终端快捷键，默认关闭。'),toggle('fallback',tr('兼容复制模式')))));
    case 'prompts':return promptSettings();
    case 'style':return `<div class="style-sample"><div class="style-text">${tr("选中的文字会显示在这里")}</div><div class="rail">${prefs.actions.slice(0,3).map(a=>`<button tabindex="-1" disabled>${icon(a.icon)}${prefs.labels?actionLabel(a):''}</button>`).join('')}<i class="vline"></i>${logo(provider(prefs.primary),18)}${icon('ellipsis',16)}</div></div>
      <h3>${tr("主题")}</h3><div class="themes">${themes.map(([key,label])=>`<button class="${key===prefs.theme?'chosen':''}" aria-pressed="${key===prefs.theme}" data-do="theme:${key}"><i class="swatch ${key}"></i>${tr(label)}</button>`).join('')}</div>`+
      list(setting('界面语言',tr('更改菜单和内置操作的语言。'),settingSelect('locale','Language / 语言',[['zh-CN','简体中文'],['en','English']])),
        setting('显示工具名称',tr('关闭后仅显示图标。'),toggle('labels',tr('显示工具名称'))),
        setting('正文大小',tr('调整问题和回答的字号。'),settingSelect('size',tr('正文大小'),[14,15,16,18].map(i=>[i,i+' px']))));
    case 'privacy':return `<div class="privacy-note">${icon('shield-check',20)}<p>${tr("开启自动发送后，原文和指令会提交给所选网站。API 和 Agent 使用各自的服务。")}</p></div>`+
      list(setting('应用排除名单',prefs.blocked?tr('已配置自定义排除规则。'):tr('默认额外排除部分常见密码管理器。'),`<button class="outline" data-do="exclude">${tr("编辑")}</button>`),
        setting('关闭时清空窗口',prefs.clearOnClose?tr('点 × 结束当前对话并清空草稿，保留已有历史。'):tr('点 × 收起到托盘。再次打开可继续提问或编辑。'),toggle('clearOnClose',tr('关闭时清空窗口'))),
        setting('问答历史',recentHint(),settingSelect('recentMode',tr('问答历史'),[['session',tr('本次运行')],['disk',tr('本机加密')],['off',tr('不记录')]])),
        setting('管理记录',tr('最多 30 条。网页只记原文和网站名，回复与会话由官网管理。'),`<button class="outline" data-do="history">${tr("查看历史")}</button>`),
        setting('恢复默认偏好',tr('保留 API、Agent、网页登录和历史设置。'),`<button data-do="restore" class="outline">${tr("恢复默认")}</button>`))+
      `<div class="between about"><small>Kiteway Lens · v${esc(prefs.version)}</small><button class="link danger" data-do="quit">${icon('power',15)}${tr("退出拾句")}</button></div>`;
  }
}
function settings(){
  const localized=sections.map(([id,glyph,name])=>[id,glyph,tr(name)]);
  const shortNames=prefs.locale==='en'?{web:'Web',api:'API',agents:'Agent',actions:'Select',prompts:'Tools',style:'Look',privacy:'Data'}:{web:tr('网页'),api:'API',agents:'Agent',actions:tr('划词'),prompts:tr('操作'),style:tr('外观'),privacy:tr('隐私')};
  const [,,title]=localized.find(x=>x[0]===settingTab);
  const tabs=(label,items)=>`<div class="tab-group"><small>${label}</small>${items.map(([id,glyph,name])=>
    `<button data-do="tab:${id}" aria-label="${name}" title="${name}" aria-pressed="${settingTab===id}" class="${settingTab===id?'selected':''}">${icon(glyph,17)}<span class="nav-long">${name}</span><span class="nav-short">${shortNames[id]}</span></button>`).join('')}</div>`;
  return `<div class="settings" data-key="settings"><nav aria-label="${tr("设置分类")}">${tabs(tr('模型与服务'),localized.slice(0,3))}${tabs(tr('使用偏好'),localized.slice(3))}</nav>
    <section class="settings-body scroll" data-key="${settingTab}"><div class="between settings-title"><h2>${title}</h2>
    ${settingTab==='prompts'?'<button class="link" data-do="tool-reset">'+icon('rotate-ccw',14)+`${tr("恢复顺序")}</button>`:''}
    ${settingTab==='web'?'<button class="primary" data-do="new-site">'+icon('plus',16)+`${tr("添加网页模型")}</button>`:''}
    ${settingTab==='api'?'<button class="primary" data-do="new-api">'+icon('plus',16)+`${tr("添加 API")}</button>`:''}
    ${settingTab==='agents'?'<button class="primary" data-do="new-agent">'+icon('plus',16)+`${tr("连接 Agent")}</button>`:''}</div>
    ${settingsSection()}</section></div>`;
}
function disconnect(id){
  confirmChoice(`${tr("退出")} `+provider(id).name+'？',tr('将清除这个网站的本机登录、账号提示、缓存和会话关联，并关闭当前网页。其他网站和系统浏览器不受影响。'),tr('退出登录'),async()=>{
    await call('logout',id);
    if(chat) delete chat.thread[id];
    render();note(tr('已清除本机登录。'));
  });
}
async function settingsClick(k,id,b){
  switch(k){
    case 'tab':if(settingTab===id)return;settingTab=id;render();return;
    case 'default':await patch({primary:id});preferred=null;render();return;
    case 'theme':await patch({theme:id});render();return;
    case 'scope':return editScope();
    case 'site':return webSession(id);
    case 'new-site':return siteEditor();
    case 'edit-site':return siteEditor(id);
    case 'delete-site':return deleteSite(id);
    case 'preset-compare':return picker(prefs.compare,true,()=>note(tr('已更新常用对比组合。')),true);
    case 'new-api':return editApi();
    case 'edit-api':return editApi(id);
    case 'delete-api':return confirmChoice(`${tr("移除")} `+provider(id).name+'？',tr('会同时删除本机保存的该接口密钥，无法撤销。'),tr('确认移除'),async()=>{
      await call('removeApi',id);catalogs.delete(id);render();
    });
    case 'preset':return editApi(null,Number(id));
    case 'detect-local':return detectLocal(b);
    case 'detect-agents':return scanAgents();
    case 'new-agent':return editAgent();
    case 'connect':return editAgent(null,id);
    case 'edit-agent':return editAgent(id);
    case 'switch':return switchConnection(id);
    case 'delete-agent':return confirmChoice(`${tr("移除")} `+provider(id).name+'？',tr('结束此连接并移除拾句中的配置。已安装的程序和登录会保留。'),tr('确认移除'),async()=>{
      await call('removeAgent',id);catalogs.delete(id);render();
    });
    case 'switch-locale':await patch({locale:prefs.locale==='en'?'zh-CN':'en'});render();return;
    case 'move-up':case 'move-down':return moveAction(id,prefs.actionOrder.indexOf(id)+(k==='move-up'?-1:1));
    case 'tool-reset':await patch({actionOrder:[]});render();return;
    case 'edit-tool':case 'template':return editPrompt(id);
    case 'template-reset':{
      const a=prefs.actions.find(item=>item.id===id);
      resetFields(id,actionConfig.options(id),'auto');
      $('#template-title').value=a.defaultName;$('#template').value=promptText(a.prompt);
      $('#modal-error').hidden=true;updatePromptHint();return;
    }
    case 'exclude':return showModal(tr('应用排除名单'),`${hint(tr('每行填写一个程序名，例如 code.exe 或 Safari。部分 Linux 桌面不提供程序名，无法按应用过滤。'))}<textarea rows="6" aria-label="${tr("应用名单")}" id="blocked" maxlength="2000" placeholder="${tr("例如 notepad.exe")}">${esc(prefs.blocked)}</textarea>`,submitBtn(),async()=>{
      await patch({blocked:$('#blocked').value});render();
    });
    case 'restore':return confirmChoice(tr('恢复默认偏好？'),tr('将暂停自动划词并恢复界面、快捷键、提示词和默认模型。保留 API、Agent、网站和历史记录的保存方式。'),tr('恢复默认'),async()=>{
      await call('reset');preferred=null;
      if(chat){chat.language=prefs.language;chat.options={...prefs.actionOptions};await composeChat(chat);}
      render();
    });
  }
}
document.addEventListener('change',async event=>{
  const el=event.target,key=el.dataset.pref;
  if(el.dataset.sendSite){
    const id=el.dataset.sendSite;
    if(!provider(id)?.canAutoSend)return;
    el.disabled=true;
    try{await patch({sites:{[id]:{...prefs.sites[id],autoSend:el.checked}}});}
    catch(error){errorNote(error);}
    finally{
      el.disabled=false;
      el.checked=provider(id)?.autoSend===true;
      if(el.isConnected)render();
    }
    return;
  }
  if(!key) return;
  const value=el.type==='checkbox'?el.checked:typeof prefs[key]==='number'?Number(el.value):el.value;
  if(key==='recentMode'){
    el.value=prefs.recentMode;
    return changeRecentMode(value);
  }
  try {
    await patch(key==='copyMode'?{browserFallback:value==='browser',fallback:value==='scope'}:{[key]:value});
    if(key==='language'&&chat){
      chat.language=prefs.language;
      if(chat.action==='translate')await composeChat(chat);
    }
  } catch(error){
    if(el.type==='checkbox')el.checked=prefs[key];else el.value=prefs[key];
    errorNote(error);
  }
  finally {if(view==='settings')render();}
});
