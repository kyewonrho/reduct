'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {quoteStages} = require('../../quotes/catalog');

const scope = vm.createContext({
  window:{},
  day:at=>new Date(at+9*3600000).toISOString().slice(0,10),
  icon:name=>`<svg data-icon="${name}"></svg>`
});
for (const file of ['lang-catalog','lang-actions','lang-board','progress']) {
  const source = fs.readFileSync(path.resolve(__dirname,'../../quotes',file+'.js'),'utf8');
  vm.runInContext(source,scope,{filename:file+'.js',timeout:1500});
}
const {quoteProgress,quoteStageLabel,quoteProgressIndex} = scope;
const labels = ['견적문의','견적검토','제작 착수','배송중','제작완료'];
const at = n=>Date.UTC(2026,0,n,15); // midnight of the next day in Korea

test('the private timeline shows review as soon as staff act and preserves public stage filters',()=>{
  const indices = [0,1,1,1,1,2,1,1,3,4];
  indices.forEach((index,state)=>{
    const q = {state};
    assert.equal(quoteProgressIndex(q),index);
    assert.equal(quoteStageLabel(q),labels[index]);
    const html = quoteProgress(q);
    assert.deepEqual([...html.matchAll(/class="progressLabel">([^<]+)/g)].map(m=>m[1]),labels);
    const items = html.match(/<li\b[\s\S]*?<\/li>/g);
    assert.equal(items.filter(item=>item.includes('aria-current="step"')).length,1);
    assert.match(items[index],/aria-current="step"/);
    assert.equal(items.filter(item=>item.includes('data-icon="Check"')).length,index===4?5:index);
    assert.doesNotMatch(html,/<time/);
  });
  assert.equal(quoteProgress({state:99}),'');
  assert.deepEqual(quoteStages.map(stage=>stage.states),[[0,1],[2,3,4,6,7],[5],[8],[9]]);
});

test('only known event dates appear, and transfer confirmation is distinct from production',()=>{
  const order = {created:at(4),confirmedAt:at(5),reportedAt:at(6),paidAt:at(7),productionAt:at(8),shippedAt:at(9),completedAt:at(10)};
  const replies = [{reviewer:true,created:at(2)},{reviewer:true,created:at(3),amount:500},{reviewer:false,created:at(12)}];
  for (const [state,day] of [[0,2],[1,3],[2,4],[3,5],[4,6],[6,7],[7,8],[5,9],[8,10],[9,11]]) {
    const html = quoteProgress({state,created:at(1),replies:state===1?[replies[0],replies[2]]:replies,order});
    assert.equal(html.match(/<time datetime="([^"]+)"/)[1],'2026-01-'+String(day).padStart(2,'0'));
  }
  assert.doesNotMatch(quoteProgress({state:1,created:at(1),replies:[replies[2]]}),/<time/);
  const card = {state:5,order:{payment:'card',productionAt:at(3),paidAt:null}};
  assert.equal(quoteStageLabel(card),'제작 착수');
  assert.match(quoteProgress(card),/2026\.01\.04/);
  assert.equal(quoteStageLabel({state:7,order:{payment:'transfer',paidAt:at(3)}}),'견적검토');
});

test('new card orders wait for approval before showing production while legacy starts remain visible',()=>{
  const order={payment:'card',created:at(3),productionAt:null,paidAt:null}
  const pending={state:3,order}
  assert.equal(quoteProgressIndex(pending),1)
  assert.match(quoteProgress(pending),/카드 승인 대기/)
  assert.doesNotMatch(quoteProgress(pending),/제작 시작/)
  const approved={state:7,order:{...order,paidAt:at(4)}}
  assert.equal(quoteProgressIndex(approved),1)
  assert.match(quoteProgress(approved),/카드 승인 완료/)
  assert.match(quoteProgress(approved),/2026-01-05/)
  const started={state:5,order:{...approved.order,productionAt:at(5)}}
  assert.equal(quoteProgressIndex(started),2)
  assert.match(quoteProgress(started),/제작 시작/)
  assert.match(quoteProgress(started),/2026-01-06/)
})

test('all progress labels and events have English and Japanese translations',()=>{
  const translations = scope.window.redTranslations;
  const samples = Array.from({length:10},(_,state)=>quoteProgress({state}));
  samples.push(quoteProgress({state:1,replies:[{reviewer:true,created:at(1)}]}));
  const terms = new Set([...samples.join('').matchAll(/[가-힣]+(?: [가-힣]+)*/g)].map(m=>m[0]));
  for (const key of terms) {
    assert.ok(translations[key]?.[0],key);
    assert.ok(translations[key]?.[1],key);
  }
});
