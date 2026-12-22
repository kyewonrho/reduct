'use strict'

// The web form has fixed A4 columns, variable-height names and a copy of
// the grand total on every page. Read the visible cells and check each copy.
function parseSiteQuote(pages,number,invalid,mismatch){
  const lines=[],notes=[]
  let id='',totals='',supply=0,vat=0,discount=0,amount=0,lead='',mode='',taxes=0,section='',continued=false
  for(const [p,page] of pages.entries()){
    const cells=page.filter(t=>t.str?.trim()).map(t=>({
      x:t.transform[4],y:841.89-t.transform[5],value:t.str.trim().normalize('NFC')
    })).sort((a,b)=>Math.abs(a.y-b.y)<1?a.x-b.x:a.y-b.y)
    const box=(x,right,y,bottom)=>cells.filter(t=>t.x>=x&&t.x<right&&t.y>=y&&t.y<bottom)
    const join=list=>list.map(t=>t.value).join('')
    const footer=join(box(45,400,805,816)).replace(/\s/g,'')
    const counter=join(box(400,535,805,816)).replace(/\s/g,'')
    if(!/^REDUCT\/No\.\d+\/\d{4}\.\d{2}\.\d{2}\d{2}:\d{2}$/.test(footer)||
       (p&&footer!==id)||counter!==(p+1)+'/'+pages.length)throw new Error(invalid)
    id=footer
    const appendix=join(box(48,500,70,96)).includes('비고 계속')
    if(appendix){
      if(!lines.length)throw new Error(invalid)
      continued=true
    }else{
      if(continued||join(box(50,532,255,277)).replace(/\s/g,'')!=='No세부내용수량단가금액세액')throw new Error(invalid)
      const body=box(50,533,277,563)
      const indices=body.filter(t=>t.x<88)
      if(!indices.length||indices.length>13)throw new Error(invalid)
      let top=277
      for(const index of indices){
        // Row number is centered vertically over one or more 22 pt slots.
        const slots=Math.round((index.y-top-2.92)/11)
        const end=top+22*slots
        if(slots<1||end>563||Math.abs(index.y-top-2.92-slots*11)>1||
           index.value!==String(lines.length+1)||lines.length>=30)throw new Error(invalid)
        const cell=(a,b)=>join(box(a,b,top,end))
        const units=cell(282,325),value=number(cell(392,463)),tax=cell(463,533)
        const quantity=number(units.replace(/\s*(EA|식)$/,'')),unitPrice=number(cell(325,392))
        let name=cell(88,282)
        if(/식$/.test(units))name=name.replace(/ \(일괄\)$/,'')
        if(!name||name.length>100||/[\x00-\x1f\x7f]/.test(name)||quantity<1||quantity>99999999)throw new Error(invalid)
        if(quantity*unitPrice!==value)throw new Error(mismatch)
        const kind=tax==='—'?'none':tax==='합산'?'aggregate':'individual'
        if(mode&&mode!==kind)throw new Error(mismatch)
        mode=kind
        if(kind==='individual')taxes+=number(tax)
        supply+=value
        lines.push({name,quantity,unitPrice})
        top=end
      }
      if(body.some(t=>t.y>=top))throw new Error(invalid)
      const values=Array.from({length:5},(_,i)=>join(box(426,533,594+i*17,611+i*17)))
      const [base,tax,subtotal,cut,final]=values
      if(p&&totals!==values.join('|'))throw new Error(mismatch)
      totals=values.join('|')
      vat=tax==='미구분'?null:number(tax)
      discount=number(cut)
      amount=number(final)
      if((mode==='none')!==(vat===null)||(!vat&&mode==='none'&&discount)||
         number(base)!==number(join(box(392,463,563,584)))||
         join(box(463,533,563,584))!==(vat==null?'—':tax)||
         number(base)+(vat??0)!==number(subtotal)||number(subtotal)-discount!==amount||
         number(join(box(340,470,208,240)))!==amount)throw new Error(mismatch)
    }
    const y=appendix?100:705
    for(let i=0;i<(appendix?40:4);i++){
      const top=y+i*17,label=join(box(50,139,top,top+17)),text=join(box(139,533,top,top+17))
      if(label)section=label
      if(!text)continue
      if(section==='납기')lead+=text
      if(section==='견적 조건')notes.push(text)
    }
  }
  if(!amount||supply!==number(totals.split('|')[0])||vat>supply||mode==='individual'&&taxes!==vat)throw new Error(mismatch)
  const message=notes.join('\n')
  return {lines,amount,...(vat===null?{}:{vat,discount}),lead:lead.length<=80?lead:'',message:message.length<=3000?message:''}
}

