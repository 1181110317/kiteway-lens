'use strict';
// Interactive browser selection smoke test. Start the packaged Lens first,
// then open this fixture with Electron. No preload, network or model calls.
const {app,BrowserWindow,screen}=require('electron');
const {execFile}=require('node:child_process');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'lens-drag-')));
app.whenReady().then(async()=>{
  const win=new BrowserWindow({width:840,height:560,autoHideMenuBar:true,
    webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.removeMenu();
  await win.loadFile(path.join(__dirname,'browser-text.html'));
  if(process.argv.includes('--verify-range')&&process.platform==='win32'){
    // Only the fixture has this test observer. Check the native reader against
    // the actual text of a mouse selection without writing the text to disk.
    const gesture=await win.webContents.executeJavaScript(`new Promise(done=>{
      document.addEventListener('mousedown',e=>{
        document.addEventListener('mouseup',up=>{
          const text=String(getSelection()).trim();
          if(text)done({coords:[e.screenX,e.screenY,up.screenX,up.screenY],text});
        },{once:true});
      });
    })`);
    const [x,y,u,v]=gesture.coords;
    const from=screen.dipToScreenPoint({x,y}),to=screen.dipToScreenPoint({x:u,y:v});
    const file=path.join(__dirname,'../assets/BrowserRange.exe');
    const args=[from.x,from.y,to.x,to.y,24000,'electron.exe'].map(String);
    setTimeout(()=>{
      if(win.isDestroyed()||!win.isFocused())return;
      execFile(file,args,{windowsHide:true,timeout:1500},(err,out)=>{
        const ok=!err&&out==='electron.exe\n'+gesture.text;
        if(!win.isDestroyed())win.setTitle('拾句 · 浏览器划词测试页 · '+(ok?'选区一致':'未匹配'));
      });
    },220);
  }
});
app.on('window-all-closed',()=>app.quit());
