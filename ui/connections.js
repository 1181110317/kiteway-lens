'use strict';
// API and CLI model lists live only in this window. Never cache keys or prompts.
const catalogs=new Map();
const connectionTitle=p=>p.kind==='api'?tr(protocols.names[p.protocol]):p.engine==='acp'?'ACP':p.flag==='stream-json'?'Claude Code':p.engine==='codex'?'Codex':'ACP · '+p.engine;
const primaryChoice=id=>`<label class="checkline"><input id="primary" type="checkbox" ${id===prefs.primary?'checked disabled':''}>${id===prefs.primary?tr('当前默认'):tr('设为默认')}</label>`;
const strengthLabel=value=>prefs.locale==='en'&&value==='none'?'Off':tr(reasoning.label(value));
const effortCaption=(p,data=catalogs.get(p.id))=>{
  if(p.effort)return strengthLabel(p.effort);
  const suggested=p.model?data?.models.find(m=>m.id===p.model)?.effort:data?.effort;
  return suggested?strengthLabel(suggested)+tr('（默认）'):tr('默认');
};
const agentLabel=p=>p.model||catalogs.get(p.id)?.current||tr('跟随默认模型');
const modelLabel=p=>p.kind==='web'?(p.autoSend?tr('自动发送'):tr('手动发送')):
  (p.kind==='agent'?agentLabel(p):p.model)+(p.effort?` ${tr("· 推理")} `+strengthLabel(p.effort):'');
