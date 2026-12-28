'use strict';
// Render the actual UI offscreen with local data only, independent of the
// desktop DPI, installed Agent programs, website sessions and system hotkeys.
const {app,ipcMain,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const {normalize,snapshot}=require('../core.cjs');
const {harness}=require('./fixture-agent.cjs');
const {setTimeout:delay}=require('node:timers/promises');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lens-ui-'));
app.setPath('userData',dir);
const scale=Number(process.env.LENS_LAYOUT_SCALE)||1;
app.commandLine.appendSwitch('force-device-scale-factor','1');
const locale=process.env.LENS_LAYOUT_LANG==='en'?'en':'zh-CN';
const cfg=normalize({locale,primary:'qwen',sites:{qwen:{selectedModel:'快速'},gpt:{selectedModel:'深度思考'}}});
const state={...snapshot(cfg),webChats:{qwen:'live',gpt:'live'},
  platform:'win32',version:require('../package.json').version,revision:1,shortcutBound:true,monitoring:true};
async function run(){
  console.log('Layout pictures',dir);
  await app.whenReady();
  const {agents}=harness();
  const win=new BrowserWindow({width:718,height:586,frame:false,show:false,webPreferences:{
    preload:path.join(__dirname,'../preload.cjs'),backgroundThrottling:false,sandbox:true,contextIsolation:true,offscreen:true
  }});
  const wc=win.webContents,errors=[],copies=[];
  wc.on('console-message',e=>{if(e.level==='error')errors.push(e.message);});
  const examples=[
    ['ask','提问','为什么夏天白天比冬天长？','天文助手'],
    ['translate','翻译','A good question opens new doors.','本机翻译'],
    ['summary','总结','这场会议有哪些讨论要点和后续安排？','通义千问'],
    ['rewrite','润色','和团队同步一下，本周的进度和后面的安排都已经整理好了。','写作助手'],
    ['direct','直接提问','如何给书架上的书分类？','DeepSeek']
  ].map(([action,title,text,name],index)=>({
    action,title,text,key:'example-'+index,time:Date.now()-index*43200000,sources:index===2||index===4?
      [{id:index===2?'qwen':'deepseek',name,kind:'web',turns:[]}]:
      [{id:'local',name,kind:'api',model:'本地模型',resumable:true,turns:[
        {answer:'地球自转轴有一定的倾斜角度。夏天，所在半球朝向太阳，太阳每天在地平线以上的时间更长。'},
        {follow:'南北半球的季节相同吗？',answer:'两个半球的季节相反。北半球是夏天时，南半球是冬天。'}
      ]}]
  }));
  ipcMain.handle('lens:call',(_,name,p)=>{
    if(name==='copy'){copies.push(p);return {ok:true};}
    if(name==='recentList')return {ok:true,result:examples};
    if(name==='state')return {ok:true,result:state};
    if(name==='agentList')return {ok:true,result:agents.available()};
    if(name==='agentModels')return agents.models(p).then(result=>({ok:true,result}));
    if(['webViewport','cancelAgentProbe'].includes(name))return {ok:true};
    throw Error('Unexpected IPC '+name);
  });
  await win.loadFile(path.join(__dirname,'../ui/panel.html'));
  wc.setZoomFactor(scale);
  const js=async s=>{
    try{return await wc.executeJavaScript(s,true);}
    catch(error){console.error('Layout step failed:',s.slice(0,180),errors.slice(-3));throw error;}
  };
  for(let i=0;i<60&&!await js('!!document.querySelector("#draft")');i++)await delay(50);
  await js(`window.realSites=prefs.providers;window.fixtureChat=({web=false,ids=['qwen'],action='ask',follow=false,preview=false,long=false}={})=>{
    view='chat';
    prefs.providers=web?realSites:realSites.map(p=>({...p,kind:'api',model:prefs.locale==='en'?'demo-model':'测试模型'}));
    chat={ids,action,webReady:true,language:'auto',options:{...prefs.actionOptions},scope:'all',follow:'',preview,thread:{},pending:[],
      text:long?'请简明扼要地概括以下段落。'.repeat(28):action==='translate'?'A good question opens new doors.':'用一句话解释日食，不超过 40 字。'};
    for(const id of ids){
      if(web)continue;
      const t=initThread(id);
      t.model=provider(id).model;
      const answer=action==='translate'?'一个好问题，能为你打开新的大门。':id==='qwen'?'当月球运行到太阳和地球之间，挡住部分或全部阳光时，就会发生日食。':'月球在太阳和地球之间遮住阳光，地球上部分地区就能看到日食。';
      t.turns=[{token:id+'1',question:chat.text,answer}];
      if(follow)t.turns.push({token:id+'2',follow:true,question:'那月食呢？',answer:'月食是地球挡住照向月球的阳光，月球进入地球阴影的现象。'});
    }
    render();
  }; void 0`);
  let shots=0;
  async function shot(name,width,height,code,theme='light'){
    win.setContentSize(Math.round(width*scale),Math.round(height*scale));
    await js(`closeModal();applyTheme({...prefs,theme:'${theme}',size:${width===384?18:15}});${code};void 0`);
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
    await delay(85);
    const report=await js(`(()=>{
      const issues=[];
      const selectors='body,header,.title,.home,.wrap,.settings nav,.settings-body,.set-list,.model,.chat,.source-row,.board-title,.feed,footer,dialog,.modal-body,.modal-bottom,.recent-pane,#recent-list,.recent-row,.recent-open,.home-actions,.rail,.service-grid,.themes,.tool-row,.tool-order,.site-row,.web-tools,.connection-controls,.reasoning-field,.compose-heading,.quick-effort';
      for(const item of document.querySelectorAll(selectors)){
        if(item.scrollWidth>item.clientWidth+2)issues.push(item.className+' overflow '+(item.scrollWidth-item.clientWidth));
      }
      for(const item of document.querySelectorAll('.title-select,.switch-provider,.switch-model,.task>.clip,.title-select.language,.send')){
        if(item.offsetWidth<16)issues.push(item.className+' too small');
      }
      for(const item of document.querySelectorAll('.chat-title .clip')){
        if(item.closest('select')||!item.clientWidth)continue;
        if(item.parentElement.classList.contains('task') && item.textContent.length>4)continue;
        if(item.scrollWidth>item.clientWidth)issues.push('Clipped title '+item.textContent+' '+item.clientWidth+'/'+item.scrollWidth);
      }
      if(view==='chat'&&document.querySelector('.web-chat')&&!chat.preview){
        const surface=document.querySelector('.web-surface').getBoundingClientRect();
        const limit=chat.reading?45:document.querySelector('#action:open')?160:96;
        if(surface.top>limit||surface.bottom<innerHeight-1)issues.push('Web answer lost space '+surface.top+'..'+surface.bottom);
      }
      if(view==='chat' && document.querySelector('.feed,.web-surface').offsetHeight<65)issues.push('Answer area too short');
      if(view==='home'&&!document.querySelector('dialog')&&document.querySelector('.home-bottom').getBoundingClientRect().bottom>innerHeight+1)
        issues.push('Connection buttons outside initial view');
      if(view==='home'&&!document.querySelector('dialog')&&!prefs.warning){
        const home=document.querySelector('.home');
        if(home.scrollHeight>home.clientHeight+1)issues.push('Unexpected home scrollbar '+(home.scrollHeight-home.clientHeight));
        for(const el of document.querySelectorAll('.preview .action-label,.home-actions .action-label,.provider-info b')){
          if(el.textContent.length<=4 && el.clientWidth && el.scrollWidth>el.clientWidth+1)issues.push('Clipped home label '+el.textContent);
        }
      }
      for(const el of document.querySelectorAll('.settings nav button,.tab-group button span,.settings-title h2,.home-actions .send')){
        if(el.clientWidth&&el.scrollWidth>el.clientWidth+1)issues.push('Control clipped '+el.textContent);
      }
      if(document.querySelector('#scope')?.value==='all' && document.querySelector('#scope').offsetWidth<102)issues.push('Follow-up scope clipped');
      const checked=document.querySelector('.pick-item:has(:checked)');
      if(checked&&checked.getBoundingClientRect().bottom>document.querySelector('.modal-body').getBoundingClientRect().bottom)issues.push('Selected model outside picker');
      for(const row of document.querySelectorAll('.connected')){
        const label=row.querySelector('.connection-name b'),logo=row.querySelector('.model-icon');
        if(label.clientWidth<60||logo.getBoundingClientRect().left>label.getBoundingClientRect().left)issues.push('Saved service name obscured');
      }
      const boards=document.querySelector('.boards');
      if(boards&&boards.scrollWidth>boards.clientWidth+1)issues.push('Clipped comparison');
      if(view==='chat'&&chat.ids.length===1&&!chat.preview&&document.querySelector('.answer,.turn .warn')?.getBoundingClientRect().top>171)
        issues.push('Answer starts too low');
      return issues;
    })()`);
    const image=await wc.capturePage(undefined,{stayHidden:true});
    fs.writeFileSync(path.join(dir,name+'.png'),image.toPNG());
    if(report.length)errors.push({name,report});
    shots++;
  }
  await shot('home',718,586,"view='home';render()");
  await shot('home-small',384,498,"view='home';render()");
  await shot('home-minimum',384,394,"view='home';render()");
  for(const [w,h] of [[384,465],[442,475],[501,498],[556,500],[606,520],[661,541],[684,440],[820,394],[1040,768]]){
    await shot('home-'+w,w,h,"view='home';render()");
  }
  await shot('home-night',718,586,"view='home';render()",'dark');
  await shot('history',538,548,"view='home';render();showHistory()");
  await shot('history-small',384,394,"showHistory()",'dark');
  await shot('history-detail',538,548,"call('recentList').then(items=>recentDetail(items[0]))");
  await shot('history-detail-small',384,394,"call('recentList').then(items=>recentDetail(items[0]))",'dark');
  await shot('history-web',384,394,"call('recentList').then(items=>recentDetail(items[2]))",'mint');
  await shot('history-privacy',384,394,"openSettings('privacy')",'sand');
  await shot('continue-home',538,548,"view='home';prefs.sites.qwen.mode=provider('qwen').webMode='reuse';render()");
  await shot('sessions',538,548,"webSession('qwen')");
  await shot('sessions-small',384,394,"webSession('qwen')",'dark');
  await shot('continue-chat',538,548,"fixtureChat({web:true})");
  await shot('link-settings',538,548,"prefs.webChats.gpt='linked';prefs.sites.gpt.mode=provider('gpt').webMode='remember';webSession('gpt')");
  await js("for(const id of ['qwen','gpt']){prefs.webChats[id]='live';prefs.sites[id].mode='default';provider(id).webMode='new'}void 0");
  await shot('picker',490,530,"picker(['qwen'],false,()=>{})");
  await shot('official',538,548,"fixtureChat({web:true})");
  await shot('web-compact',752,736,"fixtureChat({web:true,ids:['deepseek']});provider('deepseek').autoSend=true;chat.delivery={id:'deepseek',status:'enter'};render()");
  await shot('web-read',538,548,"chat.reading=true;render()");
  await shot('web-read-small',384,394,'render()','dark');
  for(const width of [384,436,521,591,701]){
    await shot('web-auto-'+width,width,488,"fixtureChat({web:true,ids:['deepseek']});chat.delivery={id:'deepseek',status:'enter'};render()");
  }
  await js("provider('deepseek').autoSend=false;void 0");
  await shot('yuanbao',538,548,"fixtureChat({web:true,ids:['yuanbao']})");
  assert(await js("document.querySelector('.task>.clip').innerText===tr('提问') && document.querySelector('.full-lang').clientWidth>=52"));
  await shot('direct',538,548,"directPicker()");
  await shot('direct-small',384,394,"directPicker().then(()=>document.querySelector('[name=direct-choice]').click())",'dark');
  assert(await js("document.querySelector('.modal-bottom #direct-default').checked"));
  await shot('direct-claude',538,548,"directPicker().then(()=>document.querySelectorAll('[name=direct-choice]')[1].click())");
  assert(await js("document.querySelector('#switch-model').value==='' && document.querySelector('dialog [data-do=confirm]').innerText.includes('Claude Code')"));
  await shot('official-small',384,394,"fixtureChat({web:true,preview:true,long:true})");
  await shot('official-compare',384,394,"fixtureChat({web:true,ids:['qwen','gpt']})");
  await shot('official-compare-wide',984,540,"fixtureChat({web:true,ids:['qwen','gpt']})");
  await shot('multi-direct',538,548,"fixtureChat({web:true,action:'direct',ids:['yuanbao','gpt']})");
  await shot('direct-task',521,548,"fixtureChat({web:true,action:'direct'})");
  await shot('task-translate',522,548,"fixtureChat({web:true,action:'translate'});chat.language='葡萄牙语';render()");
  await shot('task-todo',538,548,"fixtureChat({web:true,action:'todo'});chat.options.todo={...chat.options.todo,format:'按负责人分组'};render()");
  await js(`window.agentExample=()=>{fixtureChat({follow:true});Object.assign(provider('qwen'),{kind:'agent',engine:'claude',name:'Claude Code',logo:'claude-color',model:''});chat.thread.qwen.model='';render()};void 0`);
  await shot('agent-direct',538,548,'agentExample()');
  await shot('agent-error',384,394,"agentExample();chat.thread.qwen.turns=[{error:'服务授权失败（401）。请在 Claude Code 中检查登录和服务配置，或换个服务重问。'}];render()");
  assert(await js('!!document.querySelector(".recovery [data-do=direct-entry]")'));
  await shot('agent-home',538,548,"view='home';render()");
  assert(await js("document.querySelector('.provider-choice .kind-badge').innerText==='Agent' && document.querySelector('.provider-choice .home-identity').innerText.includes('model-a') && !!document.querySelector('.home-effort')"));
  await shot('question',538,548,'fixtureChat()');
  await shot('follow',538,548,'fixtureChat({follow:true})');
  await shot('question-night',538,548,'fixtureChat({follow:true})','dark');
  await shot('review',384,394,`fixtureChat({preview:true,long:true});chat.thread.qwen.turns=[];chat.pending=['qwen'];render()`);
  await shot('progress',538,548,`fixtureChat();chat.thread.qwen.loading=true;chat.thread.qwen.turns[0]={token:'test',loading:true};render()`);
  // The start of a non-streamed answer stays in view. A user can scroll
  // elsewhere, open settings, and return to the same part of that answer.
  const snippet='const tags = ["Vue", "CSS", "TypeScript"];\n'+
    'const short = tags.filter(tag => tag.length < 5);\n'+
    'const labels = short.map(tag => tag.toLowerCase());\n';
  const lesson=locale==='en'?[
    '## Filter the list, then transform it',
    '**filter decides which items to keep. map decides what each item becomes.** Suppose we want the short tags in a list, written in lowercase.',
    '| Step | Operation | Result |\n| --- | --- | --- |\n| Input | Read the tags | Vue, CSS, TypeScript |\n| filter | Keep tags under five characters | Vue, CSS |\n| map | Convert to lowercase | vue, css |',
    '> Both methods return a new array. The original list stays intact.',
    '### Example',
    '```js\n'+snippet+'```',
    '### Which one should I use?',
    '- Use **filter** to keep only some items, like unfinished tasks.\n- Use **map** to transform each item, like extracting every task title.\n- Chain them to do both.',
    'Filtering first means the mapping function runs only on items you kept.'
  ].join('\n\n'):[
    '## 筛选元素，再转换内容',
    '**filter 决定留下谁，map 决定把它变成什么。** 假设我们要从一组标签里找出短标签，再把它们转成小写。',
    '| 步骤 | 操作 | 结果 |\n| --- | --- | --- |\n| 输入 | 读取标签 | Vue、CSS、TypeScript |\n| filter | 保留长度小于 5 的标签 | Vue、CSS |\n| map | 转为小写 | vue、css |',
    '> 两个方法都会返回新数组，原来的标签列表保持不变。',
    '### 代码示例',
    '```js\n'+snippet+'```',
    '### 如何选择？',
    '- **需要筛选**时用 `filter`，例如只保留未完成的任务。\n- **需要转换**时用 `map`，例如取出每个任务的标题。\n- 两者都需要时，可以把它们连起来使用。',
    '如果先筛选再转换，转换函数只会运行在留下的那些元素上。'
  ].join('\n\n');
  await shot('reading',718,586,`chat.text=prefs.locale==='en'?'How do filter and map differ in JavaScript? Show an example.':'举个例子，讲讲 JavaScript 中 filter 和 map 的区别。';chat.thread.qwen.loading=false;
    Object.assign(chat.thread.qwen.turns[0],{loading:false,answer:${JSON.stringify(lesson)}});render()`);
  assert(await js("$('.feed').scrollTop===0 && !$('.feed-jump').hidden && !!$('.answer table')"));
  assert(await js("$('.feed-jump').getBoundingClientRect().bottom <= $('.feed').getBoundingClientRect().top"));
  await js("$('.feed-jump').click();void 0");
  await delay(55);
  assert(await js("$('.feed').scrollTop>0 && $('.feed-jump').dataset.up==='true'"));
  await js("$('.feed-jump').click();$('.feed').scrollTop=96;openSettings('style');back();void 0");
  assert(await js("Math.abs($('.feed').scrollTop-96)<2"));
  await shot('reading-code',538,548,"$('.code-block').scrollIntoView({block:'center'})",'dark');
  await js("$('.code-block button').click();void 0");
  await delay(45);
  assert.equal(copies.pop(),snippet);
  await shot('reading-small',384,394,"$('.feed').scrollTop=0");
  await shot('reading-comparison',780,590,`fixtureChat({ids:['qwen','gpt']});chat.text='举个例子，讲讲 JavaScript 中 filter 和 map 的区别。';chat.thread.qwen.turns[0].answer=${JSON.stringify(lesson)};chat.thread.gpt.turns[0].answer='用 filter 筛选，用 map 做转换。例如先挑出未读邮件，再提取出每一封邮件的标题。';render();$('.feed').scrollTop=0`);
  await shot('error',538,548,`fixtureChat({ids:['kimi']});chat.thread.kimi.turns[0]={token:'test',error:'请检查 API 密钥。'};render()`);
  assert(await js('!!document.querySelector(".recovery [data-do^=retry]")'));
  await shot('send-error',538,548,`fixtureChat({ids:['yuanbao']});chat.thread.yuanbao.turns[0]={token:'test',error:'API 暂时无法连接，请检查网络与服务地址。'};render()`);
  assert(await js('!!document.querySelector(".recovery [data-do=single]") && !document.querySelector(".recovery [data-do^=login]")'));
  await shot('send-error-small',384,394,'render()','dark');
  await shot('translation',384,394,"fixtureChat({action:'translate'})");
  await shot('long',384,394,"fixtureChat({long:true,preview:true,action:'translate'})");
  await shot('compare',820,532,"fixtureChat({ids:['qwen','gpt'],follow:true})");
  await shot('compare-small',384,394,"fixtureChat({ids:['qwen','gpt'],action:'translate'})");
  assert(await js('document.querySelector(".board-tabs").offsetWidth>0'));
  await shot('compare-small-next',384,394,`document.querySelector('[data-do="show-answer:gpt"]').click()`);
  assert(await js(`chat.visible==='gpt'&&getComputedStyle(document.querySelector('.board[data-key="gpt"]')).visibility==='visible'&&getComputedStyle(document.querySelector('.board[data-key="qwen"]')).visibility==='hidden'`));
  await shot('compare-three',718,586,"fixtureChat({ids:['qwen','gpt','deepseek'],follow:true})");
  await shot('compare-three-wide',1090,580,'render()');
  assert(await js('document.querySelector(".board-tabs").offsetWidth===0'));
  await shot('compare-draft',384,394,`fixtureChat({ids:['qwen','gpt','deepseek'],preview:true,long:true});document.querySelector('#followup').value='换一种说法\\n'.repeat(8)`);
  await shot('compare-long',384,394,"prefs.actions[0].name='翻译为指定语言并总结';fixtureChat({ids:['qwen','gpt'],action:'translate'});chat.language='意大利语';render();prefs.actions[0].name=prefs.actions[0].defaultName");
  await js('prefs.providers=realSites;void 0');
  for(const name of ['web','api','agents','actions','prompts','style','privacy']){
    await shot(name,718,586,`view='home';openSettings('${name}')`);
    await shot(name+'-medium',538,548,'render()');
    await shot(name+'-small',384,480,'render()','dark');
  }
  await shot('scope',718,586,"openSettings('actions');editScope()");
  await shot('continue-web',718,586,"prefs.webMode='remember';openSettings('web')");
  await shot('prompt',538,548,"openSettings('prompts');editPrompt('custom')");
  for(const id of ['translate','ask','summary','explain','rewrite','todo','direct','custom']){
    await shot('settings-'+id,538,548,`openSettings('prompts');editPrompt('${id}')`);
    await shot('settings-small-'+id,384,394,`openSettings('prompts');editPrompt('${id}')`,'dark');
  }
  await shot('auto-direction',538,548,"fixtureChat({web:true,action:'translate'});chat.text='系统性的 LLM 学习教程';render();currentOptions()");
  await shot('current-summary',538,548,"fixtureChat({action:'summary'});currentOptions()",'mint');
  await shot('site',384,394,"prefs.providers=realSites;openSettings('web');siteEditor()");
  await shot('api-editor',538,548,"openSettings('api');editApi()");
  await shot('agent-editor',538,548,"openSettings('agents');editAgent(null,'codex')");
  await shot('style-mint',718,586,"openSettings('style')",'mint');
  await shot('style-sand',718,586,"openSettings('style')",'sand');
  await shot('style-dark',718,586,"openSettings('style')",'dark');
  // Open real in-page pickers with a local user gesture. A system dropdown
  // produces no option rectangles inside the page and cannot pass this check.
  async function menu(name,width,height,setup,selector,theme){
    await shot(name,width,height,setup+`;document.querySelector('${selector}').showPicker()`,theme);
    const info=await js(`(()=>{
      const el=document.querySelector('select:open');
      if(!el)return null;
      const o=el.selectedOptions[0],r=o.getBoundingClientRect(),parent=el.getBoundingClientRect();
      const popup=getComputedStyle(el,'::picker(select)');
      const web=document.querySelector('.web-surface');
      const page=web?.getBoundingClientRect(),header=document.querySelector('header').getBoundingClientRect();
      const clear=!page||document.querySelector('dialog')||[...el.options].every(item=>{
        const box=item.getBoundingClientRect();
        return box.top>=header.bottom&&box.right<=innerWidth&&box.left>=0&&(box.bottom<=page.top||box.top>=page.bottom);
      });
      return {id:el.id,appearance:getComputedStyle(el).appearance,
        position:[Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)],
        bounds:[innerWidth,innerHeight],radius:popup.borderRadius,
        fits:!!clear&&r.height>=26&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,
        control:[Math.round(parent.x),Math.round(parent.y),Math.round(parent.width)]};
    })()`);
    if(!info?.fits||info.appearance!=='base-select')errors.push({name,info});
  }
  await menu('session-options',538,548,"view='home';render();webSession('gpt')",'#site-mode','light');
  await menu('protocol-options',538,548,"openSettings('api');editApi()",'#api-protocol','dark');
  await menu('api-choices',384,394,"editApi()",'#api-preset','mint');
  await menu('model-options',538,548,`editApi();modelOptions(document.querySelector("#api-model"),{models:['快速回答','深度思考','专家模式'].map(id=>({id}))},false,'快速回答')`,'#api-model','light');
  await menu('web-options',718,586,"openSettings('web')",'[data-pref=webMode]','light');
  await menu('action-options',538,548,"fixtureChat({web:true})",'#action','light');
  await menu('language-options',384,394,"fixtureChat({web:true,action:'translate'});currentOptions()",'#translation-target','sand');
  await menu('action-small',384,394,"fixtureChat({web:true,action:'translate'})",'#action','dark');
  await menu('action-wide',855,520,"fixtureChat({web:true,action:'translate'});currentOptions()",'#translation-target','dark');
  await menu('agent-options',530,547,"prefs.providers=realSites;view='home';openSettings('agents');editAgent(null,'codex')",'#agent-engine','mint');
  await menu('model-long',390,460,`editApi();modelOptions(document.querySelector("#api-model"),{models:['测试','example-provider/'.repeat(8)+'-instruct','快速回答'].map(id=>({id}))},false,'测试')`,'#api-model','light');
  await menu('scope-options',718,586,"fixtureChat({ids:['gpt','qwen']})",'#scope','light');
  await menu('mixed-scope',538,548,"fixtureChat({ids:['qwen','gpt','deepseek']});prefs.providers.find(p=>p.id==='qwen').kind='web';render()",'#scope','mint');
  const asClaude=`view='home';preferred=null;prefs.primary='test-claude';
    prefs.providers=[...realSites,{id:'test-claude',engine:'claude',logo:'claude-color',kind:'agent',model:'',name:'Claude Code'}];
    catalogs.set('test-claude',{current:'sample-gw/demo-large[1m]',levels:['low','medium','high','xhigh','max'],effort:'high',models:[{id:'extra-long-id'.repeat(10),name:'测试模型'}]});
    render();picker(['test-claude'],false,()=>{});`;
  await shot('picker-claude',538,548,asClaude);
  const checkLabel=async()=>{
    const bounds=await js(`(()=>{
      const trigger=document.querySelector('[data-model-list]'),label=trigger.querySelector('selectedcontent');
      return {space:trigger.getBoundingClientRect().right-label.getBoundingClientRect().right,
        phone:innerWidth<450,range:label.scrollWidth-label.clientWidth,content:label.innerText};
    })()`);
    assert(bounds.space>=20,JSON.stringify(bounds));
    assert(bounds.content.includes('sample-gw/demo-large[1m]'));
    if(!bounds.phone)assert(bounds.range<2,JSON.stringify(bounds));
  };
  await checkLabel();
  assert.equal(await js("document.querySelector('#effort-test-claude').options.length"),6);
  await js("document.querySelector('#effort-test-claude').showPicker()");
  assert(await js("document.querySelector('#effort-test-claude').matches(':open')"));
  await js("document.querySelector('#effort-test-claude').blur()");
  await js(`window.filterDemo=document.querySelector('#provider-filter');
    filterDemo.value='yuanbao';filterDemo.dispatchEvent(new Event('input'));void 0`);
  assert(await js(`document.querySelectorAll('.pick-item:not([hidden])').length===1 && document.querySelector('dialog [data-do=confirm]').disabled`));
  await js(`document.querySelector('#pick-yuanbao').click();void 0`);
  assert(await js(`!document.querySelector('dialog [data-do=confirm]').disabled`));
  await shot('picker-claude-small',384,394,asClaude,'dark');
  await checkLabel();
  await shot('picker-claude-compare',538,548,asClaude.replace("picker(['test-claude'],false","picker(['test-claude','yuanbao'],true"));
  const quick=`view='home';
    prefs.providers=[...realSites,{id:'demo-api',kind:'api',protocol:'openai',model:'快速回答',name:'本地助手'}];
    prefs.primary='demo-api';preferred=null;
    catalogs.set('demo-api',{models:['快速回答','深度思考','专家模式'].map(id=>({id}))});
    render();picker(['demo-api'],false,()=>{});`;
  await menu('model-picker',538,548,quick,'[data-model-list]','light');
  await menu('model-picker-small',384,394,quick,'[data-model-list]','dark');
  const longNames=`closeModal();view='home';preferred=null;
    prefs.providers=realSites;prefs.primary='deepseek';
    prefs.actions.forEach((a,i)=>{if(i<4)a.name='给团队汇报的正式摘要'+i});render()`;
  await shot('long-tools',384,394,longNames);
  await shot('long-tool-order',538,548,"openSettings('prompts')");
  const connections=`prefs.agents=[{id:'test-agent',name:'Claude Code',kind:'agent',engine:'claude',flag:'stream-json',logo:'claude-color',model:'demo-gateway/deepseek-v4-flash[1m]'}];
    prefs.primary='test-agent';prefs.providers=[...realSites,...prefs.agents];openSettings('agents')`;
  await shot('agent-saved',718,586,connections);
  await shot('agent-saved-small',384,490,'render()','dark');
  await shot('api-at-breakpoint',661,586,"openSettings('api')");
  await shot('sites-at-breakpoint',661,586,"openSettings('web')");
  const demo=`view='home';preferred=null;prefs.primary='deepseek';prefs.webMode='new';prefs.actions.forEach(a=>a.name=a.defaultName);
    prefs.providers=[...realSites.map(p=>p.id==='deepseek'?{...p,autoSend:true,account:{state:'signed',name:'小雨'}}:
      p.id==='gpt'?{...p,account:{state:'last',name:'m•••@example.com'}}:p.id==='yuanbao'?{...p,account:{state:'guest'}}:p),
      {id:'test-local',name:'127.0.0.1:8080',kind:'api',protocol:'openai',model:'demo-gateway/deepseek-v4-flash'},
      ...prefs.agents];render();`;
  await shot('signed-home',718,586,demo);
  await shot('signed-web',718,604,"openSettings('web')");
  await shot('signed-web-small',384,490,"render()",'dark');
  await shot('signed-web-session',538,548,"webSession('deepseek')");
  await shot('grouped-picker',688,790,demo+"picker(['deepseek'],false,()=>{})");
  assert.equal(await js("document.querySelectorAll('.pick-group[data-group]').length"),3);
  await js(`window.findAccount=document.querySelector('#provider-filter');
    findAccount.value='小雨';findAccount.dispatchEvent(new Event('input'));void 0`);
  assert.equal(await js("document.querySelectorAll('.pick-item:not([hidden])').length"),1);
  assert.equal(await js("document.querySelector('.pick-item:not([hidden])').dataset.provider"),'deepseek');
  await shot('grouped-desktop',718,586,demo+"provider('deepseek').account.name='abc•••52@example.com';picker(['deepseek'],false,()=>{})");
  assert(await js("(()=>{const a=document.querySelector('.web-item .web-status[data-status=signed]');return a.scrollWidth<=a.clientWidth+1})()"));
  assert(await js(`(()=>{const a=document.querySelector('.pick-item[data-provider=test-agent] .inactive-model');
    return a.offsetHeight>0&&a.getBoundingClientRect().bottom<=document.querySelector('.modal-bottom').getBoundingClientRect().top;})()`));
  await shot('grouped-picker-small',384,490,demo+"picker(['deepseek'],false,()=>{})",'dark');
  await shot('grouped-compare',538,548,demo+"picker(['deepseek','test-agent'],true,()=>{})");
  const savedApi=demo+`
    window.localModel=provider('test-local');Object.assign(localModel,{effort:'high',base:'http://127.0.0.1:8080/v1',stream:true});
    prefs.apis=[localModel];prefs.primary=localModel.id;
    catalogs.set(localModel.id,{models:[{id:localModel.model,levels:['none','low','high','max'],effort:'low'}]});render();`;
  await shot('api-home-effort',718,586,savedApi);
  await shot('api-home-small',384,394,savedApi,'dark');
  await menu('api-home-levels',718,586,savedApi,'[data-quick-effort]','light');
  await shot('api-settings-effort',718,586,savedApi+"openSettings('api')");
  await shot('api-settings-small',384,490,"render()",'dark');
  await menu('api-settings-menu',661,586,"render()",'[data-quick-effort]','mint');
  const pickApi=savedApi+"picker(['test-local'],false,()=>{})";
  await shot('api-strength-picker',718,586,pickApi);
  await shot('api-strength-small',384,394,pickApi,'dark');
  await menu('api-strength-menu',538,548,pickApi,'#effort-test-local','light');
  const manualApi=`openSettings('api');editApi();document.querySelector('#api-manual').value='deepseek-v4.1-flash';
    document.querySelector('#api-manual').dispatchEvent(new Event('input'))`;
  await shot('api-editor',718,586,manualApi);
  assert.deepEqual(await js("Array.from(document.querySelector('#api-effort').options,o=>o.value)"),['','none','low','high','max']);
  await menu('api-editor-menu',538,548,manualApi,'#api-effort','light');
  await shot('api-editor-small',384,490,manualApi,'dark');
  assert(await js("document.querySelector('#api-effort').getBoundingClientRect().bottom<=document.querySelector('.modal-bottom').getBoundingClientRect().top"));
  const strengthChat=`fixtureChat({follow:true});Object.assign(provider('qwen'),{logo:'',name:'127.0.0.1:8080',model:'demo-gateway/deepseek-v4-flash',effort:'high'});chat.thread.qwen.model=provider('qwen').model;render()`;
  await shot('api-chat-effort',718,586,strengthChat);
  await shot('api-chat-small',384,394,strengthChat,'dark');
  await shot('api-compare-effort',718,586,strengthChat.replace('follow:true',"ids:['qwen','gpt']"));
  assert(await js("Array.from(document.querySelectorAll('.long-model .switch-provider .clip'),el=>el.scrollWidth<=el.clientWidth+1).every(Boolean)"));
  assert.deepEqual(errors,[]);
  console.log('PASS:',shots,'layout checks');
}
run().then(()=>app.quit(),e=>{console.error(e);app.exit(1);});
