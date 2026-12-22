// Both forms use A4 points measured from the upper left of REDUCT's originals.
// Only local public assets are fetched. Generated documents stay in the browser.
import '/quotes/vendor/jspdf-4.2.1/jspdf.umd.min.js'

let resources,japanese
async function loadFont(name){
  const font=await fetch('/quotes/vendor/'+name+'.ttf')
  if(!font.ok)throw new Error('Document font unavailable')
  const data=new Uint8Array(await font.arrayBuffer())
  let binary=''
  for(let n=0;n<data.length;n+=16384)binary+=String.fromCharCode(...data.subarray(n,n+16384))
  return btoa(binary)
}
async function loadResources(){
  const [font,logo]=await Promise.all([loadFont('rdt-document'),fetch('/quotes/reduct.svg')])
  if(!logo.ok)throw new Error('Document logo unavailable')
  const svg=new DOMParser().parseFromString(await logo.text(),'image/svg+xml')
  const path=svg.querySelector('path').getAttribute('d')
  const mark=Array.from(path.matchAll(/([ML]) (\d+) (\d+)|Z/g),([,op,x,y])=>
    op?{op:op.toLowerCase(),c:[444+x*88/480,100+y*88/480]}:{op:'h',c:[]})
  return {font,mark}
}

function koreanAmount(amount){
  const words=[]
  for(const unit of ['','만','억','조']){
    let n=amount%10000,part=''
    for(const position of ['','십','백','천']){
      if(n%10)part='일이삼사오육칠팔구'[n%10-1]+position+part
      n=Math.floor(n/10)
    }
    if(part)words.unshift(part+unit)
    amount=Math.floor(amount/10000)
  }
  return words.join('')||'영'
}
const krw=n=>n==null?'—':n.toLocaleString('ko-KR')
const fullDate=t=>day(t).replace(/(\d+)-0?(\d+)-0?(\d+)/,'$1년 $2월 $3일')
const supplier={company:'㈜리덕트',ceo:'노계원',id:'561-88-04076',trade:'제조업',
  address:'인천광역시 연수구 송도과학로 80, 송도 AIT센터 101-1202',
  email:'contact@reduct.co.kr',phone:'070-4575-0015'}

function pageTools(doc,jp){
  const font=doc.getFont().metadata
  // Keep Korean and Japanese part numbers searchable and re-importable.
  // Only use a system-rendered image for symbols outside both fonts.
  function runs(s){
    const result=[]
    for(const c of s){
      const code=c.codePointAt(0)
      const face=code>65535?null:font.characterToGlyph(code)?'RDT':jp?.characterToGlyph(code)?'RDTJP':null
      if(!face)return null
      if(result.at(-1)?.face===face)result.at(-1).value+=c
      else result.push({face,value:c})
    }
    return result
  }
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d')
  const fallback='48px Pretendard, "Malgun Gothic", "Yu Gothic", sans-serif'
  function measure(s){
    const parts=runs(s)
    if(parts)return parts.reduce((width,{face,value})=>width+doc.setFont(face,'normal').getTextWidth(value)/doc.getFontSize(),0)
    ctx.font=fallback
    return ctx.measureText(s).width/48
  }
  function wrap(value,width,size){
    const result=[]
    for(const p of value.replace(/\r\n?/g,'\n').split('\n')){
      let row='',w=0
      for(const c of p){
        const advance=measure(c)*size
        if(w+advance>width&&row){
          // Keep a space between words inside a run when wrapping. PDF
          // readers commonly trim leading and trailing spaces on each row.
          const tail=/\s$/.test(row+c)||/\s$/.test(row)?row.match(/\S\s*$/u)?.[0]||'':''
          result.push(row.slice(0,row.length-tail.length))
          row=tail
          w=measure(row)*size
        }
        row+=c
        w+=advance
      }
      result.push(row)
    }
    return result
  }
  function text(value,x,cy,width,size=9,align='center',bold=false){
    const s=String(value??'').replace(/[\x00-\x1f\x7f]/g,' ').normalize('NFC')
    if(!s)return
    const em=measure(s)
    if(!em)return
    size=Math.min(size,width/em)
    let start=x+({left:0,right:1,center:.5}[align])*(width-em*size)
    const parts=runs(s)
    if(!parts){
      canvas.width=Math.ceil(em*48)+8
      canvas.height=72
      ctx.font=fallback
      ctx.fillText(s,4,52)
      doc.addImage(canvas.toDataURL('image/png'),'PNG',start-size/12,cy-size*.75,canvas.width*size/48,size*1.5)
      return
    }
    doc.setFontSize(size)
    if(bold)doc.setLineWidth(size*.024)
    for(const {face,value} of parts){
      doc.setFont(face,'normal').text(value,start,cy+size*.34,{renderingMode:bold?'fillThenStroke':'fill'})
      start+=doc.getTextWidth(value)
    }
    if(bold)doc.setLineWidth(.52)
  }
  const line=(x,y,x2,y2)=>doc.line(x,y,x2,y2)
  const shade=(x,y,w,h,tone=235)=>doc.setFillColor(tone).rect(x,y,w,h,'F')
  function cells(xs,y,values,size=9,bold=false,align=[]){
    values.forEach((v,i)=>text(v,xs[i]+5,y,xs[i+1]-xs[i]-10,size,align[i]||'center',bold))
  }
  function grid(xs,ys){
    for(const x of xs)line(x,ys[0],x,ys.at(-1))
    for(const y of ys)line(xs[0],y,xs.at(-1),y)
  }
  function block(s,x,y,w,h,size,align='left'){
    let rows=wrap(s,w,size)
    while(rows.length*size*1.2>h&&size>5)rows=wrap(s,w,size-=.5)
    rows.forEach((v,i)=>text(v,x,y+h/2+(i-(rows.length-1)/2)*size*1.2,w,size,align))
  }
  return {text,wrap,line,shade,cells,grid,block}
}

