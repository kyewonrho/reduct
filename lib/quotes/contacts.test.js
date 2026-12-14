'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {randomBytes,randomUUID} = require('node:crypto');
const {Redis} = require('../project-hub/store');
const Security = require('../project-hub/security');
const {createHandler} = require('../../api/contact');
const {boardConfig} = require('./members');
const {Contacts} = require('./contacts');
const {Outbox,outboxKeys} = require('./outbox');

const local = process.env.QUOTE_TEST_LOCAL_REDIS === '1';
const url = local ? 'http://127.0.0.1:17862' : process.env.QUOTE_TEST_REDIS_URL;
const integration = {skip:!url};
function hubConfig() {
  return {namespace:'test:contacts:'+randomUUID(),key:randomBytes(32),secret:randomBytes(32),
    url,token:local?'test-only':process.env.QUOTE_TEST_REDIS_TOKEN || ''};
}
function fixture(t) {
  assert.match(url,/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/);
  const hub = hubConfig();
  const config = boardConfig(hub);
  const redis = new Redis(config);
  const contacts = new Contacts(config,redis);
  const box = new Outbox(config,redis);
  t.after(async()=>{
    const ids = await redis.command('ZRANGE',contacts.index,0,-1);
    const ip = Security.rateIdentity({headers:{'x-vercel-forwarded-for':'192.0.2.1'}},config);
    await redis.command('DEL',contacts.index,config.namespace+':limit:contact:'+ip,
      ...outboxKeys(config.namespace),...ids.map(id=>contacts.recordKey(id)));
  });
  return {hub,redis,contacts,box};
}
function customer() {
  return {Name:'홍길동',Company:'예시 기업',Email:'sample@example.org',Phone:'010-1234-5678',
    consent:true,website:'',startedAt:Date.now()-5000};
}
function inquiry() {
  return {...customer(),kind:'contact',Inquiry_Type:'제품 설계 검토',Message:'검토할 사항을\n알려 주세요.'};
}
function diagnosis() {
  return {...customer(),kind:'diagnosis',Language:'ko',Diagnosis_Type:'금형·사출 최적화',
    Project_Stage:'신규 프로젝트',Current_Cost:'100원',Target_Cost:'80원',Target_Saving:'20원',
    Quantity:'50개',Documents:'도면 보유',Additional_Note:'원가 검토'};
}

// Construct a new handler for each call to exercise shared storage and limits.
// Injections guarantee no SMTP connection is made.
async function post(hub,redis,deliver,data,mod={}) {
  const handler = createHandler({configuration:()=>hub,redis,deliver});
  const req = {url:'/api/contact',method:'POST',body:data,headers:{origin:'https://unit.invalid',
    host:'unit.invalid','x-vercel-forwarded-for':'192.0.2.1','content-type':'application/json',...mod}};
  const res = {setHeader(k,v){this[k]=v;},end(raw){this.body=JSON.parse(raw);}};
  await handler(req,res);
  assert.match(res['Cache-Control'],/no-store/);
  return res;
}

test('rejects unconfirmed, malformed and cross-site submissions, never delivering unsaved data',async()=>{
  const hub = hubConfig();
  let deliveries = 0;
  const fake = {async command(op,script){return script.includes("redis.call('INCR'") ? 1 : 0;}};
  const submit = (data,headers)=>post(hub,fake,async()=>{deliveries++;},data,headers);
  for (const change of [{consent:false},{consent:'true'},{kind:'other'},{website:'bot'},
    {startedAt:Date.now()},{Phone:'none'},{Name:' '},{Email:'a@b.c\r\ncc:evil@example.org'},
    {Message:''},{Message:'x'.repeat(2501)},{Inquiry_Type:''}]) {
    assert.equal((await submit({...inquiry(),...change})).statusCode,400);
  }
  assert.equal((await submit('{bad json')).statusCode,400);
  assert.equal((await submit(inquiry(),{'content-type':'text/plain'})).statusCode,415);
  assert.equal((await submit(inquiry(),{'content-length':21000})).statusCode,413);
  assert.equal((await submit(inquiry(),{origin:'https://other.invalid'})).statusCode,403);
  const failure = await submit(inquiry());
  assert.equal(failure.statusCode,503);
  assert.equal(failure.body.success,false);
  assert.equal(deliveries,0);
});

