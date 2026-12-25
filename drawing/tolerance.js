// Individually entered deviations in mm. General tolerance notes remain
// separate drawing instructions and never supply numeric values here.
;(function (root) {
  'use strict'
  const axes='XYZ', units=100000
  const round=n=>+Number(n).toFixed(5)
  const signed=n=>(n>0?'+':'')+n

  // Keep the same five decimal places that are displayed on the drawing.
  // Reject truncated numbers, exponent strings and partially typed values.
  function ticks(value,field){
    if(typeof value==='string'||typeof value==='number'){
      const s=String(value).trim().replace(/^−/,'-').replace(',','.')
      if(/^[+-]?(?:\d+(?:\.\d{1,5})?|\.\d{1,5})$/.test(s)){
        const [whole,frac='']=s.replace(/^[+-]/,'').split('.')
        const n=(+whole*units+Number(frac.padEnd(5,'0')))*(s[0]==='-'?-1:1)
        if(Number.isSafeInteger(n)&&n/units===Number(s))return n||0
      }
    }
    throw Error(field+'에 소수점 이하 다섯 자리 이내의 숫자를 입력하세요.')
  }
  function read(upper,lower){
    const hi=ticks(upper,'상한 편차'),lo=ticks(lower,'하한 편차')
    if(hi<=lo)throw Error('상한 편차는 하한 편차보다 커야 합니다.')
    return {upper:hi/units,lower:lo/units}
  }

  // A continuous stack of coaxial cylindrical walls with one unique largest
  // diameter has a single OD, not two independently toleranced bounding spans.
  function envelope(model){
    const shafts=model.shafts
    if(model.round||!shafts||shafts.length<2)return
    const {axis,center}=shafts[0]
    if(![0,1,2].includes(axis)||!center)return
    const near=(a,b)=>Math.abs(a-b)<1e-5
    const largest=shafts.reduce((a,b)=>a.diameter>b.diameter?a:b)
    if(shafts.filter(s=>near(s.diameter,largest.diameter)).length!==1)return
    let end=model.min[axis]
    for(const s of [...shafts].sort((a,b)=>a.center[axis]-b.center[axis])){
      if(s.axis!==axis||!near(s.center[axis]-s.depth/2,end))return
      for(let i=0;i<3;i++)if(i!==axis&&(!near(s.center[i],center[i])||
        !near(center[i]-largest.diameter/2,model.min[i])||!near(center[i]+largest.diameter/2,model.max[i])))return
      end=s.center[axis]+s.depth/2
    }
    if(near(end,model.max[axis]))return largest
  }
  function catalog(model,spec={}){
    const list=[],refs=[]
    const add=(key,label,value,kind,blocked='')=>{
      const nominal=round(value)
      if(!Number.isFinite(nominal))throw Error(label+'의 기준 치수를 확인하세요.')
      list.push({key,label,nominal,blocked,kind})
    }
    for(const [i,id] of (spec.datums||[]).entries()){
      const f=model.faces?.find(face=>face.id===id)
      if(!f||!Number.isFinite(f.at)||refs[f.axis])throw Error('위치 치수의 데이텀을 확인하세요.')
      refs[f.axis]={value:f.at,name:'ABC'[i]}
    }
    const cylinder=model.round||envelope(model)
    for(let k=0;k<3;k++){
      if(!cylinder||cylinder.axis===k)
        add(axes[k],axes[k]+'축 전체 길이',model.max[k]-model.min[k],'extent')
    }
    const externalThread='수나사 외경은 나사 규격과 등급으로 지정합니다.'
    const shaftFit='외경에 축 끼워맞춤 등급이 지정되어 있습니다.'
    if(model.round){
      const threaded=spec.threads?.S1||spec.threads?.[model.shafts?.[0]?.id]
      add('OD','외경',model.round.diameter,'outer',threaded?externalThread:spec.outerFit?shaftFit:'')
    }else for(const shaft of model.shafts||[]){
      const id=shaft.id
      add(id+'.diameter',id+' 외경',shaft.diameter,'shaftDiameter',
        spec.threads?.[id]?externalThread:spec.shaftFits?.[id]?shaftFit:'')
      add(id+'.depth',id+' 축 구간 길이',shaft.depth,'shaftDepth')
    }
    for(const h of model.holes){
      const c=spec.holes?.[h.id]||{},tap=c.role==='탭'
      const hole=(key,label,n,kind,reason)=>add(h.id+'.'+key,h.id+' '+label,n,kind,reason)
      hole('diameter','구멍 지름',h.diameter,'diameter',
        tap?'탭 지름은 나사 규격과 등급으로 지정합니다.':
        c.fit||c.shaft?'구멍에 끼워맞춤 등급이 지정되어 있습니다.':'')
      for(let k=0;k<3;k++){
        if(k===h.axis)continue
        const ref=refs[k],from=ref?ref.name+' 기준':axes[k]+' 최솟값 기준'
        const dist=Math.abs(h.center[k]-(ref?ref.value:model.min[k]))
        hole(axes[k],axes[k]+' 위치 ('+from+')',dist,'coordinate',
          c.position!==undefined&&c.position!==''?'위치도에 사용한 이론정확치수에는 개별 공차를 지정할 수 없습니다.':'')
      }
      if(h.through===false)hole('depth','막힌 홀 깊이',h.depth,'depth')
      // A full through thread has no independent effective depth dimension.
      const thread=+c.threadDepth
      if(tap&&c.threadCheck===true&&typeof h.through==='boolean'&&thread>0&&thread<round(h.depth)&&round(thread)===thread)
        hole('threadDepth','유효 나사 깊이',thread,'threadDepth')
    }
    for(const d of spec.dimensions||[]){
      const mode={horizontal:'수평',vertical:'수직',aligned:'두 점 거리'}[d.mode]
      if(!mode||!/^D[1-9]\d*$/.test(d.id)||!(d.nominal>0))throw Error('추가한 치수를 확인하세요.')
      add(d.id,d.id+' '+mode,d.nominal,'manual',d.reference?'참고치수에는 개별공차를 지정할 수 없습니다.':'')
    }
    return list
  }

  function checkDepths(model,items,result){
    for(const h of model.holes){
      const depth=h.id+'.depth',thread=h.id+'.threadDepth',axis=axes[h.axis]
      const bore=round(h.depth)
      const extent=round(model.max[h.axis]-model.min[h.axis])
      const stock=result[axis]?.min??extent
      if(h.through===false&&(result[depth]||result[axis])&&(result[depth]?.max??bore)>=stock)
        throw Error(h.id+' 막힌 홀의 최대 깊이는 '+axis+'축 최소 길이보다 작아야 합니다.')
      if(!items.has(thread))continue
      const maxThread=result[thread]?.max??items.get(thread).nominal
      const minBore=h.through?Math.min(bore,stock):(result[depth]?.min??bore)
      if(maxThread>=minBore)
        throw Error(h.id+' 유효 나사 최대 깊이는 구멍 최소 길이 '+minBore+' mm보다 작아야 합니다.')
    }
  }
  function resolve(model,spec={}){
    const entries=spec.tolerances
    if(entries===undefined)return {}
    if(!entries||typeof entries!=='object'||Array.isArray(entries))throw Error('치수별 공차 목록을 확인하세요.')
    const result={},items=new Map(catalog(model,spec).map(item=>[item.key,item]))
    for(const [key,entry] of Object.entries(entries)){
      const item=items.get(key)
      if(!item)throw Error(key+' 치수가 현재 도면에 없습니다. 개별 공차를 확인하세요.')
      if(item.blocked)throw Error(item.label+'에 개별 공차를 적용할 수 없습니다. '+item.blocked)
      let upper,lower
      try{({upper,lower}=read(entry?.upper,entry?.lower))}
      catch(e){throw Error(item.label+' 공차를 확인하세요. '+e.message)}
      const nominal=ticks(item.nominal,'기준 치수')
      const lo=nominal+ticks(lower,'하한 편차'),hi=nominal+ticks(upper,'상한 편차')
      if(!Number.isSafeInteger(lo)||!Number.isSafeInteger(hi))throw Error(item.label+'의 허용 한계치가 계산 범위를 벗어납니다.')
      if(lo<=0)throw Error(item.label+'의 최소 허용 치수는 0보다 커야 합니다.')
      const text=upper===-lower?'±'+upper:signed(upper)+' / '+signed(lower)
      result[key]={upper,lower,min:lo/units,max:hi/units,text}
    }
    checkDepths(model,items,result)
    return result
  }
  const api=Object.freeze({catalog,read,resolve,envelope})
  if(typeof module==='object'&&module.exports)module.exports=api
  else root.ReductTolerance=api
})(typeof window==='undefined'?globalThis:window)
