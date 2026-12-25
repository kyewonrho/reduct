// Only fixed dependency URLs are requested. Never use model contents in URLs,
// headers, logs or request bodies. Verify every response before importing it.
import {analyze} from './occ.mjs?v=5'
const packages=[
  ['replicad@1.2.2/dist/casting-vXEZqO1R.js','+bmKi2xUoCYttnHahZSEPgT9pRLDnq4g/OchMxzwRE/lhQwBvwsVp4Gd7XfcP/IH'],
  ['replicad@1.2.2/dist/replicad.js','UjnGz4QBoApi+DY3etVWQ8CybwUGIILO8YGm8Pjff2VoGUmBGZ5bFM7kJViFaK6X'],
  ['replicad-opencascadejs@1.2.1/dist/replicad_single.js','MK5HMwWTIEiTrP5umWhrVFOecyQDS9P0Jkw3FkIulzXuVdRYEJ9ZaEg/fi7bqa1W'],
  ['replicad-opencascadejs@1.2.1/dist/replicad_single.wasm','B4HdT7YW+YImNhNzE2qKCTCL9JKwqAAas4mdNq6hRC/dQ4zWCUpvkgwungXeeReM']
]
async function dependency([path,hash]) {
  const urls=['https://cdn.jsdelivr.net/npm/'+path,'https://unpkg.com/'+path]
  if(['localhost','127.0.0.1','[::1]'].includes(self.location.hostname))
    urls.unshift(new URL('./vendor/'+path.split('/').pop(),import.meta.url))
  for(const url of urls){
    try{
      const res=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
        integrity:'sha384-'+hash,signal:AbortSignal.timeout(30000)})
      if(res.ok)return await res.arrayBuffer()
    }catch{}
  }
  throw Error('모듈 다운로드에 실패했습니다.')
}
function source(text){return URL.createObjectURL(new Blob([text],{type:'text/javascript'}))}
self.onmessage=async ({data})=>{
  let error='정밀 분석 파일을 내려받지 못했습니다. 인터넷 연결을 확인하세요.'
  try{
    const [casting,main,glue,wasmBinary]=await Promise.all(packages.map(dependency))
    error='브라우저에서 정밀 분석 모듈을 시작하지 못했습니다.'
    const part=source(casting)
    const bundle=source(new TextDecoder().decode(main).replace('"./casting-vXEZqO1R.js"',JSON.stringify(part)))
    const [cad,{default:init}]=await Promise.all([import(bundle),import(source(glue))])
    error='정밀 분석용 WebAssembly를 시작할 수 없습니다. 브라우저의 지원 여부를 확인하세요.'
    // This Emscripten build fetches again when given wasmBinary. Instantiate
    // the already authenticated bytes once, without any secondary request.
    const module=await WebAssembly.compile(wasmBinary)
    const oc=await init({instantiateWasm(imports,receive){
      const instance=new WebAssembly.Instance(module,imports)
      receive(instance,module)
      return instance.exports
    }})
    cad.setOC(oc)
    error='솔리드를 처리하지 못했습니다. 조립품, 열린 면 또는 지나치게 복잡한 형상인지 확인하세요.'
    self.postMessage({model:await analyze(cad,oc,data)})
  }catch(e){
    self.postMessage({error:e instanceof Error&&/^[가-힣][가-힣 ·.]+$/.test(e.message)?e.message:error})
  }
}
