// Added dimensions store model point identifiers. Recompute at every layout,
// including projection changes. Never trust a cached label as a measurement.
;(function(root){
  'use strict'
  const measure=root.ReductMeasure||require('./measure.js')
  const placement=root.ReductPlacement||require('./placement.js')
  const plane={right:[1,2,0],front:[0,2,1],top:[0,1,2]}
  const near=(a,b)=>Math.abs(a-b)<=1e-5
  function direction(m){
    if(m.mode==='horizontal'||near(m.a.v,m.b.v))return 'horizontal'
    if(m.mode==='vertical'||near(m.a.u,m.b.u))return 'vertical'
    return 'aligned'
  }
  // Distances already controlled by an overall dimension, hole diameter or
  // tabulated hole location are reference dimensions, with no second tolerance.
  function reference(model,m){
    const {a,b,nominal}=m,mode=direction(m)
    const [i,j,k]=plane[a.view]
    const axis=mode==='horizontal'?i:j
    if(mode!=='aligned'&&near(nominal,model.max[axis]-model.min[axis]))return true
    for(const f of [...model.holes,...(model.shafts||[])]){
      if(f.axis!==k)continue
      const u=f.center[i],v=f.center[j]
      if(near((a.u+b.u)/2,u)&&near((a.v+b.v)/2,v)&&near(nominal,f.diameter)&&near(Math.hypot(a.u-b.u,a.v-b.v),f.diameter))return true
      if(mode==='aligned'||!f.id.startsWith('H'))continue
      for(const [p,q] of [[a,b],[b,a]]){
        if(!near(p.u,u)||!near(p.v,v))continue
        const endpoint=axis===i?q.u:q.v
        if(near(endpoint,model.min[axis])||near(endpoint,model.max[axis]))return true
      }
    }
    return false
  }
  function begin(model,doc,index,exceptId,points){
    if(doc.basic||!doc.pages[index])throw Error('설정 도면을 먼저 확인하세요.')
    return {model,doc,index,exceptId,points:points||measure.targets(model,doc.views,doc.scale),
      space:placement.prepare(doc.pages[index],exceptId,doc.views)}
  }
  function plan(ctx,d,preferred){
    const {doc,points,index,exceptId,model}=ctx
    const m=measure.measure(points,d)
    for(const item of doc.manual||[]){
      if(item.id===exceptId)continue
      if(direction(item.measurement)===direction(m)&&
        ((item.a===d.a&&item.b===d.b)||(item.a===d.b&&item.b===d.a)))
        throw Error('같은 치수가 이미 있습니다. 목록에서 위치를 변경하세요.')
    }
    const ref=reference(model,m)||!!d.reference
    const tol=doc.limits[d.id]
    if(ref&&tol)throw Error('참고치수에는 공차를 지정할 수 없습니다.')
    const caption=ref?'('+m.nominal+')':m.nominal+(tol?' '+tol.text:'')
    const layout=placement.place(ctx.space,m,preferred,caption)
    const record={id:d.id,a:d.a,b:d.b,mode:m.mode,offset:layout.offset,page:index,nominal:m.nominal,reference:ref}
    for(const o of layout.items){
      o.manualId=d.id
      if(o.type==='text')o.dimKey=d.id
    }
    return {record,layout,measurement:m}
  }
  function compose(model,spec,doc){
    doc.manual=[]
    if(!spec.dimensions?.length||doc.basic)return doc
    const points=measure.targets(model,doc.views,doc.scale)
    const ids=new Set()
    for(const d of spec.dimensions){
      if(!/^D[1-9]\d*$/.test(d.id)||ids.has(d.id)||!Number.isSafeInteger(d.page)||d.page<0||!Number.isFinite(d.offset))
        throw Error('추가한 치수의 ID 또는 위치를 확인하세요.')
      ids.add(d.id)
      const index=Math.min(doc.pages.length-1,d.page)
      const ctx=begin(model,doc,index,null,points)
      const {record,layout,measurement}=plan(ctx,d,d.offset)
      if(record.nominal!==d.nominal)throw Error(d.id+' 치수가 현재 모델과 일치하지 않습니다.')
      doc.pages[index].push(...layout.items)
      doc.manual.push({...record,measurement})
    }
    return doc
  }
  const api=Object.freeze({begin,plan,compose})
  if(typeof module==='object'&&module.exports)module.exports=api
  else root.ReductManual=api
})(globalThis)
