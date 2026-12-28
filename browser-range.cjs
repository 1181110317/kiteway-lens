'use strict';
const {execFile}=require('node:child_process');
const path=require('node:path');
const {browserPrograms}=require('./scope.cjs');
const {maxSelection}=require('./core.cjs');

// Start only after a missed drag. No long-lived service, shell or text on
// the command line. Scope is checked before UIA and again on receipt.
function readBrowserRange(from,end,cfg,done,run=execFile){
  const allowed=browserPrograms(cfg);
  const coords=[from.x,from.y,end.x,end.y];
  if(!allowed.length||!coords.every(Number.isSafeInteger))return;
  const root=__dirname.replace(/([\\/])app\.asar$/,'$1app.asar.unpacked');
  const file=path.join(root,'assets','BrowserRange.exe');
  let cancelled=false;
  const child=run(file,[...coords.map(String),String(maxSelection),allowed.join('|')],
    {windowsHide:true,encoding:'utf8',timeout:1000,maxBuffer:128*1024},(err,out)=>{
      if(err||cancelled||!out)return;
      const split=out.indexOf('\n');
      if(split<1)return;
      const programName=out.slice(0,split).toLowerCase(),text=out.slice(split+1).trim();
      if(allowed.includes(programName)&&text.length<=maxSelection)done({programName,text});
    });
  return ()=>{cancelled=true;if(child.exitCode===null&&!child.killed)child.kill();};
}
// Opt-in only. The automatic hook and its read-only retries never have
// clipboard access. For this one synchronous query, bind the native copy
// filter to the exact browser observed by the point reader. The delay list
// makes the Windows hook use just Ctrl+C, skipping its Ctrl+Insert attempt.
function browserCopy(instance,programName,cfg){
  if(!cfg.enabled||cfg.fallback||!cfg.browserFallback||!browserPrograms(cfg).includes(programName))return;
  const {FilterMode,FineTunedListType}=instance.constructor;
  if(!instance.setClipboardMode(FilterMode.INCLUDE_LIST,[programName])||
     !instance.setFineTunedList(FineTunedListType.INCLUDE_CLIPBOARD_DELAY_READ,[programName]))return;
  try{
    if(!instance.enableClipboard())return;
    const data=instance.getCurrentSelection();
    if(data?.programName?.toLowerCase()===programName)return data;
  }finally{
    instance.disableClipboard();
    instance.setClipboardMode(FilterMode.INCLUDE_LIST,[]);
  }
}
module.exports={readBrowserRange,browserCopy};
