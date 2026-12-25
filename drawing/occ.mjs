// Browser and build-time OCCT adapter for replicad 1.2.2 / replicad-opencascadejs 1.2.1.
// Input, kernel and projected coordinates are in mm. Mesh is strictly for display.
const eps = 1e-6
const bad = '하나의 유효한 솔리드로 내보낸 STEP 파일을 선택하세요.'
const large = '분석 한도를 초과했습니다. 세부 형상을 단순화하세요.'
function check(ok, message=bad) { if (!ok) throw Error(message) }
function num(x) { check(Number.isFinite(x)); return Math.round(x*1e7)/1e7 || 0 }
function bounds(shape) {
  const box=shape.boundingBox
  try { return box.bounds.map(p=>p.map(num)) } finally { box.delete() }
}
function tuple(v) {
  try { return v.toTuple().map(num) } finally { v.delete() }
}
const xyz = p=>[p.X(),p.Y(),p.Z()]
const mid = (a,b)=>a.map((x,i)=>(x+b[i])/2)
const near = (a,b)=>Math.abs(a-b)<=eps
const axisOf = dir=>dir.findIndex((x,i)=>Math.abs(x)>eps && dir.every((y,j)=>j===i || Math.abs(y)<1e-9*Math.abs(x)))

// A centroid may land in a bore. Test the real trimmed face and a small
// surrounding cross. Triangle centres are only alternative search seeds.
function anchor(cad,face,axis,center,lo,hi,mesh) {
  const uv=[0,1,2].filter(i=>i!==axis)
  const spans=uv.map(i=>hi[i]-lo[i])
  const delta=Math.max(eps*8,Math.min(...spans)*1e-5)
  const point=(c,x,y)=>c.map((q,i)=>i===axis?q:i===uv[0]?q+x:q+y)
  function inside(c) {
    const v=cad.makeVertex(c)
    try { return cad.measureDistanceBetween(v,face)<eps } finally { v.delete() }
  }
  const test=c=>inside(c)&&inside(point(c,delta,0))&&inside(point(c,-delta,0))&&
    inside(point(c,0,delta))&&inside(point(c,0,-delta))
  if(test(center)) return center
  for(const [x,y] of [[.25,0],[-.25,0],[0,.25],[0,-.25]]) {
    const p=point(mid(lo,hi),x*spans[0],y*spans[1]).map(num)
    if(test(p))return p
  }
  const {vertices:v,triangles:t}=mesh, options=[]
  for(let i=0;i<t.length;i+=3){
    const [a,b,c]=t.slice(i,i+3).map(n=>v.slice(n*3,n*3+3)),[u,w]=uv
    const area=Math.abs((a[u]-c[u])*(b[w]-c[w])-(a[w]-c[w])*(b[u]-c[u]))
    options.push([area,a.map((x,j)=>num((x+b[j]+c[j])/3))])
  }
  return options.sort((a,b)=>b[0]-a[0]).slice(0,16).map(o=>o[1]).find(test)
}

function cylinder(face,oc) {
  // Read radius from the exact cylindrical surface. OCCT bindings differ in
  // whether they expose gp_Cylinder.Axis() and Direct(). Axis and centre also
  // follow analytically from the trimmed surface's V direction and U chord.
  const surf = new oc.BRepAdaptor_Surface(face.wrapped,true)
  try {
    if(typeof surf.Cylinder==='function'){
      const cyl=surf.Cylinder()
      try {
        if(typeof cyl.Direct==='function' && typeof cyl.Axis==='function') {
          const external=(face.orientation==='backward') !== Boolean(cyl.Direct())
          const line=cyl.Axis(), dir=line.Direction(), base=line.Location()
          try { return {external,axis:axisOf(xyz(dir)),center:xyz(base),radius:num(cyl.Radius())} }
          finally { base.delete(); dir.delete(); line.delete() }
        }
      } finally { cyl.delete() }
    }
  } finally { surf.delete() }
  const p=(u,v)=>{ const a=face.pointOnSurface(u,v); try{return a.toTuple()}finally{a.delete()} }
  const start=p(.5,0),end=p(.5,1),axis=axisOf(end.map((x,i)=>x-start[i]))
  const {uMin,uMax}=face.UVBounds, delta=(uMax-uMin)/4
  if(axis<0||delta<1e-4)return {axis:-1}
  const a=p(.25,.5),b=p(.75,.5),m=p(.5,.5),ab=mid(a,b),n=tuple(face.normalAt())
  const radial=m.map((x,k)=>(x-ab[k])/(1-Math.cos(delta)))
  const sense=radial.reduce((dot,x,k)=>dot+x*n[k],0)
  if(!sense)return {axis:-1}
  return {external:sense>0,axis,center:m.map((x,k)=>x-radial[k]),radius:num(Math.hypot(...radial))}
}

