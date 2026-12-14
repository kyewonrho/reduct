'use strict'

// One project per tile. The unnumbered preview is for the grid only.
// The numbered files retain each project’s full set of views.
const caseProjects=[
  ["knuckle","자동차 너클 가공","CNC 가공","cnc",2],
  ["injection","사출 금형과 T0 샘플","금형","mold",4],
  ["board","PCB 샘플 제작","PCB","pcb",4],
  ["heat-sink","AL6061 방열판 가공 · 아노다이징","CNC 가공","cnc",1],
  ["truck","트럭 모형 3D 프린팅 · 조립","3D 프린팅","print",3],
  ["acrylic","PMMA 아크릴 케이스 가공","CNC 가공","cnc",2],
  ["gear","소형 기어 설계 · 제작","설계·제작","",1],
  ["heat-plate","방열 핀 플레이트 양면 가공","CNC 가공","cnc",2],
  ["exhibit","대형 반투명 전시품 제작","3D 프린팅","print",2],
  ["tool-transfer","금형 설계 · 제작 · 고객사 이관","금형","mold",2],
  ["anodized","AL6061 브래킷 가공 · 아노다이징","CNC 가공","cnc",1],
  ["edge","EDGE 함체 설계 · 제작 · 현장 조립","설계·제작","",2],
  ["micro","0.2mm 이하 미세 타공 프린팅","3D 프린팅","print",3],
  ["machined-set","원형 플레이트와 부품 세트","CNC 가공","cnc",1],
  ["machined-plate","사각 플레이트 가공","CNC 가공","cnc",2],
  ["camera","카메라 시제품 구조 설계","설계·제작","",1],
  ["automotive","자동차 납품 부품","CNC 가공","cnc",1],
  ["reverse","역설계 후 MJF PA12 프린팅","3D 프린팅","print",3],
  ["through-hole","중앙 홀과 단차 가공","CNC 가공","cnc",1],
  ["mdf","MDF 가공 · 도색","설계·제작","",1],
  ["turning","AL6061 원형 부품 CNC 가공","CNC 가공","cnc",1],
  ["blocks","AL6061 블록 가공 · 아노다이징","CNC 가공","cnc",1],
  ["machining","금속 부품 가공 공정","CNC 가공","cnc",1],
  ["plates","AL6061 판재 가공 · 아노다이징","CNC 가공","cnc",1]
].map(([id,title,category,kind,photos])=>({id,title,category,kind,photos}))
const caseFilters=['전체','CNC 가공','금형','3D 프린팅','PCB','설계·제작']
const casePictureCount='<svg class="ico" aria-hidden="true" viewBox="0 0 24 24" width="15" height="15"><rect x="7" y="3" width="14" height="14" rx="2"/><path d="M16 21H5a2 2 0 0 1-2-2V8"/></svg>'
function showCases(part){
  document.title='제조사례 | REDUCT'
  main.innerHTML=`<section class="wrap portfolio">
    <div class="portfolioHead">
      <h1>제조사례 <span id="portfolioCount" aria-live="polite"></span></h1>
      <a class="btn primary" href="#write">견적 요청 ${icon('Plus',18)}</a>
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
      <div class="caseBottom">
        <div id="caseThumbs" role="group" aria-label="사진 선택"></div>
        <a class="btn primary" id="caseQuote" href="#write">견적 요청 ${icon('Plus',18)}</a>
      </div>
    </dialog>
  </section>`
  const gallery=$('.caseGrid'),viewer=$('.caseViewer'),buttons=[...main.querySelectorAll('.caseFilters button')]
  const frame=$('#casePhoto'),stage=$('.caseStage'),next=$('#nextPhoto'),prev=$('#prevPhoto'),status=$('#photoStatus'),thumbs=$('#caseThumbs')
  let selected,position,start
  const picture=n=>'/quotes/work/'+selected.id+'-'+(n+1)+'.webp'
  function move(n){
    position=(n+selected.photos)%selected.photos
    frame.alt=selected.title+' 사진 '+(position+1)
    frame.src=picture(position)
    status.textContent=(position+1)+' / '+selected.photos
    thumbs.querySelectorAll('button').forEach((button,i)=>button.setAttribute('aria-pressed',String(position===i)))
  }
  function openProject(project){
    selected=project
    $('#caseCategory').textContent=project.category
    $('#caseTitle').textContent=project.title
    $('#caseQuote').href='#write'+(project.kind?'/'+project.kind:'')
    const single=project.photos===1
    next.hidden=prev.hidden=status.hidden=single
    thumbs.innerHTML=single?'':Array.from({length:project.photos},(_,i)=>`<button type="button" aria-label="사진 ${i+1}"><img src="${picture(i)}" alt=""></button>`).join('')
    thumbs.querySelectorAll('button').forEach((button,i)=>button.onclick=()=>move(i))
    move(0)
    viewer.showModal()
  }
  function filter(active){
    const items=caseProjects.filter(p=>active===0||p.category===caseFilters[active])
    $('#portfolioCount').textContent=items.length+'건'
    buttons.forEach((button,i)=>button.setAttribute('aria-pressed',String(active===i)))
    gallery.innerHTML=items.map((p,i)=>`<button class="caseItem" type="button" aria-label="${html(p.title)} 사진 ${p.photos}장 보기">
      <span class="caseCover" data-project="${p.id}">
        <img src="/quotes/work/${p.id}.webp" alt="${html(p.title)}" loading="${i<6?'eager':'lazy'}" decoding="async">
        ${p.photos>1?`<span class="caseQuantity">${casePictureCount} ${p.photos}</span>`:''}
      </span>
      <span class="caseLabel">${p.category}</span>
      <strong>${html(p.title)}</strong></button>`).join('')
    gallery.querySelectorAll('button').forEach((button,i)=>button.onclick=()=>openProject(items[i]))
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
  filter(0)
  if(part&&caseProjects[Number(part)-1])openProject(caseProjects[Number(part)-1])
}
