'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const vm=require('node:vm')
const {catalog,read,resolve}=require('../../drawing/tolerance.js')

const plate={
  min:[-20,10,0],max:[60,60,12],
  faces:[{axis:0,at:60,id:'F2'},{axis:2,at:0,id:'F5'},{axis:1,at:60,id:'F4'}],
  holes:[
    {id:'H1',axis:2,diameter:6,center:[-10,25,6],through:true,depth:12},
    {id:'H2',axis:2,diameter:5,center:[10,45,8],through:false,depth:8},
    {id:'H3',axis:0,diameter:2.123456,center:[0,40,3],through:null,depth:5}
  ]
}
const entries=(model,spec)=>Object.fromEntries(catalog(model,spec).map(o=>[o.key,o]))
const tol={upper:.1,lower:-.1}
const tap={role:'탭',major:6,pitch:1,threadCheck:true,threadDepth:'7'}
const korean=/[가-힣]/

test('browser script and CommonJS expose the same decimal parser',()=>{
  const ctx={window:{}}
  vm.runInNewContext(readFileSync(join(__dirname,'../../drawing/tolerance.js'),'utf8'),ctx)
  assert.deepEqual({...ctx.window.ReductTolerance.read('+.05','−0,05')},read(.05,-.05))
  assert.deepEqual(read(' +.00001 ','-,00002'),{upper:.00001,lower:-.00002})
  assert.deepEqual(read('-0','-.10'),{upper:0,lower:-.1})
})
test('incomplete, nonfinite, unordered and malformed deviations are rejected',()=>{
  for(const bad of [undefined,null,NaN,Infinity,-Infinity,{},true,[],['0.02'],'',' ','+','-','.',',',
    '--0.1','1.','1,','1 2','4e-2','0x10','1,000.0','3.123456',.000001,'0.020000','0.01 mm']){
    assert.throws(()=>read(bad,'-1'),korean)
    assert.throws(()=>read('2',bad),korean)
  }
  for(const pair of [[0,0],[-.01,0],[.1,.2],['-.01','-0.01']])assert.throws(()=>read(...pair),korean)
})
test('extents and hole coordinates follow selected datums and displayed precision',()=>{
  const c=entries(plate,{})
  assert.deepEqual([c.X.nominal,c.Y.nominal,c.Z.nominal],[80,50,12])
  assert.deepEqual([c['H1.X'].nominal,c['H1.Y'].nominal],[10,15])
  assert.deepEqual([c['H3.Y'].nominal,c['H3.Z'].nominal],[30,3])
  assert.equal(c['H3.diameter'].nominal,2.12346)
  assert.equal(c['H2.depth'].nominal,8)
  for(const key of ['H1.Z','H1.depth','H3.X','H3.depth','OD'])assert(!c[key])
  for(const v of Object.values(c)){
    assert.match(v.label,korean)
    assert.equal(v.blocked,'')
    assert.equal(typeof v.nominal,'number')
  }
  const d=entries(plate,{datums:['F5','F2','F4']})
  assert.deepEqual([d['H1.X'].nominal,d['H1.Y'].nominal],[70,35])
  assert.throws(()=>catalog(plate,{datums:['missing']}),korean)
})
test('only explicit dimensions receive limits, never the general note or other holes',()=>{
  const spec={general:'±0.2',tolerances:{
    X:{upper:.05,lower:-.05},'H1.diameter':{upper:.02,lower:-.01},
    'H1.Y':{upper:0,lower:-.1},'H3.diameter':{upper:.00001,lower:0}
  }}
  const before=structuredClone({plate,spec})
  assert.deepEqual(resolve(plate,{general:spec.general}),{})
  assert.deepEqual(resolve(plate,spec),{
    X:{upper:.05,lower:-.05,min:79.95,max:80.05,text:'±0.05'},
    'H1.diameter':{upper:.02,lower:-.01,min:5.99,max:6.02,text:'+0.02 / -0.01'},
    'H1.Y':{upper:0,lower:-.1,min:14.9,max:15,text:'0 / -0.1'},
    'H3.diameter':{upper:.00001,lower:0,min:2.12346,max:2.12347,text:'+0.00001 / 0'}
  })
  assert.deepEqual({plate,spec},before)
})
test('unknown keys, invalid dimensions and conflicts with fits, threads and position are blocked',()=>{
  for(const key of ['H4.X','H1.Z','H1.depth','OD','toString','__proto__'])
    assert.throws(()=>resolve(plate,{tolerances:{[key]:tol}}),korean)
  for(const invalid of [null,[],{X:{}},{X:null},{X:{upper:'',lower:'-1'}},{'H2.diameter':{upper:0,lower:-5}}])
    assert.throws(()=>resolve(plate,{tolerances:invalid}),korean)
  const spec={datums:['F5','F2','F4'],holes:{H1:{fit:'H7',position:'0.05'},H2:tap}}
  const c=entries(plate,spec)
  for(const key of ['H1.X','H1.Y','H1.diameter','H2.diameter']){
    assert.match(c[key].blocked,korean)
    assert.throws(()=>resolve(plate,{...spec,tolerances:{[key]:tol}}),korean)
  }
  assert.equal(c['H2.X'].blocked,'')
})
test('blind hole and effective thread limits must preserve material and positive residual depth',()=>{
  const run=tolerances=>resolve(plate,{holes:{H2:tap},tolerances})
  assert.equal(run({'H2.threadDepth':tol,'H2.depth':tol})['H2.threadDepth'].max,7.1)
  for(const values of [
    {'H2.depth':{upper:4,lower:0}},{Z:{upper:0,lower:-4}},
    {'H2.depth':{upper:0,lower:-1}},{'H2.threadDepth':{upper:1,lower:0}},
    {'H2.threadDepth':{upper:.51,lower:0},'H2.depth':{upper:0,lower:-.5}}
  ])assert.throws(()=>run(values),korean)
  const unconfirmed={...tap,threadCheck:false}
  assert(!entries(plate,{holes:{H2:unconfirmed}})['H2.threadDepth'])
})
test('full through taps have no separate thread depth and partial taps respect stock minimum',()=>{
  const partial={...tap,major:7,threadDepth:11,threadSide:'+'}
  const full={...partial,threadDepth:12}
  assert(!entries(plate,{holes:{H1:full}})['H1.threadDepth'])
  assert.equal(entries(plate,{holes:{H1:partial}})['H1.threadDepth'].nominal,11)
  assert.throws(()=>resolve(plate,{holes:{H1:partial},tolerances:{
    Z:{upper:.1,lower:-.9},'H1.threadDepth':{upper:.2,lower:0}
  }}),korean)
})
test('round stock exposes one axial length and one OD even with legacy shaft IDs',()=>{
  const bar={...plate,holes:[],round:{axis:0,diameter:12},shafts:[{id:'S3',diameter:12,depth:80}]}
  const c=entries(bar,{})
  assert.deepEqual(Object.keys(c).sort(),['OD','X'])
  assert.equal(c.OD.nominal,12)
  assert.equal(resolve(bar,{tolerances:{OD:tol}}).OD.min,11.9)
  for(const spec of [{threads:{S1:{}}},{threads:{S3:{}}},{outerFit:'h6'}]){
    assert.match(entries(bar,spec).OD.blocked,korean)
    assert.throws(()=>resolve(bar,{...spec,tolerances:{OD:tol}}),korean)
  }
})
test('separate stepped shafts expose segment lengths independently of diameter locks',()=>{
  const shafts=[{id:'S1',diameter:9,depth:3},{id:'S2',diameter:8,depth:4}]
  const model={...plate,shafts}
  const spec={threads:{S1:{}},shaftFits:{S2:'g6'}}
  const c=entries(model,spec)
  assert.equal(c['S1.diameter'].kind,'shaftDiameter')
  assert.equal(c['S2.depth'].kind,'shaftDepth')
  for(const id of ['S1','S2']){
    assert.match(c[id+'.diameter'].blocked,korean)
    assert.equal(c[id+'.depth'].blocked,'')
    assert.throws(()=>resolve(model,{...spec,tolerances:{[id+'.diameter']:tol}}),korean)
  }
  assert.equal(resolve(model,{...spec,tolerances:{'S1.depth':tol}})['S1.depth'].max,3.1)
  assert.equal(resolve(model,{tolerances:{'S2.diameter':tol}})['S2.diameter'].min,7.9)
})
