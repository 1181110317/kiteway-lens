'use strict';
// Local-only copy of Kiteway src/lib/agents.ts (windowsArgInner, localInvocation,
// killTree) and cli-model-catalog.ts. No Kiteway server, account or data files.
const {spawn,execFile}=require('node:child_process');
const crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const IS_WIN=process.platform==='win32';

function windowsArgInner(value) {
  const s = String(value == null ? '' : value);
  let out = '';
  let slashes = 0;
  for (const ch of s) {
    if (ch === '\\') { slashes++; continue; }
    if (ch === '"') {
      out += '\\'.repeat(slashes * 2 + 1) + '"';
      slashes = 0;
      continue;
    }
    out += '\\'.repeat(slashes) + ch;
    slashes = 0;
  }
  return out + '\\'.repeat(slashes * 2);
}

function localInvocation(bin, args = [], env = process.env) {
  if (!IS_WIN || !/\.(cmd|bat)$/i.test(bin)) return { bin, args, shell:false, env };
  const childEnv = { ...(env || process.env) };
  const prefix = '__LENS_ARG_' + process.pid + '_' + crypto.randomBytes(5).toString('hex').toUpperCase();
  const binKey = prefix + '_BIN';
  childEnv[binKey] = windowsArgInner(bin);
  const refs = (args || []).map((arg, i) => {
    const key = prefix + '_' + i;
    childEnv[key] = windowsArgInner(arg);
    return '"!' + key + '!"';
  });
  // 外层一对引号是 cmd /s /c 的标准路径保护；内层引号包住可执行
  // 文件和每个参数。windowsVerbatimArguments 保证 Node 不再改写这段。
  const command = '""!' + binKey + '!"' + (refs.length ? ' ' + refs.join(' ') : '') + '"';
  return {
    bin: process.env.ComSpec || 'cmd.exe',
    args: ['/d', '/v:on', '/s', '/c', command],
    shell: false,
    windowsVerbatimArguments: true,
    env: childEnv,
  };
}

function killTree(pid, onFailure) {
  if (!pid) return false;
  if (IS_WIN) {
    try {
      execFile(path.join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe'), ['/pid', String(pid), '/T', '/F'], { windowsHide: true, timeout: 8000, maxBuffer: 64 * 1024 }, error => { if (error && onFailure) onFailure(); });
      return true;
    }
    catch { return false; }
  }
  try { process.kill(-pid); return true; } catch { try { process.kill(pid); return true; } catch { return false; } }
}

function findExecutable(name){
  if(!name || !/^[\w-]+$/.test(name))return '';
  const home=os.homedir();
  const dirs=[...(process.env.PATH||'').split(path.delimiter),path.join(home,'.local','bin'),path.join(home,'.opencode','bin'),
    ...(IS_WIN?[path.join(process.env.LOCALAPPDATA||'','OpenAI','Codex','bin'),path.join(process.env.APPDATA||'','npm')]:
      ['/opt/homebrew/bin','/usr/local/bin','/usr/bin'])];
  for(let dir of dirs){
    dir=dir.replace(/^"|"$/g,'');
    if(!path.isAbsolute(dir))continue;
    for(const suffix of IS_WIN?['.exe','.cmd','.bat']:['']){
      const file=path.join(dir,name+suffix);
      try{
        fs.accessSync(file,fs.constants.X_OK);
        if(fs.statSync(file).isFile())return file;
      }catch{}
    }
  }
  return '';
}
function openProcess(bin,args,cwd){
  const env={...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.CLAUDECODE;
  const invocation=localInvocation(bin,args,env);
  const child=spawn(invocation.bin,invocation.args,{...invocation,cwd,windowsHide:true,detached:!IS_WIN,stdio:'pipe'});
  child.stderr.resume();
  function close(){
    child.stdin.end();
    if(child.exitCode!==null||child.signalCode!==null)return;
    const fallback=()=>{if(child.exitCode===null && child.signalCode===null)child.kill();};
    if(!killTree(child.pid,fallback))fallback();
  }
  return {child,close};
}
module.exports={findExecutable,openProcess};
