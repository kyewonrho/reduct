// A4 drawing compositing. An anonymous per-opening mark, not authentication.
// The source STEP, dimension values and drawing coordinates are never changed.
;(function(root){
  'use strict'
  const vector=root.ReductExport||require('./export.js')
  const flat=root.ReductFlat||require('./flat-pdf.js')
  const idPattern=/^RD-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/
  function id(){
    const bytes=root.crypto.getRandomValues(new Uint8Array(6))
    const hex=Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('').toUpperCase()
    return 'RD-'+hex.match(/.{4}/g).join('-')
  }
  function check(doc,index){
    const page=doc.pages?.[index], code=doc.copyId
    if(!idPattern.test(code)||!page||doc.issues?.length||
      page.filter(o=>o.layer==='REDUCT_WATERMARK'&&o.fill).length!==36||
      page.filter(o=>o.layer==='REDUCT_WATERMARK'&&o.text==='무단 사용 및 배포 금지').length!==4||
      page.filter(o=>o.layer==='SHEET_NOTE'&&o.text===code).length!==4||
      !page.some(o=>o.layer==='TEXT'&&o.text==='DRAFT / '+code)||
      !page.some(o=>o.layer==='FRAME'&&o.text==='REDUCT   /   '+code)||
      !page.some(o=>o.layer==='LOGO'&&o.fill)||
      !page.some(o=>o.layer==='VISIBLE'&&o.points?.length>=2))
      throw Error('도면 형상 또는 리덕트 워터마크를 확인하지 못했습니다. 파일을 다시 열어 주세요.')
    vector.validate([page])
    return page
  }
  function draw(ctx,items,width,height){
    ctx.setTransform(width/297,0,0,height/210,0,0)
    ctx.fillStyle='#fff'
    ctx.fillRect(0,0,297,210)
    ctx.lineCap='round'
    ctx.lineJoin='round'
    for(const o of items){
      ctx.fillStyle=o.color||'#111111'
      if(o.type==='text'){
        ctx.save()
        ctx.translate(o.x,o.y)
        ctx.rotate((o.angle||0)*Math.PI/180)
        // Avoid small CSS-font rounding when the user space is millimetres.
        const size=o.size||3
        ctx.font='400 100px Pretendard, Arial, "Malgun Gothic", "Noto Sans CJK KR", sans-serif'
        ctx.textAlign=o.align==='middle'?'center':o.align==='end'?'right':'left'
        ctx.textBaseline='middle'
        const content=String(o.text).normalize('NFC').replace(/[\x00-\x1f\x7f]/g,' ')
        const advance=ctx.measureText(content).width
        const scale=size/100
        ctx.scale(o.maxWidth&&advance?Math.min(scale,o.maxWidth/advance):scale,scale)
        ctx.fillText(content,0,0)
        ctx.restore()
      }else{
        ctx.beginPath()
        ctx.moveTo(...o.points[0])
        for(let i=1;i<o.points.length;i++)ctx.lineTo(...o.points[i])
        if(o.fill){ctx.closePath();ctx.fill()}
        else{
          ctx.strokeStyle=o.color||'#111111'
          ctx.lineWidth=o.width??.2
          ctx.setLineDash(o.dash||[])
          ctx.stroke()
        }
      }
    }
  }
  // Repeat a 48-bit copy number and a 16-bit read-error check in the ink.
  // Only very dark pixels participate. No additions to edges or paper.
  function inkPattern(code){
    const bytes=code.slice(3).replace(/-/g,'').match(/../g).map(v=>parseInt(v,16))
    const check=bytes.reduce((sum,b)=>(sum*257+b)&65535,0x5244)
    bytes.push(check>>8,check&255)
    const tile=new Uint8Array(24*24)
    for(let y=0;y<24;y++)for(let x=0;x<24;x++)
      tile[y*24+x]=(bytes[Math.floor(y/3)]&(128>>Math.floor(x/3)))?36:14
    return tile
  }
  function composite(ctx,width,height,code,gray){
    const pattern=inkPattern(code)
    let samples=0
    for(let top=0;top<height;top+=192){
      const rows=Math.min(192,height-top)
      const strip=ctx.getImageData(0,top,width,rows)
      const data=strip.data
      for(let y=0,i=0;y<rows;y++){
        const row=((top+y)%24)*24
        let dest=(top+y)*width
        for(let x=0;x<width;x++,i+=4){
          let value=data[i]
          if(value<=48){
            samples++
            value=pattern[row+x%24]
            if(!gray)data[i]=data[i+1]=data[i+2]=value
          }
          if(gray)gray[dest++]=value
        }
      }
      if(!gray)ctx.putImageData(strip,0,top)
    }
    if(samples<1024)throw Error('도면에 워터마크를 합성할 수 없습니다.')
  }
  function render(doc,index,dpi,toGray,make=()=>document.createElement('canvas')){
    const page=check(doc,index)
    const width=Math.round(297*dpi/25.4), height=Math.round(210*dpi/25.4)
    const canvas=make()
    let retain=false
    try{
      canvas.width=width
      canvas.height=height
      const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true})
      if(!ctx)throw Error('도면 이미지용 메모리를 확보할 수 없습니다.')
      draw(ctx,page,width,height)
      const gray=toGray?new Uint8Array(width*height):null
      composite(ctx,width,height,doc.copyId,gray)
      if(toGray)return {width,height,gray}
      retain=true
      return canvas
    }finally{
      if(!retain)canvas.width=canvas.height=1
    }
  }
  function preview(doc,index,make){
    return render(doc,index,180,false,make)
  }
  async function pdf(doc,make){
    const count=doc.pages.length
    // Keep very long schedules inside the PDF writer's total pixel budget.
    const dpi=Math.min(350,Math.floor(25.4*Math.sqrt(510000000/count/(297*210))))
    return flat.pdf(count,i=>render(doc,i,dpi,true,make))
  }
  function svg(doc,index,make){
    const canvas=render(doc,index,350,false,make)
    try{
      const png=canvas.toDataURL('image/png')
      if(!png.startsWith('data:image/png;base64,iVBORw0KGgo'))throw Error('도면 이미지를 저장하지 못했습니다.')
      return '<svg xmlns="http://www.w3.org/2000/svg" width="297mm" height="210mm" viewBox="0 0 297 210">'+
        '<image width="297" height="210" preserveAspectRatio="none" href="'+png+'"/></svg>'
    }finally{canvas.width=canvas.height=1}
  }
  function dxf(doc){
    doc.pages.forEach((_,i)=>check(doc,i))
    return vector.dxf(doc.pages)
  }
  const api=Object.freeze({id,preview,pdf,svg,dxf})
  if(typeof module==='object'&&module.exports)module.exports=api
  else root.ReductMark=api
})(globalThis)
