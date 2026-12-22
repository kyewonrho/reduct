'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const crypto = require('node:crypto');
const Security = require('../project-hub/security');
const {Redis} = require('../project-hub/store');
const {createHandler} = require('../../api/quotes');
const {boardConfig} = require('./members');
const {Board} = require('./board');

// Synthetic requests only. No production credentials or production URL are used.
// Point a local Upstash-compatible Redis REST test double at 127.0.0.1:17862.
const useLocalFixture = process.env.QUOTE_TEST_LOCAL_REDIS === '1';
const testUrl = useLocalFixture ? 'http://127.0.0.1:17862' : process.env.QUOTE_TEST_REDIS_URL;
const run = Boolean(testUrl);
const secret = ()=>crypto.randomBytes(32).toString('base64url');
function fixture(mock,deliver=async()=>({status:'skipped'})) {
  if (!mock) assert.match(testUrl,/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/);
  const hub = {
    url:testUrl,token:useLocalFixture ? 'test-only' : process.env.QUOTE_TEST_REDIS_TOKEN || '',key:crypto.randomBytes(32),
    hash:secret(),secret:secret(),namespace:'quote-test:' + crypto.randomUUID()
  };
  const config = boardConfig(hub);
  const redis = mock || new Redis(config);
  const handler = createHandler({configuration:()=>hub,redis,deliver});
  const staff = Security.COOKIE + '=' + Security.issueSession(hub);
  async function request(cookie,path,status=200,origin='https://local.invalid') {
    const headers = {cookie,origin,host:'local.invalid','content-type':'application/json'};
    const req = typeof path === 'string'
      ? {headers,method:'GET',url:'/api/quotes'+path}
      : {headers,method:'POST',url:'/api/quotes',body:path};
    const result = {};
    await handler(req,{setHeader(k,v){result[k]=v;},end(s){result.body=JSON.parse(s);result.status=this.statusCode;}});
    assert.ok([].concat(status).includes(result.status),result.status + " " + JSON.stringify(result.body).slice(0,300));
    assert.match(result['Cache-Control'],/no-store/);
    return {status:result.status,body:result.body,cookie:result['Set-Cookie']?.[0]?.split(';')[0],cookies:result['Set-Cookie']};
  }
  return {request,redis,config,staff};
}
const password = 'synthetic-test-password';
const signup = (name)=>({action:'signup',email:name+'@example.com',name,company:'도면팀',password,agree:true});

test('guest writes, invalid session, invalid origins and elevated signup fields are rejected before storage',async()=>{
  let commands = 0;
  const {request} = fixture({command(){commands++;throw new Error('Storage should not be used.');}});
  await request('','?id=1',401);
  await request('','?mine=1',401);
  await request('','?kind=unsupported',400);
  for (const query of ['?stage=5','?stage=-1','?stage=abc','?stage=1&state=2']) await request('',query,400);
  await request('__Host-reduct_hub=invalid',{action:'review',id:1},401);
  await request('__Host-reduct_quotes=invalid',{action:'delete',id:1},401);
  await request('',signup('alpha'),403,'https://other.invalid');
  await request('',{...signup('alpha'),admin:true},400);
  assert.equal(commands,0);
});

test('printing accepts only the three processes and CNC needs no finish', async()=>{
  const key = crypto.randomUUID();
  const actor = {id:'owner',name:'client',email:'client@example.com'};
  const files = {staged:async()=>({files:[{key,name:'sample.step'}],raw:[]})};
  const board = new Board({namespace:'test'},{command:async()=>1},files);
  let saved;
  board.save = async (_actor,_raw,_previous,post)=>{saved=post.details;return {saved:1};};
  const create = (kind,option,material='  Custom grade / 검정  ')=>
    board.create(actor,{kind,files:[key],agree:true,title:'sample',details:{quantity:1,material,option}});
  for(const method of ['SLM','MJF','SLA']){
    await create('print',method);
    assert.equal(saved.material,'Custom grade / 검정');
    assert.equal(saved.option,method);
  }
  for(const invalid of [undefined,'','SLS','FDM','직접 입력','협의 필요','SLM,MJF']){
    await assert.rejects(create('print',invalid),{status:400});
  }
  await assert.rejects(create('print','SLA','   '),{status:400});
  await assert.rejects(create('print','SLM','x'.repeat(101)),{status:400});
  await create('cnc');
  assert.equal(saved.option,'');
  await create('cnc','  무광 흑색  ');
  assert.equal(saved.option,'무광 흑색');
  await assert.rejects(create('cnc','','  '),{status:400});
  await assert.rejects(create('design',''),{status:400});
});

