'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const {inflateSync}=require('node:zlib')
const marks=require('../../drawing/protect.js')
const {analyze}=require('../../drawing/local.js')
const {draw,basicDrawing}=require('../../drawing/sheet.js')
const read=file=>readFileSync(join(__dirname,'../..',file),'utf8')
const model=analyze(read('drawing/example.step'))
const logo=read('quotes/reduct.svg').match(/ d="([^"]+)"/)[1]
const spec={name:'지지판',copyId:'RD-F053-FA0C-8501',datums:['F5','F1','F3'],
  holes:{H3:{position:'0.05',fit:'H7',shaft:'g6'}}}
const doc=draw(model,spec,logo)
const basic=basicDrawing(model,spec,logo)
const notice='무단 사용 및 배포 금지'
const inkLayer='REDUCT_WATERMARK'

// Compare every vertex after undoing translation, uniform scale and rotation.
// This also checks the internal white counter in the official mark.
const source=logo.split('Z').filter(s=>s.trim()).map(s=>s.match(/-?\d+(?:\.\d+)?/g).map(Number))
function checkLogo(paths){
  assert.equal(paths.length,source.length)
  const [[x,y],[u,v]]=paths[0].points
  const [a,b,c,d]=source[0]
  const angle=Math.atan2(v-y,u-x)-Math.atan2(d-b,c-a)
  const scale=Math.hypot(u-x,v-y)/Math.hypot(c-a,d-b)
  assert(scale>0)
  paths.forEach(({points},i)=>{
    assert.equal(points.length*2,source[i].length)
    points.forEach(([px,py],j)=>{
      const dx=source[i][2*j]-a, dy=source[i][2*j+1]-b
      assert(Math.abs(x+scale*(dx*Math.cos(angle)-dy*Math.sin(angle))-px)<1e-7)
      assert(Math.abs(y+scale*(dx*Math.sin(angle)+dy*Math.cos(angle))-py)<1e-7)
    })
  })
}

test('each opening gets a copy number, unchanged across basic and configured sheets',()=>{
  const ids=Array.from({length:4},()=>marks.id())
  assert.equal(new Set(ids).size,ids.length)
  ids.forEach(id=>assert.match(id,/^RD-(?:[A-F0-9]{4}-){2}[A-F0-9]{4}$/))
  for(const sheet of [doc,basic]){
    assert.equal(sheet.copyId,spec.copyId)
    for(const page of sheet.pages){
      const logoParts=page.filter(o=>o.layer===inkLayer&&o.fill)
      assert.equal(logoParts.length,4*source.length)
      for(let i=0;i<4;i++)checkLogo(logoParts.slice(i*source.length,(i+1)*source.length))
      checkLogo(page.filter(o=>o.layer==='LOGO'&&o.fill))
      const labels=page.filter(o=>o.layer===inkLayer&&o.text===notice)
      assert.equal(labels.length,4)
      assert.equal(new Set(labels.map(o=>[o.x,o.y].join(','))).size,4)
      assert.equal(page.filter(o=>o.layer==='SHEET_NOTE'&&o.text===spec.copyId).length,4)
    }
  }
  const other=draw(model,{...spec,copyId:'RD-0112-23AB-9845'},logo)
  const functional=page=>page.filter(o=>['VISIBLE','HIDDEN','POSITION','DIMENSION','DATUM','LEADER'].includes(o.layer))
  assert.deepEqual(functional(other.pages[0]),functional(doc.pages[0]))
  assert(!marks.dxf(other).includes(spec.copyId))
})

test('missing ID, deleted logos, deleted notices or missing CAD block every output',async()=>{
  const remove=filter=>({...doc,pages:doc.pages.map(p=>p.filter(o=>!filter(o)))})
  const never=()=>assert.fail('invalid page reached the canvas')
  for(const broken of [
    {...doc,copyId:''},{...doc,copyId:'RD-FFFF-FFFF-FFFF'},
    remove(o=>o.layer==='LOGO'),remove(o=>o.layer===inkLayer&&o.fill),
    remove(o=>o.text===notice),remove(o=>o.layer==='FRAME'&&o.text?.includes(spec.copyId)),
    remove(o=>o.layer==='VISIBLE')
  ]){
    assert.throws(()=>marks.dxf(broken),/워터마크/)
    assert.throws(()=>marks.svg(broken,0,never),/워터마크/)
    assert.throws(()=>marks.preview(broken,0,never),/워터마크/)
    await assert.rejects(marks.pdf(broken,never),e=>/워터마크/.test(e.cause?.message||e.message))
  }
  const twoPages={...doc,pages:[...doc.pages,remove(o=>o.layer==='LOGO').pages[0]]}
  assert.throws(()=>marks.dxf(twoPages),/워터마크/)
})

test('editable DXF keeps ID in frame, view notes and revision, separate from CAD paths',()=>{
  const tags=marks.dxf(doc).split(/\r?\n/)
  const entries=[]
  for(let i=0;i<tags.length-1;i+=2){
    const tag=Number(tags[i]),value=tags[i+1]
    if(tag===0)entries.push({type:value})
    else if(tag===8)entries.at(-1).layer=value
    else if(tag===1)entries.at(-1).text=value
  }
  const texts=layer=>entries.filter(o=>o.type==='TEXT'&&o.layer===layer).map(o=>o.text)
  assert.equal(texts('SHEET_NOTE').filter(t=>t===spec.copyId).length,4)
  assert(texts('FRAME').includes('REDUCT   /   '+spec.copyId))
  assert(texts('TEXT').includes('DRAFT / '+spec.copyId))
  assert.equal(texts(inkLayer).filter(t=>t===notice).length,4)
  assert.equal(entries.filter(o=>o.type==='HATCH'&&o.layer===inkLayer).length,36)
  assert(entries.some(o=>o.type==='LWPOLYLINE'&&o.layer==='VISIBLE'))
  assert(entries.some(o=>o.type==='TEXT'&&o.text==='Ø22 H7'))
  assert(!entries.some(o=>o.type==='IMAGE'||o.type==='IMAGEDEF'))
})

