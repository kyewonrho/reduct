'use strict'

// A grade belongs to one process. Each order keeps its own displayed grade
// and process, so changing this list will never relabel an earlier request.
const printMaterials = [
  ['SLA','광경화 레진',[
    ['9600 레진','백색'],['LEDO 6060 레진','아이보리'],['Grey 레진','회색'],
    ['Black 레진','회흑색'],['Imagine Black 레진','검정'],['딥 블랙 레진','검정'],
    ['8001 레진','투명','반투명'],['9000HE 레진','백색'],['8228 레진','황록색'],
    ['CBY 레진','연노랑'],['내열 레진 (Temp)','연노랑'],['X 레진 (시제품용)','임의 색상']
  ]],
  ['SLS','나일론',[
    ['3201PA-F 나일론','회흑색'],['1172 Pro 나일론','백색'],['3301PA 나일론','백색'],['3401GB 나일론','회백색']
  ]],
  ['MJF','나일론',[
    ['PA11-HP 나일론','검정','내추럴 그레이'],['PA12-HP 나일론','검정','내추럴 그레이'],
    ['PA12S-HP 나일론','검정','회백색'],['PAC-HP 나일론','풀컬러']
  ]],
  ['FDM','플라스틱',[
    ['ABS','검정','백색'],['ABS-ESD','검정'],['ASA','검정','백색'],['PLA-P','검정','백색','빨강','파랑'],
    ['PA12-CF','검정'],['TPU','회색','반투명','파랑','검정','백색'],['PEBA','백색'],['PEEK','갈색']
  ]],
  ['SLM','금속',[
    ['스테인리스 316L','원색'],['티타늄 TC4','은회색'],
    ['알루미늄 6061','원색','스페이스 그레이','빨강','핑크','하늘색','진녹색','샌드 골드','사파이어 블루','검정']
  ]],
  ['BJ','금속 바인더 제팅',[['스테인리스 BJ-316L','원색']]],
  ['WJP','풀컬러 레진',[['풀컬러 레진','풀컬러'],['풀컬러 고인성 레진','풀컬러']]]
]
const cncMaterials = [
  ['금속',['알루미늄 6061','알루미늄 7075','스테인리스 SUS304','탄소강 45#','황동 H59','순동 T2']],
  ['플라스틱·복합재',['ABS','PC (폴리카보네이트)','PMMA (아크릴)','POM (아세탈)','나일론 PA6','FR-4 (유리섬유 에폭시)','베이클라이트']]
]
function cncFinishes(material){
  let extra=[]
  if(material.startsWith('알루미늄'))extra=['비드 블라스팅','브러싱','아노다이징','경질 아노다이징','전도성 아노다이징']
  else if(/^(황동|순동)/.test(material))extra=['패시베이션','브러싱']
  else if(/^(스테인리스|탄소강)/.test(material))extra=['비드 블라스팅','브러싱']
  else if(material.startsWith('PC '))extra=['증기 연마']
  else if(material.startsWith('PMMA '))extra=['거울 연마']
  return ['가공 상태 그대로',...extra]
}

function materialOptions(select,groups,first,custom=true){
  const selected=select.value
  select.replaceChildren(new Option(first,''))
  for(const [name,items] of groups){
    const container=name?document.createElement('optgroup'):select
    if(name){container.label=name;select.append(container)}
    for(const [value,text] of items)container.append(new Option(text||value,value))
  }
  select.append(new Option('협의 필요','협의 필요'))
  if(custom)select.append(new Option('직접 입력','직접 입력'))
  if(Array.from(select.options).some(item=>item.value===selected))select.value=selected
}

function useCatalog(form,kind){
  const f=form.elements, material=f.material, option=f.option
  const custom=key=>{
    const input=f[key+'Text']
    input.hidden=f[key].value!=='직접 입력'
    input.required=!input.hidden
  }
  if(kind==='cnc'){
    materialOptions(material,cncMaterials.map(([name,items])=>[name,items.map(item=>[item])]),'소재를 선택해 주세요')
    function finish(){
      materialOptions(option,[['',cncFinishes(material.value).map(item=>[item])]],'표면 처리를 선택해 주세요')
      custom('option')
    }
    material.addEventListener('change',finish)
    finish()
    return
  }
  const color=f.printColor
  function grades(){
    const active=printMaterials.find(([process])=>process===option.value)
    const groups=(active?[active]:printMaterials).map(([process,group,items])=>[process+' · '+group,items.map(([name])=>[name])])
    materialOptions(material,groups,'소재를 선택해 주세요')
    custom('material')
  }
  function colors(){
    const list=printMaterials.find(([, ,items])=>items.some(([name])=>name===material.value))
    const items=list?.[2].find(([name])=>name===material.value)?.slice(1)||[]
    const area=color.closest('label')
    area.hidden=color.disabled=!items.length
    color.required=!!items.length
    color.value=''
    materialOptions(color,[['',items.map(item=>[item])]],'색상을 선택해 주세요',false)
    if(items.length===1)color.value=items[0]
    form.querySelector('#printExtra').textContent=items.includes('풀컬러')
      ?'풀컬러용 색상 데이터 전달 방법은 담당자와 별도로 협의해 주세요.'
      :material.value.startsWith('X 레진')?'X 레진은 레진 종류와 색상을 지정할 수 없습니다.'
      :'소재를 먼저 고르면 출력 방식이 자동으로 선택됩니다.'
  }
  materialOptions(option,[['',printMaterials.map(([code,family])=>[code,code+' · '+family])]],'출력 방식을 선택해 주세요')
  material.addEventListener('change',()=>{
    const group=printMaterials.find(([, ,items])=>items.some(([name])=>name===material.value))
    if(group)option.value=group[0]
    else if(!option.value&&material.value==='협의 필요')option.value='협의 필요'
    custom('option')
    colors()
  })
  option.addEventListener('change',()=>{
    const was=material.value
    if(!option.value&&was){material.value='';custom('material')}
    grades()
    if(material.value!==was)colors()
  })
  grades()
  colors()
}
