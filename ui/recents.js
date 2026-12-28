'use strict';
// A selection alone never creates a record. The first request or opening a
// website starts one. Updates carry only the visible original and plain turns.
const recentSignature=session=>JSON.stringify([session.action,session.prompt,session.ids.map(id=>[id,provider(id)?.model,provider(id)?.effort])]);
function rememberChat(session,started=false){
  if(prefs.recentMode==='off')session.private=true;
  if(session!==chat || session.private)return;
  const signature=recentSignature(session);
  const create=session.recentSignature!==signature;
  if(create&&!started)return;
  if(create){
    session.recentSignature=signature;
    session.recentKey=crypto.randomUUID();
  }
  const sources=session.ids.flatMap(id=>{
    if(provider(id)?.kind==='web')return [{id}];
    const thread=session.thread[id];
    if(session.pending?.includes(id)||!thread?.turns.length)return [];
    const turns=thread.turns.slice(-24).map(turn=>({
      follow:turn.follow?turn.question:'',answer:(turn.answer||'').slice(0,300000),
      incomplete:!!turn.error||!!turn.loading||turn.answer?.length>300000
    }));
    return [{id,turns,truncated:thread.turns.length>turns.length}];
  });
  if(!sources.length)return;
  const key=session.recentKey;
  call('recentSave',{key,create,action:session.action,text:session.text,sources}).then(()=>{
    const pane=$('#recent-list');
    if(pane)loadRecent(pane).catch(failure);
  }).catch(e=>{
    if(session===chat&&key===session.recentKey){
      if(create)session.recentSignature=null;
      errorNote(e);
    }
  });
}
function recentHint(){
  if(prefs.recentMode==='disk')return tr('在这台电脑上加密保存原文、API 和 Agent 问答。重启后可查看。');
  if(prefs.recentMode==='off')return tr('不保存问答历史。重新开启后，从下一次新提问开始记录。');
  return tr('只在内存中保留最近问答。锁屏或退出拾句时清空。');
}
function changeRecentMode(mode){
  if(mode===prefs.recentMode)return;
  const apply=async()=>{
    await call('recentMode',mode);
    render();
  };
  if(mode==='disk')return confirmChoice(tr('在本机加密保存历史？'),tr('将保存已有和今后的原文、API 与 Agent 问答，最多 30 条。网页只记原文和网站名。使用此系统账户的人可在拾句中查看。'),tr('加密保存'),apply);
  if(mode==='off')return confirmChoice(tr('关闭并清空历史？'),tr('将删除拾句的全部问答历史。当前窗口与官网记录不受影响。'),tr('清空并关闭'),apply);
  if(prefs.recentMode==='disk')return confirmChoice(tr('仅保留本次运行的历史？'),tr('这台电脑上的加密历史文件将删除。当前记录会留到锁屏或退出拾句。'),tr('仅保留本次'),apply);
  return apply().catch(errorNote);
}
function recentTime(time,full=false){
  const d=new Date(time),today=new Date();
  const clock=d.toLocaleTimeString(prefs.locale,{hour:'2-digit',minute:'2-digit',hour12:false});
  if(!full && d.toDateString()===today.toDateString())return clock;
  return d.toLocaleDateString(prefs.locale,{month:'numeric',day:'numeric',...((full||today.getFullYear()!==d.getFullYear())?{year:'numeric'}:{})})+' '+clock;
}
function recentMatch(row,q){
  const match=s=>s?.toLowerCase().includes(q);
  return !q||match(row.text)||match(row.title)||row.sources.some(s=>
    match(types[s.kind]?.name)||match(s.name)||match(s.model)||(s.effort&&match(`${tr("推理")} `+strengthLabel(s.effort)))||s.turns.some(t=>match(t.answer)||match(t.follow)));
}
function recentRows(rows,query){
  const q=query.trim().toLowerCase();
  const entries=rows.filter(r=>recentMatch(r,q));
  if(!entries.length){
    const off=prefs.recentMode==='off';
    const title=off?tr('历史记录已关闭'):q?tr('没有找到相关记录'):tr('还没有历史记录');
    const hint=off?tr('在隐私设置中选择保存方式。'):q?tr('试试其他关键词或模型名称。'):tr('提问后可在这里查找。网页只记原文和网站名。');
    return `<div class="recent-empty">${icon(q?'search':'rotate-ccw-clock',25)}<b>${title}</b><p>${hint}</p></div>`;
  }
  return entries.map(row=>{
    const action=prefs.actions.find(a=>a.id===row.action);
    const first=row.sources[0];
    const sources=row.sources.length===1?[types[first.kind]?.short,first.name,first.model,first.effort?`${tr("推理")} `+strengthLabel(first.effort):''].filter(Boolean).join(' / '):row.sources.map(s=>types[s.kind].short+' · '+s.name).join('、');
    const rounds=Math.max(...row.sources.map(s=>s.turns.length));
    const web=row.sources.every(s=>s.kind==='web');
    const info=[row.title,rounds>1?rounds+` ${tr("轮")}`:'',sources,web?tr('仅原文'):''].filter(Boolean).join(' · ');
    return `<div class="recent-row" data-key="${row.key}" data-tool="${esc(row.action)}">
      <button class="recent-open" data-do="recent-open:${row.key}">
        <span class="recent-glyph">${icon(action?.icon||'message-square-text',17)}</span>
        <span class="recent-summary"><b class="clip">${esc(row.text.slice(0,170))}</b><small class="clip" title="${esc(info)}">${esc(info)}</small></span>
        <time title="${recentTime(row.time,true)}">${recentTime(row.time)}</time>
      </button>${btn('recent-delete:'+row.key,'trash',tr('删除这条记录'),'danger-hover')}</div>`;
  }).join('');
}
function renderRecent(pane,rows){
  if(!pane.isConnected)return;
  pane.rows=rows;
  syncMarkup(pane,recentRows(rows,$('#recent-search').value));
  $('[data-do="recent-clear"]').disabled=!rows.length;
}
async function loadRecent(pane){
  const rows=await call('recentList');
  renderRecent(pane,rows);
}
async function showHistory(query=''){
  if($('dialog')&&!$('.recent-pane')&&!$('dialog').recentConfirm){
    throw new Error(tr('请先完成或关闭当前窗口，再打开历史记录。'));
  }
  const disk=prefs.recentMode==='disk',off=prefs.recentMode==='off';
  const mode=off?tr('未记录'):disk?tr('本机加密 · 最多 30 条'):tr('本次运行 · 锁屏或退出清空');
  showModal(tr('历史记录'),`<section class="recent-pane">
    <div class="recent-search">${icon('search',16)}<input type="search" id="recent-search" aria-label="${tr("搜索历史")}" placeholder="${tr("搜索原文、回答或模型")}" value="${esc(query)}" autocomplete="off" autofocus></div>
    <div id="recent-list" class="scroll" aria-label="${tr("最近问答")}"></div></section>`,
    `<button class="recent-mode" data-do="recent-privacy" title="${tr("更改历史保存方式")}">${icon(disk?'lock-keyhole':'settings-2',15)}${mode}</button>
      <span class="spacer"></span><button class="link danger" data-do="recent-clear" disabled>${tr("清空")}</button>`);
  const pane=$('#recent-list'),input=$('#recent-search');
  input.addEventListener('input',()=>{
    if(pane.rows){renderRecent(pane,pane.rows);pane.scrollTop=0;}
  });
  input.focus({preventScroll:true});
  try{await loadRecent(pane);}
  catch(e){
    if(!pane.isConnected)return;
    $('[data-do="recent-clear"]').disabled=false;
    failure(e);
  }
}
function loadConversation(session,{row,source}){
  const t=initThread(source.id);
  t.model=source.model;
  t.fromRecord=row.key;
  t.turns=source.turns.map(turn=>({
    token:String(++serial),follow:!!turn.follow,question:turn.follow||session.prompt,answer:turn.answer
  }));
  // Continuing one column from a comparison creates a separate conversation.
  if(row.sources.length===1){
    session.recentKey=row.key;
    session.recentSignature=recentSignature(session);
  }
  session.webReady=true;
  session.pending=[];
  render();
  $('#followup')?.focus();
}
async function resumeConversation(row,source){
  if(chat&&busy())throw new Error(tr('请先等当前回答结束。'));
  const resume=async()=>{
    const dialog=$('.modal-body');
    await call('recentResume',{key:row.key,id:source.id});
    if(!dialog?.isConnected)return;
    closeModal(false);
    await beginChat({action:row.action,text:row.text,ids:[source.id],restore:{row,source}});
  };
  if(chat)return confirmChoice(tr('切换到这条历史？'),tr('将结束当前对话并丢弃未发送的追问。打开记录后，你可以编辑并发送下一条追问。'),tr('切换'),resume);
  return resume();
}
function recentSource(source,index,active){
  const p=provider(source.id);
  const web=source.kind==='web';
  const iconHtml=p?logo(p,18):icon(web?'globe':source.kind==='agent'?'bot':'plug-zap',17);
  const resume=source.resumable&&!active?`<button class="soft" data-do="recent-resume:${index}" title="${tr("载入这列问答，发送时附上最近的对话")}">${icon('message-square-text',14)}${tr("继续追问")}</button>`:'';
  const title=`<div class="recent-source-title">${iconHtml}<strong class="clip">${esc(source.name)}</strong>${typeTag(source.kind)}<small class="recent-model clip" title="${esc(source.model)}">${esc(source.model)}</small>${source.effort?`<small class="effort-tag">${tr("推理")} ${esc(strengthLabel(source.effort))}</small>`:''}${resume}</div>`;
  if(web)return `<section class="recent-source">${title}
    <p class="recent-web">${tr("拾句只保留原文。发送过的问题和回复请在官网历史中查看。")}</p>
    ${p?.kind==='web'?`<button class="outline" data-do="login:${p.id}">${icon('external-link',14)}${tr("打开官网")}</button>`:''}</section>`;
  return `<section class="recent-source">${title}
    ${source.truncated?`<p class="hint">${tr("这段对话较长，只保留了部分内容。")}</p>`:''}
    ${source.turns.map((turn,i)=>`<div class="recent-turn">
      ${turn.follow?`<p class="recent-question">${esc(turn.follow)}</p>`:''}
      ${turn.answer?`<div class="answer">${markdown.render(turn.answer)}</div>`:''}
      ${turn.incomplete?`<small>${tr("尚未收到完整回复")}</small>`:''}
      ${turn.answer?`<button class="link" data-do="recent-copy:${index},${i}">${icon('copy',14)}${tr("复制回复")}</button>`:''}
    </div>`).join('')}</section>`;
}
function recentDetail(row,query=''){
  const active=chat?.recentKey===row.key;
  showModal(row.title,`<section class="recent-pane recent-detail">
    <div class="between"><small>${recentTime(row.time,true)}</small><button class="link" data-do="recent-copy:original">${icon('copy',14)}${tr("复制原文")}</button></div>
    <p class="recent-question">${esc(row.text)}</p>${row.sources.map((source,i)=>recentSource(source,i,active)).join('')}</section>`,
    `<button class="link" data-do="recent-back">${icon('arrow-left',15)}${tr("全部记录")}</button>
    <span class="spacer"></span>${btn('recent-delete:'+row.key,'trash',tr('删除这条记录'),'danger-hover')}
    <button class="primary" data-do="${active?'recent-current':'recent-reuse'}">${active?tr('回到问答'):tr('放回输入框')}</button>`);
  Object.assign($('.recent-detail'),{row,query});
}
async function recentClick(k,id,b){
  const detail=$('.recent-detail'),row=detail?.row;
  const query=detail?.query||$('#recent-search')?.value||'';
  switch(k){
    case 'recent-privacy':return openSettings('privacy');
    case 'recent-back':return showHistory(query);
    case 'recent-open':return recentDetail($('#recent-list').rows.find(item=>item.key===id),query);
    case 'recent-resume':return resumeConversation(row,row.sources[id]);
    case 'recent-current':
      closeModal();
      if(view==='settings')await back();
      return;
    case 'recent-copy':{
      const [p,i]=id.split(',');
      await call('copy',id==='original'?row.text:row.sources[p].turns[i].answer);
      if(b.isConnected){
        b.innerHTML=icon('check',14)+tr('已复制');
        setTimeout(()=>{if(b.isConnected)b.innerHTML=icon('copy',14)+(id==='original'?tr('复制原文'):tr('复制回复'));},1400);
      }
      return;
    }
    case 'recent-reuse':{
      if(chat && busy())throw new Error(tr('请先等当前回答结束，或复制原文。'));
      const reuse=async()=>{
        const body=$('.modal-body');
        if(chat){await call('end');if(!body?.isConnected)return;chat=null;}
        closeModal(false);
        draft=row.text;view=previous='home';render();
        $('#draft').value=draft;$('#draft').focus();
      };
      if(chat||(draft.trim()&&draft!==row.text))return confirmChoice(tr('放回输入框？'),
        tr('将离开当前页面，用这条原文替换输入框里的文字。你可以编辑后再发送。'),tr('放回原文'),reuse);
      return reuse();
    }
    case 'recent-delete':
    case 'recent-clear':{
      const all=k==='recent-clear';
      confirmChoice(all?tr('清空全部历史？'):tr('删除这条记录？'),tr('只删除拾句里的记录。当前问答和官网历史会保留。'),all?tr('全部清空'):tr('删除'),async()=>{
        await call('recentRemove',all?null:id);
        if(chat&&(all||chat.recentKey===id))chat.private=true;
        if($('dialog')?.recentConfirm)await showHistory(all?'':query);
      });
      $('dialog').recentConfirm=true;
      return;
    }
  }
}
