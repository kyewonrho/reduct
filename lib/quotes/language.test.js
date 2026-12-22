'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

function run(context,file) {
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../../quotes',file+'.js'),'utf8'),context,{filename:file+'.js',timeout:1500});
}

function fixture(search='') {
  const state=new Map();
  const localStorage={getItem:key=>state.get(key),setItem:(k,v)=>state.set(k,v)};
  const text=data=>({nodeType:3,data});
  function element(tagName,childNodes=[],locked=false) {
    const n={nodeType:1,tagName,childNodes,matches:s=>locked&&s.includes('translate'),
      hasAttribute:key=>key==='value'&&Object.hasOwn(n,'value'),get textContent(){return this.childNodes.map(t=>t.data).join('')}};
    for(const t of childNodes)t.parentElement=n;
    return n;
  }
  const field=element('OPTION',[text('필요')]);
  const raw=element('B',[text('견적 게시판')],true);
  const body=element('BODY',[field,raw]);
  const title=element('TITLE',[text('제조 견적 요청 | REDUCT')]);
  const document={documentElement:{lang:'ko'},body,querySelectorAll:()=>[],querySelector:q=>q==='title'?title:null};
  const context=vm.createContext({window:{},URLSearchParams,URL,localStorage,document,
    location:{search,href:'https://example.org/'+search+'#write/mold'},history:{replaceState(){}},
    addEventListener(){},MutationObserver:class {observe(){} disconnect(){}}});
  for(const script of ['shared-nav','lang-catalog','lang-guide','lang-actions','lang-board'])run(context,script);
  let switchLanguage;
  context.window.redNav.picker=(_,onChange)=>{switchLanguage=onChange};
  run(context,'i18n');
  return {document,title,raw,field,localStorage,switchLanguage,t:context.window.redText};
}

test('switching languages keeps form values and customer content intact',()=>{
  const {document,title,raw,field,localStorage,switchLanguage}=fixture('?lang=en');
  assert.equal(title.textContent,'Request a Quote | REDUCT');
  for(const [lang,label] of [['en','Required'],['ja','必要'],['ko','필요'],['en','Required']]){
    switchLanguage(lang);
    assert.equal(field.value,'필요');
    assert.equal(field.textContent,label);
    assert.equal(raw.textContent,'견적 게시판');
    assert.equal(document.documentElement.lang,lang);
    assert.equal(localStorage.getItem('reduct-language'),lang);
  }
});

test('all original projects, service names, upload notices and order stages have translations',()=>{
  const {switchLanguage,t}=fixture('?lang=invalid');
  const labels=[
    ...require('./cases.json').flatMap(p=>[p.title,p.category]),
    ...require('../../quotes/catalog').quoteStages.map(s=>s.label),'배송 시작','거래 완료',
    '3D 프린팅','CNC 가공','금형 제작','금형 설계','사출 최적화 설계','PCB 제작',
    '견적 품목','품목 2','품목 추가','품목명','품목 삭제','품목별 입력','품목별 견적','단가 (원)','소계','합계','발주 품목',
    '발주하기','카드결제','계좌이체','이체 완료','제조 시작','입금 확인 대기','입금 확인 완료',
    '카드 승인 대기','명세서 발급용 이메일','카드 승인 완료','엠터치 수기결제',
    '결제 요청 정보 자동 삭제',
    '결제 확인 후 담당자가 ‘제조 시작’을 누르면 결제 요청에 입력한 상품명, 이름, 전화번호, 이메일(명세서 발급용 포함)이 자동 삭제됩니다. 원본 견적과 결제 금액, 처리 시각은 유지됩니다.',
    '입금 후 3시간 이내에 입금을 확인하고 제작을 시작합니다.',
    '결제 정보 입력 후 3시간 이내에 카드 승인을 확인하고 제작을 시작합니다.',
    '납기 영업일 기준 5~7일','1,540원','2세트','제조사례 등록','사진 업로드 중 1 / 2',
    'model.stl 파일을 첨부할 수 없습니다. CNC 가공은 STP · STEP 형식의 파일을 첨부해 주세요.'
  ];
  for(const lang of ['ko','en','ja']){
    switchLanguage(lang);
    for(const label of labels){
      if(lang==='ko')assert.equal(t(label),label);
      else assert.doesNotMatch(t(label),/[가-힣]/,lang+' '+label);
    }
  }
});
