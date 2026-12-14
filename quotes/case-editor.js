'use strict'

// Decode one local raster at a time. Drawing the browser-oriented pixels onto
// a fresh canvas removes EXIF and avoids sending the original camera file.
async function encodeCasePhoto(file){
  if(file.size>20*1024*1024)throw new Error('사진 한 장은 20MB까지 가능합니다.')
  const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer())
  const starts=(...signature)=>signature.every((value,i)=>bytes[i]===value)
  const type=starts(255,216,255)?'image/jpeg':
    starts(137,80,78,71,13,10,26,10)?'image/png':
    starts(82,73,70,70)&&String.fromCharCode(...bytes.slice(8))==='WEBP'?'image/webp':''
  if(!type)throw new Error('JPG, PNG, WebP 사진을 선택해 주세요.')

  const source=new Image(),canvas=document.createElement('canvas')
  const url=URL.createObjectURL(file.slice(0,file.size,type))
  const blob=(mime,quality)=>new Promise(resolve=>canvas.toBlob(resolve,mime,quality))
  const dataURL=encoded=>new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(reader.result)
    reader.onerror=()=>reject(new Error())
    reader.readAsDataURL(encoded)
  })
  let format='image/webp'
  async function resize(edge,limit){
    const longest=Math.max(source.naturalWidth,source.naturalHeight)
    for(let size=Math.min(edge,longest);size>0;size=Math.floor(size*.8)){
      canvas.width=Math.max(1,Math.round(source.naturalWidth*size/longest))
      canvas.height=Math.max(1,Math.round(source.naturalHeight*size/longest))
      const ctx=canvas.getContext('2d',{alpha:false})
      ctx.fillStyle='#fff'
      ctx.fillRect(0,0,canvas.width,canvas.height)
      ctx.imageSmoothingQuality='high'
      ctx.drawImage(source,0,0,canvas.width,canvas.height)
      for(const quality of [.88,.76,.66]){
        let encoded=await blob(format,quality)
        // Browsers without a WebP encoder can return PNG instead.
        if(format==='image/webp'&&encoded?.type!==format){
          format='image/jpeg'
          encoded=await blob(format,quality)
        }
        if(!encoded?.size||encoded.type!==format)throw new Error()
        if(encoded.size<=limit)return dataURL(encoded)
      }
    }
    throw new Error()
  }
  try{
    source.src=url
    await source.decode()
    const image=await resize(2000,860*1024),preview=await resize(600,120*1024)
    return {image:image.split(',')[1],thumb:preview.split(',')[1],preview}
  }catch{
    throw new Error('사진을 읽을 수 없습니다. 다른 파일을 선택해 주세요.')
  }finally{
    URL.revokeObjectURL(url)
    source.removeAttribute('src')
    canvas.width=canvas.height=0
  }
}

