// Install two pinned, pre-built distributions outside the site's dependencies.
// Build time only. No customer model, external runtime script or third-party upload.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, cpSync, readFileSync, rmSync, copyFileSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { strict as assert } from 'node:assert'
import { analyze } from './occ.mjs'
const tmp=mkdtempSync(join(tmpdir(),'red-drawing-'))
copyFileSync("lib/drawing/occ.mjs","drawing/occ.mjs")
const out=resolve('drawing/vendor')
try{
  const versions=['replicad@1.2.2','replicad-opencascadejs@1.2.1']
  writeFileSync(join(tmp,'package.json'),'{"private":true}')
  execFileSync('npm',['install','--prefix',tmp,'--ignore-scripts','--no-package-lock','--no-audit','--no-fund','--fetch-retries=1',...versions],{cwd:tmp,stdio:'inherit',timeout:90000})
  const src=join(tmp,'node_modules')
  const pkg=join(src,'replicad'),wasm=join(src,'replicad-opencascadejs')
  const require=createRequire(join(tmp,'package.json'))
  const cad=await import(pathToFileURL(join(pkg,'dist/replicad.js')))
  const init=require('replicad-opencascadejs')
  const oc=await (init.default||init)({wasmBinary:readFileSync(join(wasm,'dist/replicad_single.wasm'))})
  cad.setOC(oc)
  const result=await analyze(cad,oc,new Blob([readFileSync('drawing/example.step')]))
  assert(result.faces.length===6 && result.holes.length===5,'datum or bore mismatch')
  assert(result.holes.some(h=>Math.abs(h.diameter-22)<1e-6))
  assert(Math.abs(result.volume-42081.23944)<.01)
  assert(['front','top','right','iso'].every(v=>result.views[v].visible.length))
  for (const [i,v] of [80,50,12].entries())assert(Math.abs(result.max[i]-result.min[i]-v)<1e-5)
  mkdirSync(out,{recursive:true})
  cpSync(join(pkg,'dist'),out,{recursive:true,filter:file=>!file.includes('/dist/')||file.endsWith('.js')})
  for(const name of ['replicad_single.js','replicad_single.wasm'])copyFileSync(join(wasm,'dist',name),join(out,name))
  for(const dir of [pkg,wasm]){
    const src=join(dir,'LICENSE')
    if(existsSync(src))copyFileSync(src,join(out,dir.split('/').at(-1)+'-LICENSE.txt'))
  }
  console.log('Verified OCCT STEP solid, 5 holes, 6 planes, volume and 4 projections')
}finally{
  rmSync(tmp,{recursive:true,force:true})
}
