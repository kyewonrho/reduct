'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {randomUUID,randomBytes} = require('node:crypto');
const {Redis} = require('../project-hub/store');
const {encrypt} = require('../project-hub/security');
const {Board} = require('./board');
const {Files} = require('./files');
const {Outbox} = require('./outbox');

const local = process.env.QUOTE_TEST_LOCAL_REDIS==='1';
const url = local ? 'http://127.0.0.1:17862' : process.env.QUOTE_TEST_REDIS_URL;
const options = {skip:!url};
function setup() {
  assert.match(url,/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/);
  const config = {
    namespace:'test:mail:'+randomUUID(),key:randomBytes(32),
    url,token:local?'test-only':process.env.QUOTE_TEST_REDIS_TOKEN || ''
  };
  const redis = new Redis(config);
  const files = new Files(config,redis);
  return {config,redis,files,board:new Board(config,redis,files),box:new Outbox(config,redis)};
}

test('outbox rejects non-identifiers and will not persist a raw message',async()=>{
  let calls = 0;
  const box = new Outbox({namespace:'test'},{
    async command(...args) {
      calls++;
      assert(!args.some(value=>String(value).includes('user@example.org')));
      assert.equal(args.at(-1),'uncertain');
      return 1;
    }
  });
  assert.equal(await box.claim(''),null);
  assert.equal(await box.claim('invalid'),null);
  assert.equal(await box.retry('q-22-0'),false);
  for (const key of ['o-0-1','o-12-0','o-12-9007199254740992','o-12-34-extra','order-12-34',
    't-0-12','t-12-0','t-9007199254740992-34','t-12-34-extra','transfer-12-34']) {
    assert.equal(await box.claim(key),null);
    assert.equal(await box.retry(key),false);
  }
  await assert.rejects(box.addContact('user@example.org',Date.now()),{status:400});
  assert.equal(calls,0);
  await box.finish({key:'q-5-1290000000000',token:randomUUID()},'failed user@example.org');
  assert.equal(calls,1);
});

test('new customer posts and inbound staff replies enqueue jobs, removed with the post',options,async()=>{
  const {board,files,config,redis,box} = setup();
  const staff = {id:'staff',admin:true,name:'접수팀',email:'team@example.org',company:'리덕트'};
  const actor = {id:randomUUID(),field:randomUUID(),admin:false,name:'신청자',email:'test@example.org',company:'예시'};
  actor.raw = encrypt(actor,config.key);
  await redis.command('HSET',config.namespace+':accounts',actor.field,actor.raw);
  async function create(user) {
    const key = randomUUID();
    await files.upload(user.id,{kind:'cnc',key,name:'형상.step',size:3,index:0,data:'AQID'});
    return board.create(user,{action:'create',kind:'cnc',title:'부품 제작',agree:true,files:[key],
      details:{material:'알루미늄',quantity:20,option:'연마'}});
  }
  const own = await create(staff);
  await board.update(staff,{action:'reply',id:own.id,message:'내부 확인'});
  assert.deepEqual(await box.list(),{count:0,items:[]});
  const {id} = await create(actor);
  const {post} = await board.load(staff,id);
  const key = 'q-'+id+'-'+post.created;
  assert.deepEqual(await box.list(),{count:1,items:[{key,id,type:'request',at:post.created,
    attempt:0,error:'',next:post.created,active:false}]});
  await board.update(staff,{action:'review',id});
  await board.update(actor,{action:'reply',id,message:'검토 요청'});
  assert.equal((await box.list()).count,1);
  await board.update(staff,{action:'reply',id,message:'확인 중입니다.'});
  await board.update(staff,{action:'reply',id,message:'금액 안내',amount:30000});
  const events = (await board.load(actor,id)).post.replies.filter(r=>r.reviewer);
  const rows = (await box.list()).items;
  assert.deepEqual(rows.map(r=>r.key),['r-'+id+'-'+events[1].created,'r-'+id+'-'+events[0].created,key]);
  assert.deepEqual(rows.map(r=>r.type),['reply','reply','request']);
  const held = await box.claim(key);
  await box.finish(await box.claim(rows[1].key),'not_configured');
  await board.update(actor,{action:'delete',id});
  assert.deepEqual(await box.list(),{count:0,items:[]});
  assert.equal(await box.finish(held,'timeout'),false);
  assert.equal(await box.retry(key),false);
  assert.equal(await box.claim(),null);
  assert.equal(await redis.command('EXISTS',...box.keys),0);
});

