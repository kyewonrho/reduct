// Local STEP path for one rectangular or round analytic solid. A missing proof
// (split arcs, another placement, a slot, intersecting cuts, etc.) is a miss,
// never a request to infer dimensions from a tessellation or bounding box.
;(function (scope) {
  'use strict'
  const eps = 1e-7, axes = [0,1,2], tau = Math.PI * 2
  const near = (a,b) => Math.abs(a-b) <= eps
  const uv = k => [(k+1)%3,(k+2)%3]  // right-handed local plane
  const distance = (a,b,k) => Math.hypot(...uv(k).map(i => a[i]-b[i]))
  const copyAt = (point,k,value) => point.map((x,i)=>i===k?value:x)
  function requireTrue(condition) {
    if (!condition) throw new Error('로컬 분석 범위를 벗어난 STEP입니다. mm 단위 직육면체의 일반 홀과 원통의 동축 홀만 지원합니다.')
  }
  function one(items) {
    requireTrue(items.length===1)
    return items[0]
  }
  const refs = s => s.match(/#\d+/g)||[]
  const sense = e => {
    requireTrue(/\.[TF]\.\)$/.test(e))
    return e.endsWith('.T.)')?1:-1
  }
  function number(value) {
    requireTrue(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?$/.test(value))
    const result = Number(value)
    requireTrue(Number.isFinite(result) && Math.abs(result)<1e7)
    return result || 0
  }
  function components(e) {
    const match = e.match(/,\(([^()]+)\)\)$/)
    requireTrue(match)
    const v = match[1].split(',').map(number)
    requireTrue(v.length===3)
    return v
  }
  function cardinal(v) {
    const k = one(axes.filter(i=>Math.abs(v[i])>1e-12))
    return [k,Math.sign(v[k])]
  }
  const radius = e => {
    const r = number(e.slice(e.lastIndexOf(',')+1,-1))
    requireTrue(r>eps)
    return r
  }

  function readSolid(text) {
    requireTrue(typeof text==='string' && text.length<=2500000 && !text.includes('\0'))
    const step = text.replace(/'(?:[^']|'')*'|\/\*[\s\S]*?\*\//g,s=>s[0]==="'"?"''":'')
      .replace(/\s/g,'').toUpperCase()
    requireTrue(step.startsWith('ISO-10303-21;HEADER;') && step.endsWith(';ENDSEC;END-ISO-10303-21;'))
    const [head,data,extra] = step.split(';ENDSEC;DATA;')
    requireTrue(head.includes("FILE_SCHEMA(") && data && !extra && !/MAPPED_ITEM|TRANSFORMATION|BREP_WITH_VOIDS|ASSEMBLY_USAGE|OPEN_SHELL|SHELL_BASED_SURFACE_MODEL/.test(data))
    const entities=new Map()
    for (const item of data.slice(0,-';ENDSEC;END-ISO-10303-21;'.length).split(';')) {
      const m=item.match(/^(#\d+)=(.+\))$/)
      requireTrue(m && !entities.has(m[1]) && entities.size<20000)
      entities.set(m[1],m[2])
    }
    function get(id,...names) {
      const body = entities.get(id)
      requireTrue(body && (!names.length || names.some(n=>body.startsWith(n+'('))))
      return body
    }
    const find = name => [...entities].filter(([,v])=>v.startsWith(name+'(')).map(([id])=>id)
    const solid = one(find('MANIFOLD_SOLID_BREP')), shell=one(find('CLOSED_SHELL'))
    requireTrue(one(refs(get(solid)))===shell)
    const root=one(find('ADVANCED_BREP_SHAPE_REPRESENTATION')), model=refs(get(root))
    requireTrue(refs(get(one(find('SHAPE_DEFINITION_REPRESENTATION')))).at(-1)===root)
    requireTrue(model.includes(solid) && model.slice(0,-1).every(id=>id===solid || get(id).startsWith('AXIS2_PLACEMENT_3D(')))
    const context=get(model.at(-1))
    const units=context.match(/GLOBAL_UNIT_ASSIGNED_CONTEXT\(\(([^()]+)\)\)/)
    requireTrue(units && context.includes('GEOMETRIC_REPRESENTATION_CONTEXT(3)'))
    const length=one(refs(units[1]).map(id=>get(id)).filter(v=>v.includes('LENGTH_UNIT(')))
    requireTrue(length.includes('SI_UNIT(.MILLI.,.METRE.)'))
    const faceIDs=refs(get(shell))
    requireTrue(faceIDs.length===find('ADVANCED_FACE').length && new Set(faceIDs).size===faceIDs.length && faceIDs.length<=72)
    const point = id=>components(get(id,'CARTESIAN_POINT'))
    const direction = id=>cardinal(components(get(id,'DIRECTION')))
    const vertex = id=>point(one(refs(get(id,'VERTEX_POINT'))))
    function placement(id) {
      const [p,d] = refs(get(id,'AXIS2_PLACEMENT_3D'))
      const [axis,sign] = direction(d)
      return {at:point(p),axis,sign}
    }
    const uses=new Map(), planes=[], cylinders=[], rims=new Map()
    let visits=0
    function edges(id) {
      const bound=get(id,'FACE_BOUND','FACE_OUTER_BOUND'), orient=sense(bound)
      const loop=refs(get(one(refs(bound)),'EDGE_LOOP'))
      visits+=loop.length
      requireTrue(visits<=700 && (loop.length===4 || loop.length===1))
      const list=loop.map(ref=>{
        const oe=get(ref,'ORIENTED_EDGE'), edge=one(refs(oe)), e=get(edge,'EDGE_CURVE')
        const dir=sense(oe), [a,b,g]=refs(e), p=vertex(a), q=vertex(b)
        const usage=uses.get(edge)||[]
        usage.push(dir*orient)
        uses.set(edge,usage)
        let curve=get(g,'LINE','CIRCLE','SURFACE_CURVE','SEAM_CURVE')
        if (/^(SURFACE|SEAM)_CURVE/.test(curve)) curve=get(refs(curve)[0],'LINE','CIRCLE')
        const ends={edge,start:dir>0?a:b,end:dir>0?b:a,p:dir>0?p:q}
        if (curve.startsWith('CIRCLE(')) {
          const {axis,at,sign}=placement(one(refs(curve))), r=radius(curve)
          requireTrue(a===b && near(at[axis],p[axis]) && near(distance(at,p,axis),r))
          return {...ends,axis,at,r,normal:sign*dir*orient*sense(e)}
        }
        const [origin,vector]=refs(curve), [axis,sign]=direction(one(refs(get(vector,'VECTOR'))))
        requireTrue(distance(p,q,axis)<=eps && distance(p,point(origin),axis)<=eps &&
          (q[axis]-p[axis])*sign*sense(e)>eps)
        return {...ends,axis}
      })
      requireTrue(list.every((e,i)=>e.end===list[(i+1)%list.length].start))
      return list
    }
    for (const id of faceIDs) {
      const f=get(id,'ADVANCED_FACE'), bounds=refs(f)
      const surface=get(bounds.pop(),'PLANE','CYLINDRICAL_SURFACE')
      const {at,axis,sign}=placement(one(refs(surface)))
      const loops=bounds.map(edges)
      if (surface.startsWith('PLANE(')) {
        const face={axis,side:sense(f)*sign,at:at[axis],openings:[]}
        for (const loop of loops) {
          requireTrue(loop.every(e=>near(e.p[axis],face.at)))
          if (loop.length===1) {
            const [rim]=loop
            requireTrue(rim.r && rim.axis===axis && !rims.has(rim.edge))
            rims.set(rim.edge,{face,rim})
            face.openings.push(rim)
          } else {
            requireTrue(!face.rect && loop.every((e,i)=>!e.r && e.axis!==axis && e.axis!==loop[(i+1)%4].axis))
            face.rect=loop.map(e=>e.p)
          }
        }
        if (!face.rect) {
          requireTrue(face.openings.length===1 || face.openings.length===2)
          face.openings.sort((a,b)=>b.r-a.r)
        }
        requireTrue(face.openings.every((rim,i)=>rim.normal===face.side*(!face.rect && i===0?1:-1)))
        planes.push(face)
      } else {
        const edges=one(loops), circles=edges.filter(e=>e.r), lines=edges.filter(e=>!e.r)
        const r=radius(surface)
        requireTrue(circles.length===2 && lines.length===2 && lines[0].edge===lines[1].edge &&
          lines[0].axis===axis && circles.every(e=>e.axis===axis && near(e.r,r) && distance(e.at,at,axis)<=eps))
        cylinders.push({axis,r,external:sense(f)===1,circles:circles.sort((a,b)=>a.at[axis]-b.at[axis])})
      }
    }
    requireTrue(uses.size===find('EDGE_CURVE').length && [...uses.values()].every(u=>u.length===2 && u[0]===-u[1]))
    const outside=planes.filter(f=>f.rect)
    let min,max,round
    if (outside.length) {
      requireTrue(outside.length===6 && cylinders.length<=32 && !cylinders.some(c=>c.external))
      requireTrue(planes.every(f=>f.rect || f.openings.length===1))
      const extent=side=>axes.map(k=>one(outside.filter(f=>f.axis===k && f.side===side)).at)
      min=extent(-1)
      max=extent(1)
      for (const f of outside) {
        const [u,v]=uv(f.axis)
        for (const a of [min[u],max[u]]) for (const b of [min[v],max[v]]) {
          requireTrue(f.rect.some(p=>near(p[u],a) && near(p[v],b)))
        }
      }
    } else {
      // Only one external barrel and, optionally, a single coaxial bore.
      // Its two outer circular edges must be the outer loops of the end faces.
      requireTrue(cylinders.length<=2)
      const {axis:k,r,circles}=one(cylinders.filter(c=>c.external))
      const [lo,hi]=circles.map(c=>c.at[k]), center=copyAt(circles[0].at,k,(lo+hi)/2)
      round={id:'S1',axis:k,center,r,lo,hi,external:true}
      min=axes.map(i=>i===k?lo:center[i]-r)
      max=axes.map(i=>i===k?hi:center[i]+r)
      for (const [i,c] of circles.entries()) {
        const face=rims.get(c.edge)?.face
        requireTrue(face && face.axis===k && face.side===2*i-1 && face.openings[0].edge===c.edge)
        face.openings.shift()
        face.outer=round
        outside.push(face)
        rims.delete(c.edge)
      }
      requireTrue(planes.every(f=>f.outer || f.openings.length===1))
    }
    requireTrue(axes.every(i=>max[i]-min[i]>=0.001 && max[i]-min[i]<=10000))
    const bores=[]
    for (const {axis:k,r,circles} of cylinders.filter(c=>!c.external)) {
      const [lo,hi]=circles.map(c=>c.at[k]), center=copyAt(circles[0].at,k,(lo+hi)/2)
      const [base,top]=circles.map(c=>rims.get(c.edge)?.face)
      if (round) {
        requireTrue(k===round.axis && r+2*eps<round.r && distance(center,round.center,k)<=eps)
        // Snap only STEP export noise within the coaxiality test tolerance.
        for (const i of uv(k)) center[i]=round.center[i]
      }
      const lower=outside.includes(base), upper=outside.includes(top)
      requireTrue(base && top && (lower || upper) && hi-lo>eps && lo>=min[k]-eps && hi<=max[k]+eps)
      const entry=lower?(upper?0:-1):1
      requireTrue(base.side===(lower?-1:1) && top.side===(upper?1:-1))
      requireTrue((lower || lo>min[k]+eps) && (upper || hi<max[k]-eps))
      requireTrue(uv(k).every(i=>center[i]-r>min[i]+eps && center[i]+r<max[i]-eps))
      const bore={axis:k,r,center,lo,hi,entry}
      for (const c of circles) {
        rims.get(c.edge).rim.bore=bore
        rims.delete(c.edge)
      }
      // Reject coaxial, tangent or potentially intersecting cylinders.
      for (const b of bores) {
        const gap=axes.map(i=>Math.max(0,(i===k?lo:center[i])-(i===b.axis?b.hi:b.center[i]),
          (i===b.axis?b.lo:b.center[i])-(i===k?hi:center[i])))
        requireTrue(Math.hypot(...gap)>r+b.r+eps)
      }
      bores.push(bore)
    }
    requireTrue(!rims.size)
    return {min,max,outside,bores,round}
  }
  // Only the viewport and curved vector paths use sampled circles.
  // Face area, solid volume, diameters and depths use the analytic radii.
  const n=96
  const coord=(k,t,a,b)=>k===0?[t,a,b]:k===1?[b,t,a]:[a,b,t]
  function pointOn(b,t,angle) {
    const [u,v]=uv(b.axis)
    return coord(b.axis,t,b.center[u]+b.r*Math.cos(angle),b.center[v]+b.r*Math.sin(angle))
  }
  function arc(b,t,start=0,sweep=tau,samples=b.samples) {
    const steps=Math.ceil(samples*sweep/tau)
    const points=Array.from({length:steps+1},(_,i)=>pointOn(b,t,start+sweep*i/steps))
    if (sweep===tau) points[steps]=points[0]
    return points
  }

  function patch(id,sign) {
    const vertices=[],triangles=[],index=new Map()
    function add(p) {
      const key=p.join(',')
      if (!index.has(key)) {
        index.set(key,vertices.length/3)
        vertices.push(...p)
      }
      return index.get(key)
    }
    function tri(a,b,c) {
      if (a===b || b===c || c===a) return
      if (sign>0) triangles.push(a,b,c)
      else triangles.push(a,c,b)
    }
    return {
      data:{id,vertices,triangles},
      quad(p,q,r,s) {
        const a=add(p), b=add(q), c=add(r)
        tri(a,b,c)
        tri(a,c,add(s))
      },
      triangle(p,q,r) {tri(add(p),add(q),add(r))}
    }
  }

  function wallMesh(h) {
    const shape=patch(h.id,h.external?-1:1), low=arc(h,h.lo,0,tau,n), high=arc(h,h.hi,0,tau,n)
    const floor=copyAt(h.center,h.axis,h.entry>0?h.lo:h.hi)
    for (let i=0;i<n;i++) {
      shape.quad(low[i],high[i],high[i+1],low[i+1])
      if (h.entry>0) shape.triangle(floor,low[i],low[i+1])
      if (h.entry<0) shape.triangle(floor,high[i+1],high[i])
    }
    return shape.data
  }

  function endMesh(f) {
    const shape=patch(f.id,f.side), ring=arc(f.outer,f.at,0,tau,n)
    const inside=f.openings[0]?.bore, c=copyAt(f.outer.center,f.axis,f.at)
    const hole=inside && arc(inside,f.at,0,tau,n)
    for (let i=0;i<n;i++) {
      if (hole) shape.quad(ring[i],ring[i+1],hole[i+1],hole[i])
      else shape.triangle(c,ring[i],ring[i+1])
    }
    return shape.data
  }

  // Slice the outer plane at every polygon vertex. The upper/lower edges of
  // each aperture are linear in that strip, so each solid span is a trapezoid.
  function flatMesh(face,min,max) {
    const {axis:k,id,side,at,openings}=face, [u,v]=uv(k), shape=patch(id,side)
    const xs=new Set([min[u],max[u]])
    const gaps=openings.map(({bore:b})=>{
      const edge=[]
      for (let i=0;i<=n/2;i++) {
        const x=b.center[u]-b.r*Math.cos(i*tau/n)
        xs.add(x)
        edge.push([x,i===0||i===n/2?0:b.r*Math.sin(i*tau/n)])
      }
      return {edge,y:b.center[v],pos:0}
    }).sort((a,b)=>a.y-b.y)
    const cuts=[...xs].sort((a,b)=>a-b)
    for (let j=1;j<cuts.length;j++) {
      const l=cuts[j-1],r=cuts[j]
      let lowL=min[v],lowR=min[v]
      function span(highL,highR) {
        shape.quad(coord(k,at,l,lowL),coord(k,at,r,lowR),coord(k,at,r,highR),coord(k,at,l,highL))
      }
      for (const g of gaps) {
        const {edge,y}=g
        if (l<edge[0][0] || r>edge.at(-1)[0]) continue
        while (edge[g.pos+1][0]<=l) g.pos++
        const [x0,y0]=edge[g.pos], [x1,y1]=edge[g.pos+1]
        const height=x=>x===x0?y0:x===x1?y1:y0+(y1-y0)*(x-x0)/(x1-x0)
        const dl=height(l),dr=height(r)
        span(y-dl,y-dr)
        lowL=y+dl
        lowR=y+dr
      }
      span(max[v],max[v])
      requireTrue(shape.data.triangles.length<=90000)
    }
    return shape.data
  }

  function faceData(f,min,max) {
    const {id,axis:k,at,side,openings}=f, [u,v]=axes.filter(i=>i!==k)
    if (f.outer) {
      const r=f.outer.r, bore=openings[0]?.bore.r||0
      const center=copyAt(f.outer.center,k,at)
      if (bore) center[u]+=(r+bore)/2
      return {id,axis:k,side,at,area:Math.PI*(r-bore)*(r+bore),center}
    }
    const w=max[u]-min[u], h=max[v]-min[v], a=w*h
    const area=a-openings.reduce((s,b)=>s+Math.PI*b.r*b.r,0)
    const center=axes.map(i=>i===k?at:(a*(max[i]+min[i])/2-
      openings.reduce((s,b)=>s+Math.PI*b.r*b.r*b.at[i],0))/area)
    const onFace=p=>openings.every(b=>distance(p,b.at,k)>b.r+eps)
    if (!onFace(center)) {
      let found=false
      const offsets=[0,0.25,-0.25,0.125,-0.125,0.375,-0.375,0.49,-0.49]
      for (const dy of offsets) {
        for (const dx of offsets) {
          center[u]=min[u]+w*(0.5+dx)
          center[v]=min[v]+h*(0.5+dy)
          if (onFace(center)) { found=true; break }
        }
        if (found) break
      }
      requireTrue(found)
    }
    return {id,axis:k,side,at,area,center}
  }
  const look=[1,-1,1]
  function orthographic(min,max,bores,u,v,k,round) {
    const pick=p=>[p[u],p[v]]
    const visible=[[pick(min),[max[u],min[v]],pick(max),[min[u],max[v]],pick(min)]]
    if (round && round.axis===k) visible[0]=arc(round,round.lo).map(pick)
    const hidden=[],spans=new Map()
    // Coalesce coincident hidden lines in repeated rows of bores.
    function addLine(p,q) {
      const along=near(p[0],q[0])?1:0, other=p[1-along]
      const key=along+'#'+other.toFixed(7)
      if (!spans.has(key)) spans.set(key,{along,other,ranges:[]})
      spans.get(key).ranges.push([Math.min(p[along],q[along]),Math.max(p[along],q[along])])
    }
    for (const b of bores) {
      const {axis:a,lo,hi,entry,r,center}=b
      if (a===k) {
        const paths=entry && entry!==look[k]?hidden:visible
        paths.push(arc(b,lo).map(pick))
      } else {
        const j=a===u?v:u, left=copyAt(center,j,center[j]-r), right=copyAt(center,j,center[j]+r)
        const line=(p,t)=>pick(copyAt(p,a,t))
        for (const p of [left,right]) addLine(line(p,lo),line(p,hi))
        if (entry) {
          const floor=entry>0?lo:hi
          addLine(line(left,floor),line(right,floor))
        }
      }
    }
    for (const {along,other,ranges} of spans.values()) {
      const at=t=>along?[other,t]:[t,other]
      let last
      for (const [start,end] of ranges.sort((a,b)=>a[0]-b[0])) {
        if (last && start<=last[1][along]+eps) last[1][along]=Math.max(last[1][along],end)
        else {last=[at(start),at(end)];hidden.push(last)}
      }
    }
    return {visible,hidden}
  }

  function iso(min,max,bores,round) {
    const project=([x,y,z])=>[(x+y)/Math.SQRT2,(2*z+y-x)/Math.sqrt(6)]
    const visible=[]
    if (round) {
      const k=round.axis, [u,v]=uv(k)
      const front=look[k]>0?round.hi:round.lo, back=look[k]>0?round.lo:round.hi
      // The far circular rim shows only on the camera-facing half.
      const start=Math.atan2(look[v],look[u])-Math.PI/2
      visible.push(arc(round,front).map(project),arc(round,back,start,Math.PI).map(project))
      for (const angle of [start,start+Math.PI])
        visible.push([front,back].map(t=>project(pointOn(round,t,angle))))
    } else for (const k of axes) {
      const [u,v]=uv(k)
      for (const su of [-1,1]) for (const sv of [-1,1]) {
        if (su!==look[u] && sv!==look[v]) continue
        const a=(su<0?min:max)[u], b=(sv<0?min:max)[v]
        visible.push([min[k],max[k]].map(t=>project(coord(k,t,a,b))))
      }
    }
    for (const b of bores) {
      const k=b.axis, [u,v]=uv(k)
      if (b.entry && b.entry!==look[k]) continue
      const front=look[k]>0?b.hi:b.lo, back=look[k]>0?b.lo:b.hi
      visible.push(arc(b,front).map(project))
      // Only the part of the inner rim visible through the outer opening.
      const fraction=(b.hi-b.lo)/(Math.SQRT2*b.r)
      if (fraction<1) {
        const angle=Math.atan2(-look[v],-look[u]), limit=Math.acos(fraction)
        visible.push(arc(b,back,angle-limit,limit*2).map(project))
      }
    }
    return {visible,hidden:[]}
  }
  function analyze(text) {
    const {min,max,outside,bores,round}=readSolid(text)
    const size=axes.map(i=>max[i]-min[i])
    let volume=round?Math.PI*round.r**2*size[round.axis]:size[0]*size[1]*size[2]
    const chord=Math.max(.00001,Math.min(.01,Math.max(...size)/8000))
    const sampleCount=r=>Math.max(n,4*Math.ceil(Math.PI/(4*Math.acos(1-Math.min(chord/r,1)))))
    const faces=outside.sort((a,b)=>a.axis-b.axis || a.side-b.side).map((f,i)=>{
      f.id='F'+(i+1)
      return faceData(f,min,max)
    })
    let area=faces.reduce((s,f)=>s+f.area,0)
    if (round) {
      area+=tau*round.r*size[round.axis]
      round.samples=sampleCount(round.r)
    }
    bores.sort((a,b)=>a.axis-b.axis || a.center[1]-b.center[1] || a.center[0]-b.center[0] ||
      b.r-a.r || a.center[2]-b.center[2])
    const holes=bores.map((b,i)=>{
      const {axis,center,entry,r}=b, depth=b.hi-b.lo
      b.id='H'+(i+1)
      b.samples=sampleCount(r)
      volume-=Math.PI*r*r*depth
      area+=tau*r*depth+(entry?Math.PI*r*r:0)
      return {id:b.id,axis,center,diameter:r*2,depth,through:!entry,entry}
    })
    const ortho=(u,v,k)=>orthographic(min,max,bores,u,v,k,round)
    const views={top:ortho(0,1,2),front:ortho(0,2,1),right:ortho(1,2,0),iso:iso(min,max,bores,round)}
    const mesh=[...outside.map(f=>round?endMesh(f):flatMesh(f,min,max)),...bores.map(wallMesh)]
    const result={min,max,volume,area,faces,holes,views,mesh,shafts:[],warnings:[]}
    if (round) {
      mesh.push(wallMesh(round))
      result.round={axis:round.axis,diameter:2*round.r,center:round.center}
      result.shafts.push({...result.round,id:'S1',depth:size[round.axis]})
    }
    return result
  }
  const api=Object.freeze({analyze})
  if(typeof module==='object' && module.exports) module.exports=api
  else scope.ReductLocal=api
})(globalThis)