function parseQuotePages(pages){
  const mismatch='PDF의 수량, 단가, 부가세와 총액이 일치하지 않습니다. 원본을 확인해 주세요.'
  const unsupported='리덕트 견적서의 품목 표와 총액을 찾을 수 없습니다. 문자 선택이 가능한 PDF를 사용해 주세요.'
  const invalid='읽지 못한 품목이 있습니다. PDF의 품목명, 수량과 금액을 확인해 주세요.'
  const max=999999999999
  const lines=[],totals={},notes=[]
  let lead='',inTable=false,header=false,remarks=false,supply=0,taxes=0
  function number(raw){
    const digits=raw.replace(/^[₩￦]/,'').replace(/원$/,'')
    if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(digits))throw new Error(invalid)
    const n=Number(digits.replaceAll(',',''))
    if(!Number.isSafeInteger(n)||n>max)throw new Error(invalid)
    return n
  }
  if(pages[0]?.some(t=>t.str?.trim().startsWith('REDUCT')&&Math.abs(t.transform[5]-31)<4)){
    return parseSiteQuote(pages,number,invalid,mismatch)
  }
  function record(key,raw){
    const n=number(raw)
    if(totals[key]!==undefined&&totals[key]!==n)throw new Error(mismatch)
    totals[key]=n
  }
  for(const page of pages){
    // PDF text streams are not in reading order. Reconstruct baselines first.
    const rows=[]
    const cells=page.filter(t=>t.str?.trim()).map(t=>({
      text:t.str.trim().normalize('NFC'),x:t.transform[4],y:t.transform[5],w:t.width,h:t.height
    })).sort((a,b)=>b.y-a.y||a.x-b.x)
    if(!cells.length)throw new Error(unsupported)
    for(const cell of cells){
      const row=rows.at(-1)
      if(!row||Math.abs(cell.y-row[0].y)>Math.max(2,Math.min(5,cell.h*.42)))rows.push([cell])
      else row.push(cell)
    }
    for(const row of rows){
      row.sort((a,b)=>a.x-b.x)
      const text=row.map((c,i)=>{
        const prev=row[i-1]
        const space=prev&&c.x-prev.x-prev.w>Math.max(.6,c.h*.09)
        return (space?' ':'')+c.text
      }).join('').replace(/\s+/g,' ').trim()
      if(text.length>4000)throw new Error(invalid)
      const compact=text.replace(/\s/g,'')
      if(/^(?:NO\.?|번호)?(?:세부내용|품목명|품명|품목)수량단가(?:금액|공급가액)세액$/i.test(compact)){
        if(totals.total!==undefined)throw new Error(unsupported)
        header=inTable=true
        continue
      }
      if(!header){
        const top=compact.match(/견적금액.*?[₩￦]([\d,]+)/)
        if(top)record('headline',top[1])
        continue
      }
      if(/^\[?비고\]?[:：]?$/.test(compact)){inTable=false;remarks=true;continue}
      if(remarks){
        const date=text.match(/^(?:납\s*기(?:일)?|예상\s*납기)(?:\s+|\s*[:：]\s*)(.{1,80})$/)
        if(date&&!lead)lead=date[1].trim()
        else if(/^(?:제작\s*방식|제작\s*수량|후처리|표면\s*처리|소재|재질|가공\s*방식)(?:\s|[:：])/.test(text))notes.push(text)
        continue
      }
      const sum=compact.match(/(공급가액?|부가세|부가가치세|소계|네고|할인액?|총액|최종금액)(?:\((?:VAT|부가세)포함\))?[:：]?[₩￦]?([\-−]?[\d,]+)원?$/i)
      if(sum&&!/^\d+\s/.test(text)){
        inTable=false
        const key=({공급가:'supply',공급가액:'supply',부가세:'vat',부가가치세:'vat',소계:'subtotal',네고:'discount',할인:'discount',할인액:'discount',총액:'total',최종금액:'total'})[sum[1]]
        record(key,key==='discount'?sum[2].replace(/^[\-−]/,''):sum[2])
        continue
      }
      if(!inTable)continue
      if(/^(?:합계|합산)/.test(compact)){
        const pair=text.match(/^합\s*(?:계|산)\s+(\S+)\s+(\S+)$/)
        if(pair){record('lineTotal',pair[1]);record('lineTax',pair[2])}
        inTable=false
        continue
      }
      // The last four columns are quantity (possibly with a unit), price, amount and tax.
      if(!/^\d/.test(text)){
        if(/^(?:프로젝트명|공급가|페이지|Page\d)/i.test(compact))continue
        throw new Error(invalid)
      }
      if(/^\d{1,2}$/.test(text))continue
      const parts=text.match(/^(\d{1,3})[.)]?\s+(.+?)\s+([\d,]+)\s*(?:EA|PCS?|SET|개|식|장|세트|건|조|대|매|회|종|개입)?\s+([₩￦]?[\d,]+원?)\s+([₩￦]?[\d,]+원?)\s+([₩￦]?[\d,]+원?)$/i)
      if(!parts)throw new Error(invalid)
      const [,index,name,qty,price,amount,tax]=parts
      const quantity=number(qty),unitPrice=number(price),lineAmount=number(amount)
      if(lines.length>=30)throw new Error('견적 품목은 1~30개까지 등록할 수 있습니다.')
      if(+index!==lines.length+1||name.length>100||/[\x00-\x1f\x7f]/.test(name)||!quantity||quantity>99999999)throw new Error(invalid)
      if(quantity*unitPrice!==lineAmount)throw new Error(mismatch)
      supply+=lineAmount
      taxes+=number(tax)
      lines.push({name,quantity,unitPrice})
    }
  }
  const {vat,discount=0,total}=totals
  if(!lines.length||total===undefined||vat===undefined||totals.supply===undefined)throw new Error(unsupported)
  const same=(key,value)=>totals[key]===undefined||totals[key]===value
  if(!total||supply>max||vat>supply||supply!==totals.supply||taxes!==vat||supply+vat-discount!==total||
     !same('lineTotal',supply)||!same('lineTax',taxes)||!same('subtotal',supply+vat)||!same('headline',total)){
    throw new Error(mismatch)
  }
  const message=notes.join('\n')
  return {lines,vat,discount,amount:total,lead,message:message.length<=3000?message:''}
}

