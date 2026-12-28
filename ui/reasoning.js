'use strict';
// Used by the catalog, the renderer and the request encoder. Only known
// scalar parameters cross the IPC boundary. No raw model metadata is stored.
const reasoning=(()=>{
  const common=['low','medium','high'];
  const open=['none','minimal',...common,'xhigh','max'];
  const labels={none:'关闭',enabled:'开启',minimal:'极低',low:'低',medium:'中',high:'高',xhigh:'很高',max:'最高',ultra:'超高'};
  const label=v=>labels[v]||'默认';
  const basename=id=>String(id||'').split('/').pop().toLowerCase();
  const deep=id=>/^deepseek-(?:v4|flash|pro)/.test(basename(id));
  const budget=id=>/^gemini-2\.5/.test(basename(id));
  const budgets={none:0,low:1024,medium:4096,high:8192};
  function allowed(protocol,id){
    switch(protocol){
      case 'openai':case 'responses':return open;
      case 'anthropic':return [...common,'xhigh','max',...(deep(id)?['none']:[])];
      case 'ollama':return ['none','enabled',...open.slice(1)];
      case 'gemini':return budget(id)?(/^gemini-2\.5-pro/.test(basename(id))?common:['none',...common]):['minimal',...common,'xhigh'];
      default:return [];
    }
  }
  function validate(protocol,id,value){
    if(value==null||value==='')return '';
    if(!allowed(protocol,id).includes(value))throw Error('该协议不支持此推理强度，请选择其他档位或跟随服务默认。');
    return value;
  }
  function catalogRow(protocol,id,row){
    const cap=row.capabilities,thought=row.thinking;
    const list=[row.effort?.supported_levels,row.supported_reasoning_efforts,row.reasoning_efforts,row.reasoning_levels,
      row.reasoningLevels,row.supportedReasoningEfforts,row.reasoning?.supported_efforts,row.reasoning?.levels,
      cap?.reasoning?.levels,cap?.reasoning_efforts,cap?.effort?.supported_levels,thought?.values].find(Array.isArray);
    const result={id};
    if(row.supports_reasoning===false||cap?.reasoning===false||row.reasoning===false||thought===false||
       (protocol==='ollama'&&list?.length===1&&list[0]===false)){
      result.levels=[];
    }else if(list){
      const clean=x=>{
        const v=typeof x==='object'?x?.value??x?.effort:x;
        if(protocol==='ollama'&&typeof v==='boolean')return v?'enabled':'none';
        return typeof v==='string'?v.toLowerCase():'';
      };
      const choices=allowed(protocol,id);
      const levels=[...new Set(list.map(clean).filter(x=>choices.includes(x)))];
      if(levels.length&&deep(id)&&row.effort?.supported_levels===list&&choices.includes('none')&&!levels.includes('none'))levels.unshift('none');
      result.levels=levels;
      const def=clean(row.effort?.default_level??row.default_reasoning_effort??row.defaultReasoningEffort??row.reasoning?.default??thought?.default);
      if(levels.includes(def))result.effort=def;
    }
    return result;
  }
  // Compatibility suggestions are advisory. An explicit catalog always wins.
  function options(protocol,id,row){
    if(!id)return {levels:[],hint:'请先选择模型'};
    const name=basename(id);
    let levels;
    if(Array.isArray(row?.levels)){
      levels=row.levels.filter(v=>allowed(protocol,id).includes(v));
      return {levels,actual:levels.includes(row.effort)?row.effort:'',hint:levels.length?'来自模型目录':'服务未提供可选档位'};
    }
    if(deep(id)&&['openai','responses','anthropic'].includes(protocol))levels=['none','low','high','max'];
    else if(protocol==='ollama')levels=/^gpt-oss/.test(name)?common:['none','enabled'];
    else if(protocol==='gemini'){
      if(budget(id))levels=allowed(protocol,id);
      else if(/^gemini-(?:4-carbon|3\.8-flash)/.test(name))levels=common;
      else if(/^gemini-4-(?:neon|hydrogen)/.test(name))levels=[...common,'xhigh'];
      else if(/^gemini-helium/.test(name))levels=['minimal',...common,'xhigh'];
      else if(/^gemini-3(?:\.0)?-pro/.test(name))levels=['low','high'];
      else if(/^gemini-3\.\d+-pro/.test(name))levels=common;
      else if(/^gemini-[12][.-]/.test(name))levels=[];
      else levels=['minimal',...common];
    }else if(protocol==='anthropic'){
      if(/(?:opus|sonnet)-4[.-]6/.test(name))levels=[...common,'max'];
      else if(/opus-4[.-]5/.test(name))levels=common;
      else if(/^claude-(?:3|haiku-4|sonnet-4(?:[.-][0-5])?(?:-|$)|opus-4(?:[.-][01])?(?:-|$))/.test(name))levels=[];
      else levels=allowed(protocol,id);
    }else if(/^o1-pro/.test(name))levels=['high'];
    else if(/^o[1-4](?:-|$)/.test(name))levels=common;
    else if(/^gpt-5(?:-|$)/.test(name))levels=['minimal',...common];
    else if(/^gpt-5\.1(?:-|$)/.test(name))levels=['none',...common];
    else if(/^gpt-5\./.test(name))levels=['none',...common,'xhigh'];
    else if(/^gpt-6/.test(name))levels=[...common,'xhigh',...(protocol==='responses'?['max']:[])];
    else if(/^(?:gpt-4|gpt-3|text-embedding|whisper-|dall-e)/.test(name))levels=[];
    else levels=allowed(protocol,id);
    return {levels,hint:levels.length?(protocol==='gemini'&&budget(id)?'按思考预算设置':'兼容选项，以服务支持为准'):'该模型不提供可选档位'};
  }
  function parameters(protocol,id,value){
    const effort=validate(protocol,id,value);
    if(!effort)return {};
    switch(protocol){
      case 'openai':return {reasoning_effort:effort};
      case 'responses':return {reasoning:{effort}};
      case 'anthropic':return effort==='none'?{thinking:{type:'disabled'}}:{output_config:{effort}};
      case 'ollama':return {think:effort==='enabled'?true:effort==='none'?false:effort};
      case 'gemini':return {thinkingConfig:budget(id)?{thinkingBudget:budgets[effort]}:{thinkingLevel:effort.toUpperCase()}};
    }
  }
  return {label,validate,catalogRow,options,parameters};
})();
if(typeof module!=='undefined')module.exports=reasoning;