test('every requested item must be valid and own drawings within the shared six-file limit', async()=>{
  const board = new Board({namespace:'test'},null,{staged(){assert.fail('invalid request reached storage');}});
  const first = {kind:'cnc',details:{material:'AL6061',quantity:1},files:[crypto.randomUUID()]};
  const second = {kind:'print',details:{material:'PA12',quantity:4,option:'MJF'},files:[crypto.randomUUID()]};
  const create = (items,extra={})=>board.create({id:'owner'},{title:'parts',agree:true,items,...extra});
  for (const items of [null,[],[null],Array(7).fill(first),[first,first],
    [first,{...second,files:[]}],[first,{...second,files:Array.from({length:6},()=>crypto.randomUUID())}],
    [first,{...second,name:'가'.repeat(101)}],[first,{...second,kind:'mold'}],
    [first,{...second,details:{...second.details,option:'FDM'}}],
    [first,{...second,details:{...second.details,quantity:0}}],
    [first,{...second,details:{...second.details,due:'2000-01-01'}}],
    [first,{...second,details:{...second.details,phone:'010'}}]]) {
    await assert.rejects(create(items),{status:400});
  }
  await assert.rejects(create([first],{kind:'print'}),{status:400});
  await assert.rejects(create([first],{agree:false}),{status:400});
});

test('mixed items keep private drawing links and move through every process index as one post', {skip:!run}, async()=>{
  const {request,redis,config,staff} = fixture();
  const owner = (await request('',signup('parts'))).cookie;
  const other = (await request('',signup('other'))).cookie;
  const kinds = ['print','cnc','mold','pcb','cnc','tooling'];
  const items = [];
  for (const [i,kind] of kinds.entries()) {
    const key = crypto.randomUUID();
    const file = kind==='pcb' ? {name:'gerber.zip',size:4,data:'UEsDBA=='} :
      {name:'private-'+i+(kind==='print'?'.stl':'.stp'),size:3,data:'AQID'};
    await request(owner,{action:'upload',kind,key,index:0,...file});
    const details = {material:'소재'+i,quantity:i+1,option:kind==='print'?'SLM':'협의',due:'',note:'가'.repeat(3000)};
    if (kind==='mold') Object.assign(details,{transfer:true,etching:'필요',texture:'무광'});
    items.push({kind,name:i?'품목'+i:'',files:[key],details});
  }
  const data = {action:'create',title:'시제품',language:'ko',phone:'010',agree:true,items};
  assert.ok(Buffer.byteLength(JSON.stringify(data))>50000);
  const swapped = structuredClone(items);
  [swapped[0].files,swapped[1].files] = [swapped[1].files,swapped[0].files];
  await request(owner,{...data,items:swapped},400);
  assert.equal(await redis.command('GET',config.namespace+':sequence'),null);
  const {body:{id}} = await request(owner,data,201);
  const path = '?id='+id;
  await request(other,path,403);
  const post = (await request(staff,path)).body;
  assert.deepEqual(post.items,items);
  assert.equal(post.details.phone,data.phone);
  assert.equal(post.details.material,items[0].details.material);
  assert.deepEqual(post.files.map(f=>f.key),items.flatMap(item=>item.files));
  const download = path+'&file='+items[3].files[0]+'&index=0';
  assert.equal((await request(owner,download)).body.data,'UEsDBA==');
  await request(other,download,403);
  const list = (await request('','')).body;
  assert.equal(list.count,1);
  assert.deepEqual(list.items,[{id,kind:'print',kinds:[...new Set(kinds)],created:post.created,mine:false,title:null,state:0}]);
  const offer = {action:'reply',id,message:'견적',amount:4500};
  await request(staff,{...offer,usdTotal:'1.00'},400);
  await request(staff,{...offer,lines:[{name:'일괄 제작',quantity:1,unitPrice:4500}]});
  assert.deepEqual((await request(owner,path)).body.items,items);
  for (const kind of new Set(kinds)) {
    assert.equal((await request('','?stage=0&kind='+kind)).body.count,0);
    assert.equal((await request(owner,'?mine=1&stage=1&kind='+kind)).body.count,1);
  }
  await request(owner,{action:'delete',id});
  assert.equal((await request('','?kind=pcb')).body.count,0);
  assert.equal(await redis.command('GET',config.namespace+':files:usage'),'0');
});

