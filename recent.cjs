'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {check,maxSelection,maxPrompt}=require('./core.cjs');

const maxRecords=30, maxBytes=6*1024*1024, perSource=300000;
const validKey=key=>typeof key==='string' && /^[a-f0-9-]{36}$/.test(key);
// Compare connection identity without archiving the API address or CLI path.
function route(p){
  return createHash('sha256').update(JSON.stringify([p.id,p.kind,p.model,p.base,p.protocol,p.engine,p.bin,p.flag,...(p.effort?[p.effort]:[])])).digest('hex');
}
function canResume(source,state){
  const p=state.providers.find(item=>item.id===source.id);
  return !!p && p.kind!=='web' && route(p)===source.route && !source.truncated &&
    source.turns.length>0 && !source.turns[0].follow && source.turns.every(t=>!t.incomplete);
}
function agentQuestion(past,question){
  let context='';
  const prefix='下面是之前问答的引用内容，请参考它回答最后的追问。\n',suffix='\n本次追问\n'+question;
  for(const item of past.slice(-16).reverse()){
    const next=JSON.stringify(item)+'\n'+context;
    if(prefix.length+next.length+suffix.length>maxPrompt)break;
    context=next;
  }
  check(context,'历史问答和追问合计过长。请缩短追问或复制需要的部分重新提问。');
  return prefix+context+suffix;
}
function record(data,state){
  const action=state.actions.find(a=>a.id===data.action);
  check(action && validKey(data.key) && typeof data.text==='string' && data.text.length &&
    data.text.length<=maxSelection && Array.isArray(data.sources) && data.sources.length>=1 &&
    data.sources.length<=3,'无法记录这次问答。');
  const sources=data.sources.flatMap(source=>{
    const p=state.providers.find(s=>s.id===source.id);
    if(!p)return [];
    // Never include connection settings, templates, page content or error details.
    const item={id:p.id,kind:p.kind,name:p.name,model:p.model||'',turns:[]};
    if(p.kind==='web')return [item];
    if(!Array.isArray(source.turns)||!source.turns.length)return [];
    if(p.effort)item.effort=p.effort;
    item.route=route(p);
    let remaining=perSource;
    for(const turn of source.turns.slice(-24).reverse()){
      const follow=typeof turn.follow==='string'?turn.follow.slice(0,maxPrompt):'';
      const reply=typeof turn.answer==='string'?turn.answer:'';
      if(remaining<=follow.length)break;
      const answer=reply.slice(0,remaining-follow.length);
      item.turns.unshift({follow,answer,incomplete:!!turn.incomplete||!answer});
      if(answer.length<reply.length)item.truncated=true;
      remaining-=answer.length+follow.length;
    }
    if(source.truncated||source.turns.length>item.turns.length)item.truncated=true;
    return [item];
  });
  if(!sources.length)return;
  return {key:data.key,time:Date.now(),action:action.id,title:action.name,text:data.text,sources};
}
function bounded(items){
  const retained=[];
  let size=2;
  for(const item of items.slice(0,maxRecords)){
    size+=Buffer.byteLength(JSON.stringify(item))+1;
    if(size>maxBytes)break;
    retained.push(item);
  }
  check(!items.length||retained.length,'这次问答太长，无法保存。');
  return retained;
}
// Calls are serialized by the main process. A lock invalidates in-flight reads
// and writes as well as the in-memory copy of previously decrypted records.
function createRecents(folder,storage,mode){
  const file=path.join(folder,'recent.bin');
  let cache=null,epoch=0;
  const clearMemory=()=>{epoch++;cache=null;};
  function guard(){
    const token=epoch;
    return ()=>check(token===epoch,'本次会话已结束。');
  }
  async function available(){
    try{
      if(await storage.isAsyncEncryptionAvailable() &&
        !(process.platform==='linux' && storage.getSelectedStorageBackend()==='basic_text'))return;
    }catch{}
    throw new Error('系统加密服务不可用。请先解锁系统钥匙串，或改用本次运行。');
  }
  async function list(){
    if(mode()==='off')return [];
    if(cache)return cache;
    if(mode()!=='disk'||!fs.existsSync(file))return [];
    const current=guard();
    await available();
    let rows;
    try{
      if(fs.statSync(file).size>maxBytes*2+4096)throw new Error();
      rows=JSON.parse((await storage.decryptStringAsync(fs.readFileSync(file))).result);
      if(!Array.isArray(rows)||!rows.every(r=>validKey(r.key)&&Array.isArray(r.sources)))throw new Error();
    }catch{throw new Error('无法读取加密历史。请检查系统钥匙串，或在隐私设置里清空历史。');}
    current();
    return cache=bounded(rows);
  }
  function erase(){
    fs.rmSync(file+'.tmp',{force:true});
    fs.rmSync(file,{force:true});
  }
  async function commit(rows,next=mode()){
    const current=guard();
    if(next==='disk' && rows.length){
      await available();
      let buffer;
      try{buffer=await storage.encryptStringAsync(JSON.stringify(rows));}
      catch{throw new Error('无法加密历史记录，本次更改未保存。');}
      current();
      fs.mkdirSync(folder,{recursive:true});
      try{
        fs.writeFileSync(file+'.tmp',buffer,{mode:0o600});
        fs.renameSync(file+'.tmp',file);
      }finally{fs.rmSync(file+'.tmp',{force:true});}
    }else if(next==='disk'||mode()==='disk')erase();
    cache=rows;
  }
  async function describe(state){
    return (await list()).map(row=>({...row,sources:row.sources.map(source=>{
      const {route:_,...publicSource}=source;
      return {...publicSource,resumable:canResume(source,state)};
    })}));
  }
  async function context(key,id,state){
    const row=(await list()).find(r=>r.key===key);
    const source=row?.sources.find(s=>s.id===id);
    check(source && canResume(source,state),'记录不完整或连接已更改，请复制原文重新提问。');
    // Rebuild context from the visible original and answers only. User-edited
    // prompts and credentials are never part of a history record.
    return source.turns.map(t=>({question:t.follow||row.text,answer:t.answer}));
  }
  async function save(data,state){
    if(mode()==='off')return;
    const current=guard(),rows=await list();
    current();
    const found=rows.some(row=>row.key===data.key);
    // Late replies cannot recreate a deleted conversation or one from before a lock.
    if(!found && data.create!==true)return;
    const item=record(data,state);
    if(item)await commit(bounded([item,...rows.filter(row=>row.key!==item.key)]));
  }
  async function remove(key){
    if(key===null)return commit([]);
    check(validKey(key),'请选择一条记录。');
    const current=guard(),rows=await list();
    current();
    await commit(rows.filter(row=>row.key!==key));
  }
  async function change(next,apply){
    check(['off','session','disk'].includes(next),'请选择历史记录的保存方式。');
    if(next===mode())return;
    const current=guard();
    if(next==='disk')await available();
    const rows=next==='off'?[]:await list();
    current();
    const previous=cache;
    if(mode()==='disk'){
      // A preferences write can fail. Keep the original encrypted data in that case.
      apply(next);
      try{erase();}
      catch(error){apply('disk');throw error;}
      cache=rows;
      return;
    }
    await commit(rows,next);
    current();
    try{apply(next);}
    catch(error){
      cache=previous;
      if(next==='disk')erase();
      throw error;
    }
  }
  // In-memory handoff to the same Windows process while the renderer sleeps.
  // Disk history is re-read through the regular encrypted storage path.
  const suspend=()=>mode()==='session'?cache:null;
  function restore(rows){
    if(mode()==='session'&&Array.isArray(rows))cache=bounded(rows);
  }
  return {describe,context,save,remove,change,guard,clearMemory,suspend,restore};
}
module.exports={createRecents,agentQuestion};
