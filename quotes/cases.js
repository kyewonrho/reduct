'use strict'

function casePhotoURL(key,thumb=false){
  if(key.length===36)return '/api/quotes?caseImage='+encodeURIComponent(key)+(thumb?'&size=thumb':'')
  const file=thumb?key.replace(/-1$/,''):key
  return '/quotes/work/'+encodeURIComponent(file)+'.webp'
}
const caseFilters=['전체','CNC 가공','금형','3D 프린팅','PCB','설계·제작']
const casePictureCount='<svg class="ico" aria-hidden="true" viewBox="0 0 24 24" width="15" height="15"><rect x="7" y="3" width="14" height="14" rx="2"/><path d="M16 21H5a2 2 0 0 1-2-2V8"/></svg>'
async function showCases(part,current,active=0){
  const data=await api('?cases=1')
  if(current!==generation)return
  member=data.member
  isKnown=true
  header()
  const manage=member?.operator&&member.admin
  const caseProjects=data.projects
  document.title='제조사례 | REDUCT'
  main.innerHTML=`<section class="wrap portfolio">
    <div class="portfolioHead">
      <h1>제조사례 <span id="portfolioCount" aria-live="polite"></span></h1>
      ${manage?`<button class="btn primary" id="addCase">${icon("Plus",18)}사례 등록</button>`:`<a class="btn primary" href="#write">견적 요청 ${icon("Plus",18)}</a>`}
    </div>
    <div class="caseFilters" role="group" aria-label="제조사례 분류">
      ${caseFilters.map(label=>`<button aria-pressed="false">${label}</button>`).join('')}
    </div>
    <div class="caseGrid"></div>
    <dialog class="caseViewer" aria-labelledby="caseTitle">
      <div class="caseTop"><div><span id="caseCategory"></span><h2 id="caseTitle"></h2></div>
        <button type="button" aria-label="사진 닫기" id="caseClose" autofocus>${icon('X',25)}</button></div>
      <div class="caseStage">
        <img id="casePhoto" alt="" draggable="false">
        <button type="button" aria-label="이전 사진" id="prevPhoto">${icon('ChevronLeft',25)}</button>
        <button type="button" aria-label="다음 사진" id="nextPhoto">${icon('ChevronRight',25)}</button>
        <span id="photoStatus" aria-live="polite"></span>
      </div>
      <p id="caseBody" translate="no" hidden></p>
      <div class="caseBottom">
        <div id="caseThumbs" role="group" aria-label="사진 선택"></div>
        <a class="btn primary" id="caseQuote" href="#write">견적 요청 ${icon('Plus',18)}</a>
      </div>
    </dialog>
  </section>`
  const gallery=$('.caseGrid'),viewer=$('.caseViewer'),buttons=[...main.querySelectorAll('.caseFilters button')]
  const frame=$('#casePhoto'),stage=$('.caseStage'),next=$('#nextPhoto'),prev=$('#prevPhoto'),status=$('#photoStatus'),thumbs=$('#caseThumbs')
  let selected,position,start
  const picture=(n,thumb)=>casePhotoURL(selected.photos[n],thumb)
  function move(n){
    position=(n+selected.photos.length)%selected.photos.length
    frame.alt='사진 '+(position+1)
    frame.src=picture(position)
    status.textContent=(position+1)+' / '+selected.photos.length
    thumbs.querySelectorAll('button').forEach((button,i)=>{
      button.setAttribute('aria-pressed',String(position===i))
      if(i===position)thumbs.scrollLeft=button.offsetLeft-thumbs.offsetLeft-(thumbs.clientWidth-button.offsetWidth)/2
    })
  }
  function openProject(project){
    selected=project
    $('#caseCategory').textContent=project.category
    $('#caseTitle').translate=!project.version
    $('#caseTitle').textContent=project.title
    $('#caseBody').textContent=project.body
    $('#caseBody').hidden=!project.body
    $('#caseQuote').href='#write'+(project.kind?'/'+project.kind:'')
    const single=project.photos.length===1
    next.hidden=prev.hidden=status.hidden=single
    thumbs.innerHTML=single?'':project.photos.map((_,i)=>`<button type="button" aria-label="사진 ${i+1}"><img src="${picture(i,true)}" alt=""></button>`).join('')
    thumbs.querySelectorAll('button').forEach((button,i)=>button.onclick=()=>move(i))
    viewer.showModal()
    move(0)
    viewer.scrollTop=0
  }
  async function reload(id){
    await showCases(null,current,id?0:active)
    if(current!==generation)return
    if(id)main.querySelector('[data-project="'+CSS.escape(id)+'"]')?.closest('button').focus({preventScroll:false})
    toast(id?'제조사례를 저장했습니다.':'제조사례를 삭제했습니다.')
  }
  if(manage)$('#addCase').onclick=()=>editCase(null,reload)
  async function remove(project,button){
    if(!await confirmAction('제조사례를 삭제할까요?','이 사례와 등록한 사진이 목록에서 사라집니다. 삭제 후에는 복구할 수 없습니다.','삭제',true))return
    button.disabled=true
    try{
      await post({action:'caseDelete',id:project.id,version:project.version})
      try{await reload()}catch{toast('삭제했습니다. 새로고침해 목록을 확인해 주세요.')}
    }catch(e){toast(e.message)}
    finally{button.disabled=false}
  }
  function filter(index){
    active=index
    const items=caseProjects.filter(p=>active===0||p.category===caseFilters[active])
    $('#portfolioCount').textContent=items.length+'건'
    buttons.forEach((button,i)=>button.setAttribute('aria-pressed',String(active===i)))
    gallery.innerHTML=items.length?items.map((p,i)=>`<article>
      <button class="caseItem" type="button">
      <span class="caseCover" data-project="${html(p.id)}">
        <img src="${casePhotoURL(p.photos[0],true)}" alt="" loading="${i<6?'eager':'lazy'}" decoding="async">
        ${p.photos.length>1?`<span class="caseQuantity" aria-label="사진 ${p.photos.length}장">${casePictureCount} ${p.photos.length}</span>`:''}
      </span>
      <span class="caseLabel">${html(p.category)}</span>
      <strong ${p.version?'translate="no"':''}>${html(p.title)}</strong></button>
      ${manage?'<div class="caseTools"><button class="changeCase">수정</button><button class="removeCase">삭제</button></div>':''}
      </article>`).join(''):'<p class="empty">등록된 제조사례가 없습니다.</p>'
    gallery.querySelectorAll('article').forEach((card,i)=>{
      $('.caseItem',card).onclick=()=>openProject(items[i])
      if(manage){
        $('.changeCase',card).onclick=()=>editCase(items[i],reload)
        $('.removeCase',card).onclick=e=>remove(items[i],e.currentTarget)
      }
    })
  }
  buttons.forEach((button,index)=>button.onclick=()=>filter(index))
  next.onclick=()=>move(position+1)
  prev.onclick=()=>move(position-1)
  $('#caseClose').onclick=()=>viewer.close()
  viewer.onclick=e=>{if(e.target===viewer&&e.target.getBoundingClientRect){
    const r=viewer.getBoundingClientRect()
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)viewer.close()
  }}
  viewer.onkeydown=e=>{
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
      e.preventDefault()
      move(position+(e.key==='ArrowLeft'?-1:1))
    }
  }
  stage.ontouchstart=e=>{start=e.touches.length===1?e.touches[0]:null}
  stage.ontouchend=e=>{
    if(!start||!e.changedTouches.length)return
    const end=e.changedTouches[0],dx=end.clientX-start.clientX,dy=end.clientY-start.clientY
    if(Math.abs(dx)>42&&Math.abs(dx)>Math.abs(dy)*1.5)move(position+(dx>0?-1:1))
    start=null
  }
  filter(active)
  if(part&&caseProjects[Number(part)-1])openProject(caseProjects[Number(part)-1])
}
