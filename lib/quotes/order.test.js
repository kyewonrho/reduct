'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {randomBytes,randomUUID,scryptSync} = require('node:crypto');
const {Redis} = require('../project-hub/store');
const Security = require('../project-hub/security');
const {boardConfig} = require('./members');
const {Board} = require('./board');
const {Outbox} = require('./outbox');
const {Files} = require('./files');
const {Bank} = require('./bank');
const mockBank = {account:'0'.repeat(14),holder:'가상 계좌'};
const {createHandler} = require('../../api/quotes');

const local = process.env.QUOTE_TEST_LOCAL_REDIS==='1';
const url = local ? 'http://127.0.0.1:17862' : process.env.QUOTE_TEST_REDIS_URL;
const integration = {skip:!url};
const pdf = Buffer.from('%PDF-1.7\n%synthetic\n%%EOF\n');
const card = {method:'manual',product:'비공개 주문 품목',name:'주문담당자',phone:'+82 10-0000-1111',
  email:'private@example.org',statementEmail:'statement@example.org'};
const certificate = ()=>({action:'upload',kind:'certificate',name:'비공개증명서.pdf',key:randomUUID(),
  index:0,size:pdf.length,data:pdf.toString('base64')});
const drawing = ()=>({action:'upload',kind:'cnc',name:'drawing.stp',key:randomUUID(),index:0,size:3,data:'AQID'});

async function fixture(withBank=true,mtouch) {
  assert.match(url,/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/);
  const hub = {url,token:local?'test-only':process.env.QUOTE_TEST_REDIS_TOKEN || '',
    hash:randomUUID(),secret:randomBytes(32),key:randomBytes(32),namespace:'test:orders:'+randomUUID()};
  const config = boardConfig(hub);
  const redis = new Redis(config);
  const box = new Outbox(config,redis);
  if (withBank) await new Bank(config,redis).setup({operator:true,admin:true},{action:'bankSetup',...mockBank});
  const files = new Files(config,redis);
  const deliveries = [];
  const handler = createHandler({configuration:()=>hub,redis,mtouch,deliver:async key=>{
    deliveries.push(key);
    return {status:'skipped'};
  }});
  async function request(cookie,data,status=200,origin='https://test.invalid') {
    const headers = {host:'test.invalid',origin,cookie,'content-type':'application/json'};
    const req = typeof data==='string' ? {url:'/api/quotes'+data,method:'GET',headers} :
      {url:'/api/quotes',method:'POST',headers,body:data};
    const res = {setHeader(k,v){this[k]=v;},end(value){this.body=JSON.parse(value);}};
    await handler(req,res);
    assert([].concat(status).includes(res.statusCode),res.statusCode+' '+res.body.message);
    assert.match(res['Cache-Control'],/no-store/);
    return res;
  }
  const signup = async name=>(await request('',{action:'signup',name,email:name+'@example.org',password:randomUUID(),agree:true}))['Set-Cookie'][0].split(';')[0];
  const staff = Security.COOKIE+'='+Security.issueSession(hub);
  const owner = await signup('owner');
  async function create() {
    const file = drawing();
    await request(owner,file);
    return (await request(owner,{action:'create',kind:'cnc',files:[file.key],title:'부품 제작',agree:true,
      details:{quantity:12,material:'알루미늄',option:'연마'}},201)).body.id;
  }
  const read = async (id,actor=owner)=>(await request(actor,'?id='+id)).body;
  async function price(id,amount=456000) {
    await request(staff,{action:'reply',id,message:'견적입니다.',amount,lead:'3주'});
    return (await read(id)).replies.at(-1).created;
  }
  const notices = async actor=>(await request(actor,'?updates=1')).body.items;
  const receipt = async (id,quoteAt)=>{
    const cert=certificate();
    await request(owner,cert);
    return {action:'order',id,quoteAt,certificate:cert.key,payment:'transfer',agree:true};
  };
  return {config,redis,box,files,deliveries,request,signup,owner,staff,create,read,price,notices,receipt};
}

test('itemized staff replies on legacy requests bind the verified sum to the order',integration,async()=>{
  const {owner,staff,request,create,read,receipt} = await fixture();
  const id = await create();
  const part = {name:'알루미늄 가공',quantity:12,unitPrice:2500};
  const lines = [part,{name:'연마',quantity:1,unitPrice:4500},{name:'배송비',quantity:1,unitPrice:0}];
  const offer = {action:'reply',id,message:'견적입니다.',lines,amount:34500,lead:'2주'};
  await request(owner,offer,403);
  await request(owner,{action:'reply',id,message:'문의',lines},403);
  for (const change of [
    {amount:34501},{amount:null},{usdTotal:'1.00'},{lines:null},{lines:[]},{lines:Array(31).fill(part),amount:930000},
    {lines:[{...part,name:'  '}],amount:30000},{lines:[{...part,quantity:1.5}],amount:3750},
    {lines:[{...part,unitPrice:-1},lines[1]],amount:4488},{lines:[{...part,unitPrice:1.5}],amount:18},
    {lines:[lines[2]],amount:0},{lines:[lines[2]],vat:1,amount:1},
    {lines:[{...part,quantity:99999999,unitPrice:999999999999}]},{lines:[{...part,secret:'x'},lines[1]]}
  ]) await request(staff,{...offer,...change},400);
  assert.deepEqual((await read(id)).replies,[]);
  await request(staff,offer);
  const post = await read(id);
  assert.equal(post.items,undefined);
  assert.deepEqual(post.replies[0].lines,lines);
  assert.equal(post.replies[0].amount,offer.amount);
  assert.equal(Object.hasOwn(post.replies[0],'vat'),false);
  assert.equal(Object.hasOwn(post.replies[0],'discount'),false);
  assert.doesNotMatch(JSON.stringify((await request('','')).body),/unitPrice|알루미늄/);
  await request(owner,await receipt(id,post.replies[0].created));
  assert.equal((await read(id)).order.amount,offer.amount);
  await request(staff,offer,409);
});

