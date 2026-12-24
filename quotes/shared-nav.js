'use strict'
;(()=>{
  const labels={
    '리덕트 홈페이지':['REDUCT home','REDUCT ホーム'],
    '주요 메뉴':['Main menu','メインメニュー'],
    '견적 게시판':['Quote Board','見積掲示板'],
    '2D 도면작성':['2D Drawing','2D図面作成'],
    '내 견적':['My Quotes','マイ見積'],
    '미확인 요청':['Unread','未確認の依頼'],
    '이용 안내':['Quote Guide','ご利用案内'],
    '설계·금형':['Design & Molds','設計・金型'],
    '원가 최적화':['Cost Optimization','コスト最適化'],
    '제조사례':['Portfolio','製作事例'],
    '로그인':['Log in','ログイン'],
    '회원가입':['Sign up','会員登録'],
    '로그아웃':['Log out','ログアウト'],
    '문의·메일':['Inbox','メール'],
    '언어 선택':['Language','言語を選択'],
    '프로젝트 관리 화면에서도 함께 로그아웃됩니다.':['You will also be signed out of Project Management.','プロジェクト管理画面からもログアウトします。'],
    '로그아웃에 실패했습니다. 다시 시도해 주세요.':['Could not log out. Please try again.','ログアウトできませんでした。もう一度お試しください。']
  }
  const names={ko:'한국어',en:'English',ja:'日本語'}
  const valid=key=>Object.hasOwn(names,key)
  const storageKey='reduct-language'
  const params=new URLSearchParams(location.search)
  let current=params.get('lang')
  if(!valid(current)){
    try{current=localStorage.getItem(storageKey)}catch{}
    if(!valid(current))current='ko'
  }
  function set(lang){
    if(!valid(lang))return
    current=lang
    try{localStorage.setItem(storageKey,current)}catch{}
  }
  const label=text=>current==='ko'?text:labels[text]?.[current==='en'?0:1]||text
  const servicePath=(view,lang=current)=> view==='drawing'?'/drawing':(lang==='ko'?'':'/'+lang)+(view==='optimization'?'/optimization':lang==='ko'?'/design':'')
  const home=()=>current==='ko'?'/':'/?lang='+current
  function picker(container,onChange){
    container.innerHTML=`<label class="langPick" translate="no">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M2.5 12h19"/></svg>
      <span aria-hidden="true"></span><small aria-hidden="true"></small>
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m3.5 6 4.5 4 4.5-4"/></svg>
      <select id="siteLanguage">${Object.entries(names).map(([lang,name])=>`<option value="${lang}" lang="${lang}">${name}</option>`).join('')}</select>
    </label>`
    const select=container.querySelector('select')
    function refresh(){
      select.value=current
      select.setAttribute('aria-label',label('언어 선택'))
      container.querySelector('span').textContent=names[current]
      container.querySelector('small').textContent=current.toUpperCase()
    }
    refresh()
    select.onchange=()=>{
      set(select.value)
      refresh()
      onChange(current)
    }
    return refresh
  }
  function mount(root,{member,unread=0,view}){
    const lang=view==='drawing'?current:document.documentElement.lang.slice(0,2)
    set(valid(lang)?lang:'ko')
    const shadow=root.shadowRoot||root.attachShadow({mode:'open'})
    const compact=window.redDisplay?.mobile&&window.redTouch
    document.documentElement.classList.toggle('service-touch',!!compact)
    const accountBase=compact?'/m?lang='+lang:home()
    if(view==='drawing')root.redrawNav=()=>mount(root,{member,unread,view})
    if(!shadow.hasChildNodes()){
      if(compact){
        shadow.innerHTML='<link rel="stylesheet" href="/quotes/board.css?v=5"><link rel="stylesheet" href="/quotes/nav.css?v=3"><link rel="stylesheet" href="/quotes/touch-nav.css?v=2"><div class="touchRoot"></div>'
        root.touchNav=window.redTouch.make(shadow.querySelector('.touchRoot'),view)
      }else{
        shadow.innerHTML=`<link rel="stylesheet" href="/quotes/board.css?v=5">
          <link rel="stylesheet" href="/quotes/mobile.css?v=4">
          <link rel="stylesheet" href="/quotes/nav.css?v=3">
          <header class="header"><div class="wrap headrow">
            <a class="brand" href="${home()}" aria-label="${label('리덕트 홈페이지')}"><img src="/quotes/reduct.svg" width="164" height="22" alt="REDUCT"></a>
            <nav aria-label="${label('주요 메뉴')}"></nav>
            <div class="access"><div class="language"></div><div class="user"></div></div>
          </div></header>`
      }
      picker(shadow.querySelector('.language'),next=>{
        if(view==='drawing'){shadow.replaceChildren();root.redrawNav();return}
        const search=new URLSearchParams(location.search)
        search.delete('lang')
        location.assign(servicePath(view,next)+(search.size?'?'+search:'')+location.hash)
      })
    }
    const user=shadow.querySelector(compact?'#user':'.user')
    if(compact)root.touchNav.badges(member,unread)
    else{
      const nav=shadow.querySelector('nav')
      nav.innerHTML=[['board','견적 게시판'],['drawing','2D 도면작성'],[member?.admin?'inbox':'mine',member?.admin?'미확인 요청':'내 견적'],['guide','이용 안내'],['design','설계·금형'],['optimization','원가 최적화'],['cases','제조사례']].map(([key,text])=>{
        const href=['drawing','design','optimization'].includes(key)?servicePath(key):home()+'#'+key
        const count=['mine','inbox'].includes(key)&&Number(unread)>0?` <span class="count">${Number(unread)}</span>`:''
        return `<a href="${href}" data-nav="${key}" ${key===view?'aria-current="page"':''}>${label(text)}${count}</a>`
      }).join('')
    }
    const person='<svg aria-hidden="true" width="18" height="18" class="ico"><use href="/quotes/icons.svg#UserRound"></use></svg>'
    if(!member){
      user.innerHTML=`<a href="${accountBase}#login">${person}${label('로그인')}</a><a class="join" href="${accountBase}#signup">${label('회원가입')}</a>`
      return
    }
    user.innerHTML=`<a href="${accountBase}#${member.admin?'mail':'account'}">${person}<b></b></a><button>${label('로그아웃')}</button>`
    user.querySelector('b').textContent=member.admin?label('문의·메일'):member.name+(current==='ko'?' 님':current==='ja'?' 様':'')
    user.querySelector('button').onclick=async()=>{
      if(member.admin&&!member.operator&&!confirm(label('프로젝트 관리 화면에서도 함께 로그아웃됩니다.')))return
      try{
        const response=await fetch('/api/quotes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'logout'})})
        if(!response.ok)throw Error()
        location.assign(accountBase)
      }catch{alert(label('로그아웃에 실패했습니다. 다시 시도해 주세요.'))}
    }
  }
  window.redNav={mount,picker,set,servicePath,labels,get lang(){return current}}
})()
