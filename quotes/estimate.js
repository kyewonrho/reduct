'use strict'

// Currency conversion uses a supplier's whole-lot total. Only itemized KRW
// quotes use a unit price and multiply by the requested quantity.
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
const maxQuoteLines=30,maxQuoteTotal=999999999999
function quoteLines(reply){
  if(!reply?.lines?.length)return ''
  const {lines,vat=0,discount=0}=reply
  const breakdown=reply.vat!=null||reply.discount!=null
  return `<table class="quotedLines" aria-label="품목별 견적">
    <thead><tr><th scope="col">품목명</th><th scope="col">수량</th><th scope="col">단가</th><th scope="col">소계</th></tr></thead>
    <tbody>${lines.map(({name,quantity,unitPrice})=>`<tr>
      <th scope="row" translate="no">${html(name)}</th>
      <td><span aria-hidden="true">수량</span>${quantity.toLocaleString('ko-KR')}</td>
      <td><span aria-hidden="true">단가</span>${money(unitPrice)}</td>
      <td><span aria-hidden="true">소계</span>${money(quantity*unitPrice)}</td>
    </tr>`).join('')}</tbody>
  </table>${breakdown?`<dl class="quotedTotals">
    <div><dt>공급가액</dt><dd>${money(lines.reduce((sum,line)=>sum+line.quantity*line.unitPrice,0))}</dd></div>
    <div><dt>부가세</dt><dd>${money(vat)}</dd></div>
    <div><dt>할인(네고)</dt><dd>${discount?'− ':''}<span>${money(discount)}</span></dd></div>
    <div><dt>최종 견적 금액</dt><dd>${money(reply.amount)}</dd></div>
  </dl>`:''}`
}
function quoteLineInput({name='',quantity='',unitPrice=''}={}){
  return `<div class="quoteLine" role="group">
    <label>품목명<input name="lineName" list="quoteFileNames" maxlength="100" required placeholder="품목명 입력 또는 선택" value="${html(name)}" autocomplete="off"></label>
    <label>수량<input name="lineQuantity" type="number" inputmode="numeric" min="1" max="99999999" step="1" required value="${html(quantity)}"></label>
    <label>단가 (원)<input name="unitPrice" type="number" inputmode="numeric" min="0" max="${maxQuoteTotal}" step="1" required placeholder="0" value="${html(unitPrice)}"></label>
    <div class="lineAmount">소계<output>—</output></div>
    <button type="button" data-remove-line aria-label="품목 삭제">${icon('Trash2',18)}</button>
  </div>`
}
function estimateForm(q){
  const items=q.items||[q]
  const convert=items.every(item=>['print','cnc'].includes(item.kind))
  const unassigned=!q.items&&q.files.length>1
  const multiple=items.length>1||unassigned
  const fileName=file=>file.name.replace(/\.[^.]+$/,'').slice(0,100)
  const suggestions=[...new Set(q.files.map(fileName))]
  // Older requests have one quantity for all files. It is unsafe to assign that
  // quantity to each drawing, or to assume that each drawing is a separate item.
  const lines=unassigned?[quoteLineInput()]:items.map(item=>{
    const file=q.items?q.files.find(f=>f.key===item.files[0]):q.files[0]
    const name=item.name||(file&&fileName(file))||q.title
    return quoteLineInput({name,quantity:item.details.quantity})
  })
  return `<label class="check"><input type="checkbox" name="quote">견적 금액과 납기 함께 보내기</label>
    <div id="cost" hidden>
      <div class="rateBox">
        <div class="rateHead"><strong>견적 계산</strong><small>담당자 전용</small></div>
        <div class="rateMode" role="group" aria-label="견적 금액 입력 방식">
          <button type="button" data-lines aria-pressed="${multiple}">품목별 입력</button>
          <button type="button" data-krw aria-pressed="${!multiple&&!convert}">원화 직접 입력</button>
          ${convert?`<button type="button" data-usd aria-pressed="${!multiple}">달러 총액 환산</button>`:''}
        </div>
        <datalist id="quoteFileNames">${suggestions.map(name=>`<option value="${html(name)}"></option>`).join('')}</datalist>
        <p id="lineGuide" hidden>품목명은 첨부파일 이름에서 선택하거나 직접 입력하세요.</p>
        <fieldset id="quoteLines" hidden disabled>${lines.join('')}</fieldset>
        <label id="krwField" hidden>견적 금액 (원)<input type="number" min="1" max="${maxQuoteTotal}" step="1" name="amount" inputmode="numeric" disabled></label>
        ${convert?`<div id="conversion" hidden>
          <div class="pair">
            <label>공급사 견적 총액 (USD)<input type="text" inputmode="decimal" name="usd" placeholder="0.00" autocomplete="off" maxlength="26" aria-describedby="calcTip" disabled></label>
            <div class="converted"><span>고객 견적 금액</span><output aria-live="polite" id="converted">—</output></div>
          </div>
          <p id="calcTip">${multiple?'모든 품목의 수량을 반영한 견적 총액을 입력하세요.':`요청 수량 ${q.details.quantity.toLocaleString('ko-KR')}개를 반영한 전체 견적을 입력하세요. 수량을 다시 곱하지 않습니다.`}</p>
          <p id="calcRule" role="status">환산 기준을 불러오는 중입니다.</p>
        </div>`:''}
        <div class="quoteFoot">
          <button type="button" id="addQuoteLine" class="btn">${icon('Plus',18)}품목 추가</button>
          <label id="adjustmentToggle" class="check" hidden><input type="checkbox" id="applyAdjustments" aria-controls="quoteAdjustments">부가세와 할인(네고) 적용</label>
          <small id="lineHint">품목별로 수량과 단가를 입력할 수 있습니다.</small>
        </div>
        <fieldset id="quoteAdjustments" disabled hidden>
          <label>부가세 (원)<input name="vat" type="number" inputmode="numeric" min="0" max="${maxQuoteTotal}" step="1" required value="0"></label>
          <label>할인액 (원)<input name="discount" type="number" inputmode="numeric" min="0" max="${maxQuoteTotal}" step="1" required value="0"></label>
          <p>수량이나 단가를 변경해도 부가세와 할인액은 그대로 유지됩니다.</p>
        </fieldset>
        <div id="lineSummary" hidden>
          <span id="supplyLabel" hidden>공급가액<output id="quoteSupply">—</output></span>
          <span>합계<output id="quoteTotal" aria-live="polite">—</output></span>
        </div>
        <p id="lineLimit" role="alert" hidden></p>
      </div>
      <label>예상 납기<input name="lead" maxlength="80" placeholder="${multiple?'전체 품목의 예상 납기를 입력해 주세요.':'예) '+html(leadLabel(q.kind))}"></label>
    </div>`
}
function bindEstimate(form){
  const f=form.elements,area=$('#cost',form)
  const usd=f.usd,display=$('#converted',area),dollarButton=$('[data-usd]',area),krwButton=$('[data-krw]',area)
  const linesButton=$('[data-lines]',area),editor=$('#quoteLines',area),add=$('#addQuoteLine',area)
  const adjust=$('#applyAdjustments',area),adjustments=$('#quoteAdjustments',area)
  let mode=$('.rateMode [aria-pressed=true]',area),rate=null,loading=false
  function totals(){
    let supply=0,complete=true
    const lines=Array.from(editor.children,row=>{
      const title=$('[name=lineName]',row),name=title.value.trim()
      const quantity=$('[name=lineQuantity]',row).valueAsNumber,unitPrice=$('[name=unitPrice]',row).valueAsNumber
      title.setCustomValidity(!name&&title.value?window.redText('품목명을 입력해 주세요.'):'')
      const valid=Number.isInteger(quantity)&&quantity>=1&&quantity<=99999999&&
        Number.isInteger(unitPrice)&&unitPrice>=0&&unitPrice<=maxQuoteTotal
      const subtotal=valid?quantity*unitPrice:0
      supply+=subtotal
      if(!valid||!name||name.length>100)complete=false
      $('output',row).textContent=valid&&subtotal<=maxQuoteTotal?money(subtotal):'—'
      return {name,quantity,unitPrice}
    })
    const adjusted=mode===linesButton&&adjust.checked
    const vat=adjusted?f.vat.valueAsNumber:0,discount=adjusted?f.discount.valueAsNumber:0
    const total=supply+vat-discount
    let error=''
    const invalidVat=!Number.isInteger(vat)||vat<0||vat>maxQuoteTotal||(complete&&vat>supply)
    const invalidDiscount=!Number.isInteger(discount)||discount<0||discount>maxQuoteTotal||(complete&&discount>0&&total<1)
    if(supply>maxQuoteTotal)error='품목별 금액의 합계가 입력 가능 범위를 벗어납니다.'
    else if(invalidVat)error='부가세는 0원부터 공급가액까지 입력해 주세요.'
    else if(invalidDiscount)error='할인액은 0원 이상이며 부가세를 포함한 금액보다 작아야 합니다.'
    else if(complete&&total<1)error='견적 합계는 1원 이상이어야 합니다.'
    else if(complete&&total>maxQuoteTotal)error='견적 합계는 999,999,999,999원까지 입력할 수 있습니다.'
    f.vat.setCustomValidity(invalidVat?window.redText(error):'')
    f.discount.setCustomValidity(!invalidVat&&invalidDiscount?window.redText(error):'')
    const alert=$('#lineLimit',area)
    alert.hidden=!error||mode!==linesButton
    alert.textContent=error
    const amount=complete&&!error?total:0
    $('#quoteSupply',area).textContent=complete&&supply<=maxQuoteTotal?money(supply):'—'
    $('#quoteTotal',area).textContent=amount?money(amount):'—'
    return {error,lines,amount,...(adjusted?{vat,discount}:{})}
  }
  function numberRows(){
    const count=editor.childElementCount
    Array.from(editor.children).forEach((row,index)=>{
      row.setAttribute('aria-label','견적 품목 '+(index+1))
      $('[data-remove-line]',row).disabled=count===1
    })
    add.disabled=count>=maxQuoteLines
    if(add.disabled)add.title='견적 품목은 1~30개까지 등록할 수 있습니다.'
    else add.removeAttribute('title')
    totals()
  }
  editor.oninput=totals
  adjustments.oninput=totals
  adjust.onchange=sync
  editor.onclick=e=>{
    const button=e.target.closest('[data-remove-line]')
    if(!button||editor.childElementCount<2)return
    const row=button.closest('.quoteLine'),next=row.nextElementSibling||row.previousElementSibling
    row.remove()
    numberRows()
    $('input',next).focus()
  }
  add.onclick=()=>{
    if(editor.childElementCount>=maxQuoteLines)return
    mode=linesButton
    editor.insertAdjacentHTML('beforeend',quoteLineInput())
    sync()
    numberRows()
    $('input',editor.lastElementChild).focus()
  }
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
    const useLines=mode===linesButton,useUsd=mode===dollarButton
    area.hidden=!on
    for(const button of area.querySelectorAll('.rateMode button'))button.setAttribute('aria-pressed',String(mode===button))
    editor.hidden=!useLines
    editor.disabled=!on||!useLines
    $('#adjustmentToggle',area).hidden=!useLines
    adjust.disabled=!on||!useLines
    adjustments.hidden=!useLines||!adjust.checked
    adjustments.disabled=!on||adjustments.hidden
    $('#supplyLabel',area).hidden=adjustments.hidden
    $('#lineGuide',area).hidden=!useLines
    $('#lineSummary',area).hidden=!useLines
    $('#lineHint',area).hidden=useLines
    $('#krwField',area).hidden=mode!==krwButton
    totals()
    f.amount.required=on&&mode===krwButton
    f.amount.disabled=!f.amount.required
    f.lead.disabled=!on
    if(!usd)return
    $('#conversion',area).hidden=!useUsd
    usd.required=on&&useUsd
    usd.disabled=!usd.required||!rate
  }
  f.quote.onchange=()=>{sync();if(f.quote.checked&&mode===dollarButton)loadRate()}
  linesButton.onclick=()=>{mode=linesButton;sync();$('input:invalid',editor)?.focus()}
  krwButton.onclick=()=>{mode=krwButton;sync();f.amount.focus()}
  if(usd){
    usd.oninput=update
    dollarButton.onclick=()=>{mode=dollarButton;sync();loadRate();usd.focus()}
  }
  numberRows()
  sync()
  const price=()=>{
    if(mode===linesButton){
      const {error,...result}=totals()
      if(error)throw new Error(error)
      if(!result.amount)throw new Error('품목명, 수량, 단가와 견적 합계를 확인해 주세요.')
      return result
    }
    if(mode===krwButton)return {amount:Number(f.amount.value)}
    if(!rate){loadRate();throw new Error('환산 기준을 확인한 후 다시 등록해 주세요.')}
    const usdTotal=dollars(usd.value)
    const amount=toWon(usdTotal,rate)
    if(!amount)throw new Error('공급사 견적 총액을 확인해 주세요.')
    return {usdTotal,amount}
  }
  price.importQuote=({lines,vat,discount})=>{
    if(!Array.isArray(lines)||!lines.length||lines.length>maxQuoteLines)throw new Error('견적 품목은 1~30개까지 등록할 수 있습니다.')
    editor.innerHTML=lines.map(quoteLineInput).join('')
    mode=linesButton
    f.quote.checked=true
    adjust.checked=vat!=null||discount!=null
    f.vat.value=vat??0
    f.discount.value=discount??0
    numberRows()
    sync()
  }
  return price
}
