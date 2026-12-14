'use strict'

// Price input is available only to staff on applicable quote replies.
// Treat the input as the total for the whole lot, not a per-piece price.
function dollars(raw){
  let text=String(raw).trim().replace(/^(?:US\$|USD|\$)\s*/i,'')
  if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text))return ''
  text=text.replaceAll(',','').replace(/^0+(?=\d)/,'')
  return /^\d{1,14}(?:\.\d{1,2})?$/.test(text)?text:''
}
function toWon(text,rate){
  if(!text||!rate)return 0
  const [whole,decimal='']=text.split('.')
  const cents=BigInt(whole+decimal.padEnd(2,'0'))
  const factor=BigInt(rate.multiplier.replace('.',''))
  const krw=(cents*factor*BigInt(rate.exchange)+5000n)/10000n
  return krw>0n&&krw<=999999999999n?Number(krw):0
}
function estimateForm(q){
  const convert=['print','cnc'].includes(q.kind)
  return `<label class="check"><input type="checkbox" name="quote">견적 금액과 납기 함께 보내기</label>
    <div id="cost" hidden>
      ${convert?`<div class="rateBox">
        <div class="rateHead"><strong>견적 계산</strong><small>담당자 전용</small></div>
        <div class="rateMode" role="group" aria-label="견적 금액 입력 방식">
          <button type="button" data-usd aria-pressed="true">달러 총액 환산</button>
          <button type="button" data-krw aria-pressed="false">원화 직접 입력</button>
        </div>
        <div id="conversion">
          <div class="pair">
            <label>공급사 견적 총액 (USD)<input type="text" inputmode="decimal" name="usd" placeholder="0.00" autocomplete="off" maxlength="26" aria-describedby="calcTip" disabled></label>
            <div class="converted"><span>고객 견적 금액</span><output aria-live="polite" id="converted">—</output></div>
          </div>
          <p id="calcTip">요청 수량 ${q.details.quantity.toLocaleString('ko-KR')}개를 반영한 전체 견적을 입력하세요. 수량을 다시 곱하지 않습니다.</p>
          <p id="calcRule" role="status">환산 기준을 불러오는 중입니다.</p>
        </div>
      </div>`:''}
      <div class="pair">
        <label id="krwField" ${convert?'hidden':''}>견적 금액 (원)<input type="number" min="1" max="999999999999" step="1" name="amount" inputmode="numeric" disabled></label>
        <label>예상 납기<input name="lead" maxlength="80" placeholder="예) ${html(leadLabel(q.kind))}"></label>
      </div>
    </div>`
}
function bindEstimate(form){
  const f=form.elements,area=$('#cost',form)
  const usd=f.usd,display=$('#converted',area),dollarButton=$('[data-usd]',area),krwButton=$('[data-krw]',area)
  let useUsd=!!usd,rate=null,loading=false
  function update(){
    const text=dollars(usd.value),amount=toWon(text,rate)
    const error=usd.value&&!amount?'0보다 큰 달러 총액을 소수점 둘째 자리까지 입력해 주세요.':''
    usd.setCustomValidity(window.redText(error))
    display.textContent=amount?money(amount):'—'
  }
  async function loadRate(){
    if(rate||loading)return
    loading=true
    const rule=$('#calcRule',area)
    rule.textContent='환산 기준을 불러오는 중입니다.'
    try{
      const next=await api('?pricing=1')
      if(!area.isConnected)return
      if(!/^\d+\.\d{2}$/.test(next.multiplier)||!/^\d+$/.test(next.exchange))throw new Error()
      rate=next
      rule.textContent='달러 총액 × '+Number(rate.multiplier)+' × '+money(rate.exchange)+' · 원 단위 반올림'
      update()
    }catch{
      rule.textContent='환산 기준을 불러오지 못했습니다. 다시 시도하거나 원화로 직접 입력해 주세요.'
    }finally{
      loading=false
      if(area.isConnected)sync()
    }
  }
  function sync(){
    const on=f.quote.checked
    area.hidden=!on
    f.amount.required=on&&!useUsd
    f.amount.disabled=!f.amount.required
    f.lead.disabled=!on
    if(!usd)return
    $('#krwField',area).hidden=useUsd
    $('#conversion',area).hidden=!useUsd
    dollarButton.setAttribute('aria-pressed',String(useUsd))
    krwButton.setAttribute('aria-pressed',String(!useUsd))
    usd.required=on&&useUsd
    usd.disabled=!usd.required||!rate
  }
  f.quote.onchange=()=>{sync();if(f.quote.checked&&useUsd)loadRate()}
  if(usd){
    usd.oninput=update
    dollarButton.onclick=()=>{useUsd=true;sync();loadRate();usd.focus()}
    krwButton.onclick=()=>{useUsd=false;sync();f.amount.focus()}
  }
  sync()
  return ()=>{
    if(!useUsd)return {amount:Number(f.amount.value)}
    if(!rate){loadRate();throw new Error('환산 기준을 확인한 후 다시 등록해 주세요.')}
    const usdTotal=dollars(usd.value)
    const amount=toWon(usdTotal,rate)
    if(!amount)throw new Error('공급사 견적 총액을 확인해 주세요.')
    return {usdTotal,amount}
  }
}
