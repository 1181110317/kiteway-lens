let selection='',presentation=0;
const startup=(async()=>{
  const init=await native('init');
  paths=init.paths;tempRoot=init.temp;
  const saved=init.saved||{};
  if(saved.config)files.set('lens.json',JSON.stringify(saved.config));
  if(saved.history)files.set('recent.bin',saved.history);
  profile={accounts:saved.accounts||{},links:saved.links||{}};
  store=createStore('',secureStore,navigator.language.toLowerCase().startsWith('zh')?'zh-CN':'en');
  recents=createRecents('',secureStore,()=>cfg().recentMode);
  for(const [id,name] of Object.entries(profile.accounts))webState[id]={account:{state:'last',name}};
  await syncSettings();post('ready');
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
on('visibility',visible=>{if(visible)deliver('web-resize');else displayed=[];});
on('clear',()=>{selection='';presentation++;resetJobs();deliver('clear');});
on('lock',value=>{
  locked=value;if(!locked)return;
  recents.clearMemory();selection='';presentation++;resetJobs();openChats.clear();frames.clear();displayed=[];
  for(const id of Object.keys(webState))delete webState[id];
  deliver('clear');broadcast();
});
on('consider',d=>{
  if(locked||!cfg().enabled||!inScope(d.program,cfg()))return;
  post('readRange',{...d,fallback:cfg().fallback||cfg().browserFallback&&isBrowser(d.program)});
});
on('selection',d=>{
  if(locked||!cfg().enabled||!selectText(d,cfg()))return;
  selection=d.text.trim();post('offer',{...state(),serial:d.serial});
});
on('action',async({cmd,data})=>{
  if(locked)return;
  if(cmd==='dismiss'){selection='';return;}
  if(cmd==='primary')return handler('patch',{primary:data});
  if(cmd==='copy'){if(selection)await native('copy',selection);selection='';return;}
  if(cmd==='settings'){deliver('view','settings');return;}
  if(cmd==='configureAction'){deliver('configure-action',data);return;}
  if(cmd!=='begin'||!selection)return;
  const text=selection;selection='';
  const ids=data.compare?cfg().compare:[data.provider||cfg().primary];
  const number=++presentation;
  await endChats();if(locked||number!==presentation)return;
  deliver('begin',{action:data.action,text,ids,compare:!!data.compare,fresh:!!data.fresh,presentation:number});
});
on('menuNeeded',data=>post('relay',{to:'menu',event:'menu',data:{...data,settings:state()}}));
on('toggleSelection',()=>handler('patch',{enabled:!cfg().enabled}));