test('visitor boundaries, account sessions, staff review, complete quote and deletion', {skip:!run}, async()=>{
  const {request,redis,config,staff} = fixture();
  const auth = signup('alpha');
  await request('',auth,403,'https://other.invalid');
  await request('',{...auth,admin:true},400);
  await request('',{...auth,password:'abc'},400);
  await request('',{...auth,agree:false},400);
  const a = await request('',auth);
  assert.equal(a.body.member.admin,false);
  assert.match(a.cookies[0],/^__Host-reduct_quotes=.+; Path=\/; HttpOnly; Secure; SameSite=Strict/);
  assert.deepEqual(Object.keys(a.body.member).sort(),['admin','company','email','name']);
  const ac = a.cookie;
  const bc = (await request('',signup('beta'))).cookie;
  await request('',{...auth,email:'Alpha@EXAMPLE.COM'},409);
  const login = {action:'login',email:auth.email,password};
  await request('',{...login,password:'wrong-password'},401);
  const ac2 = (await request('',login)).cookie;
  assert.equal((await request(ac2,'')).body.member.name,'alpha');
  assert.equal((await request(staff,'')).body.member.admin,true);
  await request('','?mine=1',401);
  await request('',{action:'upload'},401);
  const file = {action:'upload',kind:'mold',key:crypto.randomUUID(),name:'사출 STEP.step',size:3,index:0,data:'AQID'};
  await request(ac,{...file,name:'invalid.exe'},400);
  await request(ac,file);
  const data = {
    action:'create',kind:'mold',title:'금형 샘플',agree:true,files:[file.key],
    details:{material:'ABS',quantity:10,option:'2개',due:'',note:'재료',phone:'010',etching:'필요',texture:'T1',transfer:true}
  };
  await request(ac,{...data,files:[]},400);
  await request(ac,{...data,details:{...data.details,transfer:null}},400);
  await request(ac,{...data,details:{...data.details,quantity:0}},400);
  await request(bc,data,409);
  const {id} = (await request(ac,data,201)).body;
  await request(ac,data,409);
  const path = '?id='+id;
  const download = path+'&file='+file.key+'&index=0';
  const raw = await redis.command('GET',config.namespace+':post:'+id);
  assert(!raw.includes('금형 샘플') && !raw.includes(auth.email));
  assert(!(await redis.command('HVALS',config.namespace+':accounts')).join().includes(password));
  assert(!(await redis.command('HVALS',config.namespace+':accounts')).join().includes(auth.email));
  await request('',path,401);
  await request(bc,path,403);
  await request(bc,download,403);
  assert.equal((await request(staff,download)).body.data,file.data);
  assert.equal((await request(ac,download)).body.data,file.data);
  assert.equal((await request(staff,path)).body.details.phone,'010');
  assert.deepEqual((await request(ac,path)).body.details,{...data.details,email:auth.email,name:auth.name,company:auth.company});
  const list = (await request('','')).body;
  assert.equal(list.count,1);
  assert.deepEqual(list.items,[{id,kind:'mold',created:list.items[0].created,mine:false,title:null,state:0}]);
  assert.equal((await request(ac,'?mine=1&state=0&kind=mold&term=금형')).body.count,1);
  assert.equal((await request(bc,'?term=금형')).body.count,0);
  assert.equal((await request(bc,'?mine=1')).body.count,0);
  assert.equal((await request(bc,'?term='+id)).body.items[0].title,null);
  await request(bc,{action:'delete',id},403);
  await request(ac,{action:'review',id},403);
  await request(ac,{action:'reply',id,message:'답변',amount:1},403);
  await request(staff,{action:'review',id});
  assert.equal((await request(ac,'?mine=1&state=0')).body.count,0);
  assert.equal((await request('','?state=1')).body.count,1);
  const offer = {action:'reply',id,message:'견적입니다.',amount:1000000,lead:'2주'};
  await Promise.all([request(staff,offer),request(ac,{action:'reply',id,message:'감사합니다.'})]);
  const quoted = (await request(ac,path)).body;
  assert.equal(quoted.state,2);
  assert.equal(quoted.replies.length,2);
  assert.equal(quoted.replies.find(r=>r.reviewer).amount,offer.amount);
  assert.equal((await request(staff,'?state=2&kind=mold')).body.count,1);
  const withdraw = {action:'withdraw',password};
  await request(ac,withdraw,409);
  await request(staff,withdraw,403);
  await request(ac,{action:'delete',id});
  await request(ac,download,404);
  assert.equal(await redis.command('GET',config.namespace+':files:usage'),'0');
  assert.equal((await request('','')).body.count,0);
  await request(ac,withdraw);
  assert.equal((await request(ac2,'')).body.member,null);
  await request('',auth);
  assert.equal((await request(ac2,'')).body.member,null);
  await request(bc,{action:'logout'});
  assert.equal((await request(bc,'')).body.member,null);
  assert.equal((await request(staff,{action:'logout'})).cookies.length,2);
});
test('per-user filters and paginated board across manufacturing methods', {skip:!run}, async()=>{
  const {request,staff} = fixture();
  const ac = (await request('',signup('client'))).cookie;
  for(let i=0;i<11;i++){
    const key = crypto.randomUUID();
    const kind = i%2?'cnc':'print';
    await request(ac,{action:'upload',kind,key,name:kind==='cnc'?'부품.stp':'부품.stl',size:3,index:0,data:'AQID'});
    await request(ac,{action:'create',kind,title:'부품'+i,agree:true,files:[key],
      details:{material:'ABS',quantity:5,option:kind==='print'?'SLA':'기본'}},201);
  }
  const first = (await request('','?page=1')).body;
  const second = (await request(ac,'?mine=1&page=2')).body;
  assert.equal(first.count,11);
  assert.equal(first.items.length,10);
  assert.equal(first.items[0].id,11);
  assert.equal(second.items.length,1);
  assert.equal(second.items[0].title,'부품0');
  assert.equal((await request(staff,'?kind=cnc&state=0')).body.count,5);
  assert.equal((await request(ac,'?kind=print&term=부품')).body.count,6);

  // Existing "new" and "under review" records share one visible stage.
  for (const id of [1,4,7,10]) await request(staff,{action:'review',id});
  const combined = (await request('','?stage=0')).body;
  assert.equal(combined.count,11);
  assert.deepEqual(combined.items.map(q=>q.id),[11,10,9,8,7,6,5,4,3,2]);
  assert.ok(combined.items.every(q=>q.title===null));
  assert.deepEqual((await request(ac,'?mine=1&stage=0&page=2')).body.items.map(q=>q.id),[1]);
  assert.equal((await request(ac,'?stage=0&kind=cnc&term=부품')).body.count,5);
  assert.equal((await request('','?stage=0&term=부품')).body.count,0);
  assert.equal((await request('','?stage=0&term=%2310')).body.count,1);
  assert.equal((await request('','?stage=1&term=%2310')).body.count,0);
  await request(staff,{action:'reply',id:10,message:'견적입니다.',amount:10000});
  assert.equal((await request(ac,'?stage=0&page=2')).body.items.length,0);
  assert.equal((await request(ac,'?stage=1&mine=1&term=부품')).body.count,1);
  assert.equal((await request('','?state=1')).body.count,3);
});


