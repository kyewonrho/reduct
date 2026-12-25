// Sheet-space collision checks, in mm. A grid prunes the search, then a
// separating-axis test compares the exact orientations of the strokes/labels.
;(function(root){
  'use strict'
  const geometry=root.ReductMeasure||require('./measure.js')
  const {textWidth}=root.ReductExport||require('./export.js')
  const viewNames=['right','front','top']
  const region={x:8,y:8,w:179,h:169}
  function box(x,y,u,v,w,h,kind){
    const ex=Math.abs(u)*w+Math.abs(v)*h,ey=Math.abs(v)*w+Math.abs(u)*h
    return {x,y,u,v,w,h,kind,x0:x-ex,x1:x+ex,y0:y-ey,y1:y+ey}
  }
  function touches(a,b){
    if(a.x1<b.x0||b.x1<a.x0||a.y1<b.y0||b.y1<a.y0)return false
    const x=b.x-a.x,y=b.y-a.y
    const c=Math.abs(a.u*b.u+a.v*b.v),s=Math.abs(a.u*b.v-a.v*b.u)
    return Math.abs(x*a.u+y*a.v)<=a.w+b.w*c+b.h*s&&
      Math.abs(x*a.v-y*a.u)<=a.h+b.w*s+b.h*c&&
      Math.abs(x*b.u+y*b.v)<=b.w+a.w*c+a.h*s&&
      Math.abs(x*b.v-y*b.u)<=b.h+a.w*s+a.h*c
  }
  function obstacles(item,emit){
    if(item.type==='text'){
      const angle=(item.angle||0)*Math.PI/180,u=Math.cos(angle),v=Math.sin(angle)
      const size=item.size||3
      const width=item.layer==='MANUAL'&&item.maxWidth?item.maxWidth:
        Math.min(item.maxWidth||Infinity,textWidth(item.text,size)*1.08)
      const shift=item.align==='end'?-width/2:item.align==='start'?width/2:0
      emit(box(item.x+shift*u,item.y+shift*v,u,v,width/2+.48,size/2+.4,'label'))
      return
    }
    const kind=item.layer==='CENTER'?'center':
      item.layer==='VISIBLE'||item.layer==='HIDDEN'?'edge':
      item.layer==='DIMENSION'&&item.width===.16?'witness':
      item.layer==='DIMENSION'&&!item.fill?'main':
      item.layer==='MANUAL'&&item.role?item.role:'mark'
    const gap=(item.width||.18)/2+((kind==='edge'||kind==='center') ? .1 : .26)
    const pts=item.points
    for(let i=1;i<pts.length+(item.fill?1:0);i++){
      const a=pts[i-1],b=pts[i%pts.length]
      const dx=b[0]-a[0],dy=b[1]-a[1],d=Math.hypot(dx,dy)
      if(d)emit(box((a[0]+b[0])/2,(a[1]+b[1])/2,dx/d,dy/d,d/2+gap,gap,kind))
    }
  }
  function cells(b,fn){
    const x0=Math.max(0,Math.floor(b.x0/12)),x1=Math.min(15,Math.floor(b.x1/12))
    const y0=Math.max(0,Math.floor(b.y0/12)),y1=Math.min(14,Math.floor(b.y1/12))
    for(let j=y0;j<=y1;j++)for(let i=x0;i<=x1;i++)if(fn(i+32*j))return true
    return false
  }
  function prepare(page,exceptId,views){
    const grid=new Map()
    const layers=new Set(['DIMENSION','DATUM','LEADER','MANUAL','VISIBLE','HIDDEN','CENTER','TEXT'])
    for(const o of page){
      if(!layers.has(o.layer)||(exceptId!=null&&o.manualId===exceptId))continue
      obstacles(o,b=>{
        if(b.x1<8||b.y1<8||b.x0>187||b.y0>177)return
        cells(b,i=>{
          if(!grid.has(i))grid.set(i,[])
          grid.get(i).push(b)
        })
      })
    }
    return {grid,views}
  }
  function conflict(a,b,strict){
    if(!touches(a,b))return false
    // Extension lines can traverse geometry and use an existing centreline.
    // Keep the dimension line, arrows and lettering clear of these strokes.
    if(a.kind==='witness'){
      if(b.kind==='center')return false
      if(b.kind==='edge'){
        // A short tangent chord at a picked circle extremum may graze the
        // clearance margins, without overlapping the witness stroke itself.
        const along=Math.abs((a.x-b.x)*a.u+(a.y-b.y)*a.v)
        return Math.abs(a.u*b.v-a.v*b.u)<.015&&a.w+b.w-along>.68
      }
    }
    // Permit only transverse crossings of extension lines. Neither labels,
    // arrowheads, leaders nor datums get this exception.
    if((a.kind==='witness'&&['main','witness'].includes(b.kind))||
       (b.kind==='witness'&&a.kind==='main'))
      return strict||Math.abs(a.u*b.u+a.v*b.v)>.13
    return true
  }
  function fits(grid,layout,strict){
    for(const pair of layout.segments)for(const [x,y] of pair){
      if(!(x>=8&&x<=187&&y>=8&&y<=177))return false
    }
    let blocked=false
    const test=a=>{
      if(blocked)return
      blocked=cells(a,i=>{
        const cell=grid.get(i)
        if(cell)for(const b of cell)if(conflict(a,b,strict))return true
        return false
      })
    }
    // Reject text or baseline collisions first, before long witness lines.
    obstacles(layout.label,test)
    for(const o of layout.items){
      if(blocked)return false
      if(o.type==='line')obstacles(o,test)
    }
    return !blocked
  }
  function extent(m,{x,y,w,h}){
    const values=[[x,y],[x+w,y],[x,y+h],[x+w,y+h]].map(([u,v])=>geometry.offsetFor(m,u,v))
    return [Math.min(...values),Math.max(...values)]
  }
  function place(context,m,preferredOffset,caption){
    const {grid,views}=context,view=views?.[viewNames.indexOf(m.a.view)]
    const pick=preferredOffset!=null
    if(pick&&!Number.isFinite(preferredOffset))throw Error('치수선 위치를 확인하세요.')
    const [min,max]=extent(m,region),across=geometry.offsetFor(m,m.b.x,m.b.y)
    const lo=Math.min(0,across),hi=Math.max(0,across)
    const [left,right]=view?extent(m,view):[lo,hi]
    const candidates=[]
    function add(offset){
      if(offset<min||offset>max||Math.abs(offset)<2.2||Math.abs(offset-across)<2.2)return
      // Default to a nearby clear band beyond the selected view. An explicit
      // paper click instead takes precedence whenever the layout fits.
      const outside=offset<left-3||offset>right+3
      const target=offset<(left+right)/2?left-7:right+7
      const score=pick?Math.abs(offset-preferredOffset):
        Math.abs(offset-target)+Math.min(23,Math.abs(offset-across/2)*.45)+(outside?0:27)
      candidates.push({offset,score})
    }
    if(pick)add(preferredOffset)
    else{add(left-7);add(right+7)}
    // Bound the work independently of a user's pointer distance from the sheet.
    for(let d=Math.ceil(min);d<=max;d++)add(d)
    candidates.sort((a,b)=>a.score-b.score)
    // Try fully clear positions first when placing automatically. Only
    // consider right-angle witness crossings if all clear positions fail.
    for(const strict of pick?[false]:[true,false]){
      for(const {offset} of candidates){
        const layout=geometry.layout(m,offset,caption)
        if(fits(grid,layout,strict))return {...layout,offset}
      }
    }
    throw Error('치수선과 글자를 겹치지 않게 배치할 공간이 없습니다. 다른 점이나 방향을 선택하세요.')
  }
  const api=Object.freeze({prepare,place})
  if(typeof module==='object'&&module.exports)module.exports=api
  else root.ReductPlacement=api
})(globalThis)
