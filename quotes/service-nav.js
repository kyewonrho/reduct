'use strict'

;(()=>{
  const root=document.getElementById('serviceNav')
  const view=root.dataset.view
  const lang=document.documentElement.lang
  try{localStorage.setItem('reduct-language',lang)}catch{}

  const mount=(member=null,unread=0)=>window.redNav.mount(root,{member,unread,view})
  const get=async key=>{
    const response=await fetch('/api/quotes?'+key+'=1',{cache:'no-store',credentials:'same-origin'})
    return response.ok?response.json():null
  }

  let generation=0
  async function refresh(){
    const run=++generation
    mount()
    // Keep navigation available even when the session service is offline.
    const session=await get('session').catch(()=>null)
    if(!session?.member||run!==generation)return
    mount(session.member)
    const updates=await get('updates').catch(()=>null)
    if(run===generation&&updates?.count>0)mount(session.member,updates.count)
  }
  refresh()
  window.addEventListener('pageshow',event=>{if(event.persisted)refresh()})

  // The language picker keeps the fragment. Some translated pages combine
  // design sections or use a different ID for the same subject.
  function resolveSection(){
    const id=location.hash.slice(1)
    if(!id||document.getElementById(id))return
    const alternatives={
      capability:['technology','optimization'],technology:['capability','optimization'],
      scope:['project','optimization'],project:['scope','optimization'],
      partners:['case'],manufacturing:['case'],'engineering-services':['optimization'],
      'cost-check':['project-request'],'project-request':['contact']
    }
    if(!Object.hasOwn(alternatives,id))return
    const target=alternatives[id].find(name=>document.getElementById(name))
    if(!target)return
    history.replaceState(history.state,'','#'+target)
    document.getElementById(target).scrollIntoView({block:'start',behavior:'instant'})
  }
  resolveSection()
  window.addEventListener('hashchange',resolveSection)

  // Match anchor offsets to the actual header when text wraps or zoom changes.
  if('ResizeObserver' in window){
    new ResizeObserver(()=>{
      if(root.offsetHeight)document.documentElement.style.setProperty('--service-nav-height',root.offsetHeight+'px')
    }).observe(root)
  }
})()
