'use strict';
// Only a --features smoke build will connect to this loopback fixture.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {spawn}=require('node:child_process');
const assert=require('node:assert/strict');
const root=path.join(__dirname,'..'),bin=process.env.LENS_TEST_BINARY||path.join(root,'target/release/kiteway-lens.exe');
const report=path.join(root,'target/smoke.log');
const requests=[];
const server=http.createServer(async(req,res)=>{
  let body='';for await(const part of req)body+=part;
  requests.push(req.url);
  if(req.url==='/v1/models'){
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data:[{id:'local-test'}]}));return;
  }
  if(req.url==='/v1/chat/completions'){
    const {messages}=JSON.parse(body);
    const second=messages.at(-1).content==='fixture-two';
    const valid=req.headers.authorization==='Bearer fixture-only'&&(!second||messages[1]?.content==='Answer one');
    res.setHeader('Content-Type','text/event-stream');
    for(const content of ['Answer ',valid?(second?'two':'one'):'invalid']){
      res.write('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n');
      await new Promise(r=>setTimeout(r,65));
    }
    res.end('data: [DONE]\n\n');return;
  }
  if(req.url==='/chat'){
    res.setHeader('Content-Type','text/html');res.end('<title>Local example</title><textarea></textarea>');return;
  }
  res.writeHead(404);res.end();
});
server.listen(49287,'127.0.0.1',()=>{
  fs.writeFileSync(report,'');
  const fixture=path.join(root,'target','lens-native-fixture');
  fs.mkdirSync(fixture,{recursive:true});
  fs.writeFileSync(path.join(fixture,'claude.cmd'),'@echo off\r\n"'+process.execPath+'" "'+path.join(root,'test','mock-native-agent.cjs')+'"\r\n');
  const child=spawn(bin,[],{cwd:root,windowsHide:true,env:{...process.env,Path:fixture+';'+process.env.Path}});
  const timer=setTimeout(()=>child.kill(),85000);
  child.on('exit',code=>{
    clearTimeout(timer);server.close();
    const text=fs.readFileSync(report,'utf8');
    console.log(text.trim(),requests);
    assert.equal(code,0);assert(text.includes('PASS native smoke'));
    assert.equal(requests.filter(p=>p==='/v1/chat/completions').length,2);
    assert(requests.includes('/chat'));
    assert(text.includes('bar layout')&&text.includes('menu menuSize'));
  });
});