async function readQuotePdf(file){
  if(!file||!file.size||file.size>20*1048576||!/\.pdf$/i.test(file.name))throw new Error('20MB 이하의 견적서 PDF 한 개를 선택해 주세요.')
  const data=await file.arrayBuffer()
  if(!new TextDecoder().decode(data.slice(0,1024)).includes('%PDF-'))throw new Error('PDF 파일을 읽을 수 없습니다. 파일 형식과 암호 설정을 확인해 주세요.')
  let task
  const pages=[]
  try{
    // The site disallows workers. Load PDF.js and its in-process parser only on demand.
    const [pdf,worker]=await Promise.all([
      import('/quotes/vendor/pdfjs-6.5.438/pdf.min.mjs'),
      import('/quotes/vendor/pdfjs-6.5.438/pdf.worker.min.mjs')
    ])
    globalThis.pdfjsWorker=worker
    task=pdf.getDocument({data,isEvalSupported:false,useWasm:false,disableFontFace:true,useSystemFonts:false,
      isOffscreenCanvasSupported:false,isImageDecoderSupported:false,verbosity:0})
    const doc=await task.promise
    if(doc.numPages>10)throw new Error()
    for(let i=1;i<=doc.numPages;i++){
      const page=await doc.getPage(i)
      const {items}=await page.getTextContent()
      if(items.length>10000)throw new Error()
      pages.push(items)
      page.cleanup()
    }
  }catch{
    throw new Error('PDF를 읽지 못했습니다. 암호가 없는 10쪽 이내의 견적서인지 확인해 주세요.')
  }finally{
    if(task)await task.destroy()
  }
  return parseQuotePages(pages)
}

