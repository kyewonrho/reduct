;(function(root){
  'use strict'
  function mount(container,model,spec,key,callbacks){
    const {mm}=ReductSheet
    const shafts=model.shafts||[]
    const s=shafts.find(item=>item.id===key)||shafts[0]
    if(!s){
      container.innerHTML='<h3>외부 원통 없음</h3><p>축과 평행하고 둘레가 완전한 외부 원통면에 수나사를 지정할 수 있습니다. 구멍의 암나사는 홀 속성에서 탭을 선택하세요.</p>'
      return
    }
    const saved=spec.threads[s.id],axis='XYZ'[s.axis]
    const fit=model.round?spec.outerFit:spec.shaftFits[s.id]
    const target=model.round?'OD':s.id+'.diameter'
    const tolerance=spec.tolerances[target]
    const esc=v=>String(v).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))
    const options=rows=>rows.map(([value,label])=>'<option value="'+esc(value)+'">'+esc(label)+'</option>').join('')
    const choices=shafts.map(p=>[p.id,p.id+'　Ø'+mm(p.diameter)+' × '+mm(p.depth)+' mm'])
    const start=s.center[s.axis]-s.depth/2-model.min[s.axis]
    const values=ReductSheet.tapChoices(s).filter(r=>Math.abs(r.major-s.diameter)<1e-6)
    const gradeList=[['','미지정'],...['6g','6h','6f','6e','4h'].map(x=>[x,x])]
    const field=(name,label,attrs='')=>'<label>'+label+'<input id="male'+name+'" type="text" maxlength="22" inputmode="decimal" autocomplete="off" '+attrs+'></label>'
    const get=name=>container.querySelector('#male'+name)
    container.innerHTML='<div class="row"><h3>외부 원통</h3><span class="pill">'+(saved?'수나사 적용됨':'원통 구간')+'</span></div>'+
      '<label>선택한 구간<select id="maleTarget">'+options(choices)+'</select></label>'+
      '<p>'+axis+'축 최솟값 기준 '+mm(start)+' ~ '+mm(start+s.depth)+' mm</p>'+
      '<div class="rule"></div><h2>수나사 · 미터 보통·가는 나사</h2>'+
      '<div class="pair">'+field('Major','M 호칭 지름')+field('Pitch','피치 (mm)','placeholder="직접 입력"')+'</div>'+
      (values.length?'<div class="pitchList">'+values.map(r=>'<button type="button" data-pitch="'+r.pitch+'">M'+r.major+'×'+r.pitch+'</button>').join('')+'</div>':'')+
      '<div class="pair">'+field('Length','나사 길이 (mm)')+'<label>수나사 등급<select id="maleGrade">'+options(gradeList)+'</select></label></div>'+
      '<div class="row tapOptions"><label class="check"><input type="checkbox" id="maleLeft">좌나사 (LH)</label><button id="maleFull" class="link">전체 '+mm(s.depth)+' mm</button></div>'+
      '<label id="maleEntry">가공 시작면<select id="maleSide">'+options([['','시작면 선택'],['+',axis+'+ 쪽 끝'],['-',axis+'− 쪽 끝']])+'</select></label>'+
      '<div id="maleHint" class="tapHint" aria-live="polite"></div>'+
      '<div class="tapActions"><button id="maleApply" class="primary">수나사 적용</button><button class="link" id="maleCancel">입력 취소</button></div>'+
      (saved?'<button id="maleClear" class="secondary">수나사 해제</button>':'')+
      '<p>오른나사가 기본입니다. 나사 등급과 피치는 설계자가 지정합니다. 2D 도면에 가공 지시를 기입하며 STEP 원본은 유지합니다.</p>'+
      '<div class="rule"></div><h2>평활 축 공차</h2>'+
      '<label>축 끼워맞춤 등급<select id="maleFit">'+options([['','미지정'],...ReductFits.shafts.map(x=>[x,x])])+'</select></label>'+
      (fit?'<p>적용 중인 축 등급　'+esc(fit)+'</p>':'')+
      '<button class="secondary" id="maleTolerance">외경 개별공차'+(tolerance?' 확인':' 설정')+'</button>'
    get('Target').value=s.id
    get('Target').onchange=()=>callbacks.select(get('Target').value)
    get('Major').value=saved?.major??mm(s.diameter)
    get('Pitch').value=saved?.pitch??''
    get('Length').value=saved?.length??mm(s.depth)
    get('Side').value=saved?.side||''
    get('Grade').value=saved?.grade||''
    get('Left').checked=!!saved?.left
    get('Clear')?.addEventListener('click',()=>callbacks.apply(s.id,null))
    get('Cancel').onclick=()=>callbacks.select(s.id)
    get('Fit').value=fit||''
    get('Fit').disabled=!!saved||!!tolerance||s.diameter<1||s.diameter>180
    get('Fit').onchange=()=>callbacks.fit(s.id,get('Fit').value)
    get('Tolerance').onclick=()=>callbacks.tolerance(target)
    const config=()=>({
      major:get('Major').value.trim().replace(/^[Mm]\s*/,''),
      pitch:get('Pitch').value.trim(),length:get('Length').value.trim(),
      grade:get('Grade').value,left:get('Left').checked,
      side:get('Entry').hidden?'':get('Side').value
    })
    function refresh(event){
      const changed=!!event
      if(event?.target===get('Major')){
        const m=get('Major').value.trim().match(/^[Mm]?\s*([0-9.,]+)\s*[×xX*]\s*([0-9.,]+)$/)
        if(m){get('Major').value=m[1];get('Pitch').value=m[2]}
      }
      const length=Number(get('Length').value.replace(',','.'))
      get('Entry').hidden=!(length>0&&length<+mm(s.depth))
      const t=ReductShaft.state(s,{...config(),confirmed:!changed&&!!saved?.confirmed})
      get('Hint').textContent=t.error?(t.warning||t.error):t.callout+' · '+(t.full?'전체 길이':axis+t.side+' 쪽에서 '+t.length+' mm')+(t.warning?' · '+t.warning:'')
      get('Hint').className='tapHint'+(t.warning?' caution':t.error&&changed?' invalid':'')
      get('Apply').disabled=(!!t.error&&!t.warning)||!changed
      get('Cancel').hidden=!changed
      callbacks.pending(changed)
    }
    for(const field of ['Major','Pitch','Grade','Length','Side','Left'])get(field).oninput=refresh
    for(const b of container.querySelectorAll('[data-pitch]'))b.onclick=()=>{
      get('Major').value=mm(s.diameter);get('Pitch').value=b.dataset.pitch;refresh(true)
    }
    get('Full').onclick=()=>{get('Length').value=mm(s.depth);refresh(true)}
    get('Apply').onclick=()=>{
      const cfg=config()
      const t=ReductShaft.state(s,cfg)
      if(t.warning){
        if(!confirm(t.warning+' 이 호칭을 도면에 지정할까요?'))return
        cfg.confirmed=true
      }else if(t.error)return
      if((fit||tolerance)&&!confirm('이 외경의 축 등급 또는 개별 지름 공차를 해제하고 수나사를 적용할까요?'))return
      callbacks.apply(s.id,cfg)
    }
    refresh()
  }
  root.ReductShaftUI=Object.freeze({mount})
})(globalThis)
