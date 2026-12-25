'use strict'
;(()=>{
  const $=s=>document.querySelector(s), all=s=>Array.from(document.querySelectorAll(s))
  const dom=id=>document.getElementById(id)
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
  const diagrams={
    help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 3q-1 .6-1 2M12 17h.01',
    info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-9v.2',
    upload:'M12 16V3m-5 5 5-5 5 5M3 15v5h18v-5',
    download:'M12 3v13m-5-5 5 5 5-5M3 16v5h18v-5',
    box:'M12 2 2.8 7v10L12 22l9.2-5V7L12 2ZM3 7l9 5 9-5M12 12v10',
    paper:'M3 3h18v18H3ZM7 7h6v5H7ZM7 16h10M17 7v5',
    dimension:'M3 4v16m18-16v16M3 12h18m-14-3-4 3 4 3m10-6 4 3-4 3',
    plus:'M5 12h14M12 5v14',minus:'M5 12h14',
    fit:'M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5M8 9h8v6H8Z',
    expand:'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6M4 4l6 6m4 4 6 6',
    prev:'m14 6-6 6 6 6',next:'m10 6 6 6-6 6',close:'m6 6 12 12M18 6 6 18',
    bore:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0'
  }
  const icon=k=>'<svg aria-hidden="true" class="glyph" viewBox="0 0 24 24"><path d="'+diagrams[k]+'"/></svg>'
  all('[data-i]').forEach(el=>el.innerHTML=icon(el.dataset.i))
  const {mm,signed,axes}=ReductSheet
  const fmt=n=>(+n.toFixed(2)).toLocaleString('ko-KR',{maximumFractionDigits:2})
  const use=['일반','볼트 통과','탭','베어링','부싱','다월핀','압입','리머','위치결정','사용자 지정']
  const side=f=>[['좌측면','우측면'],['정면','후면'],['저면','윗면']][f.axis][f.side===1?1:0]
  const depth=h=>h.through===true?'관통':h.through===false?'막힘':'원통 구간'
  let model,spec,file,logo,active,mode='paper',tab='hole',doc,idx=0,selectedFace,dirty=false,working=false,offset=[0,0],zoom=1
  const viewer=ReductViewer($('canvas'),selectFeature)
  const current=()=>model?.holes.find(h=>h.id===active)
  let shaftId,dimensionKey,panelDraft=false,manualPanel,movingId
  const dimensionPage=key=>doc?.manual?.find(o=>o.id===key)?.page
  function enterManual(move=null){
    if(!model||!doc||working)return
    dom('workspace').classList.remove('full')
    movingId=move
    if(move)idx=dimensionPage(move)??idx
    setMode('paper')
    show('measure')
    paint()
  }
  function exitManual(){
    show(active?'hole':'title')
    tree()
  }
  function commitManual(record,removeId){
    const old=spec.dimensions
    const dimensions=removeId?old.filter(d=>d.id!==removeId):
      old.some(d=>d.id===record.id)?old.map(d=>d.id===record.id?record:d):[...old,record]
    const tolerances={...spec.tolerances}
    if(removeId)delete tolerances[removeId]
    const next={...spec,dimensions,tolerances}
    // Atomic placement: preserve the current sheet if the new layout fails.
    if(!removeId){
      const result=ReductSheet.draw(model,next,logo,{preview:true})
      if(result.issues.length)throw Error(result.issues[0])
      doc=result
    }
    spec=next;dirty=true
    if(dimensionKey===removeId)dimensionKey=model.round?'OD':undefined
    if(removeId)build()
    enterManual()
  }
  dom('dimensionTool').onclick=()=>tab==='measure'?exitManual():enterManual()

  const config=()=>spec.holes[active]
  function panelPending(value){
    panelDraft=value
    dom('download').disabled=working||!doc||doc.basic||!!doc.pending.length||value
  }
  const selectedGroup=()=>tab==='shaft'?shaftId:tab==='tol'?dimensionKey?.split('.')[0]:active
  function editDimension(key){
    dimensionKey=key
    if(key.includes('.')){
      const id=key.split('.')[0]
      if(id.startsWith('H'))active=id
      if(id.startsWith('S'))shaftId=id
    }
    show('tol')
    if(doc){
      idx=dimensionPage(key)??Math.max(0,doc.groups.findIndex(g=>g.includes(selectedGroup())))
      paint()
    }
    tree()
    setMode('paper')
  }
  function redraw(){
    dirty=true
    fields()
    build()
    if(doc)setMode('paper')
  }
  function selectShaft(id){
    if(!model?.shafts?.some(s=>s.id===id))return
    shaftId=id
    viewer.select(id)
    show('shaft')
    tree()
    if(doc){
      idx=Math.max(0,doc.groups.findIndex(g=>g.includes(id)))
      paint()
    }
  }
  function setShaftFit(id,grade){
    if(model.round)spec.outerFit=grade
    else spec.shaftFits[id]=grade
  }
  function setThread(id,cfg){
    if(cfg){
      setShaftFit(id,'')
      delete spec.tolerances[model.round?'OD':id+'.diameter']
      spec.threads[id]=cfg
    }else delete spec.threads[id]
    redraw()
  }
  // Conflicting edits require confirmation and only affect the specified dimensions.
  function clearConflict(keys){
    const used=keys.filter(k=>Object.hasOwn(spec.tolerances,k))
    if(!used.length)return true
    if(!confirm('이 설정과 겹치는 개별공차('+used.join(', ')+')를 해제할까요?'))return false
    for(const k of used)delete spec.tolerances[k]
    return true
  }
  const rules=()=>spec.datums.map(id=>model.faces.find(f=>f.id===id))
  const header=(k,v)=>'<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>'
  const row=(a,b)=>'<div class="pair">'+a+b+'</div>'
  const divider='<div class="rule"></div>'
  function input(key,label,value,opts=''){
    return '<label>'+label+'<input data-field="'+key+'" value="'+esc(value)+'" '+opts+'></label>'
  }
  function number(key,label,value){
    return input(key,label,value,'type="number" step="any" min="0.00001" max="10000" inputmode="decimal" placeholder="미지정"')
  }
  function select(key,label,value,values,disabled=false){
    return '<label>'+label+'<select data-field="'+key+'" '+(disabled?'disabled':'')+'>'+values.map(x=>{
      const [id,name]=Array.isArray(x)?x:[x,x]
      return '<option value="'+esc(id)+'" '+(id===value?'selected':'')+'>'+esc(name)+'</option>'
    }).join('')+'</select></label>'
  }
  function check(key,label,val){
    return '<label class="check"><input type="checkbox" data-field="'+key+'" '+(val?'checked':'')+'>'+label+'</label>'
  }
  const pop=(title,content)=>{
    dom('dialogTitle').textContent=title
    dom('dialogContent').innerHTML=content
    if(!dom('modal').open)dom('modal').showModal()
  }
  dom('close').onclick=()=>dom('modal').close()
  dom('modal').addEventListener('close',()=>{
    if(!dom('modal').open)dom('dialogContent').replaceChildren()
  })
  function status(message='',error=false){
    dom('alert').className=error?'error':''
    dom('alert').hidden=!message
    dom('alert').textContent=message
  }
  function fitInfo(h,c){
    if(!c.fit)return '<p>실제 조립 조건에 맞는 등급을 선택하세요. 미지정 시 도면에 끼워맞춤 공차를 넣지 않습니다.</p>'
    const lim=ReductFits.limits(h.diameter,c.fit)
    const limit=(n)=>n.toFixed(Math.max(3,(mm(n).split('.')[1]||'').length))
    let box='<dl>'+header('상한 / 하한',signed(lim.upper)+' / '+signed(lim.lower))+header('구멍 한계',limit(lim.min)+' ~ '+limit(lim.max))+'</dl>'
    if(c.shaft){
      const a=ReductFits.clearance(h.diameter,c.fit,c.shaft),sh=ReductFits.limits(h.diameter,c.shaft)
      box+='<dl>'+header('상대 축',limit(sh.min)+' ~ '+limit(sh.max))+header('지름 차',signed(a.min)+' ~ '+signed(a.max))+'</dl><b>'+a.kind+'</b><p>구멍 − 축 기준으로 음수는 죔새입니다.</p>'
    }
    return '<div class="valueBox">'+box+'<p>ISO 286-2:2010 · mm</p></div>'
  }
  function holeUI(h){
    if(!h)return '<h3>원통 홀 없음</h3><p>축과 평행한 원형 홀만 인식합니다. 원본 STEP을 확인하세요.</p>'
    const c=config(),supported=h.diameter>=1&&h.diameter<=180
    const isTap=c.role==='탭',bearing=c.role==='베어링'
    const position=spec.datums.length===3&&rules()[0].axis===h.axis&&h.through!==null
    let body='<div class="row"><h3>'+h.id+'　Ø'+mm(h.diameter)+'</h3><span class="pill">'+depth(h)+'</span></div>'+
      '<dl>'+header('원통 길이',mm(h.depth)+' mm')+header('축 방향','XYZ'[h.axis]+(h.entry===0?'':h.entry>0?'+':'−'))+
      header('축 중점 X / Y / Z',h.center.map(mm).join(' / '))+'</dl>'+divider+
      select('role','홀 용도',c.role,use.filter(x=>x!=='탭'||h.through!==null))
    if(isTap){
      const presets=ReductSheet.tapChoices(h).map(r=>[r.major+'x'+r.pitch,
        'M'+r.major+'×'+r.pitch+' · '+(Math.abs(r.drill-h.diameter)<=1e-6?'밑구멍':'호칭')+' Ø'+mm(h.diameter)])
      body+=(presets.length?select('threadPreset','탭 규격',(+c.major)+'x'+(+c.pitch),[['','직접 입력 또는 후보 선택'],...presets]):'')+
        row(input('major','M 호칭 지름',c.major,'maxlength="22" placeholder="M 또는 숫자" inputmode="decimal"'),number('pitch','피치 (mm)',c.pitch))+
        row(number('threadDepth','유효 깊이 (mm)',c.threadDepth),select('grade','내부 나사 등급',c.grade,[['','미지정'],'6H','7H','6G']))+
        (h.through?'<div id="entryRow" hidden>'+select('threadSide','부분 탭 시작면',c.threadSide,[['','시작면 선택'],['+','XYZ'[h.axis]+'+ 면'],['-','XYZ'[h.axis]+'− 면']])+'</div>':'')+
        '<div class="row tapOptions">'+check('left','좌나사 (LH)',c.left)+(h.through?'<button id="fullTap" class="link">관통 전체 '+mm(h.depth)+' mm</button>':'')+'</div>'+
        '<div id="tapHint" role="status" aria-live="polite"></div>'+
        '<div class="tapActions"><button id="tapApply" class="primary">탭 적용</button><button class="link" id="tapCancel">취소</button></div>'+
        '<p class="tapRef">밑구멍은 <a href="https://www.haascnc.com/content/dam/haascnc/assets/hfos/2024/shop-notes/24_08_ShopNotes_IMTS.pdf#page=6" target="_blank" rel="noopener">Haas 절삭 탭 표</a>의 참고값입니다. 적용해도 원본 STEP은 바뀌지 않습니다.</p>'
    }else{
      if(bearing)body+=input('part','베어링 제조사 · 품번',c.part,'maxlength="25" placeholder="제조사와 정확한 품번"')+
        '<p>외경과 하중, 회전 링, 온도, 하우징 두께 및 내부 틈새를 제조사 자료와 대조하세요. 외륜에는 일반 축 등급을 적용하지 않습니다.</p>'
      if(c.role==='사용자 지정')body+=input('part','가공 지시',c.part,'maxlength="20"')
      body+=divider+'<h2>끼워맞춤 공차</h2>'+row(
        select('fit','구멍 등급',c.fit,[['','미지정'],...ReductFits.holes],!supported),
        bearing?'':select('shaft','상대 축 · 참조',c.shaft,[['','미지정'],...ReductFits.shafts],!c.fit))+
        (supported?fitInfo(h,c):'<p>호칭 지름 1~180 mm만 지원합니다.</p>')
    }
    body+='<button id="goTolerance" class="link">지름·위치·깊이 개별공차 →</button>'
    body+=divider+'<h2>위치도</h2>'
    if(position||c.position){
      body+=number('position','원통 공차역 Ø (mm)',c.position)+
       (position?'<p>입력 시 A | B | C 기준의 위치도와 사각형으로 둘러싼 이론정확치수를 홀 표에 표시합니다.</p>':'<p>기준 변경으로 위치도가 유효하지 않습니다. 값을 지우거나 데이텀을 다시 지정하세요.</p>')
    }
    if(!position)body+='<p>홀 축에 수직인 A면, 직교하는 B·C면을 지정한 단순 홀에 적용합니다.</p><button class="link" id="goDatum">데이텀 설정으로 이동 →</button>'
    if(model.holes.some(q=>q.id!==h.id&&same(h,q)))body+='<button id="apply" class="secondary">같은 규격의 홀에 일괄 적용</button>'
    return body
  }
  function refreshTap(){
    if(!dom('tapHint'))return
    const c=config(),h=current(),r=ReductSheet.tapState(h,c)
    if(dom('entryRow'))dom('entryRow').hidden=!(+c.threadDepth>0&&+c.threadDepth<+mm(h.depth)-1e-6)
    const preset=$('[data-field=threadPreset]')
    const key=(+c.major)+'x'+(+c.pitch)
    if(preset)preset.value=Array.from(preset.options).some(o=>o.value===key)?key:''
    const hint=dom('tapHint')
    const done=!r.error&&c.threadCheck
    hint.className='tapHint'+(r.error&&c[r.field]?' invalid':'')
    if(r.error)hint.textContent=r.error
    else{
      const describe=r.full?'나사 관통':h.through?'부분 탭 · '+'XYZ'[h.axis]+c.threadSide+' 면':'남은 원통 길이 '+mm(r.remaining)+' mm'
      const ref=!r.drill?'참고표에 없는 조합입니다. 공구사 자료로 확인하세요.':
        r.nominal?'CAD는 호칭 지름입니다. 절삭용 밑구멍 참고값은 Ø'+r.drill+' mm입니다.':
        r.mismatch?'CAD Ø'+mm(h.diameter)+'와 밑구멍 참고값 Ø'+r.drill+'가 다릅니다. 가공 조건을 다시 확인하세요.':
        'CAD Ø'+mm(h.diameter)+'가 밑구멍 참고값과 같습니다.'
      hint.innerHTML='<b>'+esc(r.callout+' · '+describe)+'</b><br>'+esc(ref)+(done?'':'<br>밑구멍과 공구 여유를 확인한 뒤 적용하세요.')
      if(r.mismatch||!r.drill)hint.classList.add('caution')
    }
    dom('tapApply').textContent=done?'탭 적용 완료':'탭 적용'
    dom('tapApply').disabled=!!r.error||!!done
    dom('tapCancel').hidden=!tapUndo.has(active)
    if(dom('apply'))dom('apply').disabled=!done
  }
  function tapEdit(patch){
    const c=config()
    if(c.threadCheck)tapUndo.set(active,{...c})
    Object.assign(c,patch,{threadCheck:false})
    dirty=true
    fields();build()
  }
  function same(a,b){return ['diameter','depth','axis','through','entry'].every(k=>a[k]===b[k])}
  function datumUI(){
    const refs=rules()
    const available=new Set(model.faces.map(f=>f.axis)).size
    const labels=['A · 1차 지지면','B · 2차 정렬면','C · 3차 정지면']
    let body='<h3>기준면 지정 · 선택 사항</h3>'
    if(available<3){
      body+='<div class="valueBox"><b>기본 도면은 바로 추출할 수 있습니다.</b><p>'+
        (available?'이 모델에서 선택할 수 있는 외곽 평면은 '+available+'개 축에 있습니다.':'이 모델에 지정 가능한 외곽 기준 평면이 없습니다.')+
        ' 서로 직교하는 세 기준면이 필요한 위치도는 사용할 수 없습니다.</p></div>'
    }
    if(!available)return body
    body+='<p>실제 조립 시 닿는 순서로 면을 선택하세요. 한 축에서는 한 면만 지정할 수 있습니다.</p>'
    for(let i=0;i<3;i++){
      const faces=model.faces.filter(f=>!refs.slice(0,i).some(p=>p.axis===f.axis))
      body+=select('datum'+i,labels[i],spec.datums[i]||'',[['','미지정'],...faces.map(f=>[f.id,axes(f)+'  '+side(f)+' · '+f.id+'  ('+fmt(f.area)+' mm²)'])],i>refs.length||i>=available||!faces.length)
    }
    const face=model.faces.find(f=>f.id===selectedFace)
    if(face){
      body+='<div class="valueBox"><b>선택한 면　'+face.id+' · '+axes(face)+'</b><dl>'+
        header('위치',mm(face.at)+' mm')+header('면적',fmt(face.area)+' mm²')+'</dl></div>'
      if(refs.length<3&&!refs.some(f=>f.axis===face.axis))body+='<button id="assign" class="secondary">선택한 면을 '+'ABC'[refs.length]+'로 지정</button>'
    }
    return body+'<button id="facePick" class="secondary">3D에서 접촉면 선택</button>'+divider+
      '<h2>좌표 기준</h2><p>각 축은 선택한 면에서 부품 안쪽으로 측정합니다. 미지정 축은 모델 외곽 최솟값을 기준으로 표시합니다.</p><p>외곽의 직교 평면에만 적용합니다. 원통 축이나 공통 데이텀은 별도 검토가 필요합니다.</p>'
  }
  function titleUI(){
    const d=model.round?.diameter
    const od=d&&d>=1&&d<=180?'<h3>외경 Ø'+mm(d)+'</h3>'+select('outerFit','외경 축 등급',spec.outerFit||'',[['','미지정'],...ReductFits.shafts],!!spec.threads[model.shafts?.[0]?.id])+'<button class="link" id="goShaft">수나사 지정 →</button>'+divider:''
    return od+'<h3>표제란</h3>'+input('name','품명',spec.name,'maxlength="36"')+
      input('number','도면 번호',spec.number,'maxlength="30"')+
      row(input('rev','개정 번호',spec.rev,'maxlength="6"'),select('angle','투상법',spec.angle,[['3','제3각법'],['1','제1각법']]))+
      input('material','재질',spec.material,'maxlength="24" list="materials" placeholder="직접 입력 또는 선택"')+
      '<datalist id="materials">'+['AL6061-T6','AL7075-T6','SUS304','SUS316L','S45C','SCM440','황동','POM','ABS','PC','PA'].map(x=>'<option>'+x+'</option>').join('')+'</datalist>'+
      input('finish','표면처리',spec.finish,'maxlength="22"')+input('general','미지시 일반공차',spec.general,'maxlength="42" placeholder="규격, 판본, 등급 또는 공차 기입"')+
      '<p>개별 지시가 없는 해당 치수에만 적용합니다. 끼워맞춤, 나사 규격, 이론정확치수 및 참고치수는 제외합니다. 규격과 등급은 직접 확인하세요.</p>'+
      divider+'<h2>솔리드 정보</h2><dl>'+header('부피',fmt(model.volume)+' mm³')+header('표면적',fmt(model.area)+' mm²')+'</dl>'
  }
  function fields(){
    if(!model)return
    all('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.tab===tab))
    panelPending(false)
    manualPanel=null
    dom('dimensionTool').setAttribute('aria-pressed',String(tab==='measure'))
    dom('surface').classList.toggle('measuring',tab==='measure')
    if(tab==='measure'){
      manualPanel=ReductManualUI.mount(dom('fields'),model,spec,doc,idx,movingId,{
        pending:panelPending,save:record=>commitManual(record),
        remove:id=>commitManual(null,id),move:enterManual,tol:editDimension,exit:exitManual
      })
      return
    }
    if(tab==='tol'){
      ReductTolUI.mount(dom('fields'),model,spec,dimensionKey,{
        select:editDimension,
        apply:tolerances=>{spec.tolerances=tolerances;redraw()},
        general:value=>{spec.general=value;dirty=true;build()},
        pending:panelPending
      })
      if(spec.dimensions.some(d=>d.id===dimensionKey)){
        const edit=document.createElement('button')
        edit.className='secondary'
        edit.textContent=dimensionKey+' 치수선 위치 변경'
        edit.onclick=()=>enterManual(dimensionKey)
        dom('fields').prepend(edit)
      }
      return
    }
    if(tab==='shaft'){
      ReductShaftUI.mount(dom('fields'),model,spec,shaftId,{
        select:selectShaft,apply:setThread,fit:(id,grade)=>{setShaftFit(id,grade);redraw()},
        tolerance:editDimension,pending:panelPending
      })
      return
    }
    dom('fields').innerHTML=tab==='hole'?holeUI(current()):tab==='datum'?datumUI():titleUI()
    if(dom('tapApply')){
      refreshTap()
      dom('tapCancel').onclick=()=>{
        if(!tapUndo.has(active))return
        const before=tapUndo.get(active)
        spec.holes[active]={...before,position:config().position}
        tapUndo.delete(active)
        fields();build()
      }
      if(dom('fullTap'))dom('fullTap').onclick=()=>tapEdit({threadDepth:mm(current().depth),threadSide:''})
      dom('tapApply').onclick=()=>{
        const r=ReductSheet.tapState(current(),config())
        if(r.error)return
        if((r.mismatch||!r.drill)&&!confirm('참고표와 일치하지 않는 조합입니다. 공구사 자료로 밑구멍과 가공 조건을 확인하셨나요?'))return
        config().threadCheck=true;tapUndo.delete(active)
        dirty=true;fields();build()
        if(doc)setMode('paper')
      }
    }
    if(dom('goTolerance'))dom('goTolerance').onclick=()=>editDimension(active+'.diameter')
    if(dom('goShaft'))dom('goShaft').onclick=()=>selectShaft(model.shafts[0].id)
    if(dom('assign'))dom('assign').onclick=()=>changeDatum(spec.datums.length,selectedFace)
    if(dom('goDatum'))dom('goDatum').onclick=()=>show('datum')
    if(dom('facePick'))dom('facePick').onclick=()=>{setMode('solid');viewer.view('iso')}
    if(dom('apply'))dom('apply').onclick=()=>{
      if(config().role==='탭'&&(!config().threadCheck||ReductSheet.tapState(current(),config()).error))return
      const others=model.holes.filter(q=>q.id!==active&&same(q,current()))
      if(!confirm(others.map(h=>h.id).join(', ')+'의 속성을 '+active+'와 동일하게 바꿀까요?'))return
      const keys=others.flatMap(h=>[h.id+'.threadDepth',...(config().fit||config().role==='탭'?[h.id+'.diameter']:[]),...(config().position?[...('XYZ')].map(a=>h.id+'.'+a):[])])
      if(!clearConflict(keys))return
      for(const h of others){spec.holes[h.id]={...config()};tapUndo.delete(h.id)}
      dirty=true;build()
    }
  }
  function changeDatum(i,value){
    const ids=spec.datums.slice(0,i)
    if(value){
      ids.push(value)
      for(const other of spec.datums.slice(i+1)){
        const axis=id=>model.faces.find(f=>f.id===id).axis
        if(ids.some(id=>axis(id)===axis(other)))break
        ids.push(other)
      }
    }
    const coordinates=Object.keys(spec.tolerances).filter(k=>/^H[0-9]+\.[XYZ]$/.test(k))
    if(model.holes.some(h=>spec.holes[h.id].position)||coordinates.length){
      if(!confirm('기준면을 변경하면 기존 위치도와 홀 위치의 개별공차가 해제됩니다. 변경할까요?')){fields();return}
      for(const c of Object.values(spec.holes))c.position=''
      for(const key of coordinates)delete spec.tolerances[key]
    }
    spec.datums=ids;selectedFace=value
    viewer.select(value||null)
    dirty=true;fields();build()
  }
  dom('fields').addEventListener('input',e=>{
    const el=e.target, key=el.dataset.field
    if(!key)return
    const value=el.type==='checkbox'?el.checked:el.value
    if(key.startsWith('datum'))return changeDatum(+key.slice(-1),value)
    const c=tab==='title'?spec:config()
    const affected=[]
    if((key==='fit'&&value)||(key==='role'&&value==='탭'))affected.push(active+'.diameter')
    if(key==='outerFit'&&value)affected.push('OD')
    if(key==='position'&&value)affected.push(...Array.from('XYZ',a=>active+'.'+a))
    if(config()?.role==='탭'&&['role','major','pitch','threadPreset','threadDepth','grade','left','threadSide'].includes(key))
      affected.push(active+'.threadDepth')
    if(!clearConflict(affected)){fields();return}
    if(key==='threadPreset'){
      const [major='',pitch='']=value.split('x')
      return tapEdit({major,pitch})
    }
    if(key==='role'){
      if(value==='탭'){
        tapUndo.set(active,{...c})
        spec.holes[active]={role:'탭',fit:'',shaft:'',part:'',position:c.position,major:'',pitch:'',grade:'',
          threadDepth:current().through?mm(current().depth):'',threadSide:'',left:false,threadCheck:false}
      }else{
        const old=tapUndo.get(active)
        spec.holes[active]={role:value,fit:c.fit||'',shaft:'',part:'',position:c.position}
        if(old?.role===value)spec.holes[active]={...old,position:c.position}
        tapUndo.delete(active)
      }
    }else{
      const threadField=['major','pitch','threadDepth','grade','left','threadSide'].includes(key)
      if(threadField&&c.threadCheck)tapUndo.set(active,{...c})
      c[key]=value
      if(key==='fit'&&!value)c.shaft=''
      if(threadField){
        c.threadCheck=false
        if(key==='major'){
          const match=value.trim().match(/^[Mm]?\s*(\d+(?:[.,]\d+)?)\s*(?:[xX×*]\s*(\d+(?:[.,]\d+)?))?$/)
          if(match){
            c.major=match[1].replace(',','.')
            if(match[2]){
              c.pitch=match[2].replace(',','.')
              el.value=c.major
              $('[data-field=pitch]').value=c.pitch
            }
          }else c.major=''
        }
        if(key==='threadDepth'&&+value>=+mm(current().depth)-1e-6)c.threadSide=''
      }
    }
    if(el.tagName==='SELECT'&&key!=='angle')fields()
    else refreshTap()
    dirty=true
    build()
  })
  function show(next){
    const leaving=tab==='measure'&&next!=='measure'
    if(leaving)movingId=null
    tab=next
    dom('options').scrollTop=0
    fields()
    if(tab==='hole')viewer.select(active)
    if(leaving&&doc)paint()
  }
  function selectFeature(id){
    if(!model||working)return
    if(model.shafts?.some(s=>s.id===id))return selectShaft(id)
    if(model.faces.some(f=>f.id===id)){
      selectedFace=id;viewer.select(id);show('datum')
    }else if(model.holes.some(h=>h.id===id)){
      active=id
      if(doc)idx=Math.max(0,doc.groups.findIndex(a=>a.includes(active)))
      show('hole');tree();paint()
    }
  }
  function tree(){
    const shafts=model.shafts||[]
    dom('shaftGroup').hidden=!shafts.length
    dom('shaftCount').textContent=shafts.length
    dom('shafts').innerHTML=shafts.map(s=>{
      const t=spec.threads[s.id], info=t?ReductShaft.state(s,t).callout:(model.round?spec.outerFit:spec.shaftFits[s.id])||'L '+mm(s.depth)
      return '<button data-shaft="'+s.id+'" aria-pressed="'+(tab==='shaft'&&s.id===shaftId)+'"><b>'+s.id+'</b> Ø'+mm(s.diameter)+'<span>'+esc(info)+'</span></button>'
    }).join('')
    dom('count').textContent=model.holes.length
    dom('holes').innerHTML=model.holes.map(h=>{
      const c=spec.holes[h.id]
      return '<button data-id="'+h.id+'" aria-pressed="'+(tab!=='shaft'&&h.id===active)+'"><i>'+icon('bore')+'</i><b>'+h.id+'</b> Ø'+mm(h.diameter)+' <span>'+esc(c.fit||(c.role==='탭'&&!c.threadCheck?'탭 입력 중':c.role==='일반'?depth(h):c.role))+'</span></button>'
    }).join('')||'<p>인식된 홀이 없습니다.</p>'
    const axesAvailable=new Set(model.faces.map(f=>f.axis)).size
    dom('datums').innerHTML=Array.from('ABC'.slice(0,axesAvailable),(s,i)=>{
      const f=rules()[i]
      return '<button data-letter="'+i+'"><b class="datum">'+s+'</b>'+(f?side(f):'미지정')+'<span>'+(f?axes(f):'선택')+'</span></button>'
    }).join('')
  }
  dom('tree').onclick=e=>{
    const b=e.target.closest('button')
    if(!b)return
    if(b.dataset.shaft)return selectShaft(b.dataset.shaft)
    if(b.dataset.id)selectFeature(b.dataset.id)
    if(model&&(b.id==='refEdit'||b.dataset.letter)){
      show('datum')
      if(b.dataset.letter)$('[data-field=datum'+b.dataset.letter+']')?.focus()
    }
  }
  all('[data-tab]').forEach(b=>b.onclick=()=>{
    const target=b.dataset.tab
    if(target==='tol')return editDimension(dimensionKey||'X')
    if(target==='shaft'&&shaftId)return selectShaft(shaftId)
    if(target==='hole'&&active)return selectFeature(active)
    show(target);tree()
  })
  function build(){
    tree()
    try{
      doc=ReductSheet.draw(model,spec,logo,{preview:true})
      const page=doc.groups.findIndex(g=>g.includes(selectedGroup()))
      idx=tab==='measure'?Math.min(idx,doc.pages.length-1):
        (tab==='tol'?dimensionPage(dimensionKey):undefined)??(page<0?0:page)
      if(doc.issues.length)throw Error(doc.issues[0])
      const pending=doc.pending.length?doc.pending.join(', ')+' 탭 설정 중 · 설정 도면을 저장하려면 ‘탭 적용’을 누르세요. 기본 도면은 지금 추출할 수 있습니다.':''
      status(pending)
      dom('download').disabled=panelDraft||!!doc.pending.length
      paint()
    }catch(e){
      doc=null
      dom('download').disabled=true
      try{
        doc=ReductSheet.basicDrawing(model,spec,logo)
        idx=0
        paint()
        status('설정 도면을 만들지 못해 기본 도면을 표시합니다. '+e.message,true)
      }catch{
        doc=null
        dom('sheet').replaceChildren()
        dom('paperInfo').textContent='설정 확인 필요'
        dom('pages').textContent='-'
        status(e.message,true)
      }
    }
  }
  function paint(){
    if(!doc)return
    const el=dom('sheet')
    const shown=movingId&&tab==='measure'?{...doc,pages:doc.pages.map((p,i)=>i===idx?p.filter(o=>o.manualId!==movingId):p)}:doc
    const sheet=ReductMark.preview(shown,idx)
    sheet.setAttribute('aria-label',dom('filename').textContent+' · 도면 '+(idx+1)+' / '+doc.pages.length)
    // The overlay has only interactive hit areas. The page itself has no DOM layers.
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
    svg.setAttribute('viewBox','0 0 297 210')
    svg.setAttribute('preserveAspectRatio','none')
    el.replaceChildren(sheet,svg)
    for(const z of tab==='measure'?[]:doc.maps[idx]){
      for(const [shape,params] of [['circle',{cx:z.xy[0],cy:z.xy[1],r:Math.max(z.r,1.7)}],['rect',{x:190,y:z.row,width:101,height:11.6}]]){
        const hit=document.createElementNS('http://www.w3.org/2000/svg',shape)
        for(const [k,v] of Object.entries(params))hit.setAttribute(k,v)
        hit.dataset.pick=z.id
        hit.setAttribute('fill','#2168f1')
        hit.setAttribute('fill-opacity',tab!=='shaft'&&z.id===active?'.09':'0')
        if(tab!=='shaft'&&z.id===active&&shape==='circle'){
          hit.setAttribute('stroke','#266be2')
          hit.setAttribute('stroke-width','.48')
        }
        svg.appendChild(hit)
      }
    }
    if(!doc.basic){
      for(const z of tab==='measure'?[]:doc.routes[idx]||[]){
        if(!z.id.startsWith('S'))continue
        const hit=document.createElementNS('http://www.w3.org/2000/svg','rect')
        for(const [k,v] of Object.entries({x:z.cx-4,y:z.cy-2.5,width:8,height:5,fill:'#2168f1','fill-opacity':'.05'}))hit.setAttribute(k,v)
        hit.dataset.pick=z.id
        svg.appendChild(hit)
      }
      for(const o of doc.pages[idx]){
        if(!o.dimKey||(tab==='measure'&&(!o.manualId||o.manualId===movingId)))continue
        const hit=document.createElementNS('http://www.w3.org/2000/svg','rect')
        const width=Math.min(o.maxWidth,Math.max(7,ReductExport.textWidth(o.text,o.size)+2))
        const height=o.size+1.2
        const selected=tab==='tol'&&dimensionKey===o.dimKey
        for(const [k,v] of Object.entries({x:-width/2,y:-height/2,width,height,rx:.5,fill:'#2168f1','fill-opacity':selected?'.13':'0',
          transform:'translate('+o.x+' '+o.y+') rotate('+(o.angle||0)+')'}))hit.setAttribute(k,v)
        hit.dataset.dimension=o.dimKey
        svg.appendChild(hit)
      }
    }
    if(tab==='measure')manualPanel?.draw(svg)
    dom('pages').textContent=(idx+1)+' / '+doc.pages.length
    dom('prev').disabled=idx===0
    dom('next').disabled=idx===doc.pages.length-1
    dom('paperInfo').textContent=(doc.basic?'기본 도면 · ':'')+'A4　·　'+(doc.scale>=1?doc.scale+':1':'1:'+Math.round(1/doc.scale))+'　·　제'+doc.angle+'각법　·　mm'
    resize()
  }
  function resize(){
    const s=dom('stage'),el=dom('sheet')
    const margin=s.clientWidth>480?40:18
    const width=Math.min(s.clientWidth-margin,(s.clientHeight-margin)*297/210)
    el.style.width=Math.max(1,width)+'px'
    offset=offset.map((v,i)=>Math.max(-1,Math.min(1,v/((i?width*210/297:width)*zoom*.49)))*(i?width*210/297:width)*zoom*.49)
    el.style.transform='translate('+offset[0]+'px,'+offset[1]+'px) scale('+zoom+')'
    dom('scale').textContent=mode==='paper'?Math.round(zoom*100)+'%':'초기화'
    if(mode==='solid')viewer.resize()
  }
  new ResizeObserver(resize).observe(dom('stage'))
  function setMode(key){
    if(key==='solid'&&tab==='measure')exitManual()
    mode=key
    for(const k of ['paper','solid'])dom(k).setAttribute('aria-pressed',k===mode)
    dom('surface').hidden=key!=='paper'
    dom('volume').hidden=key==='paper'
    resize()
  }
  for(const k of ['paper','solid'])dom(k).onclick=()=>setMode(k)
  all('[data-view]').forEach(b=>b.onclick=()=>viewer.view(b.dataset.view))
  function magnify(factor){
    if(mode==='solid')return factor?viewer.zoom(factor):viewer.view('iso')
    zoom=factor?Math.min(8,Math.max(.45,zoom*factor)):1
    if(!factor)offset=[0,0]
    resize()
  }
  dom('minus').onclick=()=>magnify(.8)
  dom('plus').onclick=()=>magnify(1.25)
  dom('fit').onclick=dom('scale').onclick=()=>magnify(0)
  dom('expand').onclick=()=>dom('workspace').classList.toggle('full')
  addEventListener('keydown',e=>{
    if(e.key!=='Escape'||dom('modal').open)return
    if(dom('workspace').classList.contains('full'))dom('workspace').classList.remove('full')
    else if(tab==='measure')manualPanel?.reset()
  })
  dom('prev').onclick=()=>{if(doc&&idx>0){idx--;if(tab==='measure')enterManual();else paint()}}
  dom('next').onclick=()=>{if(doc&&idx<doc.pages.length-1){idx++;if(tab==='measure')enterManual();else paint()}}
  const surface=dom('surface')
  let drag
  surface.addEventListener('wheel',e=>{e.preventDefault();magnify(e.deltaY<0?1.12:1/1.12)},{passive:false})
  surface.onpointerdown=e=>{
    if(e.button!==0)return
    drag=[e.clientX,e.clientY,...offset,e.target.dataset.pick,e.target.dataset.dimension,e.target.dataset.snap];surface.setPointerCapture(e.pointerId)
  }
  surface.onpointermove=e=>{
    if(!drag)return
    offset=[drag[2]+e.clientX-drag[0],drag[3]+e.clientY-drag[1]];resize()
  }
  surface.onpointerup=e=>{
    if(drag&&Math.hypot(e.clientX-drag[0],e.clientY-drag[1])<4){
      if(tab==='measure'&&!panelDraft&&drag[5])editDimension(drag[5])
      else if(tab==='measure'){
        const rect=dom('sheet').getBoundingClientRect()
        const x=(e.clientX-rect.left)*297/rect.width,y=(e.clientY-rect.top)*210/rect.height
        const reach=(e.pointerType==='touch'?16:9)*297/rect.width
        if(x>=0&&x<=297&&y>=0&&y<=210)manualPanel?.click(x,y,drag[6],reach)
      }else if(drag[5]==='OD'&&spec.threads[shaftId])selectShaft(shaftId)
      else if(drag[5]?.startsWith('S')&&drag[5].endsWith('.diameter')&&spec.threads[drag[5].split('.')[0]])selectShaft(drag[5].split('.')[0])
      else if(drag[5])editDimension(drag[5])
      else if(drag[4])selectFeature(drag[4])
    }
    drag=null
  }
  surface.onpointercancel=()=>drag=null
  function save(name,data,type){
    const a=document.createElement('a'),url=URL.createObjectURL(new Blob([data],{type}))
    a.href=url;a.download=name;document.body.append(a);a.click();a.remove()
    setTimeout(()=>URL.revokeObjectURL(url),30000)
  }
  const safeName=()=>String(spec.number||spec.name||'REDUCT').replace(/[^A-Za-z0-9가-힣_.-]/g,'_')
  const markNote='<p>PDF·SVG는 도면과 워터마크를 한 이미지로 저장합니다. 편집용 DXF에서는 워터마크도 수정할 수 있습니다.</p>'
  async function saveSheet(format,source,base,page,button){
    if(!['pdf','dxf','svg'].includes(format))return
    const original=file, originalDoc=doc, label=button.textContent
    const controls=all('[data-basic],[data-save],#basicPrev,#basicNext').filter(el=>!el.disabled)
    controls.forEach(el=>el.disabled=true)
    button.textContent='저장 중…'
    try{
      await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)))
      if(working||original!==file||originalDoc!==doc||!button.isConnected)return
      const data=format==='pdf'?await ReductMark.pdf(source):
        format==='svg'?ReductMark.svg(source,page):ReductMark.dxf(source)
      if(working||original!==file||originalDoc!==doc||!button.isConnected)return
      const mime={pdf:'application/pdf',dxf:'image/vnd.dxf;charset=utf-8',svg:'image/svg+xml;charset=utf-8'}
      save(base+(format==='svg'?'-'+(page+1):'')+'.'+format,data,mime[format])
    }finally{
      button.textContent=label
      controls.forEach(el=>el.disabled=false)
    }
  }
  dom('basic').onclick=()=>{
    if(working||!model||!file)return
    try{
      const result=ReductSheet.basicDrawing(model,spec,logo)
      const total=result.pages.length, original=file
      const filename=safeName()+'-3rd-BASIC-DRAFT'
      let page=0
      pop('기본 도면 추출 · 제3각법',
        '<div class="basicSheet"><p><b>'+esc(original.name)+'</b> · A4 · mm · 검토용</p>'+
        '<div id="basicPreview" aria-label="제3각법 도면 미리보기"></div>'+
        (total>1?'<div class="basicPages"><button id="basicPrev">이전 장</button><span id="basicCount"></span><button id="basicNext">다음 장</button></div>':'')+
        (result.outlineOnly?'<p class="limited">지시선 공간이 부족해 홀 상세 치수는 생략했습니다. 원본 STEP과 대조하세요.</p>':'')+
        '<p>정면도 위에 평면도, 오른쪽에 우측면도를 배치했습니다. 추가 치수·탭·수나사·공차·데이텀을 포함하려면 ‘설정 도면 저장’을 사용하세요.</p>'+
        markNote+'<div class="basicSave"><button class="primary" data-basic="pdf">PDF 저장</button><button class="secondary" data-basic="svg">SVG 현재 장</button><button class="secondary" data-basic="dxf">편집용 DXF</button></div></div>')
      const render=()=>{
        dom('basicPreview').replaceChildren(ReductMark.preview(result,page))
        if(total>1){
          dom('basicCount').textContent=(page+1)+' / '+total
          dom('basicPrev').disabled=page===0
          dom('basicNext').disabled=page===total-1
        }
      }
      if(total>1){
        dom('basicPrev').onclick=()=>{if(page>0){page--;render()}}
        dom('basicNext').onclick=()=>{if(page<total-1){page++;render()}}
      }
      render()
      all('[data-basic]').forEach(b=>b.onclick=async()=>{
        if(working||file!==original)return
        try{await saveSheet(b.dataset.basic,result,filename,page,b)}
        catch(e){dom('modal').close();status(e.message,true)}
      })
    }catch(e){dom('modal').close();status(e.message,true)}
  }
  dom('download').onclick=()=>{
    if(working||panelDraft||!doc||doc.basic||doc.pending.length)return
    pop('설정 도면 저장','<p>'+esc(file.name)+' · '+doc.pages.length+'장 · 검토용</p><p>도면 식별번호 '+esc(doc.copyId)+'</p>'+markNote+'<p>DXF는 용지 축척으로 배치되며 CNC 공구 경로로 사용할 수 없습니다.</p>'+
      '<button class="primary" data-save="pdf">PDF 도면 저장</button><button class="secondary" data-save="dxf">편집용 DXF 저장</button>'+
      '<button class="secondary" data-save="svg">SVG 현재 장 저장</button><button class="secondary" data-save="json">설계 조건 및 분석 기록 저장</button><button class="secondary" data-save="step">원본 STEP 저장</button>'+
      '<p>정식 발행 전 설계자가 누락 치수, 공차와 가공성을 검토해야 합니다.</p><a href="/#write/cnc" target="_blank" rel="noopener">CNC 견적 신청 열기 ↗</a><p>견적 게시판에는 원본 STEP을 직접 첨부하세요.</p>')
    all('[data-save]').forEach(b=>b.onclick=async()=>{
      if(working||panelDraft||!doc||doc.basic||doc.pending.length)return
      const format=b.dataset.save
      const base=safeName()+'-DRAFT'
      try{
        if(format!=='step'&&format!=='json')return await saveSheet(format,doc,base,idx,b)
        if(format==='step')save(file.name,file,'application/step')
        if(format==='json')save(base+'.json',JSON.stringify({file:file.name,unit:'mm',status:'DRAFT',spec:{...spec,dimensions:doc.manual.map(({measurement,...d})=>({...d,
            view:measurement.a.view,from:[measurement.a.u,measurement.a.v],to:[measurement.b.u,measurement.b.v]}))},dimensionLimits:doc.limits,shafts:model.shafts,externalThreads:doc.threads,datumFeatures:doc.datums,
          fitSource:ReductFits.standard,faces:model.faces,volume:model.volume,area:model.area,min:model.min,max:model.max,warnings:model.warnings,
          holes:doc.holes.map(h=>{
            const c=spec.holes[h.id]
            return {...h,limits:c.fit?ReductFits.limits(h.diameter,c.fit):null,clearance:c.shaft?ReductFits.clearance(h.diameter,c.fit,c.shaft):null}
          })},null,2),'application/json')
      }catch(e){dom('modal').close();status(e.message,true)}
    })
  }
  dom('help').onclick=()=>pop('도면 작성 방법',
    '<ol><li>단일 솔리드 STEP 또는 STP를 열거나 이 화면에 놓으세요. 4 MiB까지 지원합니다.</li><li>‘기본 도면 추출’로 제3각법 도면을 바로 저장할 수 있습니다. 별도의 데이텀이나 홀 설정은 필요 없습니다.</li><li>2D 도면의 원이나 홀 표, 3D 모델의 원통 벽을 선택하세요. 홀 용도와 공차 등급을 지정할 수 있습니다.</li><li>탭은 CAD 지름이 호칭인지 밑구멍인지 확인하고 규격을 선택하세요. 관통홀은 전 길이를 기본값으로 표시합니다. 부분 탭은 시작면을, 막힌 홀은 공구 여유를 확인하고 ‘탭 적용’을 누르세요.</li><li>외부 원통을 선택해 수나사 호칭, 피치, 등급, 길이와 부분 나사의 시작면을 지정하고 ‘수나사 적용’을 누르세요. 단차축은 지정한 구간별 상세 장을 확인하세요.</li><li>‘치수 추가’로 같은 투상도의 두 점을 선택하세요. 수평·수직·두 점 거리를 고르고 치수선을 놓을 곳을 누른 뒤 ‘치수 넣기’를 누르세요. 위치 변경·공차·삭제는 추가한 치수 목록에서 할 수 있습니다. 괄호 안은 참고치수입니다.</li><li>2D 치수값을 누르거나 공차 탭에서 대상을 고른 뒤 대칭 또는 상하한 편차를 적용하세요. 미지시 일반공차는 별도 지시가 없는 해당 치수에만 적용합니다.</li><li>데이텀 탭에서 실제 지지면, 정렬면, 정지면을 차례로 선택하세요. 홀 축에 수직인 A면을 사용하면 위치도를 입력할 수 있습니다.</li><li>입력한 내용을 반영하려면 표제란과 투상법을 확인하고 ‘설정 도면 저장’을 누르세요. 도면은 드래그로 이동하고 휠 또는 확대 버튼으로 조절합니다.</li></ol><p>새 파일은 공차와 데이텀을 지정하지 않은 상태로 열립니다. 파일을 닫거나 새로고침하면 입력 내용이 사라집니다.</p>')
  dom('sources').onclick=()=>pop('적용 규격 및 범위',
    '<p><a href="https://www.iso.org/standard/45975.html" target="_blank" rel="noopener">ISO 286-1</a> · <a href="https://www.iso.org/standard/54915.html" target="_blank" rel="noopener">ISO 286-2:2010</a> 및 Cor 1:2013</p>'+
    '<p>호칭 지름 1~180 mm. 구멍 H7, H8, K7, N7과 축 h6, g6, k6, m6, p6의 한계치 및 지름 차를 계산합니다. 수치는 <a href="https://www.jpe-innovations.com/precision-point/preferred-fits/" target="_blank" rel="noopener">JPE</a>와 <a href="https://live-katalog.ganternorm.com/pdf/ganter/en/286-2.pdf" target="_blank" rel="noopener">Ganter</a> 공개 기술표를 대조했습니다.</p>'+
    '<p><a href="https://www.iso.org/standard/87855.html" target="_blank" rel="noopener">ISO 5459:2024</a> · <a href="https://www.iso.org/standard/66777.html" target="_blank" rel="noopener">ISO 1101:2017</a></p>'+
    '<p>직교 외곽 평면에 대한 기준 설정과 단순 홀 위치도 표기를 지원합니다. 기능상 적합성, 실측 데이텀의 설정 및 규격 전체의 준수 여부는 설계자가 확인해야 합니다.</p>'+
    '<p><a href="https://www.iso.org/standard/7748.html" target="_blank" rel="noopener">ISO 2768-1</a> · <a href="https://www.iso.org/standard/86908.html" target="_blank" rel="noopener">ISO 965-6:2025</a></p>'+
    '<p>개별공차와 미지시 일반공차는 설계자 지시입니다. 일반공차의 표 값은 자동 계산하지 않습니다. 미터 수나사는 도면에 지시하며 공차 등급별 한계치와 실제 가공 적합성은 별도 확인하세요.</p>'+
    '<p>각도 홀, 나사 형상, 단차와 자유곡면은 자동 치수가 누락될 수 있습니다. 투상 곡선은 선분으로 근사하며 모든 가공 치수를 보증하지 않습니다. 표시 치수는 mm 소수 다섯째 자리까지 반올림합니다.</p>'+
    '<p>웹에서는 STEP 원본을 브라우저 안에서 처리합니다. 정밀 분석 시 jsDelivr 또는 UNPKG에서 프로그램만 내려받아 무결성을 확인합니다. <a href="https://unpkg.com/replicad@1.2.2/LICENSE" target="_blank" rel="noreferrer">replicad</a> · <a href="https://unpkg.com/replicad-opencascadejs@1.2.1/LICENSE" target="_blank" rel="noreferrer">CAD 모듈 라이선스</a>. 별도 설치형 서버 환경에서만 동의 후 부품을 서버로 전송합니다.</p>')
  function newSpec(m,f){
    const s={copyId:ReductMark.id(),dimensions:[],threads:{},shaftFits:{},tolerances:{},angle:'3',date:new Date(Date.now()+32400000).toISOString().slice(0,10),name:f.name.replace(/\.(step|stp)$/i,'').slice(0,36),number:'',rev:'',material:'',finish:'',general:'',datums:[],holes:{}}
    for(const h of m.holes)s.holes[h.id]={role:'일반',fit:'',shaft:'',position:'',part:''}
    return s
  }
  function wasmModel(f){
    return new Promise((resolve,reject)=>{
      const worker=new Worker('/drawing/worker.mjs?v=5',{type:'module'})
      const end=()=>{clearTimeout(timer);worker.terminate()}
      const timer=setTimeout(()=>{end();reject(Error('분석 시간 초과입니다. 형상을 단순화해 주세요.'))},90000)
      worker.onmessage=e=>{
        end()
        if(e.data.error)reject(Error(e.data.error))
        else resolve(e.data.model)
      }
      worker.onerror=()=>{end();reject(Error('정밀 분석을 시작하지 못했습니다. 새로고침 후 다시 시도하세요.'))}
      worker.postMessage(f)
    })
  }
  const tapUndo=new Map()
  const localServer=!!document.querySelector('meta[name="red-native"]')
  if(localServer)dom('localNote').textContent='별도 설치판에서는 동의한 경우에만 로컬 서버로 STEP을 전송합니다.'
  function displayEditor(open){
    dom('start').hidden=open
    for(const id of ['editor','open','basic','download'])dom(id).hidden=!open
    dom('hint').textContent=open?'기본 도면은 제3각법으로 바로 추출합니다. 추가 치수·탭·수나사·공차·데이텀은 설정 도면에 반영됩니다.':'파일을 열고 기본 도면 추출을 누르면 제3각법 도면을 PDF 또는 DXF로 저장할 수 있습니다.'
  }
  function loading(text){
    dom('busy').textContent=text
    dom('startText').textContent=text
  }
  function resetEditor(){
    model=spec=file=doc=active=selectedFace=null
    shaftId=dimensionKey=manualPanel=movingId=null;panelDraft=false
    tab='hole'
    dom('surface').classList.remove('measuring')
    dom('dimensionTool').setAttribute('aria-pressed','false')
    dirty=false;idx=0;tapUndo.clear();viewer.load(null)
    dom('workspace').classList.remove('full')
    for(const id of ['fields','sheet','datums','holes','shafts','shaftCount','meta','pages','paperInfo','count','filename','dialogContent'])
      dom(id).replaceChildren()
    dom('filename').title=''
    dom('file').value=''
    dom('basic').disabled=dom('download').disabled=true
    displayEditor(false);status()
  }
  dom('reset').onclick=()=>{
    if(!working&&(!dirty||confirm('파일을 닫고 입력한 도면 설정을 지울까요?')))resetEditor()
  }
  async function analyze(f,precision=false){
    if(working||!f)return
    if(!/\.(stp|step)$/i.test(f.name)||!f.size||f.size>4194304)return status('4 MiB 이하의 STEP 또는 STP 파일을 선택하세요.',true)
    if(dirty&&!confirm(precision?'정밀 분석을 진행하면 입력한 도면 설정이 초기화됩니다. 계속할까요?':'현재 설정을 지우고 새 파일을 열까요?'))return
    working=true
    dom('open').disabled=dom('choose').disabled=true
    dom('startTitle').textContent=f.name
    loading('STEP 형상을 확인하고 있습니다.')
    dom('busy').hidden=false
    dom('basic').disabled=dom('download').disabled=true
    dom('options').inert=true;dom('tree').inert=true
    status()
    try{
      const text=await f.text()
      if(!text.trimStart().startsWith('ISO-10303-21;')||!text.includes('END-ISO-10303-21;'))throw Error('STEP 파일의 시작과 끝을 확인할 수 없습니다.')
      if(!logo){
        const r=await fetch('/quotes/reduct.svg')
        if(!r.ok)throw Error('공식 로고를 열 수 없습니다.')
        logo=new DOMParser().parseFromString(await r.text(),'image/svg+xml').querySelector('path')?.getAttribute('d')
      }
      let m
      if(!precision){
        try{m=ReductLocal.analyze(text)}catch{/* Precision fallback for complex parts. */}
      }
      const needsPrecision=!m
      if(needsPrecision){
        if(!localServer){
          loading('형상을 정밀하게 분석하고 있습니다…')
          m=await wasmModel(f)
        }else{
          if(!confirm('이 형상은 브라우저 분석 범위를 벗어납니다. 리덕트 서버로 원본 STEP을 전송해 정밀 분석할까요? 분석이 끝나면 임시 파일을 삭제합니다.'))return
          const res=await fetch('/api/drawing/analyze',{method:'POST',mode:'same-origin',redirect:'error',headers:{'Content-Type':'application/step','X-Reduct-Drawing':'1'},body:f,signal:AbortSignal.timeout(40000)})
          m=await res.json().catch(()=>null)
          if(!res.ok||!m?.views)throw Error(m?.error||'정밀 분석을 완료하지 못했습니다. 파일 형식과 연결 상태를 확인하세요.')
        }
      }
      // Only the exact same file can retain a validated external cylinder.
      if(precision&&file===f&&model?.round&&!m.round&&
         ['min','max'].every(key=>m[key].every((n,i)=>Math.abs(n-model[key][i])<1e-5))&&
         Math.abs(m.volume-model.volume)<1e-6*Math.max(1,model.volume)){
        m.round=model.round
      }
      // Canvas text uses the site's Korean typeface on the very first frame.
      if(document.fonts?.load){
        try{await document.fonts.load('400 100px Pretendard','무단 사용 및 배포 금지 Ø H7')}catch{/* System font fallback. */}
      }
      if(!m.shafts?.length&&m.round)m.shafts=[{...m.round,id:'S1',depth:m.max[m.round.axis]-m.min[m.round.axis]}]
      const initial=newSpec(m,f)
      manualPanel=movingId=null;tab='hole'
      shaftId=m.shafts?.[0]?.id
      const shaft=ReductTolerance.envelope(m)
      dimensionKey=m.round?'OD':shaft?shaft.id+'.diameter':'X'
      panelDraft=false
      model=m;file=f;tapUndo.clear();spec=initial;dirty=false;selectedFace=null;idx=0
      active=m.holes[0]?.id
      displayEditor(true)
      dom('tree').scrollTop=0
      viewer.load(m)
      dom('filename').textContent=dom('filename').title=f.name
      dom('meta').innerHTML=m.max.map((v,i)=>mm(v-m.min[i])).join(' × ')+' mm<br>'+fmt(f.size/1024)+' KB · 단일 솔리드'
      dom('precise').hidden=needsPrecision
      setMode('solid');magnify(0);show(active?'hole':shaftId?'shaft':'title');build()
    }catch(e){
      status(f.name+' 열기 실패 · '+(e.message||'파일을 확인하세요.')+(model?' 현재 화면은 이전 파일 '+file.name+'입니다.':''),true)
    }finally{
      dom('busy').hidden=true
      dom('startTitle').textContent='3D 파일을 여기에 놓으세요'
      dom('startText').textContent='STEP 또는 STP 파일 1개 · 단일 솔리드 · 최대 4 MiB'
      dom('open').disabled=dom('choose').disabled=false
      dom('options').inert=false;dom('tree').inert=false
      dom('basic').disabled=!model
      dom('download').disabled=!doc||doc.basic||!!doc.pending.length
      working=false
    }
  }
  dom('choose').onclick=dom('open').onclick=()=>{if(!working)dom('file').click()}
  dom('file').onchange=e=>{analyze(e.target.files[0]);e.target.value=''}
  function dragging(on){
    dom('drop').hidden=!on
    dom('start').classList.toggle('dragging',on)
  }
  document.addEventListener('dragover',e=>{e.preventDefault();dragging(!working)})
  document.addEventListener('dragleave',e=>{if(!e.relatedTarget)dragging(false)})
  document.addEventListener('drop',e=>{
    e.preventDefault();dragging(false)
    if(e.dataTransfer.files.length!==1)return status('파일을 한 개씩 열어 주세요.',true)
    analyze(e.dataTransfer.files[0])
  })
  dom('precise').onclick=()=>analyze(file,true)
})()