function bindQuotePdf(form,price){
  const area=$('#estimatePanel',form)
  area.insertAdjacentHTML('afterbegin',`<div class="quotePdf">
    <input id="quotePdfInput" type="file" accept="application/pdf,.pdf" hidden>
    <button id="quotePdfDrop" type="button" aria-describedby="quotePdfStatus">
      ${icon('CloudUpload',29)}
      <span><strong>견적서 PDF 자동 입력</strong><small>리덕트 견적서 PDF를 끌어 놓거나 선택하세요.</small></span>
      <b>PDF 선택</b>
    </button>
    <p id="quotePdfStatus" role="status" aria-live="polite">이 기기에서만 읽으며 원본 파일은 전송되지 않습니다.</p>
  </div>`)
  const input=$('#quotePdfInput',area),drop=$('#quotePdfDrop',area),status=$('#quotePdfStatus',area)
  const submit=$('[type=submit]',form),fields=form.elements
  let changed=false,loaded=false,autoLead='',autoMessage='',busy=false
  const report=(text,kind='')=>{status.textContent=text;status.className=kind}
  function edit(e){
    if(!e.target.closest('#cost')||e.target.name==='lead')return
    changed=true
    if(loaded){
      loaded=false
      report('불러온 견적을 수정했습니다. 부가세와 최종 금액을 다시 확인해 주세요.')
    }
  }
  area.addEventListener('input',edit)
  area.addEventListener('click',e=>{if(e.target.closest('#addQuoteLine,[data-remove-line]')||
    (loaded&&e.target.closest('[data-krw],[data-usd]')))edit(e)})
  async function load(files){
    if(busy||form.inert||!area.isConnected)return
    if(files.length!==1)return report('20MB 이하의 견적서 PDF 한 개를 선택해 주세요.','error')
    busy=true
    submit.disabled=drop.disabled=true
    report('견적서의 품목과 금액을 확인하고 있습니다.')
    try{
      const result=await readQuotePdf(files[0])
      if(!area.isConnected)return
      if(changed&&!await confirmAction('PDF의 견적으로 바꿀까요?','현재 입력한 품목과 금액이 PDF 내용으로 바뀝니다. 직접 작성한 답변과 납기는 유지됩니다.','불러오기')){
        report('기존 견적을 유지했습니다.')
        return
      }
      if(!area.isConnected)return
      price.importQuote(result)
      if(!fields.lead.value.trim()||fields.lead.value===autoLead)fields.lead.value=autoLead=result.lead
      if(!fields.message.value.trim()||fields.message.value===autoMessage)fields.message.value=autoMessage=result.message
      changed=loaded=true
      $(':scope > .error',form).hidden=true
      report('품목 '+result.lines.length+'개 · '+money(result.amount)+' · PDF 총액과 일치합니다. 등록 전에 내용을 확인해 주세요.','matched')
    }catch(error){
      report(error.message,'error')
    }finally{
      busy=false
      submit.disabled=drop.disabled=false
    }
  }
  input.onchange=()=>{const files=[...input.files];input.value='';if(files.length)load(files)}
  drop.onclick=()=>input.click()
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('drag')}
  drop.ondragleave=e=>{if(!drop.contains(e.relatedTarget))drop.classList.remove('drag')}
  drop.ondrop=e=>{e.preventDefault();drop.classList.remove('drag');load([...e.dataTransfer.files])}
}

if(typeof module!=='undefined')module.exports={parseQuotePages}
