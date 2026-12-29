(async()=>{
  const log=data=>window.ipc.postMessage(JSON.stringify({cmd:'testLog',data}));
  const call=window.lens.call;
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  function check(ok,message){if(!ok)throw Error(message);}
  try{
    await wait(600);
    check(document.querySelector('#draft'),'Home is missing');
    check((await window.__testToolbar('check')).panel,'Home WebView window is hidden');
    log('PASS visible native panel');
    const s=await call('state');
    log('home '+s.locale+' '+s.providers.length);
    await call('patch',{locale:'en'});
    document.querySelector('[data-do="settings"]').click();await wait(200);
    document.querySelector('[data-do="tab:style"]').click();await wait(150);
    check(document.querySelector('#pref-locale').value==='en','English settings');
    document.querySelector('[data-do="switch-locale"]').click();await wait(220);
    check(document.documentElement.lang==='zh-CN','Chinese settings');
    document.querySelector('[data-do="back"]').click();await wait(250);
    const prompt=await call('compose',{action:'explain',text:'选词测试'});
    check(prompt==='解释下面的话。\n\n选词测试','Prompt');
    const ipc=(cmd,data)=>window.ipc.postMessage(JSON.stringify({cmd,data}));
    await call('patch',{enabled:true});
    const until=async fn=>{
      for(let i=0;i<100;i++){
        if(await fn())return;
        await wait(50);
      }
      throw Error('Toolbar timeout');
    };
    await window.__testToolbar('smokeSelect');
    await until(async()=>(await window.__testToolbar('check')).bar);
    ipc('testToolbar','menu');
    await until(async()=>(await window.__testToolbar('check')).menu);
    const current=await window.__testToolbar('switch');
    check(current.model===s.primary&&!current.menu&&current.bar,'Model switch');
    check((await window.__testToolbar('more')).menu,'More actions');
    ipc('testToolbar','done');
    await call('patch',{enabled:false});
    log('PASS toolbar and menu');
    const form={name:'QA',base:'http://127.0.0.1:49287/v1',protocol:'openai',model:'local-test',primary:true,stream:true,key:'fixture-only'};
    const catalog=await call('models',form);
    check(catalog.models.some(m=>m.id===form.model),'Catalog');
    const id=await call('saveApi',form);
    const answer=await call('ask',{id,question:'fixture-one',token:'token-1'});
    check(answer==='Answer one','Response '+answer);
    const second=await call('ask',{id,question:'fixture-two',token:'token-2',follow:true});
    check(second==='Answer two','Follow-up '+second);
    log('PASS API catalog, SSE and follow-up');
    await call('end');
    const custom=await call('saveSite',{name:'QA Web',home:'http://127.0.0.1:49287/chat'});
    const shown=await call('webViewport',[{id:custom.id,x:0,y:100,width:500,height:300}]);
    check(shown.includes(custom.id),'Web view');
    await wait(1200);
    log('website '+JSON.stringify((await call('state')).providers.find(p=>p.id===custom.id)));
    await call('webViewport',[]);await call('end');
    await call('removeSite',custom.id);
    log('PASS web display and logout');
    await call('recentMode','disk');
    await call('recentSave',{action:'ask',key:crypto.randomUUID(),text:'sample only',create:true,
        sources:[{id,turns:[{answer:'Example'}]}]});
    check((await call('recentList'))[0]?.sources[0].resumable,'Resume record');await call('recentMode','off');
    log('PASS encrypted history');
    const installed=await call('agentList'),claude=installed.find(a=>a.id==='claude');
    check(claude.path.includes('lens-native-fixture'),'Agent fixture only');
    const fa={engine:'claude',name:'Fixture',model:'',effort:''};
    const probe=await call('agentModels',fa);
    check(probe.models.some(row=>row.id==='mock-agent'),'model lookup');
    const agent=await call('saveAgent',fa);
    const one=await call('ask',{id:agent,question:'first',token:'qa-1'});
    const two=await call('ask',{id:agent,question:'second',token:'qa-2',follow:true});
    check(one==='reply 1'&&two==='reply 2','Agent continuity');
    await call('end');
    log('PASS agent catalog, direct answer and follow-up');
    log('PASS native smoke');
  }catch(e){log('FAIL '+e.message+' '+e.stack);}
  await call('quit');
})();
