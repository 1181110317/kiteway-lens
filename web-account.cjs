'use strict';
const fs=require('node:fs'),path=require('node:path');
const {allowsWebSend}=require('./core.cjs');

// These two functions run in a separate JS world. Only short, visible labels
// from account controls are returned. Never serialize a node or an image URL.
function displayName(raw){
  if(typeof raw!=='string')return '';
  let name=raw.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,' ').trim()
    .replace(/^(?:Google\s*(?:Account|账号|帐号)|账户|账号|用户名|昵称|profile|account|signed in as)\s*[:：]\s*/i,'')
    .replace(/\s*[(（][^()（）]*@[^()（）]*[)）]\s*$/,'').replace(/\s+/g,' ').trim();
  if(!name||name.length>80||/[<>\\/:=]/.test(name)||/[a-z0-9_-]{30,}/i.test(name))return '';
  if(name.includes('@')){
    const email=name.match(/^([^\s@]+)@([a-z0-9.-]+)$/i);
    if(!email)return '';
    const local=email[1],chars=Array.from(local);
    const masked=local.match(/^([^*•]{1,3})[*•]{2,}([^*•]{1,3})$/u);
    const prefix=masked?masked[1]:chars[0];
    const suffix=masked?masked[2]:chars.length>=7&&!/[*•]/.test(local)?chars.slice(-2).join(''):'';
    name=prefix+'•••'+suffix+'@'+email[2];
  }
  if(/\d[\s()-]*\d/.test(name)&&name.replace(/\D/g,'').length>=7)
    name=name.replace(/(?:\+?\d[\s()-]*){7,}/g,part=>'•••• '+part.replace(/\D/g,'').slice(-4));
  if(/^(?:user|account|profile|personal|menu|avatar|my account|account menu|profile menu|user menu|open (?:profile|account|user)(?: menu)?|google account|头像|用户|个人资料|个人中心|个人账户|我的账号|用户头像|用户菜单|账户|账号|设置|账户设置|打开个人资料菜单|登录|注册|立即登录|sign in|log in|log out|免费版?|plus|pro|free|guest|游客|访客|未登录|退出登录)$/i.test(name))return '';
  return Array.from(name).slice(0,36).join('');
}
function visibleProfile(origin,adapter,clean){
  if(window!==top||location.origin!==origin||document.visibilityState!=='visible')return null;
  const blocked='article,[role=article],pre,code,textarea,[contenteditable],#messages,[data-message-id],[data-message-author-role],.markdown,[class*="message-" i],[class*="chat-message" i],[data-testid^=conversation-turn]';
  const allowed=el=>{
    if(!el||el.closest(blocked+', [hidden], [inert], [aria-hidden=true]'))return false;
    const r=el.getBoundingClientRect();
    return r.width>1&&r.height>1&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth&&
      el.checkVisibility({opacityProperty:true,visibilityProperty:true});
  };
  const find=(selector,root=document)=>Array.from(root.querySelectorAll(selector)).find(allowed);
  if(/\/(?:login|sign-?in|register|logout)(?:\/|$)/i.test(location.pathname)||
     find('input[type=password],input[autocomplete=one-time-code],button#login,[data-testid=login-button],a[href="/login"],.login-button,[data-testid=sign-in-button]'))return {state:'guest'};
  const ui='aside,nav,header,[role=navigation],[class*="sidebar" i],[class*="side-bar" i]';
  const inChrome=selector=>':is('+ui+') :is('+selector+')';
  const account=find('[data-testid="profile-button"],[data-testid="accounts-profile-button"],[data-testid="user-menu-button"],[data-testid="account-button"],[data-testid="user-avatar"],[data-testid="sidebar-profile-button"],[aria-label^="Google Account:" i],[aria-label^="Google 账号"],[aria-label^="Google 帐号"]')||
    find(inChrome('[data-testid*="profile" i],.user-info,.user-panel,.user-profile,.account-menu,.user-menu,[class*="profile-button" i],[class*="user-info" i],[class*="userInfo"],[class*="userPanel"],[class*="accountInfo"],[aria-label="Open profile menu"],[aria-label="打开个人资料菜单"]'));
  const login=find(inChrome('a[href*="/login"],a[href*="/signin"],[aria-label="登录"],[data-testid*="login" i]'))||
    Array.from(document.querySelectorAll(inChrome('button,[role=button]'))).find(el=>allowed(el)&&!el.closest('[data-testid*=history i], [class*=history i],a[href]')&&el.childElementCount<5&&
      /^(登录|登录注册|登录\s*\/\s*注册|立即登录|注册或登录|sign in|log in)$/i.test((el.innerText||'').trim()));
  if(login)return {state:'guest'};
  if(account&&/^(?:未登录|点击登录|登录|登录\s*\/\s*注册|立即登录|sign in|log in)$/i.test((account.innerText||'').trim()))return {state:'guest'};
  // Some sites render an unlabelled account row in the expanded sidebar.
  // Both the avatar and the adjacent label must belong to the same small
  // footer. Don't walk the history list or read the rest of the sidebar.
  if(['deepseek','yuanbao','kimi','qwen','gpt'].includes(adapter)&&innerHeight>=280){
    const excluded='a[href],[role=link],input,[class*="history" i],'+blocked;
    const x=adapter==='yuanbao'?43:30;
    const points=[28,36,22,45].flatMap(offset=>document.elementsFromPoint(x,innerHeight-offset));
    for(const row of new Set(points)){
      const r=row.getBoundingClientRect();
      if(r.left<0||r.left>41||r.width<96||r.width>330||r.height<24||r.height>74||
        r.bottom<innerHeight-37||!allowed(row)||row.closest(blocked+',a[href],[role=link]')||row.querySelector(excluded))continue;
      const elements=Array.from(row.querySelectorAll('div,span,img,button,p,b,strong,label'));
      if(elements.length>32)continue;
      // The initial can shrink to a single glyph at larger system font sizes.
      // A site-masked contact in this row is also a strong account signal.
      const contact=elements.find(el=>{
        const b=el.getBoundingClientRect();
        return b.left>=32&&b.left<90&&allowed(el)&&
          /^(?:[^\s@]{1,3}[*•]{2,}[^\s@]{1,3}@[\w.-]+|\+?[\d -]{2,7}[*•]{3,}[\d -]{2,5})$/.test((el.innerText||'').trim());
      });
      if(contact)return {state:'signed',name:clean(contact.innerText)};
      const badge=elements.find(item=>{
        const b=item.getBoundingClientRect();
        if(b.left>50||b.left<4||b.width<18||b.width>48||Math.abs(b.width-b.height)>=5)return false;
        if(item.matches('img,[class*="avatar" i]'))return true;
        const round=parseFloat(getComputedStyle(item).borderRadius)>=9;
        const initial=/^[\p{L}\p{N}]{1,2}$/u.test((item.innerText||'').trim());
        return round&&(initial||(adapter==='yuanbao'&&b.left>=20&&b.width>=26));
      });
      if(!badge)continue;
      const edge=badge.getBoundingClientRect().right;
      for(const part of elements){
        const b=part.getBoundingClientRect();
        if(b.left<edge-2||b.left>edge+24||b.width<6||b.height>44||part.closest('svg')||!allowed(part))continue;
        const text=(part.innerText||'').trim();
        if(/^(?:登录|去登录|立即登录|登录\s*\/\s*注册|sign in|log in)$/i.test(text))return {state:'guest'};
        const name=clean(text);
        if(name&&/[\p{L}\p{N}]/u.test(name)&&!/^(下载|前往下载|安装|帮助|设置|新建对话|更多)/.test(name))return {state:'signed',name};
      }
      // A plain text node may sit directly next to the avatar.
      const text=Array.from(row.childNodes).find(n=>n.nodeType===3&&n.textContent.trim());
      const name=clean(text?.textContent);
      if(name&&!/^(下载|前往下载|安装|帮助|设置|新建对话|更多)/.test(name))return {state:'signed',name};
    }
  }
  const userSelector='[data-testid="user-name"],[data-testid="profile-name"],[class*="nickname" i],[class*="user-name" i],[class*="userName"],[class*="profile-name" i],.username,.account-name';
  const avatar=find(inChrome('.ds-avatar,[class*="user-avatar" i],[class*="userAvatar"],[class*="account-avatar" i]'))||
    (adapter==='deepseek'?Array.from(document.querySelectorAll('.ds-avatar,[class*="avatar" i],img')).find(el=>{
      const b=el.getBoundingClientRect();
      return allowed(el)&&!el.closest('main,[role=main]')&&b.left<76&&b.top>innerHeight-105&&
        b.width>=19&&b.width<=50&&Math.abs(b.width-b.height)<4;
    }):null);
  const control=account||avatar?.closest('button,[role=button]')||avatar?.parentElement;
  const label=control&&find(userSelector,control)||find(inChrome(userSelector));
  const nameOf=el=>{
    if(!allowed(el)||el.querySelector(blocked)||el.childElementCount>12)return '';
    const r=el.getBoundingClientRect();
    if(r.height>112||(r.width>480&&el!==account&&el!==label))return '';
    for(const text of (el.innerText||'').split(/\n/)){
      const name=clean(text);
      if(name&&!(el===control&&name.length===1&&/^[A-Z]$/i.test(name)))return name;
    }
    return '';
  };
  const marked=account&&['aria-label','title'].map(key=>account.getAttribute(key)||'').find(s=>/^(google\s*(account|账号|帐号)|账户|账号|用户名|昵称|profile|account)\s*[:：]/i.test(s));
  let name=clean(marked)||nameOf(label);
  if(!name&&control&&!control.matches(ui))name=nameOf(control);
  if(!name&&avatar){
    const next=avatar.nextElementSibling||avatar.parentElement?.nextElementSibling;
    if(next&&!next.matches('button,a,[role=button],svg,img'))name=nameOf(next);
  }
  if(name||account||avatar?.matches('.ds-avatar')&&adapter==='deepseek')return {state:'signed',name};
  return null;
}
async function inspectProfile(wc,site){
  if(wc.isDestroyed()||wc.isLoadingMainFrame()||!allowsWebSend(site))return null;
  try{
    const frame=wc.mainFrame,url=wc.getURL(),origin=new URL(site.home).origin;
    if(new URL(url).origin!==origin)return null;
    const code='('+visibleProfile.toString()+')('+JSON.stringify(origin)+','+JSON.stringify(site.adapter||site.id)+','+displayName.toString()+')';
    const data=await wc.executeJavaScriptInIsolatedWorld(1018,[{code}]);
    if(wc.isDestroyed()||wc.mainFrame!==frame||wc.getURL()!==url)return null;
    if(data?.state==='guest')return {state:'guest'};
    if(data?.state==='signed')return {state:'signed',name:displayName(data.name)};
  }catch{/* A navigation can replace the frame during inspection. */}
  return null;
}

