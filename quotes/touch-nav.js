'use strict'
;(()=>{
  const nav=window.redNav
  Object.assign(nav.labels,{
    '2D 도면작성':['2D Drawing','2D図面作成'],'도면작성':['Drawing','図面作成'],'게시판':['Board','掲示板'],'견적 신청':['Quote','見積依頼'],
    '전체 메뉴':['Menu','メニュー'],'메뉴 닫기':['Close menu','メニューを閉じる'],
    '견적 서비스':['Quotes','見積サービス'],'회사 및 서비스':['Company & services','会社・サービス'],
    '회사 소개':['About','会社概要'],'PC 버전':['Desktop site','PC版'],
    '모바일 버전':['Mobile site','モバイル版'],'회원 정보':['Account','会員情報'],
    '원가 최적화 진단':['Cost analysis','原価最適化診断'],'운영자 로그인':['Admin login','管理者ログイン'],
    '견적 요청':['Get a quote','見積を依頼'],'이용 안내':['Quote Guide','ご利用案内']
  })
  const drawings={
    quote:'<path d="M14 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-9"/><path d="m17 3 1-1a2.1 2.1 0 0 1 3 3l-1 1L10 16l-4 1 1-4Z"/>',
    board:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 9h10M7 13h10M7 17h5"/>',
    drawing:'<path d="M3 5h18v14H3zM7 15l6-6v6zM17 9h1m-1 3h1m-1 3h1"/>',
    mine:'<path d="M9 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3"/><rect x="9" y="2" width="6" height="5" rx="1.6"/><path d="m8.5 14 2.3 2.2 4.7-5"/>',
    gallery:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    menu:'<path d="M3 6h18M3 12h18M3 18h18"/>',
    x:'<path d="m6 6 12 12M6 18 18 6"/>',
    next:'<path d="m9 6 6 6-6 6"/>'
  }
  const draw=key=>`<svg class="touchIcon" viewBox="0 0 24 24" aria-hidden="true">${drawings[key]}</svg>`
  function make(host,service=''){
    const t=key=>!service||nav.lang==='ko'?key:nav.labels[key][nav.lang==='en'?0:1]
    const base=service?'/m?lang='+nav.lang:''
    const route=key=>base+'#'+key
    const services=key=>nav.servicePath(key,service?nav.lang:'ko')
    const item=(url,name,extra='')=>`<a href="${url}" ${extra}><span>${t(name)}</span>${draw('next')}</a>`
    const tab=(key,name,icon)=>`<a data-nav="${key}" href="${route(key)}">
      <span class="touchSymbol">${draw(icon)}${key==='mine'?'<b id="touchCount" hidden></b>':''}</span>
      <span class="touchLabel">${t(name)}</span></a>`
    host.innerHTML=`<header class="touchHead"><div class="touchLine">
      <a class="touchBrand" href="${route('board')}" aria-label="${t('리덕트 홈페이지')}"><img src="/quotes/reduct.svg" width="115" height="16" alt="REDUCT"></a>
      <div class="language"></div><div id="user" class="touchUser"></div>
    </div>
    <dialog id="touchMenu" aria-labelledby="touchMenuTitle">
      <div class="touchMenuHead"><h2 id="touchMenuTitle">${t('전체 메뉴')}</h2>
        <button type="button" id="dismissMenu" aria-label="${t('메뉴 닫기')}" autofocus>${draw('x')}</button></div>
      <div class="touchMenuLinks">
        <h3>${t('견적 서비스')}</h3>
        ${item(route('board'),'견적 요청')}
        ${item('/drawing','2D 도면작성')}
        ${item(route('guide'),'이용 안내')}
        ${item(route('cases'),'제조사례')}
        <h3>${t('회사 및 서비스')}</h3>
        ${item(services('design'),'설계·금형',service==='design'?'aria-current="page"':'')}
        ${item(services('optimization'),'원가 최적화',service==='optimization'?'aria-current="page"':'')}
        ${item(services('design')+'#about','회사 소개')}
        ${service&&document.getElementById('diagnosisLauncher')?`<button type="button" id="touchDiagnose">${t('원가 최적화 진단')}${draw('next')}</button>`:''}
        <div class="touchUtilities">
          <a href="${route('staff')}" id="touchAdmin">${t('운영자 로그인')}</a>
          <a class="switchDesktop" href="/?layout=desktop">${t('PC 버전')}</a>
        </div>
      </div>
    </dialog></header>
    <nav class="touchDock" aria-label="${t('주요 메뉴')}"><div>
      ${tab('board','견적 신청','quote')}${tab('requests','게시판','board')}
      <a data-nav="drawing" href="/drawing" aria-label="${t('2D 도면작성')}" ${service==='drawing'?'aria-current="page"':''}><span class="touchSymbol">${draw('drawing')}</span><span class="touchLabel">${t('도면작성')}</span></a>
      ${tab('mine','내 견적','mine')}${tab('cases','제조사례','gallery')}
      <button id="openTouchMenu" aria-controls="touchMenu" aria-expanded="false" aria-haspopup="dialog" ${service&&service!=='drawing'?'aria-current="page"':''}>
        ${draw('menu')}<span>${t('전체 메뉴')}</span>
      </button>
    </div></nav>`
    const find=s=>host.querySelector(s),menu=find('#touchMenu'),toggle=find('#openTouchMenu')
    const close=()=>{if(menu.open)menu.close()}
    function desktopLink(link){
      const next=new URL(location.href)
      if(!service){
        next.pathname='/'
        if(next.hash==='#requests')next.hash='#board'
      }
      next.searchParams.set('layout','desktop')
      link.href=next.href
    }
    toggle.onclick=()=>{
      desktopLink(find('.switchDesktop'))
      menu.showModal()
      menu.scrollTop=0
      toggle.setAttribute('aria-expanded','true')
      document.documentElement.classList.add('touch-menu-open')
    }
    menu.onclose=()=>{
      toggle.setAttribute('aria-expanded','false')
      document.documentElement.classList.remove('touch-menu-open')
    }
    find('#dismissMenu').onclick=close
    const diagnosis=find('#touchDiagnose')
    if(diagnosis)diagnosis.onclick=()=>{
      close()
      document.getElementById('diagnosisLauncher').click()
      document.getElementById('diagnosisClose')?.focus()
    }
    menu.onclick=e=>{
      if(e.target.closest('a'))close()
      else if(e.target===menu){
        const r=menu.getBoundingClientRect()
        if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close()
      }
    }
    addEventListener('hashchange',close)
    addEventListener('pagehide',close)
    function badges(member,count){
      const mine=find('[data-nav="mine"]'),counter=find('#touchCount')
      mine.href=route(member?.admin?'inbox':'mine')
      const label=mine.querySelector('.touchLabel')
      const name=t(member?.admin?'미확인 요청':'내 견적')
      if(label.dataset.name!==name){label.textContent=name;label.dataset.name=name}
      counter.hidden=!member||!count
      counter.textContent=count>99?'99+':String(count||0)
      find('#touchAdmin').hidden=!!member?.admin
    }
    return {badges}
  }
  window.redTouch={make}
  const root=document.getElementById('touchShell')
  if(root)window.redTouch.board=make(root)
})()
