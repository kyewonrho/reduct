'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {randomBytes,randomUUID} = require('node:crypto');
const Security = require('../project-hub/security');
const {Redis} = require('../project-hub/store');
const {boardConfig} = require('./members');
const {Board} = require('./board');
const {signature,track} = require('./mtouch');
const {createHandler} = require('../../api/mtouch');

const url = process.env.QUOTE_TEST_REDIS_URL;
const local = {skip:!url,timeout:10000};
const form = 'application/x-www-form-urlencoded';
const json = 'application/json';
const result = {resultCd:'0000'};
const id = 42, amount = 1004, trxId = 'T260601172903';

test('MTouch request hash matches the documented sample',()=>{
  assert.equal(signature('testTrxId',1004,'pk_test','lc_test','20261208133000'),
    'cef3809fc7d81d1229bbeb5e3e0fb39f45c9f1b5b3c0c97c40e135517d8d9202');
});

async function fixture() {
  assert.match(url,/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/);
  const hub = {url,token:process.env.QUOTE_TEST_REDIS_TOKEN,namespace:'test:mtouch:'+randomUUID(),
    key:randomBytes(32),secret:randomBytes(32)};
  const config = boardConfig(hub), redis = new Redis(config), board = new Board(config,redis);
  const settings = {publicKey:'pk_'+randomUUID(),payKey:'sk_'+randomUUID(),licenseKey:'lc_'+randomUUID()};
  const owner = randomUUID(), trackId = track(id), created = Date.now()-5000;
  const pending = {id,owner,created,kind:'cnc',title:'Test',state:3,files:[],replies:[],
    order:{trackId,amount,payment:'card',card:{method:'mtouch',name:'Test'},created:created+1,
      paidAt:null,confirmedAt:null,productionAt:null}};
  await redis.command('SET',config.namespace+':mtouch:settings',Security.encrypt(settings,config.key));
  await redis.command('SET',board.recordKey(id),Security.encrypt(pending,config.key));
  const calls = [];
  const approved = {status:'PAY',trackId,trxId,payAmount:amount,remainAmount:amount,cancelAmount:0,
    cancelCount:0,authCd:'12345678',cardNo:'mock-provider-only'};
  const gateway = {reply:()=>Response.json({result,payStatus:approved})};
  const handler = createHandler({configuration:()=>hub,redis,mtouch:{fetch:async(endpoint,options)=>{
    calls.push({endpoint,options});
    return gateway.reply();
  }}});
  const pay = {trackId,trxId,amount};
  const noti = patch=>new URLSearchParams({trxType:'PAY',...pay,...patch}).toString();
  const callback = patch=>JSON.stringify({result,pay:{...pay,...patch}});
  async function send(body,status,type=json,method='POST') {
    const res = {setHeader(k,v){this[k]=v;},end(value){this.body=value;}};
    await handler({method,headers:{'content-type':type},body},res);
    assert.equal(res.statusCode,status);
    assert.equal(res['Cache-Control'],'no-store');
    assert.equal(res.body,status===200?'OK':'');
  }
  const read = async()=>Security.decrypt(await redis.command('GET',board.recordKey(id)),config.key);
  return {send,noti,callback,calls,read,pending,gateway,approved,settings,owner,board};
}

test('invalid callbacks and forged order fields cannot trigger a gateway lookup',local,async()=>{
  const {send,noti,callback,calls,read,pending} = await fixture();
  await send(callback(),405,json,'GET');
  await send(noti(),400,'text/plain');
  await send(noti({trxType:'CANCEL'}),400,form);
  for (const body of ['{','[]','{}','x'.repeat(32769),{pay:{},result:{resultCd:'9999'}},callback({trackId:'bad'})]) {
    await send(body,400);
  }
  for (const change of [{amount:1},{amount:'01004'},{trackId:track(id)},{trxId:''}]) {
    await send(callback(change),409);
    await send(noti(change),409,form);
  }
  assert.deepEqual(calls,[]);
  assert.deepEqual(await read(),pending);
});

test('transport failures and mismatched approval data leave the order pending for a later retry',local,async()=>{
  const {send,noti,callback,calls,read,pending,gateway,approved} = await fixture();
  gateway.reply = ()=>{throw new Error('synthetic timeout');};
  await send(noti(),409,form);
  gateway.reply = ()=>new Response('offline',{status:503});
  await send(callback(),409);
  for (const change of [{status:'CANCEL'},{payAmount:1},{trackId:track(id)},{trxId:'other'},{refundList:[{}]}]) {
    gateway.reply = ()=>Response.json({result,payStatus:{...approved,...change}});
    await send(callback(),409);
  }
  assert.equal(calls.length,7);
  assert.deepEqual(await read(),pending);
  gateway.reply = ()=>Response.json({result,payStatus:approved});
  await send(noti(),200,form);
  assert.equal((await read()).state,5);
});

test('concurrent NOTI and JSON approvals commit once and repeated callbacks have no side effects',local,async()=>{
  const {send,noti,callback,calls,read,gateway,approved,settings,owner,board} = await fixture();
  const both = Promise.withResolvers();
  gateway.reply = async()=>{
    if (calls.length===2) both.resolve();
    await both.promise;
    return Response.json({result,payStatus:approved});
  };
  await Promise.all([send(Buffer.from(noti()),200,form+'; charset=utf-8'),send(callback(),200)]);
  for (const {endpoint,options} of calls) {
    assert.equal(endpoint,'https://svcapi.mtouch.com/api/status');
    assert.equal(options.method,'POST');
    assert.equal(options.headers.Authorization,settings.payKey);
    const {status} = JSON.parse(options.body);
    assert.equal(status.trxId,trxId);
    assert.equal(status.amount,amount);
    assert.equal(status.requestHash,signature(trxId,amount,settings.payKey,settings.licenseKey,status.requestDatetime));
  }
  const post = await read(), o = post.order;
  assert.equal(post.state,5);
  assert.equal(o.trxId,trxId);
  assert(o.paidAt>o.created && o.confirmedAt===o.paidAt && o.productionAt>o.paidAt);
  assert.deepEqual(o.card,{method:'mtouch'});
  assert(!JSON.stringify(post).includes('mock-provider-only'));
  await send(noti(),200,form);
  await send(callback(),200);
  await send(callback({trxId:'other'}),409);
  await send(noti({amount:1}),409,form);
  assert.equal(calls.length,2);
  assert.deepEqual(await read(),post);
  for (const actor of [owner,'staff']) {
    assert.deepEqual(await board.updates({id:actor}),{count:1,items:[{id,at:o.productionAt}]});
  }
});
