'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createAccountHints,displayName,inspectProfile}=require('../web-account.cjs');
const site={id:'demo',home:'https://example.com/chat'};

test('display labels keep nicknames and mask contact details',()=>{
  assert.equal(displayName('  小小雨  '),'小小雨');
  assert.equal(displayName('Google 账号：小雨 (name@example.com)'),'小雨');
  assert.equal(displayName('Google Account: User One\n(user@domain.test)'),'User One');
  assert.equal(displayName('user@domain.test'),'u•••@domain.test');
  assert.equal(displayName(displayName('user@domain.test')),'u•••@domain.test');
  assert.equal(displayName('abc*****52@example.com'),'abc•••52@example.com');
  assert.equal(displayName(displayName('abc*****52@example.com')),'abc•••52@example.com');
  assert.equal(displayName('用户 138 1234 5678'),'用户 •••• 5678');
  for(const name of [null,'退出登录','profile menu','<invalid>','https://example.com','x'.repeat(40),'账户','立即登录'])
    assert.equal(displayName(name),'');
});
test('only inspect the active frame at its own origin and discard navigation races',async()=>{
  let url='https://login.example.com/auth',calls=0;
  const wc={isDestroyed:()=>false,isLoadingMainFrame:()=>false,getURL:()=>url,mainFrame:{},
    async executeJavaScriptInIsolatedWorld(world,[{code}]){
      assert.equal(world,1018);
      assert(!/cookie|localStorage|sessionStorage|fetch\(|XMLHttpRequest|\.value\b/.test(code));
      calls++;
      return {state:'signed',name:'test@example.com',extra:'do not keep'};
    }};
  assert.equal(await inspectProfile(wc,site),null);
  url='https://claude.ai/new';
  assert.equal(await inspectProfile(wc,{...site,home:url}),null);
  assert.equal(calls,0);
  url=site.home;
  assert.deepEqual(await inspectProfile(wc,site),{state:'signed',name:'t•••@example.com'});
  const pending=inspectProfile(wc,site);
  wc.mainFrame={};
  assert.equal(await pending,null);
  assert.equal(calls,2);
});
test('display hints cannot assert a live login or survive sign-out, missing encryption or origin changes',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lens-hint-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let enabled=true;
  const crypt={isAsyncEncryptionAvailable:async()=>enabled,getSelectedStorageBackend:()=>'test',
    encryptStringAsync:async value=>Buffer.from(value),decryptStringAsync:async raw=>({result:raw.toString()})};
  const hints=createAccountHints(dir,crypt);
  await hints.save(site,'alice@example.com');
  assert.deepEqual(await hints.read(site),{state:'last',name:'a•••@example.com'});
  assert.equal(await hints.read({...site,home:'https://other.example.com'}),null);
  enabled=false;
  await hints.save(site,'alice');
  assert.equal(await hints.read(site),null);
  enabled=true;
  const pending=hints.save(site,'bob');
  hints.clear(site.id);
  await pending;
  assert.equal(await hints.read(site),null);
  await hints.save(site,'C');
  hints.clear(site.id);
  assert.equal(await hints.read(site),null);
});
