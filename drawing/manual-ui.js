// Editing overlay only. Committed dimensions go through the normal marked
// sheet renderer and are not retained as selectable linework in the DOM.
;(function(root){
  'use strict'
  const names={right:'우측면도',front:'정면도',top:'평면도'}
  const modes={aligned:'두 점 거리',horizontal:'수평',vertical:'수직'}
  const ns='http://www.w3.org/2000/svg'
  function element(parent,tag,attrs){
    const el=document.createElementNS(ns,tag)
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v)
    parent.appendChild(el)
    return el
  }
  function mount(container,model,spec,doc,index,move,actions){
    const get=id=>container.querySelector('#manual'+id)
    const entries=spec.dimensions||[],editing=entries.find(o=>o.id===move)
    const available=doc&&!doc.basic
    const id=editing?.id||'D'+(entries.reduce((n,d)=>Math.max(n,+d.id.slice(1)),0)+1)
    const context=available?ReductManual.begin(model,doc,index,move):null
    const points=context?.points||[]
    const find=key=>points.find(p=>p.id===key)
    let start=find(editing?.a),end=find(editing?.b),mode=editing?.mode||'aligned'
    let preference=editing?.offset,proposal,overlay
    const panel=document.createElement('div')
    container.replaceChildren(panel)
    panel.className='measure-panel'
    panel.innerHTML=`
      <div class="row"><h3>치수 추가</h3><button type="button" id="manualExit" class="link">완료</button></div>
      <div id="manualTools">
        <p>같은 투상도에서 모서리나 홀 중심 두 곳을 선택하세요. 값은 투상도 기준입니다.</p>
        <div class="segment measure-modes" role="group" aria-label="측정 방향">
          <button type="button" data-mode="aligned">두 점 거리</button>
          <button type="button" data-mode="horizontal">수평</button>
          <button type="button" data-mode="vertical">수직</button>
        </div>
        <div class="valueBox" aria-live="polite">
          <b id="manualResult"></b><p id="manualHint"></p>
        </div>
        <div class="row measure-legend"><span>모서리</span><span>중심</span>
          <label class="check"><input type="checkbox" id="manualHidden">숨은선 포함</label>
        </div>
        <div class="row measure-actions">
          <button type="button" id="manualApply" class="primary" disabled>치수 넣기</button>
          <button type="button" id="manualReset" class="link">다시 선택</button>
        </div>
      </div>
      <div class="rule"></div>
      <h2>추가한 치수 <small id="manualCount"></small></h2>
      <div id="manualList"></div>
      <p>추가한 치수는 ‘설정 도면 저장’에 반영합니다. 괄호 안의 값은 참고치수입니다.</p>`
    get('Exit').onclick=actions.exit
    get('Count').textContent=entries.length
    get('Tools').hidden=!available
    const list=get('List')
    if(!entries.length)list.textContent='추가한 치수가 없습니다.'
    for(const d of entries){
      const item=document.createElement('div'),line=document.createElement('b'),buttons=document.createElement('div')
      const placed=doc?.manual?.find(o=>o.id===d.id)
      line.textContent=d.id+'  ·  '+((placed?.page??d.page)+1)+'장  ·  '+modes[d.mode]+'  '+(d.reference?'('+d.nominal+')':d.nominal)+' mm'
      buttons.className='measure-links'
      for(const [key,label] of [['move','위치 변경'],['tol','공차'],['remove','삭제']]){
        if(key==='tol'&&d.reference)continue
        const button=document.createElement('button')
        button.dataset[key]=d.id
        button.textContent=label
        button.disabled=!available&&key!=='remove'
        button.onclick=()=>actions[key](d.id)
        buttons.appendChild(button)
      }
      item.append(line,buttons)
      list.appendChild(item)
    }
    if(!available){
      const error=document.createElement('p')
      error.textContent='설정 도면을 확인한 뒤 치수를 추가하세요.'
      panel.insertBefore(error,list)
      return null
    }
    const directionButtons=Array.from(panel.querySelectorAll('[data-mode]'))
    const activePoints=()=>points.filter(p=>(!start||p.view===start.view)&&(get('Hidden').checked||p.kind!=='hidden'))
    function draw(svg){
      if(svg)overlay=svg
      if(!overlay)return
      overlay.querySelector('[data-manual-overlay]')?.remove()
      const g=element(overlay,'g',{'data-manual-overlay':'true'})
      if(proposal){
        for(const item of proposal.layout.items){
          const color='#1555cf'
          if(item.type==='text'){
            element(g,'text',{transform:'translate('+item.x+' '+item.y+') rotate('+item.angle+')',
              'font-size':item.size,'text-anchor':'middle','dominant-baseline':'central',fill:color}).textContent=item.text
          }else element(g,item.fill?'polygon':'polyline',{
            points:item.points.map(p=>p.join(',')).join(' '),fill:item.fill?color:'none',stroke:color,'stroke-width':item.width+.1
          })
        }
      }
      if(!end)for(const p of activePoints()){
        const center=p.kind==='center'
        element(g,'circle',{cx:p.x,cy:p.y,r:center?1.25:1.02,stroke:'#fff','stroke-width':.26,
          fill:center?'#00816b':p.kind==='hidden'?'#66788d':'#1555cf','data-snap':p.id})
      }
      for(const p of [start,end])if(p){
        element(g,'circle',{cx:p.x,cy:p.y,r:2.1,fill:'#ffffff',stroke:'#1555cf','stroke-width':.44,'pointer-events':'none'})
        element(g,'circle',{cx:p.x,cy:p.y,r:.96,fill:'#1555cf','pointer-events':'none'})
      }
    }
    function update(message=''){
      proposal=null
      actions.pending(!!start)
      for(const b of directionButtons){
        b.setAttribute('aria-pressed',String(mode===b.dataset.mode))
        b.disabled=!!editing
      }
      get('Hidden').disabled=!!start
      get('Reset').disabled=!start
      get('Reset').textContent=editing?'이동 취소':'다시 선택'
      const hint=get('Hint'),result=get('Result')
      result.textContent=start?names[start.view]+' · 두 번째 점 선택':'첫 번째 점 선택'
      hint.textContent=start?'다른 점을 선택하면 치수선을 미리 볼 수 있습니다.':'확대하면 가까이 있는 점을 구분하기 쉽습니다.'
      if(end){
        try{
          proposal=ReductManual.plan(context,{id,a:start.id,b:end.id,mode,reference:editing?.reference},preference)
          result.textContent=id+'  ·  '+names[start.view]+'  ·  '+proposal.record.nominal+' mm'
          hint.textContent=(proposal.record.reference?'기존 치수를 참조해 괄호로 표시합니다. ':'')+'도면을 눌러 치수선 위치를 정하거나 지금 위치로 적용하세요.'
        }catch(e){result.textContent='위치 또는 방향 확인';message=e.message}
      }
      get('Apply').disabled=!proposal
      get('Apply').textContent=editing?'위치 적용':'치수 넣기'
      hint.classList.toggle('problem',!!message)
      if(message)hint.textContent=message
      draw()
    }
    function click(x,y,key,reach){
      if(start&&end){
        try{
          const m=ReductMeasure.measure(points,{a:start.id,b:end.id,mode})
          preference=ReductMeasure.offsetFor(m,x,y)
          update()
        }catch(e){update(e.message)}
        return
      }
      let p=find(key)
      if(!p){
        let best=reach
        for(const point of activePoints()){
          const d=Math.hypot(point.x-x,point.y-y)
          if(d<best){best=d;p=point}
        }
      }
      if(!p)return update('표시된 모서리나 중심점을 눌러 주세요.')
      if(!start)start=p
      else if(p.id===start.id)return update('다른 점을 선택하세요.')
      else if(p.view!==start.view)return update('한 투상도 안에서 두 점을 선택하세요.')
      else end=p
      update()
    }
    for(const b of directionButtons)b.onclick=()=>{
      mode=b.dataset.mode;preference=undefined;update()
    }
    get('Hidden').onchange=()=>draw()
    get('Reset').onclick=()=>{
      if(editing)return actions.move(null)
      start=end=preference=undefined;update()
    }
    get('Apply').onclick=()=>{
      if(!proposal)return
      try{actions.save(proposal.record)}
      catch(e){update(e.message)}
    }
    update()
    return {click,draw,reset:()=>start?get('Reset').click():actions.exit()}
  }
  root.ReductManualUI=Object.freeze({mount})
})(globalThis)
