'use strict';
const $ = (selector, parent = document) => parent.querySelector(selector)
const main = $('#main')
const icon = (name, size=20) => `<svg aria-hidden="true" width="${size}" height="${size}" class="ico"><use href="/quotes/icons.svg#${name}"></use></svg>`
const html = v => String(v ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[ch]))
const day = (ts=Date.now()) => new Date(ts+32400000).toISOString().slice(0,10)
const dateLabel = ts => day(ts).replaceAll('-','.')
const num = id => String(id).padStart(5,'0')
const money = amt => Number(amt).toLocaleString('ko-KR')+'원'
const sizeText = n => n>=1048576 ? (n/1048576).toFixed(1)+' MB' : Math.max(1,Math.ceil(n/1024))+' KB'
const formats = 'step stp stl iges igs x_t x_b obj 3mf sldprt sldasm prt catpart 3dm dwg dxf pdf png jpg jpeg zip'.split(' ')
const choices = {
  print: {name:'3D 프린팅', sub:'시제품 · 소량 제작', materials:['레진','나일론 (PA12)','ABS','PLA','PETG','TPU','금속'],opt:'출력 방식', options:['SLA','SLS','FDM','MJF','DLP','금속 3D 프린팅']},
  cnc: {name:'CNC 가공', sub:'금속 · 플라스틱 정밀 가공', materials:['알루미늄 6061','알루미늄 7075','스테인리스 304','스테인리스 316','황동','철강','POM','PC','ABS'],opt:'표면 처리',options:['가공 상태 그대로','아노다이징','도금','도장','샌드블라스트','연마']},
  mold: {name:'금형 제작', sub:'사출 금형 설계 · 제작', materials:['ABS','PP','PC','PC+ABS','PE','POM','PA6','PA66','TPE','TPU','PMMA'],opt:'캐비티 수',options:['1개','2개','4개','8개','16개 이상']},
}
const kinds = Object.keys(choices)
const statuses=['접수 완료','검토 중','견적 완료']
const badge = state=>`<span class="badge s${state}">${statuses[state]}</span>`
const moldText='금형은 리덕트가 직접 설계하고 중국에서 제작합니다. 견적은 중국 제작 기준으로 산정하며, 베이스 몰드를 포함한 금형을 한국으로 들여와 공급합니다.'
const notices=[
  {title:'견적 요청을 위한 3D 데이터 및 도면 업로드 안내',kind:'',text:`<p>3D 모델은 STEP, IGES, Parasolid 형식을 권장합니다. 3D 프린팅은 STL 또는 OBJ도 가능합니다. 치수와 공차, 표면 처리 기준이 표시된 2D 도면이 있다면 함께 첨부해 주세요.</p><p>한 게시글에 최대 6개, 합계 20MB까지 첨부할 수 있습니다. 파일이 더 크면 ZIP으로 압축하거나 <a href="mailto:contact@reduct.co.kr">contact@reduct.co.kr</a>로 전달 방법을 문의해 주세요.</p><p>지원 형식<br>${formats.join(' · ').toUpperCase()}</p>`},
  {title:'금형 제작 기준 및 국내 이관 안내',kind:'mold',text:`<p>${moldText}</p><p>금형 이관이 필요하면 글 작성 시 ‘금형 이관 필요’를 선택해 주세요. 이관할 업체와 지역, 사용 예정 사출기 사양이 정해졌다면 요청 사항에 적어 주세요.</p><p>부식(에칭)을 원하시면 적용 부위와 패턴 번호 또는 참고 사진을 첨부해 주세요.</p>`}
]
const questions=[
  {title:'견적은 어떻게 요청하나요?',text:'회원가입 후 제작 방식을 선택하세요. 도면과 제작 사양을 입력해 비공개 글을 등록하면 리덕트 담당자가 직접 검토합니다. 공법이 다르면 글을 따로 작성해 주세요.'},
  {title:'도면과 견적 금액은 누가 볼 수 있나요?',text:'신청자와 리덕트 담당자만 제목, 본문, 첨부파일, 답변을 볼 수 있습니다. 전체 목록에는 접수번호, 제작 방식, 등록일, 진행 상태가 표시됩니다.'},
  {title:'견적 답변은 어디에서 확인하나요?',text:'로그인 후 내 견적에서 작성한 글을 여세요. 견적이 완료되면 해당 글에서 금액, 납기와 답변을 확인할 수 있습니다. 추가로 궁금한 사항은 같은 글에 댓글로 남겨 주세요.'},
  {title:'소재가 정해지지 않아도 되나요?',text:'소재 또는 세부 사양에서 ‘협의 필요’를 선택한 후 부품 용도와 필요한 특성을 알려 주세요. 리덕트가 적합한 사양을 검토합니다.'},
  {title:'견적 글을 삭제할 수 있나요?',text:'작성한 글 하단에서 삭제할 수 있습니다. 첨부파일과 모든 댓글도 함께 삭제됩니다. 기존 견적을 보관하려면 먼저 글에서 인쇄를 선택해 PDF로 저장하세요.'}
]
let member = null, generation = 0, toastTimer, pending = false, isKnown = false
let filters = {kind:'',state:'',term:'',page:1}
let previous = ''
const go = route=>{if(location.hash==='#'+route) render(); else location.hash=route}
function toast(str){
  const el=$('#toast');el.textContent=str;el.hidden=false
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,4000)
}
async function api(query='', data){
  const response=await fetch('/api/quotes'+query,{cache:'no-store',credentials:'same-origin',
    ...(data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})})
  const result=await response.json().catch(()=>null)
  if(!response.ok || !result){
    if(response.status===401){member=null;header()}
    throw new Error(result?.message || '서버 연결을 확인한 후 다시 시도해 주세요.')
  }
  return result
}
const post = data=>api('',data)
function header(){
  $('#user').innerHTML=member
    ? `<a href="${member.admin?'#board':'#account'}">${icon('UserRound',18)}<b>${member.admin?'담당자':html(member.name)+' 님'}</b></a><button id="logout">로그아웃</button>`
    : `<a href="#login">${icon('UserRound',18)}로그인</a><a class="join" href="#signup">회원가입</a>`
  const out=$('#logout')
  if(out)out.onclick=async()=>{
    if(member.admin && !await confirmAction('담당자 로그아웃','프로젝트 관리 화면에서도 함께 로그아웃됩니다.','로그아웃'))return
    try{await post({action:'logout'});member=null;header();go('board');toast('로그아웃했습니다.')}catch(e){toast(e.message)}
  }
}
function confirmAction(title, message, action, danger=false){
  const box=$('#confirmBox')
  box.innerHTML=`<form method="dialog"><h2 id="boxTitle">${html(title)}</h2><p>${html(message)}</p><div class="actions"><button class="btn" value="no" autofocus>취소</button><button class="btn ${danger?'danger':'primary'}" value="yes">${html(action)}</button></div></form>`
  box.returnValue=''
  box.showModal()
  return new Promise(resolve=>box.onclose=()=>resolve(box.returnValue==='yes'))
}
function shell(title,subtitle,body,cls=''){
  document.title=title+' | 리덕트 REDUCT'
  main.innerHTML=`<section class="wrap inner ${cls}"><div class="pagehead"><h1>${html(title)}</h1>${subtitle?`<p>${subtitle}</p>`:''}</div>${body}</section>`
}
function errorPanel(message){return `<div class="empty" role="alert">${icon('CircleAlert',30)}<p>${html(message)}</p><button class="btn" id="retry">다시 시도</button></div>`}
const hero=`<section class="hero"><div class="wrap">
  <p class="kicker">REQUEST FOR QUOTATION</p><h1>제조 견적 게시판</h1>
  <p class="description">3D 데이터와 제작 사양을 올려주시면<br>리덕트가 직접 검토해 견적을 드립니다.</p>
</div></section>`
const cards=`<section class="wrap services" aria-label="제작 방식별 견적 요청">${kinds.map(k=>`
  <a class="service" href="#write/${k}"><span class="part ${k}" aria-hidden="true"></span><span class="serviceText"><strong>${choices[k].name}</strong><span class="sub">${choices[k].sub}</span><span class="cta">견적 요청 ${icon('Plus',16)}</span></span></a>`).join('')}</section>`

