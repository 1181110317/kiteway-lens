'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {once}=require('node:events');
const reasoning=require('../ui/reasoning.js');
const {catalog,complete,messagesFor}=require('../api.cjs');
const {createStore}=require('../store.cjs');
const {snapshot}=require('../core.cjs');

async function fixture(t){
  const requests=[];
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Content-Type','application/json');
    if(req.method==='GET'){
      return res.end(JSON.stringify({data:[
        {id:'custom',reasoning_efforts:['medium','high','high','unsafe'],default_reasoning_effort:'medium',instructions:'ignored'},
        {id:'static',capabilities:{reasoning:false}},
        {id:'custom',reasoning_efforts:['low']},
        {id:'plain'}
      ]}));
    }
    let raw='';
    for await(const chunk of req)raw+=chunk;
    const body=JSON.parse(raw);
    requests.push(body);
    if(body.model==='unsupported'){res.statusCode=422;return res.end('{}');}
    const text='OK';
    res.end(JSON.stringify({message:{content:text},choices:[{message:{content:text}}],content:[{text}],
      output:[{type:'message',content:[{text}]}],candidates:[{content:{parts:[{text}]}}]}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();server.closeAllConnections();});
  const base='http://127.0.0.1:'+server.address().port+'/v1';
  const send=async(protocol,model,effort='',maxTokens=0)=>{
    const messages=messagesFor([{question:'first',answer:'OK'}],'next');
    const answer=await complete({base,model,effort,protocol,stream:false,maxTokens},'',messages,new AbortController().signal,()=>{});
    assert.equal(answer,'OK');
    return requests.at(-1);
  };
  return {base,send,requests};
}

test('model lists use advertised levels and defaults, without arbitrary metadata',async t=>{
  const {base}=await fixture(t);
  const {models}=await catalog(base,'');
  assert.deepEqual(models,[{id:'custom',levels:['medium','high'],effort:'medium'},{id:'plain'},{id:'static',levels:[]}]);
  assert.deepEqual(reasoning.options('openai','gpt-4o',models[0]).levels,['medium','high']);
  assert.deepEqual(reasoning.options('openai','static',models[2]).levels,[]);
  assert.deepEqual(reasoning.catalogRow('ollama','a',{thinking:{values:[false,true],default:true}}),{id:'a',levels:['none','enabled'],effort:'enabled'});
  assert.deepEqual(reasoning.catalogRow('openai','deepseek-v4-flash',{effort:{supported_levels:['low','high','max'],default_level:'high'}}),
    {id:'deepseek-v4-flash',levels:['none','low','high','max'],effort:'high'});
  assert.deepEqual(reasoning.options('openai','demo-gateway/deepseek-v4-flash').levels,['none','low','high','max']);
  assert.deepEqual(reasoning.options('openai','gpt-4o').levels,[]);
  assert.deepEqual(reasoning.options('ollama','gpt-oss:20b').levels,['low','medium','high']);
  assert.deepEqual(reasoning.options('gemini','gemini-2.5-pro').levels,['low','medium','high']);
});

test('follow service default omits effort in every request protocol',async t=>{
  const {send}=await fixture(t);
  for(const protocol of ['openai','responses','anthropic','ollama','gemini']){
    const body=await send(protocol,'custom');
    for(const key of ['think','reasoning','reasoning_effort','output_config','thinking','generationConfig'])
      assert(!Object.hasOwn(body,key),protocol+' should omit '+key);
  }
});

test('explicit effort follows each API format and preserves output limits and conversation turns',async t=>{
  const {send}=await fixture(t);
  const chat=await send('openai','demo-gateway/deepseek-v4-flash','high',4096);
  assert.equal(chat.reasoning_effort,'high');
  assert.equal(chat.max_tokens,4096);
  assert.deepEqual(chat.messages.map(m=>m.content),['first','OK','next']);
  const gpt=await send('openai','gpt-5.4','xhigh',4096);
  assert.equal(gpt.max_completion_tokens,4096);
  assert.equal(gpt.reasoning_effort,'xhigh');
  const response=await send('responses','custom','medium',512);
  assert.deepEqual(response.reasoning,{effort:'medium'});
  assert.equal(response.max_output_tokens,512);
  assert.equal(response.store,false);
  assert.deepEqual((await send('anthropic','claude-opus-4-6','max')).output_config,{effort:'max'});
  assert.equal((await send('ollama','local','none')).think,false);
  assert.equal((await send('ollama','local','enabled')).think,true);
  assert.equal((await send('ollama','gpt-oss:20b','low')).think,'low');
  assert.deepEqual((await send('gemini','gemini-3-pro','high',1024)).generationConfig,{thinkingConfig:{thinkingLevel:'HIGH'},maxOutputTokens:1024});
  assert.deepEqual((await send('gemini','gemini-2.5-flash','medium',8192)).generationConfig,{thinkingConfig:{thinkingBudget:4096},maxOutputTokens:8192});
});

test('invalid effort rejected before connecting, unsupported choice never silently retried',async t=>{
  const {send,requests}=await fixture(t);
  await assert.rejects(send('openai','abc',{bad:true}),/推理强度/);
  await assert.rejects(send('responses','abc','enabled'),/推理强度/);
  assert.equal(requests.length,0);
  await assert.rejects(send('openai','unsupported','high'),/跟随服务默认/);
  assert.equal(requests.length,1);
});

test('API effort survives restart, stays isolated per connection and resets for a different model',async t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'lens-effort-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  let store=createStore(folder);
  const opts={base:'http://localhost:1234/v1',model:'local',name:'本地'};
  const id=await store.save({...opts,effort:'high'}),second=await store.save(opts);
  store=createStore(folder);
  assert.deepEqual(snapshot(store.get()).apis.map(p=>p.effort),['high','']);
  store.selectModel({id,model:'local'});
  assert.equal(store.get().apis[0].effort,'high');
  store.selectModel({id,model:'other'});
  assert.equal(store.get().apis[0].effort,'');
  store.selectModel({id:second,model:'local',effort:'low'});
  assert.equal(createStore(folder).get().apis[1].effort,'low');
  store.selectModel({id:second,model:'local',effort:''});
  assert.equal(createStore(folder).get().apis[1].effort,'');
});
