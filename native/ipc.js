const panel=location.pathname==='/ui/panel.html';
let serial=0,listener,handler,resumeUI;
const pending=new Map(), events=new Map();
function post(cmd,data,key=0){window.ipc.postMessage(JSON.stringify({cmd,data,key}));}
function native(cmd,data){
  return new Promise((resolve,reject)=>{
    const key=++serial;pending.set(key,{resolve,reject});post(cmd,data,key);
  });
}
function on(name,fn){events.set(name,fn);}
function deliver(name,data){return listener?.(name,data);}
window.__lensNative=({key,event,data,error})=>{
  if(key){
    const item=pending.get(key);if(!item)return;
    pending.delete(key);
    if(error)item.reject(new Error(error));else item.resolve(data);
    return;
  }
  if(events.has(event))events.get(event)(data);else deliver(event,data);
};
window.lens=Object.freeze({
  call:(name,data)=>handler?handler(name,data):native(name,data),
  listen:fn=>{listener=fn;},
  resume:()=>{const state=resumeUI;resumeUI=null;return state;},
  mounted:()=>post('ready')
});
document.addEventListener('mousedown',e=>{
  if(e.button===0&&e.target.closest('header')&&!e.target.closest('button,select,label,input,textarea,a')){
    e.preventDefault();post('drag');
  }
});
document.addEventListener('keydown',e=>{
  if(e.key==='F5'||e.ctrlKey&&['r','p','f','o','s','u'].includes(e.key.toLowerCase()))e.preventDefault();
  if(!panel&&e.key==='Escape')post('dismiss');
},true);
document.addEventListener('contextmenu',e=>{if(!e.target.closest('textarea,input'))e.preventDefault();});
if(panel){
  // Handle edge resizing for the frameless WebView2 window.
  document.addEventListener('pointerdown',e=>{
    if(e.button!==0||e.target.closest('button,input,textarea,select'))return;
    const x=e.clientX<5?-1:e.clientX>innerWidth-6?1:0;
    const y=e.clientY<5?-1:e.clientY>innerHeight-6?1:0;
    if(x||y){e.preventDefault();post('resize',[x,y]);}
  },true);
}
