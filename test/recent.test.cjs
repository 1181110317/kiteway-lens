'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {normalize,snapshot}=require('../core.cjs');
const {createStore}=require('../store.cjs');
const {createRecents,agentQuestion}=require('../recent.cjs');

const state=snapshot(normalize());
const service={id:'api-test',kind:'api',base:'https://example.org/private-endpoint',name:'测试',model:'demo',protocol:'openai'};
state.providers.push(service);
const turn={answer:'谢谢提问',question:'模板内容',secret:'example-key',error:'internal-error'};
const example=()=>({key:randomUUID(),create:true,action:'ask',text:'问题原文',
  prompt:'secret-template',sources:[{id:service.id,turns:[turn,{answer:'已答复',follow:'请详述'}]},
    {id:'deepseek',turns:[{answer:'website-output'}]}]});

function fixture(t,storage={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lens-recent-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const db=createStore(dir);
  const api=createRecents(dir,storage,()=>db.get().recentMode);
  return {dir,db,api,list:()=>api.describe(state),change:mode=>api.change(mode,recentMode=>db.settings({recentMode}))};
}
test('session only by default, no website contents, generated prompt, error or provider secrets',async t=>{
  const {api,db,dir,list}=fixture(t);
  const item=example();
  assert.equal(db.get().recentMode,'session');
  assert.equal(db.get().clearOnClose,false);
  assert.equal(normalize({recentMode:'plaintext'}).recentMode,'session');
  await api.save(item,state);
  assert.deepEqual(fs.readdirSync(dir),[]);
  const rows=await list();
  assert.equal(rows[0].text,item.text);
  assert(!/website-output|private-endpoint|example-key|模板内容|internal-error|secret-template|route/.test(JSON.stringify(rows)));
  assert.deepEqual(rows[0].sources[1].turns,[]);
  assert(!rows[0].sources[1].resumable);
  assert(rows[0].sources[0].resumable);
  assert.deepEqual(await api.context(item.key,service.id,state),[{question:item.text,answer:turn.answer},{question:'请详述',answer:'已答复'}]);
  await assert.rejects(api.context(item.key,'deepseek',state),/不完整/);
  for(const patch of [{model:'other'},{base:'https://other.example.org'},{protocol:'ollama'}]){
    const changed={providers:[{...service,...patch}]};
    assert.equal((await api.describe(changed))[0].sources[0].resumable,false);
    await assert.rejects(api.context(item.key,service.id,changed),/连接已更改/);
  }
  api.clearMemory();
  assert.deepEqual(await list(),[]);
});
test('delete or clear during a request never resurrects the record on completion',async t=>{
  const {api,list,change}=fixture(t);
  for(const operation of ['single','clear','disable','lock']){
    const row=example();
    await api.save(row,state);
    if(operation==='disable'){await change('off');await api.save(example(),state);await change('session');}
    if(operation==='single')await api.remove(row.key);
    if(operation==='clear')await api.remove(null);
    if(operation==='lock')api.clearMemory();
    await api.save({...row,create:false},state);
    assert.deepEqual(await list(),[]);
  }
});
test('only newest 30 records fit, interrupted or truncated answers do not offer continuation',async t=>{
  const {api,list}=fixture(t);
  for(let i=0;i<35;i++)await api.save({...example(),text:String(i)},state);
  const rows=await list();
  assert.equal(rows.length,30);assert.equal(rows[0].text,'34');assert.equal(rows.at(-1).text,'5');
  const item=example();
  item.sources[0].turns[0].incomplete=true;
  await api.save(item,state);
  assert(!(await list())[0].sources[0].resumable);
  item.sources[0].turns=Array.from({length:28},()=>({answer:'字'.repeat(18000)}));
  await api.save(item,state);
  assert((await list())[0].sources[0].truncated);
  assert(!(await list())[0].sources[0].resumable);
  assert.throws(()=>agentQuestion([{question:'太长',answer:'a'.repeat(30000)}],'再问'),/过长/);
});
test('do not fall back to plaintext, do not replace unreadable history, and invalidate pending writes on lock',async t=>{
  const storage={isAsyncEncryptionAvailable:async()=>false,getSelectedStorageBackend:()=>'test'};
  const {api,db,dir,list,change}=fixture(t,storage);
  const file=path.join(dir,'recent.bin');
  await api.save(example(),state);
  await assert.rejects(change('disk'),/加密服务/);
  assert.equal(db.get().recentMode,'session');assert.equal((await list()).length,1);
  assert(!fs.existsSync(file));
  await api.remove(null);
  storage.isAsyncEncryptionAvailable=async()=>true;
  await change('disk');
  let unlock,start;
  const started=new Promise(resolve=>{start=resolve;});
  storage.encryptStringAsync=()=>new Promise(resolve=>{unlock=resolve;start();});
  const saving=api.save(example(),state);
  await started;
  api.clearMemory();
  unlock(Buffer.from('fixture-data'));
  await assert.rejects(saving,/已结束/);
  assert(!fs.existsSync(file));
  fs.writeFileSync(file,'damaged');
  storage.decryptStringAsync=async()=>{throw Error('unavailable');};
  await assert.rejects(api.save(example(),state),/无法读取/);
  assert.equal(fs.readFileSync(file,'utf8'),'damaged');
  db.reset();
  assert.equal(db.get().recentMode,'disk');
  await change('off');
  assert.equal(db.get().recentMode,'off');assert(!fs.existsSync(file));
});
