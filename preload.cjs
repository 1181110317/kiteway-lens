'use strict';
const {contextBridge,ipcRenderer}=require('electron');
let notify,revision=-1;
function deliver(kind,data){
  if(kind==='state'){
    if(data.revision<=revision)return;
    revision=data.revision;
  }
  notify?.(kind,data);
}
ipcRenderer.on('lens:event',(_,kind,data)=>deliver(kind,data));
contextBridge.exposeInMainWorld('lens',{
  async call(name,data) {
    const response=await ipcRenderer.invoke('lens:call',name,data);
    if(!response.ok) throw new Error(response.message);
    if(response.state)deliver('state',response.state);
    return response.result;
  },
  listen(handler) { notify=handler; },
});
