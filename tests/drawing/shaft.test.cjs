'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {runInNewContext}=require('node:vm')
const {state,resolve}=require('../../drawing/shaft.js')
const shaft={id:'S1',axis:2,center:[0,0,14],diameter:24,depth:28}
const model={shafts:[shaft],round:{axis:2,center:shaft.center,diameter:24},min:[-12,-12,0],max:[12,12,28]}
const cfg={major:'24',pitch:'2',length:'28',grade:'6g',left:true}
const spec={threads:{S1:cfg}}

test('user-selected metric callout, browser and CommonJS',()=>{
  const expected={error:'',callout:'M24×2-6g-LH',full:true,side:'',length:28,warning:''}
  assert.deepEqual(state(shaft,cfg),expected)
  assert.deepEqual(resolve(model,spec),{S1:expected})
  const browser={window:{}}
  runInNewContext(readFileSync(require.resolve('../../drawing/shaft.js'),'utf8'),browser)
  assert.deepEqual({...browser.window.ReductShaft.state(shaft,cfg)},expected)
  assert.equal(state(shaft,{major:24,pitch:1.25,length:28}).callout,'M24×1.25')
  for(const grade of ['6g','6h','6e','6f','4h'])
    assert.equal(state(shaft,{...cfg,left:false,grade}).callout,'M24×2-'+grade)
  assert.equal(state(shaft,{...cfg,grade:''}).callout,'M24×2-LH')
})

test('partial length requires the starting end, full length uses CAD display precision',()=>{
  assert.match(state(shaft,{...cfg,length:10}).error,/끝면/)
  for(const side of ['+','-']){
    const t=state(shaft,{...cfg,length:'10,75',side})
    assert.equal(t.length,10.75)
    assert.equal(t.full,false)
    assert.equal(t.side,side)
    assert.equal(t.error,'')
  }
  assert.equal(state({...shaft,depth:28.000004},cfg).full,true)
  assert.equal(state({...shaft,depth:27.99999999},cfg).full,true)
  assert.ok(state({...shaft,depth:27.99999},cfg).error)
  assert.equal(state({...shaft,diameter:23.999999999},cfg).warning,'')
})

test('malformed dimensions, grades and invalid representations do not become labels',()=>{
  for(const field of ['pitch','major','length'])for(const x of [0,-1,'',' ',NaN,Infinity,true,null,{},'1e0','0x1','.','1.123456']){
    assert.ok(state(shaft,{...cfg,[field]:x}).error,field+' '+String(x))
  }
  for(const bad of [null,{}, {...cfg,length:28.01}, {...cfg,pitch:24}, {...cfg,pitch:25}, {...cfg,grade:'6H'},
    {...cfg,grade:'7g'}, {...cfg,left:'false'}, {...cfg,side:'X'}, {...cfg,major:22,confirmed:true}]){
    assert.ok(state(shaft,bad).error)
    assert.throws(()=>resolve(model,{threads:{S1:bad}}))
  }
  assert.ok(state(null,cfg).error)
  assert.ok(state({...shaft,depth:0},cfg).error)
  assert.ok(state({...shaft,diameter:22},{...cfg,pitch:22,confirmed:true}).error)
})

test('different measured OD requires explicit confirmation and retains its warning',()=>{
  const measured={...shaft,diameter:23.83}
  const specimen={shafts:[measured]}
  for(const confirmed of [undefined,false,1,'true']){
    const t=state(measured,{...cfg,confirmed})
    assert.ok(t.error)
    assert.match(t.warning,/23\.83/)
    assert.throws(()=>resolve(specimen,{threads:{S1:{...cfg,confirmed}}}),/확인/)
  }
  const t=resolve(specimen,{threads:{S1:{...cfg,confirmed:true}}}).S1
  assert.equal(t.callout,'M24×2-6g-LH')
  assert.ok(t.warning)
  assert.equal(t.error,'')
  for(const diameter of [22,26,50])assert.match(state({...shaft,diameter},{...cfg,confirmed:true}).error,/피치/)
})

test('one shaft per setting and no conflicting OD controls',()=>{
  assert.deepEqual(resolve(model,{}),{})
  for(const bad of [null,[],{S9:cfg},JSON.parse('{"__proto__":{}}')])
    assert.throws(()=>resolve(model,{threads:bad}))
  assert.throws(()=>resolve({shafts:[shaft,shaft]},spec))
  const band={upper:'0.1',lower:'-0.1'}
  for(const conflict of [{outerFit:'h6'},{shaftFits:{S1:'g6'}},{tolerances:{OD:band}},{tolerances:{'S1.diameter':band}}])
    assert.throws(()=>resolve(model,{...spec,...conflict}),/동시에/)
  const second={...shaft,id:'S2',diameter:12}
  const stepped={shafts:[shaft,second]}
  const partial={major:12,pitch:1.5,length:10,side:'-'}
  const two={threads:{S1:cfg,S2:partial},tolerances:{'S1.depth':band,X:band}}
  const pre=structuredClone([stepped,two])
  assert.equal(resolve(stepped,two).S2.callout,'M12×1.5')
  assert.deepEqual([stepped,two],pre)
  assert.equal(resolve(stepped,{...spec,shaftFits:{S2:'h6'}}).S1.full,true)
  assert.throws(()=>resolve(stepped,{...two,tolerances:{'S2.diameter':band}}),/S2/)
  assert.equal(resolve({...model,shafts:undefined},spec).S1.full,true)
})