test('staff itemized quotes preserve explicit VAT and discount and order only the checked final amount',integration,async()=>{
  const {owner,staff,request,create,read,receipt} = await fixture();
  const id = await create();
  const base = {action:'reply',id,message:'견적 안내'};
  const lines = [{name:'가공',quantity:3,unitPrice:4000},{name:'마감',quantity:1,unitPrice:500},
    {name:'배송비',quantity:1,unitPrice:0}];
  const offer = {...base,lines,vat:1250,discount:750,amount:13000};
  await request(owner,offer,403);
  await request(owner,{...base,vat:0},403);
  for (const data of [
    {...base,amount:12500,vat:0},{...base,amount:12500,discount:0},{...base,discount:0},
    {...base,usdTotal:'1.00',amount:12500,vat:1250},{...offer,usdTotal:'1.00'},
    {...offer,amount:13001},{...offer,vat:-1,amount:11749},{...offer,discount:-1,amount:13751},
    {...offer,vat:null,amount:11750},{...offer,discount:'750'},{...offer,vat:1250.5,discount:750.5},
    {...offer,vat:12501,amount:24251},{...offer,discount:13750,amount:0},
    {...offer,lines:[{name:'가공',quantity:2,unitPrice:500000000000}],vat:0,discount:1,amount:999999999999},
    {...offer,lines:[{name:'가공',quantity:1,unitPrice:999999999999}],vat:2,discount:1000000000000,amount:1}
  ]) await request(staff,data,400);
  assert.deepEqual((await read(id)).replies,[]);
  await request(staff,{...base,lines,vat:0,discount:0,amount:12500});
  await request(staff,{...base,lines,vat:12500,amount:25000});
  await request(staff,{...base,lines,discount:12499,amount:1});
  await request(staff,offer);
  const {replies} = await read(id);
  assert.deepEqual(replies.at(-1).lines.at(-1),{name:'배송비',quantity:1,unitPrice:0});
  assert.deepEqual(replies.map(r=>[r.vat,r.discount,r.amount]),[
    [0,0,12500],[12500,undefined,25000],[undefined,12499,1],[1250,750,13000]
  ]);
  assert.doesNotMatch(JSON.stringify((await request('','')).body),/vat|discount/);
  await request(owner,await receipt(id,replies.at(-1).created));
  assert.equal((await read(id)).order.amount,offer.amount);
  await request(staff,offer,409);
});

test('only staff can ship paid orders and complete them, updating the board and owner notifications',integration,async()=>{
  for (const payment of ['transfer','card']) {
    const {owner,staff,request,create,read,price,receipt,notices,deliveries} = await fixture();
    const id = await create();
    const ship = {action:'shipOrder',id}, complete = {action:'completeOrder',id};
    const inStage = async stage=>(await request(owner,'?mine=1&kind=cnc&stage='+stage)).body.count;
    await request('',ship,401);
    await request(staff,ship,409);
    const order = await receipt(id,await price(id));
    assert.equal(await inStage(1),1);
    if (payment === 'card') Object.assign(order,{payment,card});
    await request(owner,order);
    assert.equal(await inStage(1),1);
    assert.equal(await inStage(2),0);
    await request(staff,ship,409);
    if (payment === 'transfer') {
      await request(staff,{action:'confirmOrder',id});
      assert.equal(await inStage(1),1);
      await request(owner,{action:'reportTransfer',id});
      assert.equal(await inStage(1),1);
    }
    await request(staff,{action:'confirmPayment',id});
    assert.equal(await inStage(1),1);
    assert.equal(await inStage(2),0);
    await request(staff,ship,409);
    await request(staff,{action:'startProduction',id});
    const before = (await read(id)).order;
    const previousMail = deliveries.length;
    assert.equal(await inStage(1),0);
    assert.equal(await inStage(2),1);
    await request(owner,ship,403);
    await request(staff,complete,409);
    await request(staff,{...ship,shippedAt:1},400);
    const racing = await Promise.all([request(staff,ship,[200,409]),request(staff,ship,[200,409])]);
    assert.deepEqual(racing.map(r=>r.statusCode).sort(),[200,409]);
    const sent = await read(id);
    assert.equal(sent.state,8);
    assert(sent.order.shippedAt>Math.max(before.paidAt,before.productionAt));
    assert.equal(await inStage(2),0);
    assert.equal(await inStage(3),1);
    assert.deepEqual(await notices(owner),[{id,at:sent.order.shippedAt}]);
    await request(owner,complete,403);
    await request(staff,complete);
    const done = await read(id);
    assert.equal(done.state,9);
    assert(done.order.completedAt>sent.order.shippedAt);
    assert.deepEqual(done.order,{...before,shippedAt:sent.order.shippedAt,completedAt:done.order.completedAt});
    assert.equal((await request(owner,{action:'seen',id,at:sent.order.shippedAt})).body.seen,false);
    assert.deepEqual(await notices(owner),[{id,at:done.order.completedAt}]);
    assert.equal(await inStage(3),0);
    assert.equal(await inStage(4),1);
    assert.equal((await request('','?stage=4')).body.items[0].order,undefined);
    await request(staff,complete,409);
    await request(staff,ship,409);
    assert.equal(deliveries.length,previousMail);
  }
});

