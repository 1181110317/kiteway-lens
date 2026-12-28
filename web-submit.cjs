'use strict';
// Only the visible top-level editor is touched. No response selectors, cookie
// access, clipboard operations, hidden HTTP calls or site-specific API keys.
const {setTimeout:delay}=require('node:timers/promises');
function editorStep(stage,origin,adapter,prompt){
  if(window!==window.top||location.origin!==origin||document.visibilityState!=='visible')return 'cancelled';
  if(/\/(auth|login|sign[-_]?in|register|verify|captcha)(\/|$)/i.test(location.pathname))return 'login';
  const visible=el=>{
    const r=el.getBoundingClientRect(),css=getComputedStyle(el);
    return r.width>1&&r.height>1&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth&&
      css.visibility==='visible'&&css.display!=='none'&&css.opacity!=='0'&&!el.closest('[hidden],[inert],[aria-hidden=true]');
  };
  const all=selector=>[...document.querySelectorAll(selector)].filter(visible);
  if(all('input[type=password],input[autocomplete=one-time-code],iframe[src*="captcha"],[aria-modal=true],dialog[open]').length)return 'login';
  const fieldSelector=[
    'textarea#chat-input','textarea[name=prompt]','textarea#prompt-textarea','textarea[data-testid*=chat]',
    '#prompt-textarea[contenteditable=true]','.ql-editor[contenteditable=true]',
    '.ProseMirror[contenteditable=true]','[contenteditable=true][role=textbox]',
    '[contenteditable=true][data-lexical-editor=true]'
  ].join(',');
  let editors=all(fieldSelector);
  if(!editors.length)editors=all('textarea,[contenteditable=true]').filter(el=>
    /问|提问|发送|输入|消息|对话|prompt|ask|message|chat/i.test(['placeholder','aria-label','data-placeholder'].map(k=>el.getAttribute(k)).join(' ')));
  if(!editors.length&&all('button,[role=button]').some(b=>/^(登录|立即登录|sign in|log in)$/i.test((b.innerText||'').trim())))return 'login';
  if(editors.length!==1)return editors.length?'ambiguous':'waiting';
  const editor=editors[0],plain=editor.tagName==='TEXTAREA';
  if(editor.disabled||editor.readOnly||editor.closest('[aria-disabled=true]'))return 'waiting';
  if(!plain&&!editor.isContentEditable)return 'waiting';
  const exposed=el=>{
    const box=el.getBoundingClientRect();
    const x=(Math.max(0,box.left)+Math.min(innerWidth,box.right))/2,y=(Math.max(0,box.top)+Math.min(innerHeight,box.bottom))/2;
    return el.contains(document.elementFromPoint(x,y));
  };
  const normalize=s=>s.replace(/\r\n?/g,'\n').replace(/\u00a0/g,' ').trim();
  const value=()=>normalize(plain?editor.value:editor.innerText);
  if(stage==='fill'){
    if(!exposed(editor))return 'waiting';
    if(value()||editor.querySelector('img,video,[contenteditable=false]'))return 'draft';
    if(all('button[data-testid=stop-button],button[aria-label*="停止"],button[aria-label*="Stop generating" i]').length)return 'busy';
    editor.focus({preventScroll:true});
    if(document.activeElement!==editor||value())return 'draft';
    if(plain){
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(editor,prompt);
      editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:prompt}));
    }else{
      // Native editing keeps rich text editors' own undo and input handlers.
      const selection=getSelection();
      selection.collapse(editor,0);
      if(!document.execCommand('insertText',false,prompt))return 'unsupported';
    }
    globalThis.lensComposer=editor;
    return 'filled';
  }
  if(stage!=='send'||globalThis.lensComposer!==editor||document.activeElement!==editor||!exposed(editor))return 'changed';
  if(!value()||value()!==normalize(prompt))return 'changed';
  const buttons=all('button,[role=button]').filter(b=>{
    const label=(b.getAttribute('aria-label')||b.getAttribute('title')||b.innerText||'').trim();
    return /^(send(-message)?-button|composer-submit-button)$/i.test(b.getAttribute('data-testid')||'')||
      /^(发送(消息|问题|提问)?|提交问题|send( message| prompt)?|submit prompt)(\s*[（(].*[）)])?$/i.test(label)||
      b.matches('button.send-button,button#send-button');
  });
  if(buttons.length>1)return 'ambiguous';
  if(buttons.length){
    const button=buttons[0];
    if(button.disabled||button.closest('[aria-disabled=true]')||!exposed(button))return 'waiting';
    delete globalThis.lensComposer;
    button.click();
    return 'clicked';
  }
  // Some editors expose only an unlabeled icon and an Enter handler. Use
  // exactly one submission path. Never follow an attempted click with Enter.
  if(adapter==='deepseek'||adapter==='yuanbao'){
    delete globalThis.lensComposer;
    editor.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,composed:true,
      key:'Enter',code:'Enter',keyCode:13,which:13}));
    return 'enter';
  }
  return 'waiting';
}
async function submitVisible({wc,site,question,live}){
  const origin=new URL(site.home).origin,adapter=site.adapter||site.id;
  const started=Date.now();
  let stage='fill',frame;
  while(Date.now()-started<8500){
    if(!live())return 'cancelled';
    const url=wc.getURL();
    if(url&&url!=='about:blank'&&new URL(url).origin!==origin)return 'login';
    if(!url||url==='about:blank'||wc.isLoadingMainFrame()){
      if(stage==='send')return 'cancelled';
      await delay(100);continue;
    }
    if(frame&&frame!==wc.mainFrame)return 'cancelled';
    frame=wc.mainFrame;
    const args=[stage,origin,adapter,question].map(v=>JSON.stringify(v)).join(',');
    const code='('+editorStep.toString()+')('+args+')';
    const result=await wc.executeJavaScriptInIsolatedWorld(1017,[{code}]);
    if(result==='filled'){stage='send';await delay(140);continue;}
    if(result!=='waiting')return result;
    await delay(120);
  }
  return stage==='fill'?'unavailable':'unsent';
}
module.exports={submitVisible};
