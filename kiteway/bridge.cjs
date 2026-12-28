'use strict';
// Standalone subset ported from Kiteway's src/lib/{cli-model-catalog,
// codex-bridge,acp-agent}.ts. Lens only handles model discovery and text Q&A.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {engines,agentRecord,effortName}=require('./agents.cjs');
const {openProcess,findExecutable}=require('./launch.cjs');
const clientInfo={name:'kiteway_lens',title:'Kiteway Lens',version:require('../package.json').version};
const instructions='请直接回答用户的问题。只输出答案，不调用工具，不访问文件或执行命令。';
const unable='无法连接 Agent，请检查程序路径、版本和登录状态。';
const failed='本次请求失败，请检查 Agent 登录、模型权限和可用额度。';
const ended='会话已结束，请重新提问。';
function argsFor({engine,model,flag,effort}){
  if(engine==='codex')return ['app-server'];
  if(engine==='claude')return ['--print','--input-format','stream-json','--output-format','stream-json','--verbose',
    '--no-session-persistence','--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--settings','{"disableAllHooks":true}',
    '--tools','','--permission-mode','dontAsk','--include-partial-messages','--append-system-prompt',instructions,
    ...(model?['--model',model]:[]),...(effort?['--effort',effort]:[])];
  return flag?[flag]:[];
}
function modelConfig(info) {
  return (info.configOptions || []).find(option => option.category === 'model' || option.id === 'model');
}
function configModelOptions(option) {
  return (option?.options || []).flatMap(item => Array.isArray(item.options) ? item.options : [item]);
}
// Adapted from Kiteway cli-model-catalog.ts and acp-agent.ts. Keep the
// effective configuration separate from the model advertised as recommended.
const modelId=value=>typeof value==='string'&&value.length<=180&&!/^[-]|["\x00-\x1f]/.test(value)?value.trim():'';
const efforts=list=>[...new Set((Array.isArray(list)?list:[]).map(item=>
  effortName(typeof item==='string'?item:item?.reasoningEffort??item?.value??item?.effort)).filter(Boolean))];
function thoughtConfig(info){
  return (info.configOptions||[]).find(o=>o.type==='select'&&(o.category==='thought_level'||
    /^(reasoning[_-]?effort|thinking[_-]?level|thought[_-]?level|effort)$/i.test(o.id)));
}
function acpModels(info){
  const legacy=(info.models?.availableModels||[]).map(item=>({id:item.modelId,name:item.name||item.modelId}));
  const config=modelConfig(info);
  const models=[...legacy,...configModelOptions(config).map(item=>({id:item.value,name:item.name||item.value}))];
  return {models,current:config?.currentValue||info.models?.currentModelId||''};
}
function catalog(rows,current,effort='',fallback=[]){
  const models=new Map();
  for(const row of rows){
    if(typeof row.id!=='string'||!row.id.trim()||row.id.length>180||/^[-]|["\x00-\x1f]/.test(row.id))continue;
    const name=typeof row.name==='string'?row.name.trim().slice(0,180):'';
    const levels=efforts(row.levels),suggested=effortName(row.effort),resolved=modelId(row.resolved);
    models.set(row.id,{id:row.id,name:name||row.id,...(levels.length?{levels}:{}),
      ...(suggested?{effort:suggested}:{}),...(resolved&&resolved!==row.id?{resolved}:{})});
    if(models.size===1000)break;
  }
  const list=[...models.values()],actual=modelId(current);
  const found=models.get(actual)||list.find(item=>item.resolved===actual);
  return {models:list,current:actual,effort:effortName(effort)||found?.effort||'',levels:found?.levels||efforts(fallback)};
}
function connect(source,bin,open,onClose){
  const {engine,model}=source,claude=engine==='claude',codex=engine==='codex';
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'kiteway-lens-'));
  function cleanup(){try{fs.rmdirSync(cwd);}catch{}}
  let proc;
  try{proc=open(bin,argsFor(source),cwd);}catch{cleanup();throw new Error(unable);}
  const {child}=proc;
  let sequence=0,buffer='',closed=false,sessionId='',turn=null,idle;
  const pending=new Map();
  function stop(reason=new Error(ended)){
    if(closed)return;
    closed=true;
    clearTimeout(idle);
    for(const p of pending.values())p.reject(reason);
    pending.clear();
    turn?.reject(reason);
    turn=null;
    proc.close();
    onClose();
  }
  function send(message){
    if(closed)throw new Error(ended);
    child.stdin.write(JSON.stringify(message)+'\n');
  }
  function request(method,params={}){
    const id=++sequence;
    return new Promise((resolve,reject)=>{
      pending.set(id,{resolve,reject});
      if(claude)send({type:'control_request',request_id:String(id),request:{subtype:method}});
      else send({jsonrpc:'2.0',id,method,params});
    });
  }
  function write(text){
    if(!turn||typeof text!=='string'||!text)return;
    if(turn.answer.length+text.length>250000)return stop(new Error('回答过长，已停止接收。'));
    turn.answer+=text;
    turn.emit(text);
  }
  function finish(fallback){
    if(!turn)return;
    if(!turn.answer)write(fallback);
    if(!turn?.answer.trim())return stop(new Error('没有收到 Agent 的回答，请检查登录或切换模型。'));
    turn.resolve(turn.answer);
    turn=null;
    idle=setTimeout(()=>stop(),30*60*1000);
    idle.unref?.();
  }
  function receive(message){
    if(!message||closed)return;
    const {method,params:p={},id}=message;
    // No filesystem, terminal, approval or external tool capabilities are offered.
    if(claude&&message.type==='control_request'){
      return send({type:'control_response',response:{subtype:'error',request_id:message.request_id,error:'Unavailable in Q&A'}});
    }
    if(method && id!=null){
      const reply=method==='session/request_permission'?{result:{outcome:{outcome:'cancelled'}}}:
        {error:{code:-32601,message:'Unavailable in Q&A'}};
      return send({jsonrpc:'2.0',id,...reply});
    }
    const control=claude&&message.type==='control_response'?message.response:null;
    const token=control?Number(control.request_id):id;
    const pendingRequest=pending.get(token);
    if(pendingRequest){
      pending.delete(token);
      if(message.error||control?.subtype==='error')pendingRequest.reject(new Error(turn?failed:unable));
      else pendingRequest.resolve((control?control.response:message.result)||{});
      return;
    }
    if(!turn)return;
    if(codex){
      if(p.threadId&&sessionId!==p.threadId)return;
      if(method==='item/started'&&p.item?.type==='agentMessage'&&p.item.phase==='commentary')turn.skip.add(p.item.id);
      if(method==='item/agentMessage/delta'&&!turn.skip.has(p.itemId))write(p.delta);
      if(method==='item/completed'&&p.item?.type==='agentMessage'&&p.item.phase!=='commentary')turn.fallback=p.item.text;
      if(method==='turn/completed'){
        if(p.turn?.status!=='completed')return stop(new Error(failed));
        finish(turn.fallback);
      }
    }else if(claude){
      // Some CLI versions retry even on an authorization failure. Only pass a
      // local, actionable message to Lens, never the provider's response body.
      if(message.type==='system'&&message.subtype==='api_retry'){
        if(Number(message.error_status)===401)return stop(new Error('服务授权失败（401）。请在 Claude Code 中检查登录和服务配置，或换个服务重问。'));
        if(Number(message.error_status)===403)return stop(new Error('服务拒绝了请求（403）。请检查 Claude Code 的账号和模型权限，或换个模型。'));
      }
      if(message.type==='assistant'&&message.error==='authentication_failed')
        return stop(new Error('服务授权失败。请在 Claude Code 中检查登录和服务配置，或换个服务重问。'));
      const event=message.event;
      if(message.type==='stream_event'&&event?.type==='content_block_delta'&&event.delta?.type==='text_delta')write(event.delta.text);
      if(message.type==='assistant'&&Array.isArray(message.message?.content)){
        turn.fallback=message.message.content.filter(b=>b.type==='text').map(b=>b.text).join('');
      }
      if(message.type==='result'){
        if(message.is_error || (message.subtype && message.subtype!=='success'))return stop(new Error(failed));
        finish(message.result||turn.fallback);
      }
    }else if(method==='session/update'&&p.sessionId===sessionId&&p.update?.sessionUpdate==='agent_message_chunk'){
      if(p.update.content?.type==='text')write(p.update.content.text);
    }
  }
  const disconnected=()=>stop(new Error(turn?failed:unable));
  child.on('error',disconnected);
  child.once('close',()=>{disconnected();cleanup();});
  child.stdin.on('error',disconnected);
  child.stdout.on('error',disconnected);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',chunk=>{
    if(closed)return;
    buffer+=chunk;
    if(buffer.length>8*1024*1024)return disconnected();
    const lines=buffer.split('\n');
    buffer=lines.pop();
    for(const line of lines){
      if(!line.trimStart().startsWith('{'))continue;
      try{receive(JSON.parse(line));}catch{return disconnected();}
    }
  });
  async function initialize(){
    if(claude)return request('initialize');
    if(codex){
      await request('initialize',{clientInfo});
      send({jsonrpc:'2.0',method:'initialized'});
      return;
    }
    await request('initialize',{protocolVersion:1,clientInfo,clientCapabilities:{}});
    const info=await request('session/new',{cwd,mcpServers:[]});
    sessionId=info.sessionId;
    if(!sessionId)throw new Error(unable);
    return info;
  }
  // Older CLI builds may ignore settings queries. A usable model list still
  // takes precedence and no config object is ever passed to a renderer.
  async function defaults(method,params){
    let timer;
    try{return await Promise.race([request(method,params).catch(()=>({})),
      new Promise(done=>{timer=setTimeout(()=>done({}),1400);})]);}
    finally{clearTimeout(timer);}
  }
  async function list(){
    const info=await initialize();
    if(claude){
      const rows=Array.isArray(info.models)?info.models:[];
      const settings=await defaults('get_settings');
      const baseline=rows.find(r=>r?.value==='default');
      const choice=modelId(settings.applied?.model)||modelId(settings.effective?.model)||'default';
      const active=rows.find(r=>r?.value===choice);
      const target=active?.resolvedModel||(choice==='default'?baseline?.resolvedModel:choice);
      const effort=settings.applied?.effort??settings.effective?.effort??settings.effective?.effortLevel;
      const supported=r=>r?.supportsEffort===false?[]:efforts(r?.supportedEffortLevels)
        .filter(v=>['low','medium','high','xhigh','max'].includes(v));
      return catalog(rows.filter(row=>row?.value&&row.value!=='default').map(row=>({
        id:row.value,name:row.displayName,resolved:row.resolvedModel,levels:supported(row)
      })),target,effort,supported(active));
    }
    if(codex){
      const models=[];
      const settings=defaults('config/read',{includeLayers:false,cwd});
      let cursor;
      for(let i=0;i<16;i++){
        const {data,nextCursor}=await request('model/list',{limit:100,includeHidden:false,...(cursor?{cursor}:{})});
        if(!Array.isArray(data))throw new Error('无法识别 Codex 模型目录。');
        models.push(...data.map(row=>({id:row?.model||row?.id,name:row?.displayName,default:row?.isDefault===true,levels:row?.supportedReasoningEfforts,effort:row?.defaultReasoningEffort})));
        if(!nextCursor||nextCursor===cursor)break;
        cursor=nextCursor;
      }
      const {config={}}=await settings,profile=config.profiles?.[config.profile];
      return catalog(models,modelId(profile?.model)||modelId(config.model)||models.find(row=>row.default)?.id,
        profile?.model_reasoning_effort||config.model_reasoning_effort);
    }
    const result=acpModels(info);
    const thought=thoughtConfig(info),levels=efforts(configModelOptions(thought));
    return catalog(result.models.map(row=>({...row,levels})),result.current,thought?.currentValue,levels);
  }
  async function start(){
    let info=await initialize();
    if(codex){
      const result=await request('thread/start',{cwd,...(model?{model}:{}),approvalPolicy:'never',
        sandbox:'read-only',ephemeral:true,developerInstructions:instructions});
      sessionId=result.thread?.id;
      if(!sessionId)throw new Error(unable);
    }else if(!claude && model){
      const config=modelConfig(info);
      if(configModelOptions(config).some(m=>m.value===model)){
        if(config.currentValue!==model){
          const changed=await request('session/set_config_option',{sessionId,configId:config.id,value:model});
          if(changed.configOptions)info=changed;
        }
      }else if(info.models?.availableModels?.some(m=>m.modelId===model)){
        if(info.models.currentModelId!==model)await request('session/set_model',{sessionId,modelId:model});
      }else throw new Error('该 Agent 未提供所选模型，请刷新模型或使用默认模型。');
    }
    if(!claude&&!codex&&source.effort){
      const opt=thoughtConfig(info);
      const choice=configModelOptions(opt).find(item=>effortName(item.value)===source.effort);
      if(!choice)throw new Error('该模型未提供所选推理强度，请刷新模型目录或跟随默认。');
      if(opt.currentValue!==choice.value)await request('session/set_config_option',{sessionId,configId:opt.id,value:choice.value});
    }
  }
  function ask(question,emit){
    if(turn||closed)throw new Error(ended);
    clearTimeout(idle);
    return new Promise((resolve,reject)=>{
      turn={resolve,reject,emit,answer:'',fallback:'',skip:new Set()};
      if(claude)send({type:'user',message:{role:'user',content:question}});
      else if(codex)request('turn/start',{threadId:sessionId,input:[{type:'text',text:question}],
        ...(source.effort?{effort:source.effort}:{}),approvalPolicy:'never',sandboxPolicy:{type:'readOnly'}}).catch(stop);
      else request('session/prompt',{sessionId,prompt:[{type:'text',text:question}]}).then(result=>{
        if(['cancelled','refusal'].includes(result.stopReason))return stop(new Error(failed));
        finish();
      }).catch(stop);
    });
  }
  async function run(task,signal,timeout){
    const abort=()=>stop(new Error('已停止连接。'));
    const timer=setTimeout(()=>stop(new Error('等待 Agent 超时，请检查登录或切换模型。')),timeout);
    signal?.addEventListener('abort',abort,{once:true});
    try{
      signal?.throwIfAborted();
      return await task();
    }catch(error){stop();throw error;}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
  }
  return {stop,list:()=>run(list,null,30000),ask:(question,emit,signal,follow)=>run(async()=>{
    if(!follow)await start();
    return ask(question,emit);
  },signal,180000)};
}
function createAgents({find=findExecutable,open=openProcess}={}){
  const sessions=new Map();
  const probes=new Map();
  function available(){
    return engines.map(e=>({...e,path:e.command?find(e.command):''}));
  }
  function launch(source,onClose){
    const engine=engines.find(e=>e.id===source.engine);
    const bin=source.bin||find(engine.command);
    if(!bin)throw new Error('未检测到 '+engine.name+'，请安装并登录，或手动选择程序。');
    return connect(source,bin,open,onClose);
  }
  function cancelProbe(){for(const connection of probes.values())connection.stop();}
  async function models(form){
    const key=form.id||'editor';
    probes.get(key)?.stop();
    const source=agentRecord({...form,model:'',effort:''});
    const connection=launch(source,()=>{if(probes.get(key)===connection)probes.delete(key);});
    probes.set(key,connection);
    try{return await connection.list();}
    finally{connection.stop();}
  }
  function end(id){
    if(!id)cancelProbe();
    for(const [key,s] of sessions)if(!id||id===key)s.stop();
  }
  function ask({source,question,follow,abort,emit}){
    if(!follow)end(source.id);
    let session=sessions.get(source.id);
    if(!session){
      if(follow)throw new Error(ended);
      session=launch(source,()=>{if(sessions.get(source.id)===session)sessions.delete(source.id);});
      sessions.set(source.id,session);
    }
    return session.ask(question,emit,abort,follow);
  }
  return {models,available,ask,cancelProbe,end};
}
module.exports={createAgents};
