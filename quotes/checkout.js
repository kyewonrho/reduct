'use strict'
;(()=>{
  const provider='https://svcapi.mtouch.com'
  const $=id=>document.getElementById(id)
  const locale=new URLSearchParams(location.search).get('lang')
  const lang=['ko','en','ja'].includes(locale)?locale:'ko'
  const id=/^#[1-9]\d{0,15}$/.test(location.hash)?Number(location.hash.slice(1)):0
  const valid=Number.isSafeInteger(id)&&id>0
  const back='/?lang='+lang+(valid?'#view/'+id:'#mine')
  const text={
    ko:{
      title:'카드결제',back:'발주 내역으로 돌아가기',retry:'승인 결과 다시 확인',
      opening:'엠터치 결제창을 여는 중입니다',input:'카드번호와 유효기간은 엠터치 결제창에 입력해 주세요.',
      unavailable:'결제창을 열지 못했습니다',help:'발주 내역에서 결제 상태를 확인해 주세요. 문제가 계속되면 리덕트 담당자에게 문의해 주세요.',
      verifying:'카드 승인 결과를 확인하고 있습니다',wait:'확인이 끝날 때까지 창을 닫지 마세요.',
      pending:'결제 확인이 지연되고 있습니다',retryHelp:'중복 결제를 막으려면 다시 결제하지 마세요. 아래 버튼은 이미 요청한 결제의 승인 결과만 확인합니다.',
      closed:'결제창을 닫았습니다',expired:'결제창 이용 시간이 지났습니다',unknown:'카드 승인을 확인하지 못했습니다',
      check:'결제를 진행하셨다면 다시 결제하지 마세요. 발주 내역과 카드사 승인 내역을 먼저 확인해 주세요.'
    },
    en:{
      title:'Card payment',back:'Return to order',retry:'Check approval again',
      opening:'Opening MTouch',input:'Enter your card number and expiration date in the MTouch window.',
      unavailable:'Checkout could not open',help:'Check the payment status in your order. If the problem continues, contact REDUCT.',
      verifying:'Checking your payment',wait:'Please keep this window open while we check the approval.',
      pending:'Payment confirmation is taking longer than expected',retryHelp:'Please do not pay again. The button below only checks the previous payment.',
      closed:'Checkout closed',expired:'Checkout timed out',unknown:'We could not confirm approval',
      check:'If you submitted a payment, please do not pay again. Check your order and your card statement first.'
    },
    ja:{
      title:'カード決済',back:'発注内容に戻る',retry:'承認結果を再確認',
      opening:'MTouchの決済画面を開いています',input:'カード番号と有効期限はMTouchの決済画面に入力してください。',
      unavailable:'決済画面を開けませんでした',help:'発注内容から決済状況をご確認ください。問題が続く場合はREDUCTの担当者にお問い合わせください。',
      verifying:'カードの承認結果を確認しています',wait:'確認が終わるまでこの画面を閉じないでください。',
      pending:'決済の確認に時間がかかっています',retryHelp:'二重決済を避けるため、再度決済しないでください。下のボタンでは前回の承認結果のみを確認します。',
      closed:'決済画面を閉じました',expired:'決済画面の有効時間が過ぎました',unknown:'カードの承認を確認できませんでした',
      check:'決済操作を行った場合は再度決済せず、発注内容とカードのご利用明細を先にご確認ください。'
    }
  }[lang]
  document.documentElement.lang=lang
  document.title=text.title+' | REDUCT'
  $('heading').textContent=text.title
  $('returnOrder').textContent=text.back
  $('retryVerify').textContent=text.retry
  let state='opening',started=false,transaction='',readyTimer,expiryTimer
  const frame=()=>$('c3_pop_iframe')
  function show(next,description){
    state=next
    document.body.toggleAttribute('data-notice',!['opening','verifying'].includes(next))
    $('status').textContent=text[next]
    $('description').textContent=text[description]
    $('retryVerify').hidden=next!=='pending'
    $('returnOrder').hidden=next==='verifying'
  }
  function hideLayer(){
    clearTimeout(readyTimer)
    clearTimeout(expiryTimer)
    document.body.removeAttribute('data-open')
    document.querySelector('main').inert=false
  }
  function stop(reason){
    // A close event can arrive on either side of PAY_RESULT. Never replace
    // a verification in progress or lose a late approval on dismissal.
    if(state!=='active')return
    hideLayer()
    show(reason,'check')
    $('returnOrder').focus()
  }
  function returnToOrder(){
    state='leaving'
    hideLayer()
    location.replace(back)
  }
  $('returnOrder').onclick=returnToOrder
  show('opening','input')

  async function post(payload){
    const controller=new AbortController()
    const timeout=setTimeout(()=>controller.abort(),25000)
    try{
      const response=await fetch('/api/quotes',{method:'POST',credentials:'same-origin',mode:'same-origin',
        cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(payload),signal:controller.signal})
      if(!response.ok)throw new Error()
      return await response.json()
    }finally{clearTimeout(timeout)}
  }
  async function verify(){
    if(!transaction||state==='verifying'||state==='leaving')return
    hideLayer()
    show('verifying','wait')
    try{
      const result=await post({action:'mtouchVerify',id,trxId:transaction})
      if(state!=='verifying')return
      if(result?.ok===true)return returnToOrder()
    }catch{}
    if(state==='verifying')show('pending','retryHelp')
  }
  $('retryVerify').onclick=verify
  const validTrx=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,13}$/.test(value)
  function responseFunction(data){
    if(!started||transaction||state==='leaving')return
    if(data?.result?.resultCd!=='0000'||!validTrx(data.pay?.trxId))return stop('unknown')
    // Only the reference reaches REDUCT. The server checks approval and amount.
    transaction=data.pay.trxId
    void verify()
  }

  // The vendored SDK parses every message as JSON. Filter at capture time,
  // before its own listener, including messages from other windows on the same origin.
  function accepts(event){
    if(!started||!event.isTrusted||event.origin!==provider||!event.source||
       event.source!==frame()?.contentWindow||typeof event.data!=='string'||event.data.length>65536)return false
    let msg
    try{msg=JSON.parse(event.data)}catch{return false}
    switch(msg?.type){
      case 'LAYER_LOADED':return true
      case 'REVC_ACK':
        if(typeof msg.msgId!=='string'||!(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(msg.msgId)))return false
        clearTimeout(readyTimer)
        return true
      case 'LAYER_CLOSED':
        if(state==='active'){
          // The SDK would unload the iframe immediately. Hide it now and
          // allow a final response to arrive before discarding the document.
          stop('closed')
          setTimeout(()=>{frame().src='about:blank'},2000)
          return false
        }
        return true
      case 'PAY_RESULT':{
        const code=msg.data?.result?.resultCd
        if(typeof code!=='string'||!/^[A-Za-z0-9]{4}$/.test(code)||
          (code==='0000'&&!validTrx(msg.data.pay?.trxId))){
          stop('unknown')
          return false
        }
        return true
      }
      default:return false
    }
  }
  window.addEventListener('message',event=>{
    if(!accepts(event))event.stopImmediatePropagation()
  },true)
  // The SDK's Escape handler otherwise keeps sending requests to an empty frame.
  window.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&state!=='active')event.stopImmediatePropagation()
  },true)
  window.addEventListener('pageshow',event=>{
    if(event.persisted)returnToOrder()
  })
  window.addEventListener('pagehide',()=>{state='leaving';hideLayer()})

  async function start(){
    if(!valid||!frame()||typeof window.KWON?.pay!=='function')return show('unavailable','help')
    // A refresh or a history traversal must not initiate another payment.
    const navigation=performance.getEntriesByType('navigation')[0]?.type
    if(navigation==='reload'||navigation==='back_forward'||history.state?.opened)return show('unknown','check')
    try{
      history.replaceState({opened:true},'',location.href)
      const {checkout}=await post({action:'mtouchStart',id})
      if(state!=='opening')return
      if(!checkout?.trackId||!checkout.publicKey||checkout.payRoute!=='regular'||!checkout.amount||
         !checkout.product?.name||!checkout.payerName||!checkout.requestDatetime||!checkout.requestHash)throw new Error()
      frame().title='MTouch · '+text.title
      const close=$('c3pop_close_btn')
      close.setAttribute('role','button')
      close.tabIndex=0
      close.setAttribute('aria-label',({ko:'결제창 닫기',en:'Close checkout',ja:'決済画面を閉じる'})[lang])
      close.onkeydown=event=>{
        if(event.key==='Enter'||event.key===' '){event.preventDefault();close.click()}
      }
      state='active'
      started=true
      document.querySelector('main').inert=true
      document.body.setAttribute('data-open','')
      readyTimer=setTimeout(()=>stop('unknown'),21000)
      expiryTimer=setTimeout(()=>stop('expired'),10*60*1000)
      window.KWON.pay({...checkout,responseFunction})
    }catch{
      hideLayer()
      if(state!=='leaving'&&!transaction)show('unavailable','help')
    }
  }
  // The SDK creates its frame during DOMContentLoaded.
  window.addEventListener('load',start,{once:true})
})()