function projected(cad,solid,direction,right,deflection,budget) {
  const camera = new cad.ProjectionCamera([0,0,0],direction,right)
  const edges=cad.makeProjectedEdges(solid,camera,true)
  const seen=new Set(), paths={visible:[],hidden:[]}
  camera.delete()
  for(const layer of ['visible','hidden']) {
    check(edges[layer].length<=6000,large)
    for(const edge of edges[layer]) {
      const curve=edge.curve
      try {
        const point=t=>{
          check(--budget.n>=0,large)
          return tuple(curve.pointAt(t)).slice(0,2)
        }
        const line=[point(0)]
        function add(t0,p,t1,q,depth) {
          const t=(t0+t1)/2, m=point(t), ref=mid(p,q)
          if(Math.hypot(m[0]-ref[0],m[1]-ref[1])<=deflection)line.push(q)
          else {
            check(depth<14,large)
            add(t0,p,t,m,depth+1)
            add(t,m,t1,q,depth+1)
          }
        }
        if(curve.curveType==='LINE')line.push(point(1))
        else for(let i=1;i<=8;i++) add((i-1)/8,line.at(-1),i/8,point(i/8),0)
        // Collapse edge-on arcs, excluding spans already covered by outlines.
        const fixed=[0,1].find(k=>line.every(p=>near(p[k],line[0][k])))
        if(fixed!==undefined) {
          const u=1-fixed
          const [a,b]=line.reduce(([a,b],p)=>[p[u]<a[u]?p:a,p[u]>b[u]?p:b],[line[0],line[0]])
          if(near(a[u],b[u]))continue
          if(layer==='hidden' && paths.visible.some(p=>p.length===2&&near(p[0][fixed],a[fixed])&&
              near(p[1][fixed],a[fixed])&&p[0][u]<=a[u]+eps&&p[1][u]>=b[u]-eps))continue
          line.splice(0,line.length,a,b)
        }
        const key=JSON.stringify(line)
        if(!seen.has(key)){
          paths[layer].push(line)
          seen.add(key)
          seen.add(JSON.stringify(line.slice().reverse()))
        }
      } finally { curve.delete(); edge.delete() }
    }
  }
  check(paths.visible.length>0,'투상도 생성에 실패했습니다.')
  return paths
}

