'use strict'
;(()=>{
  const button=document.getElementById('installGuide')
  const info=document.getElementById('installInfo')
  let prompt=null
  button.hidden=navigator.standalone===true||matchMedia('(display-mode: standalone)').matches
  addEventListener('beforeinstallprompt',event=>{
    event.preventDefault()
    prompt=event
  })
  addEventListener('appinstalled',()=>{button.hidden=true;prompt=null})
  button.onclick=async()=>{
    const installer=prompt
    if(installer){
      prompt=null
      try{
        await installer.prompt()
        return
      }catch{}
    }
    info.showModal()
  }
})()
