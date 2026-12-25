// The panel owns only a single draft. Committed deviations are changed via
// callbacks.apply, so editing one dimension never rewrites another one.
;(function (root) {
  'use strict'
  const signed=n=>(n>0?'+':'')+n
  function mount(container,model,spec,key,callbacks){
    const api=root.ReductTolerance
    const panel=document.createElement('div')
    panel.className='tolPanel'
    container.replaceChildren(panel)
    const get=id=>panel.querySelector('#tol'+id)
    // Static markup only. Model and user strings are assigned using DOM APIs.
    panel.innerHTML=`
      <h3>치수별 공차</h3>
      <label>대상 치수 (mm)<select id="tolTarget"></select></label>
      <div id="tolNominal" class="tolNominal"></div>
      <div id="tolControls">
        <div class="segment tolModes" role="group" aria-label="공차 입력 방식">
          <button type="button" id="tolSymmetric">± 대칭</button>
          <button type="button" id="tolLimits">상한·하한</button>
        </div>
        <label id="tolSymField">대칭 편차 ± (mm)
          <input id="tolValue" type="text" inputmode="decimal" autocomplete="off" placeholder="양수 입력">
        </label>
        <div id="tolPair" class="pair">
          <label>상한 편차 (mm)<input id="tolUpper" type="text" autocomplete="off" placeholder="부호 포함"></label>
          <label>하한 편차 (mm)<input id="tolLower" type="text" autocomplete="off" placeholder="부호 포함"></label>
        </div>
      </div>
      <div id="tolPreview" class="valueBox" hidden>
        <b id="tolText"></b>
        <dl><dt>최소 치수</dt><dd id="tolMin"></dd><dt>최대 치수</dt><dd id="tolMax"></dd></dl>
      </div>
      <p id="tolMessage" role="status" aria-live="polite"></p>
      <div class="tolActions">
        <button type="button" id="tolApply" class="primary">공차 적용</button>
        <button type="button" id="tolReset" class="link">입력 취소</button>
      </div>
      <button type="button" id="tolClear" class="link">이 치수의 공차 삭제</button>
      <div class="rule"></div>
      <label>미지시 일반공차
        <input id="tolGeneral" type="text" maxlength="42" placeholder="규격·등급 또는 공차 주기">
      </label>
      <p>개별 공차가 없는 치수에만 적용합니다. 끼워맞춤과 나사 규격, 이론정확치수는 제외합니다. 입력한 문구는 도면에 바로 표시됩니다.</p>
      <div class="rule"></div>
      <h2>적용한 개별 공차 <small id="tolCount"></small></h2>
      <div id="tolList"></div>`
    const target=get('Target'),message=get('Message'),general=get('General')
    const value=get('Value'),upper=get('Upper'),lower=get('Lower')
    const apply=get('Apply'),reset=get('Reset'),clear=get('Clear')
    const saved=spec.tolerances||{}
    const keys=Object.keys(saved)
    const tell=(text,error=false)=>{
      message.classList.toggle('tolError',error)
      message.textContent=text
    }
    general.value=spec.general||''
    general.oninput=event=>{
      event.stopPropagation()
      callbacks.general(general.value.slice(0,42))
    }
    let items
    try{items=api.catalog(model,spec)}
    catch(e){tell(e.message,true);items=[]}
    if(!items.length){
      for(const el of [target,apply,reset,clear])el.disabled=true
      get('Controls').hidden=true
      return
    }
    const byKey=new Map(items.map(item=>[item.key,item]))
    const current=byKey.get(key)||items.find(item=>!item.blocked)||items[0]
    const id=current.key,hasValue=Object.hasOwn(saved,id)
    const stored=hasValue?saved[id]:null
    const short=item=>item.label.split(' (')[0]
    for(const item of items){
      const option=document.createElement('option')
      option.setAttribute('value',item.key)
      if(item===current)option.selected=true
      option.textContent=short(item)+' · '+item.nominal+(item.blocked?' (지정 불가)':'')
      target.appendChild(option)
    }
    get('Nominal').textContent=current.label+' · '+current.nominal+' mm'
    let pending=false,symmetric=true,candidate=null
    function mark(flag){
      reset.disabled=!flag
      if(pending===flag)return
      pending=flag
      callbacks.pending(flag)
    }
    function select(k){
      if(!byKey.has(k))return
      mark(false)
      callbacks.select(k)
    }
    target.oninput=target.onchange=event=>{
      event.stopPropagation()
      if(container.contains(target)&&target.value!==id)select(target.value)
    }
    function commit(next){
      mark(false)
      try{callbacks.apply(next)}
      catch(e){tell(e.message,true);mark(true)}
    }
    function remove(k){
      const next={...saved}
      delete next[k]
      commit(next)
    }
    function refresh(){
      candidate=null
      apply.disabled=true
      get('Preview').hidden=true
      if(current.blocked){
        mark(false)
        return tell(current.blocked+(hasValue?' 기존 개별 공차를 삭제하세요.':''),hasValue)
      }
      const magnitude=value.value.trim().replace(/^±\s*/,'')
      const hi=symmetric?magnitude:upper.value.trim()
      const lo=symmetric?'-'+magnitude.replace(/^\+/,''):lower.value.trim()
      if(!hasValue&&(symmetric?!value.value.trim():!hi&&!lo)){
        mark(false)
        return tell(symmetric?'허용할 편차의 크기를 입력하세요.':'두 편차를 입력하세요. 편차가 없는 쪽은 0으로 입력하세요.')
      }
      try{
        if(symmetric&&(!hi||/^[-−]/.test(hi)))throw Error('대칭 편차는 0보다 큰 값으로 입력하세요.')
        const pair=api.read(hi,lo)
        const next={...saved,[id]:pair}
        const limits=api.resolve(model,{...spec,tolerances:next})[id]
        const changed=!stored||stored.upper!==pair.upper||stored.lower!==pair.lower
        get('Text').textContent=current.nominal+'  '+limits.text+' mm'
        get('Min').textContent=limits.min+' mm'
        get('Max').textContent=limits.max+' mm'
        get('Preview').hidden=false
        candidate=next
        apply.disabled=!changed
        mark(changed)
        tell(changed?'공차 적용을 누르면 도면에 반영됩니다.':'이 치수에 적용된 공차입니다.')
      }catch(e){
        mark(true)
        tell(e.message,true)
      }
    }
    function mode(sym){
      symmetric=sym
      get('Symmetric').setAttribute('aria-pressed',String(sym))
      get('Limits').setAttribute('aria-pressed',String(!sym))
      get('SymField').hidden=!sym
      get('Pair').hidden=sym
      refresh()
    }
    function restore(){
      const sym=!stored||stored.upper===-stored.lower
      value.value=stored&&sym?String(stored.upper):''
      upper.value=stored?signed(stored.upper):''
      lower.value=stored?signed(stored.lower):''
      mode(sym)
    }
    get('Limits').onclick=()=>{
      if(!symmetric)return
      if(candidate){
        upper.value=signed(candidate[id].upper)
        lower.value=signed(candidate[id].lower)
      }
      mode(false)
    }
    get('Symmetric').onclick=()=>{
      if(symmetric)return
      const pair=candidate?.[id]
      value.value=pair&&pair.upper===-pair.lower?String(pair.upper):''
      mode(true)
    }
    for(const el of [value,upper,lower]){
      el.disabled=!!current.blocked
      el.oninput=e=>{e.stopPropagation();refresh()}
      el.onkeydown=e=>{
        if(e.key==='Enter'&&!apply.disabled){e.preventDefault();apply.click()}
        if(e.key==='Escape'&&pending){e.stopPropagation();restore()}
      }
    }
    get('Controls').hidden=!!current.blocked
    clear.hidden=clear.disabled=!hasValue
    clear.onclick=()=>remove(id)
    reset.onclick=restore
    apply.onclick=()=>{if(candidate&&!apply.disabled)commit(candidate)}
    get('Count').textContent=String(keys.length)
    const list=get('List')
    if(!keys.length)list.textContent='아직 지정한 치수가 없습니다.'
    for(const k of keys){
      const item=byKey.get(k),button=document.createElement('button')
      const name=document.createElement('span'),text=document.createElement('b')
      button.type='button'
      button.dataset.key=k
      button.setAttribute('aria-pressed',String(k===id))
      name.textContent=item?short(item):k+' (대상 없음)'
      const pair=saved[k]
      if(!item)text.textContent='삭제'
      else if(item.blocked||!pair)text.textContent='충돌 확인'
      else text.textContent=pair.upper===-pair.lower?'±'+pair.upper:signed(pair.upper)+' / '+signed(pair.lower)
      button.append(name,text)
      button.onclick=()=>item?select(k):remove(k)
      list.appendChild(button)
    }
    restore()
  }
  root.ReductTolUI=Object.freeze({mount})
})(window)