export async function analyze(cad,oc,blob) {
  check(blob && blob.size>0 && blob.size<=4*1024*1024,large)
  const shape=await cad.importSTEP(blob)
  const solids=shape.solids
  check(solids.length===1)
  const solid=solids[0], all=solid.faces
  check(all.length>0 && all.length<=350 && solid.edges.length<=1600,large)
  check(shape.faces.length===all.length && shape.edges.length===solid.edges.length)
  const checker = new oc.BRepCheck_Analyzer(solid.wrapped,true)
  try { check(checker.IsValid()) } finally { checker.delete() }
  const [min,max]=bounds(solid), spans=max.map((x,i)=>x-min[i]), span=Math.max(...spans)
  check(Math.min(...spans)>=.001 && span<=10000 && [...min,...max].every(x=>Math.abs(x)<1e7))
  const volume=num(cad.measureVolume(solid)),area=num(cad.measureArea(solid))
  check(volume>0 && area>0)
  const tess=solid.mesh({tolerance:Math.max(span/1800,.0001),angularTolerance:.18})
  check(tess.vertices.length<=105000 && tess.triangles.length<=210000,large)
  const raw=[],planes=[],caps=[],groups=new Map(),warnings=[],holes=[],shafts=[]
  let partial=false
  for(const [i,face] of all.entries()) {
    const poly=face.triangulation(0)
    check(poly && poly.trianglesIndexes.length)
    const part={id:'P'+(i+1),vertices:poly.vertices.map(num),triangles:poly.trianglesIndexes}
    raw.push(part)
    const kind=face.geomType
    if(kind==='PLANE') {
      const normal=tuple(face.normalAt()), axis=axisOf(normal)
      if(axis<0)continue
      const center=tuple(face.center), at=center[axis], area=num(cad.measureArea(face))
      const [lo,hi]=bounds(face)
      const side=near(at,min[axis])?-1:near(at,max[axis])?1:0
      if(!side) { caps.push({axis,center,area,at,lo,hi}); continue }
      if(Math.sign(normal[axis])!==side || !near(lo[axis],hi[axis]) || area<=eps) continue
      const p=anchor(cad,face,axis,center,lo,hi,part)
      if(p)planes.push({axis,side,at,area,center:p,i})
    } else if(kind==='CYLINDRE' || kind==='CYLINDER') {
      const c=cylinder(face,oc)
      if(!c)continue
      const {external,axis,radius:r}=c
      if(axis<0) { partial=true; continue }
      const [lo,hi]=bounds(face),a=lo[axis],b=hi[axis]
      const center=c.center.map((x,k)=>num(k===axis?(a+b)/2:x))
      const key=JSON.stringify([external,axis,center,r,a,b])
      if(!groups.has(key))groups.set(key,{external,axis,center,r,a,b,area:0,indices:[]})
      const group=groups.get(key)
      group.area+=cad.measureArea(face)
      group.indices.push(i)
    }
  }
  const faces=planes.sort((a,b)=>a.axis-b.axis||a.side-b.side||b.area-a.area)
    .map(({i,...plane},n)=>({...plane,id:raw[i].id='F'+(n+1)}))
  for(const {external,axis,center,r,a,b,area,indices} of groups.values()) {
    const depth=num(b-a),full=2*Math.PI*r*depth
    if(Math.min(r,depth)<eps || Math.abs(area-full)>Math.max(1e-9,2e-6*full)) {
      partial=true
      continue
    }
    // Full cylindrical segments only. A diameter never implies a thread.
    if(external){
      shafts.push({axis,center,diameter:num(2*r),depth,indices})
      continue
    }
    const cap=at=>caps.some(p=>p.axis===axis && near(p.at,at) &&
      Math.abs(p.area-Math.PI*r*r)<=2e-6*Math.PI*r*r && center.every((x,k)=>k===axis ||
        (near(x,p.center[k]) && near(x-r,p.lo[k]) && near(x+r,p.hi[k]))))
    const lower=near(a,min[axis]), upper=near(b,max[axis])
    const through=lower&&upper?true:(lower&&cap(b))||(upper&&cap(a))?false:null
    holes.push({axis,center,diameter:num(2*r),depth,through,entry:upper===lower?0:upper?1:-1,indices})
  }
  holes.sort((a,b)=>a.axis-b.axis||a.center[1]-b.center[1]||a.center[0]-b.center[0]||
      b.diameter-a.diameter||a.center[2]-b.center[2])
  shafts.sort((a,b)=>a.axis-b.axis||a.center[a.axis]-b.center[b.axis]||
    a.center[0]-b.center[0]||a.center[1]-b.center[1]||a.center[2]-b.center[2]||b.diameter-a.diameter)
  for(const [prefix,features] of [['H',holes],['S',shafts]])features.forEach((h,i)=>{
    h.id=prefix+(i+1)
    for(const index of h.indices)raw[index].id=h.id
    delete h.indices
  })
  const combined=new Map()
  for(const piece of raw){
    if(!combined.has(piece.id))combined.set(piece.id,piece)
    else {
      const target=combined.get(piece.id),n=target.vertices.length/3
      target.vertices=target.vertices.concat(piece.vertices)
      target.triangles=target.triangles.concat(piece.triangles.map(t=>t+n))
    }
  }
  if(partial)warnings.push('기울어진 축과 불완전한 원통은 홀·외경 목록에서 제외했습니다.')
  if(holes.some(h=>h.through===null))warnings.push('단차와 바닥을 확인하세요. 깊이는 원통 구간만 측정했습니다.')
  const budget={n:180000},tol=Math.max(.00001,Math.min(.01,span/8000))
  const project=(dir,right)=>projected(cad,solid,dir,right,tol,budget)
  const views={
    top:project([0,0,1],[1,0,0]),front:project([0,-1,0],[1,0,0]),
    right:project([1,0,0],[0,1,0]),iso:project([1,-1,1],[1,1,0])
  }
  for(const face of all) face.delete()
  solid.delete()
  shape.delete()
  const result={min,max,volume,area,faces,holes,shafts,views,mesh:[...combined.values()],warnings}
  if(shafts.length===1){
    const {axis,center,diameter,depth}=shafts[0]
    if(spans.every((d,i)=>near(d,i===axis?depth:diameter)&&near((min[i]+max[i])/2,center[i])))
      result.round={axis,center,diameter}
  }
  return result
}
