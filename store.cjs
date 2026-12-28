'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {agentRecord}=require('./kiteway/agents.cjs');
const {normalize,check,clean,customSite,providerRecord,endpoint}=require('./core.cjs');

function createStore(folder,safeStorage,locale='zh-CN') {
  const file=path.join(folder,'lens.json');
  let value=normalize({locale});
  if(fs.existsSync(file)) {
    try {
      const saved=JSON.parse(fs.readFileSync(file,'utf8'));
      // Previous builds persisted their old default even when it was never touched.
      if(!saved.actionOptions && saved.language==='简体中文')saved.language='auto';
      value=normalize(saved);
    }
    catch {throw new Error('无法读取拾句设置，请先检查或备份 '+file+'。');}
  }
  function commit(next){
    const cfg=normalize(next);
    fs.mkdirSync(folder,{recursive:true});
    const tmp=file+'.tmp';
    fs.writeFileSync(tmp,JSON.stringify(cfg,null,2),{mode:0o600});
    fs.renameSync(tmp,file);
    value=cfg;
  }
  function settings(patch) {
    const next={...value};
    for(const key of Object.keys(value)) {
      if(['apis','agents','customSites'].includes(key)||!Object.hasOwn(patch,key)) continue;
      if(key==='actionOptions'){
        next.actionOptions={...value.actionOptions};
        for(const id of Object.keys(value.actionOptions)){
          if(patch.actionOptions?.[id])next.actionOptions[id]={...value.actionOptions[id],...patch.actionOptions[id]};
        }
      }else if(key==='sites'||key==='prompts'||key==='promptTitles') next[key]={...value[key],...patch[key]};
      else next[key]=patch[key];
    }
    commit(next);
  }
  function reset(){
    const sites=Object.fromEntries(Object.entries(value.sites).map(([id,site])=>[id,{...site,mode:'default',autoSend:false,zoom:90}]));
    commit({locale:value.locale,recentMode:value.recentMode,apis:value.apis,agents:value.agents,sites,customSites:value.customSites});
  }
  function saveAgent(form){
    const agents=value.agents.slice(),old=agents.find(a=>a.id===form.id);
    check(!form.id||old,'该 Agent 已移除。');
    const record=agentRecord({...form,id:old?.id||'agent-'+randomUUID()});
    if(old)agents[agents.indexOf(old)]=record;
    else agents.push(record);
    commit({...value,agents,primary:form.primary?record.id:value.primary});
    return record.id;
  }
  function removeAgent(id){
    check(value.agents.some(a=>a.id===id),'该 Agent 已移除。');
    commit({...value,agents:value.agents.filter(a=>a.id!==id)});
  }
  function selectModel({id,model,effort}){
    const kind=value.agents.some(a=>a.id===id)?'agents':'apis';
    check(value[kind].some(a=>a.id===id),'该连接已移除。');
    commit({...value,[kind]:value[kind].map(a=>a.id===id?{...a,model,effort:effort??(model===a.model?a.effort:'')}:a)});
  }
  function saveSite(form){
    const customSites=value.customSites.slice();
    const old=customSites.find(s=>s.id===form.id);
    check(!form.id || old,'该网页模型不存在。');
    const id=old?.id||'web-'+randomUUID();
    const site=customSite({...form,id});
    check(!old || new URL(site.home).origin===new URL(old.home).origin,
      '更换域名或端口请添加新的网页模型，以便隔离登录。');
    const reconnect=!!old && (site.home!==old.home || site.loginOrigin!==old.loginOrigin);
    if(old) customSites[customSites.indexOf(old)]=site;
    else customSites.push(site);
    const sites={...value.sites};
    if(reconnect) sites[id]={remembered:sites[id].remembered,selectedModel:''};
    commit({...value,customSites,sites,primary:form.primary?id:value.primary});
    return {id,reconnect};
  }
  function removeSite(id){
    check(value.customSites.some(s=>s.id===id),'只能移除自己添加的网页模型。');
    commit({...value,customSites:value.customSites.filter(s=>s.id!==id)});
  }
  function remove(id){
    check(value.apis.some(p=>p.id===id),'该接口已移除。');
    commit({...value,apis:value.apis.filter(p=>p.id!==id)});
  }
  async function keyFor(api) {
    if(!api.secret) return '';
    try {return (await safeStorage.decryptStringAsync(Buffer.from(api.secret,'base64'))).result;}
    catch {throw new Error('无法解锁密钥，请检查系统钥匙串或重新填写。');}
  }
  function draft(form) {
    const existing=value.apis.find(p=>p.id===form.id);
    check(!form.id || existing,'接口不存在，请重新选择。');
    const protocol=form.protocol??existing?.protocol??'openai',base=endpoint(form.base,protocol);
    const key=clean(form.key,8192);
    check(!/[\r\n]/.test(key),'密钥不能包含换行。');
    // A stored secret is scoped to one API root. Never forward it to an edited address.
    if(existing?.secret && (existing.base!==base||existing.protocol!==protocol) && !key && !form.clear)
      throw new Error('地址或协议已改变，请重新填写密钥或选择移除原密钥。');
    return {base,protocol,key,existing,secret:form.clear || key?'':existing?.secret||''};
  }
  async function save(form) {
    const {base,protocol,key,existing,secret}=draft(form);
    const record=providerRecord({...form,id:existing?.id||'api-'+randomUUID(),base,protocol,secret});
    if(key){
      try {
        if(!await safeStorage.isAsyncEncryptionAvailable() || (process.platform==='linux' && safeStorage.getSelectedStorageBackend()==='basic_text')) throw new Error();
        record.secret=(await safeStorage.encryptStringAsync(key)).toString('base64');
      } catch {throw new Error('系统密钥服务不可用，无法安全保存密钥。请先解锁系统钥匙串。');}
    }
    const apis=value.apis.slice();
    if(existing) apis[apis.indexOf(existing)]=record;
    else apis.push(record);
    commit({...value,apis,primary:form.primary?record.id:value.primary});
    return record.id;
  }
  return {get:()=>value,settings,reset,saveSite,removeSite,save,remove,keyFor,draft,saveAgent,removeAgent,selectModel};
}
module.exports={createStore};
