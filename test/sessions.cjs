'use strict';
const {app,session,powerMonitor}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const dir=process.env.LENS_TEST_SESSION_DIR||fs.mkdtempSync(path.join(os.tmpdir(),'lens-threads-'));
app.setPath('userData',dir);
// Other windows on the test desktop may cover the embedded fixture. Keep
// Chromium's native occlusion detector out of this synthetic visibility test.
// The test below still exercises hidden documents, lock, hide and restore.
if(process.platform==='win32')app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
const {start}=require('../main.cjs');
async function run(){
  await app.whenReady();
  const ses=session.fromPartition('persist:lens-gpt');
  const fixture=fs.readFileSync(path.join(__dirname,'conversation.html'),'utf8');
  const paths=[];
  ses.protocol.handle('https',req=>{
    const url=new URL(req.url);
    assert.equal(url.origin,'https://chatgpt.com');
    assert.equal(req.method,'GET');
    paths.push(url.pathname);
    return new Response(fixture,{headers:{'content-type':'text/html;charset=utf-8'}});
  });
  const copied=[];
  const runtime=await start({copy:text=>copied.push(text)});
  runtime.panel.webContents.on('console-message',d=>{if(d.level==='error')console.error(d.message,d.lineNumber);});
  const {panel}=runtime,js=code=>panel.webContents.executeJavaScript(code);
  if(!panel.isVisible())panel.show();
  const call=(name,data)=>js('window.lens.call('+JSON.stringify(name)+','+JSON.stringify(data)+')');
  const tab=()=>panel.contentView.children.find(v=>v.webContents?.session===ses);
  const onSite=code=>tab().webContents.executeJavaScript(code);
  const state=()=>call('state');
  async function until(check,reason){
    for(let i=0;i<150;i++){
      if(await check())return;
      await delay(60);
    }
    if(tab())console.log('Fixture profile diagnostic',await onSite('[document.visibilityState,innerWidth,innerHeight,document.querySelector("[data-testid=profile-button]")?.checkVisibility()]'),
      await require('../web-account.cjs').inspectProfile(tab().webContents,require('../core.cjs').sites.find(s=>s.id==='gpt')),fs.existsSync(hint));
    console.log('Diagnostic',panel.isVisible(),panel.getContentSize(),await js('[document.visibilityState,viewportSignature,document.querySelector(".web-surface")?.getBoundingClientRect().toJSON()]'),(await state()).providers[0]);
    throw Error('Timed out '+reason+' '+await js('document.body.innerText.slice(0,300)')+' URLs '+paths);
  }
  const wait=expr=>until(()=>js('!!('+expr+')'),expr);
  const act=async action=>{
    const el=`document.querySelector('[data-do="${action}"]')`;
    await wait(el+'&&!'+el+'.disabled');
    await js(el+'.click()');await delay(100);
  };
  async function mounted(){
    await until(()=>tab()?.webContents.getURL()&&!tab().webContents.isLoadingMainFrame(),'website');
    await until(()=>onSite('!!document.querySelector("#send")'),'fixture loaded');
    const b=tab().getBounds();
    assert(b.height>80&&b.width>150&&b.y>=40);
    assert.equal(await onSite('typeof window.lens+":"+typeof require'),'undefined:undefined');
    assert.equal(await onSite('document.querySelector("textarea").value'),'');
  }
  async function draft(q){
    await wait('document.querySelector("#draft")');
    await js(`(()=>{const el=document.querySelector('#draft');el.value=${JSON.stringify(q)};el.dispatchEvent(new Event("input",{bubbles:true}))})()`);
    await act('send-draft');await mounted();
    assert(!await js('document.querySelector("#followup")!==null'));
  }
  // Only the test driver operates the local fixture in this temporary profile.
  const type=async q=>onSite(`document.querySelector("textarea").value=${JSON.stringify(q)};document.querySelector("#send").click()`);
  const mode=async value=>{
    const before=tab().webContents;
    await act('session:gpt');
    assert(!tab());
    await js(`document.querySelector('#site-mode').value='${value}'`);
    await act('confirm');await wait('!document.querySelector("dialog")');
    assert.equal((await state()).sites.gpt.mode,value);
    await mounted();assert.equal(tab().webContents,before);
  };
  await wait('document.querySelector("#draft")');
  const saved=path.join(dir,'web-links','gpt.bin');
  const hint=path.join(dir,'web-accounts','gpt.bin');
  const account=async()=>(await state()).providers.find(p=>p.id==='gpt').account;
  const local=path.join(dir,'recent.bin');
  const latest=()=>call('recentList');
  const chooseMode=async value=>{
    await js(`(()=>{const el=document.querySelector('[data-pref="recentMode"]');el.value="${value}";el.dispatchEvent(new Event("change",{bubbles:true}))})()`);
    await act('confirm');await wait('!document.querySelector("dialog")');
    assert.equal((await state()).recentMode,value);
  };
  if(process.env.LENS_TEST_SESSION_STAGE==='reopen'){
    assert.deepEqual(await account(),{state:'last',name:'示例用户'});
    assert.equal((await state()).webChats.gpt,'saved');
    assert.deepEqual(paths,[]);
    assert.equal((await state()).recentMode,'disk');
    assert.equal((await latest())[0].text,'临时会话');
    await act('history');await wait('document.querySelector(".recent-open")');
    await act('recent-open:'+(await latest())[0].key);
    await wait('document.querySelector(".recent-web")');
    assert.deepEqual(paths,[]);
    await act('dismiss');
    await draft('不能自动发送');
    assert.equal(await onSite('location.pathname'),'/c/example-2');
    assert.deepEqual(await onSite('archive()[current]'),['保存会话']);
    assert.deepEqual(copied,[]);
    await onSite('document.querySelector("#new").click()');
    await until(()=>!fs.existsSync(saved),'website new chat clears the old bookmark');
    await type('单独一次');
    await until(()=>fs.existsSync(saved),'new link saved');
    await call('logout','gpt');
    assert(!fs.existsSync(hint));assert.equal(await account(),undefined);
    assert.equal((await state()).webChats.gpt,undefined);
    assert(!fs.existsSync(saved));
    await act('back');await act('settings');await act('tab:privacy');
    await chooseMode('session');
    assert(!fs.existsSync(local));
    assert.equal((await latest())[0].text,'不能自动发送');
    await chooseMode('off');
    assert.deepEqual(await latest(),[]);
    await act('back');await draft('不记入历史');
    assert.deepEqual(await latest(),[]);
    await call('patch',{clearOnClose:true});
    await act('close');app.emit('activate');
    await wait('document.querySelector("#draft")');
    assert.equal(await js('document.querySelector("#draft").value'),'');
    assert(!tab());
    console.log('PASS: encrypted records survived restart, opt-out cleared history and close-to-clear discarded the draft');
    console.log('PASS: encrypted location restored in a new process without sending or copying, logout cleared it');
    return;
  }
  await call('patch',{primary:'gpt',shortcut:''});
  await act('settings');await act('back');
  assert.deepEqual(paths,[]);
  // Windows can report an occluded document even with a visible native
  // window. A requested tab must still mount without an animation frame.
  await js('Object.defineProperty(document,"visibilityState",{configurable:true,value:"hidden"});void 0');
  await draft('第一题');
  // Mounting must work under occlusion. Profile checks require the fixture
  // to be visible, just as they do in the real application.
  await js('delete document.visibilityState');
  panel.focus();
  await until(()=>onSite('document.visibilityState==="visible"'),'visible fixture page');
  await until(async()=>(await account())?.state==='signed'&&fs.existsSync(hint),'visible signed-in profile');
  assert.deepEqual(await account(),{state:'signed',name:'示例用户'});
  assert(!fs.readFileSync(hint).includes(Buffer.from('示例用户')));
  const first=tab().webContents;
  assert.deepEqual(copied,[]);
  assert.deepEqual(await onSite('archive()'),{});
  await assert.rejects(call('ask',{id:'gpt',question:'禁止发送',token:'1'}),/手动发送/);
  await act('copy-question');
  assert.deepEqual(copied,['第一题']);
  assert.deepEqual(await onSite('archive()'),{});
  await type('手动发送');await type('手动追问');
  assert.deepEqual(await onSite('archive()[current]'),['手动发送','手动追问']);
  const pageLoads=paths.length;
  await onSite('document.querySelector("textarea").value="还没发的追问"');
  await act('close');
  assert(!panel.isVisible()||panel.isMinimized());
  app.emit('activate');
  await until(()=>tab()?.webContents===first,'the same page to return');
  assert.equal(await onSite('document.querySelector("textarea").value'),'还没发的追问');
  await onSite('document.querySelector("textarea").value=""');
  assert.deepEqual(await onSite('archive()[current]'),['手动发送','手动追问']);
  const recent=await latest();
  assert.equal(recent.length,1);
  assert.equal(recent[0].text,'第一题');
  assert.deepEqual(recent[0].sources[0].turns,[]);
  assert(!/手动发送|手动追问|还没发|chatgpt\.com/.test(JSON.stringify(recent)));
  assert.equal(paths.length,pageLoads);
  assert(!fs.existsSync(local));
  await mode('reuse');
  const baseline=paths.length;
  await act('settings');await act('back');await mounted();
  assert.equal(paths.length,baseline);
  assert.equal(tab().webContents,first);
  await act('preview');await act('preview');assert.equal(tab().webContents,first);
  await act('back');assert(!tab());
  await draft('另一段选区');
  assert.equal(tab().webContents,first);
  assert.deepEqual(await onSite('archive()[current]'),['手动发送','手动追问']);
  await act('new-thread');await wait('document.querySelector("#draft")');assert(!tab());
  await draft('新问题');
  assert.notEqual(tab().webContents,first);
  assert.equal(await onSite('current'),'/');
  assert.equal(await onSite('Object.keys(archive()).length'),1);
  await mode('new');
  await act('back');assert(!tab());
  assert.equal((await latest()).length,3);
  await act('history');
  powerMonitor.emit('lock-screen');
  await assert.rejects(latest(),/解锁/);
  powerMonitor.emit('unlock-screen');app.emit('activate');
  await wait('!document.querySelector("dialog")');
  assert.deepEqual(await latest(),[]);
  await act('settings');await act('tab:privacy');
  await chooseMode('disk');await act('back');
  await draft('临时会话');
  await mode('remember');
  await type('保存会话');
  await until(async()=>(await state()).webChats.gpt==='linked','bookmark');
  assert(fs.existsSync(saved));
  const bytes=fs.readFileSync(saved);
  for(const text of ['保存会话','example-2','chatgpt.com'])assert(!bytes.includes(text));
  assert.deepEqual(copied,['第一题']);
  assert.equal((await latest()).length,1);
  const encrypted=fs.readFileSync(local);
  for(const field of ['临时会话','ChatGPT','保存会话','sources']){
    assert(!encrypted.includes(field));
    assert(!fs.readFileSync(path.join(dir,'lens.json'),'utf8').includes('临时会话'));
  }
  assert(!JSON.stringify(await state()).includes('临时会话'));
  ses.flushStorageData();
  console.log('PASS: no site traffic on startup or settings, isolated visible web, explicit copy, new/reuse/bookmark and manual follow-up');
}
run().then(()=>app.quit(),e=>{console.error(e);app.exit(1);});
