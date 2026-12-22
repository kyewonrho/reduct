'use strict'

// The private detail view starts review at the first staff action. The public
// board continues to group requests using the existing catalog filters.
const progressLabels=['견적문의','견적검토','제작 착수','배송중','제작완료']
function quoteProgressIndex(q){
  // Both payment methods wait at 7 until staff explicitly start production.
  // Older card orders already in production retain their recorded stage.
  if(!Number.isInteger(q.state))return -1
  return [0,1,1,1,1,2,1,1,3,4][q.state]??-1
}
function quoteStageLabel(q){
  return progressLabels[quoteProgressIndex(q)]||''
}
function bindQuoteProgress(q,current){
  const host=$('#quoteProgress')
  host.innerHTML=quoteProgress(q)
  if(!member?.admin||q.state!==0)return
  const button=document.createElement('button')
  button.type='button'
  button.id='startReview'
  button.className='btn'
  button.textContent='검토 시작'
  $('.progressHead',host).append(button)
  const active=()=>current===generation&&host.isConnected&&opened?.id===q.id
  button.onclick=async()=>{
    if(!active()||!member?.admin||button.disabled)return
    button.disabled=true
    let saved=false
    try{
      await post({action:'review',id:q.id})
      saved=true
      if(!active()||!member?.admin)return
      // Another operator may already have replied. Refresh the private record
      // without rebuilding the reply form or losing unsent prices and text.
      const fresh=await api('?id='+q.id)
      if(!active()||!member?.admin||fresh.id!==q.id||lastEvent(fresh)<opened.latest)return
      $('#answers').innerHTML=replyText(fresh)
      $('.meta .badge').outerHTML=detailBadge(fresh)
      opened.latest=lastEvent(fresh)
      bindOrder(fresh,current)
    }catch(err){
      if(active())toast(saved?'검토 상태를 저장했습니다. 새로고침 후 확인해 주세요.':err.message)
    }finally{button.disabled=false}
  }
}
function quoteProgress(q){
  const current=quoteProgressIndex(q)
  if(!progressLabels[current])return ''
  const order=q.order||{}
  const staffReply=q.replies?.findLast(reply=>reply.reviewer)
  const quote=q.replies?.findLast(reply=>reply.reviewer&&reply.amount)
  // State 1 can also be set by a standalone review with no recorded timestamp.
  const [event,at]=[
    ['문의 접수',q.created],
    [staffReply?'담당자 답변':'검토 중',staffReply?.created],
    ['견적 등록',quote?.created],
    [order.payment==='card'?'카드 승인 대기':'발주 접수',order.created],
    ['발주 확인',order.confirmedAt],
    ['제작 시작',order.productionAt],
    ['이체 완료 알림',order.reportedAt],
    [order.payment==='card'?'카드 승인 완료':'입금 확인 완료',order.paidAt],
    ['제품 발송',order.shippedAt],
    ['완료 확인',order.completedAt]
  ][q.state]
  const date=Number.isSafeInteger(at)&&at>0&&Number.isFinite(new Date(at).getTime())?day(at):''
  return `<div class="progressHead">
    <h2 id="progressTitle">진행 현황</h2>
    <div class="progressEvent"><span>${event}</span>${date?`<time datetime="${date}">${date.replaceAll('-','.')}</time>`:''}</div>
  </div>
  <ol aria-labelledby="progressTitle" data-stage="${current+1}">
    ${progressLabels.map((label,index)=>{
      const active=index===current,done=index<current||current===progressLabels.length-1
      const status=done?'완료 단계':active?'현재 단계':'예정 단계'
      return `<li class="${done?'reached':active?'active':'upcoming'}"${active?' aria-current="step"':''} aria-label="${label} · ${status}">
        <span class="progressMark" aria-hidden="true">${done?icon('Check',16):index+1}</span>
        <span class="progressLabel">${label}</span>
      </li>`
    }).join('')}
  </ol>`
}
