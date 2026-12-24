'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const {analyze}=require('../../drawing/local.js')
const {draw,tapState,tapChoices}=require('../../drawing/sheet.js')
const {svg,dxf}=require('../../drawing/export.js')
const root=join(__dirname,'../..')
const model=analyze(readFileSync(join(root,'drawing/example.step'),'utf8'))
const logo=readFileSync(join(root,'quotes/reduct.svg'),'utf8').match(/ d="([^"]+)"/)[1]
const h3=model.holes.find(h=>h.id==='H3')
const tap={role:'탭',major:24,pitch:2,threadDepth:12,threadCheck:true,grade:'6H'}
function sheet(cfg,options) {
  return draw(model,{name:'Plate',holes:{H3:{position:'0.05',...cfg}},datums:['F5','F1','F3']},logo,options)
}
const row=doc=>doc.holes.find(h=>h.id==='H3')

test('H3 Ø22 has both nominal and drill interpretations without changing STEP geometry',()=>{
  const choices=tapChoices(h3)
  assert(choices.some(c=>c.major===24 && c.pitch===2 && c.drill===22))
  assert(choices.some(c=>c.major===22 && c.pitch===2.5 && c.drill===19.5))
  const nominal={...tap,major:'22',pitch:'2.5',threadDepth:'12'}
  assert.equal(tapState(h3,nominal).error,'')
  assert.equal(row(sheet(nominal)).callout,'M22×2.5-6H')
  assert.equal(h3.diameter,22)
})

test('H3 tap editing reports the specific invalid field and blocks final output',()=>{
  for (const [field,value] of [
    ['major',''],['major',6],['pitch',''],['pitch',0],['pitch',24],
    ['threadDepth',''],['threadDepth',0],['threadDepth',13]
  ]){
    const cfg={...tap,[field]:value}
    const state=tapState(h3,cfg)
    assert.equal(state.field,field,JSON.stringify(cfg))
    assert(state.error)
    assert.throws(()=>sheet(cfg))
  }
  for(const extra of [{fit:'H7'},{shaft:'g6'}])assert.throws(()=>sheet({...tap,...extra}))
})

test('an incomplete tap keeps the actual drawing visible without a stale fit or thread',()=>{
  for(const cfg of [{role:'탭'},{...tap,major:6,pitch:1},{...tap,threadDepth:''}]){
    assert.throws(()=>sheet(cfg))
    const doc=sheet(cfg,{preview:true})
    assert.deepEqual(doc.pending,['H3'])
    assert.deepEqual(doc.issues,[])
    assert.equal(doc.pages.length,1)
    assert.equal(doc.holes.length,5)
    assert(doc.pages[0].some(o=>o.layer==='VISIBLE'))
    assert(doc.pages[0].some(o=>o.layer==='LEADER' && o.text==='H3'))
    assert(!doc.pages[0].some(o=>o.type==='text' && /H7|g6|M\d+×/.test(o.text)))
  }
})

test('unconfirmed but complete input previews the full M callout, only confirmation permits output',()=>{
  const unconfirmed={...tap,threadCheck:false}
  assert.throws(()=>sheet(unconfirmed))
  const doc=sheet(unconfirmed,{preview:true})
  assert.deepEqual(doc.pending,['H3'])
  assert.deepEqual(doc.issues,[])
  assert.equal(row(doc).callout,'M24×2-6H')
  const complete=sheet(tap)
  assert.equal(row(complete).callout,'M24×2-6H')
  assert.match(row(complete).note,/THRU/)
  assert.deepEqual(complete.issues,[])
  assert.deepEqual(sheet(tap,{preview:true}).pending,[])
})

test('partial thread on a through bore requires an entry side and explicit length',()=>{
  const partial={...tap,threadDepth:'8'}
  assert.equal(tapState(h3,partial).field,'threadSide')
  assert.throws(()=>sheet(partial))
  for(const threadSide of ['+','-']){
    const h=row(sheet({...partial,threadSide}))
    assert.match(h.note,/T 8/)
    assert((h.note+' '+h.depth).includes('Z'+threadSide))
  }
})

test('blind threads leave positive cylindrical clearance, using the bore entry side',()=>{
  const blind={...h3,through:false,entry:-1}
  assert.equal(tapState(blind,{...tap,threadDepth:8}).error,'')
  for(const threadDepth of [12,13]){
    const state=tapState(blind,{...tap,threadDepth})
    assert.equal(state.field,'threadDepth')
    assert(state.error)
  }
})

test('confirmed tap exports retain thread, position and entry information in SVG and DXF',()=>{
  for(const [cfg,labels] of [[tap,['THRU']],[{...tap,threadDepth:8,threadSide:'+'},['Z+','T 8']]]){
    const doc=sheet(cfg)
    for(const output of [svg(doc.pages[0]),dxf(doc.pages)]){
      for(const label of ['M24×2-6H','Ø0.05',...labels])assert(output.includes(label),label)
      assert(!output.includes('Ø22 H7'))
    }
  }
})

test('visible CAD precision is used for the full thread length, without inventing blind clearance',()=>{
  for(const depth of [12.1234567,12.1234532]){
    const cfg={...tap,threadDepth:depth.toFixed(5)}
    assert(tapState({...h3,depth},cfg).full)
    assert(tapState({...h3,depth,through:false},cfg).error)
  }
})
