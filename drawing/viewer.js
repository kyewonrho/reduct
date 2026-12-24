// Orthographic CPU rasterizer. Colour, occlusion and picking use the same
// projected triangles. All dimensions remain those of the analytic model.
;(function (root) {
  'use strict'
  const half=Math.PI/2
  const poses={iso:[-Math.PI/4,Math.asin(1/Math.sqrt(3))],top:[-half,half],
    bottom:[-half,-half],front:[-half,0],right:[0,0],left:[Math.PI,0],back:[half,0]}
  const clip=(v,lo,hi)=>Math.max(lo,Math.min(v,hi))

  function viewer(canvas,onSelectId) {
    const ctx=canvas.getContext('2d',{alpha:true})
    let parts=[],holes=[],center,size,yaw,pitch,magnify=1,basePose
    let idByIndex=[],ids,depth,light,image,w,h,ratio
    let selected=null,hover=null,scheduled=false,dirty=false,drag=false,pinch=0
    const pointers=new Map()
    canvas.style.touchAction='none'
    canvas.style.cursor='grab'

    function queue(geometry=true) {
      dirty ||= geometry
      if (scheduled) return
      scheduled=true
      requestAnimationFrame(()=>{
        scheduled=false
        if (dirty) {dirty=false; project()}
        if (image) shade()
      })
    }

    function frame(az,el) {
      const c=Math.cos(az),s=Math.sin(az),a=Math.cos(el),b=Math.sin(el)
      return [[-s,c,0],[-b*c,-b*s,a],[c*a,s*a,b]]
    }
    function project() {
      const rect=canvas.getBoundingClientRect()
      if (!parts.length || rect.width<1 || rect.height<1) {
        image=null
        ids=null
        ctx.clearRect(0,0,canvas.width,canvas.height)
        return
      }
      const fast=drag || pointers.size>1
      ratio=Math.min(fast?1:Math.max(2,root.devicePixelRatio||1),
        Math.sqrt((fast?370000:1750000)/(rect.width*rect.height)),4096/Math.max(rect.width,rect.height))
      const width=Math.max(1,Math.round(rect.width*ratio)),height=Math.max(1,Math.round(rect.height*ratio))
      if (!image || !ids || width!==w || height!==h) {
        canvas.width=w=width
        canvas.height=h=height
        image=ctx.createImageData(w,h)
        ids=new Int32Array(w*h)
        depth=new Float32Array(w*h)
        light=new Uint8ClampedArray(w*h)
      }
      ids.fill(0)
      light.fill(0)
      depth.fill(-Infinity)
      const [u,v,n]=frame(yaw,pitch), [fitU,fitV]=frame(...basePose)
      const length=dir=>size.reduce((sum,m,i)=>sum+m*Math.abs(dir[i]),0)
      const scale=magnify*Math.min(0.82*w/length(fitU),0.80*h/length(fitV),.91*w/length(u),.90*h/length(v))
      function transform(src,dst) {
        for (let i=0;i<src.length;i+=3) {
          const x=(src[i]-center[0])*scale, y=(src[i+1]-center[1])*scale, z=(src[i+2]-center[2])*scale
          dst[i]=w/2+x*u[0]+y*u[1]+z*u[2]
          dst[i+1]=h/2-x*v[0]-y*v[1]-z*v[2]
          dst[i+2]=x*n[0]+y*n[1]+z*n[2]
        }
      }
      for (const {vertices,screen,triangles,index,bore} of parts) {
        transform(vertices,screen)
        for (let j=0;j<triangles.length;j+=3)
          raster(screen,3*triangles[j],3*triangles[j+1],3*triangles[j+2],index,bore)
      }
      // The opening in a through bore can show only background in an axial
      // view. Give empty rays a hit target without drawing a false solid disk.
      for (const b of holes) {
        const side=n[b.axis]>0?1:-1
        if (b.through!==true || Math.abs(n[b.axis])<1e-5) continue
        const disk=[],mid=b.center.slice()
        mid[b.axis]+=side*b.depth/2
        disk.push(...mid)
        for (let j=0;j<=80;j++) {
          const p=mid.slice(),t=j*Math.PI/40
          p[(b.axis+1)%3]+=Math.cos(t)*b.diameter/2
          p[(b.axis+2)%3]+=Math.sin(t)*b.diameter/2
          disk.push(...p)
        }
        transform(disk,disk)
        for (let j=1;j<=80;j++) raster(disk,0,j*3,(j+1)*3,-b.index,true)
      }
    }

    function raster(p,a,b,c,id,bore) {
      const dx=p[b]-p[a], dy=p[b+1]-p[a+1], dz=p[b+2]-p[a+2]
      const ex=p[c]-p[a], ey=p[c+1]-p[a+1], ez=p[c+2]-p[a+2]
      const nz=dx*ey-dy*ex
      if (Math.abs(nz)<1e-9 || id>0 && nz>0) return
      const nx=dy*ez-dz*ey, ny=dz*ex-dx*ez, len=Math.hypot(nx,ny,nz)
      const diffuse=Math.max(0,(.46*nx+.75*ny-.49*nz)/len)
      const value=(86+125*diffuse-21*nz/len)*(bore ? .68 : 1)
      const zx=-nx/nz,zy=-ny/nz
      if (p[a+1]>p[b+1]) [a,b]=[b,a]
      if (p[a+1]>p[c+1]) [a,c]=[c,a]
      if (p[b+1]>p[c+1]) [b,c]=[c,b]
      const ax=p[a],ay=p[a+1],az=p[a+2],bx=p[b],by=p[b+1],cx=p[c],cy=p[c+1]
      const ac=(cx-ax)/(cy-ay),ab=(bx-ax)/(by-ay),bc=(cx-bx)/(cy-by)
      const end=Math.min(h,Math.ceil(cy-.5))
      for (let y=Math.max(0,Math.ceil(ay-.5));y<end;y++) {
        const py=y+.5, l=ax+ac*(py-ay),r=py<by?ax+ab*(py-ay):bx+bc*(py-by)
        const x0=Math.max(0,Math.ceil(Math.min(l,r)-.5)),x1=Math.min(w,Math.ceil(Math.max(l,r)-.5))
        let z=az+(py-ay)*zy+(x0+.5-ax)*zx
        const last=y*w+x1
        for (let i=y*w+x0;i<last;i++,z+=zx) {
          if (id<0) {
            if (!ids[i]) ids[i]=id
          } else if (z>depth[i]) {
            depth[i]=z
            ids[i]=id
            light[i]=value
          }
        }
      }
    }
    function shade() {
      const data=image.data
      const active=idByIndex.indexOf(selected), over=idByIndex.indexOf(hover)
      const d=Math.max(1,Math.round(.8*ratio)),dy=w*d
      data.fill(0)
      for (let y=0,i=0;y<h;y++) {
        const grad=13*(.5-y/h)
        for (let x=0;x<w;x++,i++) {
          const id=ids[i]
          if (!id) continue
          const current=Math.abs(id),hit=current===active,hot=current===over
          if (id<0 && !hit && !hot) continue
          const left=x>=d?ids[i-d]:id, right=x<w-d?ids[i+d]:id
          const up=y>=d?ids[i-dy]:id, down=y<h-d?ids[i+dy]:id
          const edge=id!==left || id!==right || id!==up || id!==down
          const value=light[i]+grad+9*(x/w-.5),o=4*i
          if (hit || hot) {
            data[o]=edge?15:hit?12+.12*value:35+.55*value
            data[o+1]=edge?74:hit?51+.39*value:75+.53*value
            data[o+2]=edge?202:hit?154+.56*value:125+.54*value
          } else if (edge) {
            const outside=left<=0 || right<=0 || up<=0 || down<=0
            const base=outside?49:35+.30*value
            data[o]=base;data[o+1]=base+10;data[o+2]=base+23
          } else {
            data[o]=value-9;data[o+1]=value;data[o+2]=value+13
          }
          data[o+3]=id<0&&!edge?(hit?44:22):255
        }
      }
      ctx.putImageData(image,0,0)
    }
    function pick(e) {
      if (!ids) return
      const rect=canvas.getBoundingClientRect()
      const x=Math.floor((e.clientX-rect.left)*w/rect.width),y=Math.floor((e.clientY-rect.top)*h/rect.height)
      if (x>=0 && x<w && y>=0 && y<h) return idByIndex[Math.abs(ids[y*w+x])]
    }
    function view(key) {
      basePose=poses[key]||poses.iso
      ;[yaw,pitch]=basePose
      magnify=1
      hover=null
      queue()
    }
    function zoom(factor) {
      if (!(factor>0 && Number.isFinite(factor))) return
      magnify=clip(magnify*factor,.2,12)
      queue()
    }
    function gap() {
      const [a,b]=pointers.values()
      return Math.hypot(a.x-b.x,a.y-b.y)
    }
    canvas.addEventListener('pointerdown',e=>{
      if (!parts.length || e.button!==0) return
      canvas.setPointerCapture(e.pointerId)
      pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
      if (pointers.size>1) {drag=true;pinch=gap()}
      canvas.style.cursor='grabbing'
    })
    canvas.addEventListener('pointermove',e=>{
      const p=pointers.get(e.pointerId)
      if (!p) {
        if (pointers.size) return
        const id=pick(e)
        if (id!==hover) {hover=id;queue(false)}
        canvas.style.cursor=id?'pointer':'grab'
        return
      }
      const dx=e.clientX-p.x,dy=e.clientY-p.y
      if (!drag && Math.hypot(dx,dy)<4) return
      hover=null; drag=true
      p.x=e.clientX;p.y=e.clientY
      if (pointers.size>1) {
        const next=gap()
        if (pinch) zoom(next/pinch)
        pinch=next
      } else {
        yaw-=dx*.009
        pitch+=dy*.009
        queue()
      }
    })
    function finish(e) {
      if (!pointers.delete(e.pointerId) || pointers.size) return
      const id=!drag && e.type==='pointerup' && pick(e)
      drag=false; hover=null
      canvas.style.cursor='grab'
      if (id) {selected=id;onSelectId?.(id)}
      queue()
    }
    for (const name of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(name,finish)
    canvas.addEventListener('pointerleave',()=>{hover=null;queue(false)})
    canvas.addEventListener('wheel',e=>{
      if (!parts.length) return
      e.preventDefault()
      zoom(Math.exp(-clip(e.deltaY*(e.deltaMode?18:1),-350,350)*.0016))
    },{passive:false})
    canvas.addEventListener('dblclick',()=>view('iso'))
    const observer=new ResizeObserver(()=>queue())
    observer.observe(canvas)
    return {
      load(model) {
        selected=null
        ids=null
        holes=[]
        idByIndex=[undefined]
        parts=(model?.mesh||[]).map(m=>{
          const index=idByIndex.push(m.id)-1
          const hole=model.holes.find(b=>b.id===m.id)
          if (hole) holes.push({...hole,index})
          return {...m,index,bore:!!hole,screen:new Float64Array(m.vertices.length)}
        })
        if (model) {
          center=model.min.map((a,i)=>(a+model.max[i])/2)
          size=model.min.map((a,i)=>model.max[i]-a)
        }
        view('iso')
      },
      select(id) {selected=id;hover=null;queue(false)},
      view,zoom,resize:()=>queue()
    }
  }
  root.ReductViewer=viewer
})(globalThis)
