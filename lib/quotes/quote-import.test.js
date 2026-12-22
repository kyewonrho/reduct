'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {parseQuotePages} = require('../../quotes/quote-import');

function quotation(){
  return [
    ['유효기간','견적일로부터 7일'],
    ['견적금액','₩11,000','※ 부가세 포함'],
    ['No','세 부 내 용','수량','단 가','금 액','세 액'],
    ['1','커버 A_01','5 EA','2,000','10,000','1,000'],
    ['2','고정판 3','2개','500','1,000','100'],
    ['3','배송비','1 EA','0','0','0'],
    ['합','계','11,000','1,100'],
    ['프로젝트명','공급가','11,000'],
    ['제품 조립','부가세','1,100'],
    ['소계 (VAT 포함)','12,100'],
    ['네고 (VAT 포함)','1,100'],
    ['총액 (VAT 포함)','11,000'],
    ['[비고]'],
    ['제작 수량','7개'],
    ['납기','발주 후 10일']
  ];
}

// Synthetic PDF.js text runs, out of stream order and with slightly varying baselines.
function page(rows){
  return rows.flatMap((r,i)=>r.map((str,j)=>({
    str,transform:[1,0,0,1,10+j*88,750-i*20+j%2],width:60,height:9
  }))).reverse();
}

test('REDUCT quote imports line items, zero-cost shipping, VAT, negotiated discount and explicit lead',()=>{
  const rows=quotation();
  const expected={
    lines:[{name:'커버 A_01',quantity:5,unitPrice:2000},{name:'고정판 3',quantity:2,unitPrice:500},
      {name:'배송비',quantity:1,unitPrice:0}],
    vat:1100,discount:1100,amount:11000,lead:'발주 후 10일',message:'제작 수량 7개'
  };
  assert.deepEqual(parseQuotePages([page(rows)]),expected);
  assert.deepEqual(parseQuotePages([page(rows.slice(0,4)),page([rows[2],...rows.slice(4)])]),expected);
  rows.pop();
  assert.equal(parseQuotePages([page(rows)]).lead,'');
});

test('no partial import on missing, malformed or inconsistent quote fields',()=>{
  for(const [index,column,value] of [
    [1,1,'₩11,001'],[2,1,'단순 안내'],[3,2,'0 EA'],[3,3,'2,00'],[3,4,'10,001'],
    [4,0,'3'],[5,1,'x'.repeat(101)],[6,2,'11,001'],[7,2,'11,001'],[8,2,'1,101'],
    [9,1,'12,101'],[10,1,'1,101'],[11,1,'11,001']
  ]){
    const rows=quotation();
    rows[index][column]=value;
    assert.throws(()=>parseQuotePages([page(rows)]));
  }
  for(const set of [[[]],[page(quotation().slice(0,6))],[page(quotation()),page(quotation())]]){
    assert.throws(()=>parseQuotePages(set));
  }
});
