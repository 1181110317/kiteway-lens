'use strict';

// Only display the site's file as an image. Persist a small, static PNG.
async function iconPNG(source){
  if(!source)return '';
  const image=new Image();
  image.src=source;
  await image.decode();
  const w=image.naturalWidth,h=image.naturalHeight;
  if(!w || !h || w>4096 || h>4096)return '';
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=48;
  const scale=48/Math.max(w,h);
  const ctx=canvas.getContext('2d');
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(image,(48-w*scale)/2,(48-h*scale)/2,w*scale,h*scale);
  return canvas.toDataURL('image/png');
}

function siteEditor(id){
  const p=provider(id)||{};
  showModal(id?tr('编辑网页模型'):tr('添加网页模型'),`
    <label>${tr("聊天页面网址")}<input id="site-home" type="url" autofocus maxlength="2048" value="${esc(p.home)}" placeholder="https://chat.example.com/"></label>
    <label>${tr("显示名称")}<input id="site-name" maxlength="40" value="${esc(p.name)}" placeholder="${tr("留空使用网站域名")}"></label>
    <div class="row site-brand">
      <span class="model-icon" id="site-preview">${logo({custom:true,icon:p.icon},26)}</span>
      <span class="clip"><b>${tr("网站图标")}</b><small id="icon-hint" role="status">${p.icon?tr('已保存在本机'):tr('按需获取公开图标')}</small></span>
      <span class="spacer"></span><button class="outline" id="fetch-icon">${icon('refresh-cw',14)}${tr("获取图标")}</button>
    </div>
    <label class="checkline"><input id="site-primary" type="checkbox" ${id===prefs.primary?'checked disabled':''}>${id===prefs.primary?tr('当前默认模型'):tr('设为默认模型')}</label>
    <details class="advanced site-details"><summary>${tr("其他登录域名")}</summary>
      <label>${tr("其他登录域名（可选）")}<input id="login-origin" maxlength="2048" value="${esc(p.loginOrigin)}" placeholder="https://login.example.com"></label>
    </details>
    ${hint(id?tr('更换域名或端口请新建网站。修改路径会关闭当前网页。'):
      tr('添加后可在官网登录并选择模型。自动发送默认关闭。'))}`,
    (id?`<button data-do="delete-site:${id}" class="link danger">${icon('trash',15)}${tr("移除")}</button>`:'')+submitBtn(id?tr('保存'):tr('添加')),async()=>{
      const home=address.value.trim();
      if(!home){address.focus();throw new Error(tr('请填写聊天页面网址。'));}
      const body=address.closest('.modal-body'),submit=$('dialog [data-do="confirm"]');
      const label=submit.textContent;
      const primary=$('#site-primary').checked;
      const form={id,home,name:$('#site-name').value,
        loginOrigin:$('#login-origin').value.trim(),primary};
      // Keep Cancel available while the icon loads. A replacement dialog must
      // never inherit this save, even when the same URL is opened again.
      body.inert=true;
      submit.textContent=tr('保存中…');
      try{
        if(pending)await pending;
        if(!body.isConnected)return;
        if(address.value.trim()!==home)throw new Error(tr('网址已更新，请重新保存。'));
        const result=await call('saveSite',{...form,icon:cached});
        if(result.reconnect && chat)delete chat.thread[id];
        if(primary)preferred=null;
        render();
        if(!id && $('.settings-body'))$('.settings-body').scrollTop=0;
        note(id?tr('网页模型已保存。'):tr('已添加网页模型，可点击「登录」管理账号。'));
      }finally{body.inert=false;submit.textContent=label;}
    });
  const address=$('#site-home'),button=$('#fetch-icon'),status=$('#icon-hint'),preview=$('#site-preview');
  let cached=p.icon||'',lastAddress=p.home||'',pending;
  function fetchIcon(force=false){
    const url=address.value.trim();
    if(!url){address.focus();return;}
    if(url===lastAddress && (!force || pending))return pending;
    lastAddress=url;
    button.disabled=true;
    setText(status,tr('正在获取…'));
    const request=call('siteIcon',url).then(iconPNG).catch(()=> '').then(png=>{
      if(!address.isConnected || pending!==request)return;
      pending=null;button.disabled=false;
      if(address.value.trim()!==url)return;
      if(png)cached=png;
      syncMarkup(preview,logo({custom:true,icon:cached},26));
      setText(status,png?tr('已获取网站图标'):cached?tr('未获取到，保留原图标'):tr('未获取到，使用默认图标'));
    });
    pending=request;
    return request;
  }
  button.addEventListener('click',()=>fetchIcon(true));
  address.addEventListener('input',()=>{
    if(address.value.trim()===lastAddress)return;
    lastAddress='';pending=null;button.disabled=false;
    cached=p.icon||'';
    syncMarkup(preview,logo({custom:true,icon:cached},26));
    setText(status,tr('按需获取公开图标'));
  });
}

function deleteSite(id){
  confirmChoice(`${tr("移除")} `+provider(id).name+'？',tr('将结束这个网页模型的对话，清除它在本机的登录、缓存和图标。其他模型和系统浏览器不受影响。'),tr('确认移除'),async()=>{
    await call('removeSite',id);
    if(chat)delete chat.thread[id];
    if(preferred===id)preferred=null;
    render();note(tr('已移除网页模型。'));
  });
}
