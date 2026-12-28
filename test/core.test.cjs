'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {normalize,snapshot,promptFor,selectText,endpoint,place,toolbarBounds,sites,maxSelection}=require('../core.cjs');
const {createStore}=require('../store.cjs');
const {messagesFor,models,complete}=require('../api.cjs');

test('defaults keep selection local, selection filtering and limits',()=>{
  const cfg=normalize({blocked:'Editor.exe, Browser\nvault',min:2});
  assert.equal(cfg.enabled,false);assert.equal(cfg.fallback,false);assert.equal(cfg.review,false);
  for(const programName of ['editor.exe','C:\\a\\BROWSER.EXE','1Password','/vault','KeePassXC.exe','Kiteway Lens.exe','kiteway-lens','com.kiteway.lens']){
    assert.equal(selectText({programName,text:'private'},cfg),'');
  }
  assert.equal(selectText({text:'a'},cfg),'');
  assert.equal(selectText({text:'a'.repeat(maxSelection+1)},cfg),'');
  assert.equal(selectText({text:'  abc\n123  '},cfg),'abc\n123');
});
test('prompt insertion stays literal and appends missing selection once',()=>{
  const cfg=normalize({prompts:{translate:'译为{语言}：{原文}',custom:'列出要点'}});
  const literal='abc$&{语言}{原文}';
  assert.equal(promptFor(cfg,'translate',literal,'日语'),'译为日语：'+literal);
  assert.equal(promptFor(cfg,'custom',literal),'列出要点\n\n'+literal);
  assert.throws(()=>promptFor(cfg,'other','x'));
});
test('prompt titles are local labels and original text goes in once across every action',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lens-prompt-'));
  t.after(()=>{fs.unlinkSync(path.join(dir,'lens.json'));fs.rmdirSync(dir);});
  const store=createStore(dir);
  const original='原句 $& {语言} {原文}';
  for(const action of snapshot(store.get()).actions){
    assert(!action.template.includes('{原文}'));
    const question=promptFor(store.get(),action.id,original,'日语');
    assert.equal(question.split(original).length,2);
    if(action.id==='translate')assert(question.includes('日语'));
    if(action.id==='direct')assert.equal(question,original);
  }
  store.settings({promptTitles:{custom:'  延伸提问  '},prompts:{custom:'给出三个问题。\r\n\r\n{原文}'}});
  store.settings({promptTitles:{ask:'解释'},prompts:{ask:'',translate:'译为〔目标语言〕，引用「〔原文〕」。'}});
  const loaded=createStore(dir);
  const action=key=>snapshot(loaded.get()).actions.find(a=>a.id===key);
  assert.equal(action('custom').name,'延伸提问');
  assert.equal(action('custom').template,'给出三个问题。');
  assert.equal(promptFor(loaded.get(),'custom',original),'给出三个问题。\n\n'+original);
  assert.equal(promptFor(loaded.get(),'ask',original),original);
  assert.equal(promptFor(loaded.get(),'translate',original,'法语'),'译为法语，引用「'+original+'」。');
  loaded.settings({promptTitles:{custom:'自定义'},prompts:{custom:action('custom').prompt}});
  assert(!action('custom').edited);
  assert.equal(action('ask').name,'解释');
  loaded.reset();
  assert.deepEqual(loaded.get().promptTitles,{});
  assert(!snapshot(loaded.get()).actions.some(a=>a.edited));
});
test('built-in sites stay on their own origins and invalid preferences fall back',()=>{
  for(const site of sites){
    for(const url of ['https://example.com/','file:///x','javascript:alert(1)',site.home+'?access_token=test',site.home.replace('https://','https://test@')]){
      assert.throws(()=>normalize({sites:{[site.id]:{url}}}));
    }
  }
  const cfg=normalize({theme:'unsafe',primary:'deleted',compare:['deleted','gpt','gpt']});
  assert.equal(cfg.theme,'system');
  assert.equal(cfg.primary,'deepseek');assert.equal(cfg.compare.length,2);
});
test('positions fit screens above, below and to the left of the primary monitor',()=>{
  const area={x:-1280,y:-400,width:1280,height:840};
  for(const point of [{x:-1240,y:-400},{x:-50,y:418},{x:-500,y:155}]){
    const r=place(point,area,382,80);
    assert(r.x>=area.x && r.x+r.width<=0 && r.y>=area.y && r.y+r.height<=440);
  }
  assert.equal(place({x:0,y:423},area,301,74).y,335);
  assert.equal(place({x:0,y:0},area,3000,980).width,1280);
});
test('the toolbar stays anchored as either menu opens above or below the rail',()=>{
  const area={x:-1280,y:-430,width:1280,height:880};
  for(const above of [true,false])for(const x of [-900,-35]){
    const point={x,y:above?410:-408};
    const size={w:365.5,h:66.2,railWidth:365.5,railHeight:66.2};
    const closed=toolbarBounds(point,area,size,above);
    for(const h of [330,422]){
      const open=toolbarBounds(point,area,{...size,h},above);
      assert.equal(open.x,closed.x);
      assert.equal(open.y+(above?open.height-closed.height:0),closed.y);
      assert(open.y>=area.y && open.y+open.height<=area.y+area.height);
    }
  }
});
test('only HTTPS or loopback API endpoints and no inline credentials',()=>{
  for(const value of ['http://not-local.example','http://localhost.example','https://a:b@host/','https://domain.test?key=abc','data:hello']) assert.throws(()=>endpoint(value));
  assert.equal(endpoint(' http://[::1]:11434/v1/chat/completions/ '),'http://[::1]:11434/v1');
  assert.equal(endpoint('https://api.test/v1/'),'https://api.test/v1');
});
test('secret persistence, protected snapshots, address changes, reset and removal',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lens-store-'));
  t.after(()=>{fs.unlinkSync(path.join(dir,'lens.json'));fs.rmdirSync(dir);});
  const vault={isAsyncEncryptionAvailable:async()=>true,getSelectedStorageBackend:()=> 'test',
    encryptStringAsync:async s=>Buffer.from(s),decryptStringAsync:async b=>({result:b.toString()})};
  const store=createStore(dir,vault), form={name:'model',model:'model-id',base:'https://example.test/v1',key:'demo-only',primary:true};
  const id=await store.save(form);
  assert.equal(store.get().primary,id);
  const reopened=createStore(dir,vault);
  const publicView=snapshot(reopened.get());
  assert.equal(publicView.apis[0].hasKey,true);
  assert(!JSON.stringify(publicView).includes('demo-only'));
  assert(!Object.hasOwn(publicView.providers.at(-1),'secret'));
  assert.equal(await reopened.keyFor(reopened.get().apis[0]),form.key);
  const update={...form,key:'',id,base:'https://other.example/v1'};
  await assert.rejects(()=>reopened.save(update),/地址/);
  assert.throws(()=>reopened.draft(update),/地址/);
  reopened.settings({apis:[],enabled:true,theme:'mint',sites:{gpt:{selectedModel:'Pro'}}});
  reopened.reset();assert.equal(reopened.get().apis.length,1);
  assert.equal(reopened.get().sites.gpt.selectedModel,'Pro');assert(!reopened.get().enabled);
  await reopened.save({...update,clear:true});
  assert.equal(reopened.get().apis[0].secret,'');
  reopened.remove(id);assert.equal(reopened.get().apis.length,0);
  assert(!reopened.get().compare.includes(id));
  await assert.rejects(()=>createStore(dir,{isAsyncEncryptionAvailable:async()=>false}).save(form),/无法安全保存/);
});
test('legacy account checkboxes and notes are not live site state',()=>{
  const prefs=normalize({sites:{gpt:{ready:true,model:'just a note'}},quick:false});
  const gpt=snapshot(prefs).providers[0];
  assert.equal(gpt.status,'idle');assert.equal(gpt.model,'');
  assert.equal(snapshot(prefs,{gpt:{status:'open'}}).providers[0].status,'open');
  assert.equal(prefs.review,false);
});
test('official login navigation stays on HTTPS and trusted origins',()=>{
  const {allowedNavigation}=require('../web.cjs');
  for(const site of sites){
    assert(allowedNavigation(site,site.home));
    assert(allowedNavigation(site,'https://accounts.google.com/signin'));
    for(const url of ['http://chatgpt.com','https://accounts.google.com.example.net/','file:///x','javascript:alert(1)','https://user:pass@accounts.google.com','https://accounts.google.com:444/']){
      assert(!allowedNavigation(site,url));
    }
  }
});
test('turn context pairs and limits',()=>{
  const past=Array.from({length:24},(_,i)=>({question:'q'+i,answer:'a'+i}));
  const messages=messagesFor(past,'latest');
  assert.equal(messages.length,33);
  assert.deepEqual(messages[0],{role:'user',content:'q8'});
  assert.deepEqual(messages.at(-2),{role:'assistant',content:'a23'});
  assert.equal(messages.at(-1).content,'latest');
  assert.equal(messagesFor([{question:'q',answer:'x'.repeat(100000)}],'latest').length,1);
  assert.throws(()=>messagesFor([],' '));
});
test('SSE handles split UTF-8, comments, [DONE], JSON, errors and refused redirects',async t=>{
  let redirected=false;
  const server=http.createServer(async(req,res)=>{
    if(req.url==='/redirected'){redirected=true;return res.end();}
    if(req.url==='/v1/models') return res.end('{"data":[{"id":"b"},{"id":"a"},{"id":"b"}]}');
    let body='';for await(const chunk of req) body+=chunk;
    switch(JSON.parse(body).model){
      case 'auth':res.writeHead(401);return res.end('key should never appear');
      case 'redirect':res.writeHead(307,{Location:'/redirected'});return res.end();
      case 'json':return res.end('{"choices":[{"message":{"content":"完成"}}]}');
      case 'empty':return res.end('{"choices":[]}');
    }
    res.writeHead(200,{'Content-Type':'text/event-stream;charset=utf-8'});
    const chunk=Buffer.from(': comment\r\n\r\ndata: {"choices":[{"delta":{"content":"划词"}}]}\r\n\r\n');
    const split=chunk.indexOf(Buffer.from('词'))+1;
    res.write(chunk.subarray(0,split));res.write(chunk.subarray(split));
    res.end('data: {"choices":[{"delta":{"content":"成功"}}]}\n\ndata: [DONE]\n\ndata: invalid\n');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port+'/v1',delta=[];
  const run=model=>complete({base,model},'dummy',messagesFor([],'test'),new AbortController().signal,s=>delta.push(s));
  assert.deepEqual(await models(base,''),['a','b']);
  assert.equal(await run('sse'),'划词成功');
  assert.deepEqual(delta,['划词','成功']);
  assert.equal(await run('json'),'完成');
  await assert.rejects(()=>run('auth'),/401/);
  await assert.rejects(()=>run('empty'),/没有收到回答/);
  await assert.rejects(()=>run('redirect'),/重定向/);
  assert.equal(redirected,false);
});
test('explain appends a verbatim selection, order survives reopening, reset restores tools',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lens-order-'));
  t.after(()=>{fs.unlinkSync(path.join(dir,'lens.json'));fs.rmdirSync(dir);});
  const store=createStore(dir),original='a {原文} $&\n第二段。';
  const defaults=store.get().actionOrder;
  assert.equal(promptFor(store.get(),'explain',original),'解释下面的话。\n\n'+original);
  store.settings({actionOrder:['explain','foo','explain','ask',null,'summary'],promptTitles:{ask:'问一问'}});
  const loaded=createStore(dir),ordered=snapshot(loaded.get()).actions;
  assert.equal(ordered.length,defaults.length);
  assert.deepEqual(ordered.slice(0,3).map(a=>a.name),['解释','问一问','总结']);
  assert.deepEqual(ordered.map(a=>a.id),loaded.get().actionOrder);
  assert.deepEqual(normalize({actionOrder:5}).actionOrder,defaults);
  loaded.reset();
  assert.deepEqual(loaded.get().actionOrder,defaults);
});
test('separate menus fit either side of a selection, including the edge of a secondary display',()=>{
  const {menuBounds,menuSpace}=require('../core.cjs');
  for(const area of [{x:-1280,y:-430,width:1280,height:880},{x:10,y:30,width:390,height:360}]){
    for(const browser of [false,true])for(const t of [0,.35,.5,.8,.99])for(const x of [0,.5,1]){
      const anchor={x:area.x+area.width*x,y:area.y+area.height*t};
      const rail=toolbarBounds(anchor,area,{w:386,h:40,railWidth:386,railHeight:40},false,browser);
      const room=menuSpace(rail,area);
      for(const width of [175,296]){
        const size={width,height:Math.min(376,room.maxHeight)};
        const menu=menuBounds(rail,area,350,size,rail.y<anchor.y);
        assert(menu.x>=area.x&&menu.x+menu.width<=area.x+area.width);
        assert(menu.y>=area.y&&menu.y+menu.height<=area.y+area.height);
        assert(menu.y+menu.height<=rail.y-5||menu.y>=rail.y+rail.height+5);
        assert.equal(menu.height,size.height);
        assert.equal(menu.width,width);
        assert.equal(menu.x+menu.width,rail.x+350);
      }
    }
  }
});
