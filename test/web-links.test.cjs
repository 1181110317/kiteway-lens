'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {normalize,webModeFor,snapshot}=require('../core.cjs');
const {createStore}=require('../store.cjs');
const {createWebLinks,stableLink}=require('../web-links.cjs');
const site={id:'gpt',home:'https://chatgpt.com/'};
const link={model:'fast',url:'https://chatgpt.com/c/thread-888',marker:'legacy-only'};
function folder(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lens-links-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('web mode defaults to new, overrides are isolated and reset restores the defaults',t=>{
  const dir=folder(t),db=createStore(dir);
  assert.equal(webModeFor(normalize({webMode:'bad'}),'gpt'),'new');
  db.settings({webMode:'reuse',sites:{gpt:{mode:'remember',selectedModel:'fast'},qwen:{mode:'new'}}});
  const again=createStore(dir);
  const mode=id=>snapshot(again.get()).providers.find(p=>p.id===id).webMode;
  assert.equal(mode('gpt'),'remember');
  assert.equal(mode('qwen'),'new');
  assert.equal(mode('kimi'),'reuse');
  again.reset();assert.equal(mode('gpt'),'new');
  assert.equal(again.get().sites.gpt.selectedModel,'fast');
});
test('only a distinct same-origin HTTPS chat location without credentials or parameters can be remembered',()=>{
  assert(stableLink(site,link.url));
  for(const url of [site.home,'https://chatgpt.com.evil.test/c/example','https://user@chatgpt.com/c/example',
    'https://chatgpt.com/auth/example','https://chatgpt.com/share/example',link.url+'?token=secret',link.url+'#fragment','bad']){
    assert(!stableLink(site,url));
  }
});
test('link restoration fails closed for a different profile, site or unreadable data',async t=>{
  const dir=folder(t);
  const mock={isAsyncEncryptionAvailable:async()=>true,getSelectedStorageBackend:()=>'test',
    encryptStringAsync:async text=>Buffer.from(text),decryptStringAsync:async b=>({result:b.toString()})};
  const db=createWebLinks(dir,mock);
  assert(!await db.save(site,link,()=>false));
  assert(!db.has('gpt'));
  assert(await db.save(site,link,()=>true));
  assert.equal((await createWebLinks(dir,mock).read(site)).url,link.url);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'web-links','gpt.bin'),'utf8')),{id:site.id,url:link.url});
  await assert.rejects(db.read({...site,home:'https://example.com/'}),/无法恢复/);
  await assert.rejects(db.read({...site,id:'qwen'}),/无法恢复/);
  await assert.rejects(createWebLinks(dir,{}).read(site),/无法恢复/);
  db.forget('gpt');
  assert(!await createWebLinks(dir,{isAsyncEncryptionAvailable:async()=>false}).save(site,link,()=>true));
  assert(!db.has('gpt'));
});
