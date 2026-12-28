'use strict';
const {check,maxPrompt,endpoint}=require('./core.cjs');

const reasoning=require('./ui/reasoning.js');
const {routes,presets}=require('./ui/protocols.js');

async function request(base,protocol,key,route,signal,body){
  const headers={Accept:'application/json, text/event-stream'};
  if(protocol==='anthropic')headers['anthropic-version']='2023-06-01';
  if(key){
    if(protocol==='anthropic')headers['x-api-key']=key;
    else if(protocol==='gemini')headers['x-goog-api-key']=key;
    else headers.Authorization='Bearer '+key;
  }
  if(body) headers['Content-Type']='application/json';
  let response;
  try {
    response=await fetch(endpoint(base,protocol)+route,{method:body?'POST':'GET',signal,headers,
      body:body?JSON.stringify(body):undefined,redirect:'error',credentials:'omit',cache:'no-store'});
  } catch {
    if(signal.aborted) throw signal.reason;
    throw new Error('连接失败，请检查接口地址、代理和网络。接口不支持重定向。');
  }
  if(!response.ok){
    await response.body?.cancel();
    const reasons={400:'请检查模型、上下文长度和接口格式',401:'请检查 API 密钥',403:'当前账号无访问权限',404:'请检查接口路径和模型 ID',429:'请求过多或额度不足，请稍后重试'};
    throw new Error('HTTP '+response.status+' · '+(reasons[response.status]||'服务暂时无法处理请求'));
  }
  return response;
}
async function* chunks(response){
  const decoder=new TextDecoder();
  let size=0;
  for await(const bytes of response.body){
    size+=bytes.byteLength;
    check(size<=8*1024*1024,'响应过大，请缩短问题后重试。');
    yield decoder.decode(bytes,{stream:true});
  }
  yield decoder.decode();
}
async function json(response){
  let text='';
  for await(const part of chunks(response)) text+=part;
  try {return JSON.parse(text);} catch {throw new Error('接口未返回有效 JSON，请检查 API 地址。');}
}
async function catalog(base,key,protocol='openai',signal=AbortSignal.timeout(15000)){
  const ids=new Map(),seen=new Set(),list=routes(protocol).list;
  let page='';
  for(let i=0;i<12&&ids.size<1000;i++){
    const data=await json(await request(base,protocol,key,list+page,signal));
    check(!data?.error,'接口拒绝了请求，请检查密钥与地址。');
    const rows=['ollama','gemini'].includes(protocol)?data?.models:data?.data;
    if(!Array.isArray(rows))break;
    for(const row of rows){
      if(protocol==='gemini' && Array.isArray(row?.supportedGenerationMethods)&&!row.supportedGenerationMethods.includes('generateContent'))continue;
      let id=protocol==='ollama'?row?.name||row?.model:protocol==='gemini'?row?.name:row?.id;
      if(typeof id!=='string')continue;
      if(protocol==='gemini')id=id.replace(/^models\//,'');
      id=id.trim();
      if(id&&id.length<=180&&!ids.has(id))ids.set(id,reasoning.catalogRow(protocol,id,row));
    }
    if(protocol==='gemini'&&data.nextPageToken)page='?pageToken='+encodeURIComponent(data.nextPageToken);
    else if(protocol==='anthropic'&&data.has_more&&data.last_id)page='?after_id='+encodeURIComponent(data.last_id);
    else break;
    if(seen.has(page))break;
    seen.add(page);
  }
  check(ids.size,'接口未列出可用模型，请检查服务是否已加载模型，或手动指定。');
  return {models:[...ids.keys()].sort().slice(0,1000).map(id=>ids.get(id))};
}
async function models(...args){
  return (await catalog(...args)).models.map(row=>row.id);
}
// Explicit local discovery uses only the four bundled loopback addresses, with no credentials.
async function detectLocal(){
  const found=await Promise.all(presets.map(async([name,protocol,base],index)=>{
    if(new URL(base).hostname!=='127.0.0.1')return;
    try{
      const ids=await models(base,'',protocol,AbortSignal.timeout(3200));
      return {index,count:ids.length};
    }catch{}
  }));
  return found.filter(Boolean);
}
function messagesFor(history,prompt){
  check(typeof prompt==='string' && prompt.trim() && prompt.length<=maxPrompt,'请检查问题和字数。');
  const messages=[{role:'user',content:prompt}];
  let remaining=96000-prompt.length;
  for(const turn of history.slice(-16).reverse()){
    remaining-=turn.question.length+turn.answer.length;
    if(remaining<0) break;
    messages.unshift({role:'user',content:turn.question},{role:'assistant',content:turn.answer});
  }
  return messages;
}
function payload({model,protocol='openai',stream=true,maxTokens,effort},messages){
  const extra=reasoning.parameters(protocol,model,effort);
  switch(protocol){
    case 'ollama':return {model,messages,stream,...extra,...(maxTokens?{options:{num_predict:maxTokens}}:{})};
    case 'anthropic':return {model,messages,stream,...extra,max_tokens:maxTokens||4096};
    case 'responses':return {model,input:messages,stream,store:false,...extra,...(maxTokens?{max_output_tokens:maxTokens}:{})};
    case 'gemini':return {contents:messages.map(({role,content})=>({role:role==='assistant'?'model':'user',parts:[{text:content}]})),
      ...(maxTokens||effort?{generationConfig:{...extra,...(maxTokens?{maxOutputTokens:maxTokens}:{})}}:{})};
    default:return {model,messages,stream,...extra,...(maxTokens?{[effort&&/^(?:o[1-4]|gpt-[56])/.test(model)?'max_completion_tokens':'max_tokens']:maxTokens}:{})};
  }
}
function blocks(items){
  return Array.isArray(items)?items.filter(x=>!x?.thought && ['text','output_text',undefined].includes(x?.type))
    .map(x=>typeof x?.text==='string'?x.text:'').join(''):'';
}
function readChoice(data,protocol,started){
  check(!data?.error && !['error','response.failed'].includes(data?.type),'接口返回错误，请检查 API 设置与可用额度。');
  switch(protocol){
    case 'ollama':return data?.message?.content;
    case 'anthropic':
      if(data?.type==='content_block_delta')return data.delta?.type==='text_delta'?data.delta.text:'';
      if(data?.type==='content_block_start')return blocks([data.content_block]);
      return blocks(data?.content);
    case 'responses':{
      if(data?.type==='response.output_text.delta')return data.delta;
      if(data?.type==='response.output_text.done')return started?'':data.text;
      const result=data?.response||data;
      if(started||!Array.isArray(result?.output))return '';
      return result.output.filter(item=>item?.type==='message'||!item?.type).map(item=>blocks(item.content)).join('');
    }
    case 'gemini':return blocks(data?.candidates?.[0]?.content?.parts);
    default:{
      const choice=data?.choices?.[0];
      const content=choice?.delta?.content??choice?.message?.content;
      return typeof content==='string'?content:blocks(content);
    }
  }
}
async function* events(response,ndjson){
  let buffer='';
  for await(const chunk of chunks(response)){
    buffer+=chunk;
    const lines=buffer.split('\n');
    buffer=lines.pop();
    for(let line of lines){
      line=line.trim();
      if(!ndjson&&!line.startsWith('data:'))continue;
      const raw=ndjson?line:line.slice(5).trim();
      if(raw==='[DONE]')return;
      if(raw)yield JSON.parse(raw);
    }
  }
  const tail=buffer.trim();
  const raw=ndjson?tail:tail.startsWith('data:')?tail.slice(5).trim():'';
  if(raw && raw!=='[DONE]')yield JSON.parse(raw);
}
async function complete(api,key,messages,abort,emit) {
  const signal=AbortSignal.any([abort,AbortSignal.timeout(180000)]);
  const {protocol='openai',model,stream=true}=api;
  let res;
  try{
    res=await request(api.base,protocol,key,routes(protocol,model,stream).chat,signal,payload(api,messages));
  }catch(e){
    if(api.effort&&/^HTTP (400|422) /.test(e.message))
      throw Error(e.message.split(' · ')[0]+' · 请检查模型和接口参数。若服务不支持该推理强度，可改回「跟随服务默认」。');
    throw e;
  }
  let answer='';
  function write(data) {
    const delta=readChoice(data,protocol,!!answer);
    if(!delta||typeof delta!=='string')return;
    check(answer.length+delta.length<=250000,'回答过长，已停止接收。');
    answer+=delta;
    emit(delta);
  }
  const type=res.headers.get('content-type')||'';
  const sse=/text\/event-stream/i.test(type);
  const ndjson=!sse && (/ndjson|jsonl/i.test(type)||(protocol==='ollama'&&stream&&!/application\/json/i.test(type)));
  if(sse||ndjson){
    for await(const data of events(res,ndjson)){
      write(data);
      if(data?.done===true||['message_stop','response.completed'].includes(data?.type))break;
    }
  } else write(await json(res));
  check(answer.trim(),api.effort?'未收到正文。请检查推理强度和输出上限，或改回服务默认。':'没有收到回答，请检查协议、模型和流式输出选项。');
  return answer;
}
module.exports={catalog,models,detectLocal,messagesFor,complete};
