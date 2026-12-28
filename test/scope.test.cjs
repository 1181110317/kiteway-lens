'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {normalize,selectText,snapshot}=require('../core.cjs');
const {createStore}=require('../store.cjs');
const {nativeFilter}=require('../scope.cjs');
const allowed=(cfg,name)=>selectText({text:'一段选区',programName:name},cfg)==='一段选区';

test('existing settings default to all apps with exclusions and explicit all is exclusive',()=>{
  for(const scope of [undefined,[],['all','browser'],['unknown']]){
    const cfg=normalize({enabled:true,scope,blocked:'Secret.exe'});
    assert.deepEqual(cfg.scope,['all']);
    assert(allowed(cfg,'custom.exe'));
    assert(allowed(cfg,''));
    assert(!allowed(cfg,'Secret.exe'));
    assert(!allowed(cfg,'1password.exe'));
    assert(!nativeFilter(cfg).include);
  }
});
test('browser scope uses case-insensitive exact process names, rejects unknown sources and respects exclusions',()=>{
  const cfg=normalize({scope:['browser','browser'],blocked:' Brave.exe '});
  assert.deepEqual(cfg.scope,['browser']);
  for(const name of ['C:\\Chrome\\CHROME.EXE','msedge.exe','Firefox','Safari','com.google.Chrome','Google Chrome','QQBrowser.exe','360se.exe'])assert(allowed(cfg,name),name);
  for(const name of ['notepad.exe','brave.exe','msedgewebview2.exe','helper-chrome.exe','Code.exe','chrome.exe.bak','',undefined])assert(!allowed(cfg,name),name);
  const filter=nativeFilter(cfg,'win32');
  assert(filter.include && filter.list.includes('chrome.exe') && !filter.list.includes('brave.exe'));
});
test('multi-select categories and individual applications are combined without overriding exclusions',()=>{
  const cfg=normalize({scope:['dev','office','browser','custom','notes','pdf','chat'],blocked:'msedge.exe,Code.exe, blocked',
    scopeApps:'"C:\\apps\\My Reader.exe"\nmy reader，keepassxc.exe；Blocked.exe\nKiteway Lens.exe'});
  assert.equal(snapshot(cfg).scopeChoices.length,6);
  assert.equal(cfg.scopeApps,'My Reader.exe\nkeepassxc.exe\nBlocked.exe\nKiteway Lens.exe');
  for(const name of ['chrome.exe','winword.exe','wps.exe','excel.exe','SumatraPDF.exe','AcroRd32.exe','Weixin.exe','feishu.exe','Notepad.exe','Obsidian','idea64.exe','Cursor.exe','My Reader.exe'])assert(allowed(cfg,name),name);
  for(const name of ['msedge.exe','code.exe','KeePassXC','Kiteway Lens','blocked.exe','not-an-app',''])assert(!allowed(cfg,name),name);
  const only=normalize({scope:['custom'],scopeApps:'1password.exe'});
  assert.deepEqual(nativeFilter(only,'win32'),{include:true,list:[]});
  assert(!allowed(only,'1password.exe') && !allowed(only,'chrome.exe'));
});
test('scope choices persist separately from activation, manual programs survive switching to all, reset restores all',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lens-scope-'));
  t.after(()=>{fs.unlinkSync(path.join(dir,'lens.json'));fs.rmdirSync(dir);});
  const store=createStore(dir);
  store.settings({scope:['custom','browser'],scopeApps:'Reader.exe'});
  const reopened=createStore(dir);
  assert.deepEqual(reopened.get().scope,['browser','custom']);
  assert(!reopened.get().enabled && allowed(reopened.get(),'reader.exe'));
  reopened.settings({enabled:true,scope:['browser']});
  assert(!allowed(reopened.get(),'reader.exe'));
  reopened.settings({scope:['all']});
  assert.equal(reopened.get().scopeApps,'Reader.exe');
  assert(allowed(reopened.get(),'reader.exe'));
  reopened.reset();
  assert.deepEqual(reopened.get().scope,['all']);
  assert.equal(reopened.get().scopeApps,'');
});
