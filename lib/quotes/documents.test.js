'use strict'

const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const vm=require('node:vm')

const ctx=vm.createContext({})
for(const name of ['order','documents']){
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,'../../quotes',name+'.js'),'utf8'),ctx,{filename:name+'.js'})
}
const read=q=>JSON.parse(JSON.stringify(ctx.documentData(q)))
const old={created:1,reviewer:true,amount:500,message:'A',lead:'7일'}
const latest={created:2,reviewer:true,lines:[
  {name:'케이스',quantity:2,unitPrice:500},{name:'배송비',quantity:1,unitPrice:0}
],amount:1070,vat:100,discount:30,message:'B',lead:'3일'}
const q={id:7,title:'제작 의뢰',details:{company:'테스트',name:'담당',note:'private',quantity:7},
  replies:[old,latest,{created:3,reviewer:true,message:'추가 답변'},{created:4,reviewer:false,message:'추가 질문'}]}

test('only the last priced staff offer supplies PDF fields and totals',()=>{
  assert.equal(read({...q,replies:[q.replies[2],{reviewer:false,amount:70}]}),null)
  assert.deepEqual(read(q),{
    id:7,title:q.title,recipient:'테스트',contact:'담당',quoted:2,lead:'3일',message:'B',
    lines:[{name:'케이스',quantity:2,unitPrice:500,value:1000,tax:100},{name:'배송비',quantity:1,unitPrice:0,value:0,tax:0}],
    flat:false,supply:1000,vat:100,discount:30,total:1070
  })
  assert.equal(read({...q,replies:[{...latest,amount:1071}]}),null)
})

test('ordered forms pin timestamp and amount and never copy payment or file fields',()=>{
  const order={created:5,quoteAt:1,amount:500,certificate:'secret',card:'private',bank:'private'}
  const data=read({...q,order})
  assert.equal(data.quoted,1)
  assert.equal(data.ordered,5)
  assert.equal(data.total,500)
  assert.equal(data.lines[0].quantity,1)
  assert.equal(data.lines[0].unitPrice,500)
  assert.equal(data.vat,null)
  assert.equal(data.lines[0].tax,null)
  assert.doesNotMatch(JSON.stringify(data),/secret|private/)
  assert.equal(read({...q,order:{...order,amount:1070}}),null)
  assert.equal(read({...q,order:{...order,quoteAt:9}}),null)
})

test('VAT remains distinct from an absent or aggregate-only tax breakdown',()=>{
  const offer=r=>read({...q,replies:[{...latest,...r}]})
  const aggregate=offer({vat:99,amount:1069})
  assert.deepEqual(aggregate.lines.map(l=>l.tax),[null,null])
  assert.equal(aggregate.vat,99)
  assert.deepEqual(offer({vat:0,amount:970}).lines.map(l=>l.tax),[0,0])
  assert.equal(offer({vat:undefined,discount:undefined,amount:1000}).vat,null)
  assert.equal(read({...q,details:{name:'개인'}}).recipient,'개인')
})
