'use strict'
// Decide only when entering the site. A resize or keyboard must never cancel an upload or draft.
;(()=>{
  const device=matchMedia('(max-width:1120px), (pointer:coarse) and (max-width:1366px)')
  const url=new URL(location.href)
  const layout=url.searchParams.get('layout')
  const onMobile=/^\/m\/?$/.test(url.pathname)
  const override=['desktop','mobile'].includes(layout)?layout:''
  let preference=override
  try{
    if(!override)preference=sessionStorage.getItem('reduct-display')
    if(onMobile&&!override&&(preference==='desktop'||!device.matches))preference='mobile'
    if(preference)sessionStorage.setItem('reduct-display',preference)
  }catch{}
  const mobile=preference==='mobile'||(preference!=='desktop'&&device.matches)
  window.redDisplay={mobile:override?mobile:onMobile||mobile}
  if(override)url.searchParams.delete('layout')
  const oldSection=/^#(home|about|overview|optimization|technology|process|case|project|project-request|contact|partners|capability)$/.test(url.hash)
  if((url.pathname==='/'||/^\/quotes\/?$/.test(url.pathname))&&mobile&&!oldSection&&!url.searchParams.has('career_submitted')&&!url.searchParams.has('career')){
    url.pathname='/m'
    location.replace(url.href)
  }else if(onMobile&&override==='desktop'){
    url.pathname='/'
    if(url.hash==='#requests')url.hash='board'
    location.replace(url.href)
  }else if(override)history.replaceState(history.state,'',url)
})()