function editCase(project,afterSave){
  if(pending||$('.caseEditor',main))return
  const photos=(project?.photos||[]).map(key=>({key,preview:casePhotoURL(key,true)}))
  const dialog=document.createElement('dialog')
  dialog.className='caseEditor'
  dialog.setAttribute('aria-labelledby','caseEditTitle')
  dialog.innerHTML=`<form class="fields">
    <div class="caseEditHead">
      <h2 id="caseEditTitle">제조사례 ${project?'수정':'등록'}</h2>
      <button type="button" aria-label="편집 창 닫기" data-close>${icon('X',24)}</button>
    </div>
    <div class="caseEditBody">
      <div class="caseEditRow">
        <label>제목<input name="title" required maxlength="100" placeholder="제작 품목과 공정을 입력해 주세요" autofocus></label>
        <label>분류<select name="category" required>
          <option value="">분류 선택</option>
          ${caseFilters.slice(1).map(category=>`<option>${html(category)}</option>`).join('')}
        </select></label>
      </div>
      <label>내용 <small>선택</small><span class="caseChars"></span>
        <textarea name="body" rows="4" maxlength="3000" placeholder="소재, 가공 방식, 제작 특징 등을 소개해 주세요."></textarea>
      </label>
      <section aria-labelledby="caseImageTitle">
        <h3 id="caseImageTitle">사진 <span></span></h3>
        <p id="caseImageHelp">첫 번째 사진이 대표 사진입니다. 공개 가능한 사진만 올려 주세요.</p>
        <input type="file" hidden multiple accept="image/jpeg,image/png,image/webp">
        <ol class="caseDrafts"></ol>
        <button class="caseAddPhoto" type="button" aria-describedby="caseImageHelp">
          <span>${icon('CloudUpload',22)} 사진 추가</span>
          <small>JPG · PNG · WebP　장당 20MB 이하</small>
        </button>
      </section>
    </div>
    <div class="caseEditFoot">
      <div class="caseEditFeedback">
        <div role="status"></div>
        <progress aria-label="사진 처리 진행률" hidden></progress>
        <div role="alert" hidden></div>
      </div>
      <div class="caseEditActions">
        <button type="button" class="btn" data-close>취소</button>
        <button class="btn primary" type="submit">${project?'수정 저장':'사례 등록'}</button>
      </div>
    </div>
  </form>`
  const find=selector=>$(selector,dialog)
  const form=find('form'),title=find('[name=title]'),category=find('select'),body=find('textarea')
  const upload=find('[type=file]'),add=find('.caseAddPhoto'),list=find('.caseDrafts')
  const submit=find('[type=submit]'),progress=find('progress'),status=find('[role=status]'),error=find('[role=alert]')
  let preparing=false,saving=false,dirty=false
  const active=()=>dialog.isConnected&&dialog.open
  const count=()=>find('.caseChars').textContent=body.value.length.toLocaleString('ko-KR')+' / 3,000'
  title.value=project?.title||''
  category.value=project?.category||''
  body.value=project?.body||''
  body.oninput=count
  form.oninput=()=>{dirty=true}
  count()

  function report(message=''){
    error.textContent=message
    error.hidden=!message
    status.textContent=''
  }
  function advance(done,total,text){
    progress.hidden=!total
    progress.max=total||1
    progress.value=done
    status.textContent=text
  }
  function draw(){
    find('#caseImageTitle span').textContent=photos.length+' / 12'
    add.hidden=photos.length===12
    list.innerHTML=photos.map((photo,i)=>`<li data-index="${i}">
      <div class="caseDraftImage">
        <img src="${html(photo.preview)}" alt="사진 ${i+1}${i===0?' (대표)':''}">
        <span>${i+1}</span>
        <button type="button" data-move="remove" aria-label="사진 ${i+1} 삭제" title="사진 삭제">${icon('X',19)}</button>
      </div>
      <div class="caseDraftTools">
        <button type="button" data-move="back" aria-label="사진 ${i+1} 앞으로 이동" title="앞으로 이동" ${i?'':'disabled'}>${icon('ChevronLeft',19)}</button>
        <button type="button" data-move="cover" aria-label="사진 ${i+1} 대표 사진 지정" aria-pressed="${!i}" ${i?'':'disabled'}>${i?'대표로':'대표'}</button>
        <button type="button" data-move="next" aria-label="사진 ${i+1} 뒤로 이동" title="뒤로 이동" ${i===photos.length-1?'disabled':''}>${icon('ChevronRight',19)}</button>
      </div>
    </li>`).join('')
  }
  list.onclick=event=>{
    const button=event.target.closest('[data-move]')
    if(!button||preparing||saving)return
    const move=button.dataset.move,index=Number(button.closest('li').dataset.index)
    const [photo]=photos.splice(index,1)
    const target=move==='cover'?0:move==='back'?index-1:move==='next'?index+1:Math.min(index,photos.length-1)
    if(move!=='remove')photos.splice(target,0,photo)
    dirty=true
    draw()
    report()
    status.textContent=move==='remove'?`사진 ${index+1} 삭제됨`:move==='cover'?'대표 사진을 변경했습니다.':`사진 ${target+1}번으로 이동했습니다.`
    const row=list.children[target]
    const focus=row?.querySelector(`[data-move="${move}"]:not(:disabled)`)||row?.querySelector('.caseDraftTools button:not(:disabled)')||add
    focus.focus()
  }
  async function prepare(files){
    if(preparing||saving||!files.length)return
    if(photos.length+files.length>12)return report('사진은 최대 12장까지 올릴 수 있습니다.')
    report()
    preparing=list.inert=submit.disabled=add.disabled=true
    const rejected=[]
    try{
      for(const [i,file] of files.entries()){
        advance(i,files.length,`사진 준비 중 ${i+1} / ${files.length}`)
        try{
          const photo=await encodeCasePhoto(file)
          if(!active())return
          photos.push(photo)
          dirty=true
          draw()
        }catch(err){
          rejected.push(file.name.slice(0,48)+' · '+err.message)
        }
        if(!active())return
      }
    }finally{
      preparing=list.inert=submit.disabled=add.disabled=false
      advance(0,0,'')
    }
    if(rejected.length)report(rejected[0]+(rejected.length>1?` 외 ${rejected.length-1}장`:''))
    else status.textContent=`사진 ${files.length}장을 추가했습니다.`
  }
  add.onclick=()=>upload.click()
  upload.onchange=()=>{
    const files=Array.from(upload.files)
    upload.value=''
    prepare(files)
  }
  add.ondragover=e=>{e.preventDefault();add.classList.add('drag')}
  add.ondragleave=()=>add.classList.remove('drag')
  add.ondrop=e=>{
    e.preventDefault()
    add.classList.remove('drag')
    prepare(Array.from(e.dataTransfer.files))
  }

  form.onsubmit=async event=>{
    event.preventDefault()
    if(saving||preparing||pending)return
    report()
    if(!title.value.trim()){title.focus();return report('제목을 입력해 주세요.')}
    if(!photos.length){add.focus();return report('사진을 한 장 이상 추가해 주세요.')}
    pending=saving=true
    find('.caseEditBody').inert=true
    dialog.querySelectorAll('[data-close], [type=submit]').forEach(button=>button.disabled=true)
    let saved
    try{
      // Reuse successful uploads after a partial failure. Temporary keys expire
      // after one hour, so keep the local draft for a later retry.
      const todo=photos.filter(photo=>!photo.key||photo.expires<=Date.now())
      for(const [i,photo] of todo.entries()){
        advance(i,todo.length+1,`사진 업로드 중 ${i+1} / ${todo.length}`)
        const {key}=await post({action:'caseUpload',image:photo.image,thumb:photo.thumb})
        if(!active())return
        if(!key)throw new Error('사진을 저장하지 못했습니다. 다시 시도해 주세요.')
        photo.key=key
        photo.expires=Date.now()+55*60*1000
      }
      advance(todo.length,todo.length+1,'제조사례 저장 중…')
      saved=await post({action:'caseSave',title:title.value.trim(),body:body.value.trim(),
        category:category.value,photos:photos.map(photo=>photo.key),...(project?{id:project.id,version:project.version}:{})})
      if(!saved?.ok||!saved.id)throw new Error('저장 결과를 확인할 수 없습니다.')
    }catch(err){
      report(err.message)
      return
    }finally{
      pending=saving=false
      find('.caseEditBody').inert=false
      dialog.querySelectorAll('[data-close], [type=submit]').forEach(button=>button.disabled=false)
      advance(0,0,'')
    }
    if(!active())return
    dialog.close()
    try{await afterSave(saved.id)}
    catch{toast('저장했습니다. 새로고침해 목록을 확인해 주세요.')}
  }
  async function dismiss(){
    if(saving)return
    if(!dirty||await confirmAction('편집 종료','변경한 내용을 저장하지 않고 닫을까요?','저장 안 함'))dialog.close()
  }
  dialog.querySelectorAll('[data-close]').forEach(button=>button.onclick=dismiss)
  dialog.oncancel=e=>{e.preventDefault();dismiss()}
  dialog.onclose=()=>dialog.remove()
  draw()
  main.append(dialog)
  dialog.showModal()
}
