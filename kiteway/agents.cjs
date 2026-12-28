'use strict';
const path=require('node:path');
const engines=[
  ['codex','Codex','codex','app-server','openai'],
  ['claude','Claude Code','claude','stream-json','claude-color'],
  ['gemini','Gemini CLI','gemini','--experimental-acp','gemini-color'],
  ['opencode','OpenCode','opencode','acp','opencode'],
  ['qwen','Qwen Code','qwen','--acp','qwen-color'],
  ['acp','其他 ACP','','',''],
].map(([id,name,command,flag,logo])=>({id,name,command,flag,logo}));
const acpFlags=['','acp','--acp','--experimental-acp'];
// Only send values understood by the CLI. Menus are built from the live catalog.
const levels=['none','minimal','low','medium','high','xhigh','max','ultra'];
function effortName(value){
  if(value==='off'||value==='disabled')return 'none';
  if(value==='enabled')return 'high';
  return levels.includes(value)?value:'';
}
function agentRecord(raw){
  const engine=engines.find(e=>e.id===raw.engine);
  if(!engine)throw new Error('请选择支持的 Agent。');
  const name=String(raw.name||'').trim().slice(0,40)||engine.name;
  const bin=typeof raw.bin==='string'?raw.bin:'';
  if((bin && (!path.isAbsolute(bin)||bin.length>2048||/[\r\n"\0]/.test(bin)))||(!engine.command&&!bin))
    throw new Error('请选择本机已安装的 Agent 程序。');
  const flag=engine.id==='acp' && acpFlags.includes(raw.flag)?raw.flag:engine.flag;
  const model=typeof raw.model==='string'?raw.model.trim():'';
  if(model.length>180||/^[\-]|["\x00-\x1f]/.test(model))throw new Error('请选择有效的 Agent 模型。');
  const effort=raw.effort??'';
  if(effort!==''&&(!levels.includes(effort)||engine.id==='claude'&&!['low','medium','high','xhigh','max'].includes(effort)))
    throw new Error('该 Agent 不支持此推理强度，请重新选择。');
  return {id:raw.id,name,kind:'agent',engine:engine.id,model,effort,bin,flag,logo:engine.logo};
}
module.exports={engines,agentRecord,effortName};
