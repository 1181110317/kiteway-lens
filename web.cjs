'use strict';
const {sites,check,allowsWebSend,maxPrompt}=require('./core.cjs');
const {submitVisible}=require('./web-submit.cjs');
const {inspectProfile}=require('./web-account.cjs');
const {stableLink}=require('./web-links.cjs');

const identityHosts=new Set([
  'accounts.google.com','accounts.google.cn','appleid.apple.com','account.apple.com',
  'login.live.com','login.microsoftonline.com','open.weixin.qq.com','graph.qq.com','xui.ptlogin2.qq.com',
  'passport.alibaba.com','login.taobao.com','passport.aliyun.com','account.aliyun.com',
]);
const signInHosts={
  gpt:['auth.openai.com','auth0.openai.com','auth.chatgpt.com','openai.com'],
  claude:['accounts.anthropic.com','auth.anthropic.com','www.claude.ai'],
  deepseek:['accounts.deepseek.com'],yuanbao:['open.qq.com','connect.qq.com'],
  kimi:['kimi.com','login.kimi.com'],qwen:['login.alibaba.com','qianwen.com'],
};
function allowedNavigation(site,raw) {
  try {
    const u=new URL(raw);
    if(u.username || u.password || !['https:','http:'].includes(u.protocol))return false;
    if(u.origin===new URL(site.home).origin || u.origin===site.loginOrigin)return true;
    return u.protocol==='https:' && !u.port &&
      (identityHosts.has(u.hostname) || signInHosts[site.adapter||site.id]?.includes(u.hostname)===true);
  } catch {return false;}
}
// Viewport updates and one-shot submissions are deliberately separate. A
// resize, a navigation or a restored thread cannot start a submission.
function createWeb({changed,tr=x=>x,getSites=()=>sites,options,links,accountHints,getPanel}){
  const {BrowserWindow,WebContentsView,session,Menu,screen}=require('electron');
  const states={},profiles=new Map(),accounts=new Map(),chats=new Map();
  const used=new Set();
  function cancelPending(){
    for(const tab of chats.values())tab.attempt=null;
  }
  function siteFor(id){
    const site=getSites().find(s=>s.id===id);
    check(site,'请选择网页模型。');
    if(!site.custom)return site;
    const adapter=sites.find(s=>new URL(s.home).origin===new URL(site.home).origin)?.id;
    return {...site,adapter};
  }
  function update(id,patch){
    const next={...states[id],...patch};
    if(JSON.stringify(states[id])!==JSON.stringify(next)){
      states[id]=next;
      changed();
    }
  }
  function profile(site){
    if(!profiles.has(site.id)){
      const ses=session.fromPartition('persist:lens-'+site.id);
      ses.setPermissionCheckHandler(()=>false);
      ses.setPermissionRequestHandler((_wc,_permission,done)=>done(false));
      ses.on('will-download',event=>event.preventDefault());
      profiles.set(site.id,ses);
    }
    return profiles.get(site.id);
  }
  function prefs(site){
    return {session:profile(site),contextIsolation:true,sandbox:true,nodeIntegration:false,
      webSecurity:true,webviewTag:false,spellcheck:false,devTools:false};
  }
  function guard(wc,site){
    const navigate=(event,url)=>{
      if(!allowedNavigation(site,event.url||url))event.preventDefault();
    };
    wc.on('will-navigate',navigate);
    wc.on('will-redirect',(event,url,_inPlace,main)=>{if(event.isMainFrame??main)navigate(event,url);});
    wc.setWindowOpenHandler(({url})=>allowedNavigation(site,url)
      ?{action:'allow',overrideBrowserWindowOptions:{autoHideMenuBar:true,webPreferences:prefs(site)}}
      :{action:'deny'});
    wc.on('did-create-window',popup=>{
      popup.removeMenu();
      guard(popup.webContents,site);
      const close=()=>{if(!popup.isDestroyed())popup.destroy();};
      wc.once('destroyed',close);
      popup.once('closed',()=>wc.removeListener('destroyed',close));
    });
    wc.on('context-menu',(_event,params)=>{
      const menu=Menu.buildFromTemplate(params.isEditable?
        [{role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'}]:[{role:'copy'},{role:'selectAll'}]);
      menu.popup();
    });
  }
  async function restoreAccounts(){
    await Promise.all(getSites().map(async site=>{
      const account=await accountHints.read(site);
      if(account)states[site.id]={account};
    }));
  }
  // A sign-in window may finish a redirect or change its profile without
  // navigating. Only sample the already visible site; never open one to probe.
  function watchProfile(wc,site,visible,manager=false){
    const {id}=site;
    if(!allowsWebSend(site))return {schedule(){},stop(){},final:async()=>{}};
    let timer,version=0,round=0,lastSignal='';
    const live=()=>!wc.isDestroyed()&&visible()&&(manager||!accounts.has(id));
    function record(value){
      const signature=JSON.stringify(value);
      if(!value||(!manager&&lastSignal===signature))return;
      lastSignal=signature;
      const old=states[id]?.account;
      if(old?.state===value.state&&old.name===value.name)return;
      if(value.state==='signed')void accountHints.save(site,value.name);
      else accountHints.clear(id);
      update(id,{account:value});
    }
    async function sample(final=false){
      clearTimeout(timer);
      if(!live())return;
      const key=++version;
      const found=await inspectProfile(wc,site);
      if(key!==version||!live())return;
      record(found);
      // Stop polling hidden windows. A fresh display/focus resumes inspection.
      if(!final)timer=setTimeout(sample,++round<4?470:manager?2600:9000);
    }
    function schedule(){
      version++;round=0;
      clearTimeout(timer);
      if(live())timer=setTimeout(sample,120);
    }
    function stop(){version++;clearTimeout(timer);}
    wc.on('did-navigate',(_event,url)=>{
      lastSignal='';
      const account=states[id]?.account;
      if(live()&&account?.state==='signed'&&new URL(url).origin!==new URL(site.home).origin)
        update(id,{account:{...account,state:'last'}});
      schedule();
    });
    wc.on('dom-ready',schedule);
    wc.on('did-finish-load',schedule);
    wc.on('did-navigate-in-page',schedule);
    wc.on('focus',schedule);
    wc.once('destroyed',stop);
    return {schedule,stop,final:()=>sample(true)};
  }
  function login(id){
    const site=siteFor(id);
    let win=accounts.get(id);
    if(win&&!win.isDestroyed()){
      if(win.isMinimized())win.restore();
      win.show();win.focus();return;
    }
    const work=screen.getDisplayMatching(getPanel().getBounds()).workAreaSize;
    const wide=(site.adapter||id)==='deepseek';
    const width=Math.min(wide?1280:1040,work.width),height=Math.min(780,work.height);
    win=new BrowserWindow({width,height,autoHideMenuBar:true,title:site.name,webPreferences:prefs(site)});
    accounts.set(id,win);
    win.removeMenu();
    win.on('page-title-updated',event=>event.preventDefault());
    guard(win.webContents,site);
    const tracker=watchProfile(win.webContents,site,()=>accounts.get(id)===win&&win.isVisible()&&!win.isMinimized(),true);
    win.on('restore',tracker.schedule);
    win.on('focus',tracker.schedule);
    let closing=false;
    win.on('close',event=>{
      if(closing||!win.isVisible())return;
      event.preventDefault();
      closing=true;
      Promise.race([tracker.final(),new Promise(resolve=>setTimeout(resolve,250))]).finally(()=>{
        if(!win.isDestroyed())win.close();
      });
    });
    win.webContents.on('did-navigate',(_,url)=>{
      if(!win.isDestroyed())win.setTitle((site.custom?site.name:tr(site.name))+'  ·  '+new URL(url).origin+'  ·  '+tr('拾句'));
    });
    win.once('closed',()=>{
      tracker.stop();accounts.delete(id);
      update(id,{accountOpen:false});
    });
    update(id,{accountOpen:true});
    win.loadURL(site.home).catch(()=>{if(!win.isDestroyed())update(id,{status:'failed'});});
  }
  function threads(){
    const result={};
    for(const {id} of getSites()){
      const tab=chats.get(id);
      const live=tab && !tab.wc.isDestroyed() && tab.ready;
      const saved=options(id).mode==='remember' && links.has(id);
      if(live||saved)result[id]=live?(saved?'linked':'live'):'saved';
    }
    return result;
  }
  function hide(tab){
    tab.attempt=null;
    tab.tracker.stop();
    if(!tab.attached)return;
    const panel=getPanel();
    if(!panel.isDestroyed()){
      panel.contentView.removeChildView(tab.view);
      if(!tab.wc.isDestroyed() && tab.wc.isFocused())panel.webContents.focus();
    }
    tab.attached=false;
  }
  function end(id){
    if(!id){for(const key of chats.keys())end(key);return;}
    const tab=chats.get(id);
    if(!tab)return;
    chats.delete(id);
    hide(tab);
    if(!tab.wc.isDestroyed())tab.wc.close({waitForBeforeUnload:false});
    if(states[id])states[id]={...states[id],status:'idle',host:''};
  }
  function leave(){
    for(const [id,tab] of chats){
      if(options(id).mode==='new'||!tab.ready || tab.wc.isDestroyed())end(id);
      else{tab.parked=true;hide(tab);}
    }
  }
  function forget(id){
    links.forget(id);end(id);
  }
  function close(){
    end();
    for(const win of accounts.values())if(!win.isDestroyed())win.destroy();
  }
  function invalidate(id){
    accountHints.clear(id);
    forget(id);
    const win=accounts.get(id);
    if(win && !win.isDestroyed())win.destroy();
    delete states[id];
  }
  async function logout(id,remove=false){
    const site=siteFor(id);
    invalidate(id);
    const ses=profile(site);
    await ses.clearData();
    await ses.clearCache();
    if(remove)profiles.delete(id);
  }
  // Bookmarks contain only a validated location from navigation events.
  // A restored page always waits for the user to decide what to send.
  async function remember(tab,url){
    const {site}=tab,id=site.id;
    if(options(id).mode!=='remember')return;
    const generation=++tab.generation;
    if(!stableLink(site,url)){
      // A website's own New Chat action can lead back to its home page.
      // Do not reopen a different, older thread on the next launch.
      if(url===site.home && links.has(id)){links.forget(id);changed();}
      return;
    }
    const saved=await links.save(site,{url},()=>chats.get(id)===tab && generation===tab.generation &&
      options(id).mode==='remember');
    if(saved)changed();
  }
  function configure(id){
    const tab=chats.get(id),{mode}=options(id);
    if(mode!=='remember')links.forget(id);
    if(!tab)return;
    tab.generation++;
    tab.attempt=null;
    if(tab.parked && mode==='new')end(id);
    else if(mode==='remember' && !tab.wc.isDestroyed())void remember(tab,tab.wc.getURL());
  }
  function zoom(id){
    const tab=chats.get(id);
    if(!tab?.ready||tab.wc.isDestroyed()||tab.failed)return;
    const factor=(options(id).zoom||90)/100;
    if(Math.abs(tab.wc.getZoomFactor()-factor)>.001)tab.wc.setZoomFactor(factor);
  }
  function make(site){
    const {id}=site;
    const view=new WebContentsView({webPreferences:prefs(site)});
    const wc=view.webContents;
    const tab={site,view,wc,attached:false,generation:0};
    chats.set(id,tab);
    guard(wc,site);
    const current=()=>chats.get(id)===tab;
    tab.tracker=watchProfile(wc,site,()=>{
      const panel=getPanel();
      return current()&&tab.attached&&panel&&!panel.isDestroyed()&&panel.isVisible()&&!panel.isMinimized();
    });
    const navigated=(_event,url,isMainFrame=true)=>{
      if(!current()||!isMainFrame||!allowedNavigation(site,url))return;
      const host=new URL(url).host;
      tab.ready=true;
      zoom(id);
      update(id,{status:'open',host});
      void remember(tab,url);
    };
    wc.on('did-navigate',(e,url)=>navigated(e,url));
    wc.on('did-navigate-in-page',navigated);
    wc.on('did-fail-load',(_event,code,_message,_url,main)=>{
      if(!current() || !main || code===-3)return;
      tab.failed=true;hide(tab);update(id,{status:'failed',host:''});
    });
    wc.on('render-process-gone',()=>{
      if(!current())return;
      tab.failed=true;hide(tab);update(id,{status:'failed',host:''});
    });
    return tab;
  }
  async function open(tab){
    const {site,wc}=tab,id=site.id;
    tab.started=true;
    update(id,{status:'loading',host:new URL(site.home).host});
    try{
      const restore=options(id).mode==='remember' && links.has(id);
      const url=restore?(await links.read(site)).url:site.home;
      if(chats.get(id)!==tab||wc.isDestroyed())return;
      if(!tab.attached || !getPanel().isVisible()){tab.started=false;return;}
      await wc.loadURL(url);
    }catch(error){
      if(chats.get(id)!==tab||error.code==='ERR_ABORTED')return;
      tab.failed=true;hide(tab);update(id,{status:'failed',host:''});
    }
  }
  function display(slots){
    check(Array.isArray(slots)&&slots.length<=3,'无效的网页位置。');
    const panel=getPanel();
    if(panel.isDestroyed())return;
    const [width,height]=panel.getContentSize();
    const visible=new Map();
    if(panel.isVisible() && !panel.isMinimized())for(const rect of slots){
      if(!rect||![rect.x,rect.y,rect.width,rect.height].every(Number.isInteger))continue;
      const {id,x,y}=rect;
      if(x<0||y<40||x>=width||y>=height)continue;
      const w=Math.min(rect.width,width-x),h=Math.min(rect.height,height-y);
      if(w<80||h<36)continue;
      visible.set(id,{site:siteFor(id),bounds:{x,y,width:w,height:h}});
    }
    for(const [id,tab] of chats)if(!visible.has(id))hide(tab);
    for(const [id,{site,bounds}] of visible){
      const tab=chats.get(id)||make(site);
      if(tab.failed || tab.wc.isDestroyed())continue;
      tab.parked=false;
      tab.view.setBounds(bounds);
      if(!tab.attached){panel.contentView.addChildView(tab.view);tab.attached=true;}
      if(!tab.started)void open(tab);
      else tab.tracker.schedule();
    }
    return [...visible.keys()];
  }
  async function submit({id,question,token}){
    const site=siteFor(id),tab=chats.get(id),panel=getPanel();
    check(allowsWebSend(site)&&options(id).autoSend===true,'请先在网页模型设置中开启自动发送。');
    check(typeof question==='string'&&question.trim()&&question.length<=maxPrompt,'请检查问题长度。');
    check(typeof token==='string'&&/^[a-z0-9-]{8,80}$/.test(token),'提问标识无效。');
    const visible=()=>tab&&chats.get(id)===tab&&!tab.wc.isDestroyed()&&tab.attached&&!tab.failed&&
      !panel.isDestroyed()&&panel.isVisible()&&!panel.isMinimized()&&panel.isFocused()&&
      [...chats.values()].filter(t=>t.attached).length===1&&options(id).autoSend===true;
    if(!visible()||tab.attempt||used.has(token))return 'cancelled';
    used.add(token);
    if(used.size>256)used.delete(used.values().next().value);
    tab.attempt=token;
    try{
      return await submitVisible({wc:tab.wc,site,question,live:()=>visible()&&tab.attempt===token});
    }catch{return 'cancelled';}
    finally{if(tab.attempt===token)tab.attempt=null;}
  }
  // A native window may have been covered while the page finished loading.
  // Refresh only account hints for views that are still attached. Do not
  // navigate, re-open a hidden tab or touch the single-submit state.
  function refreshAccounts(){
    for(const tab of chats.values())if(tab.attached&&!tab.failed)tab.tracker.schedule();
  }
  return {states,restoreAccounts,refreshAccounts,login,logout,invalidate,end,close,threads,leave,configure,display,zoom,submit,cancelPending,forget};
}
module.exports={createWeb,allowedNavigation};
