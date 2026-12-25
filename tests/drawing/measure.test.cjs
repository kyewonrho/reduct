'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {join}=require('node:path')
const {readFileSync}=require('node:fs')
const vm=require('node:vm')
const {analyze}=require('../../drawing/local.js')
const exporter=require('../../drawing/export.js')
const {targets,measure,layout,offsetFor}=require('../../drawing/measure.js')
const root=join(__dirname,'../../drawing')
const plate=analyze(readFileSync(join(root,'example.step'),'utf8'))
const views=[{x:130,y:125},{x:30,y:125},{x:30,y:25}]
const firstAngle=[{x:20,y:30},{x:110,y:30},{x:110,y:70}]
const points=targets(plate,views,1)
const request=(a,b,mode='aligned')=>({a,b,mode})
const close=(value,expected)=>assert.ok(Math.abs(value-expected)<1e-7,value+' ≠ '+expected)
const get=(list,id)=>list.find(t=>t.id===id)

test('CAD corners, hidden edge endpoints and true circle centres, without tessellation points',()=>{
  const top=points.filter(t=>t.view==='top')
  assert.equal(top.filter(t=>t.kind==='center').length,5)
  assert.equal(top.filter(t=>t.kind==='vertex').length,4+5*4)
  assert.equal(points.length,new Set(points.map(t=>t.id)).size)
  assert.deepEqual(get(points,'top:40:25'),{id:'top:40:25',kind:'center',view:'top',x:70,y:50,u:40,v:25})
  assert.equal(get(points,'front:7:12').kind,'hidden')
  assert.equal(get(points,'right:50:12').kind,'vertex')
  assert(!points.some(t=>t.view==='iso'))
  assert.equal(measure(points,request('top:29:25','top:51:25','horizontal')).nominal,22)
})

test('first and third angles and scale changes affect only layout, not measurement',()=>{
  const other=targets(plate,firstAngle,.5)
  assert.deepEqual(other.map(p=>p.id),points.map(p=>p.id))
  for(const [mode,value] of [['horizontal',30],['vertical',15],['aligned',33.54102]]){
    const req=request('top:10:10','top:40:25',mode)
    const a=measure(points,req),b=measure(other,req)
    assert.equal(a.nominal,value)
    assert.equal(b.nominal,value)
    assert.notEqual(a.a.x,b.a.x)
    assert.equal(measure(other,request(req.b,req.a,mode)).nominal,value)
    const {start,end}=layout(b,4)
    close(Math.hypot(end[0]-start[0],end[1]-start[1]),(mode==='aligned'?Math.hypot(30,15):value)/2)
  }
})

test('translated bar with hidden circular rim, duplicate centre and coincident hidden endpoint',()=>{
  const circle=Array.from({length:49},(_,i)=>[3+4*Math.sin(i*Math.PI/24),14+4*Math.cos(i*Math.PI/24)])
  const center=[3,14,8],round={axis:2,diameter:8,center}
  const model={min:[-1,10,3],max:[7,18,13],round,shafts:[round],holes:[],views:{
    top:{visible:[],hidden:[circle]},
    front:{visible:[[[-1,13],[7,13],[7,3],[-1,3],[-1,13]]],hidden:[[[-1,3],[2,3]]]},
    right:{visible:[[[10,13],[18,13],[18,3],[16,3],[14,3]]],hidden:[]}
  }}
  const list=targets(model,views,2)
  assert.equal(list.filter(t=>t.kind==='center').length,1)
  assert.deepEqual(get(list,'top:3:14'),{id:'top:3:14',kind:'center',x:38,y:33,u:3,v:14,view:'top'})
  assert.equal(get(list,'top:-1:14').kind,'hidden')
  assert.equal(get(list,'front:-1:3').kind,'vertex')
  assert.equal(get(list,'right:16:3'),undefined)
  assert.equal(list.filter(t=>t.view==='top').length,5)
  model.views.top.hidden=[circle.slice(0,25)]
  const open=targets(model,views,2).filter(t=>t.view==='top')
  assert.equal(open.length,3)
  assert.equal(get(open,'top:-1:14'),undefined)
})

test('reject stale IDs, mixed views, zero spans and invalid directions',()=>{
  const a='top:10:10',b='top:70:10'
  for(const req of [request(a,a),request(a,'front:0:0'),request(a,'missing'),
    request(a,b,'vertical'),request(a,b,'distance'),request(a,'top:10:40','horizontal')])
    assert.throws(()=>measure(points,req),/[가-힣]/)
  assert.throws(()=>targets(plate,views,0),/축척/)
  const m=measure(points,request(a,b))
  assert.throws(()=>layout(m,Infinity),/위치/)
  assert.throws(()=>offsetFor(m,3,NaN),/위치/)
})

test('dimensions stay attached at either offset with upright printable labels and explicit outlines',()=>{
  for(const mode of ['horizontal','vertical','aligned']){
    for(const [a,b] of [['top:10:10','top:40:25'],['top:40:25','top:10:10']]){
      const m=measure(points,request(a,b,mode))
      for(const offset of [-40,-6,0,6,40]){
        const {items,segments,start,end,labelBox,label}=layout(m,offset,m.nominal+' ±0.02')
        close(offsetFor(m,...start),offset)
        close(offsetFor(m,...end),offset)
        assert.equal(labelBox.length,4)
        assert.equal(items.filter(o=>o.role==='arrow').length,2)
        assert(items.every(o=>o.layer==='MANUAL'))
        assert(label.angle>=-90&&label.angle<90)
        assert.equal(label.text,m.nominal+' ±0.02')
        if(mode==='vertical')assert.equal(label.angle,-90)
        if(mode==='horizontal')assert.equal(label.angle,0)
        assert(segments.every(s=>s.length===2&&s.flat().every(Number.isFinite)))
        for(const [i,p] of labelBox.entries())assert(segments.some(([a,b])=>a===p&&b===labelBox[(i+1)%4]))
        exporter.validate([items])
        assert(exporter.dxf([items]).includes(label.text))
      }
    }
  }
})

test('short dimensions put arrow bases outside the span and the label clear of a crossing witness',()=>{
  const m=measure(points,request('top:7:10','top:13:10','horizontal'))
  const out=layout(m,8)
  const [a,b]=out.items.filter(o=>o.role==='arrow')
  assert(a.points[1][0]<out.start[0])
  assert(b.points[1][0]>out.end[0])
  const diagonal=measure(points,request('top:7:10','top:10:40','horizontal'))
  const stagger=layout(diagonal,-5,'3 ±0.025')
  assert(stagger.labelBox.every(p=>p[0]>stagger.end[0]))
})

test('browser entry resolves the same IDs and geometry without CommonJS',()=>{
  const context={ReductExport:exporter}
  vm.runInNewContext(readFileSync(join(root,'measure.js'),'utf8'),context)
  const browser=context.ReductMeasure
  assert.deepEqual(Array.from(browser.targets(plate,views,1),p=>p.id),points.map(p=>p.id))
  const m=browser.measure(points,request('top:10:10','top:40:25'))
  assert.equal(m.nominal,33.54102)
  assert.equal(browser.layout(m,10).label.text,'33.54102')
})