function board(mine){
  document.title=(mine?'내 견적':'제조 견적 게시판')+' | 리덕트 REDUCT'
  main.innerHTML=`${mine?'':hero+cards}<section class="wrap listings ${mine?'mine':''}" id="list">
    <div class="sectiontop"><h2>${mine?'내 견적':member?.admin?'견적 관리':'견적 요청 내역'}</h2>
    <div class="tools"><form id="search" role="search"><input type="search" maxlength="80" aria-label="접수번호 또는 내 글 제목 검색" placeholder="${member?.admin?'접수번호 또는 제목 검색':'접수번호 또는 내 글 검색'}" value="${html(filters.term)}"><button aria-label="검색">${icon('Search',19)}</button></form>
    <a class="btn primary writeLink" href="#write">${icon('SquarePen',18)}견적 글쓰기</a></div></div>
    <div class="tabs"><div class="tablist" aria-label="제작 방식">${['',...kinds].map(k=>`<button data-kind="${k}" aria-pressed="${filters.kind===k}">${k?choices[k].name:'전체'}</button>`).join('')}</div>
    <label class="selectwrap"><select id="state" aria-label="진행 상태"><option value="">전체 상태</option>${statuses.map((s,i)=>`<option value="${i}" ${filters.state===String(i)?'selected':''}>${s}</option>`).join('')}</select>${icon('ChevronDown',16)}</label></div>
    <div id="results" aria-live="polite" aria-busy="true"></div>
    <div class="security">${icon('ShieldCheck',18)}글 내용과 첨부파일은 작성자와 리덕트 담당자만 볼 수 있습니다.</div>
  </section>`
  $('#search').onsubmit=e=>{e.preventDefault();filters.term=$('#search input').value.trim();refresh()}
  $('#search input').onsearch=e=>{if(!e.target.value && filters.term){filters.term='';refresh()}}
  $('#state').onchange=e=>{filters.state=e.target.value;refresh()}
  const tabs = main.querySelectorAll('[data-kind]')
  tabs.forEach(btn=>btn.onclick=()=>{
    filters.kind=btn.dataset.kind;tabs.forEach(el=>el.setAttribute('aria-pressed',String(el===btn)));refresh()
  })
  function refresh(){filters.page=1;loadBoard(mine)}
  loadBoard(mine)
}
let queryId=0
async function loadBoard(mine){
  const result=$('#results'), id=++queryId
  const pinned=mine||filters.state?[]:notices.filter(n=>(!n.kind||!filters.kind||n.kind===filters.kind)&&n.title.toLowerCase().includes(filters.term.toLowerCase()))
  result.setAttribute('aria-busy','true')
  try{
    const data=await api('?'+new URLSearchParams({...filters,mine:mine?1:0}))
    if(!result.isConnected||id!==queryId)return
    member=data.member;isKnown=true;header()
    if(!mine) $('.sectiontop h2').textContent=member?.admin?'견적 관리':'견적 요청 내역'
    let pages=Math.ceil(data.count/10),last=Math.min(pages,Math.max(5,filters.page+2))
    if(filters.page>Math.max(1,pages)){filters.page=1;return loadBoard(mine)}
    const pageNumbers=Array.from({length:Math.min(pages,5)},(_,i)=>Math.max(1,last-4)+i)
    const isEmpty=!data.items.length
    result.innerHTML=`<div class="gridrow titles"><span>번호</span><span>제작 방식</span><span>제목</span><span>등록일</span><span>진행 상태</span></div>
      ${pinned.map(n=>`<a class="gridrow notice" href="#guide/${notices.indexOf(n)}"><span class="noticeTag">${icon('Megaphone',17)}공지</span><span class="subject">${n.title}</span><span>리덕트</span></a>`).join('')}
      ${data.items.map(row=>`<a class="gridrow record" href="#view/${row.id}"><span class="number">${num(row.id)}</span><span class="kind">${choices[row.kind].name}</span>
      <span class="subject">${icon('LockKeyhole',15)}<b>${html(row.title || '비공개 견적 요청입니다.')}</b>${row.mine?'<small>내 글</small>':''}</span>
      <time>${dateLabel(row.created)}</time><span>${badge(row.state)}</span></a>`).join('')}
      ${isEmpty?`<div class="empty">${icon('ClipboardList',32)}<p>${filters.term||filters.state||filters.kind?'조건에 맞는 견적 요청이 없습니다.':mine?'아직 작성한 견적 글이 없습니다.':'아직 등록된 견적 요청이 없습니다.'}</p>${filters.term||filters.state||filters.kind?'<button class="textbtn" id="reset">검색 조건 초기화</button>':'<a class="textbtn" href="#write">첫 견적 요청하기</a>'}</div>`:''}
      ${pages>1?`<div class="pages"><button data-page="${filters.page-1}" aria-label="이전" ${filters.page===1?'disabled':''}>${icon('ChevronLeft')}</button>${pageNumbers.map(p=>`<button data-page="${p}" aria-current="${p===filters.page?'page':'false'}">${p}</button>`).join('')}<button data-page="${filters.page+1}" aria-label="다음" ${filters.page===pages?'disabled':''}>${icon('ChevronRight')}</button></div>`:''}`
    result.querySelectorAll('[data-page]').forEach(btn=>btn.onclick=()=>{filters.page=+btn.dataset.page;loadBoard(mine);$('#list').scrollIntoView()})
    if($('#reset'))$('#reset').onclick=()=>{filters={kind:'',state:'',term:'',page:1};board(mine);$('#list').scrollIntoView()}
  }catch(err){
    if(!result.isConnected||id!==queryId)return
    result.innerHTML=errorPanel(err.message)
    $('#retry').onclick=()=>loadBoard(mine)
  }finally{if(id===queryId)result.setAttribute('aria-busy','false')}
}


