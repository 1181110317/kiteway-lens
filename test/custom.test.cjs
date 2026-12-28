'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {createStore}=require('../store.cjs');
const {normalize,snapshot,siteAddress,sites}=require('../core.cjs');
const {allowedNavigation}=require('../web.cjs');
const {siteIcon}=require('../site-icon.cjs');

test('web addresses and sign-in destinations remain scoped to the configured service',()=>{
  for(const url of ['','ftp://example.org','file:///x','javascript:alert(1)','data:,test','https://u:p@example.org',
    'http://chat.example.org','http://localhost.invalid/','https://chat.example.org?%74oken=secret','https://chat.example.org/#/?access_token=secret']){
    assert.throws(()=>siteAddress(url),url);
  }
  assert.equal(siteAddress(' chat.example.org/new '),'https://chat.example.org/new');
  assert.equal(siteAddress('localhost:8080/chat'),'http://localhost:8080/chat');
  assert.equal(siteAddress('http://[::1]:8080'),'http://[::1]:8080/');
  const site={home:'http://127.0.0.1:1234/chat',loginOrigin:'https://sso.example.org'};
  assert(allowedNavigation(site,site.home));
  assert(allowedNavigation(site,'https://sso.example.org/authorize'));
  for(const url of ['http://127.0.0.1:1235','http://localhost:1234','https://sso.example.org.invalid/',
    'http://sso.example.org','https://u:p@sso.example.org/','file:///C:/test','blob:http://127.0.0.1:1234/test']){
    assert(!allowedNavigation(site,url));
  }
});
test('custom records have permanent, isolated IDs and survive restart, edits and reset',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lens-web-'));
  t.after(()=>{fs.unlinkSync(path.join(dir,'lens.json'));fs.rmdirSync(dir);});
  const store=createStore(dir);
  const form={name:'团队助手',home:'chat.example.org/chat',loginOrigin:'https://login.example.org/signin',
    primary:true,selectors:{input:'textarea',send:'button.send',extra:'unused'}};
  const {id}=store.saveSite(form);
  assert.match(id,/^web-[a-f0-9-]{36}$/);
  assert.throws(()=>store.saveSite({...form,id:'gpt'}));
  assert.throws(()=>store.saveSite({...form,id,home:'https://elsewhere.test'}));
  assert.throws(()=>store.saveSite({...form,id,icon:'data:image/svg+xml,<svg/>'}));
  assert.throws(()=>store.removeSite('deepseek'));
  store.settings({customSites:[],sites:{[id]:{remembered:true,selectedModel:'A'}},compare:[id,'gpt']});
  const loaded=createStore(dir);
  const cfg=loaded.get(),entry=snapshot(cfg).providers.find(p=>p.id===id);
  assert.equal(cfg.primary,id);
  assert.deepEqual(cfg.compare,[id,'gpt']);
  assert.equal(entry.loginOrigin,'https://login.example.org');
  assert.equal(entry.model,'');
  assert.equal(entry.selectors,undefined);
  assert.equal(entry.enter,undefined);
  const other=loaded.saveSite({home:entry.home}).id;
  assert.notEqual(id,other);
  assert.equal(loaded.get().customSites[1].name,'chat.example.org');
  assert(!loaded.get().sites[other].remembered);
  assert.equal(loaded.saveSite({...form,id,name:'B'}).reconnect,false);
  assert.equal(loaded.get().sites[id].selectedModel,'A');
  assert.equal(loaded.saveSite({...form,id,home:'chat.example.org/new'}).reconnect,true);
  assert.equal(loaded.get().sites[id].selectedModel,'');
  assert(loaded.get().sites[id].remembered);
  loaded.removeSite(id);
  assert(!loaded.get().compare.includes(id));
  assert(!loaded.get().sites[id]);
  assert.equal(loaded.get().primary,'deepseek');
  loaded.reset();
  assert.equal(loaded.get().customSites[0].id,other);
  assert.equal(snapshot(normalize({customSites:[{id:'gpt'},{id:'../../web'}]})).providers.length,sites.length);
});
test('explicit icon request never fetches the site page, sends cookies or follows redirects',async t=>{
  const hits=[];
  const png=Buffer.from('89504e470d0a1a0a','hex');
  const server=http.createServer((req,res)=>{
    hits.push([req.url,req.headers.cookie]);
    res.setHeader('Set-Cookie','sid=ignore');
    if(hits.length===1)return res.end(png);
    if(hits.length===2){res.writeHead(302,{location:'/login'});return res.end();}
    return res.end(Buffer.concat([png,Buffer.alloc(513*1024)]));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port+'/demo/chat?model=private#draft';
  assert.match(await siteIcon(url),/^data:image\/png;base64,/);
  assert.equal(await siteIcon(url),'');
  assert.equal(await siteIcon(url),'');
  assert.deepEqual(hits,Array(3).fill(['/favicon.ico',undefined]));
});

test('the website host has no page instrumentation outside the opt-in editor module',()=>{
  const editor=fs.readFileSync(path.join(__dirname,'..','web-submit.cjs'),'utf8');
  assert.match(editor,/executeJavaScriptInIsolatedWorld/);
  assert.doesNotMatch(editor,/\bfetch\(|XMLHttpRequest|sessionStorage|localStorage|document\.cookie|innerHTML|\.debugger\b|\.getCookies\(/);
  for(const file of ['web.cjs','main.cjs','preload.cjs']){
    const code=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
    assert.doesNotMatch(code,/executeJavaScript|sendInputEvent|web-page\.cjs|web\.ask\(|\.insertText\(|\.debugger\.attach|\.getCookies\(/);
  }
});
