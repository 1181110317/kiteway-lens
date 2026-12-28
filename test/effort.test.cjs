'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./fixture-agent.cjs');
const {normalize,snapshot}=require('../core.cjs');
const {agentRecord}=require('../kiteway/agents.cjs');
const {submitVisible}=require('../web-submit.cjs');
const {createStore}=require('../store.cjs');
const os=require('node:os'),path=require('node:path'),fs=require('node:fs');
const ask=(agents,source,follow=false)=>agents.ask({source,follow,question:'测试',abort:AbortSignal.timeout(6000),emit:()=>{}});
test('Codex active profile overrides a recommendation; effort sent on every turn, never on default',async t=>{
  const {agents,calls}=harness({codexConfig:{model:'full',model_reasoning_effort:'medium',profile:'p',
    profiles:{p:{model:'fast',model_reasoning_effort:'high'}}}});
  t.after(()=>agents.end());
  const p={id:'a',engine:'codex',model:'',effort:''};
  const data=await agents.models(p);
  assert.equal(data.current,'fast');assert.equal(data.effort,'high');
  assert.deepEqual(data.levels,['low','high']);assert.equal(data.models[1].effort,'low');
  await ask(agents,p);
  assert(!('model' in calls.find(c=>c.method==='thread/start').params));
  assert(!('effort' in calls.find(c=>c.method==='turn/start').params));
  const other={...p,model:'full',effort:'max'};
  await ask(agents,other);await ask(agents,other,true);
  assert.deepEqual(calls.filter(c=>c.method==='turn/start').map(c=>c.params.effort),[undefined,'max','max']);
});
test('Claude reads effective model, publishes just supported levels, and uses session-only flags',async t=>{
  const {agents,processes}=harness({claudeDefaults:{applied:{model:'alias',effort:'high'},effective:{model:'default',env:{token:'never-expose'}}},
    claudeModels:[{value:'default',resolvedModel:'suggestion',supportedEffortLevels:['low']},
      {value:'alias',resolvedModel:'effective',supportsEffort:true,supportedEffortLevels:['medium','high','high','xhigh','invalid']},
      {value:'small',supportsEffort:false,supportedEffortLevels:['high']}]});
  t.after(()=>agents.end());
  const p={id:'a',engine:'claude',model:'alias',effort:'xhigh'};
  const data=await agents.models(p);
  assert.equal(data.current,'effective');assert.equal(data.effort,'high');
  assert.deepEqual(data.levels,['medium','high','xhigh']);assert(!data.models[1].levels);
  assert(!JSON.stringify(data).includes('never-expose'));
  assert(!processes[0].args.includes('--model')&&!processes[0].args.includes('--effort'));
  await ask(agents,p);await ask(agents,p,true);
  assert.deepEqual(processes[1].args.slice(-4),['--model','alias','--effort','xhigh']);
  assert.equal(processes.length,2);
  assert.throws(()=>agentRecord({...p,effort:'--debug'}));
  assert.throws(()=>agentRecord({...p,effort:'ultra'}));
});
test('ACP only sets reported thought levels, before prompting, once per conversation',async t=>{
  const {agents,calls}=harness({acpOptions:[{id:'depth',type:'select',category:'thought_level',currentValue:'low',
    options:[{group:'Levels',options:[{value:'low'},{value:'high'}]}]}]});
  t.after(()=>agents.end());
  const p={id:'b',engine:'opencode',model:'legacy',effort:'high'};
  const data=await agents.models(p);
  assert.deepEqual(data.levels,['low','high']);assert.equal(data.effort,'low');
  await ask(agents,p);await ask(agents,p,true);
  assert.deepEqual(calls.filter(c=>c.method==='session/set_config_option').map(c=>c.params.value),['high']);
  await assert.rejects(ask(agents,{...p,effort:'max'}),/推理强度/);
  assert.equal(calls.filter(c=>c.method==='session/prompt').length,2);
});
test('store persists an explicit effort and clears stale overrides on model change',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lens-test-effort-'));
  t.after(()=>{fs.unlinkSync(path.join(dir,'lens.json'));fs.rmdirSync(dir);});
  const db=createStore(dir),id=db.saveAgent({engine:'codex',model:'fast',effort:'low',primary:true});
  db.selectModel({id,model:'fast',effort:'high'});
  const loaded=createStore(dir);
  assert.equal(loaded.get().primary,id);assert.equal(loaded.get().agents[0].effort,'high');
  loaded.selectModel({id,model:''});
  assert.equal(loaded.get().agents[0].effort,'');
  assert.throws(()=>loaded.selectModel({id,model:'fast',effort:'inject'}));
});
test('website switches opt in by exact boolean only and reset to off',()=>{
  assert(snapshot(normalize()).providers.every(p=>!p.autoSend));
  const cfg=normalize({sites:{gpt:{autoSend:'true'},deepseek:{autoSend:true},claude:{autoSend:true}}});
  const web=snapshot(cfg).providers;
  assert.deepEqual(web.filter(p=>p.autoSend).map(p=>p.id),['deepseek']);
  assert.equal(web.find(p=>p.id==='claude').canAutoSend,false);
});
test('one-shot dispatch stops on auth origin, hide, frame replacement and draft, never retries submit',async()=>{
  const site={id:'gpt',home:'https://chatgpt.com/'};
  let n=0,shown=true,origin=site.home;
  const wc={mainFrame:{},getURL:()=>origin,isLoadingMainFrame:()=>false,
    executeJavaScriptInIsolatedWorld:async world=>{assert.equal(world,1017);return ++n===1?'filled':'clicked';}};
  const run=()=>submitVisible({wc,site,question:'测试',live:()=>shown});
  shown=false;assert.equal(await run(),'cancelled');shown=true;
  origin='https://auth.openai.com/login';assert.equal(await run(),'login');assert.equal(n,0);
  origin=site.home;assert.equal(await run(),'clicked');assert.equal(n,2);
  wc.executeJavaScriptInIsolatedWorld=async()=>{wc.mainFrame={};return 'filled';};
  assert.equal(await run(),'cancelled');
  wc.executeJavaScriptInIsolatedWorld=async()=> 'draft';assert.equal(await run(),'draft');
});
