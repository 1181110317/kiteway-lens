const {normalize,check,snapshot,promptFor,webModeFor,webSites,siteAddress,allowsWebSend,selectText}=load('core.cjs');
const {programNames,nativeFilter,browserPrograms}=load('scope.cjs');
const {createStore}=load('store.cjs');
const {createRecents,agentQuestion}=load('recent.cjs');
const {messagesFor,complete,catalog,detectLocal}=load('api.cjs');
const {agentRecord}=load('kiteway/agents.cjs');
const {createAgents}=load('kiteway/bridge.cjs');
const i18n=load('ui/locale.js');
const history=new Map(),active=new Map(),resumed=new Map();
const agents=createAgents();
let store,recents,revision=0,pinned=false,shortcutBound=false,profile={},locked=false;
const cfg=()=>store.get(),siteById=id=>webSites(cfg()).find(s=>s.id===id);
function state(){
  const webChats={};
  for(const site of webSites(cfg())){
    if(openChats.has(site.id))webChats[site.id]='live';
    else if(profile.links[site.id])webChats[site.id]='linked';
  }
  return {...snapshot(cfg(),webState),webChats,platform:'win32',version,revision,monitoring:cfg().enabled,
    shortcutBound,pinned,warning:''};
}
// Keep prompts, catalog entries, executable paths and service configuration in
// the main panel. A selection event should only carry what the toolbar paints.
const bitmaps=new Map();
async function prepareLogos(s){
  const custom=s.providers.filter(p=>p.custom&&p.icon);
  for(const id of bitmaps.keys())if(!custom.some(p=>p.id===id))bitmaps.delete(id);
  await Promise.all(custom.map(async p=>{
    if(bitmaps.get(p.id)?.src===p.icon)return;
    bitmaps.delete(p.id);
    try{
      const img=new Image();img.src=p.icon;await img.decode();
      const canvas=new OffscreenCanvas(32,32),ctx=canvas.getContext('2d');
      ctx.drawImage(img,0,0,32,32);
      const bytes=ctx.getImageData(0,0,32,32).data;
      for(let j=0;j<bytes.length;j+=4){
        const a=bytes[j+3]/255,r=bytes[j];
        bytes[j]=bytes[j+2]*a;bytes[j+1]*=a;bytes[j+2]=r*a;
      }
      bitmaps.set(p.id,{src:p.icon,bitmap:Array.from(bytes)});
    }catch{} // Unreadable icons use the native globe.
  }));
}
function toolbarState(s){
  const {primary,locale,theme,size,labels,duration,webChats,revision}=s;
  const actions=s.actions.map(({id,icon,name})=>({id,icon,name}));
  const providers=s.providers.map(({id,name,kind,logo,model,effort,webMode,autoSend,account})=>
    ({id,name,kind,logo,bitmap:bitmaps.get(id)?.bitmap,model,effort,webMode,autoSend,account}));
  const dark=theme==='dark'||theme==='system'&&matchMedia('(prefers-color-scheme: dark)').matches;
  return {primary,locale,theme,dark,size,labels,duration,webChats,revision,actions,providers};
}
function broadcast(){
  revision++;const current=state();
  deliver('state',current);
  post('toolbarState',toolbarState(current));
}
function save(){
  return native('save',{config:cfg(),history:cfg().recentMode==='disk'?files.get('recent.bin')||null:null,
    links:profile.links,accounts:profile.accounts});
}
async function syncSettings(){
  const c=cfg();
  await prepareLogos(state());
  shortcutBound=await native('configure',{locale:c.locale,shortcut:c.shortcut,enabled:c.enabled,clear:c.clearOnClose,
    scope:nativeFilter(c,'keys'),browsers:browserPrograms(c),minimum:c.min,
    fallback:c.fallback,browserFallback:c.browserFallback});
  broadcast();
}
function resetJobs(id){
  agents.end(id);
  for(const [key,controller] of active)if(!id||key===id){controller.abort();active.delete(key);}
  if(id){history.delete(id);resumed.delete(id);}else{history.clear();resumed.clear();}
}
async function ask({id,question,token,follow,fromRecord}){
  const source=state().providers.find(p=>p.id===id);
  check(source&&source.kind!=='web'&&!locked,'请选择处理方式。');
  check(!active.has(id),'该模型正在回答。');
  if(!follow)resumed.delete(id);
  const seed=fromRecord&&follow?resumed.get(id):null;
  check(!fromRecord||seed?.key===fromRecord,'当前连接已更改，请重新打开历史记录。');
  const past=seed?.past||(follow?history.get(id)||[]:[]);
  const messages=messagesFor(past,question);
  check(!seed||messages.length>1,'最近一轮问答过长。请复制需要的部分重新提问。');
  const job=new AbortController();active.set(id,job);
  let buf='',timer;
  const emit=delta=>{
    buf+=delta;
    if(!timer)timer=setTimeout(()=>{
      if(active.get(id)===job&&buf)deliver('chunk',{id,token,text:buf});
      timer=null;buf='';
    },36);
  };
  try{
    const api=cfg().apis.find(p=>p.id===id);
    const result=api?await complete(api,await store.keyFor(api),messages,job.signal,emit):
      await agents.ask({source,question:seed?agentQuestion(past,question):question,follow:follow&&!seed,abort:job.signal,emit});
    job.signal.throwIfAborted();
    if(api)history.set(id,[...past,{question,answer:result}].slice(-16));
    resumed.delete(id);
    return result;
  }catch(e){
    if(job.signal.aborted)throw Error('已停止回答。');
    if(e.name==='TimeoutError')throw Error('等待回复超时，请稍后再试。');
    if(e instanceof SyntaxError)throw Error('收到无法解析的流式回复，请检查接口格式。');
    throw e;
  }finally{clearTimeout(timer);if(active.get(id)===job)active.delete(id);}
}
const writes=new Set(['patch','reset','saveApi','removeApi','saveAgent','removeAgent','selectModel','saveSite','removeSite','saveScope','recentMode','recentSave','recentRemove','logout']);
let queue=Promise.resolve();
function enqueue(task){const next=queue.then(task);queue=next.catch(()=>{});return next;}
async function change(name,d){
  const previous=cfg();
  let result;
  switch(name){
    case 'patch':check(!Object.hasOwn(d,'recentMode'),'请通过隐私设置更改历史记录。');store.settings(d);break;
    case 'reset':store.reset();break;
    case 'saveScope':{
      const names=programNames(d.scopeApps);
      check(d.scope.length&&(!d.scope.includes('custom')||names.length),'请添加应用，或取消勾选「指定应用」。');
      store.settings({scope:d.scope,scopeApps:names.join('\n')});break;
    }
    case 'saveAgent':result=store.saveAgent(d);resetJobs(result);break;
    case 'saveApi':result=await store.save(d);resetJobs(result);break;
    case 'removeApi':store.remove(d);resetJobs(d);break;
    case 'removeAgent':store.removeAgent(d);resetJobs(d);break;
    case 'selectModel':
      check(!active.has(d.id),'请先停止当前回答。');
      if(!cfg().apis.some(a=>a.id===d.id&&a.model===d.model))resetJobs(d.id);
      store.selectModel(d);break;
    case 'saveSite':result=store.saveSite(d);if(result.reconnect)await forget(result.id);break;
    case 'removeSite':case 'logout':
      await forget(d);await native('webLogout',{id:d});
      delete webState[d];delete profile.accounts[d];
      if(name==='removeSite')store.removeSite(d);
      else store.settings({sites:{[d]:{...cfg().sites[d],remembered:false,selectedModel:''}}});
      break;
    case 'recentSave':await prepareDigests(state().providers);await recents.save(d,state());break;
    case 'recentMode':await recents.change(d,recentMode=>store.settings({recentMode}));break;
    case 'recentRemove':await recents.remove(d);break;
  }
  if(previous!==cfg()){
    for(const site of webSites(cfg())){
      const id=site.id;
      if(previous.sites[id]&&webModeFor(previous,id)!==webModeFor(cfg(),id))await forget(id);
      if(previous.sites[id]?.zoom!==cfg().sites[id]?.zoom)post('webZoom',{id,zoom:cfg().sites[id].zoom});
    }
  }
  if(previous!==cfg()||cfg().recentMode==='disk'||previous.recentMode==='disk')await save();
  if(previous!==cfg())await syncSettings();
  return result;
}
async function readRecent(name,d){
  const s=state();await prepareDigests(s.providers);
  if(name==='recentList')return recents.describe(s);
  const past=await recents.context(d.key,d.id,s);
  check(!active.size,'请先等当前回答结束。');
  resetJobs();resumed.set(d.id,{key:d.key,past});
}