test('two simultaneous posts cannot claim the same staged attachment', {skip:!run}, async()=>{
  const {request,redis,config,staff} = fixture();
  const {cookie} = await request('',signup('client'));
  const key = crypto.randomUUID();
  await request(cookie,{action:'upload',kind:'cnc',key,name:'합금부품.step',size:3,index:0,data:'AQID'});
  const payload = {action:'create',kind:'cnc',title:'중복 방지',agree:true,files:[key],
    details:{material:'알루미늄',quantity:2,option:'연마'}};
  const responses = await Promise.all([request(cookie,payload,[201,409]),request(cookie,payload,[201,409])]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[201,409]);
  const list = await request(cookie,'?mine=1');
  assert.equal(list.body.count,1);
  const id = list.body.items[0].id;
  await request(staff,{action:'delete',id});
  assert.equal((await request(cookie,'?mine=1')).body.count,0);
  assert.equal(await redis.command('GET',config.namespace+':files:usage'),'0');
});

test('an STL stays restricted to printing and design accepts STEP/STP with expected production volume', {skip:!run}, async()=>{
  const {request,redis,config,staff} = fixture();
  const {cookie} = await request('',signup('design'));
  const stl = {action:'upload',kind:'print',key:crypto.randomUUID(),name:'부품.StL',size:3,index:0,data:'AQID'};
  const step = {...stl,kind:'design',key:crypto.randomUUID(),name:'제품.STEP'};
  const stp = {...stl,kind:'design',key:crypto.randomUUID(),name:'상판.STP'};
  for (const kind of ['cnc','mold','design','tooling']) await request(cookie,{...stl,kind},400);
  await request(cookie,{...stl,name:'도면.step.zip'},400);
  await request(cookie,{...step,kind:'unknown'},400);
  await request(cookie,stl);
  await request(cookie,step);
  await request(cookie,stp);
  // File names are stored at upload time. Relabeling the same key as STEP must fail.
  await request(cookie,{...stl,kind:'design',name:'부품.step'},409);
  const details = {material:'ABS',quantity:50000,option:'사출성 검토',note:'변형 검토',phone:'',due:''};
  const base = {action:'create',title:'설계 검토',agree:true,files:[step.key,stl.key]};
  for (const kind of ['cnc','mold','design','tooling']) {
    const fields = kind==='mold' ? {...details,etching:'협의',transfer:false} : details;
    await request(cookie,{...base,kind,details:fields},400);
  }
  assert.equal(await redis.command('GET',config.namespace+':sequence'),null);
  assert.equal(await redis.command('GET',config.namespace+':files:usage'),null);
  const design = await request(cookie,{...base,kind:'design',details,files:[step.key,stp.key]},201);
  const {body} = await request(staff,'?id='+design.body.id);
  assert.equal(body.kind,'design');
  assert.equal(body.details.quantity,50000);
  assert.equal(body.details.option,details.option);
  assert.equal(body.details.etching,undefined);
  assert.equal(body.details.transfer,undefined);
  const print = await request(cookie,{...base,kind:'print',details:{...details,option:'MJF'},files:[stl.key]},201);
  assert.equal((await request(cookie,'?mine=1&kind=design')).body.count,1);
  assert.equal((await request('','?kind=print')).body.count,1);
  await request(cookie,{action:'delete',id:design.body.id});
  await request(cookie,{action:'delete',id:print.body.id});
  assert.equal(await redis.command('GET',config.namespace+':files:usage'),'0');
});

