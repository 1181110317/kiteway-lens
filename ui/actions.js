'use strict';
// Shared by the panel and main process. Only stable option values enter settings.
const actionConfig=(()=>{
  const languages=['简体中文','繁體中文','英语','日语','韩语','法语','德语','西班牙语','俄语','葡萄牙语','意大利语','阿拉伯语'];
  const chinese=languages.slice(0,2);
  const field=(key,label,choices)=>({key,label,choices});
  const response=field('reply','回答语言',['跟随提示词','原文语言',...languages]);
  const length=field('length','内容长度',['不限制','一句话','简短','详细']);
  const layout=field('layout','输出格式',['跟随提示词','分点列出','段落','表格','Markdown','JSON']);
  const fields={
    translate:[
      field('fromChinese','中文译为',languages.slice(2)),field('fromOther','外语译为',chinese),
      field('style','翻译风格',['自然准确','忠实直译','日常口语','正式商务','学术严谨','技术文档']),
      field('format','译文展示',['仅译文','双语对照','译文与注释'])
    ],
    ask:[field('depth','讲解方式',['标准回答','简短直答','通俗解释','逐步讲解','深入分析']),
      field('examples','举例',['按需举例','给一个例子','不举例']),response],
    summary:[field('format','总结形式',['要点列表','一段话','层级大纲','表格']),
      field('size','摘要长度',['适中','一句话','精简','详细']),response],
    rewrite:[field('style','润色风格',['自然流畅','正式商务','简洁有力','学术严谨','日常口语','友好礼貌']),
      field('degree','修改程度',['适度润色','仅纠错','深度改写']),
      field('format','结果展示',['仅正文','原文对照','说明改动']),response],
    todo:[field('format','待办格式',['任务清单','勾选清单','表格','按负责人分组']),
      field('order','排列方式',['原文顺序','截止时间','优先级']),response],
    explain:[response,length,layout],
    direct:[response,length,layout],
    custom:[response,length,layout],
  };
  const modes=['auto',...languages];
  function options(id,raw){
    const pairs=fields[id].map(({key,choices})=>[key,choices.includes(raw?.[key])?raw[key]:choices[0]]);
    return Object.fromEntries(pairs);
  }
  function changed(id,values){
    return fields[id].some(({key,choices})=>values[key]!==choices[0]);
  }
  // Count script runs locally. URLs, code, and Latin product names inside
  // Chinese prose should not dominate the direction of the whole selection.
  function isChinese(text){
    const source=text.normalize('NFKC').replace(/https?:\/\/[^\s，。！？、]+|`[^`\n]*`|\b[\w.+-]{1,64}@[\w.-]{1,128}\.[a-z]{2,24}\b/gi,' ');
    const count=pattern=>source.match(pattern)?.length||0;
    const han=count(/\p{Script=Han}/gu);
    if(!han)return false;
    const kana=count(/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu);
    if(kana&&kana*6>=han)return false;
    const foreignWords=count(/[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Arabic}]+/gu);
    return han>=foreignWords*1.4;
  }
  const target=(text,mode,values)=>mode!=='auto'&&languages.includes(mode)?mode:
    isChinese(text)?values.fromChinese:values.fromOther;
  function instructions(id,o,custom,locale){
    const i18n=typeof module!=='undefined'?require('./locale.js'):lensLocale;
    const tr=key=>i18n.text(locale,key);
    const result=[];
    function add(key,value){
      const f=fields[id].find(item=>item.key===key);
      if(f&&value&&(!custom||o[key]!==f.choices[0]))result.push(tr(value));
    }
    if(id==='translate'){
      add('style',{'自然准确':'译文要自然准确。','忠实直译':'忠实直译，尽量保留原句结构。','日常口语':'使用地道的日常口语。',
        '正式商务':'使用正式商务用语。','学术严谨':'使用严谨的学术表达。','技术文档':'采用技术文档风格，保留代码、命令和标识符。'}[o.style]);
      add('format',{'仅译文':'只输出译文。','双语对照':'逐段对照，每段先放原文，再放译文。',
        '译文与注释':'先给出译文，再简要解释重要术语和难点。'}[o.format]);
    }else if(id==='ask'){
      add('depth',{'标准回答':'先直接回答，再说明必要的理由。','简短直答':'用一到三句话直接给出结论。','通俗解释':'用初学者能理解的通俗语言解释专业概念。',
        '逐步讲解':'将方法分成清晰的步骤，说明每步的目的。','深入分析':'深入分析依据、适用条件和局限性。'}[o.depth]);
      add('examples',{'按需举例':'必要时举个简短的例子。','给一个例子':'给出一个具体例子。','不举例':'不要举例。'}[o.examples]);
    }else if(id==='summary'){
      if(o.size!=='一句话')add('format',{'要点列表':'分点列出要点。','一段话':'写成一段连贯的文字。','层级大纲':'按主题和子要点整理成层级大纲。','表格':'用表格整理主题、结论和依据。'}[o.format]);
      add('size',{'适中':'简洁准确。','一句话':'只用一句话概括核心结论。','精简':'只保留最重要的结论，尽可能精简。','详细':'保留关键数据、原因和必要的上下文。'}[o.size]);
    }else if(id==='rewrite'){
      if(o.degree!=='仅纠错')add('style',tr('采用')+tr(o.style)+tr('的表达风格。'));
      add('degree',{'适度润色':'优化用词和句子衔接。','仅纠错':'只修正错别字、语法和标点错误，不改写句式。','深度改写':'可以重组段落与句式，保留事实与原意。'}[o.degree]);
      add('format',{'仅正文':'只给出修改后的正文。','原文对照':'逐段并列原文和修改稿。','说明改动':'先给出修改稿，再简述主要改动及理由。'}[o.format]);
    }else if(id==='todo'){
      add('format',{'任务清单':'逐项列成任务清单。','勾选清单':'用 Markdown 勾选清单，每项以 - [ ] 开头。','表格':'用表格列出任务、负责人、截止时间和依赖。','按负责人分组':'按负责人分组，未指定负责人的事项单独列出。'}[o.format]);
      add('order',{'原文顺序':'保留原文顺序。','截止时间':'按截止时间从早到晚排列，未给时间的放在最后。','优先级':'按明确标注的优先级从高到低排列，未标注的放在最后。'}[o.order]);
    }else{
      if(o.length!=='不限制')add('length',o.length==='一句话'?'只用一句话回答。':tr('请给出')+tr(o.length)+tr('的回答。'));
      if(o.layout!=='跟随提示词')add('layout',o.layout==='JSON'?'仅返回有效 JSON，不使用代码围栏。':tr('输出格式为')+tr(o.layout)+(locale==='en'?'.':'。'));
    }
    if(o.reply){
      if(o.reply!=='跟随提示词')add('reply',tr('请用')+tr(o.reply)+tr('作答。'));
      else if(!custom&&['ask','summary'].includes(id))result.push(tr('请用中文作答。'));
      else if(!custom&&id==='rewrite')result.push(tr('请用原文语言润色。'));
    }
    return result.join(locale==='en'?' ':'');
  }
  return {languages,modes,fields,options,changed,isChinese,target,instructions};
})();
if(typeof module!=='undefined')module.exports=actionConfig;
