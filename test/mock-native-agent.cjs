// Stand-in for an installed CLI. Never reads configuration or uses the network.
const rl=require('node:readline').createInterface({input:process.stdin});
let turn=0;
rl.on('line',line=>{
  const m=JSON.parse(line);
  if(m.type==='control_request')console.log(JSON.stringify({type:'control_response',response:{request_id:m.request_id,subtype:'success',
    response:{models:[{value:'mock-agent',displayName:'Fixture'}]}}}));
  if(m.type==='user')console.log(JSON.stringify({type:'result',subtype:'success',result:'reply '+(++turn)}));
});
