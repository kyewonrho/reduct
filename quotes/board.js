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
const formats = kind => kind==='pcb'?['zip']:kind==='print'?['stp','step','stl']:['stp','step']
const allows = (kind,file)=>file.name.includes('.') && formats(kind).includes(file.name.split('.').pop().toLowerCase())
const extensions=kind=>formats(kind).join(' · ').toUpperCase()
const formatGuide='3D 프린팅은 STP, STEP, STL 파일을 받습니다. CNC 가공, 금형 제작, 금형 설계, 사출 최적화 설계는 STP 또는 STEP 파일만 첨부해 주세요. PCB 제작은 거버(Gerber) 파일을 하나의 ZIP으로 압축해 올려 주세요.'
const moldSpec={opt:'캐비티 수',options:['1개','2개','4개','8개','16개 이상']}
const choices = {
  print: {name:'3D 프린팅', sub:'시제품 · 소량 제작', opt:'출력 방식'},
  cnc: {name:'CNC', sub:'금속 · 플라스틱 정밀 가공', opt:'표면 처리'},
  mold: {name:'금형 제작',sub:'사출 금형 설계 · 제작',...moldSpec},
  tooling: {name:'금형 설계',sub:'금형 설계만 의뢰',...moldSpec},
  design: {name:'사출 최적화 설계',sub:'사출성 검토 · 형상 개선',opt:'설계 검토 범위',options:['사출성 종합 검토','두께 · 리브 · 보스 개선','구배 · 언더컷 개선','수축 · 변형 개선','금형 구조 단순화','원가 절감 검토']},
  pcb: {name:'PCB 제작',sub:'거버 데이터 기반 기판 제작',opt:'기판 사양',options:['1층','2층','4층','6층','8층','10층','12층']},
}
const leadTimes={print:'3~6일',cnc:'5~10일',mold:'설계 15일 · 금형 제작 35일 · T0 샘플 45일',tooling:'14~20일',design:'14~30일',pcb:'3~6일'}
const quantityUnit=kind=>kind==='mold'||kind==='tooling'?'세트':kind==='pcb'?'장':'개'
const leadLabel=kind=>'영업일 기준 '+leadTimes[kind]
const kinds = Object.keys(choices)
function badge(state){
  const stage=quoteStages.findIndex(item=>item.states.includes(state))
  return stage<0?'':`<span class="badge s${stage}">${quoteStages[stage].label}</span>`
}
function detailBadge(q){
  return `<span class="badge s${quoteProgressIndex(q)}">${quoteStageLabel(q)}</span>`
}
function stageOptions(){
  return '<option value="">전체 상태</option>'+quoteStages.map(({label},i)=>
    `<option value="${i}" ${filters.stage===String(i)?'selected':''}>${label}</option>`).join('')
}
const toolingText='금형 제작 없이 설계만 의뢰할 수 있습니다. 제품의 3D 데이터와 사출 소재, 캐비티 수를 알려 주세요. 사용하실 사출기 사양이나 원하는 도면 형식이 있으면 요청 사항에 적어 주세요.'
const designText='사출 양산에 맞춰 제품의 두께와 구배, 리브, 언더컷을 검토합니다. 개선하려는 부위와 현재 문제를 요청 사항에 적어 주세요.'
const pcbText='PCB 제작용 거버(Gerber) 파일과 드릴 데이터를 보드별로 하나의 ZIP 파일로 압축해 주세요. 부품 실장이 필요한 경우 요청 사항에 적어 주세요.'
const notices=[
  {title:'제작 방식별 3D 데이터 및 PCB 거버 파일 업로드 안내',kind:'',text:`<p>${formatGuide}</p><p>게시글당 최대 6개, 합계 20MB까지 첨부할 수 있습니다. 용량이 더 크면 <a href="mailto:contact@reduct.co.kr">contact@reduct.co.kr</a>로 전달 방법을 문의해 주세요.</p>`},
  {title:'금형 이관 및 부식 신청 안내',kind:'mold',text:`<p>금형 이관이 필요하면 글 작성 시 ‘금형 이관 필요’를 선택해 주세요. 이관할 업체와 지역, 사용 예정 사출기 사양이 정해졌다면 요청 사항에 적어 주세요.</p><p>부식(에칭)을 원하시면 적용 부위와 패턴 번호를 적어 주세요.</p>`}
]
const paymentNote='모두의창업 및 기타 정부과제, 법인카드 등 모든 카드 결제가 가능합니다.'
const paymentInfo='<div class="paymentNote">'+icon('CreditCard',21)+'<span>'+paymentNote+'</span></div>'
const questions=[
  {title:'견적을 받은 뒤 어떻게 발주하나요?',text:'내 견적에서 금액이 등록된 글을 열고 발주하기를 누르세요. 사업자등록증을 첨부하고 계좌이체나 카드결제를 선택하세요.\n\n'+cancellationGuide},
  {title:'계좌이체 후 언제 제조를 시작하나요?',text:'발주 내역의 하나은행 계좌로 송금한 다음 이체 완료 버튼을 눌러 주세요.\n'+transferTiming},
  {title:'카드 결제가 가능한가요?',text:paymentNote+'\n\n'+cardTiming+'\n카드번호와 유효기간은 엠터치 결제창에만 입력해 주세요.'},
  {title:'제작 방식별 평균 납기는 얼마인가요?',text:kinds.map(k=>choices[k].name+'　'+leadLabel(k)).join('\n')+'\n\n의뢰하신 건의 납기는 내 견적에서 확인하세요.'},
  {title:'금형 설계만 의뢰할 수 있나요?',text:toolingText+' 평균 납기는 '+leadLabel('tooling')+'입니다.'},
  {title:'사출 최적화 설계는 어떤 서비스인가요?',text:designText},
  {title:'PCB 제작용 거버 파일은 어떻게 준비하나요?',text:pcbText},
  {title:'견적은 어떻게 요청하나요?',text:'로그인 후 품목별로 제작 방식, 도면, 소재와 수량을 입력하세요. ‘품목 추가’로 다른 공법의 품목도 함께 작성할 수 있습니다. 전체 첨부파일은 최대 6개, 합계 20MB입니다. 확인 후 ‘비공개 글 등록’을 누르세요.'},
  {title:'도면과 견적 금액은 누가 볼 수 있나요?',text:'신청자와 담당자만 제목, 본문, 첨부파일, 답변을 볼 수 있습니다. 전체 목록에는 접수번호, 제작 방식, 등록일, 진행 상태가 표시됩니다.'},
  {title:'견적 답변은 어디에서 확인하나요?',text:'로그인 후 내 견적에서 작성한 글을 여세요. 견적이 완료되면 해당 글에서 금액, 납기와 답변을 확인할 수 있습니다. 새 답변은 게시판을 열어 두면 자동으로 표시되고, 다시 로그인하면 내 견적에서도 확인할 수 있습니다. 추가로 궁금한 사항은 같은 글에 댓글로 남겨 주세요.'},
  {title:'소재가 정해지지 않아도 되나요?',text:'소재란에 ‘협의 필요’라고 입력해 주세요. 요청 사항에는 부품의 용도와 사용 환경, 필요한 강도나 내열성 등을 적어 주세요.'},
  {title:'견적 글을 삭제할 수 있나요?',text:'발주 전에는 글 상단에서 삭제할 수 있습니다. 발주 후에는 담당자에게 문의해 주세요. 첨부파일과 모든 댓글도 함께 삭제됩니다. 기존 견적을 보관하려면 먼저 글에서 인쇄를 선택해 PDF로 저장하세요.'}
]
let member = null, generation = 0, toastTimer, pending = false, isKnown = false
let filters = {kind:'',stage:'',term:'',page:1}
let previous = ''
const go = route=>{if(location.hash==='#'+route) render(); else location.hash=route}
function toast(str){
  const el=$('#toast');el.textContent=str;el.hidden=false
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,4000)
}
async function api(query='', data){
  const response=await fetch('/api/quotes'+query,{cache:'no-store',credentials:'same-origin',mode:'same-origin',redirect:'error',
    ...(data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})})
  const result=await response.json().catch(()=>null)
  if(!response.ok || !result){
    if(response.status===401){member=null;header()}
    throw new Error(result?.message || '서버 연결을 확인한 후 다시 시도해 주세요.')
  }
  return result
}
const post = data=>api('',data)
let nextMailCheck=0
let inbox={count:0,items:[]}, watching=0, opened=null, loadedFor='', lastSignal=''
const timeLabel=ts=>dateLabel(ts)+' '+new Date(ts+32400000).toISOString().slice(11,16)
function badges(){
  if(window.redMobile)window.redTouch.board.badges(member,inbox.count)
  else{
    const nav=$('[data-nav=mine]')
    nav.innerHTML=(member?.admin?'미확인 요청':'내 견적')+(member&&inbox.count?' <span class="count">'+inbox.count+'</span>':'')
    nav.href=member?.admin?'#inbox':'#mine'
  }
  const area=$('#updates')
  if(area){
    area.hidden=!member||inbox.count===0
    area.innerHTML=area.hidden?'':`<a href="#inbox">${icon('MessageSquareText',19)}${member.admin?'미확인 견적·발주·문의':'새 견적 답변·발주 알림'} ${inbox.count}건 <b>확인하기</b></a>`
  }
  main.querySelectorAll('[data-post]').forEach(el=>{
    el.hidden=!inbox.items.some(item=>item.id===+el.dataset.post)
  })
}
function renderInbox(){
  const area=$('#inboxList')
  if(!area)return
  area.innerHTML=inbox.count?inbox.items.map(item=>`<a class="inboxItem" href="#view/${item.id}/new"><b>${icon('MessageSquareText',19)} No. ${num(item.id)}　${member.admin?'견적·발주·문의 확인':'견적 답변·발주 소식'}</b><time>${timeLabel(item.at)}</time></a>`).join('')+(inbox.count>50?'<p>최근 50건부터 표시합니다.</p>':''):'<p class="empty">확인하지 않은 알림이 없습니다.</p>'
}
async function checkUpdates(quiet=false){
  if(!member)return
  const run=++watching,who=loadedFor
  try{
    const next=await api('?updates=1')
    if(who!==loadedFor||run!==watching||!member)return
    if(member.admin && Date.now()>=nextMailCheck){
      nextMailCheck=Date.now()+(previous==='mail'?12000:60000)
      fetch('/api/mail',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'drain'})}).catch(()=>{})
    }
    const latest=next.items[0]
    const signal=latest?latest.id+'-'+latest.at:''
    const fresh=!!signal && signal!==lastSignal && !inbox.items.some(x=>x.id===latest.id && x.at===latest.at)
    inbox=next;lastSignal=signal;badges();renderInbox()
    const reading=latest && location.hash.startsWith('#view/'+latest.id+'/') && !opened
    if(!next.count)$('#newMessage').hidden=true
    if(fresh&&!quiet&&!$('#inboxList')&&!reading){
      const notice=$('#newMessage')
      notice.innerHTML=`<a href="#view/${latest.id}/new">${icon('MessageSquareText')} ${member.admin?'견적·발주 관련 알림이 있습니다.':'새 답변 또는 발주 소식이 있습니다.'} <strong>확인하기</strong></a><button aria-label="알림 닫기">${icon('X',18)}</button>`
      notice.hidden=false
      $('button',notice).onclick=()=>notice.hidden=true
      $('a',notice).onclick=async e=>{
        if(!opened || opened.id!==latest.id)return
        e.preventDefault()
        const started=opened
        try{
          const q=await api('?id='+started.id)
          if(started!==opened)return
          $('#answers').innerHTML=replyText(q)
          $('.meta .badge').outerHTML=detailBadge(q)
          opened.latest=lastEvent(q)
          bindOrder(q,generation)
          jumpToEvent(q)
          notice.hidden=true
          acknowledge(q)
        }catch(err){toast(err.message)}
      }
      if($('#list')&&!$('#results').matches('[aria-busy="true"]'))loadBoard(previous==='mine')
    }
    if(opened){
      const event=inbox.items.find(x=>x.id===opened.id)
      // A review can start silently. A different staff tab can also start
      // production and clear the temporary card request without an inbox event.
      const reviewDue=opened.reviewCheck&&Date.now()>=opened.reviewCheck
      if(!pending && (opened.billingOpen||reviewDue||event&&event.at>opened.latest)){
        const detailNow=opened,record=await api('?id='+opened.id)
        if(detailNow!==opened||pending||!member||run!==watching||lastEvent(record)<opened.latest)return
        opened.reviewCheck=!member.admin&&record.state===0?Date.now()+30000:0
        if(reviewDue&&record.state===0&&lastEvent(record)===opened.latest)return
        if(opened.billingOpen&&record.order?.card?.name&&lastEvent(record)===opened.latest)return
        $('#answers').innerHTML=replyText(record)
        $('.meta .badge').outerHTML=detailBadge(record)
        if(!member.admin&&record.replies.length)$('#jump').innerHTML=icon('MessageSquareText',17)+'답변 확인'
        opened.latest=lastEvent(record)
        bindOrder(record,generation)
      }
    }
  }catch(err){
    if($('#inboxList'))$('#inboxList').textContent=err.message
    if(!member && (previous==='cases'||opened||previous==='password'||previous==='mine'||previous==='inbox'||previous==='mail'))render()
  }
}
async function acknowledge(q){
  if(!member)return
  const last=q.replies.filter(r=>Boolean(r.reviewer)!==member.admin).at(-1)
  const at=Math.max(last?.created||0,orderEvent(q,member.admin))
  if(!at)return
  try{await post({action:'seen',id:q.id,at});await checkUpdates(true)}catch{}
}
setInterval(()=>{if(!document.hidden)checkUpdates()},12000)
document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkUpdates()})
function header(){
  const key=member?member.admin?'staff':member.email:''
  if(key!==loadedFor){
    loadedFor=key;watching++;lastSignal='';inbox={count:0,items:[]}
    $('#newMessage').hidden=true
    if(member)checkUpdates(false)
  }
  badges()
  $('#user').innerHTML=member
    ? `<a href="${member.admin?'#mail':'#account'}">${icon('UserRound',18)}<b>${member.admin?'문의·메일':'<span translate="no">'+html(member.name)+'</span><span class="honorific"> 님</span>'}</b></a><button id="logout">로그아웃</button>`
    : `<a href="#login">${icon('UserRound',18)}로그인</a><a class="join" href="#signup">회원가입</a>`
  const out=$('#logout')
  if(out)out.onclick=async()=>{
    if(member.admin && !member.operator && !await confirmAction('담당자 로그아웃','프로젝트 관리 화면에서도 함께 로그아웃됩니다.','로그아웃'))return
    try{await post({action:'logout'});member=null;header();go('board');toast('로그아웃했습니다.')}catch(e){toast(e.message)}
  }
}
function confirmAction(title, message, action, danger=false){
  const box=$('#confirmBox')
  box.innerHTML=`<form method="dialog"><h2 id="boxTitle">${html(title)}</h2><p></p><div class="actions"><button class="btn" value="no" autofocus>취소</button><button class="btn ${danger?'danger':'primary'}" value="yes">${html(action)}</button></div></form>`
  $('p',box).append(message)
  box.returnValue=''
  box.showModal()
  return new Promise(resolve=>box.onclose=()=>{
    const confirmed=box.returnValue==='yes'
    box.onclose=null
    box.replaceChildren()
    resolve(confirmed)
  })
}
function shell(title,subtitle,body,cls=''){
  document.title=title+' | REDUCT'
  main.innerHTML=`<section class="wrap inner ${cls}"><div class="pagehead"><h1>${html(title)}</h1>${subtitle?`<p>${subtitle}</p>`:''}</div>${body}</section>`
}
function errorPanel(message){return `<div class="empty" role="alert">${icon('CircleAlert',30)}<p>${html(message)}</p><button class="btn" id="retry">다시 시도</button></div>`}
const hero=`<section class="hero"><div class="wrap">
  <p class="kicker">REQUEST FOR QUOTATION</p><h1>제조 견적 요청</h1>
  <p class="description">도면을 첨부하고 소재와 수량을 입력해 주세요.<br>견적 금액과 납기는 ‘내 견적’에서 확인하세요.</p>
</div></section>`
const cards=`<section class="wrap services" aria-label="제작 방식별 견적 요청">${kinds.map(k=>`
  <a class="service" href="#write/${k}" title="${choices[k].name} 평균 납기  ${leadLabel(k)}"><span class="part ${k}" aria-hidden="true"></span><span class="serviceText"><strong>${choices[k].name}</strong><span class="sub">영업일 기준 <span>${k==='mold'?'T0 샘플 45일':leadTimes[k]}</span></span><span class="cta">견적 요청 ${icon('Plus',16)}</span></span></a>`).join('')}</section>`