test('contact jobs have one 60-second lease, reject stale completions and preserve backoff',options,async t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const {box} = setup();
  const id = randomUUID();
  const key = await box.addContact(id,now);
  assert.equal(key,'c-'+id+'-'+now);
  const leases = (await Promise.all([box.claim(),box.claim(key)])).filter(Boolean);
  assert.equal(leases.length,1);
  const held = leases[0];
  assert.deepEqual({...held,token:''},{type:'contact',key,id,token:'',at:now,attempt:1});
  assert.equal(typeof held.token,'string');
  assert.equal(await box.addContact(id,now),key);
  assert.equal((await box.list()).items[0].active,true);
  now+=59999;
  assert.equal(await box.retry(key),false);
  assert.equal(await box.claim(key),null);
  now+=1;
  const second = await box.claim();
  assert.equal(second.attempt,2);
  assert.notEqual(second.token,held.token);
  assert.equal(await box.finish(held),false);
  assert.equal(await box.finish(second,'timeout'),true);
  assert.equal(await box.claim(key),null);
  assert.equal((await box.list()).items[0].next,now+300000);
  assert.equal(await box.retry(key),true);
  const third = await box.claim(key);
  assert.equal(third.attempt,3);
  assert.equal(await box.finish(third),true);
  assert.deepEqual(await box.list(),{count:0,items:[]});
  assert.equal(await box.finish(third),false);
});

test('manual-only failures never auto-send, transient retries stop after five attempts',options,async t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const {box} = setup();
  for (const code of ['not_configured','authentication','invalid_address','rejected','uncertain']) {
    const key = await box.addContact(randomUUID(),now);
    assert.equal(await box.finish(await box.claim(key),code),true);
    const error = (await box.list()).items[0];
    assert.equal(error.error,code);
    assert.equal(error.next,null);
    assert.equal(error.active,false);
    now+=86400000;
    assert.equal(await box.claim(key),null);
    assert.equal(await box.claim(),null);
    assert.equal(await box.retry(key),true);
    await box.finish(await box.claim(key));
  }
  const key = await box.addContact(randomUUID(),now);
  for (const delay of [60000,300000,1800000,7200000]) {
    await box.finish(await box.claim(),'smtp_unavailable');
    assert.equal((await box.list()).items[0].next,now+delay);
    now+=delay-1;
    assert.equal(await box.claim(key),null);
    now+=1;
  }
  const last = await box.claim(key);
  assert.equal(last.attempt,5);
  await box.finish(last,'limit');
  now+=864000000;
  assert.equal((await box.list()).items[0].next,null);
  assert.equal(await box.claim(),null);
  assert.equal(await box.retry(key),true);
  const manual = await box.claim(key);
  assert.equal(manual.attempt,6);
  assert.equal(await box.finish(manual),true);
});

test('listing is bounded and a targeted claim never processes an unrelated job',options,async()=>{
  const {box} = setup();
  const base=Date.now()-1000;
  const jobs=[];
  for (let i=0;i<52;i++) jobs.push(await box.addContact(randomUUID(),base+i));
  const {count,items} = await box.list();
  assert.equal(count,52);
  assert.deepEqual(items.map(row=>row.key),jobs.slice(-50).reverse());
  assert.equal(await box.claim('q-5-123'),null);
  assert.equal((await box.claim(jobs[40])).key,jobs[40]);
  assert.equal((await box.claim()).key,jobs[0]);
});

test('successful setup resumes only configuration and authentication failures',options,async()=>{
  const {box} = setup();
  const keys = [];
  for (const error of ['not_configured','authentication','invalid_address','rejected','uncertain','storage']) {
    const key = await box.addContact(randomUUID(),Date.now());
    await box.finish(await box.claim(key),error);
    keys.push(key);
  }
  const active = await box.claim(await box.addContact(randomUUID(),Date.now()));
  assert.equal(await box.resume(),2);
  assert.equal(await box.resume(),0);
  assert.equal(await box.claim(active.key),null);
  assert.equal(await box.finish(active),true);
  for (const key of keys.slice(0,2)) {
    const job = await box.claim(key);
    assert.equal(job.attempt,2);
    await box.finish(job);
  }
  assert.equal((await box.list()).count,4);
  assert.equal(await box.claim(),null);
  for (const key of keys.slice(2)) assert.equal(await box.claim(key),null);
});

test('contact retention removes manual, delayed and expired contact jobs after 90 days',options,async t=>{
  let now = Date.now();
  t.mock.method(Date,'now',()=>now);
  const {box,redis} = setup();
  const late = await box.addContact(randomUUID(),now);
  const held = await box.addContact(randomUUID(),now);
  const manual = await box.addContact(randomUUID(),now);
  await box.finish(await box.claim(late),'timeout');
  await box.finish(await box.claim(manual),'not_configured');
  now += 90 * 86400000 - 1;
  assert.equal((await box.list()).count,3);
  const active = await box.claim(held);
  now += 1;
  assert.equal(await box.retry(late),false);
  assert.equal(await box.resume(),0);
  assert.equal(await box.finish(active),false);
  assert.equal(await box.claim(manual),null);
  assert.equal(await box.claim(),null);
  assert.deepEqual(await box.list(),{count:0,items:[]});
  assert.equal(await redis.command('EXISTS',...box.keys),0);
});
