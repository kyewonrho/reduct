'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const vm=require('node:vm')
const projection=require('../../drawing/measure.js')
const {prepare,place}=require('../../drawing/placement.js')
const {draw,distance}=require('../../drawing/sheet.js')
const {analyze}=require('../../drawing/local.js')
const read=name=>readFileSync(join(__dirname,'../..',name),'utf8')
const plate=analyze(read('drawing/example.step'))
const logo=read('quotes/reduct.svg').match(/ d="([^"]+)"/)[1]
const sheet=draw(plate,{holes:{},datums:[]},logo)
const views=sheet.views||[{x:126,y:125,w:50,h:12},{x:26,y:125,w:80,h:12},{x:26,y:48,w:80,h:50}]
const page=sheet.pages[0],points=projection.targets(plate,views,sheet.scale)
const request=(a,b,mode='horizontal')=>projection.measure(points,{a:'top:'+a,b:'top:'+b,mode})
const centers=request('10:10','70:10')
const clear=prepare(page,null,views)
const line=(layer,points)=>({type:'line',layer,width:.18,points})

test('browser script and reusable context provide a stable exact offset for free space',()=>{
  const root={ReductMeasure:projection,ReductExport:require('../../drawing/export.js')}
  vm.runInNewContext(read('drawing/placement.js'),root)
  const api=root.ReductPlacement
  const ctx=api.prepare(page,null,views)
  for(const d of [15.7,18.25,21.4,15.7]){
    const q=api.place(ctx,centers,d,'60 ±0.1')
    assert.equal(q.offset,d)
    assert.equal(q.label.text,'60 ±0.1')
    assert.equal(q.start[1],centers.a.y+d)
  }
  assert.throws(()=>place(clear,centers,NaN),/치수선 위치/)
})
test('real STEP pairs use horizontal, vertical, aligned and tangent picks without leader overlaps',()=>{
  const measurements=[
    centers,request('10:40','70:40'),request('10:10','10:40','vertical'),
    request('10:10','70:40','aligned'),request('0:50','80:50'),
    request('29:25','51:25'),request('40:14','40:36','vertical')
  ]
  const strokes=page.filter(o=>o.type==='line'&&['DATUM','LEADER'].includes(o.layer))
  for(const m of measurements){
    const q=place(clear,m)
    assert(q.items.every(o=>o.layer==='MANUAL'))
    for(const [a,b] of q.segments){
      for(const [x,y] of [a,b])assert(x>=8&&x<=187&&y>=8&&y<=177)
      for(const {points} of strokes)for(let j=1;j<points.length;j++)
        assert(distance(a,b,points[j-1],points[j])>.2)
    }
  }
  assert(place(clear,centers).start[1]>views[2].y+views[2].h)
  assert(place(clear,measurements[1]).start[1]<views[2].y)
  assert(place(clear,measurements[2]).start[0]<views[2].x)
})
test('close to the chosen offset, avoid leader, profile, datum and rotated text on either side of the line',()=>{
  const preferred=15
  const baseline=centers.a.y+preferred
  const crossing=[[65,baseline-1],[65,baseline+1]]
  for(const layer of ['VISIBLE','HIDDEN','DATUM','LEADER','DIMENSION','MANUAL']){
    const q=place(prepare([...page,line(layer,crossing)],undefined,views),centers,preferred)
    assert.notEqual(q.offset,preferred,layer)
  }
  const caption={type:'text',layer:'DATUM',size:3,x:66,y:baseline+3,text:'A',angle:-90}
  const q=place(prepare([caption]),centers,preferred)
  assert.notEqual(q.offset,preferred)
  const watermark={...caption,layer:'REDUCT_WATERMARK'}
  assert.equal(place(prepare([watermark]),centers,preferred).offset,preferred)
})
test('moving a dimension excludes only its own primitives, and geometry cannot force an unsafe fallback',()=>{
  const first=place(clear,centers,17)
  const existing=first.items.map(o=>({...o,manualId:'D1'}))
  const drawing=[...page,...existing]
  assert.equal(place(prepare(drawing,'D1',views),centers,17).offset,17)
  assert.notEqual(place(prepare(drawing,'D2',views),centers,17).offset,17)
  const blocked=prepare([line('LEADER',[[52,8],[52,177]])])
  assert.throws(()=>place(blocked,centers,17),/배치할 공간/)
})
