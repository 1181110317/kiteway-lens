'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {normalize,toolbarBounds,toolbarShape,snapshot}=require('../core.cjs');
const {readBrowserRange,browserCopy}=require('../browser-range.cjs');
const {browserPrograms,isBrowser}=require('../scope.cjs');

test('browser allowlist follows scopes, exclusions and exact process names',()=>{
  assert.equal(snapshot(normalize()).copyMode,'off');
  assert.equal(snapshot(normalize({fallback:true})).copyMode,'scope');
  assert.equal(snapshot(normalize({browserFallback:true})).copyMode,'browser');
  assert(isBrowser('C:\\Apps\\CHROME.EXE'));
  assert(!isBrowser('helper-chrome.exe'));
  assert(!isBrowser('electron.exe'));
  assert.deepEqual(browserPrograms(normalize({scope:['office']})),[]);
  const list=browserPrograms(normalize({scope:['browser'],blocked:'chrome.exe'}));
  assert(!list.includes('chrome.exe'));assert(list.includes('msedge.exe'));
  assert.deepEqual(browserPrograms(normalize({scope:['custom'],scopeApps:'Brave.exe, Code.exe'})),['brave.exe']);
});
test('browser range output is bounded and stale child results are ignored',()=>{
  const a={x:-50,y:150},b={x:45,y:150},out=[];
  let calls=0,cb,stopped=0;
  const probe=(cfg={})=>readBrowserRange(a,b,normalize(cfg),data=>out.push(data),(exe,args,opts,done)=>{
    calls++;cb=done;
    assert.equal(opts.windowsHide,true);
    assert.deepEqual(args.slice(0,5),['-50','150','45','150','24000']);
    assert(!args.at(-1).includes('helper-chrome'));
    return {exitCode:null,kill:()=>{stopped++}};
  });
  probe({scope:['office']});assert.equal(calls,0);
  const stop=probe();stop();cb(null,'chrome.exe\nstale');assert.equal(stopped,1);
  probe({blocked:'chrome.exe'});cb(null,'chrome.exe\nexcluded');
  probe();cb(null,'helper-chrome.exe\ninvalid');probe();cb(null,'chrome.exe\n'+'a'.repeat(24001));
  probe();cb(new Error('timeout'),'chrome.exe\nignored');
  probe();cb(null,'Chrome.EXE\n  One\nTwo  ');
  assert.deepEqual(out,[{programName:'chrome.exe',text:'One\nTwo'}]);
});
test('opt-in browser copy resets the normal hook even when a read fails',()=>{
  const actions=[];
  const hook={constructor:{FilterMode:{INCLUDE_LIST:1},FineTunedListType:{INCLUDE_CLIPBOARD_DELAY_READ:1}},
    enableClipboard(){actions.push('on');return true;},disableClipboard(){actions.push('off');},
    setClipboardMode(k,list){actions.push(list);return k===1;},
    setFineTunedList(k,list){assert.deepEqual(list,['chrome.exe']);return k===1;},
    getCurrentSelection(){throw Error('unavailable');}
  };
  const cfg=normalize({enabled:true,browserFallback:true});
  browserCopy(hook,'code.exe',cfg);browserCopy(hook,'chrome.exe',{...cfg,blocked:'chrome.exe'});
  browserCopy(hook,'chrome.exe',{...cfg,browserFallback:false});
  assert.deepEqual(actions,[]);
  assert.throws(()=>browserCopy(hook,'chrome.exe',cfg),/unavailable/);
  assert.deepEqual(actions,[['chrome.exe'],'on','off',[]]);
});
test('browser rail leaves room for the translate bubble and clips the Windows surface',()=>{
  const screen={x:-1280,y:-200,width:1280,height:900},rail={w:420,h:44,railWidth:420,railHeight:44};
  const b=toolbarBounds({x:-680,y:320},screen,rail,false,true);
  assert.equal(b.y+b.height,296);
  const atTop=toolbarBounds({x:-1250,y:-182},screen,rail,false,true);
  assert.equal(atTop.y,-142);
  const shape=toolbarShape([{x:0,y:0,width:420,height:44},{x:125,y:50,width:295,height:210}]);
  const inside=(x,y)=>shape.some(b=>x>=b.x&&x<b.x+b.width&&y>=b.y&&y<b.y+b.height);
  for(let y=0;y<44;y++)assert(inside(150,y));
  assert(inside(145,90));assert(!inside(90,90));assert(!inside(0,0));assert(!inside(145,47));
  assert.deepEqual(toolbarShape([{x:0,y:0,width:400,height:Infinity}]),[]);
});