function itemPages(data,statement,wrap){
  const pages=[[]],height=statement?30.5:22
  let used=0
  data.lines.forEach((item,i)=>{
    const name=wrap(item.name+(data.flat?' (일괄)':''),statement?147:182,8.6)
    const slots=Math.ceil((name.length*10.4+4)/height)
    if(used+slots>13){pages.push([]);used=0}
    pages.at(-1).push({item,i,name,slots})
    used+=slots
  })
  return pages
}

function itemTable(t,d,rows,statement){
  const {shade,grid,cells,text}=t
  const x=statement?[54,213,251,318,393,459,540]:[50,88,282,325,392,463,532]
  const [top,start,height]=statement?[239,263,30.5]:[254,277,22]
  const end=start+13*height
  const tax=d.vat!=null,individual=d.lines.every(l=>l.tax!==null)
  if(statement)shade(x[4],start,x[5]-x[4],end-start,242)
  else shade(x[0],top,x[6]-x[0],start-top)
  const head=statement?['제품명','수량','단가',tax?'공급가액':'품목 금액','세액','금액']:['No','세 부 내 용','수량','단 가','금 액','세 액']
  cells(x,(top+start)/2,head,9,true)
  let y=start
  const borders=[top,start]
  for(const {item,i,name,slots} of rows){
    const mid=y+slots*height/2
    const qty=krw(item.quantity)+(d.flat?' 식':statement?'':' EA')
    const taxText=tax&&!individual?'합산':krw(item.tax)
    const values=statement?['',qty,krw(item.unitPrice),krw(item.value),taxText,
      tax&&!individual?'—':krw(item.value+(item.tax??0))]:[i+1,'',qty,krw(item.unitPrice),krw(item.value),taxText]
    cells(x,mid,values,8.6,false,['center','center',statement?'right':'center','right','right','right'])
    const col=statement?0:1
    name.forEach((v,k)=>text(v,x[col]+5,mid+(k-(name.length-1)/2)*10.4,x[col+1]-x[col]-10,8.6,'left'))
    borders.push(y+=slots*height)
  }
  while(y<end)borders.push(y+=height)
  if(!statement)shade(x[0],end,x[6]-x[0],21)
  grid(x,borders)
  const sumX=statement?[x[0],x[3],x[4],x[5],x[6]]:[x[0],x[4],x[5],x[6]]
  grid(sumX,[end,end+21])
  const label=d.lines.length>rows.length?'전체 합계':statement?'계':'합  계'
  const totals=[label,krw(d.supply),krw(d.vat)]
  if(statement)totals.push(krw(d.total))
  cells(sumX,end+10.5,totals,9.4,true,['center','right','right','right'])
}

