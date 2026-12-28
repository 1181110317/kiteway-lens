'use strict';
// Only sample text and an isolated profile. The app and the tests never need
// to capture the desktop, open a website, or use the system clipboard.
const {app,screen}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const {Resvg}=require('@resvg/resvg-js');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lens-ui-'));
app.setPath('userData',dir);
fs.writeFileSync(path.join(dir,'lens.json'),JSON.stringify({
  locale:process.env.LENS_LAYOUT_LANG==='en'?'en':'zh-CN',primary:'deepseek',actionOrder:['translate','explain','ask'],shortcut:'',duration:0,
  enabled:false,theme:'light'
}));
const {start}=require('../main.cjs');
const js=(win,code)=>win.webContents.executeJavaScript(code);
async function until(predicate,message){
  for(let i=0;i<160;i++){
    if(await predicate())return;
    await delay(25);
  }
  throw Error(message);
}
async function click(win,action){
  const rect=await js(win,`(()=>{const b=document.querySelector('[data-do="${action}"]');b.scrollIntoView({block:'nearest'});return b.getBoundingClientRect().toJSON()})()`);
  const point={x:Math.floor(rect.x+rect.width/2),y:Math.floor(rect.y+rect.height/2)};
  for(const type of ['mouseMove','mouseDown','mouseUp'])win.webContents.sendInputEvent({type,...point,button:'left',clickCount:1});
  await delay(65);
}
// Lay the two native captures out at their actual screen offsets. Use a
// neutral backdrop for documentation so no user's desktop is captured.
async function example(rail,menu,name,dark=false){
  await delay(150);
  const windows=[rail,menu],boxes=windows.map(win=>win.getBounds());
  const left=Math.min(...boxes.map(b=>b.x))-16,top=Math.min(...boxes.map(b=>b.y))-16;
  const w=Math.max(...boxes.map(b=>b.x+b.width))-left+16,h=Math.max(...boxes.map(b=>b.y+b.height))-top+16;
  const elements=[];
  for(const [i,{x,y,width,height}] of boxes.entries()){
    const png=await windows[i].webContents.capturePage();
    assert(!png.isEmpty());
    const bounds=`x="${x-left}" y="${y-top}" width="${width}" height="${height}"`;
    elements.push(`<clipPath id="c${i}"><rect ${bounds} rx="11"/></clipPath><image ${bounds} preserveAspectRatio="none" clip-path="url(#c${i})" xlink:href="${png.toDataURL()}"/>`);
  }
  const svg=`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
    <rect width="100%" height="100%" fill="${dark?'#14161c':'#f1f3f8'}"/>${elements.join('')}</svg>`;
  fs.writeFileSync(path.join(dir,name+'.png'),new Resvg(svg,{fitTo:{mode:'zoom',value:1.5}}).render().asPng());
}
async function run(){
  console.log('Toolbar examples',dir);
  const copied=[],errors=[];
  app.on('web-contents-created',(_,wc)=>wc.on('console-message',d=>{if(d.level==='error')errors.push(d.message);}));
  const runtime=await start({copy:text=>copied.push(text)});
  const panel=runtime.panel;
  panel.hide();
  const prefs=patch=>js(panel,'window.lens.call("patch",'+JSON.stringify(patch)+')');
  const area=screen.getPrimaryDisplay().workArea;
  const anchor={x:Math.round(area.x+area.width/2),y:area.y+64};
  async function offer(text,point=anchor){
    await runtime.offer({text,programName:'demo.exe'},true,point);
    const win=runtime.getBar();
    await until(()=>win.isVisible(),'rail did not open');
    await delay(80);
    return win;
  }
  const bar=await offer('本地选区');
  const railBounds=bar.getBounds();
  assert.equal(await js(bar,'document.documentElement.lang'),process.env.LENS_LAYOUT_LANG==='en'?'en':'zh-CN');
  assert(await js(bar,"Array.from(document.querySelectorAll('.action-label')).every(e=>e.scrollWidth<=e.clientWidth+1)"));
  const popup=async type=>{
    const bounds=bar.getBounds();
    await click(bar,'toggle:'+type);
    await until(async()=>runtime.getBarMenu()?.isVisible()&&await js(runtime.getBarMenu(),'!!document.querySelector(".'+(type==='sites'?'models':'actions')+'")'),'menu did not open: '+type);
    const menu=runtime.getBarMenu();
    assert.deepEqual(bar.getBounds(),bounds);
    const box=menu.getBounds();
    assert(box.x>=area.x-1&&box.y>=area.y-1&&box.x+box.width<=area.x+area.width+1&&box.y+box.height<=area.y+area.height+1);
    assert(box.y>=bounds.y+bounds.height+3||box.y+box.height<=bounds.y-3);
    assert(await js(menu,'document.querySelector(".menu").scrollWidth<=innerWidth+1'));
    assert(!await js(menu,'document.body.innerText.includes("本地选区")'));
    return menu;
  };
  const menu=await popup('more');
  assert(menu.getBounds().width<railBounds.width*.55);
  assert((await js(menu,'new Set(Array.from(document.querySelectorAll(".actions button"),b=>b.getBoundingClientRect().left)).size'))===1);
  await example(bar,menu,'toolbar-more');
  menu.focus();
  await delay(80);
  const key=async keyCode=>{
    for(const type of ['keyDown','keyUp'])menu.webContents.sendInputEvent({type,keyCode});
    await delay(90);
  };
  await key('Down');
  assert.equal(await js(menu,'document.activeElement.dataset.do'),'go:summary');
  await key('End');assert.equal(await js(menu,'document.activeElement.dataset.do'),'settings');
  await key('Escape');await until(()=>!menu.isVisible(),'Escape did not close menu');
  assert(bar.isVisible());
  await popup('sites');
  await js(menu,`prefs={...prefs,providers:[...prefs.providers.map(p=>p.id==='deepseek'?{...p,account:{state:'signed',name:'小雨'}}:p),
    {id:'api-demo',name:'本地服务',model:'demo-gateway/deepseek-v4-flash',kind:'api',effort:'high'},
    {id:'agent-demo',name:'Claude Code',model:'跟随默认模型',kind:'agent',logo:'claude-color'}]};paint()`);
  await example(bar,menu,'toolbar-models');
  await click(menu,'use:gpt');
  await until(async()=>!menu.isVisible()&&await js(bar,'current==="gpt"'),'model did not change');
  await popup('more');
  const stale=await js(menu,'epoch');
  await click(bar,'dismiss');assert(!bar.isVisible()&&!menu.isVisible());
  await prefs({theme:'dark'});
  await offer('暗色示例',{x:area.x+42,y:area.y+area.height-7});
  await popup('more');
  assert(menu.getBounds().y<bar.getBounds().y);
  await example(bar,menu,'toolbar-dark',true);
  await js(menu,`window.lens.call('menuCommand',{epoch:${stale},command:'copy'})`);
  assert.deepEqual(copied,[]);
  await click(menu,'copy');
  await until(()=>!bar.isVisible()&&!menu.isVisible(),'copy should dismiss both windows');
  assert.deepEqual(copied,['暗色示例']);
  await prefs({theme:'mint',labels:false,promptTitles:{custom:'从这段选中文字中提取值得关注的技术问题'}});
  await offer('图标模式',{x:area.x+area.width-5,y:area.y+16});
  await popup('more');
  assert(await js(menu,'document.querySelector(".actions button[data-do=\\"go:custom\\"]").title.includes("技术问题")'));
  await example(bar,menu,'toolbar-icons');
  await js(menu,`document.querySelector('[data-do="go:custom"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true}));void 0`);
  await until(async()=>panel.isVisible()&&await js(panel,'!!document.querySelector("#template")'),'right click did not open editor');
  assert(!bar.isVisible()&&!menu.isVisible());
  assert.deepEqual(errors,[]);
  console.log('PASS: independent anchored popovers, themes, keyboard, model switching, stale clicks, copy and prompt editor');
}
run().then(()=>app.quit(),error=>{console.error(error);app.exit(1);});