test('unread notifications are private, atomic and conditional on the exact inbound event', {skip:!run}, async()=>{
  const {request,staff} = fixture();
  const inbox = async actor=>(await request(actor,'?updates=1')).body;
  const seen = async (actor,event)=>(await request(actor,{action:'seen',...event})).body.seen;
  await request('','?updates=1',401);
  await request('',{action:'seen',id:1,at:1000},401);
  const {cookie:a} = await request('',signup('first'));
  const {cookie:b} = await request('',signup('second'));
  const empty = {count:0,items:[]};
  assert.deepEqual(await inbox(a),empty);
  const key = crypto.randomUUID();
  await request(a,{action:'upload',kind:'cnc',key,name:'시제품.step',size:3,index:0,data:'AQID'});
  const {body:{id}} = await request(a,{action:'create',kind:'cnc',title:'금속',agree:true,files:[key],
    details:{material:'알루미늄',quantity:2,option:'연마'}},201);
  const created = (await request(a,'?id='+id)).body.created;
  const event = {id,at:created};
  assert.deepEqual(await inbox(staff),{count:1,items:[event]});
  assert.deepEqual(await inbox(a),empty);
  assert.equal(await seen(a,event),false);
  assert.equal(await seen(b,event),false);
  assert.equal(await seen(staff,event),true);
  assert.deepEqual(await inbox(staff),empty);
  await request(staff,{action:'review',id});
  assert.deepEqual(await inbox(a),empty);
  await request(staff,{action:'reply',id,message:'공차를 알려 주세요.'});
  const first = (await inbox(a)).items[0];
  assert.deepEqual(first,{id,at:(await request(a,'?id='+id)).body.replies[0].created});
  assert.deepEqual(await inbox(staff),empty);
  assert.deepEqual(await inbox(b),empty);
  assert.equal(await seen(b,first),false);
  await request(staff,{action:'reply',id,message:'견적 금액',amount:120000});
  assert.equal(await seen(a,first),false);
  const latest = await inbox(a);
  assert.equal(latest.count,1);
  assert.equal(latest.items[0].id,id);
  assert(latest.items[0].at>first.at);
  assert.equal(await seen(a,latest.items[0]),true);
  assert.equal(await seen(a,latest.items[0]),false);
  await request(a,{action:'reply',id,message:'납기를 알려 주세요.'});
  const earlier = (await inbox(staff)).items[0];
  assert(earlier.at>latest.items[0].at);
  await Promise.all([request(a,{action:'reply',id,message:'수량 변경 가능할까요?'}),seen(staff,earlier)]);
  const current = await inbox(staff);
  assert.equal(current.count,1);
  assert(current.items[0].at>earlier.at);
  assert.deepEqual(await inbox(a),empty);
  await request(staff,{action:'reply',id,message:'네, 가능합니다.'});
  assert.equal((await inbox(a)).count,1);
  assert.deepEqual(await inbox(staff),current);
  await request(a,{action:'delete',id});
  assert.deepEqual(await inbox(staff),empty);
  assert.deepEqual(await inbox(a),empty);
});

