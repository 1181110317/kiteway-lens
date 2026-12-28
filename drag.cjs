'use strict';
const {inScope}=require('./scope.cjs');

// Chromium (including embedded pages) can publish the range after button-up.
// Use the configured app scope, so an embedded page works in "all" without
// classifying the host program as a browser in browser-only mode.
// Follow one drag, never poll the desktop. The browser reader is only used
// when the normal focused-element query failed to obtain a selection.
function dragReader({config,cursor,read,readBrowser,copyBrowser,offer,active,schedule=setTimeout,unschedule=clearTimeout,now=Date.now}){
  let start,pending,last;
  function cancel(){
    if(pending){
      unschedule(pending.timer);
      pending.stopReader?.();
    }
    pending=null;start=null;
  }
  function down(e){
    cancel();last=null;
    if(e.button===0&&active())start={x:e.x,y:e.y,time:now()};
  }
  function up(e){
    const from=start;
    start=null;
    if(!from||e.button!==0||!active()||now()-from.time>15000||Math.hypot(e.x-from.x,e.y-from.y)<5)return;
    const cfg=config();
    if(cfg.fallback||!cfg.enabled)return;
    const end={x:e.x,y:e.y},point=cursor();
    const job=pending={point,end,released:now()};
    // On a new Chromium renderer the first accessibility query may only
    // initialize its provider. Schedule at most one extra check for that case.
    function valid(){
      if(pending!==job)return false;
      const at=cursor(),prefs=config();
      if(active()&&prefs.enabled&&!prefs.fallback&&now()-job.released<=1500&&
         Math.hypot(point.x-at.x,point.y-at.y)<=80)return true;
      cancel();return false;
    }
    function finish(data){
      if(!valid())return;
      cancel();
      if(!data?.text?.trim()||!data.programName||!inScope(data.programName,config()))return;
      last={...end,time:now()};
      offer(data,point);
    }
    function checkRange(final){
      if(!valid())return;
      let data;
      try{data=read();}catch{data=null;}
      if(!valid())return;
      if(!data?.text?.trim()&&!final){
        const elapsed=now()-job.released;
        job.timer=schedule(()=>checkRange(true),Math.max(180,850-elapsed));
        try{
          job.stopReader=readBrowser?.(from,end,config(),result=>{
            if(!valid())return;
            if(result.text)finish(result);
            else job.browser=result.programName;
          });
        }catch{/* Normal retry remains scheduled. */}
        return;
      }
      if(final&&!data?.text?.trim()&&job.browser&&config().browserFallback){
        try{data=copyBrowser?.(job.browser,config());}catch{data=null;}
      }
      finish(data);
    }
    job.timer=schedule(()=>checkRange(false),180);
  }
  function selected(data){
    const end=data?.mousePosEnd,point=pending?.point;
    cancel();
    // A late native result for this drag must not reopen a dismissed bar.
    if(last&&now()-last.time<1500&&last.x===end?.x&&last.y===end?.y){last=null;return;}
    last=null;
    if(active())offer(data,point);
  }
  return {down,up,selected,cancel};
}
module.exports={dragReader};
