'use strict';
const markdown=window.markdownit({html:false,linkify:false,breaks:true,typographer:false,maxNesting:16});
// Answers are inert. Never request an image or navigate based on model output.
markdown.renderer.rules.image=(tokens,i)=>esc(tokens[i].content);
markdown.renderer.rules.link_open=()=>'<span class="answer-link">';
markdown.renderer.rules.link_close=()=>'</span>';
// Keep copy controls outside the code so copied snippets contain only code.
markdown.renderer.rules.fence=(tokens,index)=>{
  const {info,content}=tokens[index];
  const label=info.trim().split(/\s/)[0].slice(0,36)||tr('代码');
  return `<div class="code-block"><div class="code-title row"><span class="clip">${esc(label)}</span>
    <button class="link" data-do="copy-code">${icon('copy',13)}${tr("复制代码")}</button></div>
    <pre><code>${esc(content)}</code></pre></div>\n`;
};
let chat=null,serial=0;
const selected=()=>chat.ids.map(provider).filter(Boolean);
const busy=()=>chat.ids.some(id=>chat.thread[id]?.loading);
const answered=id=>chat.thread[id]?.turns.some(t=>t.answer && !t.error);
function initThread(id){
  return chat.thread[id]??={turns:[],loading:false};
}
async function composeChat(session){
  const {action,text,language,options}=session;
  const version=session.composition=(session.composition||0)+1;
  const prompt=await call('compose',{action,text,language,options:options[action]});
  if(chat!==session||version!==session.composition)return false;
  session.prompt=prompt;
  return true;
}
const deliveryNotes={
  review:'确认后向下方官网发送一次。',
  ready:'正在打开官网…',sending:'正在定位官网输入框…',
  clicked:'已点击官网发送。请在下方查看回复和追问。',
  enter:'已在官网按下回车。请在下方确认发送结果并追问。',
  cancelled:'已停止单次发送。请在官网确认输入框和发送状态。',
  busy:'网页正在回答，未自动发送。',
  login:'请在官网完成登录或验证，再手动发送。',
  draft:'已保留网页草稿，未自动发送。',
  changed:'输入框已变化，请在网页确认。拾句不会再次发送。',
  unsupported:'该输入框不支持自动填入，请在官网手动发送。',
  ambiguous:'检测到多个输入框或发送按钮，已停止。请在官网手动发送。',
  unavailable:'未找到可用的输入框。请检查登录状态或手动发送。',
  unsent:'问题已填入，未找到可用的发送按钮，请手动确认。'
};
function currentDelivery(){
  const job=chat?.delivery;
  if(job&&chat.ids.length===1&&chat.ids[0]===job.id&&provider(job.id)?.autoSend&&chat.prompt===job.question)return job;
}
function webInstruction(){
  const job=currentDelivery();
  const hint=job?tr(deliveryNotes[job.status]):tr('对比时请在各官网手动发送。');
  return `<div class="web-instruction" role="status">${icon(job?'zap':'mouse-pointer-click',14)}<span>${esc(hint)}</span>
    ${job?.status==='review'?`<button class="soft" data-do="web-confirm">${tr("发送到官网")}</button>`:''}</div>`;
}
async function dispatchVisible(session,shown){
  if(!session||session!==chat||view!=='chat'||$('dialog')||shown?.length!==1)return;
  const job=currentDelivery();
  if(!job||job.status!=='ready'||shown[0]!==job.id)return;
  const mark=status=>{
    job.status=status;
    if(view==='chat'&&currentDelivery()===job)render();
  };
  if(Date.now()-job.created>12000){mark('cancelled');return;}
  mark('sending');
  try{
    const result=await call('webSubmit',{id:job.id,question:job.question,token:job.token});
    mark(deliveryNotes[result]?result:'cancelled');
  }catch{mark('cancelled');}
}
async function beginChat({action,text,ids,compare,fresh=false,restore,demo=false}){
  $('#toast').hidden=true;
  const session={action,text,ids,fresh,thread:{},language:prefs.language,options:{...prefs.actionOptions},prompt:'',follow:'',scope:'all',preview:false};
  chat=session;viewportSignature='';
  if(!await composeChat(session))return;
  if($('#followup'))$('#followup').value='';
  view='chat';
  if(restore)return loadConversation(session,restore);
  if(fresh&&!compare){
    for(const id of ids)if(provider(id)?.kind==='web')await call('forgetWebChat',id);
    if(chat!==session)return;
    session.fresh=false;
  }
  // Only an explicit new, single-site question creates a ticket. Opening a
  // history item, changing a setting or showing a comparison never does.
  if(!compare&&!demo&&ids.length===1&&provider(ids[0])?.autoSend){
    session.delivery={id:ids[0],question:session.prompt,token:crypto.randomUUID(),
      created:Date.now(),status:prefs.review?'review':'ready'};
  }
  if(compare){render();pickModels(true);}
  else startAnswers();
}
function startAnswers(){
  if(chat.delivery&&!currentDelivery())delete chat.delivery;
  chat.webReady=true;
  const missing=chat.ids.filter(id=>{
    if(provider(id)?.kind==='web')return false;
    const t=initThread(id);
    return !answered(id)||t.model!==provider(id).model||t.turns[0].question!==chat.prompt;
  });
  chat.pending=missing;
  if(prefs.review || !missing.length){
    render();
    if(selected().some(p=>p.kind==='web'))rememberChat(chat,true);
  }
  else sendPending();
}
function sendPending(){
  const ids=chat.pending||[];
  chat.pending=[];
  sendTo(ids,chat.prompt,false);
}
function pickModels(compare){
  const session=chat;
  const ids=compare?(chat.ids.length>1?chat.ids:[...new Set([chat.ids[0],...prefs.compare])].slice(0,3)):[chat.ids[0]];
  picker(ids,compare,async next=>{
    if(chat!==session)return;
    if(session.fresh){
      for(const id of next)if(provider(id)?.kind==='web')await call('forgetWebChat',id);
      session.fresh=false;
      if(chat!==session)return;
    }
    chat.ids=next;chat.scope='all';
    if(next.length>1)await call('columns',next.length);
    if(chat===session && view==='chat')startAnswers();
  });
}
// Size the heading to the selected action so other long names do not widen it.
function chatTitle(){
  const a=prefs.actions.find(x=>x.id===chat.action),disabled=busy()?'disabled':'';
  const o=chat.options[a.id];
  const translation=a.id==='translate';
  const rawTarget=translation?actionConfig.target(chat.text,chat.language,o):'';
  const target=tr(rawTarget);
  const auto=translation&&chat.language==='auto';
  const summary=optionSummary(a.id,o,chat.language);
  const caption=translation?(auto?`${tr("自动 →")} `:'')+target:summary.split(' · ')[0];
  const short=translation?languageName(rawTarget):'';
  const label=`${tr("本次设置 ·")} `+(auto?tr('译为')+target+' · ':'')+summary;
  return `<div class="row chat-title" aria-label="${tr("划词问答")}">
    <label class="title-select task" title="${tr("处理方式 ·")} ${esc(a.name)}">
      ${icon(a.icon,16)}<span class="clip">${esc(a.name)}</span>${icon('chevron-down',13)}
      <select id="action" aria-label="${tr("处理方式")}" ${disabled}>${prefs.actions.map(item=>`<option value="${item.id}" title="${esc(item.name)}" ${item.id===chat.action?'selected':''}>${icon(item.icon,15)}<span class="clip">${esc(item.name)}</span></option>`).join('')}</select>
    </label>
    <button class="title-select language action-options" data-do="action-options" aria-label="${esc(label)}" title="${esc(label)}" ${disabled}>
      ${icon('sliders-horizontal',14)}<span class="clip full-lang">${esc(caption)}</span>${short?`<span class="clip short-lang">${esc(short)}</span>`:''}
    </button></div>`;
}
function chatActions(){
  const multi=chat.ids.length>1,disabled=busy()?'disabled':'';
  return `<div class="row chat-actions">
    ${selected().some(p=>p.kind==='web')?`<button data-do="new-thread" aria-label="${tr("新会话")}" title="${multi?tr('为当前对比的网页模型另开会话，返回首页'):tr('新建会话，保留官网历史')}" ${disabled}>${icon('plus',16)}<span>${tr("新会话")}</span></button>`:''}
    ${multi?`<button data-do="single" title="${tr("切换到单模型")}" aria-label="${tr("单模型")}" ${disabled}>${icon('square',15)}<span>${tr("单模型")}</span></button>`:''}
    <button data-do="multi" aria-label="${multi?tr('调整对比'):tr('对比')}" title="${multi?tr('调整对比模型'):tr('对比多个模型')}" aria-pressed="${multi}" ${disabled}>
      ${icon('columns-2',16)}<span>${multi?tr('调整对比'):tr('对比')}</span></button>
  </div>`;
}
function chatView(){
  const multi=chat.ids.length>1;
  if(!chat.ids.includes(chat.visible))chat.visible=chat.ids[0];
  if(!multi&&provider(chat.ids[0]).kind==='web'){
    return `<section class="chat conversation web-chat ${chat.reading?'reading':''}" data-key="chat">
      <div class="boards count-1" data-key="boards">${webBoard(provider(chat.ids[0]),false)}</div></section>`;
  }
  const tabs=multi?`<div class="board-tabs" role="group" aria-label="${tr("查看对比回答")}">${selected().map(p=>
    `<button data-do="show-answer:${p.id}" aria-pressed="${chat.visible===p.id}" aria-controls="feed-${p.id}" title="${esc(types[p.kind].short+' · '+p.name+' · '+modelLabel(p))}">
      ${logo(p,16)}<span class="clip">${esc(p.name)}</span>${chat.thread[p.id]?.loading?'<i></i>':''}</button>`).join('')}</div>`:'';
  const web=selected().some(p=>p.kind==='web');
  const fromRecord=selected().find(p=>chat.thread[p.id]?.fromRecord);
  const context=fromRecord?`<div class="web-instruction">${icon('rotate-ccw-clock',15)}${fromRecord.kind==='agent'?tr('发送时新建 Agent 会话，附上最近问答。'):tr('发送追问时会附上最近问答。')}</div>`:'';
  const question=`<div class="source-row row">
    <div class="source-text" data-key="source-text">
      <button class="compact-query" data-do="preview" aria-expanded="${chat.preview}" title="${chat.preview?tr('收起原文'):tr('展开原文')}">
        ${icon('quote',16)}<span class="clip">${chat.preview?tr('原文'):esc(chat.text)}</span>
        ${icon(chat.preview?'chevron-up':'chevron-down',15)}</button>
      ${chat.preview?`<div class="original scroll" data-key="original">${esc(chat.text)}</div>`:''}
    </div>
    ${web?`<button class="primary copy-question" data-do="copy-question" aria-label="${tr("复制问题")}" title="${tr("复制问题后，在官网粘贴并发送")}">${icon('copy',15)}<span>${tr("复制问题")}</span></button>`:''}
    ${chat.pending?.length?`<button data-do="ask" class="primary">${icon('send-horizontal',15)}${web?`${tr("发送给")} `+chat.pending.length+` ${tr("个接口")}`:tr('发送')+(chat.pending.length>1?`${tr("给")} `+chat.pending.length+` ${tr("个模型")}`:'')}</button>`:''}
    </div>`;
  const active=selected().filter(p=>p.kind!=='web'&&answered(p.id)&&!chat.thread[p.id].ended);
  const all=active.length>1;
  // A faster provider shouldn't become the sole follow-up target.
  if(chat.scope!=='all' && !active.some(p=>p.id===chat.scope))chat.scope='all';
  const follow=selected().every(p=>p.kind==='web')?'':`<footer class="row follow">
    ${multi&&active.length&&(!web||all)?`<select id="scope" aria-label="${tr("追问对象")}">${all?`<option value="all" ${chat.scope==='all'?'selected':''}>${tr("全部已回答")}</option>`:''}
      ${active.map(p=>`<option value="${p.id}" title="${esc(p.name)}" ${chat.scope===p.id?'selected':''}><span class="clip">${esc(p.name)}</span></option>`).join('')}</select>`:''}
    <textarea rows="1" id="followup" aria-label="${tr("继续追问")}" maxlength="${prefs.maxPrompt}" placeholder="${web?tr('仅追问 API 或 Agent…'):tr('继续追问…')}" ${!active.length&&!busy()?'disabled':''}>${esc(chat.follow)}</textarea>
    <span class="follow-key" aria-hidden="true">Enter ${icon('corner-down-left',13)}</span>
    <button class="primary send" id="send-follow" data-do="follow" aria-label="${tr("发送追问")}" title="${tr("Enter 发送，Shift + Enter 换行")}" ${busy()||!active.length?'disabled':''}>${icon('arrow-up',19)}</button>
  </footer>`;
  return `<section class="chat ${multi?'comparison':'conversation'}" data-key="chat">
    ${question}${context}${web?webInstruction():''}${tabs}<div class="boards count-${chat.ids.length}" data-key="boards">${selected().map(p=>board(p,multi)).join('')}</div>${follow}
  </section>`;
}
function readingHeader(){
  const p=selected()[0],zoom=prefs.sites[p.id].zoom;
  const step=(key,delta,name)=>`<button class="ib" data-do="web-zoom:${delta}" title="${name}" aria-label="${name}" ${prefs.webZoom.includes(prefs.webZoom[prefs.webZoom.indexOf(zoom)+delta])?'':'disabled'}>${icon(key,15)}</button>`;
  return `<header class="reading-header">
    <button class="reading-exit" data-do="read-close" title="${tr("退出专注阅读")}">${icon('shrink',16)}${tr("退出阅读")}</button>
    <div class="reading-site row">${logo(p,16)}<b class="clip">${esc(p.name)}</b><small class="clip" data-address="${p.id}">${esc(p.host||new URL(p.home).host)}</small></div>
    <span class="spacer"></span>
    <div class="row zoom-level">${step('minus',-1,tr('缩小网页'))}
      <button data-do="web-zoom:0" title="${tr("还原到 100%")}">${zoom}%</button>${step('plus',1,tr('放大网页'))}</div>
    <div class="row window-tools"><i class="vline"></i>${btn('pin',prefs.pinned?'pin-off':'pin',prefs.pinned?tr('取消置顶'):tr('窗口置顶'),prefs.pinned?'on':'')+
      btn('minimize','minus',tr('最小化'))+btn('maximize',expanded?'minimize-2':'maximize-2',expanded?tr('还原'):tr('放大'))+btn('close','x',tr('收起到托盘'),'danger-hover')}</div>
  </header>`;
}
function webTools(p,host){
  // No permanent delivery banner. Surface only a required action or failure.
  const job=currentDelivery(),status=job?.status;
  const handled=['clicked','enter'].includes(status),pending=['sending','ready'].includes(status);
  const message=status&&!handled&&!pending;
  const caption=pending?tr('发送中'):p.autoSend?tr('自动发送'):tr('手动发送');
  const label=p.canAutoSend?tr('自动发送与会话设置'):tr('网页会话设置');
  const delivery=job?tr(deliveryNotes[status]):p.autoSend?tr('下次单独提问时自动发送'):tr('复制问题，在官网粘贴发送');
  const domain=new URL(p.home).host;
  return `<div class="board-title row web-tools">
      <button class="switch-provider" data-do="single" title="${tr("切换模型 ·")} ${esc(host)}">${logo(p,18)}<strong class="clip">${esc(p.name)}</strong>${icon('chevron-down',12)}</button>
      <button class="web-session ${p.autoSend?'enabled':''}" data-do="session:${p.id}" aria-label="${label}" title="${esc(delivery+' · '+label)}">
        ${icon(handled?'check':p.autoSend?'zap':'sliders-horizontal',14)}<span>${caption}</span></button>
      <small class="chat-account clip" data-identity="${p.id}" hidden></small>
      <small class="web-address clip" data-address="${p.id}" data-origin="${esc(domain)}">${esc(host)}</small>
      <span class="spacer"></span>
      <button class="web-original" data-do="preview" aria-label="${tr("查看原文")}" aria-expanded="${chat.preview}" title="${chat.preview?tr('收起原文'):tr('查看原文')}">${icon('quote',15)}<span>${tr("原文")}</span></button>
      <button class="copy-question ${!p.autoSend?'soft':''}" data-do="copy-question" aria-label="${tr("复制问题")}" title="${tr("复制问题")}">${icon('copy',15)}<span>${tr("复制问题")}</span></button>
      <button class="direct-entry" data-do="direct-entry" aria-label="${tr("直接回答")}" title="${tr("用 Agent 或 API 直接回答")}">${icon('zap',14)}<span>${tr("直接回答")}</span></button>
      <i class="vline"></i>${btn('reload-web:'+p.id,'rotate-ccw',tr('重新打开官网'))}
      <button class="web-read" data-do="web-read" title="${tr("专注阅读与网页缩放")}" aria-label="${tr("专注阅读与网页缩放")}">${icon('expand',15)}<span>${tr("阅读")}</span></button>
    </div>
    ${chat.preview||status==='review'?`<div class="original scroll" data-key="original">${esc(chat.text)}</div>`:''}
    ${message?webInstruction():''}`;
}
function webBoard(p,multi){
  const host=p.host||new URL(p.home).host;
  const ready=!!chat.webReady;
  return `<article class="board web-board" data-key="${p.id}" data-current="${p.id===chat.visible}">
    ${chat.reading?'':!multi?webTools(p,host):`<div class="board-title row">
      <button class="switch-provider" data-do="${multi?'session:'+p.id:'single'}" title="${esc(p.name)} · ${esc(host)}" ${busy()?'disabled':''}>
        ${logo(p,19)}<strong class="clip">${esc(p.name)}</strong>${icon('chevron-down',13)}</button>
      <small class="chat-account clip" data-identity="${p.id}" hidden></small><small class="clip web-address" data-address="${p.id}" data-origin="${esc(new URL(p.home).host)}">${esc(host)}</small><span class="spacer"></span>
      ${btn('reload-web:'+p.id,'rotate-ccw',tr('重新打开官网'))}
      <button class="web-session" data-do="session:${p.id}" title="${tr("设置网页会话")}">${icon('message-square-text',15)}<span>${tr("会话")}</span></button>
    </div>`}
    <div class="web-surface" id="feed-${p.id}" ${ready?'data-web-view="'+p.id+'"':''}>
      ${ready?`<div class="web-placeholder"><span>${icon('globe',20)}${tr("正在打开官网…")}</span></div>
        <div class="web-failure" hidden><p>${tr("网页未能打开。请检查网络或登录状态。")}</p>
          <div class="row"><button class="soft" data-do="reload-web:${p.id}">${tr("重新打开")}</button>
          <button class="outline" data-do="login:${p.id}">${tr("打开登录窗口")}</button></div></div>`:`<span>${tr("选择要对比的网站")}</span>`}
    </div></article>`;
}
// Viewport changes only describe geometry. One-shot delivery is consumed
// separately after the main process confirms a single attached site.
let viewportQueued=false,viewportSignature='';
const viewportObserver=new ResizeObserver(()=>queueViewport());
function syncViewport(){
  const slots=[];
  // Occlusion can report a hidden document on Windows while the window is
  // still shown. The main process already checks both hidden and minimized.
  if(view==='chat'&&!$('dialog')){
    for(const el of $$('[data-web-view]')){
      if(getComputedStyle(el).visibility!=='visible')continue;
      const r=el.getBoundingClientRect();
      if(r.width<80||r.height<36)continue;
      slots.push({id:el.dataset.webView,x:Math.round(r.left),y:Math.round(r.top),
        width:Math.round(r.width),height:Math.round(r.height)});
    }
  }
  const signature=JSON.stringify(slots);
  if(signature===viewportSignature)return;
  viewportSignature=signature;
  const session=chat;
  call('webViewport',slots).then(shown=>dispatchVisible(session,shown)).catch(error=>{viewportSignature='';if(slots.length)errorNote(error);});
}
function queueViewport(force=false){
  if(force)viewportSignature='';
  if(viewportQueued)return;
  viewportQueued=true;
  // A covered renderer can suspend animation frames indefinitely. Coalesce
  // changes in this event without waiting for a compositor frame.
  queueMicrotask(()=>{viewportQueued=false;syncViewport();});
}
function layoutSites(){
  viewportObserver.disconnect();
  for(const el of $$('[data-web-view]'))viewportObserver.observe(el);
  if(view!=='chat'||$('dialog')||!$('[data-web-view]'))syncViewport();
  else queueViewport();
}
window.addEventListener('resize',()=>queueViewport());
document.addEventListener('visibilitychange',()=>queueViewport(true));
function board(p,multi){
  if(p.kind==='web')return webBoard(p,multi);
  const t=initThread(p.id);
  const active={...p,model:t.model??p.model};
  const mode=modelLabel(active),nameOnly=modelLabel({...active,effort:''});
  const effort=p.effort?`<span class="effort-tag">${tr("推理")} ${esc(strengthLabel(p.effort))}</span>`:'';
  const disabled=busy()?'disabled':'';
  const name=logo(p,21)+`<strong class="clip">${esc(p.name)}</strong>`;
  const providerButton=multi?`<button class="switch-provider" data-do="site:${p.id}" title="${esc(p.name)} · ${esc(mode)}" ${disabled}>
      <span class="board-name">${name}</span><span class="tab-caption">${tr("当前模型")}</span><span class="model-divider"></span><small class="clip">${esc(nameOnly)}</small>${effort}${icon('chevron-down',13)}</button>`:
    `<button class="switch-provider" data-do="single" title="${tr("换模型 ·")} ${esc(p.name)}" ${disabled}>${name}${icon('chevron-down',13)}</button>
      <span class="model-divider"></span>
      <button class="switch-model" data-do="site:${p.id}" title="${tr("模型和推理强度 ·")} ${esc(mode)}" ${disabled}>
        <span class="clip">${esc(nameOnly)}</span>${effort}${icon('chevron-down',13)}</button>`;
  return `<article class="board" data-key="${p.id}" data-current="${p.id===chat.visible}">
    <div class="board-title row${nameOnly.length+p.name.length>26?' long-model':''}">
      ${providerButton}
      <span class="spacer"></span>
      <button class="ib feed-jump" data-do="jump" aria-controls="feed-${p.id}" hidden>${icon('arrow-down',16)}</button>
      ${t.loading?`<button class="stop" data-do="stop:${p.id}">${icon('square',11)}${tr("停止")}</button>`:
       typeTag(p.kind)}
    </div>
    <div id="feed-${p.id}" class="feed scroll" aria-label="${esc(p.name)} ${tr("的回答")}" tabindex="0">${feed(p,t)}</div></article>`;
}
function recovery(p,t,turn,last){
  const retry=t.ended?tr('重新开始'):tr('重试');
  const message=turn.error;
  const chooseService=p.kind==='agent'&&!turn.follow&&!answered(p.id);
  return `<aside class="warn recovery" data-key="recovery">
    <div class="issue-text" role="status">${icon('info',16)}<span>${esc(message)}</span></div>
    ${last?`<div class="row issue-actions">
      <button class="primary" data-do="retry:${p.id}">${icon('rotate-ccw',14)}${retry}</button>
      ${chat.ids.length===1?`<button class="outline" data-do="${chooseService?'direct-entry':'single'}">${icon('arrow-left-right',14)}${chooseService?tr('换个服务'):tr('换个模型')}</button>`:''}
    </div>`:''}
  </aside>`;
}
function feed(p,t){
  const id=p.id;
  const body=t.turns.map((turn,index)=>{
    const key=id+','+index;
    const last=index===t.turns.length-1;
    return `<div class="turn" data-key="turn-${turn.token}">
      ${turn.follow?`<p class="user-text">${esc(turn.question)}</p>`:''}
      ${turn.answer?`<div class="answer">${markdown.render(turn.answer)}</div>`:''}
      ${turn.error?recovery(p,t,turn,last):''}
      ${turn.loading?`<div id="stream-${id}" class="answer progress" role="status">${turn.partial?esc(turn.partial):`<i></i><i></i><i></i>${tr("正在生成回答…")}`}</div>`:
      turn.answer?`<div class="turn-tools row"><button class="link copy-answer" data-do="copy-turn:${key}" title="${tr("复制回复")}">${icon('copy',14)}${tr("复制")}</button>
        ${last&&!turn.follow&&!turn.error?`<button class="link" data-do="retry:${id}">${icon('rotate-ccw',13)}${tr("重新回答")}</button>`:''}
        </div>`:''}
    </div>`;
  }).join('');
  return body||`<div class="waiting">${icon('message-square-text',25)}<strong>${tr("等待发送")}</strong>
    <p>${chat.pending?.includes(id)?tr('确认原文后点击发送。'):tr('选择模型即可提问。')}</p></div>`;
}
// The first page of a complete reply should be readable even for a provider
// that returns the entire answer in one chunk. Keep following actual streams.
const readingPositions=new WeakMap();
function captureReading(session){
  if(!session)return;
  const positions=readingPositions.get(session)||new Map();
  for(const el of $$('.feed')){
    const last=el.lastElementChild;
    if(!last?.classList.contains('turn'))continue;
    positions.set(el.closest('.board').dataset.key,{
      key:last.dataset.key,top:el.scrollTop,
      waiting:!!last.querySelector('.progress i'),
      atEnd:el.scrollHeight-el.clientHeight-el.scrollTop<32
    });
  }
  readingPositions.set(session,positions);
}
function syncJump(el){
  const button=el.closest('.board')?.querySelector('.feed-jump');
  if(!button)return;
  const depth=el.scrollHeight-el.clientHeight;
  button.hidden=depth<64;
  if(button.hidden)return;
  const up=depth-el.scrollTop<24;
  if(button.dataset.up===String(up))return;
  button.dataset.up=String(up);
  button.setAttribute('aria-label',button.title=up?tr('回到开头'):tr('跳到末尾'));
}
const feedObserver=new ResizeObserver(changes=>{
  for(const {target} of changes)syncJump(target);
});
function restoreReading(session){
  const positions=readingPositions.get(session);
  feedObserver.disconnect();
  for(const el of $$('.feed')){
    const last=el.lastElementChild;
    const old=positions?.get(el.closest('.board').dataset.key);
    if(last?.classList.contains('turn')){
      if(old?.key===last.dataset.key && (!old.atEnd || old.waiting)){
        el.scrollTop=old.top;
      }else if(old?.key===last.dataset.key){
        el.scrollTop=el.scrollHeight;
      }else{
        // History and comparison can open on a long final turn.
        const offset=last.getBoundingClientRect().top-el.getBoundingClientRect().top;
        el.scrollTop+=Math.max(0,offset-10);
      }
    }
    syncJump(el);
    feedObserver.observe(el);
  }
}
document.addEventListener('scroll',e=>{
  if(e.target.classList?.contains('feed'))syncJump(e.target);
},true);
function receive({id,token,text,replace}){
  const turn=chat?.thread[id]?.turns.at(-1);
  if(turn?.token!==token || !turn.loading) return;
  turn.partial=replace?text:turn.partial+text;
  const el=$('#stream-'+id);
  if(!el) return;
  const area=el.closest('.feed');
  const wasWaiting=!!el.querySelector('i');
  const follow=area.scrollHeight-area.clientHeight-area.scrollTop<32;
  if(!replace&&!wasWaiting&&el.firstChild?.nodeType===Node.TEXT_NODE)el.firstChild.appendData(text);
  else el.textContent=turn.partial;
  if(follow && !(wasWaiting&&el.offsetHeight>area.clientHeight))area.scrollTop=area.scrollHeight;
  syncJump(area);
}
function sendTo(ids,question,follow){
  if(!question.trim()) return note(tr('请先输入要询问的内容。'));
  const jobs=[];
  for(const id of ids){
    const t=initThread(id);
    if(t.loading || provider(id)?.kind==='web')continue;
    const turn={token:String(++serial),question,follow,partial:'',loading:true};
    if(!follow){delete t.fromRecord;t.turns=[];t.model=provider(id).model;t.ended=false;}
    t.turns.push(turn);
    t.loading=true;
    jobs.push({id,t,turn});
  }
  render();
  if(jobs.length)rememberChat(chat,true);
  for(const job of jobs){
    const el=document.getElementById('feed-'+job.id);
    if(el)el.scrollTop=el.scrollHeight;
    requestAnswer(chat,job);
  }
}
async function requestAnswer(session,{id,t,turn}){
  const {question,follow}=turn;
  try {
    turn.answer=await call('ask',{id,question,token:turn.token,follow,fromRecord:t.fromRecord});
    delete t.fromRecord;
  }catch(e){
    t.ended=follow && !t.fromRecord && provider(id)?.kind!=='api';
    turn.error=e.message+(t.ended?` ${tr("本列对话已结束，重新开始将发送原问题。")}`:'');
    turn.answer=turn.partial;
  }
  finally {
    t.loading=turn.loading=false;
    turn.partial='';
    if(session===chat)rememberChat(session);
    if(view==='chat' && session===chat)render();
  }
}
async function chatClick(k,id,b){
  switch(k){
    case 'jump':{
      const feed=b.closest('.board')?.querySelector('.feed');
      if(feed)feed.scrollTop=b.dataset.up==='true'?0:feed.scrollHeight;
      return;
    }
    case 'show-answer':
      if(!chat.ids.includes(id))return;
      chat.visible=id;queueViewport();
      for(const board of $$('.board'))board.dataset.current=String(board.dataset.key===id);
      for(const button of $$('.board-tabs button'))button.setAttribute('aria-pressed',String(button===b));
      return;
    case 'action-options':return currentOptions();
    case 'load-defaults':return resetFields(id,prefs.actionOptions[id],prefs.language);
    case 'single':return pickModels(false);
    case 'multi':return pickModels(true);
    case 'site':return switchConnection(id,()=>startAnswers());
    case 'read-close':case 'web-read':
      chat.reading=k==='web-read';render();return;
    case 'web-zoom':{
      const site=chat.ids[0],settings=prefs.sites[site],levels=prefs.webZoom;
      const zoom=id==='0'?100:levels[levels.indexOf(settings.zoom)+Number(id)];
      if(zoom&&zoom!==settings.zoom){
        await patch({sites:{[site]:{...settings,zoom}}});
        if(view==='chat'&&chat.reading)syncHeader();
      }
      return;
    }
    case 'web-confirm':{
      const job=currentDelivery();
      if(job?.status!=='review')return;
      job.status='ready';job.created=Date.now();
      render();queueViewport(true);return;
    }
    case 'copy-question':{
      const session=chat;
      await call('copy',session.prompt);
      if(session!==chat||!b.isConnected)return;
      setText(b.querySelector('span'),tr('已复制'));
      b.classList.add('copied');
      setTimeout(()=>{if(b.isConnected){setText(b.querySelector('span'),tr('复制问题'));b.classList.remove('copied');}},1900);
      return;
    }
    case 'preview':chat.preview=!chat.preview;return render();
    case 'ask':return sendPending();
    case 'stop':b.disabled=true;return call('stop',id);
    case 'retry':{
      const t=initThread(id),last=t.turns.at(-1);
      if(!last||t.loading)return;
      if(t.ended || !last.follow) return sendTo([id],chat.prompt,false);
      t.turns.pop();
      return sendTo([id],last.question,true);
    }
    case 'follow':{
      const q=chat.follow.trim();
      if(!q) return $('#followup').focus();
      const ids=chat.scope==='all'?chat.ids.filter(id=>answered(id)&&!chat.thread[id].ended):[chat.scope];
      chat.follow='';
      $('#followup').value='';
      return sendTo(ids,q,true);
    }
    case 'copy-turn':{
      const [p,n]=id.split(',');
      await call('copy',chat.thread[p].turns[n].answer);return note(tr('已复制回复。'));
    }
  }
}
document.addEventListener('change',async e=>{
  if(view!=='chat') return;
  const {id,value}=e.target;
  if(id==='scope')chat.scope=value;
  if(id==='action'){
    const current=chat;
    current.action=value;
    if(await composeChat(current).catch(errorNote) && view==='chat')startAnswers();
  }
});
