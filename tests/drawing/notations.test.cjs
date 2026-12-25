'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const {draw,basicDrawing}=require('../../drawing/sheet.js')
const {catalog,envelope}=require('../../drawing/tolerance.js')
const {analyze}=require('../../drawing/local.js')
const {dxf}=require('../../drawing/protect.js')
const read=name=>readFileSync(join(__dirname,'../..',name),'utf8')
const logo=read('quotes/reduct.svg').match(/ d="([^"]+)"/)[1]
const plate=analyze(read('drawing/example.step'))
const text=doc=>doc.pages.flat().filter(o=>o.type==='text').map(o=>o.text)
const sym={upper:.05,lower:-.05},high={upper:.03,lower:0}
const thread={major:20,pitch:1.5,side:'+',length:10,grade:'6g',left:true}
const settings={holes:{},general:'±0.2',copyId:'RD-1234-ABCD-5678'}
test('specific deviations remain tied to the measured labels and general is a single default note',()=>{
  const spec={...settings,holes:{H3:{fit:'H7',shaft:'g6'}},
    tolerances:{X:sym,'H1.X':high,'H2.diameter':sym,'H1.Y':sym}}
  const doc=draw(plate,spec,logo)
  assert.deepEqual(doc.issues,[])
  assert.equal(doc.limits.X.min,79.95)
  assert.equal(doc.limits['H1.X'].max,10.03)
  assert.equal(doc.limits['H3.diameter'],undefined)
  const labels=k=>doc.pages[0].filter(o=>o.dimKey===k).map(o=>o.text)
  assert.deepEqual(labels('X'),['80','±0.05'])
  assert.deepEqual(labels('H1.X'),['10','+0.03','0'])
  assert.deepEqual(labels('H1.Y'),['10 ±0.05'])
  assert.deepEqual(labels('H2.diameter'),['Ø6','±0.05'])
  assert.deepEqual(labels('H3.diameter'),['Ø22 H7','+0.021 / 0.000'])
  assert.equal(text(doc).filter(s=>s.includes('±0.2')).length,1)
  assert.match(dxf(doc),/미지시 일반공차/)
  const plain=basicDrawing(plate,spec,logo)
  assert.doesNotMatch(text(plain).join(' '),/±0\.2|H7|±0\.05/)
  assert.equal(plain.copyId,settings.copyId)
  assert.throws(()=>draw(plate,{...spec,tolerances:{'H3.diameter':sym}},logo),/끼워맞춤/)
})
test('blind hole and effective tap depth carry independent individual tolerances',()=>{
  const part=structuredClone(plate)
  Object.assign(part.holes[0],{through:false,entry:1,depth:10})
  const doc=draw(part,{...settings,holes:{H1:{role:'탭',major:7,pitch:1,threadDepth:6,threadCheck:true}},
    tolerances:{'H1.depth':sym,'H1.threadDepth':high}},logo)
  assert.ok(text(doc).some(t=>t.includes('10 ±0.05')))
  assert.ok(text(doc).includes('T 6 +0.03 / 0'))
  assert.equal(doc.limits['H1.threadDepth'].max,6.03)
})
const elevation={visible:[[[-15,0],[15,0],[15,12],[10,12],[10,30],[6,30],[6,46],[-6,46],[-6,30],[-10,30],[-10,12],[-15,12],[-15,0]]],hidden:[]}
const top={visible:[15,10,6].map(r=>Array.from({length:33},(_,j)=>[r*Math.cos(j*Math.PI/16),r*Math.sin(j*Math.PI/16)])),hidden:[]}
const part={min:[-15,-15,0],max:[15,15,46],faces:[],holes:[],views:{front:elevation,right:elevation,top,iso:elevation},
  shafts:[[30,12,6],[20,18,21],[12,16,38]].map(([diameter,depth,z],i)=>({id:'S'+(i+1),axis:2,center:[0,0,z],diameter,depth}))}
test('coaxial stepped shaft has one envelope OD, a visible segment leader and correct thread end',()=>{
  const spec={...settings,threads:{S2:thread},tolerances:{'S2.depth':high,Z:sym}}
  assert.equal(envelope(part).id,'S1')
  const keys=catalog(part,spec).map(t=>t.key)
  assert(!keys.includes('X')&&!keys.includes('Y')&&keys.includes('Z'))
  const shifted=structuredClone(part)
  shifted.shafts[2].center[0]=1
  assert.equal(envelope(shifted),undefined)
  for(const angle of ['1','3']){
    const doc=draw(part,{...spec,angle},logo)
    assert.equal(doc.pages.length,1)
    assert.equal(doc.routes[0][0].id,'S2')
    const out=dxf(doc)
    for(const label of ['M20×1.5-6g-LH','Z+ 끝에서','L 10','Ø30','18 +0.03 / 0','12  ~  30'])
      assert(out.includes(label),label)
    assert.doesNotMatch(dxf(basicDrawing(part,spec,logo)),/M20×|±0\.05/)
  }
  assert.throws(()=>draw(part,{...spec,threads:{S2:{...thread,length:17.99}},tolerances:{'S2.depth':sym}},logo),/최소 길이/)
})
test('a single cylinder uses the external thread indication on its OD and retains axial tolerance',()=>{
  const simple={...part,min:[-10,-10,12],max:[10,10,30],round:part.shafts[1],shafts:[part.shafts[1]]}
  const doc=draw(simple,{...settings,threads:{S2:thread},tolerances:{Z:sym}},logo)
  assert.deepEqual(doc.pages[0].filter(o=>o.dimKey==='OD').map(o=>o.text),['M20×1.5-6g-LH','L 10  /  Z+ 끝에서'])
  assert.equal(doc.limits.Z.min,17.95)
  assert.throws(()=>draw(simple,{...settings,outerFit:'h6',threads:{S2:thread}},logo),/끼워맞춤/)
})
