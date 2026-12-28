'use strict';
const {app,BrowserWindow,Menu,Tray,ipcMain,screen,nativeImage,globalShortcut,
  clipboard,dialog,safeStorage,powerMonitor}=require('electron');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {createRecents,agentQuestion}=require('./recent.cjs');
const lensLocale=require('./ui/locale.js');
const {createStore}=require('./store.cjs');
const {catalog,complete,messagesFor,detectLocal}=require('./api.cjs');
const {createAgents}=require('./kiteway/bridge.cjs');
const {engines,agentRecord}=require('./kiteway/agents.cjs');
const {createWeb}=require('./web.cjs');
const {createAccountHints}=require('./web-account.cjs');
const {createWebLinks}=require('./web-links.cjs');
const {siteIcon}=require('./site-icon.cjs');
const {dragReader}=require('./drag.cjs');
const {readBrowserRange,browserCopy}=require('./browser-range.cjs');
const {nativeFilter,programNames,isBrowser}=require('./scope.cjs');
const {check,clean,snapshot,webSites,webModeFor,selectText,place,toolbarBounds,toolbarShape,menuSpace,menuBounds,promptFor,maxSelection,actions}=require('./core.cjs');

const page=name=>pathToFileURL(path.join(__dirname,'ui',name+'.html')).href;
const icon=path.join(__dirname,'assets/icon512.png');
async function pickedPrograms(files){
  if(process.platform!=='darwin')return files.map(file=>path.basename(file));
  // macOS selection events contain the bundle identifier instead of the file name.
  const plutil=require('node:util').promisify(require('node:child_process').execFile);
  const names=[];
  for(const file of files){
    const plist=path.join(file,'Contents','Info.plist');
    const result=await plutil('/usr/bin/plutil',['-extract','CFBundleIdentifier','raw','-o','-',plist],{timeout:3000});
    names.push(result.stdout.trim());
  }
  return names;
}
function send(win,kind,data) {
  if(win && !win.isDestroyed()) win.webContents.send('lens:event',kind,data);
}
function systemLanguage(){return app.getLocale().toLowerCase().startsWith('zh')?'zh-CN':'en';}
async function start({copy=text=>clipboard.writeText(text),agents=createAgents(),locale='zh-CN'}={}) {
  await app.whenReady();
  const initialLanguage=locale==='system'?systemLanguage():locale;
  const store=createStore(app.getPath('userData'),safeStorage,initialLanguage);
  const cfg=store.get;
  const tr=key=>lensLocale.text(cfg().locale,key);
  const recent=createRecents(app.getPath('userData'),safeStorage,()=>cfg().recentMode);
  const active=new Map(), history=new Map(),resumed=new Map();
  let pickedAgent;
  function agentDraft(form){
    check(!stopping&&!locked,'请先解锁电脑。');
    const record=agentRecord(form);
    const saved=cfg().agents.find(a=>a.id===record.id && a.engine===record.engine);
    check(!record.bin || record.bin===saved?.bin ||
      (pickedAgent?.engine===record.engine && pickedAgent.bin===record.bin),'请重新选择受信任的 Agent 程序。');
    return record;
  }
  const web=createWeb({changed:broadcast,tr,getSites:()=>webSites(cfg()),
    options:id=>({mode:webModeFor(cfg(),id),zoom:cfg().sites[id]?.zoom,autoSend:cfg().sites[id]?.autoSend===true}),getPanel:()=>panel,
    accountHints:createAccountHints(app.getPath('userData'),safeStorage),
    links:createWebLinks(app.getPath('userData'),safeStorage)});
  let drag,hook,bar,tray,point,selection='',barTimer,stopping=false,pinned=false,shortcut='',warning='',barReady,locked=false;
  let queue=Promise.resolve(),trayMonitoring,offerId=0,browserDrag=false,presentation=0;
  let revision=0;
  let flyout,menuReady,menuRequest=null,menuEpoch=0;
  const enqueue=fn=>{
    const work=queue.then(fn);
    queue=work.catch(()=>{});
    return work;
  };
  let pendingHistory=0;
  function withHistory(fn){
    check(!locked&&!stopping,'请先解锁电脑。');
    const current=recent.guard();
    pendingHistory++;
    return enqueue(async()=>{
      current();
      const result=await fn();
      current();
      return result;
    }).finally(()=>{pendingHistory--;});
  }
  function state(){
    return {...snapshot(cfg(),web.states),webChats:web.threads(),revision,version:app.getVersion(),platform:process.platform,
      monitoring:!!hook,warning:tr(warning),shortcutBound:!!shortcut,pinned};
  }
  function broadcast(){
    revision++;
    const data=state();
    send(panel,'state',data);
    if(selection)send(bar,'state',data);
    updateTray();
  }
  function create(name,options){
    const win=new BrowserWindow({show:false,frame:false,icon,title:tr('拾句 · Kiteway Lens'),
      ...options,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,
        // A hidden toolbar has to measure a new selection before showInactive().
        // It has no timers or animations while idle. Keep its IPC responsive.
        backgroundThrottling:name==='panel',
        nodeIntegration:false,sandbox:true,webSecurity:true,devTools:!app.isPackaged,spellcheck:false}});
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.webContents.on('will-navigate',e=>e.preventDefault());
    win.webContents.session.setPermissionRequestHandler((_,__,done)=>done(false));
    if(name!=='panel')win.webContents.on('before-input-event',(e,input)=>{
      if(input.type==='keyDown' && !input.isComposing && input.key==='Escape'){
        e.preventDefault();
        if(menuRequest)collapseMenu();else dismiss();
      }
    });
    return win;
  }
  Menu.setApplicationMenu(process.platform==='darwin'
    ?Menu.buildFromTemplate([{role:'appMenu'},{role:'editMenu'},{role:'windowMenu'}]):null);
  const panel=create('panel',{width:718,height:586,minWidth:384,minHeight:394,backgroundColor:'#f8f9fc',resizable:true});
  for(const event of ['hide','minimize','blur'])panel.on(event,web.cancelPending);
  for(const event of ['show','restore'])panel.on(event,()=>send(panel,'web-resize'));
  panel.on('focus',web.refreshAccounts);
  panel.on('close',event=>{
    if(stopping) return;
    event.preventDefault();
    closePanel();
  });
  panel.webContents.on('render-process-gone',()=>{clearJobs();if(!stopping) panel.loadURL(page('panel'));});
  panel.on('maximize',()=>send(panel,'maximized',true));
  panel.on('unmaximize',()=>send(panel,'maximized',false));
  function clearJobs(id,leave=false){
    for(const [key,job] of active) {
      if(!id||key===id){active.delete(key);job.abort();}
    }
    if(id){history.delete(id);resumed.delete(id);}else{history.clear();resumed.clear();}
    if(leave){web.leave();broadcast();}
    else web.end(id);
    agents.end(id);
    if(!id)pickedAgent=null;
  }
  function closePanel(){
    presentation++;
    dismiss();
    if(tray)panel.hide();else panel.minimize();
    if(cfg().clearOnClose){
      clearJobs();
      send(panel,'clear');
      broadcast();
    }
  }
  function focus(view){
    if(locked||stopping)return;
    dismiss();
    if(panel.isMinimized()) panel.restore();
    if(view) send(panel,'view',view);
    if(!panel.isVisible())panel.show();
    if(!panel.isFocused())panel.focus();
  }
  function position(win,rect){
    // Windows may round a DIP up or down on fractional-scale displays.
    const b=win.getBounds();
    if(Object.keys(rect).some(k=>Math.abs(rect[k]-b[k])>1))win.setBounds(rect);
  }
  function fitColumns(count){
    if(count!==2 && count!==3)return;
    if(panel.isMaximized()||pinned) return;
    const b=panel.getBounds();
    if(b.width>=count*302+(count-1)*12+34)return;
    const area=screen.getDisplayMatching(b).workArea;
    const width=Math.min(area.width,count===3?1296:990);
    if(width>b.width)position(panel,{...b,x:Math.max(area.x,Math.min(b.x,area.x+area.width-width)),width});
  }
  function ensureBar() {
    if(bar) return;
    bar=create('bar',{width:386,height:68,transparent:process.platform!=='win32',thickFrame:false,hasShadow:false,skipTaskbar:true,
      alwaysOnTop:true,resizable:false,maximizable:false,minimizable:false,fullscreenable:false});
    if(process.platform==='win32')bar.setAlwaysOnTop(true,'pop-up-menu');
    if(process.platform==='darwin') bar.setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true});
    barReady=bar.loadURL(page('bar'));
    bar.on('close',e=>{if(!stopping){e.preventDefault();dismiss();}});
  }
  // Each visible surface has its own native window. The unoccupied region
  // next to the menu belongs to the underlying document, even on Windows.
  function ensureMenu(){
    if(flyout&&!flyout.isDestroyed())return menuReady;
    flyout=create('menu',{parent:bar,width:174,height:276,transparent:process.platform!=='win32',
      thickFrame:false,hasShadow:true,skipTaskbar:true,alwaysOnTop:true,
      resizable:false,maximizable:false,minimizable:false,fullscreenable:false});
    if(process.platform==='win32')flyout.setAlwaysOnTop(true,'pop-up-menu');
    if(process.platform==='darwin')flyout.setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true});
    flyout.on('close',event=>{if(!stopping){event.preventDefault();collapseMenu();}});
    menuReady=flyout.loadURL(page('menu'));
    return menuReady;
  }
  function hideMenu(){
    menuRequest=null;
    if(flyout&&!flyout.isDestroyed()&&flyout.isVisible()){
      flyout.hide();
      // An already hidden renderer does not always emit mouseleave.
      if(selection)countdown(false);
    }
  }
  function collapseMenu(){
    if(!menuRequest)return;
    hideMenu();
    if(selection)send(bar,'menu-command',{serial:offerId,command:'collapse'});
  }
  async function openMenu({serial,menu,current,fresh,anchor}){
    check(['more','sites'].includes(menu)&&Number.isFinite(anchor),'菜单无效。');
    if(menuRequest?.menu!==menu)hideMenu();
    const request=menuRequest={epoch:++menuEpoch,serial,menu,anchor};
    try{
      await ensureMenu();
      if(request!==menuRequest||serial!==offerId||!selection||!bar.isVisible())return;
      const room=menuSpace(bar.getBounds(),screen.getDisplayNearestPoint(point).workArea);
      send(flyout,'menu',{...request,...room,current,fresh,settings:state()});
    }catch(error){
      if(menuRequest===request)collapseMenu();
      throw error;
    }
  }
  function menuEvent(cmd,data){
    if(!selection||!menuRequest||menuRequest.serial!==offerId)return;
    if(cmd==='hover')return countdown(data);
    if(menuRequest.epoch!==data?.epoch)return;
    if(cmd==='menuSize'){
      check([data.width,data.height].every(n=>Number.isFinite(n)&&n>=24&&n<=600),'菜单尺寸无效。');
      const rail=bar.getBounds(),area=screen.getDisplayNearestPoint(point).workArea;
      const bounds=menuBounds(rail,area,menuRequest.anchor,data,rail.y<point.y);
      position(flyout,bounds);
      if(process.platform==='win32')flyout.setShape(toolbarShape([{...bounds,x:0,y:0}]));
      if(!flyout.isVisible()){
        if(bar.isFocused())flyout.show();
        else flyout.showInactive();
        if(process.platform==='win32')flyout.moveTop();
      }
      return;
    }
    check(cmd==='menuCommand'&&flyout.isVisible(),'菜单已关闭。');
    const {command,id}=data;
    const models=['use','star'];
    const more=['fresh','go','compare','copy','settings','configure'];
    check((menuRequest.menu==='sites'?models:more).includes(command),'操作无效。');
    if(models.includes(command))chosen(id);
    if(command==='go'||command==='configure')check(actions.some(a=>a.id===id),'操作无效。');
    if(command!=='fresh')hideMenu();
    send(bar,'menu-command',{serial:offerId,command,id});
  }
  function dismiss(){
    selection='';
    hideMenu();
    drag?.cancel();
    clearTimeout(barTimer);
    if(bar && !bar.isDestroyed() && bar.isVisible()) bar.hide();
  }
  function countdown(hover){
    clearTimeout(barTimer);
    if(!hover && cfg().duration) barTimer=setTimeout(dismiss,cfg().duration*1000);
  }
  function resizeBar(data){
    const {w,h,serial}=data;
    if(!point||!selection||serial!==offerId)return;
    check([w,h].every(n=>Number.isFinite(n)&&n>=24&&n<=600),'工具栏尺寸无效。');
    const area=screen.getDisplayNearestPoint(point).workArea;
    const bounds=toolbarBounds(point,area,{w,h,railWidth:w,railHeight:h},false,browserDrag);
    const previous=bar.getBounds();
    position(bar,bounds);
    if(process.platform==='win32'&&(!bar.isVisible()||previous.width!==bounds.width||previous.height!==bounds.height)){
      bar.setShape(toolbarShape([{...bounds,x:0,y:0}]));
    }
    if(!bar.isVisible()){
      bar.showInactive();
      if(process.platform==='win32')bar.moveTop();
    }
    if(data.menu)return openMenu(data);
    hideMenu();
  }
  async function offer(data,manual=false,anchor){
    if(locked || stopping || (!manual && !hook)) return false;
    // Electron may retain focus on a hidden window on Windows. The hook identifies
    // the actual source executable even when BrowserWindow.isFocused() is stale.
    const external=process.platform==='win32' && data?.programName &&
      path.win32.basename(data.programName).toLowerCase()!==path.win32.basename(process.execPath).toLowerCase();
    if(!manual && !external && [panel,bar,flyout].some(w=>w?.isVisible() && !w.isMinimized() && w.isFocused())) return false;
    const text=selectText(data,cfg());
    if(!text){dismiss();return false;}
    ensureBar();
    const here=anchor||screen.getCursorScreenPoint();
    hideMenu();
    point=here;
    selection=text;
    await barReady;
    if(point!==here || !selection || stopping) return false;
    // Only pass the provider list and display settings. Selected text stays in memory until the user picks an action.
    browserDrag=process.platform==='win32'&&isBrowser(data.programName);
    send(bar,'offer',{...state(),serial:++offerId});
    countdown(false);
    return true;
  }
  function outside(){
    if(!selection||!bar) return;
    const p=screen.getCursorScreenPoint();
    const inside=win=>{
      if(!win||win.isDestroyed()||!win.isVisible())return false;
      const b=win.getBounds();
      return p.x>=b.x&&p.y>=b.y&&p.x<b.x+b.width&&p.y<b.y+b.height;
    };
    if(!inside(bar)&&!inside(flyout))dismiss();
  }
  function stopHook(){
    dismiss();
    drag=null;
    if(hook){const previous=hook;hook=null;previous.cleanup();}
  }
  function hookFilter(){
    const {FilterMode}=require('selection-hook');
    const {include,list}=nativeFilter(cfg());
    return {globalFilterMode:include?FilterMode.INCLUDE_LIST:FilterMode.EXCLUDE_LIST,globalFilterList:list};
  }
  function startHook(){
    stopHook();warning='';
    if(locked || !cfg().enabled) return;
    try {
      const Hook=require('selection-hook');
      const instance=new Hook();
      if(process.platform==='darwin' && !instance.macIsProcessTrusted()){
        instance.macRequestProcessTrust();
        instance.cleanup();
        warning='请在系统设置中允许拾句使用辅助功能，然后重新开启。';
        return;
      }
      hook=instance;
      instance.on('error',()=>{warning='当前环境无法完整读取选区，可在主界面粘贴。';broadcast();});
      if(process.platform==='win32'){
        const reader=drag=dragReader({
          config:cfg,cursor:()=>screen.getCursorScreenPoint(),read:()=>instance.getCurrentSelection(),
          readBrowser:readBrowserRange,
          copyBrowser:(name,prefs)=>browserCopy(instance,name,prefs),
          active:()=>hook===instance&&!locked&&!stopping,
          offer:(data,point)=>void offer(data,false,point)
        });
        instance.on('text-selection',reader.selected);
        instance.on('mouse-down',event=>{
          outside();
          if(!selection)reader.down(event);
        });
        instance.on('mouse-up',reader.up);
        instance.on('mouse-wheel',()=>{reader.cancel();outside();});
        instance.on('key-down',reader.cancel);
      }else{
        instance.on('text-selection',d=>{if(hook===instance)void offer(d);});
        instance.on('mouse-down',outside);
        instance.on('mouse-wheel',outside);
      }
      if(!instance.start({enableClipboard:cfg().fallback,enableMouseMoveEvent:false,...hookFilter()}))throw new Error();
      if(process.platform==='linux' && process.env.XDG_SESSION_TYPE==='wayland') warning='Wayland 下划词、应用排除及窗口定位可能受限。';
      ensureBar();
    } catch {
      stopHook();
      warning='无法启动自动划词，请检查系统辅助功能权限。仍可手动粘贴。';
    }
  }
  function bindShortcut(){
    if(shortcut) globalShortcut.unregister(shortcut);
    shortcut='';
    const key=cfg().shortcut;
    if(!key) return;
    try {
      if(globalShortcut.register(key,async()=>{
        if(locked) return;
        drag?.cancel();
        if(selection){dismiss();return;}
        const inPanel=panel.isVisible() && !panel.isMinimized() && panel.isFocused();
        if(hook && !inPanel && await offer(hook.getCurrentSelection(),true)) return;
        focus();
      })) shortcut=key;
    } catch {}
  }
  function updateTray(){
    const key=cfg().locale+':'+!!hook;
    if(!tray || trayMonitoring===key) return;
    trayMonitoring=key;
    tray.setToolTip(`${tr("拾句 ·")} `+(hook?tr('自动划词已开启'):tr('自动划词已暂停')));
    tray.setContextMenu(Menu.buildFromTemplate([
      {label:tr('打开拾句'),click:()=>focus()},
      {label:tr('历史记录'),click:()=>focus('history')},
      {label:hook?tr('暂停自动划词'):tr('开启自动划词'),click:()=>enqueue(()=>patch({enabled:!hook})).catch(()=>focus('settings'))},
      {label:tr('偏好设置'),click:()=>focus('settings')},
      {type:'separator'}, {label:tr('退出拾句'),click:()=>app.quit()},
    ]));
  }
  function patch(data,reset=false){
    const prev=cfg();
    if(reset) store.reset(); else store.settings(data);
    for(const {id} of webSites(cfg())){
      if(prev.sites[id]?.zoom!==cfg().sites[id]?.zoom)web.zoom(id);
      if(reset || webModeFor(prev,id)!==webModeFor(cfg(),id)||prev.sites[id]?.autoSend!==cfg().sites[id]?.autoSend)web.configure(id);
    }
    if(prev.browserFallback!==cfg().browserFallback)drag?.cancel();
    if(reset || prev.enabled!==cfg().enabled || prev.fallback!==cfg().fallback || (data.enabled && !hook))startHook();
    else if(prev.scope.join()!==cfg().scope.join() || prev.scopeApps!==cfg().scopeApps || prev.blocked!==cfg().blocked){
      dismiss();
      if(hook){
        const {globalFilterMode,globalFilterList}=hookFilter();
        if(!hook.setGlobalFilterMode(globalFilterMode,globalFilterList))startHook();
      }
    }
    if(reset || prev.shortcut!==cfg().shortcut) bindShortcut();
    broadcast();
    return state();
  }
  function chosen(id){
    const found=snapshot(cfg()).providers.find(p=>p.id===id);
    check(found,'请重新选择模型。');
    return found;
  }
  function begin({action,provider,compare,fresh}){
    check(actions.some(a=>a.id===action),'操作无效。');
    const id=chosen(provider||cfg().primary).id;
    const text=selection;
    check(text,'请重新划词。');
    clearJobs(undefined,true);
    dismiss();
    if(!panel.isVisible()&&!panel.isMaximized()&&!pinned){
      const area=screen.getDisplayNearestPoint(point).workArea;
      const website=!compare&&chosen(id).kind==='web';
      const height=website?Math.min(736,Math.max(548,area.height-38)):574;
      const width=website?Math.min(752,Math.max(538,area.width-42)):568;
      const target={x:point.x,y:Math.min(point.y+20,area.y+area.height-height)};
      position(panel,place(target,area,width,height,0));
    }
    send(panel,'begin',{action,text,ids:compare?cfg().compare:[id],compare:!!compare,fresh:fresh===true,presentation:++presentation});
  }
  async function ask({id,question,token,follow,fromRecord}){
    const source=chosen(id);
    check(source.kind==='api'||source.kind==='agent','网页模型请在官网手动发送。');
    check(!locked && !stopping && typeof token==='string','请重新打开问答。');
    check(!active.has(id),'该模型正在回答。');
    const job=new AbortController();
    if(!follow)resumed.delete(id);
    const seed=fromRecord&&follow?resumed.get(id):null;
    check(!fromRecord||seed?.key===fromRecord,'当前连接已更改，请重新打开历史记录。');
    const past=seed?.past||(follow?history.get(id)||[]:[]);
    const messages=messagesFor(past,question);
    check(!seed||messages.length>1,'最近一轮问答过长。请复制需要的部分重新提问。');
    active.set(id,job);
    let pending='',timer;
    function flush(){
      timer=null;
      if(active.get(id)===job && pending) send(panel,'chunk',{id,token,text:pending});
      pending='';
    }
    try {
      const emit=delta=>{
        pending+=delta;
        if(!timer) timer=setTimeout(flush,38);
      };
      if(source.kind==='agent'){
        const answer=await agents.ask({source,question:seed?agentQuestion(past,question):question,
          follow:follow&&!seed,abort:job.signal,emit});
        if(active.get(id)===job)resumed.delete(id);
        return answer;
      }
      const api=cfg().apis.find(p=>p.id===id);
      const key=await store.keyFor(api);
      const answer=await complete(api,key,messages,job.signal,emit);
      if(job.signal.aborted) throw job.signal.reason;
      resumed.delete(id);
      history.set(id,[...past,{question,answer}].slice(-16));
      return answer;
    } catch(error){
      if(job.signal.aborted) throw new Error('已停止回答。');
      if(error.name==='TimeoutError') throw new Error('等待回复超时，请稍后再试。');
      if(error instanceof SyntaxError) throw new Error('收到无法解析的流式回复，请检查接口格式。');
      throw error;
    } finally {
      clearTimeout(timer);
      if(active.get(id)===job) active.delete(id);
    }
  }
  async function handle(isBar,cmd,data){
    switch(cmd){
      case 'state':return state();
      case 'settings':focus('settings');return;
    }
    if(isBar){
      switch(cmd){
        case 'layout':return resizeBar(data);
        case 'hover':return countdown(data);
        case 'dismiss':return dismiss();
        case 'copy':if(selection) copy(selection);return dismiss();
        case 'begin':return begin(data);
        case 'configureAction':
          check(!locked&&!stopping&&actions.some(a=>a.id===data),'操作无效。');
          focus();send(panel,'configure-action',data);return;
        case 'primary':chosen(data);return enqueue(()=>patch({primary:data}));
        default:throw new Error('操作不可用。');
      }
    }
    switch(cmd){
      case 'recentList':return withHistory(()=>recent.describe(snapshot(cfg())));
      case 'recentResume':{
        const request=presentation;
        return withHistory(async()=>{
          const current=recent.guard();
          const past=await recent.context(data.key,data.id,snapshot(cfg()));
          current();
          check(!stopping && request===presentation && !active.size,'请先等当前回答结束。');
          clearJobs(undefined,true);
          resumed.set(data.id,{key:data.key,past});
        });
      }
      case 'recentSave':return withHistory(()=>recent.save(data,snapshot(cfg())));
      case 'recentRemove':return withHistory(()=>recent.remove(data));
      case 'recentMode':return withHistory(()=>recent.change(data,mode=>patch({recentMode:mode})));
      case 'patch':
        check(!Object.hasOwn(data,'recentMode'),'请通过隐私设置更改历史记录。');
        return enqueue(()=>patch(data));
      case 'pickScopeApps':{
        const ext=process.platform==='win32'?'exe':process.platform==='darwin'?'app':'';
        const {canceled,filePaths}=await dialog.showOpenDialog(panel,{
          title:tr('选择允许划词的应用'),buttonLabel:tr('添加'),properties:['openFile','multiSelections'],
          ...(ext?{filters:[{name:tr('应用程序'),extensions:[ext]}]}:{}),
        });
        return canceled?[]:pickedPrograms(filePaths);
      }
      case 'saveScope':return enqueue(()=>{
        check(Array.isArray(data.scope) && data.scope.length,'请至少选择一项，或选择所有应用。');
        check(typeof data.scopeApps==='string' && data.scopeApps.length<=4000,'指定应用过多，请精简列表。');
        const names=programNames(data.scopeApps);
        check(!data.scope.includes('custom') || names.length,'请添加应用，或取消勾选「指定应用」。');
        return patch({scope:data.scope,scopeApps:names.join('\n')});
      });
      case 'reset':return enqueue(()=>patch({},true));
      case 'saveApi':return enqueue(async()=>{
        const id=await store.save(data);
        clearJobs(id);broadcast();return id;
      });
      case 'removeApi':return enqueue(()=>{store.remove(data);clearJobs(data);broadcast();});
      case 'detectLocal':return detectLocal();
      case 'models':{
        const draft=store.draft(data);
        return catalog(draft.base,draft.key||await store.keyFor(draft),draft.protocol);
      }
      case 'agentList':return agents.available();
      case 'agentModels':return agents.models(agentDraft(data));
      case 'cancelAgentProbe':return agents.cancelProbe();
      case 'pickAgent':{
        check(engines.some(e=>e.id===data),'请选择 Agent 类型。');
        const {canceled,filePaths}=await dialog.showOpenDialog(panel,{
          title:tr('选择可信任的 Agent 程序'),buttonLabel:tr('选择程序'),properties:['openFile'],
          ...(process.platform==='win32'?{filters:[{name:tr('命令行程序'),extensions:['exe','cmd','bat']}]}:{}),
        });
        if(canceled||!filePaths.length)return '';
        const bin=filePaths[0];
        check(process.platform!=='win32'||(/^[a-z]:\\/i.test(bin)&&/\.(exe|cmd|bat)$/i.test(bin)),'请选择本机的命令行程序。');
        pickedAgent={engine:data,bin};
        return bin;
      }
      case 'saveAgent':return enqueue(()=>{
        const id=store.saveAgent({...agentDraft(data),primary:data.primary});
        clearJobs(id);pickedAgent=null;broadcast();return id;
      });
      case 'removeAgent':return enqueue(()=>{store.removeAgent(data);clearJobs(data);broadcast();});
      case 'selectModel':return enqueue(()=>{
        check(!active.has(data.id),'请先停止当前回答。');
        // A preference-only effort change leaves an API conversation usable.
        const sameApi=cfg().apis.some(p=>p.id===data.id&&p.model===data.model);
        store.selectModel(data);
        if(!sameApi)clearJobs(data.id);
        broadcast();
      });
      case 'copy':check(typeof data==='string' && data.length<=300000,'文本过长。');copy(data);return;
      case 'siteIcon':return siteIcon(data);
      case 'saveSite':return enqueue(()=>{
        const result=store.saveSite(data);
        if(result.reconnect){clearJobs(result.id);web.invalidate(result.id);}
        broadcast();
        return result;
      });
      case 'removeSite':return enqueue(async()=>{
        check(chosen(data).custom,'只能移除自己添加的网页模型。');
        clearJobs(data);
        await web.logout(data,true);
        store.removeSite(data);
        broadcast();
      });
      case 'login':return enqueue(()=>{
        const site=chosen(data);
        check(!locked && site.kind==='web','请选择网页模型。');
        const settings=cfg().sites[data];
        if(!settings.remembered)patch({sites:{[data]:{...settings,remembered:true}}});
        web.login(data);
      });
      case 'webSubmit':
        check(!locked&&!stopping&&chosen(data.id).kind==='web','请重新打开官网。');
        return web.submit(data);
      case 'webViewport':
        check(!locked && !stopping,'请先解锁电脑。');
        return web.display(data);
      case 'reloadWeb':
        check(!locked && chosen(data).kind==='web','请选择网页模型。');
        web.end(data);broadcast();send(panel,'web-resize');return;
      case 'forgetWebChat':return enqueue(()=>{
        check(!locked && chosen(data).kind==='web' && !active.has(data),'请先等待回答结束。');
        web.forget(data);broadcast();
      });
      case 'logout':return enqueue(async()=>{
        const site=chosen(data);
        check(site.kind==='web','请选择网页模型。');
        clearJobs(data);
        await web.logout(data);
        return patch({sites:{[data]:{selectedModel:''}}});
      });
      case 'compose':
        check(typeof data.text==='string' && data.text.length<=maxSelection,'原文过长。');
        return promptFor(cfg(),data.action,data.text,data.language,data.options);
      case 'ask':return ask(data);
      case 'stop':active.get(data)?.abort();return;
      case 'end':return clearJobs(undefined,true);
      case 'columns':return fitColumns(data);
      case 'present':if(data===presentation && !locked && !stopping)focus();return;
      case 'pin':pinned=!pinned;panel.setAlwaysOnTop(pinned);broadcast();return pinned;
      case 'maximize':return panel.isMaximized()?panel.unmaximize():panel.maximize();
      case 'minimize':return panel.minimize();
      case 'hide':return closePanel();
      case 'quit':app.quit();return;
      default:throw new Error('操作不可用。');
    }
  }
  ipcMain.handle('lens:call',async(event,cmd,data)=>{
    try{
      const isMenu=flyout&&!flyout.isDestroyed()&&event.sender===flyout.webContents;
      const isBar=bar && event.sender===bar.webContents;
      check((isMenu||isBar||event.sender===panel.webContents) && event.senderFrame===event.sender.mainFrame &&
        event.senderFrame.url===page(isMenu?'menu':isBar?'bar':'panel'),'该窗口无权执行操作。');
      if(isMenu)return {ok:true,result:menuEvent(cmd,data)};
      const before=cfg();
      const result=await handle(isBar,cmd,data);
      // An invoke reply can overtake the separate preferences event.
      return {ok:true,result,...(!isBar && before!==cfg()?{state:state()}:{})};
    }catch(error){
      const safe=error.message && /^[\u3400-\u9fff]|^HTTP \d{3}/.test(error.message);
      return {ok:false,message:lensLocale.error(cfg().locale,safe?error.message:'操作失败，请检查系统权限、网络或输入设置。')};
    }
  });
  app.on('before-quit',event=>{
    if(stopping)return;
    stopping=true;clearJobs();web.close();stopHook();globalShortcut.unregisterAll();tray?.destroy();
    if(pendingHistory){
      event.preventDefault();
      queue.finally(()=>app.quit());
    }
  });
  app.on('second-instance',()=>focus());
  app.on('activate',()=>focus());
  powerMonitor.on('lock-screen',()=>{
    locked=true;recent.clearMemory();presentation++;stopHook();clearJobs();web.close();panel.hide();send(panel,'clear');
  });
  powerMonitor.on('unlock-screen',()=>{
    if(!locked || stopping) return;
    locked=false;startHook();broadcast();
  });
  try {
    tray=new Tray(nativeImage.createFromPath(path.join(__dirname,'assets/icon32.png')).resize({width:18,height:18}));
    tray.on('click',()=>focus());
  } catch {tray=null;}
  await web.restoreAccounts();
  startHook();bindShortcut();updateTray();
  await panel.loadURL(page('panel'));
  panel.show();
  return {panel,offer,getBar:()=>bar,getBarMenu:()=>flyout,monitoring:()=>!!hook};
}
module.exports={start};
// Electron's development launcher imports the package entry via import().
if(require.main===module || (process.defaultApp && app.getAppPath()===__dirname)){
  app.setName('Kiteway Lens');
  if(process.platform==='win32') app.setAppUserModelId('com.kiteway.lens');
  if(!app.requestSingleInstanceLock()) app.quit();
  else start({locale:'system'}).catch(e=>{
    const lang=app.isReady()?systemLanguage():'zh-CN';
    dialog.showErrorBox(lensLocale.text(lang,'拾句启动失败'),lensLocale.error(lang,e.message));app.quit();
  });
}