function effortChoices(p,id,catalog,selected){
  const row=catalog?.models.find(m=>m.id===id);
  const original=!id||catalog?.current===id;
  const {levels,actual,hint:rawHint}=p.kind==='api'?reasoning.options(p.protocol||'openai',id,row):{
    levels:row?.levels||(original?catalog?.levels:null)||[],
    actual:!id?catalog?.effort:row?.effort,
    hint:catalog?tr('该模型未提供可选强度'):tr('正在读取…')
  };
  const hint=tr(rawHint);
  const items=[['',(p.kind==='api'?tr('跟随服务默认'):tr('跟随默认'))+(actual?' · '+strengthLabel(actual):'')]];
  for(const v of levels)items.push([v,prefs.locale==='en'&&strengthLabel(v).toLowerCase()===v?strengthLabel(v):strengthLabel(v)+' · '+v]);
  if(selected&&!levels.includes(selected))items.push([selected,strengthLabel(selected)+(catalog?` ${tr("· 已保存")}`:' · '+selected)]);
  const disabled=!levels.length&&!selected;
  if(disabled)items[0][1]=hint;
  return {items,disabled,hint:p.kind==='api'||disabled?hint:actual?`${tr("默认推理强度 ·")} `+actual:tr('跟随默认时不传递强度参数')};
}
function quickEffort(p){
  const {items,disabled,hint}=effortChoices(p,p.model,catalogs.get(p.id),p.effort);
  return `<label class="quick-effort" title="${esc(`${tr("推理强度 ·")} `+hint)}">
    ${icon('sliders-horizontal',14)}<span>${tr("推理")}<span class="wide-caption">${tr("强度")}</span></span>
    <select data-quick-effort="${p.id}" aria-label="${esc(p.name)} ${tr("推理强度")}" ${disabled?'disabled':''}>
      <button type="button"><selectedcontent></selectedcontent></button>
      ${items.map(([value,name])=>`<option value="${value}" ${value===(p.effort||'')?'selected':''}>
        <span class="effort-short">${esc(!value?(disabled?tr('不可调'):tr('默认')):strengthLabel(value))}</span><span class="effort-full">${esc(name)}${!value&&!disabled?`<small>${esc(hint)}</small>`:''}</span>
      </option>`).join('')}
    </select></label>`;
}
document.addEventListener('change',async e=>{
  const target=e.target,id=target.dataset.quickEffort;
  if(!id)return;
  const p=provider(id);
  if(p?.kind!=='api')return;
  target.disabled=true;
  try{
    await changeModel(p,p.model,target.value);
    if(target.isConnected)render();
  }catch(error){target.value=p.effort||'';errorNote(error);}
  finally{target.disabled=false;}
});
function effortField(model,p){
  const field=document.createElement('label'),select=document.createElement('select');
  const api=p.kind==='api',editing=model.id==='api-model';
  field.className='reasoning-field row';
  field.append(markup(icon('sliders-horizontal',14)+`<span>${tr("推理强度")}</span>`),select);
  select.setAttribute('aria-label',p.name?p.name+` ${tr("推理强度")}`:tr('推理强度'));
  select.id=model.id?model.id.replace(/-model$/,'-effort'):'effort-'+p.id;
  select.dataset.effortFor=p.id||'editor';
  (model.closest('.model-field')||model.closest('.web-options')).after(field);
  const source=document.createElement('small');
  if(api){
    source.className='effort-source clip';
    field.insertBefore(source,select);
    source.id=select.id+'-source';
    select.setAttribute('aria-describedby',source.id);
  }
  let data;
  const update=(catalog,choice=select.value)=>{
    data=catalog;
    const target=editing?{...p,protocol:$('#api-protocol').value}:p;
    const id=(editing&&$('#api-manual').value.trim())||model.value;
    const {items,disabled,hint}=effortChoices(target,id,data,choice);
    select.replaceChildren(...items.map(([value,text])=>new Option(text,value)));
    select.value=choice||'';
    select.disabled=disabled;
    field.title=hint;
    source.textContent=disabled?'':hint;
    field.classList.toggle('locked',disabled);
  };
  model.addEventListener('change',()=>{if(editing)$('#api-manual').value='';update(data,'');});
  if(editing)$('#api-manual').addEventListener('input',()=>update(data,''));
  update(catalogs.get(p.id),p.effort||'');
  return {update,value:()=>select.value};
}
async function loadHomeModel(){
  const p=provider(preferred)||provider(prefs.primary);
  if(!p||p.kind!=='agent'||p.bin||!['codex','claude'].includes(p.engine)||catalogs.has(p.id)||homeLoading.has(p.id))return;
  homeLoading.add(p.id);
  try{
    const data=await fetchModels(p);
    if(view!=='home'||$('dialog')||p.id!==(preferred||prefs.primary))return;
    catalogs.set(p.id,data);
    const model=$('.composer .provider-choice'),strength=$('.composer .home-effort');
    if(model){setText(model.querySelector('.home-identity'),agentLabel(p));model.title=`${tr("换模型 ·")} `+p.name+' · '+agentLabel(p);}
    if(strength)setText(strength.querySelector('span'),`${tr("推理 ·")} `+effortCaption(p,data));
  }catch{/* Opening the model chooser allows a fresh probe. */}
  finally{homeLoading.delete(p.id);}
}
const homeLoading=new Set();
function connectionRow(p){
  const agent=p.kind==='agent',kind=agent?'agent':'api',active=prefs.primary===p.id;
  const info=connectionTitle(p);
  const detail=agent?(p.name===info?({claude:'Stream JSON',codex:'App Server'}[p.engine]||'ACP'):info):
    ({openai:'Chat Completions',responses:'Responses',anthropic:'Messages',gemini:'Gemini',ollama:'Ollama'}[p.protocol]||info);
  return `<div class="connected model row kind-${kind}" data-key="${p.id}">
    <span class="model-icon">${logo(p,23)}</span>
    <div class="connection-name clip" title="${esc(p.name)}"><b class="clip">${esc(p.name)}</b>${active?`<small class="tag">${tr("默认")}</small>`:''}
      <small class="clip" title="${esc(info+' · '+(p.base||p.bin||''))}">${esc(detail)}${!agent&&p.hasKey?` ${tr("· 已加密")}`:''}</small></div>
    <div class="connection-controls row"><button data-do="switch:${p.id}" class="model-menu" title="${tr("模型和推理强度 ·")} ${esc(modelLabel(p))}"><span class="clip">${esc(agent?modelLabel(p):p.model)}</span>${icon('chevron-down',13)}</button>
      ${agent?'':quickEffort(p)}</div>
    <div class="row model-actions">
      ${previous==='home'?`<button data-do="use-connection:${p.id}" class="link" title="${tr("回到首页，使用这个模型提问")}">${tr("提问")}</button>`:''}
      ${btn('default:'+p.id,'star',active?tr('当前默认模型'):tr('设为默认模型'),active?'on':'')}
      ${btn('edit-'+kind+':'+p.id,'pencil',`${tr("编辑")} `+p.name)}
      ${btn('delete-'+kind+':'+p.id,'trash',`${tr("移除")} `+p.name,'danger-hover')}
    </div></div>`;
}
function apiSettings(){
  return hint(prefs.apis.length?tr('点击模型名切换模型。推理强度默认由服务决定。'):tr('选择服务，读取模型列表和可用的推理强度。'))+
    (prefs.apis.length?list(...prefs.apis.map(connectionRow)):'')+
    `<div class="between service-heading"><h3>${tr("本地服务")}</h3><button class="link" data-do="detect-local">${icon('search',15)}${tr("检测本机")}</button></div>
    <div class="service-grid">${protocols.presets.slice(0,4).map(([name,protocol,base],index)=>`<button class="outline service" data-do="preset:${index}">
      <span class="service-icon">${icon(['box','monitor','cpu','server'][index],18)}</span><span class="clip"><b>${tr(name)}</b><small>${protocol==='ollama'?tr('原生'):tr('OpenAI 兼容')} · ${new URL(base).port}</small></span>${icon('plus',14)}</button>`).join('')}</div>
    <p class="hint" id="detection" role="status">${tr("仅检测上述本机端口，读取可用模型。")}</p>
    <h3>${tr("云端服务")}</h3><div class="cloud-presets">${protocols.presets.slice(4).map(([name],i)=>`<button class="outline" data-do="preset:${i+4}">${i<4?logo(provider(['gpt','deepseek','claude','gemini'][i]),17):icon('layers-2',16)}${tr(name)}</button>`).join('')}</div>
    <p class="hint">${tr("密钥通过系统密钥服务保存。费用由服务提供方收取。")}</p>`+compareShortcut();
}
function compareShortcut(){
  return `<button class="link" data-do="preset-compare">${icon('columns-2',15)}${tr("常用对比组合")}</button>`;
}
async function detectLocal(button){
  const status=$('#detection');
  button.disabled=true;
  setText(status,tr('正在读取本机模型…'));
  try{
    const found=await call('detectLocal');
    if(!button.isConnected)return;
    for(const [index,b] of $$('.service-grid .service').entries()){
      const result=found.find(r=>r.index===index);
      b.classList.toggle('available',!!result);
      const [,protocol,base]=protocols.presets[index];
      setText(b.querySelector('small'),result?result.count+` ${tr("个模型 ·")} `+new URL(base).port:
        (protocol==='ollama'?tr('原生'):tr('OpenAI 兼容'))+' · '+new URL(base).port);
    }
    setText(status,found.length?`${tr("检测到")} `+found.length+` ${tr("个服务，点击上方服务选择模型。")}`:tr('未读到模型。请启动服务，或添加自定义地址和密钥。'));
  }catch(e){if(button.isConnected)setText(status,e.message);}
  finally{button.disabled=false;}
}
function modelField(prefix){
  return `<div class="model-field"><div class="between"><label for="${prefix}-model">${tr("模型")}</label>
    <small class="clip" id="${prefix}-status" role="status"></small></div>
    <div class="row api-choices"><select id="${prefix}-model" aria-label="${tr("选择模型")}"></select>
    <button type="button" class="outline" data-do="${prefix==='api'?'models':'refresh-models'}" title="${tr("重新读取模型")}">${icon('refresh-cw',15)}${tr("刷新")}</button>
    <button type="button" id="${prefix}-find" class="ib" hidden title="${tr("搜索模型")}" aria-label="${tr("搜索模型")}" aria-expanded="false">${icon('search',16)}</button></div>
    <div id="${prefix}-filter" hidden><input type="search" maxlength="180" placeholder="${tr("搜索模型名称或 ID")}" aria-label="${tr("搜索模型名称或 ID")}"></div></div>`;
}
function modelOptions(select,data,agent,value){
  const options=[],rows=data?.models||[];
  if(agent)options.push(new Option(tr('跟随 Agent 默认')+(data?.current?' · '+data.current:''),''));
  if(value&&!rows.some(row=>row.id===value))options.push(new Option(value,value));
  for(const {id,name} of rows)options.push(new Option(name&&name!==id?name+' · '+id:id,id));
  if(!options.length)options.push(new Option(tr('等待获取模型'),''));
  for(const [index,option] of options.entries()){
    const text=document.createElement('span');
    text.className='model-option';
    option.title=option.textContent;
    if(agent&&!option.value){
      const label=document.createElement('span');
      label.className='model-default';label.textContent=tr('跟随默认模型');
      text.append(label);
      if(data?.current){
        const actual=document.createElement('span');
        actual.className='model-resolved';actual.textContent=data.current;
        text.append(' · ',actual);
      }
    }else{
      const row=rows[index-(options.length-rows.length)];
      if(row?.name&&row.name!==row.id){
        const secondary=document.createElement('span');
        secondary.className='model-id';secondary.textContent=row.id;
        text.append(row.name,secondary);
      }else text.textContent=option.textContent;
    }
    option.replaceChildren(text);
  }
  // Limit only the trigger's text, leaving the full label in the open list.
  const display=document.createElement('button');
  display.type='button';display.className='model-display';
  display.append(document.createElement('selectedcontent'));
  select.replaceChildren(display,...options);
  if(value||agent)select.value=value||'';
  select.title=select.selectedOptions[0]?.textContent||'';
}
async function fetchModels(p){
  if(p.kind==='agent')return call('agentModels',p);
  return call('models',p);
}
function catalogField(prefix,p,form){
  const select=$('#'+prefix+'-model'),button=select.nextElementSibling,status=$('#'+prefix+'-status');
  const agent=p.kind==='agent',strength=effortField(select,p);
  const find=$('#'+prefix+'-find'),filter=$('#'+prefix+'-filter'),search=filter.querySelector('input');
  let generation=0,delay,latest;
  function setSearch(visible){
    filter.hidden=!visible;
    find.setAttribute('aria-expanded',String(visible));
    search.value='';
    for(const option of select.options)option.hidden=false;
    if(visible)search.focus();
  }
  find.addEventListener('click',()=>{
    setSearch(filter.hidden);
    if(filter.hidden&&latest)state(latest.models.length+` ${tr("个模型")}`);
  });
  search.addEventListener('input',()=>{
    const query=search.value.trim().toLowerCase();
    for(const option of select.options){
      option.hidden=!!query&&!option.textContent.toLowerCase().includes(query);
    }
    const first=[...select.options].find(x=>!x.hidden);
    if(first&&query){
      if(select.value!==first.value){select.value=first.value;select.dispatchEvent(new Event('change'));}
    }
    state(first?`${tr("找到")} `+[...select.options].filter(x=>!x.hidden).length+` ${tr("项")}`:tr('未找到匹配模型，保留当前选择'));
  });
  function state(message,loading=false,error=false){
    setText(status,message);status.title=message;status.classList.toggle('failed',error);
    button.classList.toggle('loading',loading);
    button.disabled=loading;
  }
  function reset(value='',message='',data){
    generation++;clearTimeout(delay);latest=data;
    modelOptions(select,data,agent,value);
    strength.update(data,generation===1?p.effort||'':'');
    find.hidden=select.options.length<8;setSearch(false);
    state(message);
    $('#modal-error').hidden=true;
  }
  async function read(){
    clearTimeout(delay);
    if(!select.isConnected)return;
    const next=++generation,start=performance.now(),draft=form();
    $('#modal-error').hidden=true;
    state(tr('正在获取…'),true);
    try{
      const data=await fetchModels(draft);
      if(!select.isConnected||next!==generation)return;
      latest=data;
      modelOptions(select,data,agent,select.value);
      strength.update(data);
      find.hidden=select.options.length<8;setSearch(false);
      state(data.models.length?data.models.length+` ${tr("个模型 ·")} `+Math.round(performance.now()-start)+' ms':tr('未公布目录，可跟随默认'));
    }catch(e){
      if(select.isConnected&&next===generation){
        if(!latest&&!strength.value())strength.update({models:[]});
        state(e.message,false,true);
      }
    }
  }
  select.addEventListener('change',()=>{select.title=select.selectedOptions[0]?.textContent||'';});
  button.addEventListener('click',read);
  reset(p.model,'',catalogs.get(p.id));
  return {reset,read,effort:strength.value,queue:()=>{clearTimeout(delay);delay=setTimeout(read,600);},
    save:id=>{if(latest)catalogs.set(id,latest);else catalogs.delete(id);}};
}
function editApi(id,preset){
  const p=provider(id)||{kind:'api',protocol:'openai',stream:true};
  showModal(id?tr('编辑 API 模型'):tr('添加 API 模型'),`<div class="connection-fields">
    <div class="field-pair"><label>${tr("服务")}<select id="api-preset"><option value="">${tr("自定义")}</option>
      ${protocols.presets.map(([name],i)=>`<option value="${i}">${tr(name)}</option>`).join('')}</select></label>
    <label>${tr("接口协议")}<select id="api-protocol">${Object.entries(protocols.names).map(([key,name])=>`<option value="${key}" ${p.protocol===key?'selected':''}>${tr(name)}</option>`).join('')}</select></label></div>
    <label>${tr("接口地址")}<input type="url" id="api-base" maxlength="2048" value="${esc(p.base)}" placeholder="${tr("例如 http://127.0.0.1:1234/v1")}"></label>
    <small id="api-routes" class="clip"></small>
    <div class="field-pair"><label>${tr("显示名称")}<input id="api-name" maxlength="40" value="${esc(p.name)}" placeholder="${tr("默认使用主机名")}"></label>
    <label>${tr("API 密钥")}<input type="password" id="api-key" autocomplete="new-password" maxlength="8192" placeholder="${p.hasKey?tr('已加密，留空保留'):tr('本地无鉴权可留空')}"></label></div>
    ${p.hasKey?`<label class="checkline"><input id="clear-key" type="checkbox">${tr("移除已保存的密钥")}</label>`:''}
    ${modelField('api')}
    <details class="advanced"><summary>${tr("手动指定模型与输出选项")}</summary>
      <div class="field-pair"><label>${tr("手动指定模型 ID")}<input id="api-manual" maxlength="180" placeholder="${tr("优先使用此处填写的 ID")}"></label>
      <label>${tr("最大输出 tokens")}<input id="api-limit" type="number" min="1" max="1000000" value="${p.maxTokens||''}" placeholder="${tr("默认")}"></label></div>
      <label class="checkline"><input id="api-stream" type="checkbox" ${checked(p.stream)}>${tr("流式显示回答")}</label>
    </details></div>`,primaryChoice(id)+submitBtn(),async()=>{
      const input=form();
      const saved=await call('saveApi',input);
      field.save(saved);
      savedConnection(input,tr('API 模型'));
    });
  const base=$('#api-base'),key=$('#api-key'),name=$('#api-name'),protocol=$('#api-protocol'),presetEl=$('#api-preset');
  const manual=$('#api-manual'),select=$('#api-model'),stream=$('#api-stream'),route=$('#api-routes');
  let userProtocol=!!id;
  const address=()=>p.base===base.value&&p.protocol===protocol.value?p.base:protocols.editorAddress(base.value,protocol.value);
  function form(){
    let host='';
    try{host=new URL(address()).host;}catch{}
    return {id,kind:'api',base:address(),protocol:protocol.value,key:key.value,name:name.value.trim()||host,
      model:manual.value.trim()||select.value,effort:$('#api-effort')?.value||'',clear:!!$('#clear-key')?.checked,primary:$('#primary').checked,
      stream:stream.checked,maxTokens:$('#api-limit').value};
  }
  const field=catalogField('api',p,form);
  // A manually entered ID must also be visible when Advanced is collapsed.
  let prior;
  manual.addEventListener('input',()=>{
    const id=manual.value.trim();
    if(prior===undefined)prior=select.value;
    select.querySelector('[data-manual]')?.remove();
    if(id&&![...select.options].some(o=>o.value===id)){
      const option=new Option(id,id);
      option.dataset.manual='';option.title=id;
      select.add(option,0);
    }
    select.value=id||prior;
    if(select.selectedIndex<0)select.selectedIndex=0;
    select.title=select.selectedOptions[0]?.textContent||'';
    if(!id){prior=undefined;select.dispatchEvent(new Event('change'));}
  });
  select.addEventListener('change',()=>{
    select.querySelector('[data-manual]:not(:checked)')?.remove();prior=undefined;
  });
  function preview(){
    const path=protocols.routes(protocol.value,'',stream.checked);
    let root='';
    try{root=new URL(protocols.base(address(),protocol.value)).pathname.replace(/\/$/,'');}catch{}
    const text=`${tr("模型")}  `+root+path.list+`     ${tr("·     问答")}  `+root+path.chat;
    setText(route,text);route.title=text;
  }
  function local(){
    try{return ['127.0.0.1','localhost','[::1]'].includes(new URL(address()).hostname);}catch{return false;}
  }
  function detectPreset(){
    const i=protocols.presets.findIndex(([,type,url])=>url===address()&&type===protocol.value);
    presetEl.value=i<0?'':String(i);
  }
  function changed(){
    prior=undefined;manual.value='';field.reset('',tr('请确认地址可信后读取'));preview();
    if(local())field.queue();
  }
  function choosePreset(){
    const [label,type,url]=protocols.presets[presetEl.value]||['','openai',''];
    userProtocol=!!url;
    base.value=url;key.value='';protocol.value=type;
    if(!id)name.value=tr(label);
    changed();
    if(local())field.read();
    else if(url)key.focus();
  }
  presetEl.addEventListener('change',choosePreset);
  protocol.addEventListener('change',()=>{
    // A key typed for one connection cannot drift to another protocol.
    userProtocol=true;key.value='';detectPreset();changed();
  });
  base.addEventListener('input',()=>{
    if(!userProtocol)protocol.value=protocols.suggest(base.value)||'openai';
    key.value='';detectPreset();changed();
  });
  key.addEventListener('input',()=>field.reset('',tr('填写后自动读取')));
  key.addEventListener('change',()=>{
    if(base.value)field.queue();
  });
  $('#clear-key')?.addEventListener('change',()=>{field.reset();if(local())field.queue();});
  stream.addEventListener('change',preview);
  preview();
  if(preset!=null){presetEl.value=String(preset);choosePreset();}
  else if(id){detectPreset();field.read();}
  else field.reset('',tr('填写地址或选择服务'));
}
function savedConnection(input,type){
  if(input.id&&chat)delete chat.thread[input.id];
  if(input.primary)preferred=null;
  render();note(type+tr('已保存。'));
}
let detectedAgents=[];
function agentSettings(){
  return hint(tr('沿用本机登录，选择程序即可读取模型。'))+
    (prefs.agents.length?list(...prefs.agents.map(connectionRow)):'')+
    `<div class="between service-heading"><h3>${tr("本机程序")}</h3><button class="link" data-do="detect-agents">${icon('refresh-cw',15)}${tr("重新检测")}</button></div>
    <div class="service-grid" id="agent-grid">${agentCards()}</div>
    <p class="hint">${tr("只连接可信程序。拾句从空目录启动 Agent，不批准工具请求。网络、权限和计费沿用程序设置。")}</p>`+
    compareShortcut();
}
function agentCards(){
  return detectedAgents.map(a=>`<button class="outline service ${a.path?'available':''}" data-do="connect:${a.id}" title="${esc(a.path||tr(a.name))}">
    <span class="service-icon">${logo({...a,kind:'agent'},20)}</span><span class="clip"><b>${esc(tr(a.name))}</b>
    <small>${a.path?tr('已检测到'):a.id==='acp'?tr('自定义程序'):tr('手动选择程序')}</small></span>${icon('plus',15)}</button>`).join('');
}
async function scanAgents(){
  const grid=$('#agent-grid');
  if(!grid)return;
  try{
    const result=await call('agentList');
    if(!grid.isConnected)return;
    detectedAgents=result;
    syncMarkup(grid,agentCards());
  }catch(e){if(grid.isConnected)errorNote(e);}
}
async function editAgent(id,engineId){
  if(!detectedAgents.length)detectedAgents=await call('agentList');
  if(view!=='settings'||settingTab!=='agents')return;
  const p=provider(id)||{kind:'agent'};
  const engineId0=p.engine||engineId||detectedAgents.find(a=>a.path)?.id||'acp';
  const first=detectedAgents.find(a=>a.id===engineId0);
  showModal(id?tr('编辑 Agent'):tr('连接 Agent'),`<div class="connection-fields">
    <div class="field-pair"><label>${tr("Agent 类型")}<select id="agent-engine">
      ${detectedAgents.map(a=>`<option value="${a.id}" ${first.id===a.id?'selected':''}>${esc(tr(a.name))}</option>`).join('')}</select></label>
      <label>${tr("显示名称")}<input id="agent-name" maxlength="40" value="${esc(p.name||tr(first.name))}"></label></div>
    <div class="exec-box"><div class="between">
      <b class="row" id="agent-title"></b>
      <button type="button" id="pick-agent" class="link">${tr("选择程序")}</button></div>
      <small id="agent-path"></small></div>
    <label id="agent-args" hidden>${tr("ACP 启动参数")}<select id="agent-flag">
      ${['','acp','--acp','--experimental-acp'].map(flag=>`<option value="${flag}" ${p.flag===flag?'selected':''}>${flag||tr('无参数')}</option>`).join('')}</select></label>
    ${modelField('agent')}
    <p class="hint">${tr("读取模型会启动所选程序。提问和追问使用该程序的登录与额度，关闭对话会结束本次连接。")}</p>
    </div>`,primaryChoice(id)+submitBtn(),async()=>{
      const input=form(),saved=await call('saveAgent',input);
      field.save(saved);savedConnection(input,'Agent');
    });
  const type=$('#agent-engine'),name=$('#agent-name'),flag=$('#agent-flag'),pick=$('#pick-agent');
  let bin=p.bin||'';
  function form(){
    return {id,kind:'agent',engine:type.value,bin,name:name.value,flag:flag.value,model:$('#agent-model').value,effort:$('#agent-effort')?.value||'',primary:$('#primary').checked};
  }
  const field=catalogField('agent',p,form);
  function sync(firstLoad=false){
    const engine=detectedAgents.find(a=>a.id===type.value);
    const exe=bin||engine.path;
    $('#agent-args').hidden=engine.id!=='acp';
    syncMarkup($('#agent-title'),logo({...engine,kind:'agent'},18)+(exe?tr('已找到程序'):tr('未选择程序'))+' · '+(engine.command&&['claude','codex'].includes(engine.id)?engine.flag:'ACP'));
    setText($('#agent-path'),exe||`${tr("选择已安装的")} `+tr(engine.name)+` ${tr("命令行程序")}`);
    $('dialog [data-do="confirm"]').disabled=!exe;
    if(!firstLoad)field.reset('','');
    if(exe)field.read();
    else call('cancelAgentProbe').catch(errorNote);
  }
  type.addEventListener('change',()=>{
    bin='';flag.value='';name.value=tr(detectedAgents.find(a=>a.id===type.value).name);
    sync();
  });
  flag.addEventListener('change',()=>sync());
  pick.addEventListener('click',async()=>{
    const engine=type.value;
    pick.disabled=true;
    try{
      const result=await call('pickAgent',engine);
      if(!pick.isConnected||type.value!==engine||!result)return;
      bin=result;
      if(engine==='acp'&&name.value===tr('其他 ACP'))name.value=bin.split(/[\\/]/).pop().replace(/\.(exe|cmd|bat)$/i,'').slice(0,40);
      sync();
    }catch(e){if(pick.isConnected)failure(e);}
    finally{pick.disabled=false;}
  });
  sync(true);
}
async function changeModel(p,value,effort=''){
  if(p.model===value&&(p.effort||'')===effort)return false;
  await call('selectModel',{id:p.id,model:value,effort});
  if(chat&&!(view==='settings'&&p.kind==='api'&&value===p.model))delete chat.thread[p.id];
  return true;
}
function switchConnection(id,apply){
  const p=provider(id);
  showModal(p.name+` ${tr("· 模型与推理")}`,`<div class="connection-fields">
    <div class="row">${logo(p,21)}<b class="clip">${esc(connectionTitle(p))}</b></div>
    ${modelField('switch')}
    <p class="hint">${apply?tr('更改模型或强度后会重新回答原问题，其他列保持不变。'):tr('更改将在下次提问时生效。')}</p></div>`,submitBtn(apply?tr('切换并提问'):tr('保存')),async()=>{
      const changed=await changeModel(p,$('#switch-model').value,field.effort());
      field.save(id);
      if(changed&&apply)return apply();
      render();
    });
  const field=catalogField('switch',p,()=>p);
  field.read();
}
// Opening this chooser lists saved connections and installed programs only.
// A model catalog is requested on selection. No question is sent until submit.
async function directPicker(){
  const current=view==='chat'?chat:null;
  if(current&&(busy()||current.ids.length!==1))return;
  const retry=current&&selected()[0]?.kind!=='web';
  if(retry&&(answered(current.ids[0])||!current.thread[current.ids[0]]?.turns.at(-1)?.error))return;
  const origin=view;
  const text=current?current.text:draft.trim();
  const keep=()=>view===origin && (current?current===chat:draft.trim()===text);
  const installed=await call('agentList');
  if(!keep()||$('dialog'))return;
  const saved=prefs.providers.filter(p=>p.kind!=='web');
  const local=installed.filter(a=>a.path&&!saved.some(p=>p.engine===a.id&&!p.bin))
    .map(a=>({kind:'agent',engine:a.id,name:tr(a.name),model:'',path:a.path,logo:a.logo}));
  const sources=[...saved,...local].filter(p=>!retry||p.id!==current.ids[0]);
  const row=(p,index)=>`<label class="choice direct-choice">
    ${logo(p,21)}<span class="clip"><b>${esc(p.name)}</b>
      <small title="${esc(p.path||p.base||p.bin||'')}">${p.id?esc(modelLabel(p)):tr('本机已安装 · 跟随默认模型')}</small></span>
    <span class="spacer"></span>
    <input type="radio" name="direct-choice" value="${index}"></label>`;
  const groups=providerGroups(sources,sources[0]?.kind).map(({kind,rows})=>
    `<section class="kind-${kind}" data-group="${kind}">
      <div class="pick-heading">${icon(types[kind].icon,15)}<h3>${types[kind].name}</h3><small>${types[kind].caption}</small></div>
      ${rows.map(p=>row(p,sources.indexOf(p))).join('')}</section>`).join('');
  let choice,field;
  const willSend=text&&!prefs.review;
  const asDefault=`<label class="checkline" title="${tr("下次划词提问时使用此服务")}"><input id="direct-default" type="checkbox" ${checked(!retry)}>${tr("设为默认")}</label>`;
  showModal(retry?tr('换个服务'):tr('直接回答'),`<section class="direct-setup">
    ${text?`<div class="direct-original row">${icon('quote',15)}<span class="clip">${esc(text)}</span></div>`:''}
    <p class="hint">${sources.length?(retry?tr('确认后将原问题发送给所选服务，使用它的额度。默认仅本次切换。'):tr('选择服务和模型，提问会使用该服务的额度。')):tr('没有其他可选服务。可以添加 API，或连接本机安装的 Agent 程序。')}</p>
    <div class="direct-options">${groups}</div>
    <div id="direct-field" class="connection-fields" hidden></div>
    <div class="row direct-more"><button class="link" data-do="direct-api">${icon('plug-zap',14)}${tr("配置 API")}</button>
      <button class="link" data-do="agents">${icon('bot',15)}${tr("管理 Agent")}</button></div>
    </section>`,sources.length?asDefault+submitBtn(willSend?tr('发送并回答'):text?tr('使用并预览'):tr('使用此模型')):'',async()=>{
    if(!choice||!keep())return;
    const fieldEl=$('#switch-model'),model=fieldEl.value,primary=$('#direct-default').checked;
    const p=choice,effort=field.effort();
    let id=p.id;
    if(id){
      await changeModel(p,model,effort);
      if(primary&&prefs.primary!==id)await patch({primary:id});
    }else id=await call('saveAgent',{engine:p.engine,name:p.name,model,effort,primary});
    if(!fieldEl.isConnected||!keep())return;
    field.save(id);
    if(primary||retry)preferred=null;
    else if(!current)preferred=id;
    if(current){
      await call('end');
      if(!fieldEl.isConnected||!keep())return;
      current.ids=[id];current.visible=id;current.scope='all';current.thread={};
      startAnswers();
    }else if(text)await runDraft('direct',false);
    else{render();$('#draft')?.focus();}
  });
  if(!sources.length)return;
  const submit=$('dialog [data-do=confirm]');
  submit.disabled=true;
  const fieldBox=$('#direct-field');
  for(const radio of $$('[name=direct-choice]'))radio.addEventListener('change',()=>{
    choice=sources[Number(radio.value)];
    radio.closest('label').after(fieldBox);
    fieldBox.replaceChildren(markup(modelField('switch')));
    fieldBox.hidden=false;
    const p=choice;
    field=catalogField('switch',p,()=>p.id?p:{kind:'agent',engine:p.engine,model:''});
    submit.disabled=false;
    setText(submit,willSend&&p.name.length<=11?`${tr("用")} `+p.name+` ${tr("回答")}`:willSend?tr('发送并回答'):text?tr('使用并预览'):tr('使用此模型'));
    submit.title=willSend?`${tr("发送原问题给")} `+p.name:submit.textContent;
    field.read();
    fieldBox.scrollIntoView({block:'nearest'});
  });
}
function pickConnection(p){
  return `<div class="row web-options">
    <select data-model-list="${p.id}" aria-label="${esc(p.name)} ${tr("的模型")}"></select>
    ${btn('refresh-list:'+p.id,'refresh-cw',tr('刷新模型目录'))}</div>`;
}
async function loadConnection(id,force=false){
  const p=provider(id),select=$('dialog [data-model-list="'+id+'"]');
  if(!select)return;
  const btn=select.nextElementSibling;
  if(btn.disabled)return;
  const strength=(select.effortControl??=effortField(select,p));
  const update=data=>{
    const ready=!!select.options.length;
    modelOptions(select,data,p.kind==='agent',ready?select.value:p.model);
    strength.update(data,ready?strength.value():p.effort||'');
  };
  select.onchange=()=>{select.title=select.selectedOptions[0]?.title||'';};
  if(!select.options.length)update(catalogs.get(id));
  if(!force&&catalogs.has(id))return;
  btn.disabled=true;btn.classList.add('loading');
  try{
    const data=await fetchModels(p);
    if(!select.isConnected)return;
    catalogs.set(id,data);update(data);
  }catch(e){
    if(select.isConnected){if(!catalogs.has(id))strength.update({models:[]},strength.value());if(force)failure(e);}
  }finally{btn.disabled=false;btn.classList.remove('loading');}
}