function processLabel(row){
  const kind=row.kinds?.includes(filters.kind)?filters.kind:row.kind
  return choices[kind].name+(row.kinds?.length>1?' <small>+'+(row.kinds.length-1)+'</small>':'')
}
function board(mine){
  if(window.redMobile)return window.redMobile.board(mine)
  document.title=mine?'내 견적 | REDUCT':'제조 견적 요청 | REDUCT'
  main.innerHTML=`${mine?'':hero+cards+'<div class="wrap payment">'+paymentInfo+'</div>'}<section class="wrap listings ${mine?'mine':''}" id="list">
    <div id="updates" hidden></div><div class="sectiontop"><h2>${mine?'내 견적':member?.admin?'견적 관리':'견적 요청 내역'}</h2>
    <div class="tools"><form id="search" role="search"><input type="search" maxlength="80" aria-label="접수번호 또는 내 글 제목 검색" placeholder="${member?.admin?'접수번호 또는 제목 검색':'접수번호 또는 내 글 검색'}" value="${html(filters.term)}"><button aria-label="검색">${icon('Search',19)}</button></form>
    <a class="btn primary writeLink" href="#write">${icon('SquarePen',18)}견적 글쓰기</a></div></div>
    <div class="tabs"><div class="tablist" aria-label="제작 방식">${['',...kinds].map(k=>`<button data-kind="${k}" aria-pressed="${filters.kind===k}">${k?choices[k].name:'전체'}</button>`).join('')}</div>
    <label class="selectwrap"><select id="state" aria-label="진행 상태">${stageOptions()}</select>${icon('ChevronDown',16)}</label></div>
    <div id="results" aria-live="polite" aria-busy="true"></div>
    <div class="security">${icon('ShieldCheck',18)}글 내용과 첨부파일은 작성자와 담당자만 볼 수 있습니다.</div>
  </section>`
  $('#search').onsubmit=e=>{e.preventDefault();filters.term=$('#search input').value.trim();refresh()}
  $('#search input').onsearch=e=>{if(!e.target.value && filters.term){filters.term='';refresh()}}
  $('#state').onchange=e=>{filters.stage=e.target.value;refresh()}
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
  const pinned=mine||filters.stage?[]:notices.filter(n=>(!n.kind||!filters.kind||n.kind===filters.kind)&&(n.title+' '+window.redText(n.title)).toLowerCase().includes(filters.term.toLowerCase()))
  result.setAttribute('aria-busy','true')
  try{
    const data=await api('?'+new URLSearchParams({...filters,mine:mine?1:0}))
    if(!result.isConnected||id!==queryId)return
    member=data.member;isKnown=true;header()
    if(!mine&&!window.redMobile) $('.sectiontop h2').textContent=member?.admin?'견적 관리':'견적 요청 내역'
    let pages=Math.ceil(data.count/10),last=Math.min(pages,Math.max(5,filters.page+2))
    if(filters.page>Math.max(1,pages)){filters.page=1;return loadBoard(mine)}
    const pageNumbers=Array.from({length:Math.min(pages,5)},(_,i)=>Math.max(1,last-4)+i)
    const isEmpty=!data.items.length
    result.innerHTML=window.redMobile?window.redMobile.list(data,pinned,mine,pages,pageNumbers):`<div class="gridrow titles"><span>번호</span><span>제작 방식</span><span>제목</span><span>등록일</span><span>진행 상태</span></div>
      ${pinned.map(n=>`<a class="gridrow notice" href="#guide/${notices.indexOf(n)}"><span class="noticeTag">${icon('Megaphone',17)}공지</span><span class="subject">${n.title}</span><span>운영자</span></a>`).join('')}
      ${data.items.map(row=>`<a class="gridrow record" href="#view/${row.id}"><span class="number">${num(row.id)}</span><span class="kind">${processLabel(row)}</span>
      <span class="subject"><small class="newTag" data-post="${row.id}" hidden>${member?.admin?'미확인':'새 알림'}</small>${icon('LockKeyhole',15)}<b ${row.title?'translate="no"':''}>${html(row.title || '비공개 견적 요청입니다.')}</b>${row.mine?'<small>내 글</small>':''}</span>
      <time>${dateLabel(row.created)}</time><span>${badge(row.state)}</span></a>`).join('')}
      ${isEmpty?`<div class="empty">${icon('ClipboardList',32)}<p>${filters.term||filters.stage||filters.kind?'조건에 맞는 견적 요청이 없습니다.':mine?'아직 작성한 견적 글이 없습니다.':'아직 등록된 견적 요청이 없습니다.'}</p>${filters.term||filters.stage||filters.kind?'<button class="textbtn" id="reset">검색 조건 초기화</button>':'<a class="textbtn" href="#write">첫 견적 요청하기</a>'}</div>`:''}
      ${pages>1?`<div class="pages"><button data-page="${filters.page-1}" aria-label="이전" ${filters.page===1?'disabled':''}>${icon('ChevronLeft')}</button>${pageNumbers.map(p=>`<button data-page="${p}" aria-current="${p===filters.page?'page':'false'}">${p}</button>`).join('')}<button data-page="${filters.page+1}" aria-label="다음" ${filters.page===pages?'disabled':''}>${icon('ChevronRight')}</button></div>`:''}`
    badges()
    result.querySelectorAll('[data-page]').forEach(btn=>btn.onclick=()=>{filters.page=+btn.dataset.page;loadBoard(mine);$('#list').scrollIntoView()})
    if($('#reset'))$('#reset').onclick=()=>{filters={kind:'',stage:'',term:'',page:1};board(mine);$('#list').scrollIntoView()}
  }catch(err){
    if(!result.isConnected||id!==queryId)return
    result.innerHTML=errorPanel(err.message)
    $('#retry').onclick=()=>loadBoard(mine)
  }finally{if(id===queryId)result.setAttribute('aria-busy','false')}
}