const errorSlot='<p class="error" role="alert" hidden></p>'
function showError(message){
  const p=$('.error')
  if(!p)return toast(message)
  p.textContent=message;p.hidden=false;p.scrollIntoView({block:'nearest'})
}
const privacyText=`<p>주식회사 리덕트는 회원 식별과 로그인에 이름, 이메일, 비밀번호를 사용합니다. 회사명은 선택 사항이며 비밀번호는 복원할 수 없는 해시로 저장합니다. 회원 정보는 탈퇴할 때 삭제합니다.</p>
<p>견적 검토와 답변을 위해 회원 정보 중 이름, 회사명, 이메일과 게시글, 제작 사양, 첨부 도면을 이용합니다. 전화번호는 선택 사항입니다. 글과 첨부파일은 글을 삭제할 때 함께 지웁니다. 등록하지 않은 임시 첨부파일은 1시간 후 만료됩니다.</p>
<p>필수 정보 제공에 동의하지 않으면 회원가입 또는 견적 요청을 할 수 없습니다. 열람·정정·삭제 문의는 <a href="mailto:contact@reduct.co.kr">contact@reduct.co.kr</a>로 보내 주세요.</p>`
const consent=`<div class="consent"><label class="check"><input type="checkbox" name="agree" required>개인정보 수집 및 이용에 동의합니다. (필수)</label><details><summary>내용 보기</summary>${privacyText}</details></div>`
function auth(signup,target='board'){
  if(member)return go('board')
  const name=signup?'회원가입':'로그인'
  const suffix=target==='board'?'':'/'+target
  $('#user .join').href='#signup'+suffix
  $('#user a').href='#login'+suffix
  const loginNote=target.startsWith('write')?'견적 글을 작성하려면 로그인해 주세요.':target.startsWith('view')?'내 게시글은 로그인 후 확인할 수 있습니다.':'리덕트 회원 계정으로 로그인하세요.'
  shell(name,signup?'회원가입 후 비공개 견적 글을 쓸 수 있습니다.':loginNote,`
    <form id="auth" class="fields vertical">
      ${signup?'<label>이름<input name="name" autocomplete="name" placeholder="이름을 입력하세요" maxlength="50" required></label><label>회사명 <small>선택</small><input name="company" autocomplete="organization" maxlength="100" placeholder="회사명 또는 소속"></label>':''}
      <label>이메일<input type="email" name="email" maxlength="254" autocomplete="username" placeholder="name@company.com" required></label>
      <label>비밀번호<span class="pass"><input type="password" name="password" minlength="10" maxlength="128" placeholder="${signup?'10자 이상 입력하세요':'비밀번호를 입력하세요'}" autocomplete="${signup?'new-password':'current-password'}" required><button type="button" aria-label="비밀번호 표시">${icon('Eye',19)}</button></span></label>
      ${signup?'<label>비밀번호 확인<input type="password" name="again" minlength="10" maxlength="128" placeholder="비밀번호를 한 번 더 입력하세요" autocomplete="new-password" required></label>'+consent:''}
      ${errorSlot}<button class="btn primary big" type="submit">${name}</button>
    </form>
    <p class="switch">${signup?'이미 계정이 있으신가요?':'아직 리덕트 회원이 아니신가요?'} <a class="textbtn" href="#${signup?'login':'signup'}${suffix}">${signup?'로그인':'회원가입'}</a></p>`,'auth')
  const form=$('#auth'),toggle=$('.pass button')
  toggle.onclick=()=>{
    const pw=form.elements.password, show=pw.type==='password'
    pw.type=show?'text':'password';toggle.innerHTML=icon(show?'EyeOff':'Eye',19)
    toggle.setAttribute('aria-label',show?'비밀번호 숨기기':'비밀번호 표시')
  }
  form.onsubmit=async e=>{
    e.preventDefault()
    const data=Object.fromEntries(new FormData(form)),submit=$('[type=submit]',form)
    if(signup && data.password!==data.again)return showError('입력한 비밀번호가 일치하지 않습니다.')
    delete data.again
    if(signup)data.agree=true
    submit.disabled=true;$('.error').hidden=true
    try{
      const res=await post({action:signup?'signup':'login',...data})
      member=res.member;isKnown=true;header();go(target)
      toast(signup?'회원가입이 완료되었습니다.':'로그인했습니다.')
    }catch(err){showError(err.message)}
    finally{submit.disabled=false}
  }
}
function account(){
  shell('회원 정보','',`<dl class="rows">${row('이름',member.name)}${row('회사명',member.company||'미입력')}${row('이메일',member.email)}</dl>
    <a href="#mine" class="btn primary big">내 견적 확인</a>
    <details class="withdraw"><summary>회원 탈퇴</summary>
      <p>작성한 글을 모두 삭제한 뒤 비밀번호를 입력해 주세요. 탈퇴하면 회원 정보가 삭제됩니다.</p>
      <form class="fields vertical"><label>비밀번호<input name="password" type="password" required autocomplete="current-password"></label>${errorSlot}<button class="btn">회원 탈퇴</button></form>
    </details>`,'auth')
  $('.withdraw form').onsubmit=async e=>{
    e.preventDefault()
    const password=e.target.elements.password.value
    if(!await confirmAction('회원 탈퇴','계정을 삭제하면 복구할 수 없습니다. 탈퇴하시겠어요?','탈퇴',true))return
    try{await post({action:'withdraw',password});member=null;header();go('board');toast('탈퇴했습니다.')}catch(err){showError(err.message)}
  }
}
function guide(selected){
  const entries=[...notices,...questions]
  shell('이용 안내','견적 글 작성부터 답변 확인까지 필요한 내용을 확인하세요.',`<div class="guides">${entries.map((entry,i)=>`<details ${i===Number(selected)?'open':''}><summary>${html(entry.title)}${icon('ChevronDown')}</summary><div>${i<notices.length?entry.text:'<p>'+html(entry.text)+'</p>'}</div></details>`).join('')}</div><div class="actions"><a href="#board" class="btn">게시판 목록</a><a href="#write" class="btn primary">${icon('SquarePen',18)}견적 글쓰기</a></div>`)
}
const optionField=(title,name,options)=>`<div><label>${title}<select name="${name}" required>
  <option value="">선택해 주세요</option>${[...options,'협의 필요','직접 입력'].map(v=>`<option>${v}</option>`).join('')}</select></label>
  <input class="custom" aria-label="${title} 직접 입력" name="${name}Text" maxlength="100" hidden placeholder="직접 입력해 주세요"></div>`
