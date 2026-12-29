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
const table=[];
function add(url,file){
  const mime={js:'text/javascript',css:'text/css',svg:'image/svg+xml',html:'text/html',png:'image/png'}[url.split('.').pop()];
  if(!mime)throw Error(url);
  table.push(JSON.stringify('/'+url)+'=>Some(("'+mime+'",include_bytes!('+JSON.stringify(path.resolve(file))+'))),');
}
for(const f of fs.readdirSync('ui')){
  if(/^(bar|menu)\./.test(f))continue;
  if(f.endsWith('.html')){
    const entry='lens.js';
    const html=fs.readFileSync('ui/'+f,'utf8').replace('<script src="../assets/icons.js">',
      '<script src="../'+entry+'"></script>\n  <script src="../assets/icons.js">');
    fs.writeFileSync(path.join(out,f),html);
    add('ui/'+f,path.join(out,f));
  }else if(/\.(css|js)$/.test(f))add('ui/'+f,'ui/'+f);
}
for(const name of ['icons.js','markdown-it.min.js',...fs.readdirSync('vendor/agent-logos').filter(n=>n.endsWith('.svg'))]){
  add('assets/'+name,'assets/'+name);
}
add('lens.js',path.join(out,'lens.js'));
add('lens.svg','lens.svg');
const {Resvg}=require('@resvg/resvg-js');
// The native toolbar uses antialiased premultiplied BGRA sprites. Keep the
// artwork shared with the main panel and tint monochrome glyphs at paint time.
const glyphs=JSON.parse(fs.readFileSync('assets/icons.js','utf8').trim().slice('const glyphs = '.length,-1));
const sprites=[];
function sprite(name,svg,mask){
  const picture=new Resvg(svg,{fitTo:{mode:'width',value:32}}).render();
  const {width,height,pixels}=picture,buffer=Buffer.alloc(1024*(mask?1:4));
  for(let y=0;y<32;y++)for(let x=0;x<32;x++){
    const i=(Math.floor(y*height/32)*width+x)*4,j=y*32+x,a=pixels[i+3];
    if(mask){buffer[j]=a;continue;}
    for(let k=0;k<3;k++)buffer[j*4+k]=Math.round(pixels[i+2-k]*a/255);
    buffer[j*4+3]=a;
  }
  const file=path.resolve(out,name+'.pixel');
  fs.writeFileSync(file,buffer);
  sprites.push(JSON.stringify(name)+'=>include_bytes!('+JSON.stringify(file)+'),');
}
for(const name of ['languages','message-circle-question-mark','text-align-start','book-open','pen-line','list-checks',
  'send-horizontal','wand-sparkles','columns-2','copy','settings-2','chevron-down','chevron-up','x','star','check',
  'ellipsis','globe','bot','plug-zap','arrow-left-right','plus','zap']){
  if(!glyphs[name])throw Error('Missing toolbar icon '+name);
  sprite(name,'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+glyphs[name]+'</svg>',true);
}
for(const name of ['openai','kimi-color','gemini-color','claude-color','deepseek-color','qwen-color','opencode']){
  sprite(name,fs.readFileSync('assets/'+name+'.svg'),name==='openai');
}
sprite('yuanbao','<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#08b382" d="M3 5q0-2 3-2h12q3 0 3 3v10q0 3-3 3H11l-5 3v-3Q3 19 3 16Z"/><path d="M7 8.5h10m-9 6 3-3 2 2 3-3" stroke="white" stroke-linecap="round" stroke-width="2" fill="none"/></svg>',false);
sprite('lens',fs.readFileSync('lens.svg'),false);
fs.writeFileSync(path.join(out,'sprites.rs'),'fn sprite(name:&str)->&\'static [u8]{match name{\n'+sprites.join('\n')+'_=>&[]}}\n');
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
