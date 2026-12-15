'use strict'
// The touch home and the searchable board are distinct routes. The quote form,
// session, attachment handling, replies and order actions are shared with desktop.
;(()=>{
  Object.assign(window.redTranslations ||= {},{
    '제작 방식을 선택하고 도면을 올려 주세요.':['Choose a process and upload your files.','製造方法を選び、図面を添付してください。'],
    '제작 방식 선택':['Choose a process','製造方法を選択'],
    '평균 납기 · 영업일 기준':['Lead time in business days','平均納期（営業日）'],
    '최근 견적 요청':['Recent requests','最近の見積依頼'],
    '전체 보기':['View all','すべて表示'],
    '모든 제작 방식':['All processes','全製造方法'],
    '변경':['Change','変更'],
    '닫기':['Close','閉じる'],
    '작성 중인 견적 요청을 닫을까요?':['Leave this quote request?','見積依頼の作成を終了しますか？'],
    '입력한 내용과 첨부파일은 저장되지 않습니다.':['Your entries and attached files won’t be saved.','入力内容と添付ファイルは保存されません。'],
    '나가기':['Leave','終了する'],
    '게시판 검색':['Search requests','見積検索'],
    '견적 요청 방법':['How to request a quote','見積依頼の方法'],

  })
  function start(){
    const tile=kind=>{
      const name=choices[kind].name
      const times=kind==='mold'?'T0 샘플 45일':leadTimes[kind]
      return `<a class="mProcess" href="#write/${kind}" title="${name} 평균 납기  ${leadLabel(kind)}">
        <strong>${name}</strong><span class="mTime">${times}</span>
        <span class="part ${kind}" aria-hidden="true"></span>
        <span class="mNext" aria-hidden="true">${icon('ChevronRight',16)}</span>
      </a>`
    }
    return `<section class="mIntro">
      <div class="wrap"><h1>제조 견적 요청</h1><p>제작 방식을 선택하고 도면을 올려 주세요.</p></div>
    </section>
    <div class="wrap mLanding">
      <section class="mMake">
        <div class="mHead"><h2>제작 방식 선택</h2><span class="mAverage">${icon('Clock',15)}평균 납기 · 영업일 기준</span></div>
        <div class="mProcesses">${kinds.map(tile).join('')}</div>
        ${paymentInfo}
      </section>`
  }
  function search(){
    return `<form id="search" role="search" aria-label="게시판 검색">
      <input type="search" maxlength="80" placeholder="${member?.admin?'접수번호 또는 제목 검색':'접수번호 또는 내 글 검색'}" aria-label="접수번호 또는 내 글 제목 검색" value="${html(filters.term)}">
      <button aria-label="검색">${icon('Search',20)}</button>
    </form>
    <div class="mSelects">
      <label><select id="mKind" aria-label="제작 방식"><option value="">모든 제작 방식</option>
        ${kinds.map(key=>`<option value="${key}" ${filters.kind===key?'selected':''}>${choices[key].name}</option>`).join('')}
      </select>${icon('ChevronDown',17)}</label>
      <label><select id="state" aria-label="진행 상태">${stageOptions()}</select>${icon('ChevronDown',17)}</label>
    </div>`
  }
  function board(mine){
    const home=previous==='board'
    const title=mine?'내 견적':home?'제조 견적 요청':'견적 게시판'
    document.title=title+' | REDUCT'
    main.innerHTML=`${home?start():'<div class="wrap mFull">'}
      <section id="list" class="mRequests">
        <div id="updates" hidden></div>
        <div class="mHead">${home?
          `<h2>최근 견적 요청</h2><a href="#requests">전체 보기 ${icon('ChevronRight',16)}</a>`:
          `<h1>${title}</h1><a class="btn primary" href="#board">${icon('Plus',17)}견적 요청</a>`}
        </div>
        ${home?'':search()}
        <div id="results" aria-live="polite" aria-busy="true"></div>
        <p class="mPrivate">${icon('ShieldCheck',16)}글 내용과 첨부파일은 작성자와 담당자만 볼 수 있습니다.</p>
        ${home?`<a class="mGuide" href="#guide">${icon('FileText',20)}견적 요청 방법${icon('ChevronRight',18)}</a>`:''}
      </section>
    </div>`
    if(!home){
      const refresh=()=>{filters.page=1;loadBoard(mine)}
      $('#search').onsubmit=e=>{e.preventDefault();filters.term=$('#search input').value.trim();$('#search input').blur();refresh()}
      $('#search input').oninput=e=>{if(!e.target.value&&filters.term){filters.term='';refresh()}}
      $('#state').onchange=e=>{filters.stage=e.target.value;refresh()}
      $('#mKind').onchange=e=>{filters.kind=e.target.value;refresh()}
    }
    loadBoard(mine)
  }
  function list(data,pinned,mine,pages,pageNumbers,samples){
    const home=previous==='board'
    const info=pinned.map(n=>`<a class="mNotice" href="#guide/${notices.indexOf(n)}">${icon('Megaphone',16)}<span>${n.title}</span>${icon('ChevronRight',16)}</a>`).join('')
    const recent=home?data.items.slice(0,4):data.items
    const posts=recent.map(row=>`<a class="mRequest" href="#view/${row.id}">
      <span class="mMeta"><small class="newTag" data-post="${row.id}" hidden>${member?.admin?'미확인':'새 알림'}</small>
        <strong>${choices[row.kind].name}</strong>${badge(row.state)}</span>
      <span class="mSubject">${icon('LockKeyhole',15)}<b ${row.title?'translate="no"':''}>${html(row.title||'비공개 견적 요청입니다.')}</b></span>
      <span class="mFoot"><span>No. ${num(row.id)}</span><time>${dateLabel(row.created)}</time>${row.mine?'<strong>내 글</strong>':''}</span>
    </a>`).join('')
    const examples=samples.map(item=>`<div class="mRequest quoteSample">
      <span class="mMeta"><strong>${choices[item.kind].name}</strong>${sampleTag}${badge(item.state)}</span>
      <span class="mSubject"><b>${html(item.title)}</b></span>
      <span class="mFoot">${sampleDate(item)}</span>
    </div>`).join('')
    const filtered=filters.term||filters.kind||filters.stage
    const empty=`<div class="mEmpty">${icon('ClipboardList',27)}
      <p>${filtered?'조건에 맞는 견적 요청이 없습니다.':mine?'아직 작성한 견적 글이 없습니다.':'아직 등록된 견적 요청이 없습니다.'}</p>
      ${filtered?'<button id="reset">검색 조건 초기화</button>':home?'':'<a href="#board">첫 견적 요청하기</a>'}
    </div>`
    const pager=!home&&pages>1?`<div class="pages">
       <button data-page="${filters.page-1}" aria-label="이전" ${filters.page===1?'disabled':''}>${icon('ChevronLeft')}</button>
       ${pageNumbers.map(p=>`<button data-page="${p}" aria-current="${p===filters.page?'page':'false'}">${p}</button>`).join('')}
       <button data-page="${filters.page+1}" aria-label="다음" ${filters.page===pages?'disabled':''}>${icon('ChevronRight')}</button>
    </div>`:''
    return `<div class="mItems">${home?'':info}${(posts+examples)||empty}${home?info:''}</div>${pager}`
  }
  function processPicker(form,preselected){
    const options=form.querySelector('.radios')
    const summary=document.createElement('button')
    options.id='processOptions'
    summary.type='button'
    summary.className='mChosen'
    summary.setAttribute('aria-controls',options.id)
    options.before(summary)
    function expand(open){
      const kind=form.elements.kind.value
      options.hidden=!open
      summary.setAttribute('aria-expanded',String(open))
      summary.innerHTML='<span class="part '+kind+'" aria-hidden="true"></span><strong>'+choices[kind].name+
        '</strong><span>'+(open?'닫기':'변경')+'</span>'+icon(open?'ChevronUp':'ChevronDown',17)
    }
    summary.onclick=()=>expand(options.hidden)
    options.addEventListener('change',()=>{expand(false);summary.focus({preventScroll:true})})
    expand(!preselected)
    // A tap on the dock should never discard a partly completed request by accident.
    let dirty=false
    form.addEventListener('input',()=>{dirty=true})
    form.addEventListener('change',()=>{dirty=true})
    const controller=new AbortController()
    window.addEventListener('hashchange',()=>controller.abort(),{once:true,signal:controller.signal})
    document.addEventListener('click',async event=>{
      if(!form.isConnected){controller.abort();return}
      const link=event.target.closest('a')
      if(!dirty||!link||event.defaultPrevented||event.ctrlKey||event.metaKey||link.target||link.protocol!==location.protocol)return
      if(link.href===location.href)return
      event.preventDefault()
      if(document.querySelector('#touchMenu')?.open)document.querySelector('#touchMenu').close()
      if(await confirmAction('작성 중인 견적 요청을 닫을까요?','입력한 내용과 첨부파일은 저장되지 않습니다.','나가기',true)&&form.isConnected){
        controller.abort()
        location.assign(link.href)
      }
    },{signal:controller.signal})
  }
  window.redMobile={board,list,processPicker}
})()