const chunkBytes=1048576
const dataOf = blob=>new Promise((resolve,reject)=>{
  const reader=new FileReader()
  reader.onload=()=>resolve(reader.result.split(',')[1])
  reader.onerror=()=>reject(new Error('파일을 읽을 수 없습니다.'))
  reader.readAsDataURL(blob)
})
async function upload(items,report){
  const total=items.reduce((n,x)=>n+x.file.size,0)
  let sent=0
  for(const item of items){
    const {file,key}=item
    if(!item.sent || Date.now()-item.sent>3000000){
      for(let offset=0,index=0;offset<file.size;offset+=chunkBytes,index++){
        const slice=file.slice(offset,offset+chunkBytes)
        await post({action:'upload',key,name:file.name,size:file.size,index,data:await dataOf(slice)})
        sent+=slice.size;report(Math.floor(sent*100/total))
      }
      item.sent=Date.now()
    }else sent+=file.size
  }
  return items.map(x=>x.key)
}
function write(start){
  let kind=kinds.includes(start)?start:'mold'
  shell('견적 글쓰기','작성자와 리덕트 담당자만 열람할 수 있는 비공개 글입니다.',`
  <form id="write" class="fields">
    <fieldset><legend>제작 방식</legend>
      <div class="radios">${kinds.map(k=>`<label><input type="radio" name="kind" value="${k}" ${k===kind?'checked':''}>${choices[k].name}</label>`).join('')}</div>
      <div class="info" id="moldInfo">${icon('Box',22)}<p>${moldText}</p></div>
      <label>제목<input name="title" required maxlength="100" placeholder="예) 센서 하우징 시제품 견적 요청"></label>
    </fieldset>
    <fieldset><legend>3D 데이터 및 도면 <small>필수</small></legend>
      <input type="file" id="attachments" multiple hidden accept="${formats.map(x=>'.'+x).join(',')}">
      <button type="button" id="drop">${icon('CloudUpload',34)}<strong>파일을 끌어 놓거나 클릭해 첨부하세요</strong><span>STEP, STL, IGES, X_T, DWG, PDF, ZIP 등 · 최대 6개, 합계 20MB</span><b>파일 선택</b></button>
      <p id="fileError" class="error" hidden role="alert"></p>
      <div id="files"></div>
      <details class="format"><summary>지원 파일 형식 전체 보기</summary><p>${formats.join(' · ').toUpperCase()}</p></details>
    </fieldset>
    <fieldset><legend>제작 사양</legend><div id="specs"></div>
      <div class="pair"><label>희망 납기일 <small>미정이면 협의</small><input type="date" name="due" min="${day()}"></label>
      <label>연락처 <small>선택</small><input name="phone" type="tel" maxlength="40" placeholder="010-0000-0000" autocomplete="tel"></label></div>
      <label>요청 사항 <small>선택</small><textarea name="note" rows="5" maxlength="3000" placeholder="제품 용도, 주요 치수와 공차, 색상 등 검토에 필요한 내용을 남겨 주세요."></textarea></label>
    </fieldset>
    <div class="author">${icon('UserRound',18)}${html(member.name)} <span>${html(member.email)}</span></div>
    ${consent}${errorSlot}
    <div class="actions"><a href="#board" class="btn">취소</a><button type="submit" class="btn primary">${icon('LockKeyhole',17)}비공개 글 등록</button></div>
  </form>`)
  const form=$('#write'),fileInput=$('#attachments'),drop=$('#drop'),files=[],fields=form.elements
  function specs(){
    const mode=choices[kind],mold=kind==='mold'
    $('#moldInfo').hidden=!mold
    $('#specs').innerHTML=`<div class="pair">
      ${optionField(mold?'사출 소재':'소재','material',mode.materials)}
      <label>${mold?'금형 수량 (세트)':'제작 수량 (개)'}<input type="number" name="quantity" min="1" max="99999999" step="1" value="1" required></label>
      ${optionField(mode.opt,'option',mode.options)}
      ${mold?`<label>부식(에칭) 여부<select name="etching" required><option value="">선택해 주세요</option><option>필요</option><option>불필요</option><option>협의</option></select></label>`:''}</div>
      ${mold?`<label id="texture" hidden>부식 부위 및 패턴 <small>선택</small><input name="texture" maxlength="150" placeholder="예) 제품 외관 전체, 지정 패턴 번호"></label>
      <label class="check transfer"><input name="transfer" type="checkbox">금형 이관 필요</label>
      <p class="muted">금형을 지정한 업체로 이관하려면 체크하고 요청 사항에 이관 장소를 적어 주세요.</p>`:''}`
    for(const key of ['material','option']){
      fields[key].onchange=()=>{
        const custom=fields[key+'Text']
        custom.hidden=fields[key].value!=='직접 입력'
        custom.required=!custom.hidden
        if(!custom.hidden)custom.focus()
      }
    }
    if(mold)fields.etching.onchange=()=>$('#texture').hidden=fields.etching.value!=='필요'
  }
  specs()
  form.querySelectorAll('[name=kind]').forEach(r=>r.onchange=()=>{kind=r.value;specs()})
  function fileList(){
    $('#files').innerHTML=files.map(({file},i)=>`<div class="file">${icon('FileBox',20)}<b>${html(file.name)}</b><span>${sizeText(file.size)}</span><button type="button" data-i="${i}" aria-label="${html(file.name)} 제거">${icon('X',18)}</button></div>`).join('')
    form.querySelectorAll('[data-i]').forEach(btn=>btn.onclick=()=>{files.splice(+btn.dataset.i,1);$('#fileError').hidden=true;fileList()})
  }
  function fileError(message){
    const box=$('#fileError');box.textContent=message;box.hidden=false;box.scrollIntoView({block:'center'})
  }
  function add(input){
    $('#fileError').hidden=true
    for(const file of input){
      if(files.length>=6 || files.reduce((n,x)=>n+x.file.size,0)+file.size>20*chunkBytes){fileError('최대 6개, 합계 20MB까지 첨부할 수 있습니다.');break}
      if(!file.size || file.name.length>180 || !file.name.includes('.') || !formats.includes(file.name.split('.').pop().toLowerCase())){fileError(file.name+' 파일의 형식과 용량을 확인해 주세요.');continue}
      if(files.some(x=>x.file.name===file.name&&x.file.size===file.size)){fileError('같은 이름과 크기의 파일이 이미 있습니다.');continue}
      files.push({file,key:crypto.randomUUID()})
    }
    fileList()
  }
  fileInput.onchange=()=>{add(fileInput.files);fileInput.value=''}
  drop.onclick=()=>fileInput.click()
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('drag')}
  drop.ondragleave=()=>drop.classList.remove('drag')
  drop.ondrop=e=>{e.preventDefault();drop.classList.remove('drag');if(!pending)add(e.dataTransfer.files)}
  form.onsubmit=async e=>{
    e.preventDefault()
    if(pending)return
    if(files.length===0)return fileError('3D 데이터나 도면을 한 개 이상 첨부해 주세요.')
    const v=Object.fromEntries(new FormData(form))
    const details={material:v.material==='직접 입력'?v.materialText:v.material,quantity:Number(v.quantity),option:v.option==='직접 입력'?v.optionText:v.option,due:v.due,note:v.note,phone:v.phone}
    if(!v.title.trim() || !details.material.trim() || !details.option.trim())return showError('제목과 제작 사양을 확인해 주세요.')
    if(kind==='mold')Object.assign(details,{transfer:!!v.transfer,etching:v.etching,texture:v.etching==='필요'?v.texture:''})
    const confirmText=`${choices[kind].name} · ${details.material} · ${details.quantity}${kind==='mold'?'세트':'개'}\n${kind==='mold'?'부식 '+v.etching+' · 이관 '+(v.transfer?'필요':'불필요')+'\n':''}첨부파일 ${files.length}개와 함께 비공개로 등록합니다.`
    if(!await confirmAction('견적 글을 등록할까요?',confirmText,'등록하기'))return
    const submit=$('[type=submit]',form)
    pending=true;form.inert=true;$('.error').hidden=true
    submit.textContent='파일 전송 중 0%'
    try{
      const keys=await upload(files,n=>submit.textContent='파일 전송 중 '+n+'%')
      submit.textContent='등록 중…'
      const result=await post({action:'create',kind,title:v.title,details,files:keys,agree:!!v.agree})
      filters={kind:'',state:'',term:'',page:1}
      go('view/'+result.id);toast('견적 요청을 접수했습니다.')
    }catch(err){showError(err.message)}
    finally{pending=false;form.inert=false;submit.textContent='비공개 글 등록'}
  }
}


