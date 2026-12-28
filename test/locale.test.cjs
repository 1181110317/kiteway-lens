'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {normalize,snapshot,promptFor}=require('../core.cjs');
const {createStore}=require('../store.cjs');
const actions=require('../ui/actions.js');
const locale=require('../ui/locale.js');

test('a fresh profile takes the suggested language, existing profiles keep their language',t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'lens-language-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  const store=createStore(folder,{},'en');
  assert.equal(store.get().locale,'en');
  store.settings({language:'法语',scope:['browser']});
  const saved=createStore(folder,{},'zh-CN');
  assert.equal(saved.get().locale,'en');
  saved.settings({locale:'zh-CN'});
  assert.equal(saved.get().language,'法语');
  assert.deepEqual(saved.get().scope,['browser']);
  saved.settings({locale:'en'});
  saved.reset();
  assert.equal(saved.get().locale,'en');
  assert.equal(normalize({locale:'unsupported'}).locale,'zh-CN');
  fs.writeFileSync(path.join(folder,'lens.json'),'{}');
  assert.equal(createStore(folder,{},'en').get().locale,'zh-CN');
});

test('localized UI keeps option values, user titles, model IDs and literal source text intact',()=>{
  const cfg=normalize({locale:'en',promptTitles:{ask:'翻译'},prompts:{ask:'自定义 {text} → {language}'},
    sites:{deepseek:{selectedModel:'深度思考'}},language:'日语'});
  const state=snapshot(cfg);
  assert.equal(state.providers.find(p=>p.id==='yuanbao').name,'Yuanbao');
  assert.equal(state.actions.find(a=>a.id==='ask').name,'翻译');
  assert.equal(state.actions.find(a=>a.id==='translate').name,'Translate');
  assert.equal(state.sites.deepseek.selectedModel,'深度思考');
  assert.equal(state.scopeChoices.find(x=>x.id==='browser').name,'Browsers');
  assert.equal(promptFor(cfg,'ask','Hello $& {language}'),'自定义 Hello $& {language} → Japanese');
  const zh=normalize({...cfg,locale:'zh-CN'});
  assert.equal(promptFor(zh,'ask','Hello $& {language}'),'自定义 Hello $& {language} → 日语');
  assert.equal(snapshot(zh).actions.find(a=>a.id==='ask').defaultName,'提问');
  assert.equal(promptFor(zh,'explain','例子'),'解释下面的话。\n\n例子');
});

test('English built-ins and options produce English instructions and keep automatic translation direction',()=>{
  const cfg=normalize({locale:'en'});
  assert.match(promptFor(cfg,'translate','一个例子'),/into English\./);
  assert.match(promptFor(cfg,'translate','A sample'),/into Simplified Chinese\./);
  assert.match(promptFor(cfg,'ask','A sample'),/Respond in English\./);
  assert.equal(promptFor(cfg,'direct','Original $&'),'Original $&');
  for(const {id,name} of snapshot(cfg).actions){
    assert.doesNotMatch(name,/\p{Script=Han}/u);
    for(const {key,label,choices} of actions.fields[id]){
      assert.doesNotMatch(locale.text('en',label),/\p{Script=Han}/u);
      for(const value of choices){
        const prompt=promptFor(cfg,id,'Sample','auto',{[key]:value});
        assert.doesNotMatch(prompt,/\p{Script=Han}/u);
        assert.doesNotMatch(locale.text('en',value),/\p{Script=Han}/u);
      }
    }
  }
});

test('status codes survive error localization and third-party text is left alone',()=>{
  const message='HTTP 401 · 请检查 API 密钥';
  assert.match(locale.error('en',message),/^HTTP 401 · .*API key/i);
  assert.equal(locale.error('zh-CN',message),message);
  assert.equal(locale.text('en','constructor'),'constructor');
  assert.equal(locale.text('en','My custom model'),'My custom model');
});