function quotation(doc,t,d,rows,notes,mark){
  const {text,grid,cells,shade,line,block}=t
  const s=supplier,taxed=d.vat!=null
  text('견적서',50,94,482,20,'center',true)
  doc.setFillColor(0).path(mark).fillEvenOdd()
  const recipient=['수 신','담당자','견적날짜','유효기간']
  const values=[d.recipient,d.contact?d.contact+' 님':'',fullDate(d.quoted),'견적일로부터 7일']
  for(let i=0;i<=4;i++){
    const y=120+18*i
    line(50,y,241,y)
    line(262,y,532,y)
    if(i===4)break
    text(recipient[i],52,y+9,50,8.8,'left',true)
    block(values[i],106,y+1,133,16,8.6)
  }
  for(const [i,k,v] of [[0,'상 호',s.company],[1,'사업자번호',s.id],[2,'주 소',s.address],[3,'E-mail',s.email]]){
    text(k,264,129+18*i,46,8.6,'left',true)
    text(v,314,129+18*i,i<2?80:216,i===2?7.9:8.8,'left')
  }
  for(const [i,k,v] of [[0,'대 표',s.ceo],[1,'업 종',s.trade]]){
    text(k,402,129+18*i,38,8.6,'center',true)
    text(v,460,129+18*i,70,8.8,'left')
  }
  grid([50,119,532],[208,240])
  text('견적금액',50,224,69,9.5,'center',true)
  text('일금 '+koreanAmount(d.total)+' 원',131,224,208,10,'left',true)
  text('₩'+krw(d.total),342,224,125,14,'right',true)
  text(taxed?'※ 부가세 포함':'세액 미구분',470,224,60,8.3)
  itemTable(t,d,rows,false)
  text('프로젝트명',50,604,248,9,'left',true)
  const project=t.wrap(d.title.replace(/\s+/g,' '),244,9.5)
  project.forEach((v,i)=>text(v,50,620+i*11,244,9.5,'left'))
  if(taxed&&d.lines.some(l=>l.tax===null))text('※ 부가세는 견적 전체에 합산했습니다.',50,682,248,8,'left')
  const suffix=taxed?' (VAT 포함)':''
  const labels=[taxed?'공급가':'품목 합계','부가세','소계'+suffix,'네고'+suffix,'총액'+suffix]
  const amounts=[krw(d.supply),taxed?krw(d.vat):'미구분',krw(d.supply+(d.vat??0)),krw(d.discount),krw(d.total)]
  shade(312,594,113,85)
  for(let i=0;i<=5;i++){
    const y=594+i*17
    line(312,y,532,y)
    if(i===5)break
    text(labels[i],316,y+8.5,105,8.7,'center',true)
    text(amounts[i],430,y+8.5,96,i===4?10.5:9,'right',i===4)
  }
  text('[비고]',50,694,482,9.6,'left',true)
  drawNotes(t,notes,705)
}

function drawNotes({text,line},notes,y){
  line(50,y,532,y)
  for(const [key,value] of notes){
    text(key,54,y+8.5,82,8.5,'left',true)
    text(value,142,y+8.5,384,8.6,'left')
    y+=17
    line(50,y,532,y)
  }
}

