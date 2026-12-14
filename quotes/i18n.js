'use strict'
;(()=>{
  const nav=window.redNav
  const words=Object.assign(Object.create(null),window.redTranslations,nav.labels)
  const patterns=window.redPatterns||[]
  const original=new WeakMap()
  const attrs=['placeholder','title','aria-label','alt','label']
  const ignore='script, style, noscript, [translate="no"], .file b, .author, .detail .pagehead h1, .answer p:last-child'
  function phrase(text){
    const lang=nav.lang
    if(!text||lang==='ko')return text
    const column=lang==='en'?0:1
    if(words[text])return words[text][column]
    if(!/[가-힣]/.test(text))return text
    let match
    if((match=text.match(/^(.+) 파일을 첨부할 수 없습니다\. (.+)[은는] (.+) 형식의 파일을 첨부해 주세요\.$/))){
      const [,file,kind,formats]=match
      return column?`${file}を添付できません。${phrase(kind)}には${formats}ファイルを使用してください。`:`Cannot attach ${file}. For ${phrase(kind)}, upload ${formats} files.`
    }
    if((match=text.match(/^(.+)에 맞지 않는 파일을 제외했습니다\. (.+) 파일을 첨부해 주세요\.$/))){
      const [,kind,formats]=match
      return column?`${phrase(kind)}で使用できないファイルを除外しました。${formats}ファイルを添付してください。`:`Removed unsupported files for ${phrase(kind)}. Upload ${formats} files.`
    }
    if(text.startsWith('납기 영업일 기준 '))return (column?'納期 ':'Lead time ')+phrase(text.slice(3))
    if(text.startsWith('예) 영업일 기준 '))return (column?'例）':'e.g. ')+phrase(text.slice(3))
    for(const [regex,en,ja] of patterns){
      if(regex.test(text))return text.replace(regex,column?ja:en)
    }
    if(text.endsWith(' 직접 입력')){
      const field=phrase(text.slice(0,-6))
      return column?field+'を入力':'Enter '+field.toLowerCase()
    }
    if(text.endsWith(' | REDUCT'))return phrase(text.slice(0,-9))+' | REDUCT'
    for(const separator of ['\n','　',' · ',' / ']){
      if(text.includes(separator))return text.split(separator).map(phrase).join(separator)
    }
    return text
  }
  // Change only the presentation. Keep Korean field values and customer data intact.
  function localize(node,attribute){
    const value=attribute?node.getAttribute(attribute):node.data
    let saved=original.get(node)
    const previous=saved?.[attribute]
    const source=previous?.output===value?previous.source:value
    if(!source?.trim())return
    if(node.parentElement?.tagName==='TITLE'&&document.querySelector('.detail .pagehead'))return
    if(attribute==='value'&&!node.matches('input[readonly]'))return
    if(!previous&&!/[가-힣]/.test(source)&&!words[source.trim()])return
    const output=source.replace(/\S(?:[\s\S]*\S)?/,phrase)
    if(!saved){saved=Object.create(null);original.set(node,saved)}
    saved[attribute]={source,output}
    if(output===value)return
    if(attribute)node.setAttribute(attribute,output)
    else{
      const option=node.parentElement
      if(option?.tagName==='OPTION'&&!option.hasAttribute('value'))option.value=option.textContent
      node.data=output
    }
  }
  function walk(node){
    if(node.nodeType===3){localize(node);return}
    if(node.nodeType!==1||node.matches(ignore))return
    for(const key of attrs)if(node.hasAttribute(key))localize(node,key)
    if(node.matches('input[readonly][value]'))localize(node,'value')
    for(const child of node.childNodes)walk(child)
  }
  const watcher=new MutationObserver(changes=>{
    for(const change of changes){
      const host=change.target.nodeType===3?change.target.parentElement:change.target
      if(!host?.isConnected||host.closest(ignore))continue
      if(change.type==='attributes')localize(change.target,change.attributeName)
      else if(change.type==='characterData')localize(change.target)
      else for(const child of change.addedNodes)if(child.isConnected)walk(child)
    }
  })
  function apply(lang,updateAddress){
    watcher.disconnect()
    nav.set(lang)
    document.documentElement.lang=lang
    if(updateAddress){
      const url=new URL(location.href)
      url.searchParams.set('lang',lang)
      history.replaceState(history.state,'',url)
    }
    const urls={'/design':'design','/optimization':'optimization','/design#about':'design'}
    for(const link of document.querySelectorAll('header a[href], footer a[href]')){
      const path=link.dataset.route||link.getAttribute('href')
      if(!urls[path]&&path!=='/')continue
      link.dataset.route=path
      link.href=path==='/'?(lang==='ko'?'/':'/?lang='+lang):nav.servicePath(urls[path])+(path.includes('#')?'#about':'')
    }
    walk(document.body)
    walk(document.querySelector('title'))
    if(lang!=='ko'){
      const options={childList:true,subtree:true,characterData:true,attributeFilter:attrs}
      watcher.observe(document.body,options)
      watcher.observe(document.querySelector('title'),options)
    }
  }
  window.redText=phrase
  const refresh=nav.picker(document.querySelector('.language'),lang=>apply(lang,true))
  apply(nav.lang,false)
  addEventListener('pageshow',event=>{
    if(!event.persisted)return
    let next
    try{next=localStorage.getItem('reduct-language')}catch{}
    if(next&&next!==nav.lang){apply(next,true);refresh()}
  })
})()
