'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {dragReader}=require('../drag.cjs');
const {normalize,selectText}=require('../core.cjs');

function setup(overrides={},extra={}){
  const cfg=normalize({enabled:true,...overrides}),timers=new Map(),offered=[],reads=[];
  let point={x:280,y:260},live=true,time=0;
  const sample={text:'浏览器选区',programName:'chrome.exe',mousePosEnd:{x:420,y:390}};
  const reader=dragReader({
    config:()=>cfg,cursor:()=>point,active:()=>live,now:()=>time,
    read:()=>{reads.push(1);return sample;},
    offer:(data,p)=>{const selected=selectText(data,cfg);if(selected)offered.push({selected,p});},
    schedule:(fn,ms)=>{timers.set(fn,ms);return fn;},unschedule:fn=>timers.delete(fn),...extra
  });
  const down=(x=24,y=390,button=0)=>reader.down({x,y,button});
  const up=(x=420,y=390,button=0)=>reader.up({x,y,button});
  const drag=()=>{down();up();};
  const run=(ms=180)=>{time+=ms;for(const [fn,delay] of [...timers]){assert.equal(delay,ms);timers.delete(fn);fn();}};
  return {reader,sample,cfg,drag,down,up,run,offered,reads,stop:()=>{live=false;},move:(x,y)=>{point={x,y};}};
}
test('browser drag: a slightly late accessibility tree has one retry at the original DIP point, no duplicate popup',()=>{
  for(const programName of ['chrome.exe','msedge.EXE','C:\\apps\\Firefox.exe']){
    const s=setup();
    s.sample.programName=programName;
    s.drag();s.move(312,234);s.run();
    assert.deepEqual(s.offered,[{selected:s.sample.text,p:{x:280,y:260}}]);
    s.reader.selected(s.sample);s.run();
    assert.equal(s.offered.length,1);
    s.drag();s.reader.selected(s.sample);s.run();
    assert.equal(s.offered.length,2);assert.equal(s.reads.length,1);
  }
});
test('browser drag: a successful first event or an interrupted gesture never triggers a second read',()=>{
  const a=setup();a.drag();a.reader.selected(a.sample);a.run();assert.equal(a.reads.length,0);assert.equal(a.offered.length,1);
  for(const interrupt of [s=>s.down(),s=>s.reader.cancel(),s=>s.stop(),s=>s.move(800,800),
    s=>s.cfg.enabled=false,s=>s.cfg.fallback=true]){
    const s=setup();s.drag();interrupt(s);s.run();
    assert.equal(s.reads.length,0);assert.equal(s.offered.length,0);
  }
  const b=setup();
  b.drag();b.drag();b.drag();b.run();
  assert.equal(b.offered.length,1);assert.equal(b.reads.length,1);
});
test('embedded Chromium drags respect the host process and each user scope',()=>{
  for(const [cfg,visible] of [[{},true],[{scope:['browser']},false],[{scope:['custom'],scopeApps:'electron.exe'},true],
    [{scope:['all'],blocked:'electron.exe'},false]]){
    const s=setup(cfg);s.sample.programName='electron.exe';s.drag();s.run();
    assert.equal(s.offered.length,Number(visible));
  }
});
test('browser drag: no repeated copy, click, denied program, short or stale selection',()=>{
  for(const cfg of [{enabled:false},{fallback:true}]){
    const s=setup(cfg);s.drag();s.run();assert.equal(s.reads.length,0);
  }
  const a=setup();a.down();a.up(26);a.run();a.down(24,390,2);a.up();a.run();
  assert.equal(a.reads.length,0);
  for(const overrides of [{blocked:'Chrome'},{scope:['office']},{min:10},{scope:['custom'],scopeApps:'msedge.exe'}]){
    const s=setup(overrides);s.drag();s.run();assert.equal(s.offered.length,0);
  }
  for(const programName of ['bitwarden.exe','Kiteway Lens.exe','']){
    const s=setup();s.sample.programName=programName;s.drag();s.run();assert.equal(s.offered.length,0);
  }
});
test('cold renderer: empty first read, available at 850 ms, no continuous polling',()=>{
  const a=setup();a.sample.text='';a.drag();a.run();
  assert.equal(a.reads.length,1);assert.equal(a.offered.length,0);
  a.sample.text='新网页中的选区';a.run(670);
  assert.equal(a.reads.length,2);assert.equal(a.offered.length,1);
  a.reader.selected(a.sample);a.run(1200);assert.equal(a.offered.length,1);
  const b=setup();b.sample.text='';b.drag();b.run();b.run(670);b.run(900);
  assert.equal(b.reads.length,2);assert.equal(b.offered.length,0);
});
test('cold retry cancels on interruption, regular result, motion, pause, or compatibility mode',()=>{
  for(const cancel of [s=>s.reader.cancel(),s=>s.move(28,12),s=>s.stop(),s=>s.cfg.fallback=true,
    s=>s.cfg.enabled=false,s=>s.down()]){
    const s=setup();s.sample.text='';s.drag();s.run();
    s.sample.text='旧选区';cancel(s);s.run(670);
    assert.equal(s.reads.length,1);assert.equal(s.offered.length,0);
  }
  const s=setup();s.sample.text='';s.drag();s.run();
  s.sample.text='新选区';s.reader.selected(s.sample);s.run(670);
  assert.equal(s.reads.length,1);assert.equal(s.offered.length,1);
});
test('point reader handles a missed drag once and cannot reopen an interrupted selection',()=>{
  for(const interrupt of [null,s=>s.reader.cancel(),s=>s.drag(),s=>s.cfg.blocked='chrome.exe',s=>s.move(890,990)]){
    let done,stops=0;
    const s=setup({},{
      read:()=>null,readBrowser:(from,to,cfg,callback)=>{
        assert.equal(from.x,24);assert.equal(to.x,420);done=callback;
        return ()=>{stops++};
      }
    });
    s.drag();s.run();interrupt?.(s);
    done(s.sample);done(s.sample);
    assert.equal(s.offered.length,interrupt?0:1);
    assert.equal(stops,1);
  }
});
test('browser compatibility needs opt-in, a confirmed browser and two empty reads',()=>{
  for(const enabled of [false,true])for(const known of [false,true])for(const late of [false,true]){
    let copied=0;
    const s=setup({browserFallback:enabled},{
      readBrowser:(from,to,cfg,done)=>{if(known)done({programName:'chrome.exe',text:''});},
      copyBrowser:()=>{copied++;return {...s.sample,text:'已获得选区'};}
    });
    s.sample.text='';s.drag();s.run();
    assert.equal(copied,0);
    if(late)s.sample.text='原生选区';
    s.run(670);
    assert.equal(copied,Number(enabled&&known&&!late));
    assert.equal(s.offered.length,Number(late||enabled&&known));
  }
});
