'use strict'

function documentQuote(q){
  // Once ordered, both forms must use the exact accepted revision.
  const order=q.order
  if(!order)return pricedReply(q)
  return q.replies.find(r=>r.reviewer&&r.amount&&r.created===order.quoteAt&&r.amount===order.amount)
}

function documentData(q){
  const r=documentQuote(q)
  if(!r)return null
  const flat=!r.lines?.length,explicit=r.vat!=null||r.discount!=null
  const vat=explicit?r.vat??0:null,discount=r.discount??0
  const items=flat?[{name:q.title,quantity:1,unitPrice:r.amount}]:r.lines
  const lines=items.map(({name,quantity,unitPrice})=>({
    name:name.replace(/[\r\n\t]/g,' '),quantity,unitPrice,value:quantity*unitPrice
  }))
  const supply=lines.reduce((sum,line)=>sum+line.value,0)
  if(!Number.isSafeInteger(supply)||supply+(vat??0)-discount!==r.amount)return null
  // Only a total VAT figure is stored. Don't invent line-level rounding.
  const standard=vat!==null&&vat*10===supply&&lines.every(l=>l.value%10===0)
  for(const line of lines)line.tax=lines.length===1||vat===0?vat:standard?line.value/10:null
  return {
    id:q.id,title:q.title,recipient:q.details.company||q.details.name,contact:q.details.name,
    quoted:r.created,ordered:q.order?.created,lead:r.lead||'',message:r.message||'',
    lines,flat,supply,vat,discount,total:r.amount
  }
}

function bindQuoteDocuments(q,current){
  const host=$('#quoteDocuments')
  const permitted=record=>member&&(record.mine||member.admin)
  const data=permitted(q)&&documentData(q)
  if(!data){
    host.hidden=true
    host.replaceChildren()
    return
  }
  const version=[data.id,data.quoted,data.ordered,data.total].join('-')
  if(host.dataset.version===version&&!host.hidden)return
  host.dataset.version=version
  host.hidden=false
  host.innerHTML=`<div class="documentSummary">
      <div><strong>${money(data.total)}</strong><time datetime="${day(data.quoted)}">${dateLabel(data.quoted)}</time></div>
      <small>${data.ordered?'발주한 견적 기준입니다.':'발주 전 거래명세표는 미리보기로 제공됩니다.'}</small>
    </div>
    <div class="documentLinks">
      <button type="button" id="downloadQuote">${icon('FileDown',19)}<span>견적서 다운로드</span><b>PDF</b></button>
      <button type="button" id="downloadStatement">${icon('FileDown',19)}<span>거래명세표 다운로드</span><b>PDF</b></button>
    </div>`
  const buttons=Array.from(host.querySelectorAll('button'))
  const active=()=>host.isConnected&&current===generation&&host.dataset.version===version&&!host.hidden
  for(const button of buttons)button.onclick=async()=>{
    if(!active()||button.disabled)return
    const label=$('span',button),original=label.textContent,statement=button.id==='downloadStatement'
    for(const b of buttons)b.disabled=true
    button.setAttribute('aria-busy','true')
    label.textContent='PDF 준비 중'
    try{
      // Recheck the private record at download time. Never publish PDF URLs.
      const fresh=await api('?id='+q.id)
      if(!active())return
      const updated=permitted(fresh)&&documentData(fresh)
      if(!updated||updated.id!==data.id||updated.quoted!==data.quoted||
          updated.total!==data.total||updated.ordered!==data.ordered){
        toast('견적이 변경되었습니다. 새로고침 후 다시 확인해 주세요.')
        return
      }
      const {createQuotePdf}=await import('/quotes/document-pdf.js?v=1')
      const blob=await createQuotePdf(updated,statement)
      if(!active()||!permitted(fresh))return
      const kind=statement?'거래명세표'+(updated.ordered?'':'_발주전_미리보기'):'견적서'
      const date=day(statement&&updated.ordered||updated.quoted).replaceAll('-','')
      const link=document.createElement('a')
      link.href=URL.createObjectURL(blob)
      link.download=`[리덕트]_${kind}_${date}_${num(updated.id)}.pdf`
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(()=>URL.revokeObjectURL(link.href),60000)
    }catch{
      if(active())toast('PDF를 만들 수 없습니다. 로그인과 연결 상태를 확인하고 다시 시도해 주세요.')
    }finally{
      for(const b of buttons)b.disabled=false
      button.removeAttribute('aria-busy')
      label.textContent=original
    }
  }
}