test('contact and diagnosis persist encrypted for 90 days before notification is attempted',integration,async t=>{
  const {hub,redis,contacts,box} = fixture(t);
  const calls = [];
  for (const payload of [inquiry(),diagnosis()]) {
    const deliver = async key=>{
      calls.push({key,pending:await box.list()});
      return {sent:false};
    };
    const res = await post(hub,redis,deliver,JSON.stringify({...payload,_replyto:'ignored'}));
    assert.equal(res.statusCode,200);
    const id = res.body.reference;
    assert.deepEqual(res.body,{success:true,reference:id});
    const stored = await contacts.get(id);
    assert.equal(stored.kind,payload.kind);
    assert.equal(stored.consent,true);
    assert.equal(stored.Name,payload.Name);
    assert.equal(stored.Message,payload.Message);
    assert.equal(stored.Diagnosis_Type,payload.Diagnosis_Type);
    assert.equal(stored.Additional_Note,payload.Additional_Note);
    assert.equal(stored._replyto,undefined);
    assert.equal(stored.startedAt,undefined);
    const job = calls.at(-1);
    assert.equal(job.key,'c-'+id+'-'+stored.at);
    assert.ok(job.pending.items.some(item=>item.key===job.key));
    const raw = await redis.command('GET',contacts.recordKey(id));
    assert.ok(!raw.includes(payload.Name) && !raw.includes(payload.Email) && !raw.includes(payload.Phone));
    const ttl = await redis.command('TTL',contacts.recordKey(id));
    assert.ok(ttl<=90*86400 && ttl>=90*86400-10);
  }
  assert.equal(calls.length,2);
  assert.equal(await contacts.get(randomUUID()),null);
  await assert.rejects(contacts.get('invalid'),{status:400});
  const {items,count} = await contacts.list();
  assert.equal(count,2);
  assert.deepEqual(items.map(item=>item.kind),['diagnosis','contact']);
});

test('five accepted submissions per IP per ten minutes across instances',integration,async t=>{
  const {hub,redis,contacts,box} = fixture(t);
  const deliveries = [];
  const send = ()=>post(hub,redis,async key=>{deliveries.push(key);},inquiry());
  const responses = await Promise.all(Array.from({length:6},send));
  const blocked = responses.filter(res=>res.statusCode===429);
  assert.equal(blocked.length,1);
  assert.equal(blocked[0]['Retry-After'],'600');
  assert.equal(deliveries.length,5);
  assert.equal((await contacts.list()).count,5);
  assert.equal((await box.list()).count,5);
});

test('30 entries per page, newest first, with expired records omitted',integration,async t=>{
  const {redis,contacts} = fixture(t);
  for(let i=0;i<31;i++) await contacts.save({...inquiry(),Message:'내용 '+i});
  const first = await contacts.list('1');
  const second = await contacts.list(2);
  assert.equal(first.count,31);
  assert.equal(first.items.length,30);
  assert.equal(second.items.length,1);
  assert.equal(new Set([...first.items,...second.items].map(item=>item.id)).size,31);
  assert.ok(first.items.every((item,i)=>!i || item.at<=first.items[i-1].at));
  const oldest = second.items[0];
  await redis.command('DEL',contacts.recordKey(oldest.id));
  await redis.command('ZADD',contacts.index,Date.now()-91*86400000,oldest.id);
  assert.deepEqual(await contacts.list(2),{count:30,items:[]});
  await assert.rejects(contacts.list(0),{status:400});
});
