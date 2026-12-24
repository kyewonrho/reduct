// One isolated, short-lived WASM instance per model. No external origin or upload.
self.onmessage=async ({data})=>{
  let error='정밀 분석용 모듈을 불러오지 못했습니다. 잠시 후 다시 시도하세요.'
  try{
    const [{default:init},cad,{analyze}]=await Promise.all([
      import('./vendor/replicad_single.js'),import('./vendor/replicad.js'),import('./occ.mjs')
    ])
    error='정밀 분석용 WebAssembly를 시작할 수 없습니다. 브라우저의 지원 여부와 연결을 확인하세요.'
    const oc=await init({locateFile:path=>new URL('./vendor/'+path,import.meta.url).href})
    cad.setOC(oc)
    error='솔리드를 처리하지 못했습니다. 조립품, 열린 면 또는 지나치게 복잡한 형상인지 확인하세요.'
    self.postMessage({model:await analyze(cad,oc,data)})
  }catch(e){
    self.postMessage({error:e instanceof Error&&/^[가-힣][가-힣 ·.]+$/.test(e.message)?e.message:error})
  }
}
