'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const {analyze}=require('../../drawing/local.js')
const {basicDrawing,draw}=require('../../drawing/sheet.js')
const {svg,pdf,dxf}=require('../../drawing/export.js')
const root=join(__dirname,'../..')
const part=analyze(readFileSync(join(root,'drawing/example.step'),'utf8'))
const logo=readFileSync(join(root,'quotes/reduct.svg'),'utf8').match(/ d="([^"]+)"/)[1]
const edits={
  name:'Plate',angle:'1',general:'SPEC-TEST',outerFit:'m6',datums:['F5','F1','F3'],
  holes:{
    H1:{role:'탭',major:7,pitch:1,threadDepth:12,threadCheck:true},
    H2:{role:'탭',major:'',pitch:'',threadCheck:false},
    H3:{role:'위치결정',position:'0.05',fit:'H7',shaft:'g6'},
    H4:{role:'베어링',part:''}
  }
}
const labels=page=>page.filter(o=>o.type==='text').map(o=>o.text)
function basic(model){
  const original=structuredClone(model),spec=structuredClone(edits)
  const doc=basicDrawing(model,spec,logo)
  assert.deepEqual(model,original)
  assert.deepEqual(spec,edits)
  assert.deepEqual(doc.issues,[])
  assert.deepEqual(doc.datums,[])
  assert.deepEqual(doc.pending,[])
  assert.equal(doc.angle,'3')
  for(const page of doc.pages){
    const words=labels(page)
    assert(words.includes('3rd ANGLE'))
    assert(words.some(s=>s.includes('DRAFT')))
    assert(words.some(s=>s.includes('무단 사용 및 배포 금지')))
    for(const layer of ['REDUCT_WATERMARK','LOGO','VISIBLE','ISO_VIEW'])
      assert(page.some(o=>o.layer===layer && o.type==='line'),layer)
    assert(!page.some(o=>['DATUM','POSITION','BASIC'].includes(o.layer)))
    assert.doesNotMatch(words.join('\n'),/1st ANGLE|SPEC-TEST|H7|g6|m6|Ø0\.05|M7×1|탭 미적용|탭 입력 중|베어링/)
    const dims=page.filter(o=>o.layer==='DIMENSION' && o.type==='text').map(o=>o.text)
    for(const n of ['80','50','12'])assert(dims.includes(n),'missing overall dimension '+n)
  }
  return doc
}

// Derive the three extents from the projected plate edges, independent of
// their drawing order. Sheet coordinates have a downward-positive Y axis.
function checkThirdAngle(doc){
  const boxes=doc.pages[0].filter(o=>o.layer==='VISIBLE').map(({points})=>{
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1])
    return {x:Math.min(...xs),y:Math.min(...ys),x2:Math.max(...xs),y2:Math.max(...ys)}
  })
  const view=(w,h)=>{
    const box=boxes.find(b=>Math.abs(b.x2-b.x-doc.scale*w)<1e-6 && Math.abs(b.y2-b.y-doc.scale*h)<1e-6)
    assert(box,'missing visible outline '+w+' × '+h)
    return box
  }
  const top=view(80,50),front=view(80,12),right=view(50,12)
  assert(top.y2<front.y && Math.abs(top.x-front.x)<1e-6)
  assert(right.x>front.x2 && Math.abs(right.y-front.y)<1e-6)
}

function checkExports(doc){
  const vector=svg(doc.pages[0]),cad=dxf(doc.pages),paper=Buffer.from(pdf(doc.pages)).toString('ascii')
  assert.match(vector,/<svg\b/)
  assert.match(cad,/AC1021/)
  assert.match(paper,/^%PDF-/)
  assert.match(paper,/%%EOF\s*$/)
  for(const value of ['3rd ANGLE','DRAFT','무단 사용 및 배포 금지','REDUCT_WATERMARK','ISO_VIEW']){
    assert(vector.includes(value),value)
    assert(cad.includes(value),value)
  }
  // The PDF writer encodes Western text as hexadecimal WinAnsi runs.
  assert(paper.includes(Buffer.from('3rd ANGLE').toString('hex')))
  assert(!paper.includes('/Image'))
}

test('basic drawing ignores unfinished edits and keeps measured hole details and third-angle views',()=>{
  const doc=basic(part)
  assert(!doc.outlineOnly)
  assert.equal(doc.pages.length,1)
  assert.deepEqual(doc.groups.flat().sort(),['H1','H2','H3','H4','H5'])
  assert.deepEqual(doc.holes.map(h=>h.callout),['Ø6','Ø6','Ø22','Ø6','Ø6'])
  assert(labels(doc.pages[0]).includes('Ø22'))
  checkThirdAngle(doc)
  checkExports(doc)
})

function checkFallback(model){
  const doc=basic(model)
  assert.equal(doc.outlineOnly,true)
  assert.equal(doc.pages.length,1)
  const page=doc.pages[0],words=labels(page)
  assert(words.some(s=>s.includes('홀 상세 치수 생략')))
  assert(!words.some(s=>/^HOLES\b|^H\d+$|^DIAMETER$|인식된 원형 홀 없음/.test(s)))
  assert(!page.some(o=>o.layer==='LEADER'))
  checkThirdAngle(doc)
  checkExports(doc)
  assert(dxf(doc.pages).includes('홀 상세 치수 생략'))
}
test('over 120 holes falls back to four projections and explicit omission notice',()=>{
  const holes=Array.from({length:121},(_,i)=>({...part.holes[0],id:'H'+(i+1),
    diameter:1,center:[5+i%11*7,5+Math.floor(i/11)*4,6]}))
  checkFallback({...part,holes})
})
test('unroutable leaders fall back even below the hole limit',()=>{
  // A close ring of nonintersecting bores around H1 obstructs every leader.
  const ring=Array.from({length:16},(_,i)=>{
    const a=i*Math.PI/8
    return {...part.holes[0],id:'H'+(i+6),diameter:1.6,center:[10+4.2*Math.cos(a),10+4.2*Math.sin(a),6]}
  })
  const model={...part,holes:part.holes.concat(ring)}
  assert(draw(model,{holes:{},datums:[],angle:'3'},logo).issues.some(s=>s.includes('지시선')))
  checkFallback(model)
})
test('no datum faces or bores are needed for the basic drawing',()=>{
  const model={...part,faces:[],holes:[]}
  const doc=basic(model)
  checkThirdAngle(doc)
  checkExports(doc)
  assert(!labels(doc.pages[0]).includes('DIAMETER'))
  assert(labels(doc.pages[0]).some(v=>v.includes('인식된 원형 홀 없음')))
})
