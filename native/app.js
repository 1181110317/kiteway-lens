let presentation=0;
const startup=(async()=>{
  const init=await native('init');
  paths=init.paths;tempRoot=init.temp;
  const saved=init.saved||{};
  if(saved.config)files.set('lens.json',JSON.stringify(saved.config));
  if(saved.history)files.set('recent.bin',saved.history);
  profile={accounts:saved.accounts||{},links:saved.links||{}};
  store=createStore('',secureStore,navigator.language.toLowerCase().startsWith('zh')?'zh-CN':'en');
  recents=createRecents('',secureStore,()=>cfg().recentMode);
  pinned=!!init.pinned;
  if(init.resume){
    const data=JSON.parse(init.resume);
    recents.restore(data.recent);
    for(const [key,value] of data.history)history.set(key,value);
    for(const [key,value] of data.resumed)resumed.set(key,value);
    resumeUI=data.ui;
  }
  for(const [id,name] of Object.entries(profile.accounts))webState[id]={account:{state:'last',name}};
  await syncSettings();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>post('toolbarState',toolbarState(state())));
})();
async function dispatch(name,d){
  await startup;
  if(writes.has(name))return enqueue(()=>change(name,d));
  switch(name){
    case 'state':return state();
    case 'compose':return promptFor(cfg(),d.action,d.text,d.language,d.options);
    case 'ask':return ask(d);
    case 'stop':active.get(d)?.abort();return;
    case 'end':return endChats();
    case 'agentList':paths=await native('paths');return agents.available();
    case 'agentModels':return agents.models(agentRecord(d));
    case 'cancelAgentProbe':return agents.cancelProbe();
    case 'detectLocal':return detectLocal();
    case 'models':{
      const draft=store.draft(d);return catalog(draft.base,draft.key||await store.keyFor(draft),draft.protocol);
    }
    case 'recentList':case 'recentResume':return enqueue(()=>readRecent(name,d));
    case 'pin':pinned=await native(name);broadcast();return pinned;
    case 'siteIcon':return favicon(d);
    case 'webViewport':return display(d);
    case 'webSubmit':return sendSite(d);
    case 'login':{
      const site=siteById(d);check(site&&!locked,'请选择网页模型。');
      if(!cfg().sites[d].remembered)await enqueue(()=>change('patch',{sites:{[d]:{...cfg().sites[d],remembered:true}}}));
      return native('webLogin',optionsFor(site,true));
    }
    case 'forgetWebChat':await forget(d);await save();broadcast();return;
    case 'reloadWeb':await native('webClose',d);deliver('web-resize');return;
    case 'present':if(d===presentation)post('show');return;
    case 'pickScopeApps':case 'pickAgent':case 'hide':case 'minimize':case 'maximize':case 'quit':
    case 'copy':case 'columns':return native(name,d);
    default:throw Error('操作不可用。');
  }
}
handler=async(name,data)=>{
  try{return await dispatch(name,data);}
  catch(e){throw new Error(i18n.error(store?cfg().locale:'en',e.message));}
};
on('visibility',visible=>{
  panelVisible=visible;
  if(visible)deliver('web-resize');else displayed=[];
  updateMonitor();
});
on('clear',()=>{presentation++;resetJobs();deliver('clear');});
on('lock',value=>{
  locked=value;if(!locked)return;
  recents.clearMemory();presentation++;resetJobs();openChats.clear();frames.clear();displayed=[];
  updateMonitor();
  for(const id of Object.keys(webState))delete webState[id];
  deliver('clear');broadcast();
});
on('suspend',ticket=>{
  enqueue(()=>{
    if(panelVisible||locked||active.size||requests.size||children.size||frames.size||pending.size)return;
    const ui=deliver('checkpoint');
    if(!ui)return;
    const value=JSON.stringify({ui,history:[...history],resumed:[...resumed],recent:recents.suspend()});
    if(value.length<=6000000)post('suspended',{ticket,value});
  }).catch(()=>{});
});
on('action',async({cmd,data})=>{
  if(locked)return;
  if(cmd==='primary')return handler('patch',{primary:data});
  if(cmd==='settings'){deliver('view','settings');return;}
  if(cmd==='configureAction'){deliver('configure-action',data);return;}
  if(cmd!=='begin'||!data?.text)return;
  const text=data.text;
  const ids=data.compare?cfg().compare:[data.provider||cfg().primary];
  const number=++presentation;
  try{await endChats();}
  catch(e){if(!locked&&number===presentation){post('show');deliver('action-error',e.message);}return;}
  if(locked||number!==presentation)return;
  deliver('begin',{action:data.action,text,ids,compare:!!data.compare,fresh:!!data.fresh,presentation:number});
});
on('toggleSelection',()=>handler('patch',{enabled:!cfg().enabled}));