test('orders require the owner, latest priced reply, consent, valid method and an owned certificate',integration,async()=>{
  const {owner,staff,signup,request,create,price,read,receipt,notices,deliveries} = await fixture();
  const other = await signup('other');
  const id = await create();
  const order = await receipt(id,Date.now());
  await request(owner,order,409);
  await request(staff,{action:'confirmOrder',id},409);
  const previous = await price(id,1000);
  const latest = await price(id,2000);
  await request(owner,{...order,quoteAt:previous},409);
  order.quoteAt = latest;
  await request('',order,401);
  await request(staff,order,403);
  await request(other,order,403);
  await request(owner,order,403,'https://elsewhere.invalid');
  for (const change of [
    {agree:false},{agree:'true'},{certificate:''},{payment:undefined},{payment:'cash'},
    {quoteAt:String(latest)},{card:null},{card},{amount:2000},{lead:'가짜 납기'}
  ]) await request(owner,{...order,...change},400);
  const stranger = certificate();
  await request(other,stranger);
  await request(owner,{...order,certificate:stranger.key},409);
  const cad = drawing();
  await request(owner,cad);
  await request(owner,{...order,certificate:cad.key},400);
  assert.equal((await read(id)).order,undefined);
  assert.equal(deliveries.filter(key=>key.startsWith('o-')).length,0);
  await request(staff,{action:'reply',id,message:'납기 확인 중입니다.'});
  await request(owner,{action:'reply',id,message:'확인했습니다.'});
  const result = await request(owner,order);
  assert.deepEqual(result.body,{ok:true});
  const detail = await read(id);
  assert.equal(detail.state,3);
  assert.equal(detail.order.amount,2000);
  assert.equal(detail.order.quoteAt,latest);
  assert.equal(detail.order.lead,'3주');
  assert.equal(detail.order.payment,'transfer');
  assert.deepEqual(detail.order.bank,{bank:'하나은행',...mockBank});
  assert.deepEqual((await read(id,staff)).order.bank,detail.order.bank);
  await request(other,'?id='+id,403);
  for(const visitor of ['',other,owner,staff]){
    await request(visitor,'?bank=1',403);
    assert.equal((await request(visitor,'?page=1')).body.items[0].order,undefined);
  }
  assert.equal(detail.order.card,undefined);
  assert.equal(detail.order.confirmedAt,null);
  assert.equal(detail.order.productionAt,null);
  assert.equal(detail.order.paidAt,null);
  assert(detail.order.created>detail.replies.at(-1).created);
  assert.equal(deliveries.at(-1),'o-'+id+'-'+detail.order.created);
  const count = deliveries.length;
  assert.equal((await request(owner,'?state=3')).body.count,1);
  await request(owner,{action:'confirmOrder',id},403);
  await request(owner,{action:'startProduction',id},403);
  await request(staff,{action:'startProduction',id},409);
  await request(staff,{action:'confirmPayment',id},409);
  await request(staff,{action:'confirmOrder',id});
  const confirmed = await read(id);
  assert.equal(confirmed.state,4);
  assert(confirmed.order.confirmedAt>detail.order.created);
  assert.equal(confirmed.order.paidAt,null);
  assert.equal(confirmed.order.productionAt,null);
  assert.deepEqual(await notices(owner),[{id,at:confirmed.order.confirmedAt}]);
  assert.equal((await request(owner,'?state=3')).body.count,0);
  assert.equal((await request(owner,'?mine=1&state=4')).body.count,1);
  await request(staff,{action:'confirmOrder',id},409);
  await request(staff,{action:'startProduction',id},409);
  await request(staff,{action:'confirmPayment',id},409);
  assert.deepEqual(await read(id),confirmed);
  assert.equal(deliveries.length,count);
});

