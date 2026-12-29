const {stableLink}=load('web-links.cjs');
const {inspectProfile}=load('web-account.cjs');
const {submitVisible}=load('web-submit.cjs');
const webState={},openChats=new Set(),frames=new Map(),used=new Set();
let displayed=[],monitor=0,panelVisible=false;
function updateMonitor(){
  const needed=!locked&&[...frames.values()].some(frame=>frame.ready&&
    (frame.login||panelVisible&&displayed.includes(frame.id)));
  if(needed&&!monitor){
    monitor=setInterval(()=>{
      for(const key of frames.keys())scanPage(key).catch(()=>{});
    },5500);
  }else if(!needed&&monitor){
    clearInterval(monitor);monitor=0;
  }
}
const adapterFor=site=>webSites(cfg()).find(p=>!p.custom&&new URL(p.home).origin===new URL(site.home).origin)?.id;
function optionsFor(site,login=false){
  const {id}=site,opt=cfg().sites[id];
  const link=!login&&webModeFor(cfg(),id)==='remember'&&profile.links[id];
  return {id,login,name:site.name,url:link&&stableLink(site,link)?link:opt.url||site.home,
    origin:new URL(site.home).origin,loginOrigin:site.loginOrigin||'',adapter:adapterFor(site)||'',zoom:opt.zoom};
}
async function display(slots){
  // A cold launch may lay out the chat before the first "visibility" event.
  // The visible viewport is replayed on reveal, including one-shot delivery.
  if(!panelVisible&&slots.length)return [];
  const visible=slots.filter(slot=>siteById(slot.id)).slice(0,3);
  displayed=visible.map(slot=>slot.id);
  updateMonitor();
  const shown=await native('webDisplay',visible.map(slot=>({...optionsFor(siteById(slot.id)),...slot})));
  for(const id of shown)openChats.add(id);
  return shown;
}
async function forget(id){
  delete profile.links[id];openChats.delete(id);frames.delete(id);
  updateMonitor();
  await native('webClose',id);
}
async function endChats(){
  resetJobs();
  displayed=[];
  updateMonitor();
  for(const id of [...openChats])if(webModeFor(cfg(),id)==='new')await forget(id);
  await native('webDisplay',[]);
  broadcast();
}
function pageFrame(id,login=false){
  const key=login?'user-'+id:id;
  const current=()=>frames.get(key);
  return {getURL:()=>current()?.url||'',isLoadingMainFrame:()=>!current()?.ready,isDestroyed:()=>!current(),
    get mainFrame(){return current()?.serial;},
    executeJavaScriptInIsolatedWorld:(world,scripts)=>native('webOperation',{id,login,serial:current()?.serial,code:scripts[0].code,world})
  };
}
on('page',info=>{
  const {id,login,closed}=info,key=login?'user-'+id:id;
  if(closed)frames.delete(key);else frames.set(key,info);
  updateMonitor();
  if(!siteById(id))return;
  const status=webState[id]??={};
  if(login)status.accountOpen=!closed;
  else{
    status.status=closed?'idle':info.failed?'failed':'open';
    try{status.host=new URL(info.url).host;}catch{status.host='';}
    if(closed)openChats.delete(id);
  }
  if(!closed&&info.ready)scanPage(key);
  broadcast();
});
async function scanPage(key){
  const frame=frames.get(key);if(!frame||!frame.ready||locked)return;
  const {login,id,url}=frame,site=siteById(id);
  if(!site||(!login&&(!panelVisible||!displayed.includes(id))))return;
  let changed=false;
  if(!login&&webModeFor(cfg(),id)==='remember'&&stableLink(site,url)&&profile.links[id]!==url){
    profile.links[id]=url;changed=true;
  }
  const result=await inspectProfile(pageFrame(id,login),{...site,adapter:adapterFor(site)});
  if(locked||frames.get(key)!==frame||!webState[id])return;
  if(result&&JSON.stringify(webState[id].account)!==JSON.stringify(result)){
    webState[id].account=result;
    if(result.state==='signed')profile.accounts[id]=result.name||'';
    else delete profile.accounts[id];
    changed=true;
  }
  if(changed){broadcast();await save();}
}
async function sendSite({id,question,token}){
  const site=siteById(id);
  const live=()=>panelVisible&&!locked&&cfg().sites[id]?.autoSend&&displayed.length===1&&displayed[0]===id;
  if(!site||!allowsWebSend(site)||!live()||used.has(token)||typeof question!=='string'||question.length>30000)return 'cancelled';
  used.add(token);
  if(used.size>256)used.delete(used.values().next().value);
  return submitVisible({wc:pageFrame(id),site:{...site,adapter:adapterFor(site)},question,live}).catch(()=>'cancelled');
}
async function favicon(address){
  const url=new URL(siteAddress(address));
  for(const name of ['/favicon.ico','/favicon.png','/apple-touch-icon.png']){
    try{
      const response=await fetch(url.origin+name,{method:'GET',headers:{Accept:'image/*'},signal:AbortSignal.timeout(3500)});
      if(!response.ok)continue;
      const data=new Uint8Array(await response.arrayBuffer());
      if(!data.length||data.length>400000)continue;
      const type=data[0]===137?'png':data[0]===255?'jpeg':data[0]===0?'x-icon':null;
      if(!type)continue;
      let binary='';for(let i=0;i<data.length;i+=4096)binary+=String.fromCharCode(...data.subarray(i,i+4096));
      return 'data:image/'+type+';base64,'+btoa(binary);
    }catch{}
  }
  return '';
}
