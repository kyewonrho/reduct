'use strict'

const cancellationGuide='결제 완료 이후 제조 착수 시 취소가 불가능합니다.'
const transferTiming='입금 후 3시간 이내에 입금을 확인하고 제작을 시작합니다.'
const cardTiming='카드 승인이 확인되면 즉시 제조를 시작합니다.'
const cardRemoval='제조 시작과 동시에 결제 요청용 상품명, 이름, 전화번호와 이메일을 삭제합니다. 원본 견적과 결제 금액, 거래번호, 처리 시각은 유지됩니다.'
const mtouchPrivacy='엠터치 결제 시 케이원피에스에 주문번호, 금액, 상품명, 이름, 전화번호와 이메일을 전달합니다. 카드번호와 유효기간은 엠터치 결제창에만 입력하며 리덕트에 저장되지 않습니다.'
const checkoutLabel='발주하고 카드결제'
const checkoutUrl=id=>'/quotes/checkout?lang='+window.redNav.lang+'#'+id
const pricedReply=q=>q.replies.filter(r=>r.reviewer&&r.amount).at(-1)
function orderEvent(q,staff){
  const o=q.order
  return staff?Math.max(q.created,o?.created||0,o?.reportedAt||0,o?.card?.method==='mtouch'?o.productionAt||0:0):
    Math.max(o?.confirmedAt||0,o?.paidAt||0,o?.productionAt||0,o?.shippedAt||0,o?.completedAt||0)
}
const lastEvent=q=>Math.max(q.replies.at(-1)?.created||q.created,orderEvent(q,true),orderEvent(q,false))
function jumpToEvent(q){
  const last=q.replies.at(-1)?.created||0
  const target=orderEvent(q,member.admin)>last&&q.order?'#orderZone':'#answers article:last-child'
  $(target)?.scrollIntoView({block:target==='#orderZone'?'start':'center'})
}
function transferGuide(){
  return `<div class="bankHours"><strong>${transferTiming}</strong></div>`
}
function orderItems(q,quote){
  if(quote?.lines?.length)return quoteLines(quote)
  return `<ul class="orderItems">${(q.items||[q]).map(({kind,details:d,name})=>`<li>
    ${name?`<b translate="no">${html(name)}</b>`:''}
    <span>${choices[kind].name}${kind==='print'?' · '+html(d.option):''}</span>
    <span translate="no">${html(d.material)}</span>
    <span>${d.quantity.toLocaleString('ko-KR')}${quantityUnit(kind)}</span>
  </li>`).join('')}</ul>`
}
function orderForm(q,quote){
  const d=q.details
  return `<section class="orderBox">
    <div class="orderHead"><div><h2>발주 금액</h2><strong>${money(quote.amount)}</strong></div>
      <button class="btn primary" id="openOrder" aria-expanded="false" aria-controls="orderForm">발주하기</button>
    </div>
    <form class="fields" id="orderForm" hidden>
      ${orderItems(q,quote)}
      ${quote.lead?`<p class="orderSummary">예상 납기　<span translate="no">${html(quote.lead)}</span></p>`:''}
      <label>사업자등록증 <small>필수 · PDF, JPG, PNG 한 개 · 최대 5MB</small>
        <input type="file" name="certificate" required accept=".pdf,.jpeg,.jpg,.png,application/pdf,image/jpeg,image/png">
      </label>
      <p class="orderHint">주민등록번호 등 불필요한 개인정보는 가려 주세요.</p>
      <fieldset><legend>결제 방법</legend>
        <div class="methodChoices"><label><input type="radio" required name="payment" value="transfer">계좌이체</label>
          <label><input type="radio" required name="payment" value="card">카드결제</label></div>
        <div id="transferInfo" hidden>
          <p>발주 후 하나은행 입금 계좌가 표시됩니다. 이체 후 <b>이체 완료</b> 버튼을 눌러 주세요.</p>
          ${transferGuide()}
        </div>
      </fieldset>
      <fieldset id="cardInfo" aria-describedby="cardRemovalNotice" hidden disabled>
        <legend>${q.mtouchEnabled?'엠터치 수기결제':'카드 수기결제 요청'}</legend>
        ${q.mtouchEnabled?`<div class="payNotice"><strong>${icon('CreditCard',18)} 카드번호와 유효기간 입력</strong>
          <p>발주를 확인하면 엠터치 결제창이 열립니다. 카드번호와 유효기간을 입력하고 결제를 완료해 주세요.</p></div>`:
          '<p class="orderHint">발주 신청만으로는 결제되지 않습니다. 리덕트 담당자가 엠터치에서 수기결제를 진행합니다.</p>'}
        <div class="pair">
          <label>구매 상품명<input name="product" required maxlength="100" value="${html(q.title)}"></label>
          <label>결제금액<input readonly value="${money(quote.amount)}"></label>
          <label>고객 이름<input name="name" autocomplete="name" required maxlength="50" value="${html(d.name)}"></label>
          <label>고객 전화번호<input name="phone" type="tel" autocomplete="tel" required maxlength="40" placeholder="010-0000-0000" value="${html(d.phone)}"></label>
        </div>
        <div class="pair">
          <label>고객 이메일 <small>선택</small><input name="email" type="email" autocomplete="section-contact email" maxlength="254" value="${html(d.email)}"></label>
          <label>명세서 발급용 이메일 <small>필수</small><input name="statementEmail" type="email" required autocomplete="section-statement billing email" maxlength="254" value="${html(d.email)}"></label>
        </div>
        <div class="cardRemovalNotice" id="cardRemovalNotice">
          <strong>${icon('ShieldCheck',17)}결제 요청 정보 자동 삭제</strong>
          <p>${cardRemoval}</p>
        </div>
        <div class="payNotice"><strong>${cardTiming}</strong><p>${q.mtouchEnabled?mtouchPrivacy:'담당자가 결제 방법을 안내합니다. 승인이 거절되면 제작이 보류됩니다.'}</p></div>
      </fieldset>
      <p class="noCancel">${cancellationGuide}</p>
      <div class="consent"><label class="check"><input type="checkbox" name="agree" required>발주 조건과 개인정보 수집·이용에 동의합니다. (필수)</label>
        <details><summary>수집·이용 안내</summary>${orderPrivacy}</details></div>
      <p class="orderError" role="alert" hidden></p>
      <div class="actions"><button type="button" id="closeOrder" class="btn">닫기</button>
        <button class="btn primary" type="submit">발주 신청</button></div>
    </form>
  </section>`
}
function paymentPanel(q,staff){
  const o=q.order,card=o.card,bank=o.bank,paid=o.paidAt,started=o.productionAt
  const quoted=q.replies.find(reply=>reply.created===o.quoteAt&&reply.amount)
  const amount=money(o.amount)
  const method=card?'카드결제 · '+(card.method==='sms'?'SMS 결제':'수기결제'):'계좌이체'
  const manual=card?.method==='manual'&&!paid&&staff
  const online=card?.method==='mtouch'&&!paid
  let action='',next=''
  if(q.state===8 && o.shippedAt){
    if(staff){
      next='고객이 제품을 받았는지 확인한 후 거래를 완료해 주세요.'
      action='거래 완료'
    }
  }else if(q.state===5 && started && paid){
    if(staff){
      next='제품을 발송한 후 배송 시작을 눌러 주세요.'
      action='배송 시작'
    }
  }else if(online){
    next=staff?'엠터치 승인 대기 중입니다. 승인 확인 후 자동으로 제조를 시작합니다.':'이미 결제했다면 다시 결제하지 말고 카드사 승인 내역을 확인해 주세요.'
  }else if(card){
    if(!paid){
      if(started)next=staff?'고객에게 카드 결제를 진행하고 실제 승인 결과를 확인해 주세요.':'카드 승인 확인 중입니다.'
      else next=staff?'엠터치에서 실제 승인을 확인한 후 결제 확인을 눌러 주세요.':cardTiming
      if(staff)action=manual&&!started?'결제 확인 및 제조 시작':'결제 확인'
    }else if(!started){
      next=staff?'명세서 발급용 이메일을 확인하고 제조를 시작해 주세요.':'카드 승인이 확인되었습니다. 제조 시작을 기다리고 있습니다.'
      if(staff)action='제조 시작'
    }
  }else if(!paid){
    if(o.reportedAt){
      next=staff?'하나은행 계좌에 '+amount+'이 입금됐는지 확인해 주세요.':'이체 완료를 알렸습니다. 입금 확인 대기 중입니다.'
      if(staff)action='입금 확인'
    }else if(staff){
      next='고객의 이체 완료 알림을 기다리고 있습니다.'
      if(q.state===3)action='발주 확인'
    }
    else{
      next='이체 후 이체 완료 버튼을 눌러 주세요.'
      if(bank)action='이체 완료'
    }
  }else if(!started){
    next=staff?'입금이 확인되었습니다. 제조를 시작해 주세요.':'입금이 확인되었습니다. 제조 시작을 기다리고 있습니다.'
    if(staff)action='제조 시작'
  }
  const paymentState=paid?(card?'결제 완료':'입금 확인 완료'):card?'카드 승인 대기':o.reportedAt?'입금 확인 대기':'이체 대기'
  const f=o.certificate
  return `<section class="orderBox">
    <div class="orderHead"><div><h2>발주 내역</h2><strong>${amount}</strong></div>${detailBadge(q)}</div>
    <p class="orderSummary">${method} · <b>${paymentState}</b></p>
    ${quoted?.lines?.length||q.items?.length>1?`<details class="orderBreakdown"><summary>발주 품목</summary>${orderItems(q,quoted)}</details>`:''}
    ${card||paid?'':`<div class="bankPanel">
      ${bank?`<div class="bankTop"><div>${html(bank.bank)} · 예금주 ${html(bank.holder)}<strong>${html(bank.account)}</strong></div>
        <button id="copyAccount" class="btn" type="button">계좌 복사</button></div>`:
        '<p>입금 계좌를 불러오지 못했습니다. 담당자에게 문의해 주세요.</p>'}
      ${transferGuide()}
    </div>`}
    ${manual?`<div class="manualPayment">
      <div><strong>엠터치 수기결제</strong><p>승인 금액과 발주 금액이 일치하는지 확인해 주세요.</p></div>
      <div class="manualTools">
        <a href="tel:${card.phone.replace(/[^+0-9]/g,'')}" class="btn">고객에게 전화</a>
        <a id="openMtouch" href="https://svc.mtouch.com/" target="_blank" rel="noopener noreferrer" class="btn">${icon('CreditCard',18)}엠터치 열기</a>
      </div>
    </div>`:''}
    ${online&&!staff?`<div class="orderNext"><strong>${cardTiming}</strong>
      <button id="resumeMtouch" class="btn primary" type="button">엠터치에서 결제하기</button></div>`:''}
    ${online&&staff&&member.operator?`<details class="orderBreakdown"><summary>엠터치 승인 결과 다시 확인</summary>
      <form id="verifyMtouch" class="fields vertical" autocomplete="off">
        <p class="orderHint">엠터치에서 이미 승인된 거래번호만 입력해 주세요. 추가 결제는 발생하지 않습니다.</p>
        <label>엠터치 거래번호<input id="mtouchTrx" required maxlength="13" pattern="[A-Za-z0-9_\\-]{1,13}" autocomplete="off"></label>
        <div class="actions"><a class="btn" href="https://svc.mtouch.com/" target="_blank" rel="noopener noreferrer">엠터치 열기</a>
        <button class="btn primary" type="submit">승인 결과 다시 확인</button></div>
      </form></details>`:''}
    ${next?`<div class="orderNext"><strong>${next}</strong>
      ${action?`<button id="paymentAction" type="button" class="btn primary">${action}</button>`:''}</div>`:''}
    ${card&&!online&&!paid&&!started&&staff?`<p class="orderHint">${cardTiming}</p>`:''}
    ${card&&paid&&!started?`<p class="orderHint">${cardRemoval}</p>`:''}
    ${card&&started&&!card.name?'<p class="orderHint">카드 결제 요청에 입력한 개인정보를 삭제했습니다.</p>':''}
    ${!card&&paid&&!started?transferGuide():''}
    <dl class="rows">
      ${row('발주 일시',timeLabel(o.created))}
      ${o.trackId?row('결제 주문번호',o.trackId,true):''}
      ${o.trxId?row('엠터치 거래번호',o.trxId,true):''}
      ${o.lead?row('예상 납기',o.lead):''}
      ${card?.name?row('구매 상품명',card.product,true)+row('고객 이름',card.name,true)+row('전화번호',card.phone)+(card.email?row('고객 이메일',card.email,true):'')+
        (card.statementEmail?row('명세서 발급용 이메일',card.statementEmail,true):''):''}
      ${o.reportedAt?row('이체 완료 알림',timeLabel(o.reportedAt)):''}
      ${paid?row(card?'결제 확인':'입금 확인',timeLabel(paid)):''}
      ${started?row('제조 시작',timeLabel(started)):''}
      ${o.shippedAt?row('배송 시작',timeLabel(o.shippedAt)):''}
      ${o.completedAt?row('거래 완료',timeLabel(o.completedAt)):''}
    </dl>
    <strong>사업자등록증</strong>
    <button id="downloadCert" class="file" type="button" aria-label="사업자등록증 다운로드">${icon('Paperclip',18)}<b>${html(f.name)}</b><span>${sizeText(f.size)}</span>${icon('Download',19)}</button>
    <p class="noCancel">${cancellationGuide}</p>
  </section>`
}
function bindOrder(q,current){
  if(opened?.id===q.id)opened.billingOpen=!!(q.order?.card?.name&&!q.order.productionAt)
  bindQuoteProgress(q,current)
  bindQuoteDocuments(q,current)
  const zone=$('#orderZone'),staff=member.admin,quote=pricedReply(q),o=q.order
  $('#delete').hidden=!!o&&!staff
  if(o)$('#estimatePanel')?.remove()
  if(!o&&(!q.mine||staff||!quote))return
  const version=o?'o'+Math.max(orderEvent(q,true),orderEvent(q,false)):'q'+quote.created
  if(zone.dataset.version===version)return
  if(zone.dataset.version&&!o)toast('견적 금액이 변경됐습니다. 새 견적을 확인하고 발주해 주세요.')
  zone.dataset.version=version
  zone.innerHTML=o?paymentPanel(q,staff):orderForm(q,quote)
  if(!o)return bindOrderForm(q,quote,current,zone)
  const cert=$('#downloadCert')
  cert.onclick=()=>download(q.id,o.certificate,cert)
  const resume=$('#resumeMtouch')
  if(resume)resume.onclick=async()=>{
    if(await confirmAction('카드 결제를 진행할까요?','이미 결제했다면 다시 결제하지 말고 카드사 승인 내역을 확인해 주세요.','엠터치에서 결제하기')&&resume.isConnected){
      location.assign(checkoutUrl(q.id))
    }
  }
  const verify=$('#verifyMtouch')
  if(verify)verify.onsubmit=async event=>{
    event.preventDefault()
    if(verify.inert)return
    verify.inert=true
    try{
      await post({action:'mtouchVerify',id:q.id,trxId:$('#mtouchTrx').value.trim()})
      await refreshOrder(q.id,current,'카드 승인을 확인하고 제조를 시작했습니다.')
    }catch(e){toast(e.message)}finally{verify.inert=false}
  }
  const copy=$('#copyAccount')
  if(copy)copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(o.bank.account.replaceAll('-',''));toast('계좌번호를 복사했습니다.')}
    catch{toast('계좌번호를 길게 눌러 복사해 주세요.')}
  }
  const button=$('#paymentAction')
  if(!button)return
  const amount=money(o.amount)
  const [action,title,message,done]=!staff?
    ['reportTransfer','이체를 완료하셨나요?',amount+'을 이체하셨다면 입금 확인을 요청해 주세요.','입금 확인을 요청했습니다.']:
    q.state===3&&o.payment==='transfer'?['confirmOrder','발주 접수를 확인할까요?','고객에게 발주 확인을 알립니다. 실제 입금 확인과 제조 시작은 별도입니다.','발주를 확인했습니다.']:
    q.state===8?['completeOrder','거래를 완료할까요?','고객이 제품을 받았다면 거래완료로 표시해 주세요.','거래를 완료했습니다.']:
    q.state===5&&o.paidAt?['shipOrder','배송을 시작할까요?','제품을 발송했다면 배송중으로 표시해 주세요.','배송중으로 변경했습니다.']:
    q.state===3&&o.card?.method==='manual'?['confirmAndStart','결제 확인 및 제조 시작',amount+'\n엠터치에서 실제 승인을 확인한 경우에만 진행하세요. 제조를 시작하면 결제 요청용 연락처가 삭제됩니다.','카드 승인을 확인하고 제조를 시작했습니다.']:
    o.card&&o.paidAt?['startProduction','제조를 시작할까요?',cardRemoval+'\n'+cancellationGuide,'제조를 시작하고 카드 결제 요청 정보를 삭제했습니다.']:
    o.paidAt?['startProduction','제조를 시작할까요?',amount+' 입금 확인이 완료되었습니다. '+cancellationGuide,'제조를 시작했습니다.']:
    ['confirmPayment',o.card?'카드 승인이 완료됐나요?':'실제 입금을 확인하셨나요?',o.card?
      amount+'의 카드 승인을 확인한 경우에만 눌러 주세요. 이 버튼으로 결제가 실행되지는 않습니다.':
      '하나은행 계좌에 '+amount+'이 입금된 경우에만 눌러 주세요. 제조 시작은 다음 단계에서 직접 진행합니다.',o.card?'결제 완료로 표시했습니다.':'입금을 확인했습니다.']
  button.onclick=async()=>{
    if(!await confirmAction(title,message,button.textContent)||!button.isConnected)return
    button.disabled=true
    try{await post({action,id:q.id})}
    catch(err){toast(err.message);button.disabled=false;return}
    if((action==='startProduction'||action==='confirmAndStart')&&o.card){
      // Discard the temporary billing fields even if the refresh is interrupted.
      o.card={method:o.card.method}
      if(zone.isConnected)zone.textContent=done
    }
    try{await refreshOrder(q.id,current,done)}
    catch{toast(done+' 새로고침해 내역을 확인해 주세요.')}
  }
}
async function refreshOrder(id,current,message){
  if(current!==generation)return
  const draft=$('#reply textarea').value
  await detail(id,current)
  if(current!==generation)return
  $('#reply textarea').value=draft
  $('#orderZone').scrollIntoView({block:'start'})
  toast(message)
}
function bindOrderForm(q,quote,current,zone){
  const form=$('#orderForm'),openOrder=$('#openOrder'),cardInfo=$('#cardInfo')
  const error=$('.orderError',form),button=$('[type=submit]',form)
  const fail=msg=>{error.textContent=msg;error.hidden=false;error.scrollIntoView({block:'center'})}
  const toggle=visible=>{
    form.hidden=!visible;openOrder.hidden=visible
    openOrder.setAttribute('aria-expanded',String(visible))
    zone.scrollIntoView({block:'start'})
    if(visible)form.elements.certificate.focus({preventScroll:true})
    else openOrder.focus({preventScroll:true})
  }
  openOrder.onclick=()=>toggle(true)
  $('#closeOrder').onclick=()=>toggle(false)
  for(const radio of form.querySelectorAll('[name=payment]'))radio.onchange=()=>{
    const card=radio.value==='card'
    cardInfo.hidden=cardInfo.disabled=!card
    $('#transferInfo').hidden=card
    button.textContent=card?(q.mtouchEnabled?checkoutLabel:'발주 및 결제 요청'):'발주 신청'
    error.hidden=true
  }
  let item
  form.onsubmit=async e=>{
    e.preventDefault()
    if(pending)return
    const {payment,product,name,phone,email,statementEmail}=Object.fromEntries(new FormData(form))
    const file=form.elements.certificate.files[0]
    if(!file?.size||file.size>5*1024*1024||!/\.(pdf|png|jpe?g)$/i.test(file.name))return fail('5MB 이하의 사업자등록증 PDF, JPG 또는 PNG 파일을 첨부해 주세요.')
    const card=payment==='card'
    if(card&&!/^\+?\d(?:[ -]?\d){7,14}$/.test(phone.trim()))return fail('고객 전화번호를 숫자 8~15자리로 입력해 주세요.')
    if(card&&email.trim()&&!/^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/.test(email.trim()))return fail('결제 이메일 주소를 확인해 주세요.')
    if(card&&!/^[a-z0-9_+%'-]+(?:\.[a-z0-9_+%'-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(statementEmail.trim()))return fail('명세서 발급용 이메일 주소를 확인해 주세요.')
    const summary=money(quote.amount)+' · '+(card?'카드결제\n'+cardTiming+'\n명세서 발급용 이메일\n'+statementEmail.trim():
      '계좌이체\n발주 후 표시되는 계좌로 이체해 주세요.\n'+transferTiming)
    const online=card&&q.mtouchEnabled
    const label=card?(online?checkoutLabel:'발주 및 결제 요청'):'발주 신청'
    if(!await confirmAction('이 견적으로 발주할까요?',summary+'\n'+cancellationGuide,label)||!form.isConnected)return
    pending=true;form.inert=true;error.hidden=true
    try{
      if(item?.file!==file)item={file,key:crypto.randomUUID()}
      const [certificate]=await upload([item],'certificate',n=>button.textContent='사업자등록증 전송 중 '+n+'%')
      button.textContent='발주 접수 중…'
      await post({action:'order',id:q.id,quoteAt:quote.created,certificate,payment,agree:true,
        ...(card?{card:{method:online?'mtouch':'manual',product,name,phone,email,statementEmail:statementEmail.trim()}}:{})})
    }catch(err){fail(err.message);return}
    finally{pending=false;form.inert=false;button.textContent=label}
    button.disabled=true
    if(online&&current===generation&&form.isConnected)return location.assign(checkoutUrl(q.id))
    try{await refreshOrder(q.id,current,card?'카드 결제를 요청했습니다. 승인 확인 후 제작을 시작합니다.':'발주를 접수했습니다. 입금 계좌를 확인해 주세요.')}
    catch{fail('발주는 접수되었습니다. 새로고침해 내역을 확인해 주세요.')}
  }
}
