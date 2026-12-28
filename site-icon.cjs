'use strict';
const {siteAddress}=require('./core.cjs');


// Only an explicit click can request this public file. No site HTML, login
// credentials, redirects, query string or third-party favicon service.
async function readIcon(url){
  const client=url.protocol==='https:'?require('node:https'):require('node:http');
  const res=await new Promise((resolve,reject)=>{
    client.get(url,{signal:AbortSignal.timeout(5000),agent:false,maxHeaderSize:96*1024,
      headers:{Accept:'image/*','Accept-Encoding':'identity','User-Agent':'Kiteway Lens'}},resolve).on('error',reject);
  });
  const max=512*1024;
  if(res.statusCode!==200 || Number(res.headers['content-length'])>max){
    res.destroy();
    return null;
  }
  const chunks=[];
  let size=0;
  for await(const chunk of res){
    size+=chunk.length;
    if(size>max)return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function imageType(data){
  if(!data?.length)return '';
  const signature=data.subarray(0,12).toString('hex');
  if(signature.startsWith('89504e470d0a1a0a'))return 'png';
  if(signature.startsWith('00000100'))return 'x-icon';
  if(signature.startsWith('ffd8ff'))return 'jpeg';
  if(signature.startsWith('47494638'))return 'gif';
  if(signature.startsWith('52494646') && signature.endsWith('57454250'))return 'webp';
  if(/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(data.subarray(0,4096).toString()))return 'svg+xml';
  return '';
}
async function siteIcon(raw){
  const bytes=await readIcon(new URL('/favicon.ico',siteAddress(raw))).catch(()=>null);
  const type=imageType(bytes);
  return type?'data:image/'+type+';base64,'+bytes.toString('base64'):'';
}
module.exports={siteIcon};
