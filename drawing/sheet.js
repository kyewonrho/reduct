// REDUCT drawing layout. Physical sheet coordinates are millimetres, +Y down.
;(function (root) {
  'use strict'
  const manual=root.ReductManual||require('./manual.js')
  const tolerance=root.ReductTolerance||require('./tolerance.js')
  const shaftRules=root.ReductShaft||require('./shaft.js')
  const fits = root.ReductFits || require('./fits.js')
  const names = ['right', 'front', 'top'], uv = [[1,2],[0,2],[0,1]]
  const letters = 'ABC', xyz = 'XYZ'
  const mm = n => String(+Number(n).toFixed(5))
  const signed = n => (n>0 ? '+' : '')+n.toFixed(3)
  const axes = face => xyz[face.axis]+(face.side===1?'+':'−')
  const sub = (a,b) => a.map((x,i)=>x-b[i])
  const norm = a => Math.hypot(...a)
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]
  const cross = (a,b) => a[0]*b[1]-a[1]*b[0]
  function gap(p,a,b) {
    const u=sub(b,a),v=sub(p,a),t=Math.max(0,Math.min(1,dot(u,v)/(dot(u,u)||1)))
    return Math.hypot(v[0]-t*u[0],v[1]-t*u[1])
  }
  function distance(a,b,c,d) {
    const u=sub(b,a), v=sub(d,c)
    if (cross(u,sub(c,a))*cross(u,sub(d,a))<0 && cross(v,sub(a,c))*cross(v,sub(b,c))<0) return 0
    return Math.min(gap(a,c,d),gap(b,c,d),gap(c,a,b),gap(d,a,b))
  }
  function segs(points) {
    return points.slice(1).map((p,i)=>[points[i],p])
  }
  function bounds(x,y,w,h) {
    return [[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]]
  }
  function ring(x,y,r) {
    return Array.from({length:49},(_,i)=>[x+r*Math.cos(i*Math.PI/24), y+r*Math.sin(i*Math.PI/24)])
  }
  function datumSystem(model,spec) {
    const ids=spec.datums || []
    const result=ids.map(id=>model.faces.find(f=>f.id===id))
    if(ids.length>3||result.some((f,i)=>!f || f.area<=0 || f.axis<0 || f.axis>2 ||
       Math.abs(f.at-(f.side===1?model.max:model.min)[f.axis])>0.00001 ||
       result.slice(0,i).some(other=>other.axis===f.axis)))
      throw Error('데이텀은 서로 직교하는 실제 지지 평면을 A, B, C 순서대로 선택하세요.')
    return result
  }
  // Selected cut-tap drill references (not limits or a fit check). Haas
  // Machinist’s CNC Reference Guide, 2024, Metric Taps, printed pp. 8–9.
  const metric=[
    [1.6,.35,1.25],[2,.4,1.6],[2.5,.45,2.05],[3,.5,2.5],[3.5,.6,2.9],[4,.7,3.3],
    [5,.8,4.2],[6,1,5],[7,1,6],[8,1.25,6.75],[8,1,7],[10,1.5,8.5],[10,1.25,8.75],
    [12,1.75,10.2],[12,1.25,10.8],[14,2,12],[14,1.5,12.5],[16,2,14],[16,1.5,14.5],
    [18,2.5,15.5],[18,1.5,16.5],[20,2.5,17.5],[20,1.5,18.5],[22,2.5,19.5],[22,1.5,20.5],
    [24,3,21],[24,2,22],[27,3,24],[27,2,25],[30,3.5,26.5],[30,2,28],[36,4,32],[36,3,33]
  ].map(([major,pitch,drill])=>Object.freeze({major,pitch,drill}))
  const equal=(a,b)=>Math.abs(a-b)<=1e-6
  const tapChoices=h=>[...metric.filter(r=>equal(r.drill,h.diameter)),...metric.filter(r=>equal(r.major,h.diameter))]
  function tapState(h,c){
    const major=+c.major,pitch=+c.pitch,d=+c.threadDepth
    const fail=(field,error)=>({field,error})
    const number=n=>Number.isFinite(n)&&n>=.00001&&n<=10000&&Math.abs(+mm(n)-n)<1e-9
    if(h.through!==true&&h.through!==false)return fail('role','단차 또는 교차 구간입니다. 관통 여부를 확인할 수 있는 단순 홀을 선택하세요.')
    if(c.fit||c.shaft)return fail('fit','나사와 평활 구멍 끼워맞춤 공차는 동시에 적용할 수 없습니다.')
    if(!number(major))return fail('major','탭 규격을 선택하거나 M 호칭 지름을 입력하세요.')
    if(major<h.diameter-1e-6)return fail('major','M'+mm(major)+'은 CAD 구멍 Ø'+mm(h.diameter)+'보다 작습니다. 더 작은 구멍을 선택하거나 호칭 지름을 확인하세요.')
    if(!number(pitch)||pitch>=major)return fail('pitch','피치는 0보다 크고 호칭 지름보다 작아야 합니다. 단위는 mm입니다.')
    if(!number(d))return fail('threadDepth','유효 나사 깊이를 mm 단위로 입력하세요.')
    const length=+mm(h.depth)
    if(d>length+1e-6)return fail('threadDepth','유효 깊이 '+mm(d)+' mm가 원통 길이 '+mm(h.depth)+' mm를 초과합니다.')
    const full=h.through&&equal(d,length)
    if(!h.through&&equal(d,length))return fail('threadDepth','막힌 홀의 공구 여유가 없습니다. 유효 깊이를 '+mm(h.depth)+' mm보다 작게 입력하세요.')
    if(h.through&&!full&&!['+','-'].includes(c.threadSide))return fail('threadSide','부분 탭은 가공을 시작할 면을 선택하세요.')
    if(c.grade&&!['6H','7H','6G'].includes(c.grade))return fail('grade','내부 나사 등급을 확인하세요.')
    const ref=metric.find(r=>equal(r.major,major)&&equal(r.pitch,pitch))
    const nominal=equal(major,h.diameter)
    const callout='M'+mm(major)+'×'+mm(pitch)+(c.grade?'-'+c.grade:'')+(c.left?' LH':'')
    return {error:'',field:'',full,nominal,drill:ref?.drill,mismatch:!!ref&&!nominal&&!equal(ref.drill,h.diameter),
      remaining:+mm(length-d),callout}
  }
  function dimension(h,s,datums,preview,pending) {
    const pair=uv[h.axis]
    const coord=pair.map(k=>{
      const f=datums.find(d=>d.axis===k)
      return Math.abs(h.center[k]-(f?f.at:s.min[k]))
    })
    const cfg=s.holes[h.id]||{}
    const number = n=>Number.isFinite(+n) && +n>0 && +n<=10000
    const hasPosition=cfg.position!==undefined && cfg.position!==''
    if(hasPosition && (!number(cfg.position)||+cfg.position<.00001||datums.length!==3||datums[0].axis!==h.axis||h.through===null))
      throw Error(h.id+' 위치도는 홀 축에 수직인 A면과 직교하는 B·C면 및 양수인 공차역 지름이 필요합니다.')
    const tapped=cfg.role==='탭'
    let callout='Ø'+mm(h.diameter), note=''
    if(tapped){
      const tap=tapState(h,cfg)
      if(tap.error||cfg.threadCheck!==true){
        if(!preview)throw Error(h.id+' '+(tap.error||'밑구멍과 공구 여유를 확인한 뒤 탭 적용을 누르세요.'))
        pending.push(h.id)
      }
      if(tap.error)note='탭 입력 중'
      else{
        callout=tap.callout
        note=(tap.full?'THRU':'T '+mm(cfg.threadDepth))+' / CAD Ø'+mm(h.diameter)
      }
    } else if (cfg.fit) {
      if(!fits.holes.includes(cfg.fit))throw Error('구멍 등급을 확인하세요.')
      const lim=fits.limits(h.diameter,cfg.fit)
      callout+=' '+cfg.fit
      note=signed(lim.upper)+' / '+signed(lim.lower)
      if(cfg.shaft) {
        if(cfg.role==='베어링')throw Error('베어링 외륜은 일반 축 등급으로 계산할 수 없습니다.')
        fits.clearance(h.diameter,cfg.fit,cfg.shaft)
      }
    } else if (cfg.shaft)throw Error('구멍 등급을 먼저 선택하세요.')
    if(cfg.role==='베어링'&&!cfg.part?.trim())throw Error(h.id+' 베어링 제조사와 품번을 입력하세요.')
    const depth=h.through===true?'THRU':(h.through===null?'SEG ':xyz[h.axis]+(h.entry===1?'+ ':'- '))+mm(h.depth)
    const partial=tapped&&h.through&&+cfg.threadDepth<+mm(h.depth)-1e-6&&['+','-'].includes(cfg.threadSide)
    return {coord,callout,note,depth:partial?'BORE THRU · '+xyz[h.axis]+cfg.threadSide:depth,
      position:hasPosition?mm(cfg.position):'',role:pending.includes(h.id)?'탭 미적용':cfg.role||'일반',part:cfg.part||''}
  }
  // A basic drawing deliberately reads no editor draft, tolerances, or datum
  // selections. The STEP projections stay intact even without a single plane.
  function basicDrawing(model,settings,logoPath){
    const {name,number,date,rev,material,finish,copyId}=settings
    const spec={name,number,date,rev,material,finish,copyId,angle:'3',datums:[],holes:{}}
    if(model.holes.length<=120){
      const standard=draw(model,spec,logoPath,{basic:true})
      if(!standard.issues.length)return standard
    }
    // A densely drilled part may not admit separate leaders at A4 scale.
    // Omit the complete schedule instead of showing unreferenced partial rows.
    return draw(model,spec,logoPath,{basic:true,outlineOnly:true})
  }
  function draw(model,spec,logoPath,{preview=false,basic=false,outlineOnly=false}={}) {
    const pending=[]
    const datums=datumSystem(model,spec)
    const limits=tolerance.resolve(model,spec)
    const threads=shaftRules.resolve(model,spec)
    const size=sub(model.max,model.min)
    const shaftRows=basic||model.round?[]:(model.shafts||[]).filter(s=>
      threads[s.id]||spec.shaftFits?.[s.id]||limits[s.id+'.diameter']||limits[s.id+'.depth'])
    const envelope=tolerance.envelope(model)
    const single=model.round?model.shafts?.[0]?.id||'S1':envelope?.id
    for(const s of model.shafts||[]){
      const thread=threads[s.id]
      const length=limits[model.round?xyz[s.axis]:s.id+'.depth']
      if(thread&&!thread.full&&length&&thread.length>=length.min)
        throw Error(s.id+' 부분 수나사 길이는 원통 구간의 최소 길이보다 짧아야 합니다.')
    }
    const lengthLabel=s=>{
      const t=threads[s.id]
      return t.full?'전체 길이':'L '+mm(t.length)+'  /  '+xyz[s.axis]+t.side+' 끝에서'
    }
    const suffix=key=>limits[key]?' '+limits[key].text:''
    const decimal=n=>(n>0?'+':'')+mm(n)
    const individual=(o,key)=>{if(key)o.dimKey=key}

    const holes=outlineOnly?[]:model.holes.map(h=>({...h,...dimension(h,{...spec,min:model.min},datums,preview,pending)}))
    const first=spec.angle==='1'
    // Leave separate bands for the three overall dimensions, datum tags, rows and leader routes.
    const fit=Math.min(134/(size[0]+size[1]),100/(size[1]+size[2]))
    const scale=[100,50,20,10,5,2,1,.5,.2,.1,.05,.02,.01,.005,.002,.001].find(n=>n<=fit)
    if(!scale)throw Error('이 모델을 A4 용지에 배치할 수 없습니다.')
    const scaleName=scale>=1?scale+':1':'1:'+Math.round(1/scale)
    const [w,d,h]=size.map(v=>scale*v)
    const left=24+(134-w-d)/2, high=29+(100-d-h)/2
    const frontY=first?high:high+d+27
    const topY=first?high+h+27:high
    const frontX=first?left+d+20:left
    const views=[
      {x:first?left:left+w+20,y:frontY,w:d,h},
      {x:frontX,y:frontY,w,h},
      {x:frontX,y:topY,w,h:d}
    ]
    const xy=(k,p)=>[views[k].x+(p[0]-model.min[uv[k][0]])*scale,views[k].y+(model.max[uv[k][1]]-p[1])*scale]
    const center=h=>xy(h.axis,uv[h.axis].map(k=>h.center[k]))
    const pages=[], maps=[], issues=[], groups=[]
    let page=[]
    const line=(points,layer='FRAME',width=.18,more={})=>page.push({type:'line',points,width,layer,...more})
    const seg=(x,y,a,b,l,t)=>line([[x,y],[a,b]],l,t)
    const box=(x,y,w,h,l,t)=>line(bounds(x,y,w,h),l,t)
    const text=(x,y,str,size=2.6,maxWidth=45,align='middle',layer='TEXT',angle=0,color='#161616')=>
      page.push({type:'text',x,y,text:String(str),size,maxWidth,align,angle,layer,color})
    const dimensionText=(key,...args)=>{
      text(...args)
      individual(page[page.length-1],key)
    }
    function logo(x,y,width,angle=0,watermark=false){
      const a=angle*Math.PI/180
      if(!logoPath?.includes('M '))throw Error('공식 로고 파일을 불러오지 못했습니다.')
      // Reuse the exact linear subpaths in /quotes/reduct.svg, preserving the D counter.
      const paths=logoPath.split(/Z/i).filter(p=>p.trim()).map(p=>p.match(/-?\d+(?:\.\d+)?/g).map(Number))
      if(paths.length!==9)throw Error('공식 로고 형식을 확인하세요.')
      for(const [i,path] of paths.entries()){
        const pts=[]
        for(let j=0;j<path.length;j+=2){
          const u=(path[j]-240)*width/480,v=(path[j+1]-31.5)*width/480
          pts.push([x+u*Math.cos(a)-v*Math.sin(a),y+v*Math.cos(a)+u*Math.sin(a)])
        }
        line(pts,watermark?'REDUCT_WATERMARK':'LOGO',.1,{fill:true,color:i===6?'#ffffff':watermark?'#eeeeee':'#131313'})
      }
    }
    const layer='REDUCT_WATERMARK'
    const copyId=/^RD-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/.test(spec.copyId)?spec.copyId:''
    // Use the actual view centres even for a very thin part. Never add any
    // watermark geometry to VISIBLE, HIDDEN, the datum or dimension layers.
    function imprint({x,y,w,h},index){
      const variation=copyId?parseInt(copyId.replace(/-/g,'')[2+index],16):8
      const angle=-20-(variation%7), a=angle*Math.PI/180
      const width=Math.max(24,Math.min(70,w*.78+14,(h+22)*1.26))
      const cx=x+w/2+(variation-7.5)*Math.min(.32,w/80), cy=y+h/2-2
      const label=(delta,caption,size,color,group)=>{
        text(cx-Math.sin(a)*delta,cy+Math.cos(a)*delta,caption,size,width,'middle',group,angle,color)
      }
      logo(cx,cy,width,angle,true)
      label(width*.067+2.3,'무단 사용 및 배포 금지',Math.min(3.5,width*.08),'#dbdbdb',layer)
      label(width*.067+5.9,copyId||'REDUCT',Math.min(2.6,width*.071),'#cecece','SHEET_NOTE')
    }
    const base=()=>{
      views.forEach(imprint)
      imprint({x:213.5,y:26,w:54,h:36},3)
      box(6,6,285,198,'FRAME',.34)
      for(let i=0;i<6;i++) {
        const x=6+i*47.5
        for(const y of [3,207])text(x+23.75,y,i+1,2.25)
        if(i)for(const y of [0,204])seg(x,y,x,y+6)
      }
      for(let i=0;i<4;i++){
        const y=6+i*49.5
        for(const x of [3,294])text(x,y+24.75,'ABCD'[i],2.25)
        if(i)for(const x of [0,291])seg(x,y,x+6,y)
      }
      box(190,6,101,16)
      for(const x of [204,228,279])seg(x,6,x,22)
      seg(190,12,291,12)
      ;['REV','DATE','REVISION','CK'].forEach((v,i)=>text([197,216,253.5,285][i],9,v,2.15))
      ;[spec.rev||'-',spec.date||'-','DRAFT / '+(copyId||'DESIGN REVIEW'),'-'].forEach((v,i)=>text([197,216,253.5,285][i],17,v,2.5,[12,22,48,10][i]))
      box(190,165,101,39)
      for(const y of [175,185,194])seg(190,y,291,y)
      seg(249,165,249,204)
      const cell=(x,y,label,val,width)=>{
        text(x+1.8,y+2.25,label,1.88,width-3.6,'start')
        text(x+width/2,y+6.8,val||'-',2.85,width-4)
      }
      cell(190,165,'PART NAME',spec.name,59)
      cell(249,165,'MATERIAL',spec.material,42)
      cell(190,175,'DRAWING NO.',spec.number,59)
      cell(249,175,'FINISH',spec.finish,42)
      cell(190,185,'PROJECTION',first?'1st ANGLE':'3rd ANGLE',29)
      seg(219,185,219,194)
      cell(219,185,'SCALE',scaleName,30)
      cell(249,185,'SIZE / UNIT','A4  /  mm',42)
      cell(190,194,'SHEET','@sheet',29)
      seg(219,194,219,204)
      cell(219,194,'STATUS',basic?'BASIC DRAFT':'DRAFT',30)
      logo(270,199,34)
      text(9,199.3,'검토용 도면 · 제작 사용 금지    /    DRAFT - NOT FOR MANUFACTURING',2.7,123,'start','SHEET_NOTE')
      text(187,199.3,'REDUCT   /   무단 사용 및 배포 금지',2.25,52,'end','TEXT')
      seg(6,194,190,194)
      text(9,182,'NOTE',2.4,20,'start')
      if(copyId)text(187,182,'REDUCT   /   '+copyId,2.15,54,'end','FRAME')
      text(9,186.5,'1. 치수는 mm 단위입니다. 축척으로 치수를 판독하지 마십시오. 미지시 형상은 원본 STEP과 대조하십시오.',2.22,177,'start')
      text(9,191,spec.general?
        '2. 일반공차는 개별 지시가 없는 해당 치수에만 적용합니다. 끼워맞춤·나사 규격·이론정확치수·참고치수는 제외합니다.':
        '2. 공차 미지정 치수는 설계자 확인이 필요합니다.  SEG = 원통 구간 길이, T = 유효 나사 깊이.',2.22,177,'start')
      if(basic){
        text(191,155,'기본 도면   /   제3각법   /   CAD 형상 기준',2.6,98,'start')
        text(191,160,'추가 치수·탭·수나사·공차·데이텀은 제외합니다.',2.35,98,'start')
        return
      }
      text(191,155,(spec.outerFit||Object.values(spec.shaftFits||{}).some(Boolean)||holes.some(f=>spec.holes[f.id]?.fit))?'LIMITS   /   ISO 286-2:2010 + Cor 1:2013  (mm)':'개별공차 우선    /    편차 순서  상한 · 하한   (mm)',2.35,98,'start')
      text(191,160,'미지시 일반공차   /   '+(spec.general?.trim()||'지정 없음'),2.45,98,'start')
    }
    function viewsAndDims(){
      for(let k=0;k<3;k++){
        const v=model.views[names[k]]
        for(const p of v.hidden)line(p.map(pt=>xy(k,pt)),'HIDDEN',.16,{dash:[2,1]})
        for(const p of v.visible)line(p.map(pt=>xy(k,pt)),'VISIBLE',.35)
      }
      const iso=model.views.iso.visible, low=[Infinity,Infinity], high=[-Infinity,-Infinity]
      for(const p of iso)for(const q of p)for(let k=0;k<2;k++){low[k]=Math.min(low[k],q[k]);high[k]=Math.max(high[k],q[k])}
      const z=Math.min(78/(high[0]-low[0]),36/(high[1]-low[1]))
      for(const p of iso)line(p.map(([x,y])=>[240.5+(x-(high[0]+low[0])/2)*z,44-(y-(high[1]+low[1])/2)*z]),'ISO_VIEW',.26)
      text(240.5,66,'ISOMETRIC   /   NTS',2.2)
      function dim(key,x,y,length,num,vertical=false,dir=1,od=false){
        const pt=(u,v)=>vertical?[x+dir*v,y+u]:[x+u,y+dir*v]
        const l='DIMENSION',offset=vertical?0:5
        for(const u of [0,length])line([pt(u,1),pt(u,11.4+offset)],l,.16)
        const outer=length<9, r=outer?4:0
        line([pt(-r,10+offset),pt(length+r,10+offset)],l)
        for(const u of [0,length]){
          const end=u+(u===0?1:-1)*(outer?-1:1)*2.5
          line([pt(u,10+offset),pt(end,9.56+offset),pt(end,10.44+offset)],l,.1,{fill:true})
        }
        const target=od?(envelope?envelope.id+'.diameter':'OD'):key
        const tol=limits[target], odCode=od&&(envelope?spec.shaftFits?.[single]:spec.outerFit), thread=od&&threads[single]
        const t=pt(length/2,(vertical?12.8:13.2)+offset)
        const label=thread?thread.callout:(od?'Ø':'')+mm(num)+(odCode?' '+odCode:'')
        const cap=Math.min(33,Math.max(21,length+13))
        dimensionText(target,...t,label,3.2,cap,'middle',l,vertical?-90:0)
        let subline=tol?.text
        if(odCode){
          if(!fits.shafts.includes(odCode))throw Error('외경 축 등급을 확인하세요.')
          const limit=fits.limits(num,odCode)
          subline=signed(limit.upper)+' / '+signed(limit.lower)
        }
        if(thread)subline=lengthLabel(envelope||model.shafts?.[0]||{axis:model.round.axis,id:single})
        if(subline)dimensionText(target,...pt(length/2,(vertical?15.85:17.05)+offset),subline,2.35,cap,'middle',l,vertical?-90:0)
      }
      // One horizontal dimension per front/side view and one vertical dimension on the outside.
      const y=frontY+(first?0:h)
      const ax=model.round?.axis??envelope?.axis
      dim('X',frontX,y,w,size[0],false,first?-1:1,ax===1||ax===2)
      if(ax!==2)dim('Y',views[0].x,y,d,size[1],false,first?-1:1,ax===0)
      // Both elevations share the Z extent. Keep the height at the left of
      // the leftmost elevation so its text never reaches the hole schedule.
      if(ax===undefined||ax===2)dim('Z',left,frontY,h,size[2],true,-1)
      datums.forEach((f,i)=>{
        const k=f.axis===2?1:2, [x,y]=xy(k,uv[k].map(a=>f.center[a]))
        let dx=f.axis===0?f.side:0,dy=f.axis===0?0:-f.side
        const at=(m,n=0)=>[x+m*dx-n*dy,y+m*dy+n*dx]
        const L='DATUM'
        line([at(0,-1.45),at(0,1.45),at(2.5)],L,.18,{fill:true})
        line([at(2.5),at(6)],L,.25)
        const [a,b]=at(9)
        box(a-3,b-3,6,6,L,.26)
        text(a,b,letters[i],3.6,5,'middle',L)
      })
    }
    function schedule(rows){
      if(outlineOnly){
        text(240.5,90,'홀 상세 치수 생략',3.2,90)
        text(240.5,96,'홀 및 가공 세부 형상은 원본 STEP을 확인하세요.',2.45,96)
        return
      }
      if(!rows.length){
        // Use a single unruled note so no empty schedule column crosses it.
        text(240.5,88,'인식된 원형 홀 없음 · 원본 확인',2.5,95)
        return
      }
      const x=190,y=70
      const refs=[0,1,2].map(k=>{
        const f=datums.find(f=>f.axis===k)
        return xyz[k]+' '+(f?letters[datums.indexOf(f)]+(f.side===1?'(-)':'(+)'):'MIN(+)')
      })
      text(191,72.5,'HOLES    /    '+refs.join('     ')+'     /     mm',2.35,98,'start')
      const cols=[190,199,226,252,291]
      const end=81+Math.max(1,rows.length)*11.6
      box(x,75,101,end-75)
      for(let i=1;i<4;i++)seg(cols[i],75,cols[i],end)
      ;['ID','DIAMETER','LOCATION','DEPTH  /  CONTROL'].forEach((v,i)=>text((cols[i]+cols[i+1])/2,78,v,2.05,cols[i+1]-cols[i]-1))
      seg(190,81,291,81)
      for(const [idx,h] of rows.entries()){
        const top=81+idx*11.6,cy=top+5.8
        if(idx)seg(190,top,291,top)
        text(194.5,cy,h.id,2.8,8)
        const key=h.id+'.',t=limits[key+'threadDepth']
        const tap=spec.holes[h.id]?.role==='탭'
        dimensionText(tap?null:key+'diameter',212.5,cy-2.2,h.callout,2.8,25)
        const note=t?'T '+mm(spec.holes[h.id].threadDepth)+' '+t.text:limits[key+'diameter']?.text||h.note||'-'
        dimensionText(t?key+'threadDepth':tap?null:key+'diameter',212.5,cy+2.1,note,2.2,25)
        for(const [j,a] of uv[h.axis].entries()){
          const yy=cy+(j?2.55:-2.55)
          text(229.5,yy,xyz[a],2.35,4)
          const coordKey=key+xyz[a], deviation=limits[coordKey]
          if(deviation&&deviation.upper!==-deviation.lower){
            dimensionText(coordKey,236.9,yy,mm(h.coord[j]),2.4,9.8)
            dimensionText(coordKey,246.4,yy-1.03,decimal(deviation.upper),1.92,8.7)
            dimensionText(coordKey,246.4,yy+1.03,decimal(deviation.lower),1.92,8.7)
          }else dimensionText(coordKey,241,yy,mm(h.coord[j])+suffix(coordKey),2.5,deviation?18.5:16)
          if(h.position)box(232.3,yy-2.08,17.4,4.16,'BASIC')
        }
        const role=h.part||h.role
        const blind=h.through===false
        const depthText=h.depth+suffix(key+'depth')
        dimensionText(blind?key+'depth':null,271.5,cy-2.65,depthText+'   '+role,2.3,37)
        if(h.position){
          const top=cy-.25,L='POSITION'
          box(253.5,top,36,5,L,.22)
          for(const x of [259,274.5,279.5,284.5])seg(x,top,x,top+5,L,.22)
          const y=top+2.5
          line(ring(256.25,y,1.25),L,.2)
          seg(254.3,y,258.2,y,L,.2)
          seg(256.25,y-1.96,256.25,y+1.96,L,.2)
          text(266.75,y,'Ø'+h.position,2.5,14,'middle',L)
          for(let i=0;i<3;i++)text(277+i*5,y,letters[i],2.8,4,'middle',L)
        }else{
          text(271.5,cy+2.1,'AXIS '+xyz[h.axis]+(spec.holes[h.id]?.shaft?'    REF SHAFT '+spec.holes[h.id].shaft:''),2.2,36)
        }
      }
    }
    // Keep the shaft detail separate from the bore schedule and its leaders.
    // Identifying coordinates refer to the original STEP minimum corner.
    function shaftDetail(s){
      const id=s.id,thread=threads[id],grade=spec.shaftFits?.[id],axis=xyz[s.axis]
      const start=s.center[s.axis]-s.depth/2-model.min[s.axis]
      const axes=uv[s.axis].map(i=>xyz[i]+' '+mm(s.center[i]-model.min[i])).join('    /    ')
      const key=id+'.diameter', lenKey=id+'.depth'
      const od='Ø'+mm(s.diameter)
      let deviations=limits[key]?.text
      if(grade){
        if(!fits.shafts.includes(grade))throw Error(id+' 축 등급을 확인하세요.')
        const fit=fits.limits(s.diameter,grade)
        deviations=signed(fit.upper)+' / '+signed(fit.lower)
      }
      const col=240.5
      text(191,72.5,'외부 원통   /   '+id+'    ·    '+axis+'축    /    mm',2.6,98,'start')
      box(190,75,101,75)
      for(const y of [86,98,110,122,138])seg(190,y,291,y)
      text(col,80.5,thread?'수나사     '+thread.callout:'외경     '+od+(grade?' '+grade:''),3.6,97)
      dimensionText(key,col,92,thread?'나사 길이     '+lengthLabel(s):'외경 편차     '+(deviations||'개별 지시 없음'),2.8,96)
      dimensionText(lenKey,col,104,'원통 구간 길이     '+mm(s.depth)+suffix(lenKey),2.8,96)
      text(col,116,'축 중심 (참고)     '+axes,2.65,96)
      text(col,127,axis+' 구간 (참고)     '+mm(start)+'  ~  '+mm(start+s.depth),2.7,96)
      text(col,133,'위치 기준  /  STEP 각 축 최솟값에서 양의 방향',2.35,96)
      text(col,144,thread?'원본 CAD 외경 (참고)   '+od+'    /    나사 끝단·공구 여유 확인':'표시한 축 구간과 실제 조립 조건을 확인하세요.',2.35,96)
    }
    const anchors = holes.map(h=>({id:h.id,xy:center(h),r:h.diameter*scale/2}))
    const routes = []
    function candidate(anchor,obs){
      const [x,y]=anchor.xy,r=anchor.r
      // Only 2D annotations block a leader shaft. A leader may cross the part outline,
      // but its label may not cover any edge, extension, centre, datum or other label.
      const len=anchor.id.length*1.9+1
      for(const length of [5,8,12,17,24,33,44,58,72])for(const a of [-45,45,-135,135,-30,30,-150,150,-65,65,-115,115,-16,16,-164,164]){
        const u=Math.cos(a*Math.PI/180),v=Math.sin(a*Math.PI/180),side=Math.sign(u)
        if(anchor.normal&&u*anchor.normal[0]+v*anchor.normal[1]<.43)continue
        const tip=[x+u*r,y+v*r],elbow=[x+u*(r+length),y+v*(r+length)]
        const end=[elbow[0]+side*(len+1.4),elbow[1]]
        const cx=end[0]-side*len/2,cy=end[1]-2.12
        const area=bounds(cx-len/2-.5,cy-1.8,len+1,4.5)
        if([...area,tip,elbow].some(([x,y])=>x<8||x>188||y<8||y>178))continue
        const parts=[[tip,elbow],[elbow,end]]
        if(obs.some(([c,d])=>parts.some(([a,b])=>distance(a,b,c,d)<.85)))continue
        if(anchors.some(z=>z!==anchor && norm(sub(z.xy,anchor.xy))>.0001 &&
          parts.some(([p,q])=>gap(z.xy,p,q)<z.r+.6)))continue
        const rect=segs(area)
        if(geometry.some(([p,q])=>Math.min(p[0],q[0])<=area[1][0] && Math.max(p[0],q[0])>=area[0][0] &&
          Math.min(p[1],q[1])<=area[2][1] && Math.max(p[1],q[1])>=area[0][1] &&
          ((p[0]>=area[0][0]&&p[0]<=area[1][0]&&p[1]>=area[0][1]&&p[1]<=area[2][1])||
           rect.some(([a,b])=>distance(a,b,p,q)<.25))))continue
        if(obs.some(([c,d])=>rect.some(([a,b])=>distance(a,b,c,d)<.85)))continue
        if(anchors.some(z=>norm(sub(z.xy,[cx,cy]))<z.r+len/2))continue
        return {tip,elbow,end,cx,cy,u,v,occupied:[...parts,...rect]}
      }
    }
    // Attach a shaft label only on a matching visible silhouette. A fully
    // occluded segment retains the unambiguous location in its detail table.
    function shaftLeader(shaft){
      const {id,axis,center,diameter,depth}=shaft
      const t=threads[id]
      for(const k of [1,2,0]){
        if(axis===k)continue
        const plane=uv[k],radial=plane.find(a=>a!==axis)
        for(const side of [1,-1]){
          const normal=plane.map((a,j)=>a===axis?0:side*(j?-1:1))
          for(const fraction of [.5,.28,.72]){
            const d=t&&!t.full?(t.side==='+'?1:-1)*(depth/2-t.length*fraction):depth*(fraction-.5)
            const p=plane.map(a=>center[a]+(a===radial?side*diameter/2:d))
            const tip=xy(k,p)
            const visible=model.views[names[k]].visible.some(poly=>poly.some((a,i)=>{
              if(!i)return false
              const b=poly[i-1],j=plane.indexOf(radial)
              return Math.abs(a[j]-p[j])<1e-5&&Math.abs(b[j]-p[j])<1e-5&&
                Math.min(a[1-j],b[1-j])-1e-6<=p[1-j]&&Math.max(a[1-j],b[1-j])+1e-6>=p[1-j]
            }))
            if(!visible)continue
            const route=candidate({id,xy:tip,r:0,normal},reserved)
            if(!route)continue
            const {elbow,end,u,v,cx,cy}=route
            const wing=n=>[tip[0]+2*u-n*v,tip[1]+2*v+n*u]
            line([tip,elbow,end],'LEADER',.2)
            line([tip,wing(.38),wing(-.38)],'LEADER',.1,{fill:true})
            text(cx,cy,id,2.9,11,'middle','LEADER')
            return [{id,tip,elbow,end,cx,cy}]
          }
        }
      }
      return []
    }
    const geometry=[],reserved=[]
    function reserve(){
      for(const p of page) {
        if(p.type==='line'){
          if(['VISIBLE','HIDDEN','CENTER'].includes(p.layer))geometry.push(...segs(p.points))
          if(['DIMENSION','DATUM'].includes(p.layer))reserved.push(...segs(p.points))
        }else if(['DIMENSION','DATUM'].includes(p.layer)){
          const w=Math.min(p.maxWidth,p.text.length*2.3+1)
          const [a,b]=p.angle?[5,w]:[w,5]
          reserved.push(...segs(bounds(p.x-a/2,p.y-b/2,a,b)))
        }
      }
    }
    function centerLines(){
      const seen=new Set()
      const all=anchors.slice()
      if(model.round)all.push({xy:center(model.round),r:model.round.diameter*scale/2})
      for(const z of all.sort((a,b)=>b.r-a.r)){
        const [x,y]=z.xy,key=[mm(x),mm(y)].join(',')
        if(seen.has(key))continue
        seen.add(key)
        const r=z.r+Math.min(1.3,z.r*.2)
        for(let j=0;j<2;j++)
          line(j?[[x,y-r],[x,y+r]]:[[x-r,y],[x+r,y]],'CENTER',.13,{dash:[4,1,.7,1]})
      }
    }
    if(holes.length>120)throw Error('홀 120개 이하 부품만 지원합니다.')
    viewsAndDims()
    centerLines()
    reserve()
    const template=page
    let leftOver=holes.slice()
    if(holes.length||!shaftRows.length)do{
      const occupied=reserved.slice(), rows=[],leaders=[]
      page=[]
      const repeated=new Set()
      for(const h of leftOver){
        const z=anchors.find(a=>a.id===h.id),key=z.xy.map(mm).join(',')
        if(repeated.has(key))continue
        const route=candidate(z,occupied)
        if(!route&&rows.length)continue
        if(!route){
          issues.push(h.id+' 지시선을 안전하게 배치할 수 없습니다. 도면 출력을 중지했습니다.')
          rows.push(h)
          break
        }
        const {tip,elbow,end,cx,cy,u,v}=route
        const limit=2
        const arrowPoint=s=>[tip[0]+limit*u-s*v,tip[1]+limit*v+s*u]
        line([tip,elbow,end],'LEADER',.2)
        line([tip,arrowPoint(.38),arrowPoint(-.38)],'LEADER',.1,{fill:true})
        text(cx,cy,h.id,2.9,11,'middle','LEADER')
        leaders.push({id:h.id,tip,elbow,end,cx,cy})
        occupied.push(...route.occupied)
        rows.push(h)
        repeated.add(key)
        if(rows.length>=6)break
      }
      const annotations=page
      page=[]
      base()
      page.push(...template,...annotations)
      schedule(rows)
      pages.push(page)
      groups.push(rows.map(h=>h.id))
      routes.push(leaders)
      maps.push(rows.map((h,i)=>({...anchors.find(z=>z.id===h.id),row:81+i*11.6})))
      leftOver=leftOver.filter(h=>!rows.includes(h))
    }while(leftOver.length)
    for(const shaft of shaftRows){
      page=[]
      base()
      page.push(...template)
      shaftDetail(shaft)
      groups.push([shaft.id])
      pages.push(page)
      routes.push(shaftLeader(shaft))
      maps.push([])
    }
    pages.forEach((p,i)=>{p.find(o=>o.text==='@sheet'&&o.x===204.5&&o.y>200).text=(i+1)+' / '+pages.length})
    return manual.compose(model,spec,{pages,maps,groups,routes,views,issues,scale,datums,holes,pending,basic,outlineOnly,copyId,limits,threads,angle:first?'1':'3'})
  }
  const api={draw,basicDrawing,datumSystem,axes,mm,signed,distance,tapChoices,tapState}
  if(typeof module==='object'&&module.exports)module.exports=api
  else root.ReductSheet=api
})(globalThis)
