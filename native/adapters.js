// The browser owns only an in-memory model of these two files. A single
// atomic DPAPI-protected file on the Rust side is the persistence boundary.
const files=new Map(), factories={}, modules=new Map(), digests=new Map(), encoder=new TextEncoder();
const process={platform:'win32'}, Buffer={byteLength:s=>encoder.encode(s).length,from:s=>s};
let paths={},tempRoot;
const path={join:(...parts)=>parts.filter(Boolean).join('\\'),isAbsolute:s=>/^[A-Za-z]:[\\/]/.test(s)};
const memory={
  existsSync:key=>files.has(key),statSync:key=>({size:Buffer.byteLength(files.get(key))}),
  readFileSync:key=>files.get(key),writeFileSync:(key,data)=>files.set(key,data),
  mkdirSync(){},rmSync:key=>files.delete(key),
  renameSync:(a,b)=>{files.set(b,files.get(a));files.delete(a);},
  mkdtempSync:prefix=>prefix+crypto.randomUUID(),rmdirSync(){}
};
const secureStore={
  isAsyncEncryptionAvailable:async()=>true,
  encryptStringAsync:async value=>value,
  decryptStringAsync:async value=>({result:value})
};
const runtime={
  'node:path':path,'node:fs':memory,'node:os':{tmpdir:()=>tempRoot},
  'node:crypto':{randomUUID:()=>crypto.randomUUID(), createHash:()=>({update:input=>({digest:()=>{
    if(!digests.has(input))throw Error('Unknown connection');
    return digests.get(input);
  }})})},
  'node:timers/promises':{setTimeout:ms=>new Promise(r=>setTimeout(r,ms))},
  'kiteway/launch.cjs':{findExecutable:key=>paths[key]||'',openProcess:spawnAgent},
  'package.json':{version}
};
function load(file){
  if(Object.hasOwn(runtime,file))return runtime[file];
  if(modules.has(file))return modules.get(file).exports;
  if(!Object.hasOwn(factories,file))throw Error('Unknown module '+file);
  const module={exports:{}};
  modules.set(file,module);
  factories[file](module,key=>load(key.startsWith('node:')?key:new URL(key,'https://app.local/'+file).pathname.slice(1)));
  return module.exports;
}
async function prepareDigests(providers){
  for(const p of providers){
    if(p.kind==='web')continue;
    const route=JSON.stringify([p.id,p.kind,p.model,p.base,p.protocol,p.engine,p.bin,p.flag,...(p.effort?[p.effort]:[])]);
    if(!digests.has(route)){
      const hash=await crypto.subtle.digest('SHA-256',encoder.encode(route));
      digests.set(route,Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join(''));
    }
  }
}
const children=new Map();
on('agent',({id,line})=>{
  const child=children.get(id);
  if(!child)return;
  if(line==null){children.delete(id);child.done?.();}
  else child.data?.(line+'\n');
});
function spawnAgent(bin,args,cwd){
  const id=crypto.randomUUID();
  const child={
    on:(event,cb)=>{if(event==='error')child.fail=cb;},
    once:(event,cb)=>{if(event==='close')child.done=cb;},
    stdin:{on(){},write:line=>post('agentWrite',{id,line})},
    stdout:{setEncoding(){},on:(event,cb)=>{if(event==='data')child.data=cb;}}
  };
  children.set(id,child);
  native('agentOpen',{id,bin,args,cwd}).catch(()=>{children.delete(id);child.fail?.();});
  return {child,close(){children.delete(id);post('agentClose',id);}};
}
// WinHTTP uses the Windows certificate store and never follows redirects.
// Keep each response a byte stream so SSE and Ollama share the existing parser.
const requests=new Map();
on('http',({id,status,mime,bytes,error})=>{
  const r=requests.get(id);if(!r)return;
  if(status){
    if(status===204||status===205||status===304){r.reject(new Error('接口未返回有效 JSON，请检查 API 地址。'));requests.delete(id);return;}
    r.resolve(new Response(r.stream,{status,headers:{'Content-Type':mime}}));
  }else if(bytes)r.sink.enqueue(typeof bytes==='string'?encoder.encode(bytes):Uint8Array.from(bytes));
  else{
    if(error){const e=new Error('连接失败，请检查接口地址、代理和网络。接口不支持重定向。');r.reject(e);r.sink.error(e);}
    else r.sink.close();
    requests.delete(id);
  }
});
function fetch(address,{method,headers,body,signal}){
  return new Promise((resolve,reject)=>{
    const id=crypto.randomUUID(),u=new URL(address);
    signal?.throwIfAborted();
    const request={resolve,reject};
    request.stream=new ReadableStream({
      start:sink=>{request.sink=sink;},
      cancel:()=>{requests.delete(id);post('httpStop',id);}
    });
    requests.set(id,request);
    signal?.addEventListener('abort',()=>{
      if(!requests.delete(id))return;
      post('httpStop',id);request.sink.error(signal.reason);reject(signal.reason);
    },{once:true});
    post('http',{id,host:u.hostname,port:Number(u.port||0),secure:u.protocol==='https:',path:u.pathname+u.search,method,headers,body});
  });
}