// Decode without accessing the encoder state. Check all available repeats in
// the lossless bitmap, not just visible lettering or document properties.
function readInk(data,width,step=1) {
  const bits=new Int8Array(64).fill(-1)
  for(let i=0,p=0;i<data.length;i+=step,p++){
    const v=data[i]
    if(v>48)continue
    assert(v===14||v===36)
    const cell=8*Math.floor((Math.floor(p/width)%24)/3)+Math.floor((p%width)%24/3)
    const bit=Number(v===36)
    if(bits[cell]!==-1)assert.equal(bits[cell],bit)
    bits[cell]=bit
  }
  assert(!bits.includes(-1))
  const bytes=Buffer.alloc(8)
  bits.forEach((bit,i)=>{bytes[i>>3]|=bit<<(7-i%8)})
  let sum=0x5244
  for(const byte of bytes.subarray(0,6))sum=(sum*257+byte)&65535
  assert.equal(bytes.readUInt16BE(6),sum)
  return 'RD-'+bytes.toString('hex',0,6).toUpperCase().match(/.{4}/g).join('-')
}

// Supply a known ink patch and white paper to the real compositor. Only the
// browser drawing and PNG encoding APIs are stubbed. Real PNG test below.
function mockCanvas(){
  const noop=()=>{}
  const canvas={texts:[],getContext:()=>ctx,toDataURL(type){
    assert.equal(type,'image/png')
    assert.equal(readInk(canvas.sample,canvas.width,4),spec.copyId)
    return 'data:image/png;base64,iVBORw0KGgo='
  }}
  const ctx={setTransform:noop,fillRect:noop,save:noop,restore:noop,scale:noop,
    rotate:noop,translate:noop,beginPath:noop,moveTo:noop,lineTo:noop,closePath:noop,
    fill:noop,stroke:noop,setLineDash:noop,measureText:s=>({width:s.length*50}),
    fillText:s=>canvas.texts.push(s),
    getImageData(x,y,w,h){
      const data=new Uint8ClampedArray(w*h*4).fill(255)
      for(let row=0;row<h&&row+y<48;row++)data.fill(17,row*w*4,(row*w+48)*4)
      return {data}
    },
    putImageData(strip,x,y){if(y===0)canvas.sample=strip.data}
  }
  return canvas
}
function imageFromPdf(bytes) {
  const pdf=Buffer.from(bytes),s=pdf.toString('latin1')
  assert.equal(s.match(/\/Subtype \/Image/g)?.length,1)
  assert.equal(s.match(/\/Type \/Page\b/g)?.length,1)
  assert.equal(s.match(/\/Im Do/g)?.length,1)
  assert(!s.includes('/Font')&&!s.includes(spec.copyId))
  const match=/\/Subtype \/Image \/Width (\d+) \/Height (\d+)[^\n]*\/Length (\d+) >>\nstream\n/.exec(s)
  assert(match)
  const [,width,height,length]=match.map(Number)
  const start=match.index+match[0].length
  const pixels=inflateSync(pdf.subarray(start,start+length))
  assert.equal(pixels.length,width*height)
  assert.equal(readInk(pixels,width),spec.copyId)
  return {width,height,pixels}
}

test('single composited preview, PNG-only SVG and flat single-image PDF all carry copy ink',async()=>{
  const canvas=marks.preview(doc,0,mockCanvas)
  assert.equal(canvas.texts.filter(t=>t===notice).length,4)
  assert.equal(readInk(canvas.sample,canvas.width,4),spec.copyId)
  const svg=marks.svg(doc,0,mockCanvas)
  assert.equal(svg.match(/<image /g)?.length,1)
  assert.match(svg,/href="data:image\/png;base64,/)
  assert(!/<(?:text|path|line|polyline|g|rect)\b|data-layer/.test(svg))
  assert(!svg.includes(spec.copyId))
  imageFromPdf(await marks.pdf(doc,mockCanvas))
})

// Optional independent native rasterizer. Set REDUCT_TEST_CANVAS to an
// absolute @napi-rs/canvas module path. No app or test install is required.
const nativePath=process.env.REDUCT_TEST_CANVAS
if(nativePath)test('native rasterizer preserves ID and identical PDF/SVG pixels',async()=>{
  const {createCanvas,loadImage}=require(nativePath)
  const make=()=>createCanvas(1,1)
  const preview=marks.preview(doc,0,make)
  const {width:w,height:h}=preview
  assert.equal(readInk(preview.getContext('2d').getImageData(0,0,w,h).data,w,4),spec.copyId)
  const {width,height,pixels}=imageFromPdf(await marks.pdf(doc,make))
  const png=marks.svg(doc,0,make).match(/base64,([^"]+)"/)[1]
  const image=await loadImage(Buffer.from(png,'base64'))
  assert.deepEqual([image.width,image.height],[width,height])
  const ctx=createCanvas(width,height).getContext('2d')
  ctx.drawImage(image,0,0)
  const {data}=ctx.getImageData(0,0,width,height)
  for(let p=0;p<pixels.length;p++)if(data[4*p]!==pixels[p])assert.fail('SVG/PDF mismatch at '+p)
})
