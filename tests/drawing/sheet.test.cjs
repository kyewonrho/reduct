'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const root=join(__dirname,'../..')
const {analyze}=require('../../drawing/local.js')
const {draw,distance}=require('../../drawing/sheet.js')
const {svg,pdf,dxf}=require('../../drawing/export.js')
const part=analyze(readFileSync(join(root,'drawing/example.step'),'utf8'))
const logo=readFileSync(join(root,'quotes/reduct.svg'),'utf8').match(/ d="([^"]+)"/)[1]
const spec={name:'도면 검토',holes:{H3:{position:'0.05',fit:'H7',shaft:'g6'}},datums:['F5','F1','F3']}
const run=(params={},model=part)=>draw(model,{...spec,...params},logo)
function verify(sheet) {
  assert.deepEqual(sheet.issues,[])
  for (const page of sheet.pages) {
    const lines=page.filter(o=>o.type==='line'&&!o.fill&&['LEADER','DIMENSION','DATUM'].includes(o.layer))
    for(const [i,a] of lines.entries()){
      for(const b of lines.slice(0,i)){
        if(a.layer===b.layer&&a.layer!=='LEADER')continue
        for(let j=1;j<a.points.length;j++)
          for(let k=1;k<b.points.length;k++)
            assert(distance(a.points[j-1],a.points[j],b.points[k-1],b.points[k])>.18,JSON.stringify([a,b]))
      }
    }
    for(const o of page){
      if(o.type==='line')for(const [x,y] of o.points){
        assert(x>=0&&x<=297&&y>=0&&y<=210,'outside '+JSON.stringify(o))
      }
    }
  }
}
test('3-2-1 orthogonal contact references and feature controls, all datum directions',()=>{
  for(const angle of ['1','3'])for(const a of ['F5','F6'])for(const b of ['F1','F2'])for(const c of ['F3','F4']){
    const doc=run({angle,datums:[a,b,c]})
    verify(doc)
    assert.deepEqual(doc.holes[0].coord,[b==='F1'?10:70,c==='F3'?10:40])
    const p=doc.pages[0]
    assert.equal(p.filter(x=>x.layer==='BASIC').length,2)
    assert.deepEqual(p.filter(x=>x.layer==='POSITION'&&x.type==='text').map(o=>o.text),['Ø0.05','A','B','C'])
    assert(p.some(x=>x.text==='+0.021 / 0.000'))
  }
})
test('parallel, missing and wrong primary references do not produce a position callout',()=>{
  for(const datums of [[],['F5','F6'],['F5','F1'],['F1','F3','F5'],['F5','F1','bad']])
    assert.throws(()=>run({datums}))
  assert(!run({datums:[],holes:{}}).pages[0].some(x=>['BASIC','POSITION','DATUM'].includes(x.layer)))
})
test('no silent impossible tap depths, invented bearing fits, or out-of-range diameters',()=>{
  const tap={role:'탭',major:'7',pitch:'1',threadCheck:true,threadDepth:'11',threadSide:'+'}
  const calc=cfg=>run({holes:{H1:cfg}})
  for(const h of [{...tap,threadDepth:13},{...tap,threadCheck:false},{...tap,fit:'H7'},
    {role:'베어링',part:'A',fit:'K7',shaft:'h6'},{role:'베어링'},{fit:'Q9'},{position:-1}])
    assert.throws(()=>calc(h))
  assert.equal(calc(tap).holes[0].callout,'M7×1')
})
test('stacked segments split onto distinct sheets without losing a row',()=>{
  const stacked={...part,holes:part.holes.concat({...part.holes[2],id:'H6',through:null,diameter:10},
    {...part.holes[2],id:'H7',through:null,diameter:17})}
  const doc=run({},stacked)
  verify(doc)
  assert.equal(doc.pages.length,3)
  assert.equal(new Set(doc.groups.flat()).size,7)
  for(const page of doc.pages){
    assert(svg(page).includes('무단 사용 및 배포 금지'))
    assert(page.some(o=>o.layer==='LOGO'&&o.fill))
  }
  assert(pdf(doc.pages).length>3000)
  assert(dxf(doc.pages).includes('REDUCT_WATERMARK'))
})
test('label escapes and missing branding block',()=>{
  assert(svg(run({name:'<svg onload="test">' }).pages[0]).includes('&lt;svg'))
  assert.throws(()=>draw(part,spec,''))
})
test('diameter-class annotation on an exterior shaft is separate from bore tolerance',()=>{
  const cylinder={...part,round:{axis:2,diameter:80,center:[40,25,6]}}
  const doc=run({outerFit:'h6',datums:[],holes:{}},cylinder)
  const labels=doc.pages[0].filter(p=>p.type==='text'&&p.layer==='DIMENSION').map(p=>p.text)
  assert(labels.includes('Ø80 h6'))
  assert(labels.includes('0.000 / -0.019'))
  assert(!doc.holes[0].callout.includes('h6'))
})
test('thin parts keep the height outside both elevations and the hole schedule',()=>{
  function elevation(w,h){
    return {visible:[[[0,0],[w,0],[w,h],[0,h],[0,0]]],hidden:[]}
  }
  for(const angle of ['1','3'])for(const [w,d,h] of [[125,9,64],[130,4,60],[250,18,128]]) {
    const block={min:[0,0,0],max:[w,d,h],holes:[],faces:[],views:{
      top:elevation(w,d),front:elevation(w,h),right:elevation(d,h),
      iso:{visible:[[[0,0],[w,d],[w,d+h],[0,h],[0,0]]],hidden:[]}
    }}
    const doc=run({angle,datums:[],holes:{}},block)
    verify(doc)
    assert.equal(doc.scale,w===250 ? .5 : 1)
    const page=doc.pages[0]
    const z=page.find(o=>o.layer==='DIMENSION'&&o.type==='text'&&o.angle===-90)
    assert.equal(z.text,String(h))
    const minX=Math.min(...page.filter(o=>o.layer==='VISIBLE').flatMap(o=>o.points.map(p=>p[0])))
    assert(z.x-z.size/2>6 && z.x+z.size/2<minX)
    for(const o of page.filter(o=>o.layer==='DIMENSION'&&o.type==='line'))
      assert(o.points.every(([x])=>x>6&&x<190))
  }
})
