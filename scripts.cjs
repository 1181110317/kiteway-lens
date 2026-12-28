'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Resvg } = require('@resvg/resvg-js');
const electron = require('electron');
const cmd = process.argv[2];
process.chdir(__dirname);
const dst = path.join(__dirname, 'assets');
fs.mkdirSync(dst, {recursive: true});
if(process.platform==='win32'){
  const base=path.join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319');
  const refs=['UIAutomationClient','UIAutomationTypes','WindowsBase']
    .map(name=>'/reference:'+path.join(base,'WPF',name+'.dll'));
  const compile=spawnSync(path.join(base,'csc.exe'),['/nologo','/optimize+','/target:exe',
    '/out:'+path.join(dst,'BrowserRange.exe'),...refs,path.resolve('windows','BrowserRange.cs')],{stdio:'inherit',windowsHide:true});
  if(compile.error)throw compile.error;
  if(compile.status!==0)process.exit(1);
}
const vendor = 'vendor';
for (const file of ['openai.svg', 'deepseek-color.svg', 'gemini-color.svg', 'claude-color.svg', 'kimi-color.svg', 'qwen-color.svg','opencode.svg', 'LICENSE']) {
  fs.copyFileSync(vendor+'/agent-logos/'+file, 'assets/'+file);
}
fs.copyFileSync('node_modules/markdown-it/dist/browser/markdown-it.umd.min.js','assets/markdown-it.min.js');
fs.copyFileSync('node_modules/markdown-it/LICENSE','assets/markdown-it.LICENSE');
for (const pkg of ['selection-hook','node-gyp-build','lucide-static']) {
  fs.copyFileSync('node_modules/'+pkg+'/LICENSE', 'assets/'+pkg+'.LICENSE');
}
const icons = require('lucide-static/icon-nodes.json');
const used = `languages message-circle-question-mark text-align-start sparkles list-checks pen-line copy check check-check
ellipsis settings-2 settings pin pin-off x arrow-up-right arrow-right arrow-left arrow-up arrow-down
plus minus chevron-down chevron-up chevron-right columns-2 external-link square trash rotate-ccw
clipboard-paste clipboard-check clipboard-copy monitor sun moon palette mouse-pointer-2 globe
book-open keyboard power maximize-2 minimize-2 panels-top-left circle-question-mark key-round lock-keyhole
shield-check laptop cloud circle-check server zap plug plug-zap cable refresh-cw
pencil message-square-text circle-exclamation-point loader-circle toggle-right scan-text a-large-small star
file-text info circle-dashed pause play contrast swatch-book scroll-text send-horizontal
message-circle code-xml bell-off circle-plus eye eye-off corner-down-left wand-sparkles radio bot terminal search
quote text-quote sliders-horizontal arrow-left-right chevrons-up-down layers-2 cpu box app-window clock-3 rotate-ccw-clock notebook-pen
square-dashed-mouse-pointer mouse-pointer-click type link-2 paintbrush panel-left grip-vertical expand shrink circle-user-round user-round log-in log-out badge-check`.split(/\s+/);
const glyphs = {};
for (const key of used) {
  if (!icons[key]) throw new Error('Missing icon '+key);
  glyphs[key] = icons[key].map(([tag, attrs]) => '<'+tag+' '+Object.entries(attrs)
    .map(([name,value]) => name+'="'+value+'"').join(' ')+'/>').join('');
}
fs.writeFileSync('assets/icons.js', 'const glyphs = '+JSON.stringify(glyphs)+';\n');
const logo = fs.readFileSync('lens.svg');
for (const width of [32,512]) {
  fs.writeFileSync('assets/icon'+width+'.png', new Resvg(logo, {fitTo:{mode:'width',value:width}}).render().asPng());
}
if (cmd === 'build') {
  const { build } = require('electron-builder');
  build({publish:'never', config:{
    appId:'com.kiteway.lens', electronVersion:require('electron/package.json').version,
    electronDist:path.dirname(electron), npmRebuild:false,
    directories:{output:path.resolve(process.env.LENS_DIST_DIR||'dist')},
    files:['main.cjs','preload.cjs','core.cjs','scope.cjs','drag.cjs','browser-range.cjs','store.cjs','recent.cjs','api.cjs','kiteway/**/*','web.cjs','web-submit.cjs','web-account.cjs','web-links.cjs','site-icon.cjs','lens.svg','assets/**/*','ui/**/*','package.json',
      '!node_modules/selection-hook/{docs,examples,src}/**/*','!node_modules/selection-hook/CLAUDE.md',
      '!node_modules/node-addon-api/**/*'],
    extraResources:['LICENSE','THIRD_PARTY_NOTICES.md'],
    asarUnpack:['**/*.node','assets/BrowserRange.exe'],
    icon:'assets/icon512.png',
    win:{target:['nsis','portable'],signExecutable:false,artifactName:'Kiteway-Lens-${version}-${arch}-Setup.${ext}'},
    portable:{artifactName:'Kiteway-Lens-${version}-${arch}-Portable.${ext}'},
    nsis:{oneClick:false,allowToChangeInstallationDirectory:true,perMachine:false,deleteAppDataOnUninstall:false},
    mac:{target:'dmg',category:'public.app-category.productivity'},
    linux:{target:'AppImage',category:'Utility'},
  }}).catch(error=>{ console.error(error); process.exitCode=1; });
} else if (['start','test','stability','layout','toolbar','sessions'].includes(cmd)) {
  const env = {...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  const entry={start:'.',test:'test/desktop.cjs',stability:'test/stability.cjs',layout:'test/layout.cjs',toolbar:'test/toolbar.cjs',sessions:'test/sessions.cjs'}[cmd];
  if(cmd==='sessions')env.LENS_TEST_SESSION_DIR=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'lens-threads-'));
  for(const stage of cmd==='sessions'?['initial','reopen']:['']){
    if(stage)env.LENS_TEST_SESSION_STAGE=stage;
    const child = spawnSync(electron,[entry],{stdio:'inherit',env,windowsHide:cmd!=='start'});
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
    if(process.exitCode)break;
  }
}
