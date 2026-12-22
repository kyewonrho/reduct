'use strict';

// The board router validates the staff session. Never replace another route
// with the results of an earlier request, even when the same page reopens.
async function showMail(page=1) {
  if (!member?.admin) return go('staff')
  const run = generation
  const current = () => run === generation && member?.admin
  const recipient = 'contact@reduct.co.kr'
  const reasons = {
    not_configured: '발신 계정을 연결해 주세요.',
    authentication: '하이웍스 계정과 메일 전용 비밀번호를 확인해 주세요.',
    invalid_address: '수신 주소를 확인해 주세요.',
    rejected: '메일 서버가 발송을 거부했습니다. 수신 주소와 발송 정책을 확인해 주세요.',
    uncertain: '발송 결과가 불확실합니다. 중복 발송을 피하려면 먼저 수신 여부를 확인하세요.',
    smtp_unavailable: '메일 서버 연결 실패',
    timeout: '메일 서버 응답 시간 초과',
    limit: '메일 발송 한도 도달',
    upstream: '메일 서비스 일시 오류',
    storage: '저장소 일시 오류'
  }
  async function request(data) {
    const response = await fetch('/api/mail'+(data?'':'?page='+page), {
      mode:'same-origin', credentials:'same-origin', redirect:'error', cache:'no-store',
      referrerPolicy:'same-origin', headers:{Accept:'application/json', ...(data?{'Content-Type':'application/json'}:{})},
      ...(data?{method:'POST',body:JSON.stringify(data)}:{})
    }).catch(()=>null)
    if (!response) throw new Error('서버에 연결하지 못했습니다. 새로고침으로 발송 상태를 확인해 주세요.')
    if (current() && response.status===401) {
      member=null
      header()
      main.replaceChildren()
      go('staff')
    }
    const result = await response.json().catch(()=>null)
    if (!response.ok || !result || (data && !result.ok))
      throw new Error(result?.message || '처리 결과를 확인하지 못했습니다. 새로고침으로 상태를 확인해 주세요.')
    return result
  }

  if (!Number.isSafeInteger(page) || page<1 || page>1000000) return go('mail')
  let data
  try {
    data = await request()
  } catch (error) {
    if (!current()) return
    shell('문의·메일 관리','',errorPanel(error.message)+'<div class="actions"><a class="btn" href="#board">견적 게시판</a></div>')
    $('#retry').onclick=render
    return
  }
  if (!current()) return
  const {configured,source,user,sentToday,pending:queue,contacts}=data
  const pages=Math.max(1,Math.ceil(contacts.count/30))
  if (page>pages) return go('mail/'+pages)

  function settings() {
    if (source==='environment') return configured
      ? '<p class="mail-note">발신 계정은 서버 환경 변수에서 관리합니다.</p>'
      : '<p class="error">서버의 발신 계정 설정이 올바르지 않습니다. @reduct.co.kr 이메일과 메일 전용 비밀번호를 확인해 주세요.</p>'
    const form=`<form method="post" class="fields" id="mailConnect" autocomplete="off">
      <p class="mail-note">SMTP를 사용할 수 있는 하이웍스 개인 계정을 연결하세요. 공용메일은 발신 계정으로 쓸 수 없습니다.</p>
      <div class="pair">
        <label>발신 이메일<input type="email" id="mailAddress" placeholder="name@reduct.co.kr" maxlength="160" autocomplete="off" required
          value="${html(user)}" pattern="[^@]+@reduct\\.co\\.kr" title="@reduct.co.kr 이메일 주소를 입력하세요."></label>
        <label>메일 전용 비밀번호<input type="password" id="mailSecret" autocomplete="off" maxlength="256" required aria-describedby="mailHint" placeholder="하이웍스에서 발급한 비밀번호"></label>
      </div>
      <p class="mail-note" id="mailHint">기본 로그인 비밀번호를 입력하지 마세요. 하이웍스의 내 정보 › 설정 › 보안 설정에서
        <a href="https://www.hiworks.com/cs/new_detail/30021" target="_blank" rel="noopener noreferrer">메일 전용 비밀번호</a>를 발급하세요.</p>
      <div class="mail-save">
        <p>${recipient}로 테스트 메일 1건을 보냅니다. 서버가 메일을 접수하면 계정 정보를 암호화해 저장하고 이전에 대기 중이던 알림도 발송합니다.</p>
        <button class="btn primary" type="submit">테스트 후 연결</button>
      </div>
    </form>`
    return configured?`<details class="mail-edit"><summary>발신 계정 변경 ${icon('ChevronDown',16)}</summary>${form}</details>`:form
  }

  const jobTitles = {request:'견적 요청',reply:'견적 답변',order:'발주 접수',transfer:'이체 완료 알림'}
  function job(item,index) {
    const state = item.active ? '발송 중' : !configured ? '연결 필요' : item.next===null ? '직접 재시도'
      : !item.attempt ? '대기 중' : item.next>Date.now() ? '자동 재시도 예정' : '자동 재시도 대기'
    const when = configured && !item.active && item.next>Date.now() ? ' · '+timeLabel(item.next)+' 이후' : ''
    const label = item.type==='contact' ? '홈페이지 문의' :
      `<a href="#view/${Number(item.id)}">${html(jobTitles[item.type])} · No. ${html(num(item.id))}</a>`
    const error=Object.hasOwn(reasons,item.error)?reasons[item.error]:'발송 상태를 확인해 주세요.'
    return `<div class="mail-job">
      <div><strong>${label}</strong><time>${timeLabel(item.at)}</time></div>
      <div><b>${state}${when}</b> <span>시도 ${Number(item.attempt)}회</span>
        ${item.error && !item.active?`<p>${error}</p>`:''}</div>
      ${configured && !item.active?`<button class="btn" data-mail-job="${index}">${item.attempt?'다시 보내기':'지금 보내기'}</button>`:''}
    </div>`
  }

  function contact(item) {
    const diagnosis=item.kind==='diagnosis'
    const info = [item.Company==='-'?'':item.Company,item.Name].filter(Boolean).join(' · ')
    return `<details><summary>
      <span class="badge s0">${diagnosis?'원가 진단':'일반 문의'}</span>
      <span><b>${html(diagnosis?item.Diagnosis_Type:item.Inquiry_Type)}</b><small translate="no">${html(info)}</small></span>
      <time>${timeLabel(item.at)}</time>${icon('ChevronDown',18)}
    </summary><div></div></details>`
  }

  function contactBody(item,area) {
    const fields = [
      ['이름',item.Name],['회사',item.Company],['연락처',item.Phone],['이메일',item.Email],
      ['문의 유형',item.Inquiry_Type],['문의 내용',item.Message],['진단 유형',item.Diagnosis_Type],
      ['진행 단계',item.Project_Stage],['현재 원가',item.Current_Cost],['목표 원가',item.Target_Cost],
      ['목표 절감액',item.Target_Saving],['수량',item.Quantity],['보유 자료',item.Documents],
      ['추가 사항',item.Additional_Note],['작성 언어',item.Language]
    ]
    area.innerHTML='<dl class="rows">'+fields.filter(([,v])=>v && v!=='-').map(([k,v])=>row(k,v,!['문의 유형','진단 유형','진행 단계','작성 언어'].includes(k))).join('')+'</dl>'
    if (/^[a-z\d._+-]+@[a-z\d.-]+\.[a-z]{2,}$/i.test(item.Email)) {
      const reply=document.createElement('a')
      reply.className='btn'
      reply.href='mailto:'+item.Email
      reply.textContent='메일 앱에서 답장'
      area.append(reply)
    }
  }

  const moveToContacts=location.hash.startsWith('#mail/') && !$('.mail-admin')
  shell('문의·메일 관리','홈페이지 문의 내역과 견적·발주·이체 알림 발송 상태를 확인합니다.',`
    <div class="mail-heading">
      <h2>발신 계정 <span class="badge ${configured?'s2':'s0'}">${configured?'연결됨':'연결 필요'}</span></h2>
      <button class="btn" id="mailRefresh">새로고침</button>
    </div>
    <div class="mail-setup">
      ${configured?`<div class="mail-current"><strong>${html(user)}</strong>
        <button class="btn" id="mailTest">테스트 발송</button>
        ${source==='stored'?'<button class="btn" id="mailDisconnect">연결 해제</button>':''}</div>`:''}
      ${settings()}
    </div>
    <div class="mail-summary">
      <div><b>오늘 SMTP 접수</b><strong>${Number(sentToday).toLocaleString('ko-KR')}건</strong>
        <small>한국 시간 기준 · 테스트 포함</small></div>
      <dl>
        <div><dt>견적 요청 · 발주 접수 · 이체 완료 알림 · 홈페이지 문의</dt><dd>${recipient}</dd></div>
        <div><dt>담당자 답변 알림</dt><dd>의뢰인 이메일</dd></div>
      </dl>
    </div>
    <section class="mail-queue">
      <h2>발송 대기 <span>${Number(queue.count)}건</span></h2>
      ${queue.count?`<p class="mail-note">${configured?'담당자가 게시판을 열어 두면 대기 중인 알림을 순서대로 보냅니다. 직접 재시도가 필요한 건은 사유를 확인해 주세요.':'발신 계정을 연결하면 대기 중인 알림을 보낼 수 있습니다.'}${queue.count>queue.items.length?' 최근 '+queue.items.length+'건을 표시합니다.':''}</p>`:''}
      <div class="mail-jobs">${queue.items.map(job).join('')||'<p>대기 중인 메일이 없습니다.</p>'}</div>
    </section>
    <section class="mail-inquiries">
      <h2 tabindex="-1">홈페이지 문의 <span>${Number(contacts.count)}건</span></h2>
      <p class="mail-note">최근 90일간 접수한 일반 문의와 원가 진단 신청입니다.</p>
      <div class="guides">${contacts.items.map(contact).join('')||'<p class="empty">접수한 문의가 없습니다.</p>'}</div>
      ${pages>1?`<nav class="pages" aria-label="홈페이지 문의 페이지">
        ${page>1?`<a aria-label="이전 페이지" href="#mail/${page-1}">${icon('ChevronLeft',18)}</a>`:''}
        <span>${page} / ${pages}</span>
        ${page<pages?`<a aria-label="다음 페이지" href="#mail/${page+1}">${icon('ChevronRight',18)}</a>`:''}
      </nav>`:''}
    </section>
    <div class="actions">${member.operator?'<a class="btn" href="#payment">엠터치 카드결제 설정</a><a class="btn" href="#password">운영자 비밀번호 변경</a>':''}<a class="btn" href="#board">견적 게시판</a></div>`,'mail-admin')

  const area=$('.mail-admin')
  let busy=false
  async function submit(button,payload) {
    if (busy || !current()) return
    busy=true
    const before=button.textContent
    const controls=area.querySelectorAll('button,input')
    controls.forEach(el=>el.disabled=true)
    button.textContent='처리 중…'
    try {
      const response=await request(payload)
      if (!current() || !area.isConnected) return
      if(payload.action==='connect'||payload.action==='test'){nextMailCheck=0;checkUpdates(true)}
      toast(response.message)
      await showMail(page)
    } catch(error) {
      if (current() && area.isConnected) {
        toast(error.message)
        if (payload.action==='retry') await showMail(page)
      }
    } finally {
      busy=false
      controls.forEach(el=>el.disabled=false)
      button.textContent=before
    }
  }
  $('#mailRefresh').onclick=async function(){
    if (busy || !current()) return
    busy=true
    this.disabled=true
    this.textContent='갱신 중…'
    try { await showMail(page) } finally { busy=false }
  }
  const form=$('#mailConnect')
  if (form) {
    $('#mailAddress').onchange=function(){this.value=this.value.trim().replace(/@reduct\.co\.kr$/i,'@reduct.co.kr')}
    form.onsubmit=e=>{
      e.preventDefault()
      const secret=$('#mailSecret')
      const payload={action:'connect',email:$('#mailAddress').value.trim(),password:secret.value}
      secret.value=''
      submit($('button',form),payload)
      payload.password=''
    }
    const editor=$('.mail-edit')
    if (editor) editor.ontoggle=()=>{if (!editor.open) $('#mailSecret',editor).value=''}
  }
  if ($('#mailTest')) $('#mailTest').onclick=async function() {
    if (await confirmAction('테스트 메일 발송',recipient+'로 테스트 메일을 1건 보냅니다. 성공하면 계정 문제로 중단했던 알림도 다시 발송합니다.','발송'))
      submit(this,{action:'test'})
  }
  if ($('#mailDisconnect')) $('#mailDisconnect').onclick=async function() {
    if (await confirmAction('발신 계정 연결 해제','저장한 발신 계정 정보를 삭제합니다. 다시 연결할 때까지 자동 발송이 중단됩니다.','연결 해제',true))
      submit(this,{action:'disconnect'})
  }
  area.querySelectorAll('[data-mail-job]').forEach(button=>{
    const item=queue.items[button.dataset.mailJob]
    button.onclick=async()=>{
      const note=item.error==='uncertain'?reasons.uncertain:'대기 중인 메일 1건을 지금 보냅니다.'
      if (await confirmAction(button.textContent,note,'발송')) submit(button,{action:'retry',key:item.key})
    }
  })
  area.querySelectorAll('.mail-inquiries details').forEach((entry,i)=>{
    entry.ontoggle=()=>{
      const body=$('div',entry)
      if (entry.open) contactBody(contacts.items[i],body)
      else body.replaceChildren()
    }
  })
  if (moveToContacts) {
    const heading=$('.mail-inquiries h2')
    heading.focus({preventScroll:true})
    heading.scrollIntoView({block:'start'})
  }
}