test('manual card approval precedes staff production start, which removes payment contacts atomically',integration,async()=>{
  const {config,redis,box,files,owner,staff,signup,request,create,price,read,receipt,notices,deliveries} = await fixture();
  const other = await signup('other');
  const id = await create();
  const order = {...await receipt(id,await price(id)),payment:'card',card};
  const fileUrl = '?id='+id+'&file='+order.certificate+'&index=0';
  await request(owner,{...order,card:{...card,method:'sms'}},400);
  for (const patch of [undefined,null,{}, {...card,method:'credit'}, {...card,phone:'1234567'},
    {...card,phone:'0'.repeat(16)}, {...card,phone:'010xx1111'}, {...card,product:' '},
    {...card,name:''}, {...card,name:'a'.repeat(51)}, {...card,product:'a'.repeat(101)},
    {...card,email:'invalid'}, {...card,email:'a'.repeat(255)+'@example.org'},
    {...card,amount:100}, {...card,cardNumber:'redacted'}, {...card,pin:'redacted'},
    {...card,pan:'redacted'}, {...card,expiry:'redacted'}, {...card,cvv:'redacted'}]) {
    await request(owner,{...order,card:patch},400);
  }
  const {statementEmail,...missing} = card;
  await request(owner,{...order,card:missing},400);
  for (const invalid of [null,123,[],false,'','   ','invalid','test@local','a@b.c,foo@example.org',
    'a@b..com','a@-shop.example','a..b@shop.example',
    'a@example.org\r\nBcc:other@example.org','a'.repeat(255)+'@example.org']) {
    await request(owner,{...order,card:{...card,statementEmail:invalid}},400);
  }
  await request(owner,{...order,paidAt:Date.now()},400);
  await request(owner,{...order,productionAt:Date.now()},400);
  assert.equal((await read(id)).order,undefined);
  await request(owner,fileUrl,403);
  const before = (await notices(staff))[0];
  await request(owner,order);
  const post = await read(id);
  const {order:privateOrder} = post;
  assert.equal(post.state,3);
  assert.equal(privateOrder.confirmedAt,null);
  assert.equal(privateOrder.productionAt,null);
  assert.equal(privateOrder.paidAt,null);
  assert.equal(privateOrder.reportedAt,null);
  const cert = privateOrder.certificate;
  assert.equal(cert.key,order.certificate);
  assert.deepEqual(privateOrder.card,card);
  assert.deepEqual((await read(id,staff)).order,privateOrder);
  assert(!post.files.some(file=>file.key===cert.key));
  assert.deepEqual((await notices(staff))[0],{id,at:privateOrder.created});
  assert.equal((await request(staff,{action:'seen',...before})).body.seen,false);
  for (const user of [staff,owner]) assert.equal((await request(user,fileUrl)).body.data,pdf.toString('base64'));
  await request(other,fileUrl,403);
  await request(other,'?id='+id,403);
  await request('',fileUrl,401);
  const paymentContacts = [card.email,statementEmail,card.name,card.product,card.phone];
  const sensitive = [cert.name,cert.key,...paymentContacts];
  const safe = value=>sensitive.forEach(s=>assert(!JSON.stringify(value).includes(s)));
  for (const user of ['',owner,staff,other]) {
    const list = (await request(user,'?state=3')).body;
    assert.equal(list.count,1);
    assert.equal(list.items[0].order,undefined);
    safe(list);
  }
  const encrypted = await redis.command('GET',config.namespace+':post:'+id);
  safe(encrypted);
  safe(await box.list());
  safe(deliveries);
  const rawPost = Security.decrypt(encrypted,config.key);
  assert.equal(await redis.command('TTL',files.file(rawPost.owner,cert.key)),-1);
  const events = (await box.list()).items;
  assert.equal(events.filter(event=>event.type==='order').length,1);
  await request(owner,{action:'delete',id},403);
  await request(owner,{action:'confirmOrder',id},403);
  await request(owner,{action:'confirmPayment',id},403);
  await request(owner,{action:'reportTransfer',id},409);
  await request(staff,{action:'startProduction',id},409);
  await request(staff,{action:'confirmOrder',id},409);
  await request(staff,{action:'shipOrder',id},409);
  await request(staff,{action:'completeOrder',id},409);
  await request(staff,{action:'confirmPayment',id,paidAt:Date.now()},400);
  await request(staff,{action:'reply',id,message:'변경',amount:10},409);
  assert.deepEqual(await read(id),post);
  const count = deliveries.length;
  const approve = {action:'confirmPayment',id};
  const approvals = await Promise.all([request(staff,approve,[200,409]),request(staff,approve,[200,409])]);
  assert.deepEqual(approvals.map(r=>r.statusCode).sort(),[200,409]);
  const confirmed = await read(id);
  assert.equal(confirmed.state,7);
  assert(confirmed.order.paidAt>privateOrder.created);
  assert.equal(confirmed.order.confirmedAt,confirmed.order.paidAt);
  assert.equal(confirmed.order.productionAt,null);
  assert.deepEqual(confirmed.order.card,card);
  assert.equal(deliveries.length,count);
  assert.deepEqual((await box.list()).items,events);
  assert.deepEqual(await notices(owner),[{id,at:confirmed.order.paidAt}]);
  assert.equal((await request(owner,{action:'seen',id,at:confirmed.order.paidAt})).body.seen,true);
  assert.deepEqual(await notices(owner),[]);
  assert.equal((await request(owner,'?mine=1&state=3')).body.count,0);
  assert.equal((await request(owner,'?mine=1&state=7')).body.count,1);
  const start = {action:'startProduction',id};
  await request(owner,start,403);
  await request(staff,{...start,card},400);
  await request(staff,{...start,productionAt:Date.now()},400);
  await request(staff,approve,409);
  await request(staff,{action:'shipOrder',id},409);
  assert.deepEqual((await read(id,staff)).order,confirmed.order);
  const starts = await Promise.all([request(staff,start,[200,409]),request(staff,start,[200,409])]);
  assert.deepEqual(starts.map(r=>r.statusCode).sort(),[200,409]);
  const production = await read(id);
  const {productionAt} = production.order;
  assert(productionAt>confirmed.order.paidAt);
  const expected = {...confirmed.order,productionAt,card:{method:'manual'}};
  assert.deepEqual(production,{...confirmed,state:5,order:expected});
  assert.deepEqual((await read(id,staff)).order,expected);
  const stored = Security.decrypt(await redis.command('GET',config.namespace+':post:'+id),config.key);
  assert.deepEqual(stored,{...rawPost,state:5,order:expected});
  for (const value of paymentContacts) assert(!JSON.stringify(stored).includes(value));
  assert.equal((await request(owner,fileUrl)).body.data,pdf.toString('base64'));
  assert.equal((await request(owner,'?mine=1&state=7')).body.count,0);
  assert.equal((await request(owner,'?mine=1&state=5')).body.count,1);
  assert.deepEqual(await notices(owner),[{id,at:productionAt}]);
  assert.equal(deliveries.length,count);
  assert.deepEqual((await box.list()).items,events);
  await request(staff,{action:'startProduction',id},409);
  await request(staff,{action:'confirmPayment',id},409);
  await request(staff,{action:'reply',id,message:'수정',amount:12000},409);
  await request(staff,{action:'reply',id,message:'진행합니다.'});
  await request(owner,{action:'reply',id,message:'확인했습니다.'});
  const final = await read(id);
  assert(final.replies.at(-1).created>productionAt);
  assert.equal(final.state,5);
  assert.deepEqual(final.order,expected);
  await request(owner,{action:'delete',id},403);
  await request(staff,{action:'delete',id});
  assert.equal((await box.list()).count,0);
  assert.equal(await redis.command('EXISTS',files.file(rawPost.owner,cert.key)),0);
  assert.equal(await redis.command('GET',files.usage),'0');
  assert.deepEqual(await notices(owner),[]);
  assert.deepEqual(await notices(staff),[]);
  await request(staff,fileUrl,404);
});

