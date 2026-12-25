'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const {readFileSync} = require('node:fs')
const {spawnSync} = require('node:child_process')
const {inflateSync} = require('node:zlib')
const {pdf} = require('../../drawing/flat-pdf.js')
const source = readFileSync(require.resolve('../../drawing/flat-pdf.js'),'utf8')

function sample(index=0) {
  const width = (index+1)*297, height = (index+1)*210
  const gray = new Uint8Array(width*height)
  for (let i=0; i<gray.length; i++) gray[i] = (i * 37 + Math.floor(i/width) + 101*index) & 255
  return {width,height,gray}
}
function entries(data,n) {
  assert.ok(ArrayBuffer.isView(data))
  const b = Buffer.from(data)
  const s = b.toString('latin1')
  assert.ok(s.startsWith('%PDF-1.7\n%'))
  const xref = Number(s.match(/startxref\n(\d+)\n%%EOF\n$/)[1])
  const rows = s.slice(xref).split('\n')
  assert.equal(rows[0],'xref')
  assert.equal(rows[1],'0 '+(3+3*n))
  assert.equal(rows[2],'0000000000 65535 f ')
  const offsets = [0]
  for (let i=1;i<3+3*n;i++) {
    assert.match(rows[2+i],/^\d{10} 00000 n $/)
    const offset = Number(rows[2+i].slice(0,10))
    assert.ok(offset > offsets[i-1] && offset < xref)
    assert.ok(s.slice(offset).startsWith(i+' 0 obj\n'))
    offsets.push(offset)
  }
  return offsets.map((v,i)=>b.subarray(v,offsets[i+1] ?? xref))
}
function decode(record) {
  const start = record.indexOf('stream\n')+7
  const head = record.subarray(0,start).toString('ascii')
  assert.match(head,/\/Subtype \/Image/)
  assert.match(head,/\/ColorSpace \/DeviceGray \/BitsPerComponent 8 \/Filter \/FlateDecode/)
  const length = Number(head.match(/\/Length (\d+)/)[1])
  assert.equal(record.subarray(start+length).toString(),'\nendstream\nendobj\n')
  return inflateSync(record.subarray(start,start+length))
}

test('multipage xref offsets and image streams preserve every source byte',async()=>{
  const result = await pdf(3,async i=>sample(i))
  assert.ok(result instanceof Uint8Array)
  const objects = entries(result,3)
  for (let i=0;i<3;i++) {
    const id = 3+i*3
    assert.match(objects[id].toString(),new RegExp('/Im '+(id+1)+' 0 R'))
    assert.deepEqual(decode(objects[id+1]),Buffer.from(sample(i).gray))
    assert.match(objects[id+2].toString(),/stream\nq\n841\.889764 0 0 595\.275591 0 0 cm\n\/Im Do\nQ\nendstream/)
  }
})

test('render is sequential, supports subarray views and buffer reuse',async()=>{
  const gray = new Uint8Array(297*210+32).subarray(16,-16)
  const seen = []
  let busy = false
  const result = await pdf(4,async i=>{
    assert.equal(busy,false)
    busy = true
    seen.push(i)
    await new Promise(resolve=>setImmediate(resolve))
    gray.fill(19+i)
    busy = false
    return {width:297,height:210,gray}
  })
  assert.deepEqual(seen,[0,1,2,3])
  const objects = entries(result,4)
  seen.forEach(i=>assert.deepEqual(decode(objects[4+3*i]),Buffer.alloc(gray.length,19+i)))
})

test('browser entry and failure without lossless compression',async()=>{
  const browser = {window:{},CompressionStream,ReadableStream,TextEncoder}
  vm.runInNewContext(source,browser)
  const bytes = await browser.window.ReductFlat.pdf(1,sample)
  assert.deepEqual(decode(entries(bytes,1)[4]),Buffer.from(sample().gray))
  const unavailable = {window:{}}
  vm.runInNewContext(source,unavailable)
  let calls = 0
  await assert.rejects(unavailable.window.ReductFlat.pdf(1,()=>{calls++}),/지원하지 않습니다/)
  assert.equal(calls,0)
  const broken = {window:{},TextEncoder,ReadableStream,CompressionStream:class {constructor(){ throw new Error('unsupported') }}}
  vm.runInNewContext(source,broken)
  await assert.rejects(broken.window.ReductFlat.pdf(1,sample),/압축에 실패/)
})

test('reject invalid inputs and abort after the first failed page',async()=>{
  for (const count of [0,1.1,-1,65,NaN,Infinity,'1']) await assert.rejects(pdf(count,sample),/1~64/)
  await assert.rejects(pdf(1,null),/함수/)
  const spec = sample()
  for (const invalid of [
    null,{}, {...spec,width:0}, {...spec,width:0.5}, {...spec,height:NaN}, {...spec,height:-1},
    {...spec,width:10001}, {...spec,height:10001}, {...spec,width:8000,height:6000},
    {...spec,gray:spec.gray.subarray(1)}, {...spec,gray:new Int8Array(spec.gray.length)},
    {...spec,gray:new Uint8ClampedArray(spec.gray.length)}, {...spec,gray:spec.gray.buffer}
  ]) await assert.rejects(pdf(1,()=>invalid),/이미지/)
  const calls=[]
  await assert.rejects(pdf(3,async i=>{
    calls.push(i)
    if (i===1) throw new Error('renderer error')
    return spec
  }),/2번째 도면/)
  assert.deepEqual(calls,[0,1])
})

const python = process.env.PYTHON || 'python'
const hasFitz = spawnSync(python,['-c','import fitz']).status===0
test('PyMuPDF verifies A4 pages, no overlays, full-bleed placement and lossless raster',
  {skip:!hasFitz && !process.env.CHECK_CAD_EXPORT},async()=>{
    const data = await pdf(3,sample)
    const result = spawnSync(python,['-c',`
import sys,fitz
src=sys.stdin.buffer.read()
doc=fitz.open(stream=src,filetype='pdf')
assert len(doc)==3 and not doc.is_repaired
assert doc.xref_length()==12
for i,page in enumerate(doc):
    assert abs(page.rect.width*25.4/72-297)<0.001 and abs(page.rect.height*25.4/72-210)<0.001
    assert not page.get_text() and not page.get_fonts() and not page.get_drawings()
    assert not page.get_links() and not list(page.annots()) and not list(page.widgets())
    images=page.get_images()
    assert len(images)==1
    xref,mask,w,h,bpc,space,_,name,compression=images[0][:9]
    assert (mask,w,h,bpc,space,name,compression)==(0,297*(i+1),210*(i+1),8,'DeviceGray','Im','FlateDecode')
    rects=page.get_image_rects(xref)
    assert len(rects)==1 and all(abs(a-b)<0.001 for a,b in zip(rects[0],page.rect))
    gray=bytes((j*37+j//w+101*i)&255 for j in range(w*h))
    assert doc.xref_stream(xref)==gray
    assert fitz.Pixmap(doc,xref).samples==gray
    assert len(page.get_contents())==1
`],{input:data})
    assert.equal(result.status,0,String(result.stderr))
})
