'use strict';
// Build the static views, the shared API codecs and the agent protocol adapters.
// A packaged binary never launches a Node.js server or an Electron runtime.
const fs=require('node:fs'),path=require('node:path');
const out=process.argv[2];
require('node:child_process').execFileSync(process.execPath,['scripts.cjs','assets'],{stdio:'inherit'});
const version=JSON.parse(fs.readFileSync('package.json')).version;
if(version!==process.env.CARGO_PKG_VERSION)throw Error('package.json and Cargo.toml versions differ');
const modules=['core.cjs','scope.cjs','recent.cjs','store.cjs','api.cjs','kiteway/agents.cjs',
  'kiteway/bridge.cjs','web-submit.cjs','web-account.cjs','web-links.cjs',
  'ui/protocols.js','ui/reasoning.js','ui/locale.js','ui/actions.js'];
const wrapped=modules.map(file=>{
  const text=fs.readFileSync(file,'utf8');
  return 'factories['+JSON.stringify(file)+']=function(module,require){\n'+text+'\n};';
});
function read(name){return fs.readFileSync('native/'+name+'.js','utf8');}
const code=['(()=>{','"use strict";',read('ipc'),
  process.env.CARGO_FEATURE_SMOKE?'window.__testToolbar=operation=>native("testToolbar",operation);':'',
  'if(!panel)return;', 'const version='+JSON.stringify(version)+';',read('adapters'),...wrapped,
  read('services'),read('web'),read('app'), '})();'].join('\n');
new Function(code);
fs.writeFileSync(path.join(out,'lens.js'),code);
// The floating controls only need the IPC shim. Don't parse the panel's
// API clients, storage and agent adapters in two additional renderers.
fs.writeFileSync(path.join(out,'controls.js'),['(()=>{','"use strict";',read('ipc'),'})();'].join('\n'));
const table=[];
function add(url,file){
  const mime={js:'text/javascript',css:'text/css',svg:'image/svg+xml',html:'text/html',png:'image/png'}[url.split('.').pop()];
  if(!mime)throw Error(url);
  table.push(JSON.stringify('/'+url)+'=>Some(("'+mime+'",include_bytes!('+JSON.stringify(path.resolve(file))+'))),');
}
for(const f of fs.readdirSync('ui')){
  if(f.endsWith('.html')){
    const entry=f==='panel.html'?'lens.js':'controls.js';
    const html=fs.readFileSync('ui/'+f,'utf8').replace('<script src="../assets/icons.js">',
      '<script src="../'+entry+'"></script>\n  <script src="../assets/icons.js">');
    fs.writeFileSync(path.join(out,f),html);
    add('ui/'+f,path.join(out,f));
  }else if(/\.(css|js)$/.test(f))add('ui/'+f,'ui/'+f);
}
for(const name of ['icons.js','markdown-it.min.js',...fs.readdirSync('vendor/agent-logos').filter(n=>n.endsWith('.svg'))]){
  add('assets/'+name,'assets/'+name);
}
for(const entry of ['lens.js','controls.js'])add(entry,path.join(out,entry));
add('lens.svg','lens.svg');
const {Resvg}=require('@resvg/resvg-js');
const svg=fs.readFileSync('lens.svg');
const rendered=new Resvg(svg,{fitTo:{mode:'width',value:32}}).render();
const dib=Buffer.alloc(40+32*32*4+32*4);
dib.writeUInt32LE(40,0);dib.writeInt32LE(32,4);dib.writeInt32LE(64,8);
dib.writeUInt16LE(1,12);dib.writeUInt16LE(32,14);
const rgba=rendered.pixels;
for(let y=0;y<32;y++)for(let x=0;x<32;x++){
  const i=4*(32*y+x),j=40+4*(32*(31-y)+x);
  dib[j]=rgba[i+2];dib[j+1]=rgba[i+1];dib[j+2]=rgba[i];dib[j+3]=rgba[i+3];
}
const png=dib;
const head=Buffer.from([0,0,1,0,1,0,32,32,0,0,1,0,32,0,0,0,0,0,22,0,0,0]);
head.writeUInt32LE(png.length,14);
fs.writeFileSync(path.join(out,'lens.ico'),Buffer.concat([head,png]));
fs.writeFileSync(path.join(out,'resources.rs'),
  "fn resource(path:&str)->Option<(&'static str,&'static [u8])>{match path{\n"+table.join('\n')+"_=>None}}\n");