test('simultaneous manual card requests produce one pending order, mail event and certificate binding',integration,async()=>{
  const {owner,staff,request,create,price,read,receipt,deliveries} = await fixture();
  const id = await create();
  const {email,...manual} = card;
  const order = {...await receipt(id,await price(id)),payment:'card',card:manual};
  await request(owner,{...order,card:{...manual,statementEmail:''}},400);
  await request(owner,{...order,card:{...manual,statementEmail:'invalid'}},400);
  const results = await Promise.all([request(owner,order,[200,409]),request(owner,order,[200,409])]);
  assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,409]);
  const pending = await read(id);
  assert.deepEqual(pending.order.card,{...manual,email:''});
  assert.equal(pending.state,3);
  assert.equal(pending.order.productionAt,null);
  await request(owner,order,409);
  await request(staff,{action:'confirmPayment',id});
  const approved = await read(id);
  assert.equal(approved.state,7);
  assert(approved.order.paidAt>pending.order.created);
  assert.equal(approved.order.productionAt,null);
  assert.equal(approved.order.confirmedAt,approved.order.paidAt);
  await request(staff,{action:'startProduction',id});
  assert.deepEqual((await read(id)).order.card,{method:'manual'});
  const other = await create();
  await request(owner,{...order,id:other,quoteAt:await price(other)},409);
  assert.equal((await read(other)).order,undefined);
  assert.equal(deliveries.filter(key=>key.startsWith('o-')).length,1);
});

test('an older SMS card order can still be viewed, confirmed and shipped with its production history intact',integration,async()=>{
  const {config,redis,files,owner,staff,request,create,price,read,receipt,deliveries} = await fixture();
  const id = await create();
  await request(owner,{...await receipt(id,await price(id)),payment:'card',card});
  // Seed the previous encrypted format and its matching state indexes in the local fixture.
  const board = new Board(config,redis,files);
  const actor = {admin:true,id:'staff'};
  const {raw,post} = await board.load(actor,id);
  const legacy = structuredClone(post);
  legacy.state = 5;
  legacy.order.confirmedAt = legacy.order.productionAt = legacy.order.created;
  legacy.order.card.method = 'sms';
  delete legacy.order.card.statementEmail;
  assert.equal((await board.save(actor,raw,post,legacy,'fixture')).saved,1);
  const before = await read(id);
  assert.deepEqual(before.order,legacy.order);
  assert.equal((await read(id,staff)).order.card.method,'sms');
  assert.equal(before.state,5);
  const count = deliveries.length;
  await request(staff,{action:'shipOrder',id},409);
  await request(staff,{action:'confirmPayment',id});
  const approved = await read(id);
  assert(approved.order.paidAt>legacy.order.productionAt);
  assert.deepEqual(approved,{...before,order:{...before.order,paidAt:approved.order.paidAt}});
  await request(staff,{action:'confirmPayment',id},409);
  await request(staff,{action:'shipOrder',id});
  assert.equal((await read(id)).state,8);
  assert.equal(deliveries.length,count);
});

