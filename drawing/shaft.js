// External, single-start metric thread callouts supplied by the designer.
// No pitch lookup, class limits, thread synthesis or standards approval.
;(function(root){
  'use strict'
  const grades=['','6g','6h','6f','6e','4h']
  const record=x=>x!==null && typeof x==='object' && !Array.isArray(x)
  const has=(o,key)=>record(o) && Object.prototype.hasOwnProperty.call(o,key)
  const units=100000
  const mm=n=>n/units
  // Compare in the same 0.00001 mm increments as the dimension labels.
  function ticks(v,cad=false) {
    if(typeof v==='string' && !cad) {
      v=v.trim().replace(',','.')
      if(!/^(?:\d+(?:\.\d{1,5})?|\.\d{1,5})$/.test(v))return 0
      v=Number(v)
    }
    if(!Number.isFinite(v) || v<=0)return 0
    const n=Math.round(+v.toFixed(5)*units)
    return Number.isSafeInteger(n) && (cad || mm(n)===v) ? n : 0
  }

  function state(shaft,cfg) {
    const fail=error=>({error,callout:'',full:false,side:'',length:0,warning:''})
    if(!record(shaft))return fail('수나사를 적용할 원통 구간을 선택하세요.')
    const diameter=ticks(shaft.diameter,true),depth=ticks(shaft.depth,true)
    if(!diameter || !depth)return fail('CAD에서 원통의 외경과 구간 길이를 확인할 수 없습니다.')
    if(!record(cfg))return fail('수나사 규격을 입력하세요.')
    const major=ticks(cfg.major),pitch=ticks(cfg.pitch),length=ticks(cfg.length)
    if(!major)return fail('M 호칭 지름을 양수로 입력하세요. 소수점 이하는 다섯 자리까지 가능합니다.')
    if(!pitch || pitch>=major || pitch>=diameter)return fail('피치를 입력하세요. 피치는 0보다 크고 호칭 지름과 CAD 외경보다 작아야 합니다.')
    if(!length)return fail('유효 나사 길이를 mm 단위의 양수로 입력하세요.')
    if(length>depth)return fail('유효 나사 길이가 원통 구간 길이 '+mm(depth)+' mm를 초과합니다.')
    const full=length===depth
    const side=cfg.side??'',grade=cfg.grade??''
    if(side!=='+' && side!=='-' && (!full || side!==''))return fail('수나사를 시작할 원통 끝면을 + 또는 − 방향으로 선택하세요.')
    if(!grades.includes(grade))return fail('지원하는 수나사 공차 등급을 선택하세요. 암나사 등급은 사용할 수 없습니다.')
    if(cfg.left!==undefined && typeof cfg.left!=='boolean')return fail('나사 방향을 확인하세요.')
    const delta=Math.abs(major-diameter)
    // Scope of the app's CAD representation only. Never infer allowable
    // manufacturing deviations from the pitch or the modeled outside diameter.
    if(delta>=pitch)return fail('CAD 외경과 호칭 지름이 한 피치 이상 차이 나면 이 도구에서 지정할 수 없습니다. 원통 구간과 규격을 확인하세요.')
    const warning=delta?'CAD 외경 Ø'+mm(diameter)+'와 호칭 M'+mm(major)+'이 다릅니다. 수동 지시이며 실제 외경의 허용 여부와 가공 여유는 별도로 검토하세요.':''
    const error=delta && cfg.confirmed!==true?'CAD 외경과 다른 수나사 호칭을 검토한 후 직접 확인하세요.':''
    const callout='M'+mm(major)+'×'+mm(pitch)+(grade?'-'+grade:'')+(cfg.left?'-LH':'')
    return {error,callout,full,side:full?'':side,length:mm(length),warning}
  }

  function resolve(model,spec={}) {
    const entries=spec.threads
    if(entries===undefined)return {}
    if(!record(entries))throw Error('수나사 설정 목록을 확인하세요.')
    const shafts=Array.isArray(model?.shafts)?model.shafts:[]
    const round=model?.round
    let candidates=shafts
    if(!shafts.length && round){
      const k=round.axis
      candidates=[{...round,id:round.id||'S1',depth:round.depth??(model.max?.[k]-model.min?.[k])}]
    }
    const result={}
    for(const [id,cfg] of Object.entries(entries)){
      const found=candidates.filter(s=>s?.id===id)
      if(!/^S[1-9]\d*$/.test(id) || found.length!==1)throw Error('수나사를 적용할 원통 구간을 확인하세요. '+id)
      if((round && spec.outerFit) || spec.shaftFits?.[id])throw Error(id+' 수나사와 평활 축 끼워맞춤 등급을 같은 외경에 동시에 적용할 수 없습니다.')
      if(has(spec.tolerances,id+'.diameter') || ((round || id==='S1') && has(spec.tolerances,'OD')))
        throw Error(id+' 수나사와 외경의 개별 치수공차를 동시에 적용할 수 없습니다.')
      const item=state(found[0],cfg)
      if(item.error)throw Error(id+' '+item.error)
      result[id]=item
    }
    return result
  }

  const api=Object.freeze({state,resolve})
  if(typeof module==='object' && module.exports)module.exports=api
  else root.ReductShaft=api
})(typeof window==='undefined'?globalThis:window)
