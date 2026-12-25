'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const read=file=>readFileSync(join(__dirname,'../..',file),'utf8')
const {analyze}=require('../../drawing/local.js')
const {draw,basicDrawing}=require('../../drawing/sheet.js')
const {begin,plan}=require('../../drawing/manual.js')
const {dxf}=require('../../drawing/protect.js')
const plate=analyze(read('drawing/example.step'))
const logo=read('quotes/reduct.svg').match(/ d="([^"]+)"/)[1]
const initial={copyId:'RD-0102-0304-0506',dimensions:[],holes:{},tolerances:{}}
const sheet=(spec=initial)=>draw(plate,spec,logo)
const ctx=begin(plate,sheet(),0)
const pick=(a,b,mode='aligned',id='D1')=>({id,a:'top:'+a,b:'top:'+b,mode})
const holes=pick('10:10','70:10')
const record=plan(ctx,holes).record
const tol={upper:.04,lower:-.04}
const settings={...initial,dimensions:[record],tolerances:{D1:tol}}
test('measured output uses the real projected points, its own tolerance and marked drawing path',()=>{
  const doc=sheet(settings)
  assert.equal(doc.limits.D1.min,59.96)
  assert.equal(doc.limits.D1.max,60.04)
  assert.equal(doc.manual.length,1)
  const labels=doc.pages[0].filter(o=>o.dimKey==='D1')
  assert.equal(labels.length,1)
  assert.equal(labels[0].text,'60 ±0.04')
  assert.match(dxf(doc),/60 ±0\.04/)
  assert.match(dxf(doc),/MANUAL/)
  const simple=basicDrawing(plate,settings,logo)
  assert.equal(simple.manual.length,0)
  assert.doesNotMatch(dxf(simple),/MANUAL|60 ±0\.04/)
  assert.throws(()=>begin(plate,simple,0),/설정 도면/)
})
test('projection changes preserve the right length. Repositioning does not change the measured values',()=>{
  const doc=sheet(settings)
  const moved=plan(begin(plate,doc,0,'D1'),record,-51).record
  assert.notEqual(moved.offset,record.offset)
  for(const angle of ['1','3']){
    const result=sheet({...settings,angle,dimensions:[moved]})
    assert.equal(result.manual[0].nominal,60)
    assert.equal(result.manual[0].measurement.a.view,'top')
    assert.equal(result.pages[0].find(o=>o.dimKey==='D1').text,'60 ±0.04')
  }
})
test('reject duplicate, unmeasured and zero-distance overrides, even after changing the input array',()=>{
  const doc=sheet(settings)
  assert.throws(()=>plan(begin(plate,doc,0),pick('70:10','10:10','horizontal','D2')),/이미/)
  for(const patch of [{nominal:60.01},{a:'front:0:0'},{b:'top:10:10'},{a:'top:27:32'},{page:-1},{offset:Infinity}]){
    assert.throws(()=>sheet({...settings,dimensions:[{...record,...patch}]}))
  }
  assert.throws(()=>sheet({...settings,dimensions:[]}),/개별 공차/)
})
test('repeated contracted lengths become references, not second manufacturing tolerances',()=>{
  for(const d of [pick('0:50','80:50'),pick('29:25','51:25'),pick('0:50','10:40','horizontal')]){
    const {record,layout}=plan(ctx,d)
    assert(record.reference)
    assert.match(layout.label.text,/^\([\d.]+\)$/)
    assert.throws(()=>sheet({...settings,dimensions:[record]}),/참고치수/)
  }
})
test('drawing multiple distances retains distinct measurements and IDs',()=>{
  const second=plan(begin(plate,sheet(settings),0),pick('10:10','10:40','vertical','D2')).record
  const doc=sheet({...settings,dimensions:[record,second]})
  assert.deepEqual(doc.manual.map(d=>d.nominal),[60,30])
  assert.deepEqual(doc.pages[0].filter(o=>o.layer==='MANUAL'&&o.type==='text').map(o=>o.text),['60 ±0.04','30'])
})
