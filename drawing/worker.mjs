// One isolated, short-lived WASM instance per model. No browser origin other
// than our own static assets is needed; the file never leaves this worker.
import init from './vendor/replicad_single.js'
import * as cad from './vendor/replicad.js'
import {analyze} from './occ.mjs'
self.onmessage=async ({data})=>{
  try{
    const oc=await init({locateFile:path=>new URL('./vendor/'+path,import.meta.url).href})
    cad.setOC(oc)
    self.postMessage({model:await analyze(cad,oc,data)})
  }catch{
    self.postMessage({error:'솔리드를 처리하지 못했습니다. 조립품, 열린 면 또는 지나치게 복잡한 형상인지 확인하세요.'})
  }
}
