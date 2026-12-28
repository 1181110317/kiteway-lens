'use strict';
const {PassThrough}=require('node:stream');
const {EventEmitter}=require('node:events');
const {createAgents}=require('../kiteway/bridge.cjs');
// Exercise the production stdio bridge without calling a model or an installed CLI.
function harness(options={}){
  const calls=[],processes=[];
  const agents=createAgents({
    find:name=>['codex','claude','opencode'].includes(name)?'fixture/'+name:'',
    open(bin,args,cwd){
      const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough()});
      const state={bin,args,cwd,turns:0,closed:false,send};
      processes.push(state);
      function send(data){if(!state.closed)child.stdout.write(JSON.stringify(data)+'\n');}
      child.stdin.setEncoding('utf8');
      child.stdin.on('data',line=>{
        const m=JSON.parse(line);
        calls.push(m);
        queueMicrotask(()=>{
          if(state.closed||options.hang)return;
          const reply=result=>send({jsonrpc:'2.0',id:m.id,result});
          if(m.type==='control_request')return send({type:'control_response',response:{subtype:'success',request_id:m.request_id,
            response:m.request.subtype==='get_settings'?(options.claudeDefaults||{}):{models:options.claudeModels||[{value:'default',resolvedModel:'model-a'},{value:'sonnet',displayName:'Sonnet'}]}}});
          if(m.type==='user'){
            if(options.claudeError)return send(options.claudeError);
            const text='问答 '+(++state.turns);
            send({type:'stream_event',event:{type:'content_block_delta',delta:{type:'thinking_delta',text:'hidden'}}});
            send({type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text}}});
            return send({type:'result',subtype:'success',result:text});
          }
          switch(m.method){
            case 'initialize':return reply({protocolVersion:1});
            case 'config/read':return reply({config:options.codexConfig||{}});
            case 'model/list':return reply(m.params.cursor?{data:[{model:'fast',displayName:'快速模型',supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'high'}],defaultReasoningEffort:'low'}]}:
              {data:[{model:'full',displayName:'通用模型',isDefault:true,supportedReasoningEfforts:[{reasoningEffort:'medium'},{reasoningEffort:'max'}],defaultReasoningEffort:'medium'}],nextCursor:'next'});
            case 'thread/start':state.model=m.params.model;return reply({thread:{id:'cid'}});
            case 'turn/start':{
              reply({turn:{id:'tid'}});
              if(options.waitForStop)return;
              const text=(++state.turns===1?'参考回答':'追问回答')+' · '+state.model;
              const event=(method,params)=>send({method,params:{threadId:'cid',...params}});
              event('item/started',{item:{id:'a',type:'agentMessage',phase:'commentary'}});
              event('item/agentMessage/delta',{itemId:'a',delta:'hidden'});
              event('item/agentMessage/delta',{itemId:'b',delta:text});
              event('item/completed',{item:{id:'b',type:'agentMessage',text}});
              return event('turn/completed',{turn:{status:'completed'}});
            }
            case 'session/new':return reply({sessionId:'aid',models:{currentModelId:'legacy',availableModels:[{modelId:'legacy'},{modelId:'other'}]},
              configOptions:[...(options.acpOptions||[]),{id:'model',category:'model',currentValue:'legacy',options:[{group:'A',options:[{value:'nested',name:'Nested'}]}]}]});
            case 'session/set_config_option':
            case 'session/set_model':return reply({});
            case 'session/prompt':
              send({id:999,method:'session/request_permission',params:{sessionId:'aid'}});
              send({method:'session/update',params:{sessionId:'aid',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'ACP '+(++state.turns)}}}});
              return reply({stopReason:'end_turn'});
          }
        });
      });
      function close(){
        state.closed=true;child.stdout.end();child.stdin.end();child.emit('close',0);
      }
      return {child,close};
    }
  });
  return {agents,calls,processes};
}
module.exports={harness};