const errorSlot='<p class="error" role="alert" hidden></p>'
function showError(message){
  const p=$('#write > .error, #reply > .error')||$('.error')
  if(!p)return toast(message)
  p.textContent=message;p.hidden=false;p.scrollIntoView({block:'nearest'})
}
const orderPrivacy='<p>발주와 정산을 위해 사업자등록증, 결제 방법, 발주 내역을 수집합니다. 수기결제 요청에는 상품명, 고객 이름, 전화번호, 명세서 발급용 이메일이 필요하며 별도 연락용 이메일은 선택 사항입니다. 이 결제 요청용 입력값은 제조 시작 또는 글 삭제 시 삭제합니다. 원래 견적과 발주 기록은 글 삭제 시까지 보관합니다. 작성자와 담당자만 열람할 수 있습니다. 동의를 거부하면 발주할 수 없습니다. 발주 후 삭제 문의는 contact@reduct.co.kr로 보내 주세요.</p>'
const privacyText=`<p>주식회사 리덕트는 회원 식별과 로그인에 이름, 이메일, 비밀번호를 사용합니다. 회사명은 선택 사항이며 비밀번호는 복원할 수 없는 해시로 저장합니다. 회원 정보는 탈퇴할 때 삭제합니다.</p>
<p>견적 검토와 답변, 가입 이메일로 보내는 답변 알림을 위해 회원 정보 중 이름, 회사명, 이메일과 게시글, 제작 사양, 첨부 도면을 이용합니다. 전화번호는 선택 사항입니다. 글과 첨부파일은 글을 삭제할 때 함께 지웁니다. 등록하지 않은 임시 첨부파일은 1시간 후 만료됩니다.</p>
${orderPrivacy}
<p>${mtouchPrivacy}</p>
<p>필수 정보 제공에 동의하지 않으면 회원가입 또는 견적 요청을 할 수 없습니다. 열람·정정·삭제 문의는 <a href="mailto:contact@reduct.co.kr">contact@reduct.co.kr</a>로 보내 주세요.</p>`
const consent=`<div class="consent"><label class="check"><input type="checkbox" name="agree" required>개인정보 수집 및 이용에 동의합니다. (필수)</label><details><summary>내용 보기</summary>${privacyText}</details></div>`
function auth(signup,target='board'){
  if(member)return go('board')
  const name=signup?'회원가입':'로그인'
  const suffix=target==='board'?'':'/'+target
  $('#user .join').href='#signup'+suffix
  $('#user a').href='#login'+suffix
  const loginNote=target.startsWith('write')?'견적 글을 작성하려면 로그인해 주세요.':target.startsWith('view')?'내 게시글은 로그인 후 확인할 수 있습니다.':'가입한 이메일로 로그인하세요.'
  shell(name,signup?'회원가입 후 비공개 견적 글을 쓸 수 있습니다.':loginNote,`
    <form id="auth" class="fields vertical">
      ${signup?'<label>이름<input name="name" autocomplete="name" placeholder="이름을 입력하세요" maxlength="50" required></label><label>회사명 <small>선택</small><input name="company" autocomplete="organization" maxlength="100" placeholder="회사명 또는 소속"></label>':''}
      <label>이메일<input type="email" name="email" maxlength="254" autocomplete="username" placeholder="name@company.com" required></label>
      <label>비밀번호<span class="pass"><input type="password" name="password" minlength="10" maxlength="128" placeholder="${signup?'10자 이상 입력하세요':'비밀번호를 입력하세요'}" autocomplete="${signup?'new-password':'current-password'}" required><button type="button" aria-label="비밀번호 표시">${icon('Eye',19)}</button></span></label>
      ${signup?'<label>비밀번호 확인<input type="password" name="again" minlength="10" maxlength="128" placeholder="비밀번호를 한 번 더 입력하세요" autocomplete="new-password" required></label>'+consent:''}
      ${errorSlot}<button class="btn primary big" type="submit">${name}</button>
    </form>
    <p class="switch">${signup?'이미 계정이 있으신가요?':'아직 회원이 아니신가요?'} <a class="textbtn" href="#${signup?'login':'signup'}${suffix}">${signup?'로그인':'회원가입'}</a></p>${signup?'':'<p class="switch"><a href="#staff">운영자 로그인</a></p>'}`,'auth')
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
function staffLogin(target='board',hub=false){
  if(member?.admin&&(!['cases','payment'].includes(target)||member.operator))return go(target)
  shell(hub?'프로젝트 관리 로그인':'운영자 로그인',hub?'기존 프로젝트 관리 비밀번호를 입력해 주세요.':'견적 게시판 운영자 전용입니다.',`<form id="staff" class="fields vertical" method="post">
    ${hub?'':'<label>운영자 아이디<input name="username" maxlength="80" autocomplete="username" required></label>'}
    <label>비밀번호<input type="password" name="password" maxlength="256" autocomplete="current-password" required></label>
    ${errorSlot}<button type="submit" class="btn primary big">로그인</button>
    <button type="button" class="textbtn" id="otherLogin">${hub?'운영자 계정으로 로그인':'프로젝트 관리 비밀번호로 로그인'}</button>
    <a class="textbtn" href="#board">게시판으로 돌아가기</a></form>`,'auth')
  $('#otherLogin').hidden=target==='payment'
  $('#otherLogin').onclick=()=>staffLogin(target,!hub)
  $('#staff').onsubmit=async e=>{
    e.preventDefault()
    const f=e.target,btn=$('[type=submit]',f)
    btn.disabled=true
    try{
      if(hub){
        const auth=await fetch('/api/project-hub?resource=auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:f.elements.password.value})})
        const data=await auth.json()
        if(!auth.ok||!data.authenticated)throw new Error(data.message||'로그인 정보를 확인해 주세요.')
      }else{
        await post({action:'operatorLogin',username:f.elements.username.value.trim(),password:f.elements.password.value})
      }
      member=(await api('?session=1')).member
      if(!member?.admin)throw new Error('담당자 권한을 확인할 수 없습니다.')
      isKnown=true;header();go(target)
    }catch(err){showError(err.message)}finally{f.elements.password.value='';btn.disabled=false}
  }
}
function operatorPassword(){
  if(!member?.operator)return go('mail')
  shell('운영자 비밀번호 변경','변경하면 다른 기기의 운영자 계정은 로그아웃됩니다.',`<form id="operatorPassword" class="fields vertical" method="post">
    <label>현재 비밀번호<input name="currentPassword" type="password" maxlength="128" required autocomplete="current-password"></label>
    <label>새 비밀번호<input name="newPassword" type="password" minlength="10" maxlength="128" placeholder="10자 이상 입력하세요" required autocomplete="new-password"></label>
    <label>새 비밀번호 확인<input name="again" type="password" minlength="10" maxlength="128" required autocomplete="new-password"></label>
    ${errorSlot}<button type="submit" class="btn primary big">비밀번호 변경</button>
    <a class="textbtn" href="#mail">취소</a>
  </form>`,'auth')
  $('#operatorPassword').onsubmit=async e=>{
    e.preventDefault()
    const f=e.target,btn=$('[type=submit]',f)
    if(f.elements.newPassword.value!==f.elements.again.value)return showError('새 비밀번호가 일치하지 않습니다.')
    btn.disabled=true
    try{
      const result=await post({action:'operatorPassword',currentPassword:f.elements.currentPassword.value,newPassword:f.elements.newPassword.value})
      f.reset();member=result.member;header();go('mail');toast('운영자 비밀번호가 변경되었습니다.')
    }catch(err){showError(err.message)}finally{btn.disabled=false}
  }
}
function account(){
  shell('회원 정보','',`<dl class="rows">${row('이름',member.name,true)}${row('회사명',member.company||'미입력',!!member.company)}${row('이메일',member.email)}</dl>
    <a href="#mine" class="btn primary big">내 견적 확인</a>
    <details class="withdraw"><summary>회원 탈퇴</summary>
      <p>작성한 글을 모두 삭제한 뒤 비밀번호를 입력해 주세요. 발주한 글은 담당자에게 삭제를 요청해 주세요. 탈퇴하면 회원 정보가 삭제됩니다.</p>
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
  shell('이용 안내','견적을 요청하고 발주와 결제를 진행하는 방법을 확인하세요.',`<div class="guides">${entries.map((entry,i)=>`<details ${i===Number(selected)?'open':''}><summary>${html(entry.title)}${icon('ChevronDown')}</summary><div>${i<notices.length?entry.text:'<p>'+html(entry.text)+'</p>'}</div></details>`).join('')}</div><div class="actions"><a href="#board" class="btn">게시판 목록</a><a href="#write" class="btn primary">${icon('SquarePen',18)}견적 글쓰기</a></div>`)
}
const optionField=(title,name,options)=>`<div><label>${title}<select name="${name}" required>
  <option value="">선택해 주세요</option>${[...options,'협의 필요','직접 입력'].map(v=>`<option>${v}</option>`).join('')}</select></label>
  <input class="custom" aria-label="${title} 직접 입력" name="${name}Text" maxlength="100" hidden placeholder="직접 입력해 주세요"></div>`
function printMethodField(id){
  return `<fieldset class="printMethods"><legend>출력 방식 <small>필수</small></legend>
    <div class="radios">${printMethods.map(code=>`<label><input type="radio" name="method${id}" value="${code}" required>${code}</label>`).join('')}</div>
  </fieldset>`
}
const chunkBytes=1048576
const dataOf = blob=>new Promise((resolve,reject)=>{
  const reader=new FileReader()
  reader.onload=()=>resolve(reader.result.split(',')[1])
  reader.onerror=()=>reject(new Error('파일을 읽을 수 없습니다.'))
  reader.readAsDataURL(blob)
})
async function upload(items,kind,report){
  const total=items.reduce((n,x)=>n+x.file.size,0)
  let sent=0
  for(const item of items){
    const {file,key}=item
    item.attempted=true
    if(!item.sent || Date.now()-item.sent>3000000){
      for(let offset=0,index=0;offset<file.size;offset+=chunkBytes,index++){
        const slice=file.slice(offset,offset+chunkBytes)
        await post({action:'upload',kind:kind||item.kind,key,name:file.name,size:file.size,index,data:await dataOf(slice)})
        sent+=slice.size;report(Math.floor(sent*100/total))
      }
      item.sent=Date.now()
    }else sent+=file.size
  }
  return items.map(x=>x.key)
}
function write(start){
  const initial=kinds.includes(start)?start:'mold'
  shell('견적 글쓰기','작성자와 담당자만 열람할 수 있는 비공개 글입니다.',`
  <form id="write" class="fields">
    <div class="pair requestContact">
      <label>제목<input name="title" required maxlength="100" placeholder="예) 센서 하우징 시제품 견적 요청"></label>
      <label>연락처 <small>선택</small><input name="phone" type="tel" maxlength="40" placeholder="010-0000-0000" autocomplete="tel"></label>
    </div>
    <div class="itemTools">
      <h2>견적 품목 <span id="itemCount" aria-live="polite"></span></h2>
      <button type="button" class="btn primary" data-add-item>${icon('Plus',18)}품목 추가</button>
    </div>
    <p class="itemHelp">품목별로 제작 방식과 사양을 입력하고 도면을 첨부해 주세요.</p>
    <div id="requestItems"></div>
    <button type="button" class="btn addItem" data-add-item>${icon('Plus',20)}품목 추가</button>
    <div class="fileUsage"><span>전체 첨부파일</span><output id="fileUsage"></output></div>
    ${paymentInfo}
    <div class="author">${icon('UserRound',18)}${html(member.name)} <span>${html(member.email)}</span></div>
    ${consent}${errorSlot}
    <div class="actions"><a href="#board" class="btn">취소</a><button type="submit" class="btn primary">${icon('LockKeyhole',17)}비공개 글 등록</button></div>
  </form>`)
  const form=$('#write'),list=$('#requestItems'),items=[],buttons=form.querySelectorAll('[data-add-item]')
  let serial=0
  const allFiles=()=>items.flatMap(item=>item.files)
  const totalBytes=files=>files.reduce((n,x)=>n+x.file.size,0)
  function refreshItems(){
    const files=allFiles()
    $('#fileUsage').textContent=files.length+' / 6　·　'+(files.length?sizeText(totalBytes(files)):'0 MB')+' / 20 MB'
    $('#itemCount').textContent=items.length+' / 6'
    for(const button of buttons)button.disabled=items.length>=6
    items.forEach(({panel},index)=>{
      $('.itemNumber',panel).textContent='품목 '+(index+1)
      $('.removeItem',panel).hidden=items.length===1
    })
  }
  function addItem(kind,first=false){
    if(pending||items.length>=6)return
    const id=++serial, files=[]
    const panel=document.createElement('section')
    panel.className='requestItem'
    panel.innerHTML=`<details open class="itemFold">
      <summary><strong class="itemNumber"></strong><span class="itemName" translate="no"></span><span class="itemShort"></span>${icon('ChevronDown',19)}</summary>
      <fieldset class="itemBody">
        <legend class="itemLegend">제작 사양</legend>
        <div class="pair">
          <label>품목명 <small>선택</small><input name="itemName" maxlength="100" placeholder="예) 하우징 상판"></label>
          <label>희망 납기일 <small>미정이면 협의</small><input type="date" name="due" min="${day()}"></label>
        </div>
        <fieldset class="process"><legend>제작 방식</legend>
          <div class="radios">${kinds.map(k=>`<label><input type="radio" name="kind${id}" value="${k}" ${k===kind?'checked':''}>${choices[k].name}</label>`).join('')}</div>
          <div class="timeline">${icon("Clock",19)} <strong>평균 납기</strong> <span></span></div>
          <div class="info" hidden>${icon('Box',22)}<p></p></div>
        </fieldset>
        <div class="specs"></div>
        <fieldset class="itemDrawing"><legend><span class="dataLabel"></span> <small>필수</small></legend>
          <input type="file" multiple hidden>
          <button type="button" class="drop">${icon('CloudUpload',28)}<strong>파일을 선택하거나 끌어 놓으세요</strong><span><span class="ext"></span>　·　전체 품목 합계 6개, 20MB</span><b>파일 선택</b></button>
          <p class="fileError error" hidden role="alert"></p>
          <div class="files"></div>
          <details class="format"><summary>지원 파일 형식 전체 보기</summary><p>${formatGuide}</p></details>
        </fieldset>
        <label>요청 사항 <small>선택</small><textarea name="note" rows="3" maxlength="3000"></textarea></label>
        <p class="itemError error" hidden role="alert"></p>
      </fieldset>
    </details>
    <button type="button" class="removeItem" aria-label="품목 삭제" title="품목 삭제">${icon('Trash2',18)}</button>`
    const find=selector=>$(selector,panel)
    const fold=find('.itemFold'),fields=find('.itemBody').elements
    const fileInput=find('input[type=file]'),drop=find('.drop'),fileWarning=find('.fileError')
    const item={panel,files,read,get kind(){return kind}}
    items.push(item)
    list.append(panel)
    function preview(){
      find('.itemName').textContent=fields.itemName.value.trim()||files[0]?.file.name||''
      find('.itemShort').textContent=choices[kind].name+(fields.quantity.value?' · '+fields.quantity.value+quantityUnit(kind):'')
    }
    function specs(){
      const mode=choices[kind],mold=kind==='mold',print=kind==='print',cnc=kind==='cnc'
      const design=kind==='design',pcb=kind==='pcb',tooling=kind==='tooling'
      const description={tooling:toolingText,design:designText,pcb:pcbText}[kind]
      find('.info').hidden=!description
      find('.info p').textContent=description||''
      find('.ext').textContent=extensions(kind)
      find('.dataLabel').textContent=pcb?'거버 파일 (ZIP)':'3D 데이터'
      find('.timeline span').textContent=leadLabel(kind)
      // Mobile document pickers may hide CAD extensions they do not recognize.
      // add() and the server both enforce the actual format rules.
      if(matchMedia('(pointer: coarse)').matches)fileInput.removeAttribute('accept')
      else fileInput.accept=formats(kind).flatMap(f=>['.'+f,'.'+f.toUpperCase()]).join(',')
      if(item===items[0])form.elements.title.placeholder=({tooling:'예) 센서 하우징 2캐비티 금형 설계 요청',design:'예) 커버 사출 시 변형 개선 설계 요청',pcb:'예) 센서 보드 4층 PCB 제작 요청',mold:'예) 하우징 사출 금형 제작 요청',cnc:'예) 알루미늄 브래킷 CNC 가공 요청',print:'예) 센서 커버 시제품 출력 요청'})[kind]
      fields.note.placeholder=tooling?'사출기 사양, 금형 구조, 희망 도면 형식 등 설계 조건을 적어 주세요.':pcb?'솔더 마스크 색상, 동박 두께, 임피던스 등 추가 사양을 적어 주세요.':design?'개선하려는 부위와 변경할 수 없는 치수, 현재 문제를 알려 주세요.':'제품 용도, 주요 치수와 공차, 색상 등 검토에 필요한 내용을 남겨 주세요.'
      const materialLabel=mold||tooling||design?'사출 소재':pcb?'기판 소재':'소재'
      find('.specs').innerHTML=`${print?printMethodField(id):''}<div class="pair">
        <label>${materialLabel}<input type="text" name="material" maxlength="100" required placeholder="소재명이나 등급을 입력해 주세요"></label>
        <label>${mold?'금형 수량 (세트)':tooling?'설계할 금형 수량 (세트)':design?'예상 생산 수량 (개)':pcb?'제작 수량 (장)':'제작 수량 (개)'}<input type="number" name="quantity" inputmode="numeric" min="1" max="99999999" step="1" value="1" required></label>
        ${print?'<label class="wideSpec">출력 색상 <small>선택</small><input type="text" name="printColor" maxlength="100" placeholder="원하는 색상을 입력해 주세요"></label>'
          :cnc?'<label class="wideSpec">표면 처리 <small>선택</small><input type="text" name="option" maxlength="100" placeholder="원하는 표면 처리를 입력해 주세요"></label>'
          :optionField(pcb?'층수':mode.opt,'option',mode.options)}
        ${pcb?optionField('기판 두께','thickness',['0.4 mm','0.6 mm','0.8 mm','1.0 mm','1.2 mm','1.6 mm','2.0 mm','2.4 mm'])+optionField('표면 처리','finish',['무연 HASL','HASL','무전해 금도금 (ENIG)','OSP','침지 은도금']):''}
        ${mold?`<label>부식(에칭) 여부<select name="etching" required><option value="">선택해 주세요</option><option>필요</option><option>불필요</option><option>협의</option></select></label>`:''}</div>
        ${mold?`<label class="texture" hidden>부식 부위 및 패턴 <small>선택</small><input name="texture" maxlength="150" placeholder="예) 제품 외관 전체, 지정 패턴 번호"></label>
        <label class="check transfer"><input name="transfer" type="checkbox">금형 이관 필요</label>
        <p class="muted">금형을 지정한 업체로 이관하려면 체크하고 요청 사항에 이관 장소를 적어 주세요.</p>`:''}`
      for(const select of panel.querySelectorAll('.specs select')){
        const custom=fields[select.name+'Text']
        if(!custom)continue
        select.onchange=()=>{
          custom.hidden=select.value!=='직접 입력'
          custom.required=!custom.hidden
          if(!custom.hidden)custom.focus()
        }
      }
      if(mold)fields.etching.onchange=()=>find('.texture').hidden=fields.etching.value!=='필요'
    }
    specs()
    preview()
    panel.addEventListener('input',preview)
    panel.addEventListener('invalid',()=>{fold.open=true},true)
    find('.process .radios').onchange=e=>{
      kind=e.target.value
      specs()
      fileWarning.hidden=true
      const before=files.length
      for(let i=files.length-1;i>=0;i--){
        if(!allows(kind,files[i].file))files.splice(i,1)
        else if(files[i].attempted)files[i]={file:files[i].file,key:crypto.randomUUID(),kind}
        else files[i].kind=kind
      }
      fileList()
      if(files.length<before)fileError(choices[kind].name+'에 맞지 않는 파일을 제외했습니다. '+extensions(kind)+' 파일을 첨부해 주세요.')
    }
    window.redMobile?.processPicker(panel,first?kinds.includes(start):true,id)
    function fileList(){
      find('.files').innerHTML=files.map(({file},i)=>`<div class="file">${icon('FileBox',20)}<b>${html(file.name)}</b><span>${sizeText(file.size)}</span><button type="button" data-i="${i}" aria-label="${html(file.name)} 제거">${icon('X',18)}</button></div>`).join('')
      panel.querySelectorAll('[data-i]').forEach(btn=>btn.onclick=()=>{
        files.splice(+btn.dataset.i,1)
        fileWarning.hidden=true
        fileList()
      })
      preview()
      refreshItems()
    }
    function warn(box,message){
      fold.open=true
      box.textContent=message
      box.hidden=false
      box.scrollIntoView({block:'center'})
    }
    const fileError=message=>warn(fileWarning,message)
    function add(input){
      fileWarning.hidden=true
      for(const file of input){
        const current=allFiles()
        if(current.length>=6 || totalBytes(current)+file.size>20*chunkBytes){fileError('최대 6개, 합계 20MB까지 첨부할 수 있습니다.');break}
        if(!file.size || file.name.length>180 || !allows(kind,file)){fileError(file.name+' 파일을 첨부할 수 없습니다. '+choices[kind].name+(['cnc','design','tooling'].includes(kind)?'는 ':'은 ')+extensions(kind)+' 형식의 파일을 첨부해 주세요.');continue}
        if(files.some(x=>x.file.name===file.name&&x.file.size===file.size)){fileError('같은 이름과 크기의 파일이 이미 있습니다.');continue}
        files.push({file,key:crypto.randomUUID(),kind})
      }
      fileList()
      form.dispatchEvent(new Event('change'))
    }
    fileInput.onchange=()=>{add(fileInput.files);fileInput.value=''}
    drop.onclick=()=>fileInput.click()
    drop.ondragover=e=>{e.preventDefault();drop.classList.add('drag')}
    drop.ondragleave=()=>drop.classList.remove('drag')
    drop.ondrop=e=>{e.preventDefault();drop.classList.remove('drag');if(!pending)add(e.dataTransfer.files)}
    find('.removeItem').onclick=async()=>{
      if(items.length===1||pending)return
      if(!await confirmAction('이 품목을 삭제할까요?','이 품목의 사양과 첨부파일이 함께 삭제됩니다.','삭제',true))return
      const index=items.indexOf(item)
      items.splice(index,1)
      panel.remove()
      refreshItems()
      const target=items[Math.min(index,items.length-1)].panel
      if(items.length===1)$('.itemFold',target).open=true
      $('summary',target).focus()
    }
    function read(){
      const box=find('.itemError')
      box.hidden=fileWarning.hidden=true
      if(!files.length)return fileError(kind==='pcb'?'거버 ZIP 파일을 첨부해 주세요.':'3D 데이터를 한 개 이상 첨부해 주세요.')
      const value=key=>fields[key].value.trim()
      const option=key=>value(key)==='직접 입력'&&fields[key+'Text']?value(key+'Text'):value(key)
      const details={material:value('material'),quantity:Number(value('quantity')),option:kind==='print'?find('.printMethods input:checked')?.value:option('option'),due:value('due'),note:value('note')}
      if(kind==='print'&&!printMethods.includes(details.option))return warn(box,'출력 방식을 선택해 주세요')
      if(!details.material || (kind!=='cnc'&&!details.option))return warn(box,'제목과 제작 사양을 확인해 주세요.')
      if(kind==='print'&&value('printColor')){
        details.material+=' · '+value('printColor')
        if(details.material.length>100)return warn(box,'소재와 색상을 합쳐 97자 이내로 입력해 주세요.')
      }
      if(kind==='pcb'){
        const options=[details.option,option('thickness'),option('finish')]
        if(options.some(s=>!s)||options.join(' / ').length>100)return warn(box,'층수, 기판 두께, 표면 처리 항목을 합계 94자 이내로 입력해 주세요.')
        details.option=options.join(' / ')
      }
      if(kind==='mold')Object.assign(details,{transfer:fields.transfer.checked,etching:value('etching'),texture:value('etching')==='필요'?value('texture'):''})
      return {name:value('itemName'),kind,details,files:files.map(f=>f.key)}
    }
    refreshItems()
    if(!first){
      for(const other of items)if(other!==item)$('.itemFold',other.panel).open=false
      form.dispatchEvent(new Event('change'))
      panel.scrollIntoView({block:'start'})
      fields.itemName.focus({preventScroll:true})
    }
  }
  addItem(initial,true)
  for(const button of buttons)button.onclick=()=>addItem(items.at(-1).kind)
  window.redMobile?.guardRequest(form)
  form.onsubmit=async e=>{
    e.preventDefault()
    if(pending)return
    const title=form.elements.title.value.trim()
    if(!title)return showError('제목과 제작 사양을 확인해 주세요.')
    const data=[],message=document.createDocumentFragment()
    for(const item of items){
      const entry=item.read()
      if(!entry)return
      data.push(entry)
      const {kind,details:d,name}=entry
      const summary=document.createElement('span')
      summary.translate=false
      summary.className='itemConfirm'
      summary.textContent=data.length+'. '+(name||item.files[0].file.name)+'\n'+
        [window.redText(choices[kind].name),d.material,kind==='cnc'?d.option:window.redText(d.option),
          window.redText(d.quantity+quantityUnit(kind)),d.due].filter(Boolean).join(' · ')+
        (kind==='mold'?'\n'+window.redText('부식 '+d.etching+' · 이관 '+(d.transfer?'필요':'불필요')):'')
      message.append(summary)
    }
    const files=allFiles()
    message.append(`첨부파일 ${files.length}개와 함께 비공개로 등록합니다.`)
    if(!await confirmAction('견적 글을 등록할까요?',message,'등록하기')||!form.isConnected)return
    const submit=$('[type=submit]',form)
    pending=true;form.inert=true;$('#write > .error').hidden=true
    submit.textContent='파일 전송 중 0%'
    try{
      await upload(files,null,n=>submit.textContent='파일 전송 중 '+n+'%')
      submit.textContent='등록 중…'
      const result=await post({action:'create',language:document.documentElement.lang,title,phone:form.elements.phone.value,items:data,agree:form.elements.agree.checked})
      filters={kind:'',stage:'',term:'',page:1}
      go('view/'+result.id);toast('견적 요청을 접수했습니다.')
    }catch(err){showError(err.message)}
    finally{pending=false;form.inert=false;submit.textContent='비공개 글 등록'}
  }
}


const row=(name,value,raw=false)=>`<div><dt>${html(name)}</dt><dd${raw?' translate="no"':''}>${html(value)}</dd></div>`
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
function replyText(q){
  return q.replies.map(reply=>`<article class="answer ${reply.amount?'price':''}"><div>${reply.reviewer?'담당자':'작성자'}<time>${timeLabel(reply.created)}</time></div>
    ${reply.amount?`<h3>견적 금액 <strong>${money(reply.amount)}</strong></h3>${reply.lead?`<p>예상 납기　${html(reply.lead)}</p>`:''}`:''}
    ${quoteLines(reply)}<p translate="no">${html(reply.message)}</p></article>`).join('')
||'<p class="muted">아직 등록된 답변이 없습니다.</p>'
}
function requestDetails(q){
  const d=q.details
  const contact=row('의뢰인',[d.name,d.company].filter(Boolean).join(' · '),true)+row('연락처',[d.email,d.phone].filter(Boolean).join(' · '),true)
  const items=q.items||[{kind:q.kind,details:d,files:q.files.map(f=>f.key)}]
  const multi=items.length>1
  return `<h2>제작 사양</h2>${multi?`<dl class="rows">${contact}</dl>`:''}`+items.map(({kind,name,details:s,files},i)=>{
    const mold=kind==='mold',tooling=kind==='tooling'
    const drawing=q.files.map((f,index)=>files.includes(f.key)?`<button class="file" data-file="${index}" aria-label="${html(f.name)} 다운로드">${icon('Paperclip',18)}<b>${html(f.name)}</b><span>${sizeText(f.size)}</span>${icon('Download',19)}</button>`:'').join('')
    return `<section class="itemDetail">${multi?`<h3><span>품목 ${i+1}</span> <span translate="no">${html(name)}</span></h3>`:''}
      <dl class="rows">${multi?row('제작 방식',choices[kind].name):contact+(name?row('품목명',name,true):'')}
      ${row(mold||tooling||kind==='design'?'사출 소재':kind==='pcb'?'기판 소재':'소재',s.material,true)}${row(mold?'금형 수량':tooling?'설계할 금형 수량':kind==='design'?'예상 생산 수량':'수량',s.quantity.toLocaleString('ko-KR')+quantityUnit(kind))}
      ${s.option?row(choices[kind].opt,s.option,kind==='cnc'):''}${mold?row('부식(에칭)',[s.etching,s.texture].filter(Boolean).join(' · '))+row('금형 이관',s.transfer?'필요':'불필요'):''}
      ${row('평균 납기',leadLabel(kind))+row('희망 납기일',s.due||'협의')+row('요청 사항',s.note||'없음',!!s.note)}</dl>
      ${multi?'<h4>첨부파일</h4>':'<h2>첨부파일</h2>'}${drawing}</section>`
  }).join('')
}

async function detail(id,current){
  const q=await api('?id='+id)
  if(current!==generation)return
  const staff=member.admin
  opened={id:q.id,latest:lastEvent(q),reviewCheck:!staff&&q.state===0?Date.now()+30000:0}
  shell(q.title,`<span class="meta">${detailBadge(q)} ${(q.kinds||[q.kind]).map(k=>choices[k].name).join(' · ')} <i></i> No. ${num(q.id)} <i></i> ${dateLabel(q.created)}</span>`,`
    <div class="docTools"><button id="jump" class="btn primary">${icon('MessageSquareText',17)}${staff?'답변 작성':q.replies.length?'답변 확인':'추가 문의'}</button><button id="print">${icon('Printer',17)}인쇄</button><button id="delete">${icon('Trash2',17)}글 삭제</button></div>
    <div id="quoteProgress" aria-live="polite"></div>
    <div id="quoteDocuments" hidden></div>
    ${requestDetails(q)}
    <h2>견적 및 답변</h2><div id="answers" aria-live="polite">${replyText(q)}</div>
    <div id="orderZone" aria-live="polite"></div>
    <form id="reply" class="fields vertical">
      ${staff&&!q.order?'<div id="estimatePanel">'+estimateForm(q)+'</div>':''}
      <label>${staff?'담당자 답변':'추가 문의'}<textarea name="message" rows="4" maxlength="3000" required placeholder="${staff?'부가세 포함 여부, 견적 조건 또는 확인이 필요한 사항을 입력하세요.':'추가로 문의할 내용을 적어 주세요.'}"></textarea></label>
      ${errorSlot}<div class="actions"><a class="btn" href="#${staff?(window.redMobile?'requests':'board'):'mine'}">목록</a><button class="btn primary" type="submit">${staff?'답변 등록':'문의 등록'}</button></div>
    </form>`,'detail')
  bindOrder(q,current)
  acknowledge(q)
  const jump=()=>{
    const latest=$('#answers article:last-child')
    const target=(!staff && latest)?latest:$('#reply')
    target.scrollIntoView({block:'center'})
    if(staff||!latest)$('#reply textarea').focus({preventScroll:true})
  }
  $('#jump').onclick=jump
  if(location.hash.endsWith('/new'))jumpToEvent(q)
  $('#print').onclick=()=>window.print()
  $('#delete').onclick=async()=>{
    if($('#delete').hidden)return
    if(!await confirmAction('견적 글을 삭제할까요?',$('#downloadCert')?'발주 내역, 결제 확인 기록, 사업자등록증과 도면까지 모두 삭제되며 복구할 수 없습니다.':'첨부한 파일과 답변도 삭제되며 복구할 수 없습니다.','삭제',true))return
    try{await post({action:'delete',id:q.id});go(staff?(window.redMobile?'requests':'board'):'mine');toast('삭제했습니다.')}catch(err){toast(err.message)}
  }
  main.querySelectorAll('[data-file]').forEach(el=>el.onclick=()=>download(q.id,q.files[el.dataset.file],el))
  const form=$('#reply')
  const getPrice=staff&&!q.order?bindEstimate(form):null
  if(getPrice)bindQuotePdf(form,getPrice)
  form.onsubmit=async e=>{
    e.preventDefault()
    const data=Object.fromEntries(new FormData(form)), payload={action:'reply',id:q.id,message:data.message}
    if(staff&&data.quote){
      try{Object.assign(payload,getPrice())}catch(err){return showError(err.message)}
      payload.lead=data.lead
      const preview=document.createDocumentFragment()
      for(const {name,quantity,unitPrice} of payload.lines||[]){
        const line=document.createElement('span')
        line.translate=false
        line.className='itemConfirm'
        line.textContent=name+'\n'+quantity.toLocaleString('ko-KR')+' × '+window.redText(money(unitPrice))+' = '+window.redText(money(quantity*unitPrice))
        preview.append(line)
      }
      if(payload.vat!==undefined||payload.discount!==undefined){
        const adjustments=document.createElement('span')
        adjustments.className='itemConfirm'
        adjustments.translate=false
        adjustments.textContent=window.redText('부가세')+' '+window.redText(money(payload.vat||0))+' · '+window.redText('할인(네고)')+' '+window.redText(money(payload.discount||0))
        preview.append(adjustments)
      }
      preview.append(money(payload.amount)+'으로 견적을 등록합니다. 고객이 견적서와 거래명세표를 내려받을 수 있습니다.')
      if(!await confirmAction('견적 답변 등록',preview,'등록')||!form.isConnected)return
    }
    form.inert=true
    try{
      const {mail}=await post(payload)
      await detail(q.id,current)
      $('.answer:last-of-type')?.scrollIntoView({block:'center'})
      toast(!staff?'추가 문의를 등록했습니다.':mail?.status==='sent'?'답변을 등록하고 알림 메일을 보냈습니다.':
        mail?.status==='pending'||mail?.status==='idle'?'답변을 등록했습니다. 알림은 발송 대기 중입니다. 문의·메일에서 확인해 주세요.':'답변을 등록했습니다.')
    }
    catch(err){showError(err.message)}finally{form.inert=false}
  }
}
// Old campaign links and recruitment return URLs still resolve to the
// corresponding section on the design site. Fragment identifiers never reach the server.
function oldHomepage(){
  if(location.pathname!=='/')return false
  const query=new URLSearchParams(location.search)
  return /^#(home|about|overview|optimization|technology|process|case|project|project-request|contact|partners|capability)$/.test(location.hash) ||
    query.get('career_submitted')==='1' || query.get('career')==='submitted'
}
async function render(){
  if(oldHomepage()){
    location.replace(window.redNav.servicePath('design')+location.search+location.hash)
    return
  }
  const current=++generation
  opened=null;$('#newMessage').hidden=true
  let route=location.hash.slice(1)||'board'
  const [view,part]=route.split('/')
  const needsMember=['write','account','mine','view','inbox'].includes(view)
  if(!/^(board|requests|cases|mine|login|signup|guide|privacy|write|view|account|inbox|staff|mail|password|payment)(\/(mine|account|write|view|cases|mold|tooling|print|cnc|design|pcb|new|\d+)){0,3}$/.test(route)){go('board');return}
  if(view==='requests'&&!window.redMobile)return go('board')
  if((view==='mine'||view==='board'||view==='requests') && previous!==view && (previous!=='view'||window.redMobile&&view==='board'))filters={kind:'',stage:'',term:'',page:1}
  if(!member)header()
  previous=view
  window.scrollTo(0,0)
  main.innerHTML='<div class="loading" role="status">불러오는 중…</div>'
  const active=view==='write'?'board':view==='inbox'?'mine':view==='view'?'requests':view
  document.querySelectorAll('[data-nav]').forEach(el=>{
    if(active===el.dataset.nav)el.setAttribute('aria-current','page')
    else el.removeAttribute('aria-current')
  })
  try{
    if(view==='cases')return await showCases(part,current)
    if(view!=='board'&&view!=='requests'&&(!isKnown||needsMember||view==='mail'||view==='staff'||view==='password'||view==='payment')){
      const session=await api('?session=1')
      if(current!==generation)return
      member=session.member;header();isKnown=true
    }
    if(needsMember&&!member){auth(false,route);return}
    if(view==='login'||view==='signup'){
      if(member){go('board');return}
      return auth(view==='signup',route.split('/').slice(1).join('/')||'board')
    }
    if(view==='staff')return staffLogin(part==='cases'?'cases':/^\d+$/.test(part)?'view/'+part:'board')
    if(view==='password')return member?.admin?operatorPassword():staffLogin('password')
    if(view==='payment'){
      if(!member?.operator)return staffLogin('payment')
      shell('엠터치 카드결제 설정','',`<section class="mail-queue" id="mtouchSetup"></section>
        <div class="actions"><a href="#mail" class="btn">문의·메일</a><a class="btn" href="#board">견적 게시판</a></div>`,'mail-admin')
      return await mtouchSetup.mount($('#mtouchSetup'))
    }
    if(view==='mail'){
      if(!member?.admin)return staffLogin(route)
      return await showMail(/^\d+$/.test(part)?Number(part):1)
    }
    if(view==='inbox'){
      shell(member.admin?'미확인 요청':'견적·발주 알림','알림을 선택하면 해당 견적 글이 열립니다.','<div id="inboxList">불러오는 중…</div><div class="actions"><a href="#board" class="btn">전체 게시판</a></div>')
      return checkUpdates(true)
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
const switchLayout=$('#layoutSwitch')
if(switchLayout)switchLayout.addEventListener('click',()=>{
  const target=new URL(location.href)
  target.pathname=window.redMobile?'/':'/m'
  target.searchParams.set('layout',window.redMobile?'desktop':'mobile')
  if(target.hash==='#requests')target.hash='#board'
  switchLayout.href=target.href
})
window.addEventListener('hashchange',render)
window.addEventListener('pageshow',e=>{if(e.persisted)render()})
window.addEventListener('beforeunload',e=>{if(pending){e.preventDefault();e.returnValue=''}})
document.addEventListener('click',e=>{
  if(pending && e.target.closest('a,button')){e.preventDefault();e.stopPropagation();toast('파일 전송이 끝날 때까지 기다려 주세요.')}
},true)
header()
render()