test('a newer price committed during order submission prevents a stale certificate claim',integration,async()=>{
  const {redis,owner,staff,request,create,price,read,receipt,deliveries} = await fixture();
  const id = await create();
  const order = await receipt(id,await price(id));
  const command = redis.command.bind(redis);
  let newer;
  redis.command = async (...args)=>{
    if (args[0]==='EVAL' && args.some(arg=>typeof arg==='string' && arg.startsWith('o-'+id+'-'))) {
      redis.command = command;
      newer = await price(id,120000);
    }
    return command(...args);
  };
  await request(owner,order,409);
  assert(newer>order.quoteAt);
  assert.equal((await read(id)).order,undefined);
  assert.equal(deliveries.filter(key=>key.startsWith('o-')).length,0);
  await request(owner,{...order,quoteAt:newer});
  assert.equal((await read(id)).order.amount,120000);
  await request(staff,{action:'startProduction',id},409);
  await request(owner,{action:'reportTransfer',id});
  await request(staff,{action:'confirmPayment',id});
  await request(staff,{action:'startProduction',id});
  const production = await read(id);
  assert.equal(production.state,5);
  assert(production.order.paidAt<production.order.productionAt);
  assert.equal(production.order.confirmedAt,production.order.paidAt);
  assert(production.order.paidAt>production.order.created);
});

test('a transfer report notifies only staff, can only be made once, and is not a payment confirmation',integration,async()=>{
  const {owner,staff,request,create,price,receipt,read,notices,box,deliveries,signup} = await fixture();
  const other = await signup('other');
  for (const confirmed of [false,true]) {
    const id = await create();
    const report = {action:'reportTransfer',id};
    await request(owner,report,409);
    const payload = await receipt(id,await price(id));
    await request(owner,payload);
    if (confirmed) await request(staff,{action:'confirmOrder',id});
    const orderBefore = (await read(id)).order;
    assert.equal(orderBefore.reportedAt,null);
    const ownerBefore = await notices(owner);
    await request(staff,report,403);
    await request(other,report,403);
    await request(owner,{...report,paidAt:Date.now()},400);
    const count = deliveries.length;
    const results = await Promise.all([request(owner,report,[200,409]),request(owner,report,[200,409])]);
    assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,409]);
    const post = await read(id);
    const {reportedAt} = post.order;
    assert.equal(post.state,6);
    assert(reportedAt>Math.max(orderBefore.created,orderBefore.confirmedAt ?? 0));
    assert.equal(post.order.paidAt,null);
    assert.equal(post.order.productionAt,null);
    assert.equal(post.order.confirmedAt,orderBefore.confirmedAt);
    assert.equal((await request(staff,'?state=6')).body.count,1);
    assert.deepEqual(await notices(owner),ownerBefore);
    assert.deepEqual(await notices(staff),[{id,at:reportedAt}]);
    assert.deepEqual(deliveries.slice(count),['t-'+id+'-'+reportedAt]);
    assert.equal((await box.list()).items.filter(item=>item.type==='transfer').length,1);
    await request(owner,report,409);
    await request(staff,{action:'confirmOrder',id},409);
    await request(owner,{action:'confirmPayment',id},403);
    await request(staff,{action:'startProduction',id},409);
    await request(staff,{action:'startProduction',id,paidAt:Date.now()},400);
    await request(staff,{action:'confirmPayment',id,productionAt:Date.now()},400);
    const payment = await Promise.all([request(staff,{action:'confirmPayment',id},[200,409]),
      request(staff,{action:'confirmPayment',id},[200,409])]);
    assert.deepEqual(payment.map(r=>r.statusCode).sort(),[200,409]);
    const paid = await read(id);
    assert.equal(paid.state,7);
    assert(paid.order.paidAt>reportedAt);
    assert.equal(paid.order.productionAt,null);
    assert.equal(paid.order.confirmedAt,orderBefore.confirmedAt ?? paid.order.paidAt);
    assert.deepEqual(await notices(owner),[{id,at:paid.order.paidAt}]);
    assert.equal((await request(owner,'?mine=1&state=7')).body.count,1);
    assert.equal((await request(staff,'?state=6')).body.count,0);
    await request(owner,report,409);
    await request(owner,{action:'startProduction',id},403);
    await request(staff,{action:'startProduction',id});
    const production = await read(id);
    assert.equal(production.state,5);
    assert(production.order.paidAt>reportedAt);
    assert.equal(production.order.reportedAt,reportedAt);
    assert.equal(production.order.paidAt,paid.order.paidAt);
    assert(production.order.productionAt>paid.order.paidAt);
    assert.equal(production.order.confirmedAt,paid.order.confirmedAt);
    assert.deepEqual(await notices(owner),[{id,at:production.order.productionAt}]);
    assert.equal((await request(owner,{action:'seen',id,at:paid.order.paidAt})).body.seen,false);
    assert.equal((await request(staff,'?state=7')).body.count,0);
    assert.equal((await request(owner,'?state=5')).body.count,1);
    await request(staff,{action:'startProduction',id},409);
    await request(staff,{action:'confirmPayment',id},409);
    assert.equal(deliveries.length,count+1);
    await request(owner,report,409);
    await request(staff,{action:'delete',id});
    assert.equal((await box.list()).count,0);
  }
});

