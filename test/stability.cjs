'use strict';
const {app,session}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lens-stability-'));
app.setPath('userData',dir);
const {start}=require('../main.cjs');
const {sites}=require('../core.cjs');

async function run(){
  await app.whenReady();
  const html=fs.readFileSync(path.join(__dirname,'site.html'),'utf8');
  for(const site of sites){
    session.fromPartition('persist:lens-'+site.id).protocol.handle('https',()=>new Response(html,{headers:{'content-type':'text/html;charset=utf-8'}}));
  }
  const server=require('node:http').createServer(async(req,res)=>{
    for await(const _ of req){}
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    const frame=text=>res.write('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\n');
    frame('回复\n');
    await delay(510);
    frame('用于检查窗口滚动的较长回答。\n'.repeat(80));
    res.end('data: [DONE]\n\n');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const runtime=await start({copy:()=>{}});
  const win=runtime.panel, wc=win.webContents;
  if(!win.isVisible())win.show();
  const js=code=>wc.executeJavaScript(code);
  async function waitFor(expr){
    for(let i=0;i<220;i++){
      if(await js('!!('+expr+')'))return;
      await delay(50);
    }
    throw Error('Timed out waiting for '+expr+' '+await js('document.body.innerText.slice(0,300)'));
  }
  const wait=selector=>waitFor('document.querySelector('+JSON.stringify(selector)+')');
  async function click(selector){
    await wait(selector);
    const point=await js(`(()=>{const b=document.querySelector(${JSON.stringify(selector)});
      b.scrollIntoView({block:'nearest'});const r=b.getBoundingClientRect();
      return {x:Math.floor(r.x+r.width/2),y:Math.floor(r.y+r.height/2)};})()`);
    for(const type of ['mouseMove','mouseDown','mouseUp'])wc.sendInputEvent({type,...point,button:'left',clickCount:1});
    await delay(110);
  }
  const act=key=>click('[data-do="'+key+'"]');
  await wait('#draft');
  await js(`window.lens.call('patch',{primary:'gpt',shortcut:'',theme:'light'})`);
  await delay(180);
  const initial=win.getBounds(),bounds=[],frames={count:0,blank:0};
  const moved=()=>bounds.push(win.getBounds());
  win.on('move',moved);win.on('resize',moved);
  wc.beginFrameSubscription(false,image=>{
    const bytes=image.resize({width:64,height:48,quality:'good'}).toBitmap();
    let min=255,max=0;
    for(let i=1;i<bytes.length;i+=4){min=Math.min(min,bytes[i]);max=Math.max(max,bytes[i]);}
    if(max-min<8)frames.blank++;
    frames.count++;
  });
  await js(`(()=>{
    const stats=window.uiChanges={headers:0,home:0,nav:0,chat:0,footer:0};
    const obs=new MutationObserver(entries=>{
      for(const e of entries)for(const item of e.removedNodes){
        if(item.nodeType!==1)continue;
        if(item.matches('header'))stats.headers++;
        if(item.matches('.home'))stats.home++;
        if(item.matches('nav')||item.querySelector('nav'))stats.nav++;
        if(item.matches('.chat'))stats.chat++;
        if(item.matches('footer')||item.querySelector('footer'))stats.footer++;
      }
    });
    obs.observe(document.querySelector('#root'),{childList:true,subtree:true});
  })()`);
  const report={};
  await act('pin');await act('pin');
  await act('settings');await wait('.settings');
  await act('tab:actions');await wait('[data-pref=review]');
  await js("window.reviewControl=document.querySelector('[data-pref=review]');void 0");
  await click('[data-pref=review]');await click('[data-pref=review]');
  report.stableSwitch=await js("reviewControl===document.querySelector('[data-pref=review]') && !reviewControl.checked");
  await act('tab:style');await act('tab:web');
  await act('default:deepseek');await act('default:gpt');
  await act('site:gpt');await wait('dialog #site-mode');
  await act('dismiss');
  report.navReplacements=await js('uiChanges.nav');
  await act('back');await wait('#draft');
  await js(`window.homeDraft=document.querySelector('#draft');homeDraft.value='临时草稿';
    homeDraft.dispatchEvent(new Event('input',{bubbles:true}));homeDraft.setSelectionRange(1,3);`);
  await act('choose');
  const optionY=()=>js(`document.querySelector('input[value=deepseek]').getBoundingClientRect().y`);
  const y=await optionY();
  await click('input[value=deepseek]');
  report.optionShift=Math.round(Math.abs(await optionY()-y));
  await click('input[value=gpt]');await act('confirm');
  report.draftStable=await js("homeDraft===document.querySelector('#draft') && homeDraft.selectionStart===1 && homeDraft.selectionEnd===3");
  const apiId=await js('window.lens.call("saveApi",'+JSON.stringify({name:'本机',base:'http://127.0.0.1:'+server.address().port+'/v1',model:'test',protocol:'openai',primary:true})+')');
  const useAPI=()=>js('preferred='+JSON.stringify(apiId)+';render()');
  await useAPI();
  await act('demo:ask');await wait('.answer:not(.progress)');
  report.chatReplacements=await js('uiChanges.chat');
  await js(`window.reply=document.querySelector('.answer');window.entry=document.querySelector('#followup');
    entry.focus();entry.value='继续';entry.dispatchEvent(new Event('input',{bubbles:true}));
    entry.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));`);
  await wait('.turn:nth-child(2) .progress');
  report.enterFocus=await js("entry===document.activeElement && entry.value===''");
  await js(`const field=document.querySelector('#followup');field.focus();field.value='正在输入的文字';
    field.dispatchEvent(new Event('input',{bubbles:true}));field.setSelectionRange(1,5);`);
  await wait('.turn:nth-child(2) .turn-tools');
  report.selectionStable=await js("document.activeElement===entry && entry.selectionStart===1 && entry.selectionEnd===5");
  await act('preview');await act('preview');
  report.answerStable=await js("reply===document.querySelector('.answer')");
  report.changes=await js('({...uiChanges})');
  await act('back');await wait('#draft');
  await delay(160);
  wc.endFrameSubscription();
  win.off('resize',moved);win.off('move',moved);
  report.frames=frames;
  report.sizes=[...new Set([initial,...bounds].map(b=>b.width+'x'+b.height))];
  report.boundsChanged=bounds.some(b=>Object.keys(b).some(k=>initial[k]!==b[k]));
  console.log(JSON.stringify(report));
  assert(frames.count>0 && !frames.blank,'Empty UI frame');
  assert(!report.boundsChanged,'Unexpected window move or resize');
  assert.equal(report.changes.headers,0);
  assert.equal(report.navReplacements,0);
  assert.equal(report.changes.chat,0);
  assert.equal(report.changes.footer,0);
  assert(report.stableSwitch && report.draftStable && report.selectionStable && report.answerStable && report.enterFocus);
  assert(report.optionShift<=1,'Picker moved on selection');
  win.setBounds({...initial,width:390,height:518});
  await delay(160);
  const narrow=win.getBounds();
  await act('choose');
  for(const id of ['deepseek','gpt','deepseek','gpt'])await click('input[value='+id+']');
  const fits=await js(`(()=>{
    const row=document.querySelector('.pick-item:has(input:checked)');
    const menu=row.querySelector('.web-options').getBoundingClientRect();
    const name=row.querySelector('.choice .clip').getBoundingClientRect();
    const radio=row.querySelector('input').getBoundingClientRect();
    return name.right<=menu.left && menu.right<=radio.left &&
      document.querySelector('.modal-body').scrollWidth===document.querySelector('.modal-body').clientWidth;
  })()`);
  fs.writeFileSync(path.join(dir,'picker.png'),(await wc.capturePage()).toPNG());
  assert(fits,'Picker controls overlap in a narrow window');
  await act('confirm');
  await js(`const draftBox=document.querySelector('#draft');draftBox.value='滚动位置';
    draftBox.dispatchEvent(new Event('input',{bubbles:true}));`);
  await useAPI();await act('draft:ask');await wait('.answer:not(.progress)');
  const scroll=await js(`window.feedBox=document.querySelector('.feed');feedBox.scrollTop=370;feedBox.scrollTop`);
  assert(scroll>0);
  await act('preview');await act('preview');
  await act('pin');await act('pin');
  assert.equal(await js('feedBox.scrollTop'),scroll);
  assert.deepEqual(win.getBounds(),narrow);
  server.close();
  console.log('PASS: narrow picker, scroll position and custom window size',dir);
}
run().then(()=>app.quit(),e=>{console.error(e);app.exit(1);});
