// Snap to projected CAD features. Physical sheet coordinates are mm (+Y down),
// while u,v remain in the original model's orthographic coordinate system.
;(function(root){
  'use strict'
  const names=['right','front','top'], plane=[[1,2],[0,2],[0,1]]
  const modes=['horizontal','vertical','aligned']
  const textWidth=root.ReductExport?.textWidth||
    (typeof require==='function'?require('./export.js').textWidth:(s,size)=>s.length*size)
  const rounded=n=>+n.toFixed(5)
  const near=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])<1e-6
  function corner(a,p,b){
    const x=p[0]-a[0],y=p[1]-a[1],u=b[0]-p[0],v=b[1]-p[1]
    const lengths=Math.hypot(x,y)*Math.hypot(u,v)
    return lengths>0&&x*u+y*v<=.5*lengths
  }
  // Do not use a polygon's seam or its tessellation as a diameter. Confirm a
  // complete projected circle against a known analytic cylindrical surface.
  function ring(path,circles){
    if(path.length<9)return
    return circles.find(({u,v,r})=>{
      if(!path.every(([x,y])=>Math.abs(Math.hypot(x-u,y-v)-r)<1e-6))return false
      let sweep=0
      for(let i=1;i<path.length;i++){
        const a=path[i-1][0]-u,b=path[i-1][1]-v,x=path[i][0]-u,y=path[i][1]-v
        sweep+=Math.atan2(a*y-b*x,a*x+b*y)
      }
      return Math.abs(Math.abs(sweep)-2*Math.PI)<1e-4
    })
  }
  function targets(model,views,scale){
    if(!Number.isFinite(scale)||scale<=0)throw Error('도면 축척을 확인하세요.')
    const points=new Map(),features=[...(model.holes||[]),...(model.shafts||[])]
    if(model.round)features.push(model.round)
    for(const [axis,view] of names.entries()){
      const [i,j]=plane[axis],origin=views[axis],projected=model.views[view]
      if(!origin||!projected)continue
      const add=(u,v,kind)=>{
        if(!Number.isFinite(u)||!Number.isFinite(v))throw Error('투상점 좌표를 확인하세요.')
        // Independent of path direction, paper scale, sheet number and angle.
        const id=view+':'+(+u.toFixed(6))+':'+(+v.toFixed(6))
        if(points.has(id))return
        const x=origin.x+(u-model.min[i])*scale,y=origin.y+(model.max[j]-v)*scale
        if(!Number.isFinite(x)||!Number.isFinite(y))throw Error('투상도 위치를 확인하세요.')
        points.set(id,{id,view,x,y,u,v,kind})
      }
      const circles=[]
      for(const f of features){
        if(f.axis!==axis||!f.center)continue
        const u=f.center[i],v=f.center[j],r=f.diameter/2
        add(u,v,'center')
        if(Number.isFinite(r)&&r>0)circles.push({u,v,r})
      }
      for(const layer of ['visible','hidden']){
        const kind=layer==='visible'?'vertex':'hidden'
        for(const line of projected[layer]||[]){
          if(line.length<2)continue
          const last=line.length-1,closed=near(line[0],line[last])
          if(closed){
            const circle=ring(line,circles)
            if(circle){
              const {u,v,r}=circle
              add(u-r,v,kind);add(u+r,v,kind);add(u,v-r,kind);add(u,v+r,kind)
              continue
            }
            if(corner(line[last-1],line[0],line[1]))add(...line[0],kind)
          }else{
            add(...line[0],kind);add(...line[last],kind)
          }
          for(let k=1;k<last;k++){
            if(corner(line[k-1],line[k],line[k+1]))add(...line[k],kind)
          }
        }
      }
    }
    return [...points.values()]
  }

  function measure(points,request={}){
    const a=points.find(p=>p.id===request.a),b=points.find(p=>p.id===request.b)
    if(!a||!b)throw Error('치수의 시작점과 끝점을 선택하세요.')
    if(a===b)throw Error('서로 다른 두 점을 선택하세요.')
    if(!names.includes(a.view)||a.view!==b.view)throw Error('같은 투상도 안에서 두 점을 선택하세요.')
    const mode=request.mode
    if(!modes.includes(mode))throw Error('수평, 수직 또는 두 점 거리 중에서 선택하세요.')
    const du=b.u-a.u,dv=b.v-a.v
    const nominal=rounded(mode==='horizontal'?Math.abs(du):mode==='vertical'?Math.abs(dv):Math.hypot(du,dv))
    if(!Number.isFinite(nominal)||nominal<=0)throw Error('선택한 방향의 거리가 0입니다. 다른 점 또는 방향을 선택하세요.')
    return {a,b,mode,nominal}
  }

  function basis({a,b,mode}){
    const dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy)
    const ux=mode==='horizontal'?1:mode==='vertical'?0:dx/d
    const uy=mode==='horizontal'?0:mode==='vertical'?1:dy/d
    const span=dx*ux+dy*uy, across=dy*ux-dx*uy
    if(!Number.isFinite(span)||!span||!modes.includes(mode))throw Error('치수 방향과 두 점의 위치를 확인하세요.')
    return {ux,uy,span,across}
  }
  function offsetFor(m,x,y){
    const {ux,uy}=basis(m)
    if(!Number.isFinite(x)||!Number.isFinite(y))throw Error('치수선 위치를 확인하세요.')
    return (y-m.a.y)*ux-(x-m.a.x)*uy
  }
  function layout(m,offset,caption=String(m.nominal)){
    if(!Number.isFinite(offset))throw Error('치수선 위치를 확인하세요.')
    const {ux,uy,span,across}=basis(m)
    const point=(t,n)=>[m.a.x+t*ux-n*uy,m.a.y+t*uy+n*ux]
    const start=point(0,offset),end=point(span,offset)
    const items=[],segments=[]
    function trace(points,close=false){
      for(let i=1;i<points.length;i++)segments.push([points[i-1],points[i]])
      if(close)segments.push([points.at(-1),points[0]])
    }
    function line(points,width,role){
      const fill=role==='arrow'
      items.push({type:'line',layer:'MANUAL',points,width,fill,role})
      trace(points,fill)
    }
    const sign=Math.sign(span),outside=Math.abs(span)<8,extra=outside?sign*4:0
    line([point(-extra,offset),point(span+extra,offset)],.18,'main')
    for(const [t,original,direction] of [[0,0,sign],[span,across,-sign]]){
      const shift=offset-original,side=Math.sign(shift)
      if(Math.abs(shift)>1e-6){
        const gap=Math.min(.9,Math.abs(shift)*.5)
        line([point(t,original+side*gap),point(t,offset+side*1.05)],.16,'witness')
      }
      const foot=t+direction*(outside?-2.5:2.5)
      line([point(t,offset),point(foot,offset-.42),point(foot,offset+.42)],.1,'arrow')
    }
    const text=String(caption),size=3.05
    const maxWidth=Math.max(4,textWidth(text,size)*1.07)
    const hw=maxWidth/2+.45,hh=size/2+.35
    const side=offset<across/2?-1:1
    const height=offset+side*3.15
    let mid=span/2
    // If a dimension lies between staggered endpoints, one extension may
    // continue past its label. A short span needs the label outside that leg.
    if(offset*(offset-across)<0&&Math.abs(span)<2*hw+.6)
      mid=side*offset>0?-sign*(hw+.8):span+sign*(hw+.8)
    let angle=Math.atan2(uy,ux)*180/Math.PI
    if(angle>=90)angle-=180
    if(angle< -90)angle+=180
    const [x,y]=point(mid,height)
    const label={type:'text',layer:'MANUAL',role:'label',x,y,text,size,maxWidth,align:'middle',angle,color:'#161616'}
    items.push(label)
    const labelBox=[point(mid-hw,height-hh),point(mid+hw,height-hh),
      point(mid+hw,height+hh),point(mid-hw,height+hh)]
    trace(labelBox,true)
    return {items,segments,start,end,labelBox,label}
  }
  const api=Object.freeze({targets,measure,offsetFor,layout})
  if(typeof module==='object'&&module.exports)module.exports=api
  else root.ReductMeasure=api
})(globalThis)