function statementForm(t,d,rows){
  const {line,grid,cells,text,block}=t
  const s=supplier,taxed=d.vat!==null
  grid([54,540],[54,710])
  text('거  래  명  세  표',54,81,486,16.5,'center',true)
  if(!d.ordered){
    grid([430,528],[70,92])
    text('발주 전 미리보기',434,81,90,9.5,'center',true)
  }
  text(fullDate(d.ordered||d.quoted),98,142,173,10)
  line(98,154,271,154)
  block(d.recipient,69,158,225,37,10,'center')
  line(98,199,271,199)
  text('아래와 같이 계산합니다.',66,209,235,9.5,'left')
  grid([309,353,540],[109,220])
  ;['공','급','자'].forEach((v,i)=>text(v,309,142+22*i,44,9))
  const ys=[109,131,153,177,199,220]
  grid([353,402,540],ys)
  for(const i of [1,3])grid([402,454,493],[ys[i],ys[i+1]])
  ;['등록 번호','상호','주소','업태','연락처'].forEach((label,i)=>text(label,355,(ys[i]+ys[i+1])/2,45,9))
  text(s.id,403,120,136,9.4)
  cells([402,454,493,540],142,[s.company,'대표자',s.ceo],8.8)
  text('인천광역시 연수구 송도과학로 80,',405,160,132,7.8)
  text('송도 AIT센터 101-1202',405,170,132,7.8)
  cells([402,454,493,540],188,[s.trade,'종 목',s.trade],8.8)
  text(s.phone,403,209.5,136,9.5)
  line(54,220,540,220)
  text(taxed?'(부가세 포함)':'(세액 미구분)',57,229.5,80,9,'left')
  text('일금 '+koreanAmount(d.total)+' 원정',138,229.5,285,9.5,'right')
  text('₩'+krw(d.total),425,229.5,110,10,'center',true)
  itemTable(t,d,rows,true)
  const note=[]
  if(taxed&&d.lines.some(l=>l.tax===null))note.push('부가세 전체 합산')
  if(d.discount)note.push('네고 '+krw(d.discount)+'원 차감')
  if(note.length)text(note.join('   ·   '),60,695,475,9,'right',true)
}

export async function createQuotePdf(data,statement){
  resources??=loadResources().catch(error=>{resources=null;throw error})
  const {font,mark}=await resources
  const doc=new window.jspdf.jsPDF({unit:'pt',format:'a4',compress:true,precision:3,putOnlyUsedFonts:true})
  doc.addFileToVFS('RDTDocument.ttf',font)
  doc.addFont('RDTDocument.ttf','RDT','normal')
  let jp
  if([data.recipient,data.contact,data.title,data.lead,data.message,...data.lines.map(l=>l.name)].some(s=>/\p{Script=Han}/u.test(s))){
    japanese??=loadFont('rdt-document-jp').catch(error=>{japanese=null;throw error})
    doc.addFileToVFS('RDTDocumentJP.ttf',await japanese)
    doc.addFont('RDTDocumentJP.ttf','RDTJP','normal')
    jp=doc.getFont('RDTJP','normal').metadata
  }
  doc.setFont('RDT','normal')
  const t=pageTools(doc,jp)
  const title=statement?'거래명세표'+(data.ordered?'':' (발주 전 미리보기)'):'견적서'
  doc.setProperties({title:'REDUCT '+title+' No. '+num(data.id),author:supplier.company})
  const pages=itemPages(data,statement,t.wrap)
  const notes=[]
  if(!statement){
    for(const [key,value] of [['납기',data.lead],['견적 조건',data.message]]){
      if(!value)continue
      const rows=t.wrap(value.replace(/\n{3,}/g,'\n\n'),382,8.6)
      rows.forEach((v,i)=>notes.push([i?'':key,v]))
    }
  }
  const count=pages.length+Math.ceil(Math.max(0,notes.length-4*pages.length)/40)
  for(let index=0;index<count;index++){
    if(index)doc.addPage()
    doc.setLineWidth(.52).setDrawColor(0).setTextColor(0)
    if(statement)statementForm(t,data,pages[index])
    else if(index<pages.length)quotation(doc,t,data,pages[index],notes.splice(0,4),mark)
    else{
      t.text('견적서  ·  비고 계속',50,79,482,14,'left',true)
      drawNotes(t,notes.splice(0,40),100)
    }
    const y=statement?733:808
    doc.setTextColor(89)
    t.text('REDUCT    /    No. '+num(data.id)+'    /    '+timeLabel(data.quoted),statement?54:50,y,325,8,'left')
    t.text((index+1)+'  /  '+count,statement?450:442,y,90,8,'right')
  }
  return doc.output('blob')
}
