'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {normalize,promptFor,snapshot}=require('../core.cjs');
const {createStore}=require('../store.cjs');
const {isChinese,fields,options,languages}=require('../ui/actions.js');

test('translation decides locally for Chinese, English and other languages',()=>{
  const cfg=normalize();
  assert.equal(cfg.language,'auto');
  for(const text of ['中文','你好，世界！','中','繁體中文也可以','系统性的 LLM 学习教程','请使用 GPT-4 和 TypeScript 编写示例','请查看 https://docs.example.com/guide']){
    assert(isChinese(text),text);
    assert.match(promptFor(cfg,'translate',text),/翻译为英语/);
  }
  for(const text of ['Hello','A good question opens new doors.','What does “你好” mean in English?',
    'Bonjour le monde','今日はいい天気ですね','한국어 문장','123','مرحبا']){
    assert(!isChinese(text),text);
    assert.match(promptFor(cfg,'translate',text),/翻译为简体中文/);
  }
});
test('fixed targets, editable auto directions and one-time changes do not mutate the defaults',()=>{
  const cfg=normalize({actionOptions:{translate:{fromChinese:'法语',fromOther:'繁體中文',style:'正式商务',format:'双语对照'}}});
  assert.match(promptFor(cfg,'translate','选区'),/翻译为法语[\s\S]*正式商务[\s\S]*逐段对照/);
  assert.match(promptFor(cfg,'translate','A'),/翻译为繁體中文/);
  for(const lang of languages)assert(promptFor(cfg,'translate','选区',lang).includes('翻译为'+lang));
  assert.match(promptFor(cfg,'translate','选区','auto',{fromChinese:'德语'}),/翻译为德语/);
  assert.equal(cfg.actionOptions.translate.fromChinese,'法语');
  assert.equal(cfg.language,'auto');
  const fixed=normalize({language:'韩语'});
  assert.match(promptFor(fixed,'translate','A'),/翻译为韩语/);
  assert.match(promptFor(fixed,'translate','中文','auto'),/翻译为英语/);
});
test('task options apply to the matching task and do not add unwanted default instructions',()=>{
  const cfg=normalize();
  const compose=(id,o)=>promptFor(cfg,id,'原句',undefined,o);
  assert.match(compose('ask',{depth:'通俗解释',examples:'不举例',reply:'英语'}),/初学者.*不要举例.*请用英语/);
  assert(!compose('ask',{reply:'英语'}).includes('用中文'));
  assert.match(compose('summary',{format:'表格',size:'详细'}),/表格.*保留关键数据/);
  assert(!compose('summary',{size:'一句话',format:'表格'}).includes('表格'));
  assert.match(compose('rewrite',{style:'正式商务',format:'说明改动'}),/正式商务.*改动/);
  assert(!compose('rewrite',{style:'正式商务',degree:'仅纠错'}).includes('商务'));
  assert.match(compose('todo',{order:'截止时间',format:'勾选清单'}),/勾选清单.*从早到晚/);
  assert.equal(compose('direct',{}),'原句');
  assert.match(compose('direct',{reply:'日语',layout:'JSON'}),/JSON.*日语/);
  assert.match(compose('custom',{length:'一句话',layout:'Markdown'}),/一句话.*Markdown/);
});
test('invalid settings are ignored and custom templates keep their slots and original text',()=>{
  const cfg=normalize({language:'x',prompts:{translate:'请准确翻译',summary:'总结〔原文〕'},
    actionOptions:{translate:{style:'forbidden',fromOther:'unknown'},ask:{evil:true},unknown:{}}});
  for(const id of Object.keys(fields))assert.deepEqual(cfg.actionOptions[id],options(id));
  assert.equal(cfg.actionOptions.unknown,undefined);
  const source='测试 $& {语言} {原文}';
  for(const id of ['summary','translate']){
    const prompt=promptFor(cfg,id,source,undefined,{reply:'德语'});
    assert.equal(prompt.split(source).length,2);
    assert(!prompt.includes('forbidden'));
    if(id==='translate')assert(prompt.includes('翻译为英语'));
    else assert(prompt.includes('德语'));
  }
});
test('old Chinese default migrates once, fixed choices persist and preference reset restores automatic mode',t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'lens-actions-')),file=path.join(folder,'lens.json');
  t.after(()=>{fs.unlinkSync(file);fs.rmdirSync(folder);});
  fs.writeFileSync(file,JSON.stringify({language:'日语'}));
  assert.equal(createStore(folder).get().language,'日语');
  fs.writeFileSync(file,JSON.stringify({language:'简体中文'}));
  const db=createStore(folder);
  assert.equal(db.get().language,'auto');
  db.settings({language:'简体中文',actionOptions:{summary:{size:'详细'},translate:{fromChinese:'法语'}}});
  db.settings({actionOptions:{summary:{format:'表格'}}});
  const saved=createStore(folder);
  assert.equal(saved.get().language,'简体中文');
  assert.equal(saved.get().actionOptions.summary.size,'详细');
  assert.equal(saved.get().actionOptions.summary.format,'表格');
  assert.equal(saved.get().actionOptions.translate.fromChinese,'法语');
  assert(snapshot(saved.get()).actions.find(a=>a.id==='summary').edited);
  saved.reset();
  assert.equal(saved.get().language,'auto');
  assert.deepEqual(saved.get().actionOptions,normalize().actionOptions);
});
