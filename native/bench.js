// Runs only with --features smoke against the loopback fixture in test/native.cjs.
(async()=>{
  const log=data=>window.ipc.postMessage(JSON.stringify({cmd:'testLog',data}));
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const call=window.lens.call;
  const click=window.__testToolbar;
  function type(selector,value){
    const field=document.querySelector(selector);
    field.value=value;
    field.dispatchEvent(new Event('input',{bubbles:true}));
  }
  try{
    if(window.__instance===1){
      if(!(await click('check')).panel)throw Error('Home WebView window is hidden');
      await call('saveApi',{name:'Benchmark',base:'http://127.0.0.1:49287/v1',primary:true,
        protocol:'openai',model:'local-test',stream:true,key:'fixture-only'});
      type('#draft','unsent draft');
      await click('home');
      return;
    }
    if(window.__instance===2){
      if(draft!=='unsent draft')throw Error('Lost draft');
      log('PASS draft after release');
      for(let i=0;i<120&&!document.querySelector('.answer.progress');i++)await wait(25);
      if(!document.querySelector('.answer.progress'))throw Error('Missing stream');
      if(!(await click('check')).panel)throw Error('Answer WebView window is hidden');
      log('benchmark:stream');
      await wait(650);
      await click('hideStream');
      for(let i=0;i<400&&document.querySelector('.progress');i++)await wait(50);
      if(!document.querySelector('.answer:not(.progress)')?.textContent.includes('Line 300 · 本地流式回答。')){
        throw Error('Incomplete streaming answer');
      }
      if(!(await click('check')).panel)throw Error('Reopened WebView window is hidden');
      log('PASS stream and quick reopen');
      type('#followup','unfinished follow-up');
      await click('sleep');
      return;
    }
    if(window.__instance!==3)throw Error('Unexpected instance');
    if(!(await click('check')).panel)throw Error('Restored WebView window is hidden');
    const response=document.querySelector('.answer')?.textContent||'';
    if(!response.includes('Line 300')||document.querySelector('#followup')?.value!=='unfinished follow-up'){
      throw Error('Lost chat or follow-up draft');
    }
    const state=await call('state'),list=await call('recentList');
    if(!list.some(row=>row.text==='local-stream-benchmark'))throw Error('Lost session history');
    const next=await call('ask',{id:state.primary,question:'check-context',follow:true,token:'restore-1'});
    if(next!=='Context restored')throw Error('Lost API context');
    log('PASS restored chat, draft, history and API context');
    log('benchmark:done');
  }catch(e){log('FAIL '+e.message+' '+e.stack);}
  await call('quit');
})();