test('tooling is filtered separately and supports a manual quote and order without mold production options',integration,async()=>{
  const {owner,staff,request,read,price,receipt} = await fixture();
  const files = [];
  for (const name of ['금형설계.STP','추가부품.step']) {
    const part = {...drawing(),kind:'tooling',name};
    await request(owner,part);
    files.push(part.key);
  }
  const details = {material:'ABS',quantity:2,option:'4 캐비티'};
  const {body:{id}} = await request(owner,{action:'create',kind:'tooling',files,title:'사출 금형 설계',agree:true,details},201);
  const post = await read(id,staff);
  assert.equal(post.kind,'tooling');
  assert.equal(post.details.material,details.material);
  assert.equal(post.details.quantity,details.quantity);
  assert.equal(post.details.option,details.option);
  assert.equal(post.details.etching,undefined);
  assert.equal(post.details.texture,undefined);
  assert.equal(post.details.transfer,undefined);
  for (const kind of ['mold','design']) assert.equal((await request(owner,'?kind='+kind)).body.count,0);
  assert.equal((await request('','?kind=tooling')).body.count,1);
  await request(staff,{action:'reply',id,message:'견적',amount:250000,usdTotal:'1.00'},400);
  const offer = await price(id,250000);
  await request(owner,await receipt(id,offer));
  assert.equal((await read(id)).order.amount,250000);
  assert.equal((await request(owner,'?mine=1&kind=tooling&state=3')).body.count,1);
  await request(staff,{action:'delete',id});
});

test('a missing beneficiary blocks the transfer without committing an order or claiming the certificate',integration,async()=>{
  const {owner,request,read,create,price,receipt,redis,config} = await fixture(false);
  const id = await create();
  const payload = await receipt(id,await price(id));
  await request(owner,payload,503);
  assert.equal((await read(id)).order,undefined);
  await new Bank(config,redis).setup({operator:true,admin:true},{action:'bankSetup',...mockBank});
  await request(owner,payload);
  assert.equal((await read(id)).order.bank.account,mockBank.account);
});

async function mtouchFixture() {
  const calls = [], gateway = {result:{resultCd:'0000'}};
  const f = await fixture(true,{fetch:async(url,options={})=>{
    const path = new URL(url).pathname;
    calls.push(path);
    if (path==='/api/echo') {
      assert.equal(options.method || 'GET','GET');
      return Response.json({result:{resultCd:'0000'}});
    }
    assert.equal(path,'/api/status');
    assert.equal(options.method,'POST');
    assert.equal(typeof JSON.parse(options.body),'object');
    return Response.json(gateway);
  }});
  const {config,redis,create,price,receipt} = f;
  const username = 'reduct-admin', password = randomUUID(), salt = randomBytes(16);
  const hash = scryptSync(password,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024}).toString('base64url');
  const account = {username,salt:salt.toString('base64url'),hash,version:randomUUID()};
  await redis.command('SET',config.namespace+':operator',Security.encrypt(account,config.key));
  const login = await f.request('',{action:'operatorLogin',username,password});
  const operator = login['Set-Cookie'][0].split(';')[0];
  const key = prefix=>prefix+'_'+randomBytes(20).toString('hex');
  const setup = {action:'mtouchSetup',password,agree:true,publicKey:key('pk'),payKey:key('sk'),licenseKey:key('lc')};
  const safe = value=>{
    const data = JSON.stringify(value);
    for (const secret of [password,setup.payKey,setup.licenseKey,'provider-only-test-data']) assert(!data.includes(secret));
    assert.doesNotMatch(data,/"(?:cardNumber|cardNo|pan|cvv|expiry|payKey|licenseKey)":/i);
    return value;
  };
  const request = async (...args)=>safe((await f.request(...args)).body);
  const read = async (...args)=>safe(await f.read(...args));
  async function prepare() {
    const id = await create();
    const order = {...await receipt(id,await price(id)),payment:'card',card:{...card,method:'mtouch'}};
    return {id,order,start:{action:'mtouchStart',id},verify:{action:'mtouchVerify',id,trxId:'T260601172903'}};
  }
  return {...f,operator,setup,request,read,prepare,calls,gateway,safe};
}

