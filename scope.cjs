'use strict';

// Match application identities reported by selection-hook, never window titles or URLs.
const groups=[
  ['browser','浏览器','globe','Chrome、Edge、Firefox',
    'chrome|google chrome|google chrome canary|google-chrome|google-chrome-stable|chromium|chromium-browser|msedge|microsoft edge|microsoft-edge|microsoft-edge-stable|firefox|firefox-esr|waterfox|librewolf|safari|safari technology preview|brave|brave browser|brave-browser|arc|zen|zen browser|opera|opera gx|vivaldi|iexplore|360se|360chrome|360chromex|qqbrowser|sogouexplorer|maxthon|ucbrowser|quark|夸克|yandex browser|com.google.chrome|com.apple.safari|org.mozilla.firefox|com.microsoft.edgemac'],
  ['office','办公文档','file-text','Word、Excel、WPS',
    'winword|excel|powerpnt|onenote|wps|et|wpp|wps office|microsoft word|microsoft excel|microsoft powerpoint|microsoft onenote|pages|numbers|keynote|libreoffice|soffice|soffice.bin|libreoffice-writer|libreoffice-calc|libreoffice-impress|onlyoffice|desktopeditors|com.microsoft.word|com.microsoft.excel|com.microsoft.powerpoint'],
  ['pdf','PDF 阅读器','book-open','Acrobat、福昕、WPS PDF',
    'acrobat|acrord32|adobe acrobat|adobe acrobat reader|adobe acrobat reader dc|foxitreader|foxitpdfreader|foxitpdfeditor|foxit pdf reader|foxitphantompdf|wpspdf|sumatrapdf|pdfxedit|pdfelement|pdf expert|preview|预览|skim|okular|evince|zathura|papers|com.apple.preview'],
  ['chat','聊天与协作','message-circle','微信、QQ、飞书、钉钉',
    'wechat|weixin|微信|wxwork|wecom|企业微信|qq|qqnt|tim|feishu|飞书|lark|dingtalk|钉钉|dingtalkapp|slack|teams|ms-teams|microsoft teams|discord|telegram|whatsapp|messages|信息|com.tencent.xinwechat|com.tencent.qq'],
  ['notes','笔记与文本','pen-line','记事本、Notion、Obsidian',
    'notepad|notepad++|notepads|notepad3|wordpad|textedit|文本编辑|notes|备忘录|notion|obsidian|typora|evernote|印象笔记|youdaonote|siyuan|思源笔记|logseq|joplin|bear|marktext|gedit|kate|com.apple.textedit|com.apple.notes'],
  ['dev','开发工具','code-xml','VS Code、Cursor、IDEA',
    'code|code - insiders|code-insiders|visual studio code|vscodium|codium|cursor|windsurf|trae|trae-cn|zed|sublime_text|sublime text|devenv|idea64|idea|intellij idea|pycharm64|pycharm|webstorm64|webstorm|goland64|goland|clion64|clion|rider64|rider|studio64|android studio|xcode|eclipse|vim|nvim|gvim|emacs|com.microsoft.vscode'],
].map(([id,name,icon,hint,apps])=>({id,name,icon,hint,apps:apps.split('|')}));
const scopeChoices=groups.map(({apps,...label})=>label);
const keys=[...groups.map(g=>g.id),'custom'];
function baseName(raw){
  if(typeof raw!=='string')return '';
  return raw.trim().replace(/^"|"$/g,'').split(/[\\/]/).pop().trim();
}
const programKey=name=>baseName(name).toLowerCase().replace(/\.(exe|app)$/,'');
const browsers=new Set(groups.find(g=>g.id==='browser').apps);
const isBrowser=name=>browsers.has(programKey(name));
const browserPrograms=cfg=>[...browsers].map(name=>name+'.exe').filter(name=>inScope(name,cfg));
function programNames(raw){
  const names=new Map();
  for(const value of raw.split(/[\r\n,，;；]/)){
    const name=baseName(value),key=programKey(name);
    if(key && !names.has(key))names.set(key,name);
  }
  return [...names.values()];
}
function normalizeScope(raw){
  if(!Array.isArray(raw)||raw.includes('all'))return ['all'];
  const selected=keys.filter(id=>raw.includes(id));
  return selected.length?selected:['all'];
}
function excluded(cfg){
  return ['1password','bitwarden','keepass','keepassxc','lastpass','dashlane','enpass','kiteway lens','kiteway-lens','com.kiteway.lens',
    ...programNames(cfg.blocked).map(programKey)];
}
function scopeFilter(cfg){
  const blocked=new Set(excluded(cfg));
  if(cfg.scope.includes('all'))return {include:false,names:blocked};
  const names=new Set(groups.filter(g=>cfg.scope.includes(g.id)).flatMap(g=>g.apps));
  if(cfg.scope.includes('custom'))for(const name of programNames(cfg.scopeApps))names.add(programKey(name));
  for(const name of blocked)names.delete(name);
  return {include:true,names};
}
function inScope(programName,cfg){
  const {include,names}=scopeFilter(cfg);
  // Native filters use substring matching. Check the full program name again
  // so an embedded WebView or similarly named helper cannot trigger the bar.
  return names.has(programKey(programName))===include;
}
function nativeFilter(cfg,platform=process.platform){
  const {include,names}=scopeFilter(cfg);
  const list=platform==='win32' && include?[...names].map(n=>n+'.exe'):[...names];
  return {include,list};
}
module.exports={scopeChoices,programNames,normalizeScope,excluded,inScope,nativeFilter,isBrowser,browserPrograms};
