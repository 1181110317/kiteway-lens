'use strict';
const {app,powerMonitor,session,BrowserWindow,dialog}=require('electron');
const http=require('node:http');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lens-ui-'));
app.setPath('userData',dir);
// Test windows can be covered by the desktop running this suite. Restrict this
// switch to our synthetic, isolated pages. Real session visibility is unchanged.
if(process.platform==='win32')app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
const shots=process.env.LENS_SHOTS||dir;
fs.mkdirSync(shots,{recursive:true});
const {start}=require('../main.cjs');
const nativeRequests=[];
const requests=[],errors=[],copied=[];
const server=http.createServer(async(req,res)=>{
  if(req.url==='/favicon.ico'){
    res.setHeader('Content-Type','image/svg+xml');
    return res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="18" fill="#11685a"/><path fill="#a5fBC3" d="M12 16h18v18H12zM33 28h18v18H33z"/></svg>');
  }
  if(req.url.startsWith('/web/')){
    res.setHeader('Content-Type','text/html;charset=utf-8');
    return res.end(fs.readFileSync(path.join(__dirname,'site.html')));
  }
  if(req.url==='/api/tags')return res.end(JSON.stringify({models:[...'abcdefghij'].map(key=>({name:'local-'+key,thinking:{values:[false,true]}}))}));
  if(req.url==='/api/chat'){
    let raw='';for await(const part of req)raw+=part;
    const body=JSON.parse(raw);nativeRequests.push(body);
    res.writeHead(200,{'Content-Type':'application/x-ndjson'});
    return res.end(JSON.stringify({message:{content:'原生回答 '+body.model},done:true})+'\n');
  }
  if(req.url==='/v1/models'){
    res.writeHead(200,{'Content-Type':'application/json'});
    return res.end('{"data":[{"id":"test-local","effort":{"supported_levels":["low","high"],"default_level":"low"}}]}');
  }
  let raw='';
  for await(const part of req) raw+=part;
  const body=JSON.parse(raw);
  requests.push(body);
  if(body.model==='problem'){res.writeHead(401);return res.end();}
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const frame=text=>res.write('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\r\n\r\n');
  frame('**'+(body.messages.length>1?'追问结果':'参考译文')+'**\n\n');
  await delay(body.model==='slow'?2000:130);
  if(res.destroyed)return;
  frame(body.model==='test-local'?'一个好问题，能为你打开新的大门。':'一个好问题，能让你从新的角度发现机会。');
  res.end('data: [DONE]\n\n');
});
app.on('web-contents-created',(_,wc)=>{
  wc.on('console-message',d=>{if(d.level==='error'){errors.push(d.message);console.error(d.message);}});
});
async function run(){
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port+'/v1';
  await app.whenReady();
  const {sites}=require('../core.cjs');
  const siteHtml=fs.readFileSync(path.join(__dirname,'site.html'),'utf8');
  // All official pages are local fixtures in temporary profiles.
  const ses=id=>session.fromPartition('persist:lens-'+id);
  const siteWindow=(id,visible=false)=>BrowserWindow.getAllWindows().find(w=>w.webContents.session===ses(id)&&w.isVisible()===visible);
  for(const {id,home} of sites){
    const html=id==='yuanbao'?fs.readFileSync(path.join(__dirname,'yuanbao.html'),'utf8'):siteHtml;
    ses(id).protocol.handle('https',request=>new Response(request.url===home?html:'',{headers:{'content-type':'text/html;charset=utf-8'}}));
  }
  const fixtureOptions={};
  const fixture=require('./fixture-agent.cjs').harness(fixtureOptions);
  const runtime=await start({copy:text=>copied.push(text),agents:fixture.agents});
  const panel=runtime.panel;
  let win=panel;
  const js=code=>win.webContents.executeJavaScript(code);
  const exists=selector=>js('!!document.querySelector('+JSON.stringify(selector)+')');
  async function wait(selector,condition=true){
    for(let i=0;i<240;i++){
      if(await exists(selector)===condition) return;
      await delay(55);
    }
    throw Error('Missing state '+selector+' · '+await js('document.body.innerText.slice(0,470)'));
  }
  async function shot(file){
    await delay(180);
    if(win===runtime.getBar())assert(win.isVisible(),'Toolbar hidden before '+file);
    const img=await Promise.race([win.webContents.capturePage(),delay(8000,null,{ref:false})]);
    assert(img,'Timed out capturing '+file);
    assert(!img.isEmpty());
    fs.writeFileSync(path.join(shots,file+'.png'),img.toPNG());
    const overflow=await js('Array.from(document.querySelectorAll("body,.home,.settings-body,.settings nav,.set-list,.feed,dialog,.modal-body,.chat,.follow,.preview")).filter(x=>x.scrollWidth>x.clientWidth+3).map(x=>x.className)');
    assert.deepEqual(overflow,[],file+' horizontal overflow '+overflow);
  }
  async function click(selector){
    await wait(selector);
    // Synthetic mouse input, unlike a real click, does not activate the window.
    if(win===panel&&win.isVisible()&&!win.isFocused()){
      win.focus();
      for(let i=0;i<20&&!win.isFocused();i++)await delay(40);
      assert(win.isFocused(),'Test window needs focus for '+selector);
    }
    const point=await js('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');el.scrollIntoView({block:"nearest",inline:"nearest"});const r=el.getBoundingClientRect();return {x:Math.floor(r.x+r.width/2),y:Math.floor(r.y+r.height/2)}})()');
    for(const type of ['mouseMove','mouseDown','mouseUp']) win.webContents.sendInputEvent({type,...point,button:'left',clickCount:1});
    await delay(115);
  }
  async function menuWindow(selector){
    for(let i=0;i<140;i++){
      const target=runtime.getBarMenu();
      if(target?.isVisible()){
        win=target;
        if(await exists(selector))return;
      }
      await delay(30);
    }
    throw Error('Menu was not shown: '+selector);
  }
  async function press(keyCode){
    for(const type of ['keyDown','keyUp'])win.webContents.sendInputEvent({type,keyCode});
    await delay(110);
  }
  const act=id=>click('[data-do="'+id+'"]');
  async function fill(selector,value){
    await wait(selector);
    await js('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');el.value='+JSON.stringify(value)+';el.dispatchEvent(new Event("input",{bubbles:true}));})()');
  }
  async function api(model,name,primary=false){
    await act('new-api');
    await fill('#api-name',name);
    await fill('#api-base',base);
    if(model==='test-local'){
      await fill('#api-key','local-test-only');
      await act('models');await wait('#api-model option[value="test-local"]');
      assert.deepEqual(await js('Array.from(document.querySelector("#api-effort").options,o=>o.value)'),['','low','high']);
      assert.equal(await js('document.querySelector("#api-model").value'),model);
      await shot('api');
    } else await fill('#api-manual',model);
    if(primary) await click('#primary');
    await act('confirm');await wait('dialog',false);
  }
  const state=()=>js('window.lens.call("state")');
  const recent=()=>js('window.lens.call("recentList")');
  async function reopen(){
    await act('close');
    assert(!panel.isVisible()||panel.isMinimized());
    app.emit('activate');
    await delay(150);
    assert(panel.isVisible()&&!panel.isMinimized());
  }
  if(!panel.isVisible())panel.show();
  const embedded=id=>panel.contentView.children.find(v=>v.webContents?.session===ses(id));
  const website=async id=>{
    await wait('[data-web-view="'+id+'"]');
    for(let i=0;i<100;i++){
      const wc=embedded(id)?.webContents;
      if(wc?.getURL() && !wc.isLoadingMainFrame())return wc;
      await delay(55);
    }
    console.error('Web panel diagnostics',panel.getContentSize(),panel.isVisible(),panel.isMinimized(),
      await js(`[document.visibilityState,view,chat?.visible,viewportSignature,document.querySelector('.web-surface')?.getBoundingClientRect().toJSON(),document.body.innerText.slice(0,250)]`));
    throw Error('Missing embedded '+id);
  };
  await wait('#draft');await shot('home');
  await fill('#draft','未发送的草稿');
  await act('settings');await act('switch-locale');await wait('html[lang="en"] .settings');
  assert.equal((await state()).locale,'en');
  await act('tab:style');
  assert.equal(await js("document.querySelector('.settings-title h2').textContent"),'Appearance');
  await js("const langChoice=document.querySelector('#pref-locale');langChoice.value='zh-CN';langChoice.dispatchEvent(new Event('change',{bubbles:true}));void 0");
  await wait('html[lang="zh-CN"] .settings');await act('tab:web');await act('back');
  assert.equal((await state()).locale,'zh-CN');
  assert.equal(await js("document.querySelector('#draft').value"),'未发送的草稿');
  await reopen();
  assert.equal(await js('document.querySelector("#draft").value'),'未发送的草稿');
  assert.deepEqual(await recent(),[]);
  await fill('#draft','');
  await js(`document.querySelector('[data-do="draft:translate"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true}))`);
  await wait('dialog #translation-target');await act('dismiss');await act('back');
  assert.deepEqual(requests,[]);
  await act('providers');await act('new-site');
  const local=base.replace('/v1','/web/');
  await fill('#site-home',local+'chat');await fill('#site-name','团队助手');
  assert(!await exists('#site-preview img'));
  await click('#fetch-icon');await wait('#site-preview img');await click('#site-primary');
  await shot('add-site');
  await act('confirm');await wait('dialog',false);
  const self=(await state()).providers.find(p=>p.custom);
  assert(self && self.id===(await state()).primary);
  assert.equal(self.home,local+'chat');
  const key=self.id;
  assert.match(self.icon,/^data:image\/png;base64,/);
  await wait('.model img[src^="data:image/png"]');
  await shot('custom-sites');
  const normal=panel.getBounds();
  panel.setBounds({...normal,width:390,height:518});
  await shot('custom-narrow');
  await act('edit-site:'+key);await act('confirm');await wait('dialog',false);
  assert.equal((await state()).providers.find(p=>p.id===key).icon,self.icon);
  panel.setBounds(normal);await act('back');
  await act('demo:ask');
  const custom=await website(key);
  assert.equal(await custom.executeJavaScript('typeof window.lens'),'undefined');
  assert.deepEqual(await custom.executeJavaScript('questions'),[]);
  await act('back');await act('providers');await act('edit-site:'+key);
  await act('delete-site:'+key);await act('confirm');await wait('dialog',false);
  assert(!(await state()).providers.some(p=>p.id===key));
  assert.equal((await state()).primary,'deepseek');
  await shot('web');
  await act('login:deepseek');
  const account=siteWindow('deepseek',true);
  assert(account);
  try{
    await wait('[data-web-status="deepseek"][data-status="guest"]');
  }catch(error){
    console.error('Guest fixture visibility:',account.isVisible(),account.isFocused(),account.isMinimized(),
      await account.webContents.executeJavaScript('[document.readyState,document.visibilityState,!!document.querySelector("#login"),innerWidth,innerHeight]'),
      'panel visibility',panel.isVisible(),panel.isMinimized(),await js('document.visibilityState'));
    throw error;
  }
  await account.webContents.executeJavaScript('document.querySelector("#login").click()');
  assert.equal(await account.webContents.executeJavaScript('typeof window.lens'),'undefined');
  await wait('[data-web-status="deepseek"][data-status="signed"]');
  assert.deepEqual((await state()).providers.find(p=>p.id==='deepseek').account,{state:'signed',name:'测试账号'});
  const inspect=()=>require('../web-account.cjs').inspectProfile(account.webContents,sites.find(s=>s.id==='deepseek'));
  const inAccount=code=>account.webContents.executeJavaScript(code);
  await inAccount(`document.querySelector("#signed").hidden=true;
    document.querySelector("#messages").innerHTML='<article><div data-testid="profile-button">假账号</div></article>';`);
  assert.equal(await inspect(),null);
  await inAccount(`document.body.insertAdjacentHTML('afterbegin','<aside><span><span class="ds-avatar">X</span></span><span>小雨</span></aside>')`);
  assert.deepEqual(await inspect(),{state:'signed',name:'小雨'});
  await inAccount(`document.querySelector("aside").remove();
    document.body.insertAdjacentHTML('afterbegin','<div id="footer-demo" style="display:flex;position:fixed;left:8px;bottom:6px;width:212px;height:46px;align-items:center;gap:8px;padding-left:8px"><div style="width:28px;height:28px;border-radius:50%">Q</div><div>abc*****52@example.com</div></div>')`);
  assert.deepEqual(await inspect(),{state:'signed',name:'abc•••52@example.com'});
  await inAccount(`document.querySelector("#footer-demo :last-child").innerText="侧栏昵称"`);
  assert.deepEqual(await inspect(),{state:'signed',name:'侧栏昵称'});
  await inAccount(`document.querySelector("#messages").append(document.querySelector("#footer-demo"));void 0`);
  assert.equal(await inspect(),null);
  await inAccount(`document.querySelector("#messages").replaceChildren();refresh()`);
  account.close();await delay(350);panel.focus();
  await wait('.account-btn[data-account="deepseek"][data-status="signed"]');
  assert.equal((await state()).providers.find(p=>p.id==='deepseek').account.name,'测试账号');
  await shot('web-account');
  await act('site:gpt');await wait('#site-mode');await shot('web-session');
  await click('#site-mode');await wait('#site-mode:open');
  await press('Escape');await wait('select:open',false);await wait('dialog #site-mode');
  assert.equal(await js('document.querySelector("#site-mode").value'),'default');
  await click('#site-mode');await wait('#site-mode:open');
  await click('#site-mode option[value="reuse"]');await wait('select:open',false);
  await act('confirm');await wait('dialog',false);
  assert.equal((await state()).sites.gpt.mode,'reuse');
  await act('tab:actions');await shot('actions');
    if(process.platform==='win32'){
      const choice='[data-pref="copyMode"]';
      assert.equal(await js('document.querySelector(\''+choice+'\').value'),'off');
      for(const mode of ['browser','off']){
        await js(`(()=>{const el=document.querySelector('${choice}');el.value='${mode}';el.dispatchEvent(new Event('change',{bubbles:true}))})()`);
        for(let i=0;i<50&&(await state()).copyMode!==mode;i++)await delay(20);
        assert.equal((await state()).copyMode,mode);
        assert.equal((await state()).fallback,false);
      }
    }
  await act('tab:style');await act('theme:dark');await shot('dark');
  await act('theme:mint');await shot('mint');await act('theme:sand');await shot('sand');await act('theme:light');
  await act('tab:privacy');await act('exclude');await fill('#blocked','notepad.exe');await act('confirm');
  await act('tab:prompts');
  await act('move-up:explain');
  assert.deepEqual((await state()).actionOrder.slice(0,3),['translate','ask','explain']);
  await act('template:explain');
  assert.equal(await js("document.querySelector('#template').value"),'解释下面的话。');
  await act('dismiss');
  await shot('order-drag');
  const handles=await js(`['explain','translate'].map(id=>{
    const r=document.querySelector('[data-tool="'+id+'"] .grip').getBoundingClientRect();
    return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};
  })`);
  for(const [type,p] of [['mouseMove',handles[0]],['mouseDown',handles[0]],['mouseMove',{...handles[1],y:handles[1].y-6}],['mouseUp',handles[1]]]){
    panel.webContents.sendInputEvent({type,...p,modifiers:type==='mouseMove'&&p!==handles[0]?['leftButtonDown']:[],button:'left',clickCount:1});
    await delay(130);
  }
  assert.equal((await state()).actionOrder[0],'explain');
  await act('back');await wait('.preview [data-do="demo:explain"]');
  await act('settings');await act('tab:prompts');await act('tool-reset');
  assert.deepEqual((await state()).actionOrder.slice(0,3),['translate','ask','summary']);
  console.log('PASS: arrows, drag across toolbar slots, preview, explain prompt and reset');
  assert(!await js('document.body.innerText.includes("{原文}")'));
  await act('template:translate');await wait('#translation-target');
  await click('[data-option="fromChinese"]');await click('[data-option="fromChinese"] option[value="法语"]');
  await act('confirm');await wait('dialog',false);
  assert.equal((await state()).actionOptions.translate.fromChinese,'法语');
  await act('template:translate');await act('template-reset:translate');await act('confirm');await wait('dialog',false);
  assert.equal((await state()).actionOptions.translate.fromChinese,'英语');
  await act('template:custom');
  assert(!await js('document.querySelector("#template").value.includes("{原文}")'));
  await fill('#template-title','延伸提问');await fill('#template','围绕下面的内容提出三个问题。');
  await click('#template');panel.setBounds(normal);await shot('prompt-editor');
  await act('confirm');await wait('dialog',false);
  assert.equal(await js('document.querySelector("[data-do=\\"template:custom\\"] b").textContent'),'延伸提问');
  await act('template:direct');
  assert.equal(await js('document.querySelector("#template").value'),'');
  assert.equal(await js('document.querySelector("#source-hint").textContent'),'只发送选中的原文');
  await act('dismiss');
  await act('template:ask');await fill('#template-title','解读与提炼重点 <示例> & 练习');
  await fill('#template','解释 {原文}');await act('confirm');
  await act('back');
  panel.setBounds({...normal,width:390,height:518});await shot('prompt-narrow');
  assert(await js('Array.from(document.querySelectorAll(".preview .action-label")).filter(x=>x.innerText.length===2).every(x=>x.scrollWidth<=x.clientWidth)'));
  await act('extra:draft');
  assert.equal(await js('document.querySelector(".extras [data-do=\\"draft:custom\\"]").textContent'),'延伸提问');
  await act('dismiss');
  await runtime.offer({text:'只有右键设置',programName:'demo.exe'},true);
  win=runtime.getBar();await wait('.rail');
  await js(`document.querySelector('[data-do="go:summary"]').dispatchEvent(new MouseEvent("contextmenu",{bubbles:true}))`);
  win=panel;await wait('dialog [data-config="summary"]');
  await click('[data-option="size"]');await click('[data-option="size"] option[value="一句话"]');
  assert(await exists('[data-option="format"]:disabled'));
  await act('confirm');await wait('dialog',false);
  assert.equal((await state()).actionOptions.summary.size,'一句话');
  assert.deepEqual(requests,[]);assert.deepEqual(copied,[]);
  await act('back');await wait('#draft');
  console.log('PASS: toolbar context menu configures summary without submitting or copying');
  await runtime.offer({text:'原句测试',programName:'demo.exe'},true);
  win=runtime.getBar();await wait('.rail');await act('toggle:more');await menuWindow('.actions');
  assert.equal(await js('document.querySelector("[data-do=\\"go:custom\\"]").textContent'),'延伸提问');
  await act('go:custom');win=panel;const ds=await website('deepseek');
  assert.equal(await ds.executeJavaScript('localStorage.signed'),'yes');
  assert.deepEqual(await ds.executeJavaScript('questions'),[]);
  assert.equal(await ds.executeJavaScript('!!document.querySelector("#send")'),false);
  assert.equal(await ds.executeJavaScript('document.querySelector("textarea").value'),'');
  assert.equal(await exists('.recovery,.turn,.warn'),false);
  assert.equal(await exists('[data-do="ask"]'),false);
  await act('settings');assert(!embedded('deepseek'));
  await act('back');assert.equal(await website('deepseek'),ds);
  assert.equal(await exists('[data-do="ask"]'),false);
  await act('preview');await act('preview');
  assert.equal(await website('deepseek'),ds);
  const geometry=await js('document.querySelector(".web-surface").getBoundingClientRect().toJSON()');
  for(const [k,v] of Object.entries(embedded('deepseek').getBounds()))assert(Math.abs(v-geometry[k])<=1,k);
  // The native child surface may take an extra frame to reattach after resize.
  let frame;
  ds.setBackgroundThrottling(false);
  for(let i=0;i<10;i++){
    await delay(90);
    try{frame=await ds.capturePage();if(!frame.isEmpty())break;}
    catch(e){if(!String(e).includes('UnknownVizError'))throw e;}
  }
  assert(frame&&!frame.isEmpty(),'The embedded site must repaint after resize');
  console.log('PASS: signed-in DeepSeek fixture with no send button, no typing or send, preserved website across settings and preview');
  assert.equal(await js('document.querySelector("#action").selectedOptions[0].textContent'),'延伸提问');
  await click('#action');await wait('#action:open');
  await press('Escape');await wait('select:open',false);
  assert.equal(await website('deepseek'),ds);
  await click('#action');await click('#action option[value="translate"]');
  await act('action-options');await wait('#translation-target');
  assert.equal(await js('document.querySelector("#translation-target").value'),'auto');
  assert.match(await js('document.querySelector("#direction-note").textContent'),/译为英语/);
  await click('#translation-target');await click('#translation-target option[value="日语"]');
  assert(await exists('.auto-pair[hidden]'));
  await click('[data-option="format"]');await click('[data-option="format"] option[value="双语对照"]');
  await act('confirm');await wait('dialog',false);
  await act('copy-question');
  assert.match(copied.pop(),/日语[\s\S]*逐段对照[\s\S]*原句测试/);
  assert.equal((await state()).language,'auto');
  assert.equal((await state()).actionOptions.translate.format,'仅译文');
  assert.equal(await website('deepseek'),ds);
  assert.deepEqual(await ds.executeJavaScript('questions'),[]);
  await click('#action');await click('#action option[value="custom"]');
  assert.equal(await website('deepseek'),ds);
  await act('copy-question');assert.equal(copied.pop(),'围绕下面的内容提出三个问题。\n\n原句测试');
  await act('back');panel.setBounds(normal);await act('settings');await act('tab:prompts');
  await act('template:custom');await act('template-reset:custom');
  assert.equal(await js('document.querySelector("#template-title").value'),'自定义');
  await act('confirm');await wait('dialog',false);
  assert(!(await state()).actions.find(a=>a.id==='custom').edited);
  console.log('PASS: prompt titles, plain instructions, toolbar and menu names, original appended once, reset');
  await act('tab:agents');await wait('[data-do="connect:codex"]');await shot('agents');
  assert.equal(fixture.processes.length,0);
  panel.setBounds({...normal,width:390,height:518});await shot('agents-narrow');
  await act('connect:codex');await wait('#agent-model option[value="fast"]');
  await shot('agent-narrow');panel.setBounds(normal);
  await click('#agent-model');await wait('#agent-model:open');await shot('agent-options');
  await press('Down');await press('Down');await press('Enter');
  await wait('#agent-model:open',false);
  assert.equal(await js('document.querySelector("#agent-model").value'),'fast');
  await wait('#agent-effort option[value="high"]');
  await click('#agent-effort');await wait('#agent-effort:open');await click('#agent-effort option[value="high"]');
  await click('#primary');await shot('agent-connect');
  await act('confirm');await wait('dialog',false);
  const agent=(await state()).agents[0];
  assert.equal(agent.model,'fast');assert.equal(agent.effort,'high');
  await act('use-connection:'+agent.id);await wait('#draft');
  assert(await js('document.activeElement.id==="draft"'));
  await fill('#draft','直接向 Agent 提问');await act('send-draft');await wait('.turn-tools');
  assert.equal(fixture.calls.find(m=>m.method==='turn/start').params.input[0].text,'直接向 Agent 提问');
  assert.match(await js('document.querySelector(".feed").innerText'),/参考回答 · fast/);
  await fill('#followup','再来一题');
  await reopen();
  assert.equal(await js('document.querySelector("#followup").value'),'再来一题');
  await act('follow');await wait('.turn:nth-child(2) .turn-tools');
  assert.match(await js('document.querySelector(".feed").innerText'),/追问回答 · fast/);
  const agentTurns=()=>fixture.calls.filter(m=>m.method==='turn/start');
  assert(agentTurns().every(m=>m.params.effort==='high'));
  const agentBefore=agentTurns().length;
  await act('back');await act('history');await wait('.recent-open');
  await click('.recent-open');await act('recent-resume:0');await wait('#followup');
  assert.equal(agentTurns().length,agentBefore);
  await fill('#followup','从历史记录再追问');await act('follow');await wait('.turn:nth-child(3) .turn-tools');
  assert.equal(agentTurns().length,agentBefore+1);
  const quote=agentTurns().at(-1).params.input[0].text;
  assert(quote.includes('直接向 Agent 提问')&&quote.includes('追问回答 · fast')&&quote.includes('从历史记录再追问'));
  await act('site:'+agent.id);await wait('#switch-model option[value="full"]');
  await click('#switch-model');await wait('#switch-model:open');await click('#switch-model option[value="full"]');await act('confirm');await wait('dialog',false);await wait('.turn-tools');
  assert.match(await js('document.querySelector(".feed").innerText'),/参考回答 · full/);
  assert(!('effort' in agentTurns().at(-1).params));
  await act('back');await act('agents');
  assert(fixture.processes.every(child=>child.closed));
  console.log('PASS: Agent discovery, themed model picker, direct answer, follow-up, quick switch and exit');
  await act('tab:api');await shot('no-api');
  await act('new-api');
  await fill('#api-base',base.replace('http://','').replace('/v1','/api/chat'));
  await wait('#api-model option[value="local-b"]');await click('#api-find');await fill('#api-filter input','local-b');
  assert.equal(await js('document.querySelector("#api-model").value'),'local-b');
  await click('#api-find');
  await click('#api-effort');await wait('#api-effort:open');await click('#api-effort option[value="enabled"]');
  await fill('#api-name','本机问答');await click('#primary');
  panel.setBounds({...normal,width:390,height:518});await shot('api-narrow');panel.setBounds(normal);await shot('native-api');
  await act('confirm');await wait('dialog',false);
  const nativeApi=(await state()).apis[0];
  assert.equal(nativeApi.protocol,'ollama');assert.equal(nativeApi.model,'local-b');
  assert.equal(nativeApi.effort,'enabled');
  await act('back');await wait('[data-quick-effort]');
  assert.equal(await js('document.querySelector("[data-quick-effort]").value'),'enabled');
  await click('[data-quick-effort]');await wait('[data-quick-effort]:open');await click('[data-quick-effort] option[value="none"]');
  await wait('[data-quick-effort]:enabled:has(option[value="none"]:checked)');
  assert.equal((await state()).apis[0].effort,'none');
  await act('demo:ask');await wait('.turn-tools');
  assert.match(await js('document.querySelector(".feed").innerText'),/原生回答 local-b/);
  assert.equal(nativeRequests.at(-1).think,false);
  const countBeforeSettings=nativeRequests.length;
  await act('settings');await act('tab:api');
  await click('[data-quick-effort]');await wait('[data-quick-effort]:open');
  await click('[data-quick-effort] option[value="enabled"]');
  await wait('[data-quick-effort]:enabled:has(option[value="enabled"]:checked)');
  await act('back');await wait('.turn-tools');
  assert.equal(nativeRequests.length,countBeforeSettings);
  assert.equal(await js('document.querySelector(".effort-tag").textContent'),'推理 开启');
  await act('multi');
  assert.equal(await js('document.querySelector("[data-effort-for='+nativeApi.id+']").value'),'enabled');
  for(const id of ['deepseek','gpt'])if(await exists('dialog input[value="'+id+'"]:checked'))await click('dialog input[value="'+id+'"]');
  await click('dialog input[value="'+agent.id+'"]');
  await wait('[data-model-list="'+agent.id+'"] option[value="fast"]');
  const inline='[data-model-list="'+agent.id+'"]';
  await click(inline);await wait('select:open');await shot('inline-picker');
  await click(inline+' option[value="fast"]');
  assert.equal(await js('document.querySelector('+JSON.stringify(inline)+').value'),'fast');
  await act('confirm');await wait('.board:nth-child(2) .turn-tools');
  assert.match(await js('document.querySelector(".board:nth-child(2) .feed").innerText'),/参考回答 · fast/);
  assert.equal(await js('document.querySelector("#scope").value'),'all');
  await fill('#followup','一起回答');await act('follow');await wait('.board:nth-child(2) .turn:nth-child(2) .turn-tools');
  await wait('.board:first-child .turn:nth-child(2) .turn-tools');
  assert.equal(nativeRequests.at(-1).think,true);
  assert.deepEqual(nativeRequests.at(-1).messages.map(m=>m.role),['user','assistant','user']);
  const comparison=(await recent())[0];
  assert.equal(comparison.sources[0].effort,'enabled');
  assert.deepEqual(comparison.sources.map(s=>s.kind),['api','agent']);
  for(const source of comparison.sources)assert.equal(source.turns[1].follow,'一起回答');
  await act('back');panel.setBounds(normal);await act('settings');await act('tab:agents');
  await act('delete-agent:'+agent.id);await act('confirm');await wait('dialog',false);
  assert.equal((await state()).agents.length,0);
  await act('tab:api');
  await act('delete-api:'+nativeApi.id);await act('confirm');await wait('dialog',false);
  console.log('PASS: native Ollama auto-detection, search, mixed API + Agent comparison, follow-up and removal');
  await api('test-local','本地翻译',true);await api('alternate','第二种译法');await api('slow','慢速测试');
  const cfg=await state();
  const [a,b,c]=cfg.apis;
  assert.equal(a.hasKey,true);assert.equal(cfg.primary,a.id);
  assert(!JSON.stringify(cfg).includes('local-test-only'));
  assert(!fs.readFileSync(path.join(dir,'lens.json'),'utf8').includes('local-test-only'));
  await act('back');await act('demo:translate');await wait('.turn-tools');await shot('reply');
  assert.match(requests.at(-1).messages.at(-1).content,/翻译为简体中文/);
  const prior=requests.length;
  await act('action-options');await fill('[data-option="style"]','忠实直译');
  await click('#remember-options');await act('confirm');await wait('.turn-tools');
  assert.equal(requests.length,prior+1);
  assert.match(requests.at(-1).messages.at(-1).content,/忠实直译/);
  assert.equal((await state()).actionOptions.translate.style,'忠实直译');
  await fill('#followup','解释这句话');await act('follow');await wait('.turn:nth-child(2) .turn-tools');
  assert.equal(requests.at(-1).messages.length,3);
  const newest=(await recent())[0],count=requests.length;
  assert.equal(newest.sources[0].turns[1].follow,'解释这句话');
  assert(!/忠实直译|local-test-only|翻译为简体中文|127\.0\.0\.1/.test(JSON.stringify(newest)));
  assert(!fs.existsSync(path.join(dir,'recent.bin')));
  await reopen();
  assert.equal(requests.length,count);
  assert(await exists('.turn:nth-child(2) .turn-tools'));
  panel.webContents.sendInputEvent({type:'keyDown',keyCode:'H',modifiers:['control']});
  panel.webContents.sendInputEvent({type:'keyUp',keyCode:'H',modifiers:['control']});
  await wait('.recent-open');await shot('history');
  await fill('#recent-search','解释这句话');
  assert.equal(await js('document.querySelectorAll(".recent-open").length'),1);
  await click('.recent-open');await wait('.recent-detail .answer');await shot('history-detail');
  await act('recent-copy:0,1');
  assert.equal(copied.pop(),newest.sources[0].turns[1].answer);
  await act('recent-current');await wait('dialog',false);
  assert.equal(requests.length,count);
  console.log('PASS: tray retained active draft, Agent and API, grouped answers, Ctrl+H, search and copy without resending');
  await act('multi');await click('dialog input[value="deepseek"]');await click('dialog input[value="gpt"]');
  if(!await exists('dialog input[value="'+a.id+'"]:checked')) await click('dialog input[value="'+a.id+'"]');
  await click('dialog input[value="'+b.id+'"]');
  const before=requests.length;
  await act('confirm');await wait('.count-2');
  await wait('.board:nth-child(2) .turn-tools');
  assert.equal(requests.length,before+1,'adding a model must not repeat the first API request');
  assert.equal(requests.at(-1).model,'alternate');
  await wait('.board:nth-child(2) .turn-tools');await shot('compare');
  await fill('#scope','all');
  await js('document.querySelector("#scope").dispatchEvent(new Event("change",{bubbles:true}))');
  await fill('#followup','为什么这么翻译？');await act('follow');
  await wait('.board:nth-child(2) .turn:nth-child(2) .turn-tools');
  for(const r of requests.slice(-2)) assert.equal(r.messages[1].content.includes('角度'),r.model==='alternate');
  await act('multi');await click('dialog input[value="deepseek"]');await act('confirm');await wait('.count-3');
  await wait('#feed-deepseek[data-web-view]');
  panel.setBounds({...panel.getBounds(),width:550,height:548});
  for(let i=0;i<100&&!await js('innerWidth<620');i++)await delay(40);
  await wait('.board-tabs [data-do="show-answer:deepseek"]');
  await act('show-answer:deepseek');
  await wait('.web-board[data-current="true"]');
  const side=await website('deepseek');
  await act('show-answer:'+a.id);assert(!embedded('deepseek'));
  await act('show-answer:deepseek');assert.equal(await website('deepseek'),side);
  assert.deepEqual(await side.executeJavaScript('questions'),[]);
  assert(!await exists('#scope option[value="deepseek"]'));
  await fill('#followup','只追问 API');await act('follow');
  await wait('.board:first-child .turn:nth-child(4) .turn-tools');
  assert.deepEqual(await side.executeJavaScript('questions'),[]);
  await shot('three');
  await act('single');await click('dialog input[value="'+c.id+'"]');await act('confirm');
  await wait('.stop');await click('.stop');await wait('.turn .warn');
  const stoppedAt=requests.length;
  await act('retry:'+c.id);await wait('.stop');
  await act('close');assert(!panel.isVisible()||panel.isMinimized());
  await delay(2350);app.emit('activate');await delay(150);
  await wait('.turn-tools');
  assert.equal(requests.length,stoppedAt+1);
  assert.equal((await recent())[0].sources[0].turns[0].incomplete,false);
  console.log('PASS: slow response completed while in tray without a second request');
  await act('back');panel.setBounds({...panel.getBounds(),width:390,height:518});
  const oldCount=requests.length;
  await act('history');await act('recent-open:'+newest.key);await act('recent-resume:0');
  await wait('.turn:nth-child(2) .turn-tools');
  await shot('resume-api');assert.equal(requests.length,oldCount);
  await fill('#followup','接着解释');await act('follow');await wait('.turn:nth-child(3) .turn-tools');
  assert.deepEqual(requests.at(-1).messages.map(m=>m.content),[newest.text,
    newest.sources[0].turns[0].answer,'解释这句话',newest.sources[0].turns[1].answer,'接着解释']);
  assert.equal((await recent())[0].key,newest.key);
  await act('back');
  console.log('PASS: earlier API and Agent conversations reopen offline, previous turns are attached only on explicit follow-up');
  await shot('narrow');await act('history');await wait('.recent-open');await shot('history-small');
  await fill('#recent-search','一起回答');await click('.recent-open');await wait('.recent-detail .answer');
  assert.equal(await js('document.querySelectorAll(".recent-source").length'),2);
  await act('recent-back');await wait('.recent-open');
  const n=(await recent()).length;
  await click('.recent-row .ib');await act('confirm');await wait('.recent-empty');
  assert.equal((await recent()).length,n-1);
  await fill('#recent-search','解释这句话');await click('.recent-open');
  await act('recent-reuse');
  if(await exists('dialog [data-do=confirm]'))await act('confirm');
  assert.equal(await js('document.querySelector("#draft").value'),newest.text);
  await act('history');await wait('.recent-open');
  await act('recent-clear');await act('confirm');await wait('.recent-empty');
  assert.deepEqual(await recent(),[]);
  await act('dismiss');
  await act('settings');await act('tab:web');
  panel.setBounds({...panel.getBounds(),width:390,height:518});await shot('narrow-web');
  await act('tab:privacy');await act('restore');await act('confirm');await wait('dialog',false);
  assert.equal((await state()).primary,'deepseek');
  assert.equal((await state()).apis.length,3);
  await act('tab:api');
  for(const p of [a,b,c]) {await act('delete-api:'+p.id);await act('confirm');}
  await act('back');
  assert.equal((await state()).apis.length,0);
  await act('enable');await delay(280);
  assert(runtime.monitoring(),'selection hook did not start');
  console.log('PASS: settings and native selection hook startup');
  await act('settings');await act('tab:actions');await act('scope');
  const scopeBox=name=>'input[name="scope"][value="'+name+'"]';
  assert(await exists(scopeBox('all')+':checked'));
  await click(scopeBox('browser'));
  assert(!await exists(scopeBox('all')+':checked'));
  await act('confirm');await wait('dialog',false);
  assert.deepEqual((await state()).scope,['browser']);
  assert.equal(await js('document.querySelector(".scope-button").innerText.trim()'),'仅浏览器');
  const offerFrom=name=>runtime.offer({text:'范围测试',programName:name},true);
  assert(await offerFrom('chrome.exe'));
  assert(!await offerFrom('notepad.exe'));
  assert(!await offerFrom('msedgewebview2.exe'));
  assert(!await offerFrom(''));
  await act('scope');await click(scopeBox('office'));await shot('scope-narrow');
  panel.setBounds(normal);await shot('scope');
  if(process.platform!=='darwin'){
    const originalPicker=dialog.showOpenDialog;
    dialog.showOpenDialog=async(parent,options)=>{
      assert.equal(parent,panel);assert(options.properties.includes('multiSelections'));
      return {canceled:false,filePaths:[path.join(dir,'Reader.exe'),path.join(dir,'MyTool.exe')]};
    };
    try{await click('#pick-scope-apps');await wait(scopeBox('custom')+':checked');}
    finally{dialog.showOpenDialog=originalPicker;}
    assert.equal(await js('document.querySelector("#scope-apps").value'),'Reader.exe\nMyTool.exe');
  }else await fill('#scope-apps','Reader.exe\nMyTool.exe');
  await act('confirm');await wait('dialog',false);
  assert.deepEqual((await state()).scope,['browser','office','custom']);
  assert(await offerFrom('msedge.exe'));assert(await offerFrom('WINWORD.EXE'));
  assert(await offerFrom('Reader.exe'));assert(!await offerFrom('notepad.exe'));
  await js('window.lens.call("patch",{blocked:"reader.exe"})');
  assert(!await offerFrom('Reader.exe'));
  await act('scope');await click(scopeBox('all'));await act('dismiss');
  assert.deepEqual((await state()).scope,['browser','office','custom']);
  await act('scope');await click(scopeBox('all'));await act('confirm');await wait('dialog',false);
  assert.deepEqual((await state()).scope,['all']);assert(runtime.monitoring());
  assert(await offerFrom('notepad.exe'));assert(!await offerFrom('Reader.exe'));
  await js('window.lens.call("patch",{blocked:""})');await act('back');
  panel.setBounds({...normal,width:390,height:518});
  console.log('PASS: live browser-only and multi-app selection, native picker result, cancellation, exclusion and restore all');
  if(process.platform!=='win32') panel.blur();
  await delay(80);
  assert.equal(await runtime.offer({text:'应用内选区',programName:'Kiteway Lens.exe'}),false);
  const sample={text:'多模型对比 · 示例',programName:'demo.exe'};
  assert.equal(await runtime.offer(sample),true);
  win=runtime.getBar();
  for(let i=0;i<125&&!win.isVisible();i++)await delay(20);
  assert(win.isVisible(),'selection toolbar never received its layout');
    assert(win.isAlwaysOnTop(),'selection toolbar lost its topmost setting');
  await wait('.rail');await shot('bar');
  console.log('PASS: selection toolbar presentation');
  // The live hook is verified above. Keep unrelated desktop clicks and wheel
  // events out of the synthetic menu clicks while measuring toolbar movement.
  await panel.webContents.executeJavaScript('window.lens.call("patch",{enabled:false})');
  assert(!runtime.monitoring());assert(!win.isVisible());
  assert.equal(await runtime.offer(sample),false);
  for(let cycle=0;cycle<15;cycle++){
    assert.equal(await runtime.offer(sample,true),true);
    for(let i=0;i<100&&!win.isVisible();i++)await delay(20);
    assert(win.isVisible(),'toolbar failed to reopen on cycle '+cycle);
    if(cycle<14){
      await js('window.lens.call("dismiss")');
      assert(!win.isVisible());
    }
  }
  console.log('PASS: toolbar recovered on 15 consecutive hide and show cycles');
  const railPosition=async()=>{
    const b=win.getBounds();
    const pos=await js('(()=>{const r=document.querySelector(".rail").getBoundingClientRect();return {x:r.left,y:r.top}})()');
    return {x:b.x+pos.x,y:b.y+pos.y};
  };
  const anchored=await railPosition();
  await js('window.railNode=document.querySelector(".rail");void 0');
  for(const menu of ['sites','more','more','sites']){
    await act('toggle:'+menu);
    const pos=await railPosition();
    assert(Math.abs(pos.y-anchored.y)<=1.5 && Math.abs(pos.x-anchored.x)<=1.5,'toolbar moved');
    assert(await js('window.railNode===document.querySelector(".rail")'));
  }
  const rail=runtime.getBar(),baseline=rail.getBounds();
  for(const kind of ['sites','more']){
    win=rail;
    if(kind==='more')await act('toggle:more');
    await menuWindow(kind==='sites'?'.menu.models':'.menu.actions');
    if(kind==='sites')await shot('bar-menu');
    await shot('rail-'+kind);
    const bounds=win.getBounds();
    const geometry=await js(`(()=>{const r=document.querySelector('.menu').getBoundingClientRect();
      return {width:innerWidth,height:innerHeight,menu:r.width,root:r.height};
    })()`);
    assert.deepEqual(rail.getBounds(),baseline);
    assert(win!==rail&&rail.isVisible()&&win.isVisible());
    assert(Math.abs(geometry.width-geometry.menu)<=2,JSON.stringify(geometry));
    assert(Math.abs(geometry.height-geometry.root)<=2,JSON.stringify(geometry));
    assert(bounds.y>=baseline.y+baseline.height+3||bounds.y+bounds.height<=baseline.y-3);
    if(kind==='more'){
      assert(bounds.width<=210&&bounds.width<baseline.width);
      assert.equal(await js("new Set(Array.from(document.querySelectorAll('.actions button'),b=>b.getBoundingClientRect().left)).size"),1);
    }
    assert(Math.abs(bounds.width-win.getContentBounds().width)<=2,'Unexpected system frame');
  }
  win=rail;
  await act('toggle:sites');await menuWindow('.models');await act('use:gpt');
  assert(!win.isVisible());win=rail;panel.hide();await act('go:ask');
  win=panel;const web=await website('gpt');
  assert(panel.isVisible(),'toolbar should present the prepared panel');
  assert.equal(await web.executeJavaScript('document.querySelector("#model").innerText'),'快速');
  assert.deepEqual(await web.executeJavaScript('questions'),[]);
  assert(!await exists('#followup'));
  assert.deepEqual(copied,[]);
  await act('copy-question');assert(copied.pop().includes('多模型对比 · 示例'));
  assert.equal(await web.executeJavaScript('document.querySelector("textarea").value'),'');
  await js('window.lens.call("patch",{enabled:true})');
  assert(runtime.monitoring());
  powerMonitor.emit('lock-screen');
  await delay(120);assert(!runtime.monitoring());assert(!panel.isVisible());
  powerMonitor.emit('unlock-screen');
  await delay(150);assert(runtime.monitoring());panel.show();
  await wait('#draft');await act('enable');assert(!runtime.monitoring());
  await fill('#draft','怎样管理书签？');await act('extra:draft');await act('draft:direct');
  const visible=await website('deepseek');
  assert.deepEqual(await visible.executeJavaScript('questions'),[]);
  await act('copy-question');assert.equal(copied.pop(),'怎样管理书签？');
  await act('back');
  await act('providers');await act('disconnect:deepseek');await act('confirm');await wait('dialog',false);
  assert.equal((await state()).providers.find(p=>p.id==='deepseek').account,undefined);
  assert(!fs.existsSync(path.join(dir,'web-accounts','deepseek.bin')));
  await act('back');
  await js('window.lens.call("patch",{review:true})');
  await act('demo:ask');
  const cleared=await website('deepseek');
  assert.equal(await cleared.executeJavaScript('localStorage.getItem("signed")'),null);
  assert(!await exists('[data-do="ask"]'));
  assert.deepEqual(copied,[]);
  assert.equal(siteWindow('deepseek'),undefined);
  const beforeDirect=agentTurns().length;
  await act('direct-entry');await wait('[name=direct-choice]');await shot('direct-picker');
  await click('[name=direct-choice]');await wait('#switch-model option[value="fast"]');
  await shot('direct-confirm');
  await act('dismiss');await wait('dialog',false);
  assert.equal(await website('deepseek'),cleared);
  assert.equal((await state()).agents.length,0);
  assert.equal(agentTurns().length,beforeDirect);
  await act('direct-entry');await click('[name=direct-choice]');await wait('#switch-model option[value="fast"]');
  await click('#switch-model');await wait('#switch-model:open');await click('#switch-model option[value="fast"]');
  await act('confirm');await wait('dialog',false);await wait('[data-do="ask"]');
  assert.equal(agentTurns().length,beforeDirect);
  const connection=(await state()).agents[0];
  assert.equal(connection.engine,'codex');assert.equal(connection.model,'fast');
  assert.equal((await state()).primary,connection.id);
  await act('ask');await wait('.turn-tools');assert.equal(agentTurns().length,beforeDirect+1);
  assert.equal(agentTurns().at(-1).params.input[0].text,await js('chat.prompt'));
  await act('back');await js('window.lens.call("patch",{review:false})');
  const q='为什么月球有不同的形状？';
  assert(await runtime.offer({text:q,programName:'demo.exe'},true));
  win=runtime.getBar();await wait('.rail');await act('toggle:sites');await menuWindow('.menu.models');
  await shot('bar-agent-menu');
  await js(`window.beforeDemo=prefs;window.beforeId=current;
    prefs={...prefs,primary:'deepseek',providers:[
      ...prefs.providers.filter(p=>p.kind==='web').map(p=>p.id==='deepseek'?{...p,autoSend:true,account:{state:'signed',name:'小雨'}}:p),
      {id:'test-local',name:'127.0.0.1:8080',kind:'api',protocol:'openai',model:'demo-gateway/deepseek-v4-flash',effort:'high'},
      {id:'test-claude',name:'Claude Code',logo:'claude-color',kind:'agent',model:'demo-gateway/deepseek-v4-flash[1m]'}
    ]};current='deepseek';paint();`);
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.menu-section'),s=>s.dataset.key)"),['web','api','agent']);
  assert.equal(await js("document.querySelector('.models [data-status=signed]').innerText"),'小雨');
  await shot('bar-groups');
  await js('prefs=window.beforeDemo;current=window.beforeId;paint();');
  await delay(180);
  assert(await js("document.querySelector('.menu.models [aria-pressed=true]').innerText.includes('Codex')"));
  win=runtime.getBar();await act('toggle:sites');await act('go:ask');
  win=panel;await wait('.turn-tools');await shot('direct-answer');
  assert.equal(agentTurns().length,beforeDirect+2);
  assert(agentTurns().at(-1).params.input[0].text.includes(q));
  assert(!await exists('.web-surface,.copy-question'));
  assert.equal(panel.contentView.children.length,0);
  await fill('#followup','再举个例子');await act('follow');await wait('.turn:nth-child(2) .turn-tools');
  assert.equal(agentTurns().length,beforeDirect+3);
  assert.equal(agentTurns().at(-1).params.input[0].text,'再举个例子');
  await act('back');
  assert.deepEqual(copied,[]);
  fixtureOptions.claudeError={type:'system',subtype:'api_retry',error_status:401};
  const failedPrompt='为什么有闰年？';
  await js("window.lens.call('saveAgent',{engine:'claude',name:'Claude Code',model:'',primary:true})");
  assert(await runtime.offer({text:failedPrompt,programName:'demo.exe'},true));
  win=runtime.getBar();await wait('.rail');await act('go:ask');
  win=panel;await wait('.recovery [data-do="direct-entry"]');
  assert.match(await js("document.querySelector('.issue-text').textContent"),/授权失败.*401/);
  const original=await js('chat.prompt');
  assert(original.includes(failedPrompt));
  assert.equal(agentTurns().length,beforeDirect+3);
  await act('direct-entry');await wait('[name=direct-choice]');await click('[name=direct-choice]');
  await wait('#switch-model option[value="fast"]');
  assert.equal(await js("document.querySelector('#direct-default').checked"),false);
  await act('confirm');
  await wait('.turn-tools');
  assert.equal(agentTurns().length,beforeDirect+4);
  assert.equal(agentTurns().at(-1).params.input[0].text,original);
  assert.equal((await state()).primary,(await state()).agents.find(a=>a.engine==='claude').id);
  assert.deepEqual(copied,[]);
  await act('back');
  await wait('#draft');
  for(let i=0;i<40&&!await js("document.querySelector('.provider-choice').textContent.includes('model-a')");i++)await delay(40);
  assert.equal(await js("document.querySelector('.provider-choice b').innerText"),'Claude Code');
  assert.match(await js("document.querySelector('.provider-choice .home-identity').innerText"),/model-a/);
  assert.equal(await js("document.querySelector('.provider-choice .kind-badge').innerText"),'Agent');
  console.log('PASS: 401 stops retries, one-time switch on confirmation only, original question and default connection preserved');
  console.log('PASS: direct setup, cancel without sending, review, one-click selection answer and follow-up with no clipboard or website');
  // All of these URLs resolve to isolated HTML fixtures registered above.
  // No real account, browser profile or provider is contacted.
  const waitDelivery=async expected=>{
    for(let i=0;i<185;i++){
      const status=await js('chat?.delivery?.status');
      if(status===expected)return;
      if(!['sending','ready'].includes(status))throw Error('Expected '+expected+' delivery, got '+status+' (fixture focused '+panel.isFocused()+')');
      await delay(55);
    }
    throw Error('Delivery timed out: '+expected);
  };
  await act('settings');await act('tab:web');
  assert(!await exists('[data-send-site="claude"]'));
  await click('[data-send-site="gpt"]');
  assert.equal((await state()).sites.gpt.autoSend,true);
  await click('[data-send-site="gpt"]');
  assert.equal((await state()).sites.gpt.autoSend,false);
  await act('site:claude');await wait('#site-mode');assert(!await exists('#site-autosend'));await act('dismiss');
  await act('site:gpt');await wait('#site-autosend');
  assert.equal(await js("document.querySelector('#site-autosend').checked"),false);
  await click('#site-autosend');await shot('web-submit-setting');await act('confirm');await wait('dialog',false);
  assert.equal((await state()).sites.gpt.autoSend,true);assert.equal((await state()).sites.deepseek.autoSend,false);
  await act('default:gpt');await act('back');await wait('#draft');
  const oneQuestion='只提交这一次。\\ 与 "引号"\n第二行';
  await js("patch({review:false})");
  await fill('#draft',oneQuestion);await act('send-draft');
  const firstSite=await website('gpt');await waitDelivery('clicked');
  assert.deepEqual(await firstSite.executeJavaScript('questions'),[oneQuestion]);
  assert(Math.abs(firstSite.getZoomFactor()-.9)<.01);
  const normalPage=embedded('gpt').getBounds();
  assert(normalPage.y<=96 && normalPage.height>=panel.getContentSize()[1]-98);
  await act('web-read');await wait('.reading-header');
  assert(embedded('gpt').getBounds().height>=normalPage.height+44);
  assert.equal(await website('gpt'),firstSite);
  await act('web-zoom:1');assert(Math.abs(firstSite.getZoomFactor()-.95)<.01);
  await act('read-close');
  assert.deepEqual(await firstSite.executeJavaScript('questions'),[oneQuestion]);
  console.log('PASS: direct send switch, enlarged viewport, reading and zoom preserve the website without resubmission');
  await act('preview');await act('preview');await act('settings');await act('back');
  await website('gpt');await delay(250);
  assert.deepEqual(await firstSite.executeJavaScript('questions'),[oneQuestion]);
  assert.equal(await js("window.lens.call('webSubmit',chat.delivery)"),'cancelled');
  await act('back');await wait('#draft');
  await js("patch({review:true,primary:'yuanbao',sites:{yuanbao:{autoSend:true}}}).then(()=>{preferred=null;render()})");
  await fill('#draft','官网追问测试');await act('send-draft');await wait('[data-do="web-confirm"]');
  const yuanbao=await website('yuanbao');assert.deepEqual(await yuanbao.executeJavaScript('questions'),[]);
  await wait('[data-identity="yuanbao"][data-status="signed"]');
  assert.deepEqual((await state()).providers.find(p=>p.id==='yuanbao').account,{state:'signed',name:'示例昵称'});
  await act('web-confirm');await waitDelivery('enter');
  assert.deepEqual(await yuanbao.executeJavaScript('questions'),['官网追问测试']);
  await act('back');await wait('#draft');
  await js("patch({review:false,primary:'deepseek',sites:{deepseek:{autoSend:true,mode:'reuse'}}}).then(()=>{preferred=null;render()})");
  await fill('#draft','没有发送按钮也只使用一次回车');await act('send-draft');
  const deep=await website('deepseek');await waitDelivery('login');
  assert.deepEqual(await deep.executeJavaScript('questions'),[]);
  await deep.executeJavaScript('document.getElementById("login").click()');
  await delay(180);assert.deepEqual(await deep.executeJavaScript('questions'),[]);
  await act('back');await wait('#draft');
  await fill('#draft','没有发送按钮也只使用一次回车');await act('send-draft');
  assert.equal(await website('deepseek'),deep);await waitDelivery('enter');
  assert.deepEqual(await deep.executeJavaScript('questions'),['没有发送按钮也只使用一次回车']);
  await deep.executeJavaScript('document.querySelector("textarea").value="未提交草稿"');
  await act('back');await wait('#draft');await fill('#draft','另一条问题');await act('send-draft');
  assert.equal(await website('deepseek'),deep);await waitDelivery('draft');
  assert.equal(await deep.executeJavaScript('document.querySelector("textarea").value'),'未提交草稿');
  assert.equal(await deep.executeJavaScript('questions.length'),1);
  assert.deepEqual(copied,[]);
  console.log('PASS: opt-in web delivery, button, Enter, review gate, no duplicate on preview, restore or repeated IPC, no draft overwrite');
  assert.equal(errors.length,0);
  console.log('PASS: settings, isolated web login, manual web mode by default, opt-in submission only, logout, API stream, protected keys, separate histories, compare, stop, reset, toolbar and layout');
}
const watchdog=setTimeout(()=>{console.error('Desktop suite timed out');app.exit(1);},180000);
run().catch(err=>{console.error(err);process.exitCode=1;}).finally(()=>{
  clearTimeout(watchdog);
  console.log('Lens UI test artifacts '+shots);
  server.close();
  if(process.exitCode)app.exit(process.exitCode);
  else app.quit();
});