const row=(name,value)=>`<div><dt>${html(name)}</dt><dd>${html(value)}</dd></div>`
async function download(id,file,button){
  const parts=[]
  button.disabled=true
  try{
    for(let i=0;i<Math.ceil(file.size/chunkBytes);i++){
      const part=await api('?'+new URLSearchParams({id,file:file.key,index:i}))
      const data=atob(part.data)
      const bytes=new Uint8Array(data.length)
      for(let j=0;j<bytes.length;j++)bytes[j]=data.charCodeAt(j)
      parts.push(bytes)
    }
    const blob=new Blob(parts,{type:'application/octet-stream'})
    if(blob.size!==file.size)throw new Error('파일 전송이 완료되지 않았습니다. 다시 시도해 주세요.')
    const url=URL.createObjectURL(blob),link=document.createElement('a')
    link.href=url;link.download=file.name;document.body.append(link);link.click();link.remove()
    setTimeout(()=>URL.revokeObjectURL(url),60000)
  }catch(err){toast(err.message)}
  finally{button.disabled=false}
}
async function detail(id,current){
  const q=await api('?id='+id)
  if(current!==generation)return
  const d=q.details,mold=q.kind==='mold',staff=member.admin
  const answers=q.replies.map(reply=>`<article class="answer ${reply.amount?'price':''}"><div>${reply.reviewer?'리덕트 담당자':'작성자'}<time>${dateLabel(reply.created)}</time></div>
    ${reply.amount?`<h3>견적 금액 <strong>${money(reply.amount)}</strong></h3>${reply.lead?`<p>예상 납기　${html(reply.lead)}</p>`:''}`:''}
    <p>${html(reply.message)}</p></article>`).join('')
  shell(q.title,`<span class="meta">${badge(q.state)} ${choices[q.kind].name} <i></i> No. ${num(q.id)} <i></i> ${dateLabel(q.created)}</span>`,`
    <div class="docTools"><button id="print">${icon('Printer',17)}인쇄</button><button id="delete">${icon('Trash2',17)}글 삭제</button></div>
    <h2>제작 사양</h2><dl class="rows">
    ${row('의뢰인',[d.name,d.company].filter(Boolean).join(' · '))}${row('연락처',[d.email,d.phone].filter(Boolean).join(' · '))}
    ${row(mold?'사출 소재':'소재',d.material)}${row(mold?'금형 수량':'수량',d.quantity.toLocaleString('ko-KR')+(mold?'세트':'개'))}
    ${row(choices[q.kind].opt,d.option)}${mold?row('부식(에칭)',[d.etching,d.texture].filter(Boolean).join(' · '))+row('금형 이관',d.transfer?'필요':'불필요'):''}
    ${row('희망 납기일',d.due||'협의')+row('요청 사항',d.note||'없음')}</dl>
    ${mold?`<div class="info">${icon('Box',22)}<p>${moldText}</p></div>`:''}
    <h2>첨부파일</h2>${q.files.map((f,i)=>`<button class="file" data-file="${i}" aria-label="${html(f.name)} 다운로드">${icon('Paperclip',18)}<b>${html(f.name)}</b><span>${sizeText(f.size)}</span>${icon('Download',19)}</button>`).join('')}
    <h2>견적 및 답변</h2>${answers||'<p class="muted">리덕트 담당자가 검토 후 이곳에 답변을 남깁니다.</p>'}
    <form id="reply" class="fields vertical">
      ${staff?`<label class="check"><input type="checkbox" name="quote" checked>견적 금액 포함</label>
      <div class="pair" id="cost">
        <label>견적 금액 (원)<input type="number" min="1" max="999999999999" step="1" required name="amount"></label>
        <label>예상 납기<input name="lead" maxlength="80" placeholder="예) 발주 후 4주"></label>
      </div>`:''}
      <label>${staff?'담당자 답변':'추가 문의'}<textarea name="message" rows="4" maxlength="3000" required placeholder="${staff?'부가세 포함 여부, 견적 조건 또는 확인이 필요한 사항을 입력하세요.':'추가로 문의할 내용을 적어 주세요.'}"></textarea></label>
      ${errorSlot}<div class="actions"><a class="btn" href="#${staff?'board':'mine'}">목록</a>${staff&&q.state===0?'<button id="review" class="btn" type="button">검토 시작</button>':''}<button class="btn primary" type="submit">${staff?'답변 등록':'문의 등록'}</button></div>
    </form>`,'detail')
  $('#print').onclick=()=>window.print()
  $('#delete').onclick=async()=>{
    if(!await confirmAction('견적 글을 삭제할까요?','첨부한 파일과 답변도 삭제되며 복구할 수 없습니다.','삭제',true))return
    try{await post({action:'delete',id:q.id});go(staff?'board':'mine');toast('삭제했습니다.')}catch(err){toast(err.message)}
  }
  main.querySelectorAll('[data-file]').forEach(el=>el.onclick=()=>download(q.id,q.files[el.dataset.file],el))
  const form=$('#reply')
  if(staff){
    form.elements.quote.onchange=e=>{
      $('#cost').hidden=!e.target.checked;form.elements.amount.required=e.target.checked
    }
    if($('#review'))$('#review').onclick=async()=>{
      try{await post({action:'review',id:q.id});$('.meta .badge').outerHTML=badge(1);$('#review').remove();toast('검토 중으로 변경했습니다.')}catch(err){toast(err.message)}
    }
  }
  form.onsubmit=async e=>{
    e.preventDefault()
    const data=Object.fromEntries(new FormData(form)), payload={action:'reply',id:q.id,message:data.message}
    if(staff&&data.quote){
      payload.amount=+data.amount;payload.lead=data.lead
      if(!await confirmAction('견적 답변 등록',money(payload.amount)+'으로 견적을 등록하고 견적 완료로 변경합니다.','등록'))return
    }
    form.inert=true
    try{await post(payload);await detail(q.id,current);$('.answer:last-of-type')?.scrollIntoView({block:'center'});toast('등록했습니다.')}
    catch(err){showError(err.message)}finally{form.inert=false}
  }
}
async function render(){
  const current=++generation
  let route=location.hash.slice(1)||'board'
  const [view,part]=route.split('/')
  const needsMember=['write','account','mine','view'].includes(view)
  if(!/^(board|mine|login|signup|guide|privacy|write|view|account)(\/(mine|account|write|view|mold|print|cnc|\d+)){0,3}$/.test(route)){go('board');return}
  if((view==='mine'||view==='board') && previous!==view && previous!=='view')filters={kind:'',state:'',term:'',page:1}
  if(!member)header()
  previous=view
  window.scrollTo(0,0)
  main.innerHTML='<div class="loading" role="status">불러오는 중…</div>'
  document.querySelectorAll('[data-nav]').forEach(el=>{
    if((view==='write'?'board':view)===el.dataset.nav)el.setAttribute('aria-current','page')
    else el.removeAttribute('aria-current')
  })
  try{
    if(view!=='board'&&(!isKnown||needsMember)){
      const session=await api('?session=1')
      if(current!==generation)return
      member=session.member;header();isKnown=true
    }
    if(needsMember&&!member){auth(false,route);return}
    if(view==='login'||view==='signup'){
      if(member){go('board');return}
      return auth(view==='signup',route.split('/').slice(1).join('/')||'board')
    }
    if(view==='write')return write(part)
    if(view==='account'&&!member.admin)return account()
    if(view==='view'&&/^\d+$/.test(part))return await detail(Number(part),current)
    if(view==='guide')return guide(part)
    if(view==='privacy')return shell('개인정보 처리 안내','',`<div class="policy">${privacyText}</div><a class="btn" href="#board">게시판 목록</a>`)
    board(view==='mine')
  }catch(err){
    if(current!==generation)return
    shell('견적 게시판','',errorPanel(err.message)+'<a class="btn" href="#board">목록으로</a>')
    $('#retry').onclick=render
  }
}
window.addEventListener('hashchange',render)
window.addEventListener('pageshow',e=>{if(e.persisted)render()})
window.addEventListener('beforeunload',e=>{if(pending){e.preventDefault();e.returnValue=''}})
document.addEventListener('click',e=>{
  if(pending && e.target.closest('a,button')){e.preventDefault();e.stopPropagation();toast('파일 전송이 끝날 때까지 기다려 주세요.')}
},true)
header()
render()
