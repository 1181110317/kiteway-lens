'use strict';
// Shared by the editor and the request adapter. Adapted from Kiteway's
// src/lib/provider-endpoint.ts. Preserve explicit proxy prefixes and API versions.
const protocols=(()=>{
  const names={openai:'OpenAI · Chat Completions',responses:'OpenAI · Responses',
    anthropic:'Anthropic · Messages',ollama:'Ollama · 原生',gemini:'Gemini · 原生'};
  const presets=[
    ['Ollama','ollama','http://127.0.0.1:11434'],
    ['LM Studio','openai','http://127.0.0.1:1234/v1'],
    ['llama.cpp','openai','http://127.0.0.1:8080/v1'],
    ['vLLM','openai','http://127.0.0.1:8000/v1'],
    ['OpenAI','responses','https://api.openai.com/v1'],
    ['DeepSeek','openai','https://api.deepseek.com/v1'],
    ['Claude','anthropic','https://api.anthropic.com/v1'],
    ['Gemini','gemini','https://generativelanguage.googleapis.com/v1beta'],
    ['OpenRouter','openai','https://openrouter.ai/api/v1'],
    ['腾讯云 TokenHub','openai','https://tokenhub.tencentmaas.com/v1'],
  ];
  function address(value){
    const raw=value.trim();
    return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(raw)?'http://'+raw:raw;
  }
  function suggest(value){
    let url;
    try{url=new URL(address(value));}catch{return '';}
    const route=url.pathname.replace(/\/+$/,'');
    if(/\/(?:chat\/completions|v\d+\/chat\/completions)$/i.test(route))return 'openai';
    if(/\/responses$/i.test(route))return 'responses';
    if(/\/messages$/i.test(route)||url.hostname==='api.anthropic.com')return 'anthropic';
    if(/\/api\/(?:tags|chat)$/i.test(route))return 'ollama';
    if(url.hostname==='generativelanguage.googleapis.com'||/:(?:streamGenerateContent|generateContent)$/i.test(route))return 'gemini';
    if(['localhost','127.0.0.1','[::1]'].includes(url.hostname)){
      if(url.port==='11434'&&(!route||route==='/api'))return 'ollama';
      if(route==='/v1'||['1234','8000','8080'].includes(url.port)&&!route)return 'openai';
    }
    return '';
  }
  function editorAddress(value,protocol){
    const input=address(value);
    try{
      const url=new URL(input);
      if(['openai','responses'].includes(protocol)&&url.pathname==='/'&&
        ['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&!url.search&&!url.hash){
        return input.replace(/\/+$/,'')+'/v1';
      }
      if(protocol==='gemini'&&url.search==='?alt=sse'&&/:streamGenerateContent$/.test(url.pathname))return input.replace('?alt=sse','');
    }catch{}
    return input;
  }
  function base(value,protocol){
    const url=new URL(value);
    let prefix=url.pathname.replace(/\/+$/,'');
    if(protocol==='ollama')prefix=prefix.replace(/\/api(?:\/(?:tags|chat))?$/i,'');
    else if(protocol==='gemini')prefix=prefix.replace(/\/models(?:\/[^/]+:(?:streamGenerateContent|generateContent))?$/i,'');
    else prefix=prefix.replace(/\/(?:chat\/completions|responses|messages|models)$/i,'');
    if(!prefix){
      if(protocol==='gemini')prefix='/v1beta';
      if(protocol==='anthropic')prefix='/v1';
    }
    return url.origin+prefix.replace(/\/+$/,'');
  }
  function routes(protocol,model,stream=true){
    const chat={openai:'/chat/completions',responses:'/responses',anthropic:'/messages',ollama:'/api/chat',
      gemini:'/models/'+(model?encodeURIComponent(model.replace(/^models\//,'')):'{模型}')+(stream?':streamGenerateContent?alt=sse':':generateContent')};
    return {list:protocol==='ollama'?'/api/tags':'/models',chat:chat[protocol]};
  }
  return {names,presets,base,routes,suggest,editorAddress};
})();
if(typeof module!=='undefined')module.exports=protocols;