// Persist a display hint, never login state. The next launch must show
// "last seen" until a visible website provides a current signal.
function createAccountHints(folder,storage){
  const directory=path.join(folder,'web-accounts');
  const revisions=new Map();
  function file(id){
    if(!/^[a-z0-9-]{1,64}$/.test(id))throw Error('无效的网页模型。');
    return path.join(directory,id+'.bin');
  }
  function clear(id){
    revisions.set(id,(revisions.get(id)||0)+1);
    try{fs.rmSync(file(id),{force:true});}catch{/* A locked hint must not interrupt sign-out. */}
  }
  async function save(site,name){
    const id=site.id;
    try{
      clear(id);
      const version=revisions.get(id);
      if(!await storage.isAsyncEncryptionAvailable()||
        (process.platform==='linux'&&storage.getSelectedStorageBackend()==='basic_text'))return;
      const data=await storage.encryptStringAsync(JSON.stringify({id,origin:new URL(site.home).origin,name:displayName(name)}));
      if(revisions.get(id)!==version)return;
      fs.mkdirSync(directory,{recursive:true});
      fs.writeFileSync(file(id)+'.tmp',data,{mode:0o600});
      fs.renameSync(file(id)+'.tmp',file(id));
    }catch{/* The active window can still show the account without a stored hint. */}
  }
  async function read(site){
    try{
      const record=fs.readFileSync(file(site.id));
      const data=JSON.parse((await storage.decryptStringAsync(record)).result);
      if(data.id===site.id&&data.origin===new URL(site.home).origin&&typeof data.name==='string')
        return {state:'last',name:displayName(data.name)};
    }catch{}
    return null;
  }
  return {save,read,clear};
}
module.exports={createAccountHints,displayName,inspectProfile};
