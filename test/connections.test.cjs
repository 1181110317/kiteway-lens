'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const os=require('node:os'),path=require('node:path'),fs=require('node:fs');
const {models,complete,messagesFor}=require('../api.cjs');
const {endpoint,normalize,snapshot,providerRecord}=require('../core.cjs');
const {createStore}=require('../store.cjs');
const {harness}=require('./fixture-agent.cjs');
const {suggest,editorAddress}=require('../ui/protocols.js');
test('pasted addresses recognize native protocols and support short loopback URLs',()=>{
  assert.equal(suggest('localhost:11434'),'ollama');
  assert.equal(suggest('127.0.0.1:11434/v1'),'openai');
  assert.equal(suggest('https://example.org/bridge/v1/messages'),'anthropic');
  assert.equal(suggest('https://example.org/v1/responses'),'responses');
  assert.equal(suggest('https://example.org/v1beta/models/test:streamGenerateContent?alt=sse'),'gemini');
  assert.equal(editorAddress('localhost:11434','ollama'),'http://localhost:11434');
  assert.equal(editorAddress('127.0.0.1:8080','openai'),'http://127.0.0.1:8080/v1');
  assert.equal(editorAddress('[::1]:8000/','responses'),'http://[::1]:8000/v1');
  assert.equal(editorAddress('https://example.org/proxy','openai'),'https://example.org/proxy');
  assert.throws(()=>endpoint(editorAddress('localhost:1234?secret=hidden','openai')));
});
test('protocol-aware route normalization, previous settings, and validation',()=>{
  assert.equal(endpoint('http://localhost:11434/api/tags','ollama'),'http://localhost:11434');
  assert.equal(endpoint('http://localhost:11434/api/chat','ollama'),'http://localhost:11434');
  assert.equal(endpoint('https://example.org/gateway/v1/responses','responses'),'https://example.org/gateway/v1');
  assert.equal(endpoint('https://example.org/v1/messages','anthropic'),'https://example.org/v1');
  assert.equal(endpoint('https://example.org/v1beta/models/gemini:generateContent','gemini'),'https://example.org/v1beta');
  assert.equal(endpoint('https://example.org','gemini'),'https://example.org/v1beta');
  assert.throws(()=>endpoint('https://example.org','__proto__'));
  assert.throws(()=>endpoint('https://example.org/v1?key=secret','gemini'));
  const legacy={base:'https://example.org',name:'old',model:'old-model'};
  assert.equal(providerRecord(legacy).protocol,'openai');
  assert.equal(providerRecord(legacy).base,legacy.base);
  assert.equal(providerRecord(legacy).stream,true);
  assert.throws(()=>providerRecord({...legacy,maxTokens:1.2}));
  assert.throws(()=>providerRecord({...legacy,maxTokens:-8}));
  assert.deepEqual(normalize({}).agents,[]);
});
test('record, key and model isolation, reload and reset',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lens-conn-'));
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  const vault={isAsyncEncryptionAvailable:async()=>true,getSelectedStorageBackend:()=>'',encryptStringAsync:async key=>Buffer.from(key)};
  const db=createStore(dir,vault);
  const form={base:'https://example.org/v1',name:'dev',model:'m1',stream:false,maxTokens:899,protocol:'responses'};
  const id=await db.save({...form,key:'test-only'}),secret=db.get().apis[0].secret;
  assert.throws(()=>db.draft({...form,id,protocol:'openai'}),/协议/);
  assert.equal(db.draft({...form,id,clear:true,protocol:'openai'}).secret,'');
  db.selectModel({id,model:'m2'});
  assert.equal(db.get().apis[0].secret,secret);
  assert.equal(db.get().apis[0].model,'m2');
  assert.equal(db.get().apis[0].maxTokens,899);
  assert.equal(db.get().apis[0].stream,false);
  assert(!JSON.stringify(snapshot(db.get())).includes(secret));
  assert.throws(()=>db.saveAgent({engine:'acp',bin:'run a shell'}));
  assert.throws(()=>db.saveAgent({engine:'claude',model:'--flag'}));
  const agent=db.saveAgent({engine:'codex',model:'',primary:true});
  db.settings({agents:[],compare:[agent,id]});
  const opened=createStore(dir,vault);
  assert.equal(opened.get().primary,agent);
  assert.deepEqual(opened.get().compare,[agent,id]);
  opened.selectModel({id:agent,model:'full'});
  opened.reset();
  assert.equal(snapshot(opened.get()).providers.at(-1).model,'full');
  opened.removeAgent(agent);
  assert.equal(opened.get().agents.length,0);
});
async function fixture(t,handler){
  const seen=[];
  const server=http.createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    const row={url:req.url,headers:req.headers,body:raw?JSON.parse(raw):null};
    seen.push(row);
    const result=handler(row);
    if(result.mime){
      res.writeHead(200,{'content-type':result.mime});
      res.end(result.body);
    }else res.end(JSON.stringify(result));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  return {seen,root:'http://127.0.0.1:'+server.address().port};
}
const sse=events=>({mime:'text/event-stream',body:events.map(e=>'data: '+JSON.stringify(e)+'\r\n\r\n').join('')});
const protocols={
  responses:{
    prefix:'/v1',list:'/models',chat:'/responses',catalog:{data:[{id:'demo'}]},
    stream:sse([{type:'response.output_text.delta',delta:'答案'},{type:'response.output_text.done',text:'答案'},
      {type:'response.completed',response:{output:[{type:'message',content:[{text:'答案'}]}]}}]),
    plain:{output:[{type:'reasoning',content:[{text:'hidden'}]},{type:'message',content:[{type:'output_text',text:'答案'}]}]},
    check:({body,headers})=>{
      assert.equal(body.input.length,3);assert.equal(body.store,false);assert.equal(body.max_output_tokens,222);
      assert.equal(headers.authorization,'Bearer dummy');
    }
  },
  anthropic:{
    prefix:'/v1',list:'/models',chat:'/messages',catalog:{data:[{id:'demo'}],has_more:true,last_id:'demo'},
    next:{data:[{id:'second'}]},
    stream:sse([{type:'content_block_delta',delta:{type:'thinking_delta',text:'hidden'}},
      {type:'content_block_delta',delta:{type:'text_delta',text:'答案'}},{type:'message_stop'}]),
    plain:{content:[{type:'thinking',text:'hidden'},{type:'text',text:'答案'}]},
    check:({body,headers})=>{
      assert.equal(body.messages.length,3);assert.equal(body.max_tokens,222);assert.equal(headers['x-api-key'],'dummy');
      assert.equal(headers['anthropic-version'],'2023-06-01');assert(!headers.authorization);
    }
  },
  gemini:{
    prefix:'/v1beta',list:'/models',chat:'/models/demo:generateContent',streamPath:'/models/demo:streamGenerateContent?alt=sse',
    catalog:{models:[{name:'models/demo'},{name:'models/skipped',supportedGenerationMethods:['embedContent']}],nextPageToken:'x y'},
    next:{models:[{name:'models/second'}]},
    stream:sse([{candidates:[{content:{parts:[{thought:true,text:'hidden'},{text:'答'},{text:'案'}]}}]}]),
    plain:{candidates:[{content:{parts:[{text:'答案'}]}}]},
    check:({body,headers})=>{
      assert.equal(body.contents[1].role,'model');assert.equal(body.contents[2].parts[0].text,'follow');
      assert.equal(body.generationConfig.maxOutputTokens,222);assert.equal(headers['x-goog-api-key'],'dummy');assert(!headers.authorization);
    }
  },
  ollama:{
    prefix:'',list:'/api/tags',chat:'/api/chat',catalog:{models:[{name:'demo'},{model:'demo'}]},
    stream:{mime:'application/x-ndjson',body:'{"message":{"content":"答"}}\r\n{"message":{"content":"案"},"done":true}'},
    plain:{message:{content:'答案'}},
    check:({body})=>{assert.equal(body.messages.length,3);assert.equal(body.options.num_predict,222);}
  },
};
for(const [protocol,spec] of Object.entries(protocols))test(protocol+' model discovery, auth, streamed text, JSON and history',async t=>{
  const {seen,root}=await fixture(t,r=>{
    if(!r.body)return r.url.includes('?')?spec.next:spec.catalog;
    return r.body.stream||r.url.includes('alt=sse')?spec.stream:spec.plain;
  });
  const base=root+spec.prefix;
  assert.deepEqual(await models(base,'dummy',protocol),spec.next?['demo','second']:['demo']);
  assert.equal(seen[0].url,spec.prefix+spec.list);
  const messages=messagesFor([{question:'first',answer:'done'}],'follow');
  for(const stream of [true,false]){
    const parts=[];
    const answer=await complete({protocol,base,stream,model:'demo',maxTokens:222},'dummy',messages,new AbortController().signal,s=>parts.push(s));
    assert.equal(answer,'答案');assert.equal(parts.join(''),answer);
    const row=seen.at(-1);
    assert.equal(row.url,spec.prefix+(stream&&spec.streamPath||spec.chat));spec.check(row);
    assert(!row.url.includes('dummy'));
  }
});
function ask(agents,source,follow=false,abort=new AbortController().signal){
  const parts=[];
  return Promise.resolve().then(()=>agents.ask({source,follow,abort,question:'中文\n第二行 & !"%',emit:t=>parts.push(t)})).then(result=>{
    assert.equal(parts.join(''),result);return result;
  });
}
test('Codex paged directory, read-only ephemeral chat, follow-up and cleanup',async t=>{
  const {agents,calls,processes}=harness();
  t.after(()=>agents.end());
  const source={engine:'codex',model:'fast',id:'a'};
  const found=await agents.models(source);
  assert.equal(found.current,'full');assert.equal(found.models[1].id,'fast');
  assert(!calls.some(c=>c.method==='thread/start'));assert(processes[0].closed);
  assert.equal(await ask(agents,source),'参考回答 · fast');
  assert.equal(await ask(agents,source,true),'追问回答 · fast');
  const threads=calls.filter(c=>c.method==='thread/start');
  assert.equal(threads.length,1);assert.equal(threads[0].params.sandbox,'read-only');assert(threads[0].params.ephemeral);
  assert.equal(calls.find(c=>c.method==='turn/start').params.input[0].text,'中文\n第二行 & !"%');
  agents.end();assert(processes.every(p=>p.closed&&!fs.existsSync(p.cwd)));
  await assert.rejects(ask(agents,source,true),/会话/);
});
test('Claude authorization failures stop retries immediately without exposing CLI errors',async t=>{
  for(const [event,expected] of [
    [{type:'system',subtype:'api_retry',error_status:401},/授权失败.*401/],
    [{type:'system',subtype:'api_retry',error_status:'403'},/403.*权限/],
    [{type:'assistant',error:'authentication_failed'},/授权失败/],
  ]){
    const {agents,processes}=harness({claudeError:{...event,message:{content:[{type:'text',text:'sensitive'}]}}});
    t.after(()=>agents.end());
    const source={id:'claude',engine:'claude',model:''};
    await assert.rejects(ask(agents,source,false,AbortSignal.timeout(2000)),e=>expected.test(e.message)&&!e.message.includes('sensitive'));
    assert(processes[0].closed);
    assert(!processes[0].args.includes('--model'));
    await assert.rejects(ask(agents,source,true),/会话/);
  }
});
test('Claude stream-json directory, delta filtering, process and session reuse',async t=>{
  const {agents,processes}=harness();t.after(()=>agents.end());
  const source={id:'claude',engine:'claude',model:'sonnet'};
  const found=await agents.models(source);
  assert.deepEqual(found.models,[{id:'sonnet',name:'Sonnet'}]);
  assert.equal(await ask(agents,source),'问答 1');assert.equal(await ask(agents,source,true),'问答 2');
  assert.equal(processes.length,2);assert.equal(processes.at(-1).args.at(-1),'sonnet');
  assert(processes.at(-1).args.includes('--no-session-persistence'));
});
test('ACP handles grouped and legacy models, declines permissions and rejects unavailable models',async t=>{
  const {agents,calls}=harness();t.after(()=>agents.end());
  const source={engine:'opencode',id:'x',model:'nested',flag:'acp'};
  const found=await agents.models(source);
  assert.deepEqual(found.models.map(m=>m.id),['legacy','other','nested']);
  assert.equal(await ask(agents,source),'ACP 1');assert.equal(await ask(agents,source,true),'ACP 2');
  assert.equal(calls.find(c=>c.method==='session/set_config_option').params.value,'nested');
  assert.equal(calls.find(c=>c.id===999).result.outcome.outcome,'cancelled');
  await ask(agents,{...source,model:'other'});
  assert.equal(calls.find(c=>c.method==='session/set_model').params.modelId,'other');
  await assert.rejects(ask(agents,{...source,model:'unknown'}),/未提供/);
});
test('cancel interrupts model discovery, pending initialization, and an in-flight turn',async()=>{
  const {agents,processes}=harness({hang:true});
  const source={engine:'codex',model:'fast',id:'a'};
  const pending=agents.models(source);agents.cancelProbe();
  await assert.rejects(pending,/会话/);
  for(const h of [{agents,processes},harness({waitForStop:true})]){
    const c=new AbortController(),reply=ask(h.agents,source,false,c.signal);
    await new Promise(resolve=>setImmediate(resolve));
    c.abort();await assert.rejects(reply,/停止/);
    assert(h.processes.every(p=>p.closed));
  }
});
