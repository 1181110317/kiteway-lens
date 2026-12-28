'use strict';
const fs=require('node:fs');
const path=require('node:path');
function stableLink(site,raw){
  try{
    const home=new URL(site.home),url=new URL(raw);
    return url.protocol==='https:' && url.origin===home.origin && !url.username && !url.password &&
      !url.search && !url.hash && url.pathname!==home.pathname && url.href.length<2048 &&
      !/\/(login|sign-?in|account|logout|auth|share|callback|redirect|delete)(\/|$)/i.test(url.pathname) &&
      /\/(?:c|chat|app|conversation|thread|s|t)\/[a-z0-9_-]{6,}\/?$/i.test(url.pathname);
  }catch{return false;}
}
function createWebLinks(folder,storage){
  const root=path.join(folder,'web-links');
  function file(id){
    if(!/^[a-z0-9-]{1,64}$/.test(id))throw new Error('无效的网页模型。');
    return path.join(root,id+'.bin');
  }
  function forget(id){
    fs.rmSync(file(id),{force:true});
  }
  async function save(site,link,stillCurrent){
    if(!stableLink(site,link.url))return false;
    try{
      if(!await storage.isAsyncEncryptionAvailable() ||
        (process.platform==='linux' && storage.getSelectedStorageBackend()==='basic_text'))return false;
      const encrypted=await storage.encryptStringAsync(JSON.stringify({id:site.id,url:link.url}));
      if(!stillCurrent())return false;
      fs.mkdirSync(root,{recursive:true});
      const dest=file(site.id);
      fs.writeFileSync(dest+'.tmp',encrypted,{mode:0o600});
      fs.renameSync(dest+'.tmp',dest);
      return true;
    }catch{return false;}
  }
  async function read(site){
    try{
      const data=fs.readFileSync(file(site.id));
      const link=JSON.parse((await storage.decryptStringAsync(data)).result);
      if(link.id===site.id && (!link.home||link.home===site.home) && stableLink(site,link.url))return {url:link.url};
    }catch{}
    throw new Error('无法恢复上次的官网会话。请检查登录或新建会话。');
  }
  return {has:id=>fs.existsSync(file(id)),save,read,forget};
}
module.exports={createWebLinks,stableLink};
