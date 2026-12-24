// Copy locked browser modules without adding the CAD library to any API.
import { mkdirSync, cpSync, readFileSync, copyFileSync, existsSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { strict as assert } from 'node:assert'
import { analyze } from './occ.mjs'
copyFileSync('lib/drawing/occ.mjs','drawing/occ.mjs')
const out=resolve('drawing/vendor')
const pkg=resolve('node_modules/replicad')
const wasm=resolve('node_modules/replicad-opencascadejs')
mkdirSync(out,{recursive:true})
cpSync(join(pkg,'dist'),out,{recursive:true,filter:file=>!file.includes('/dist/')||file.endsWith('.js')})
for(const name of ['replicad_single.js','replicad_single.wasm'])copyFileSync(join(wasm,'dist',name),join(out,name))
for(const dir of [pkg,wasm]){
  const src=join(dir,'LICENSE')
  if(existsSync(src))copyFileSync(src,join(out,dir.split('/').at(-1)+'-LICENSE.txt'))
}

if (process.argv.includes('--verify')) {
  const cad=await import('replicad')
  const {default:init}=await import('replicad-opencascadejs')
  const oc=await (init.default||init)({wasmBinary:readFileSync(join(wasm,'dist/replicad_single.wasm'))})
  cad.setOC(oc)
  const result=await analyze(cad,oc,new Blob([readFileSync('drawing/example.step')]))
  assert(result.faces.length===6 && result.holes.length===5,'datum or bore mismatch')
  assert(result.holes.some(h=>Math.abs(h.diameter-22)<1e-6))
  assert(Math.abs(result.volume-42081.23944)<.01)
  assert(['front','top','right','iso'].every(v=>result.views[v].visible.length))
  for (const [i,v] of [80,50,12].entries())assert(Math.abs(result.max[i]-result.min[i]-v)<1e-5)
  console.log('Verified OCCT STEP solid, 5 holes, 6 planes, volume and 4 projections')
}
