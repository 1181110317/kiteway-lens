// Test build only. Synthetic toolbar input, no reading from another application.
(async()=>{
  const post=(cmd,data)=>window.ipc.postMessage(JSON.stringify({cmd,data}));
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const phase=async name=>{
    post('testLog','benchmark:'+name);
    await wait(10500);
  };
  try{
    await phase('home');
    await window.lens.call('hide');
    await phase('tray');
    await window.lens.call('patch',{enabled:true});
    await phase('enabled');
    window.__lensNative({event:'selection',data:{programName:'example.exe',text:'benchmark selection',serial:0}});
    await wait(1200);
    post('testToolbar','menu');
    await phase('menu');
    post('testToolbar','done');
    await window.lens.call('patch',{enabled:false});
    await phase('after');
    const id=await window.lens.call('saveApi',{name:'Benchmark',base:'http://127.0.0.1:49287/v1',
      protocol:'openai',model:'local-test',stream:true,key:'fixture-only'});
    post('show');
    window.__lensNative({event:'begin',data:{action:'direct',text:'local-stream-benchmark',ids:[id]}});
    await phase('stream');
    for(let i=0;i<100&&document.querySelector('.progress');i++)await wait(50);
    if(!document.querySelector('.answer:not(.progress)')?.textContent.includes('Line 300 · 本地流式回答。')){
      throw Error('Incomplete streaming answer');
    }
    post('testLog','benchmark:done');
  }catch(e){post('testLog','FAIL '+e.message);}
  await window.lens.call('quit');
})();