test('notification list returns the 50 latest unread events and the full count', {skip:!run}, async()=>{
  const {request,staff,redis,config} = fixture();
  const events = Array.from({length:53},(_,i)=>({id:i+1,at:Date.now()+i}));
  await redis.command('ZADD',config.namespace+':unread:staff',...events.flatMap(({id,at})=>[at,id]));
  assert.deepEqual((await request(staff,'?updates=1')).body,{count:53,items:events.slice(-50).reverse()});
});

test('PCB quotes accept ZIP packages exclusively and retain the board specifications', {skip:!run},async()=>{
  const {request,staff} = fixture();
  const {cookie} = await request('',signup('pcb'));
  const zip = {action:'upload',kind:'pcb',key:crypto.randomUUID(),name:'거버.ZIP',size:4,index:0,data:'UEsDBA=='};
  const cad = {action:'upload',kind:'cnc',key:crypto.randomUUID(),name:'외형.step',size:3,index:0,data:'AQID'};
  await request(cookie,{...zip,data:'AQIDBA=='},400);
  await request(cookie,{...cad,kind:'pcb'},400);
  await request(cookie,{...zip,kind:'print'},400);
  await request(cookie,zip);
  await request(cookie,cad);
  const details = {material:'FR-4',quantity:25,option:'4층 / 1.6 mm / ENIG',due:'',note:'양산 검토용',phone:''};
  const payload = {action:'create',kind:'pcb',title:'PCB 시제품',agree:true,files:[zip.key],details};
  await request(cookie,{...payload,kind:'cnc'},400);
  await request(cookie,{...payload,files:[zip.key,cad.key]},400);
  const {body:{id}} = await request(cookie,payload,201);
  const {body} = await request(staff,'?id='+id);
  assert.equal(body.kind,'pcb');
  assert.equal(body.details.quantity,details.quantity);
  assert.equal(body.details.option,details.option);
  assert.equal(body.details.material,details.material);
  assert.equal((await request(cookie,'?mine=1&kind=pcb')).body.count,1);
  assert.equal((await request(staff,'?id='+id+'&file='+zip.key+'&index=0')).body.data,zip.data);
  await request(cookie,{action:'delete',id});
});

test('delivery runs only after successful customer post or staff reply and never exposes job keys', {skip:!run},async()=>{
  const attempts = [];
  const {request,staff} = fixture(null,async key=>{
    attempts.push(key);
    if (attempts.length<=2) throw new Error('private mail transport details');
    return {status:'sent',recipient:'private@example.com'};
  });
  const {cookie} = await request('',signup('delivery'));
  const key = crypto.randomUUID();
  await request(cookie,{action:'upload',kind:'cnc',key,name:'부품.stp',size:3,index:0,data:'AQID'});
  const post = {action:'create',kind:'cnc',title:'제작',files:[key],agree:true,
    details:{material:'ABS',quantity:5,option:'기본'}};
  await request(cookie,{...post,files:[]},400);
  assert.deepEqual(attempts,[]);
  const creation = await request(cookie,post,201);
  const {id} = creation.body;
  assert.deepEqual(creation.body,{id});
  const created = (await request(staff,'?id='+id)).body.created;
  assert.deepEqual(attempts,['q-'+id+'-'+created]);
  await request(staff,{action:'review',id});
  const customer = await request(cookie,{action:'reply',id,message:'재질 변경'});
  assert.deepEqual(customer.body,{ok:true});
  assert.equal(attempts.length,1);
  const failed = await request(staff,{action:'reply',id,message:'확인하겠습니다.'});
  assert.deepEqual(failed.body,{ok:true,mail:{status:'pending',error:'uncertain'}});
  const successful = await request(staff,{action:'reply',id,message:'견적 안내',amount:27000});
  assert.deepEqual(successful.body,{ok:true,mail:{status:'sent'}});
  const detail = (await request(cookie,'?id='+id)).body;
  assert.equal(detail.replies.length,3);
  assert.deepEqual(attempts.slice(1),detail.replies.filter(r=>r.reviewer).map(r=>'r-'+id+'-'+r.created));
  await request(cookie,{action:'delete',id});
  assert.equal(attempts.length,3);
});