test('MTouch requires operator setup and exposes only a checkout tied to the owner and quoted price',integration,async()=>{
  const {owner,operator,staff,setup,request,read,prepare,calls,signup} = await mtouchFixture();
  const query = '?mtouchSetup=1';
  assert.deepEqual(await request(operator,query),{configured:false});
  const {id,order,start} = await prepare();
  await request(owner,order,503);
  assert.equal((await read(id)).order,undefined);
  for (const actor of ['',owner,staff]) {
    await request(actor,query,actor ? 403 : [401,403]);
    await request(actor,setup,actor ? 403 : 401);
  }
  await request(operator,{...setup,password:randomUUID()},403);
  await request(operator,{...setup,agree:false},400);
  assert.deepEqual(calls,[]);
  assert.deepEqual(await request(operator,setup),{ok:true});
  assert.deepEqual(calls,['/api/echo']);
  await request(operator,setup,409);
  assert.deepEqual(await request(operator,query),{configured:true});
  assert.equal((await read(id)).mtouchEnabled,true);
  for (const extra of [{cardNumber:'redacted'},{expiry:'redacted'},{cvv:'redacted'},{amount:1}]) {
    await request(owner,{...order,card:{...order.card,...extra}},400);
  }
  await request(owner,order);
  await request('',start,401);
  for (const actor of [staff,operator,await signup('other')]) await request(actor,start,403);
  await request(owner,{...start,amount:1},400);
  const {checkout} = await request(owner,start);
  assert.equal(checkout.publicKey,setup.publicKey);
  assert.equal(checkout.payRoute,'regular');
  assert.equal(Number(checkout.amount),456000);
  assert.deepEqual(checkout.product,{name:card.product,qty:1,price:'456000'});
  assert(checkout.trackId && checkout.requestDatetime && checkout.requestHash);
  assert.equal((await request(owner,start)).checkout.trackId,checkout.trackId);
  assert.equal((await read(id)).state,3);
});

test('only a full, matching MTouch approval can start production and repeating verification is harmless',integration,async()=>{
  const {operator,staff,owner,request,read,setup,prepare,gateway,calls,signup,safe,box,deliveries} = await mtouchFixture();
  await request(operator,setup);
  const {id,order,start,verify} = await prepare();
  await request(owner,order);
  const {checkout:{trackId}} = await request(owner,start);
  const approved = {status:'PAY',trackId,trxId:verify.trxId,payAmount:456000,remainAmount:456000,cancelAmount:0,
    cancelCount:0,authCd:'12345678',cardNo:'provider-only-test-data'};
  for (const actor of [operator,staff]) {
    await request(actor,{action:'confirmPayment',id},409);
    await request(actor,{action:'confirmAndStart',id},409);
  }
  await request('',verify,401);
  for (const actor of [staff,await signup('other')]) await request(actor,verify,403);
  await request(owner,{...verify,...approved},400);
  assert(!calls.includes('/api/status'));
  for (const change of [{status:'CANCEL'},{trackId:trackId+'x'},{trxId:'T260601172904'},
    {payAmount:456001},{remainAmount:455999},{cancelCount:1,cancelAmount:1}]) {
    gateway.payStatus = {...approved,...change};
    await request(owner,verify,409);
    const pending = await read(id);
    assert.equal(pending.state,3);
    assert.equal(pending.order.paidAt,null);
    assert.equal(pending.order.productionAt,null);
  }
  gateway.payStatus = approved;
  const before = calls.length;
  assert.deepEqual(await request(owner,verify),{ok:true});
  assert.deepEqual(calls.slice(before),['/api/status']);
  const post = await read(id);
  assert.equal(post.state,5);
  const {created,paidAt,confirmedAt,productionAt} = post.order;
  assert(paidAt>created && confirmedAt>=paidAt && productionAt>=confirmedAt);
  assert.deepEqual(post.order.card,{method:'mtouch'});
  const count = deliveries.length;
  assert.deepEqual(await request(operator,verify),{ok:true});
  assert.deepEqual(await request(owner,verify),{ok:true});
  assert.deepEqual(await read(id),post);
  assert.equal(deliveries.length,count);
  safe(await box.list());
  for (const actor of ['',owner,staff,operator]) await request(actor,'?page=1');
});

test('staff can confirm an external manual approval and start production in one step',integration,async()=>{
  const {owner,staff,request,read,create,price,receipt,notices}=await fixture();
  const id=await create();
  const data={action:'confirmAndStart',id};
  await request(owner,{...await receipt(id,await price(id)),payment:'card',card});
  await request(owner,data,403);
  await request(staff,{...data,paidAt:Date.now()},400);
  assert.equal((await read(id)).state,3);
  await request(staff,data);
  const post=await read(id);
  assert.equal(post.state,5);
  assert(post.order.productionAt>post.order.paidAt);
  assert.deepEqual(post.order.card,{method:'manual'});
  assert.deepEqual(await notices(owner),[{id,at:post.order.productionAt}]);
  await request(staff,data,409);
  const bankId=await create();
  await request(owner,await receipt(bankId,await price(bankId)));
  await request(staff,{...data,id:bankId},409);
  assert.equal((await read(bankId)).order.productionAt,null);
});
