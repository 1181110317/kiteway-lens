'use strict';
// Node is only a build-time tool. The released app is Rust + the system WebView2.
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
process.chdir(root);
const mode=process.argv[2]||'build';
if(process.platform!=='win32'||process.arch!=='x64')throw Error('Use a 64-bit Windows build environment.');
if(!['build','compile','start','smoke','bench'].includes(mode))throw Error('Unknown build mode');
const testing=mode==='smoke'||mode==='bench';
const run=(file,args,extra={})=>execFileSync(file,args,{stdio:'inherit',windowsHide:true,...extra});
const {version}=require('../package.json');
const flags=['--release','--locked'];
if(testing)flags.push('--features','smoke');
const artifacts=execFileSync('cargo',['build',...flags,'--message-format=json-render-diagnostics'],
  {encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','inherit'],maxBuffer:8e6})
  .trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
const buildDirs=artifacts.filter(row=>row.reason==='build-script-executed').map(row=>row.out_dir);
const meta=JSON.parse(execFileSync('cargo',['metadata','--locked','--format-version=1','--no-deps'],{encoding:'utf8'}));
const release=path.join(meta.target_directory,'release');
const files=buildDirs.map(dir=>path.join(dir,'x64','WebView2Loader.dll')).filter(f=>fs.existsSync(f));
const loader=path.join(release,'WebView2Loader.dll');
const binary=path.join(release,'kiteway-lens.exe');
const gnu=execFileSync('rustc',['-vV'],{encoding:'utf8'}).includes('pc-windows-gnu');
if(gnu){
  if(!files.length)throw Error('WebView2Loader.dll was not produced by webview2-com-sys');
  fs.copyFileSync(files[0],loader);
}
if(testing){
  run(process.execPath,['test/native.cjs',mode],{env:{...process.env,LENS_TEST_BINARY:binary}});
  return;
}
if(mode==='start'){run(binary,[],{windowsHide:false});return;}
const output=path.resolve(process.env.LENS_DIST_DIR||'dist',version);
const stage=path.join(output,'app');
fs.mkdirSync(stage,{recursive:true});
fs.copyFileSync(binary,path.join(stage,'Kiteway Lens.exe'));
if(gnu)fs.copyFileSync(loader,path.join(stage,'WebView2Loader.dll'));
const licenseFiles=['LICENSE','THIRD_PARTY_NOTICES.md','vendor/agent-logos/LICENSE','assets/markdown-it.LICENSE','assets/lucide-static.LICENSE'];
const resolved=JSON.parse(execFileSync('cargo',['metadata','--locked','--offline','--format-version=1','--filter-platform',gnu?'x86_64-pc-windows-gnu':'x86_64-pc-windows-msvc'],{encoding:'utf8',maxBuffer:12e6}));
const text=licenseFiles.map(f=>fs.readFileSync(f,'utf8'));
for(const p of resolved.packages.filter(p=>p.source)){
  const directory=path.dirname(p.manifest_path);
  const terms=fs.readdirSync(directory,{withFileTypes:true}).filter(f=>f.isFile()&&/^(license|copying|notice)([-.].+)?$/i.test(f.name)).map(f=>fs.readFileSync(path.join(directory,f.name),'utf8'));
  text.push([p.name+' '+p.version,p.repository,p.license,...terms].filter(Boolean).join('\n'));
}
fs.writeFileSync(path.join(stage,'Notices.txt'),text.join('\n\n-------------------------\n\n'));
console.log(path.join(stage,'Kiteway Lens.exe'));
if(mode==='compile')return;
const icons=buildDirs.map(dir=>path.join(dir,'lens.ico')).filter(f=>fs.existsSync(f));
if(!icons.length)throw Error('App icon missing');
const nsis=process.env.MAKENSIS||'makensis.exe';
for(const kind of ['Setup','Portable']){
  const dest=path.join(output,'Kiteway-Lens-'+version+'-x64-'+kind+'.exe');
  run(nsis,['/V2','/DVERSION='+version,'/DOUTFILE='+dest,'/DICON='+icons[0],'/DAPP='+stage,...(gnu?['/DLOADER']:[]),...(kind==='Portable'?['/DPORTABLE']:[]),'native/windows.nsi']);
  console.log(dest+'  '+Math.round(fs.statSync(dest).size/1024)+' KiB');
}
