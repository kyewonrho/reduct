'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {randomBytes,randomUUID} = require('node:crypto');
const Security = require('../project-hub/security');
const {Redis} = require('../project-hub/store');
const {Members,boardConfig} = require('./members');
const {Pricing,wonTotal} = require('./pricing');
const {createHandler} = require('../../api/quotes');

// Arbitrary test data chosen to exercise exact half-won rounding.
const sample = {multiplier:'1.25',exchange:'1234'};
const setup = {action:'pricingSetup',...sample};
const staff = {admin:true};
const local = process.env.QUOTE_TEST_LOCAL_REDIS==='1';
const url = local ? 'http://127.0.0.1:17862' : process.env.QUOTE_TEST_REDIS_URL;
const integration = {skip:!url};

test('integer conversion rounds once at a half won and supports cent precision near the amount limit',()=>{
  assert.equal(wonTotal('1',sample),1543);
  assert.equal(wonTotal('1.0',sample),1543);
  assert.equal(wonTotal('1.00',sample),1543);
  assert.equal(wonTotal('0.01',sample),15);
  assert.equal(wonTotal('0.02',sample),31);
  assert.equal(wonTotal('37.43',sample),57736);
  const small = {multiplier:'0.01',exchange:'1'};
  assert.equal(wonTotal('99999999999949.99',small),999999999999);
  assert.throws(()=>wonTotal('99999999999950',small),{status:400});
  assert.throws(()=>wonTotal('0.01',small),{status:400});
  for (const value of [undefined,null,0,1,{},[],true,'','0','0.00','00.33','01','-2','+1',
    '1.000','1.',' 1.0','1.0 ','1.0\n','1,000','1e3','.15','１２.３','999999999999999']) {
    assert.throws(()=>wonTotal(value,sample),{status:400});
  }
});

test('only staff may initialize rates and the encrypted write is create-only',async()=>{
  const config = {namespace:'pricing-test:'+randomUUID(),key:randomBytes(32)};
  let raw=null;
  const pricing = new Pricing(config,{
    async command(op,key,value,condition) {
      assert.equal(key,config.namespace+':pricing');
      if (op==='GET') return raw;
      assert.equal(op,'SET');
      assert.equal(condition,'NX');
      if (raw!==null) return null;
      raw=value;
      return 'OK';
    }
  });
  await assert.rejects(pricing.read(null),{status:401});
  await assert.rejects(pricing.read({admin:false}),{status:403});
  await assert.rejects(pricing.setup({admin:false},setup),{status:403});
  await assert.rejects(pricing.verify({admin:false},'print','1',1543),{status:403});
  await assert.rejects(pricing.verify(staff,'cnc','1',1543),{status:409});
  assert.equal(await pricing.read(staff),null);
  for (const delta of [{multiplier:'0.00'},{multiplier:'-2.00'},{multiplier:'1.555'},{multiplier:1},
    {exchange:'0'},{exchange:'12.50'},{exchange:' 12'},{exchange:2},{extra:'x'}]) {
    await assert.rejects(pricing.setup(staff,{...setup,...delta}),{status:400});
  }
  assert.equal(raw,null);
  assert.deepEqual(await pricing.setup(staff,setup),{ok:true});
  assert(!raw.includes('multiplier') && !raw.includes('exchange'));
  assert.deepEqual(Security.decrypt(raw,config.key),sample);
  await assert.rejects(pricing.setup(staff,{...setup,exchange:'6'}),{status:409});
  assert.deepEqual(await pricing.read(staff),sample);
  for (const kind of ['mold','design','pcb','tooling']) {
    await assert.rejects(pricing.verify(staff,kind,'1',1543),{status:400});
  }
  for (const kind of ['cnc','print']) {
    assert.equal(await pricing.verify(staff,kind,'1',1543),1543);
    await assert.rejects(pricing.verify(staff,kind,'1',1542),{status:409});
  }
});

async function fixture() {
  assert.match(url,/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/);
  const hub = {url,token:local?'test-only':process.env.QUOTE_TEST_REDIS_TOKEN || '',hash:randomUUID(),
    secret:randomBytes(32),key:randomBytes(32),namespace:'pricing-test:'+randomUUID()};
  const config = boardConfig(hub);
  const redis = new Redis(config);
  const deliveries = [];
  const handler = createHandler({configuration:()=>hub,redis,deliver:async key=>{
    deliveries.push(key);
    return {status:'skipped'};
  }});
  async function call(cookie,payload,status=200,origin='https://local.invalid') {
    const headers = {cookie,origin,host:'local.invalid','content-type':'application/json'};
    const req = typeof payload==='string' ? {headers,method:'GET',url:'/api/quotes'+payload} :
      {headers,method:'POST',url:'/api/quotes',body:payload};
    const res = {setHeader(k,v){this[k]=v;},end(text){this.body=JSON.parse(text);}};
    await handler(req,res);
    assert([].concat(status).includes(res.statusCode),res.statusCode+' '+res.body?.message);
    assert.match(res['Cache-Control'],/no-store/);
    if (payload!=='?pricing=1' || res.statusCode!==200) {
      assert.doesNotMatch(JSON.stringify(res.body),/usdTotal|multiplier|exchange|37\.43/);
    }
    return res;
  }
  const hubCookie = Security.COOKIE+'='+Security.issueSession(hub);
  const member = (await call('',{action:'signup',name:'회원',email:'member@example.org',
    password:randomUUID(),agree:true}))['Set-Cookie'][0].split(';')[0];
  const members = new Members(hub,config,redis);
  const token = randomBytes(32).toString('base64url');
  const version = randomUUID();
  const record = {username:'reduct-admin',salt:randomBytes(16).toString('base64url'),hash:randomBytes(32).toString('base64url'),version};
  await redis.command('SET',members.operatorAccount,Security.encrypt(record,config.key));
  await redis.command('SET',members.operatorKey(token),version,'EX',60);
  const operator = '__Host-reduct_quote_operator='+token;
  async function create(kind) {
    const key = randomUUID();
    const file = kind==='pcb' ? {name:'test.zip',data:'UEsDBA==',size:4} : {name:'test.step',data:'AQID',size:3};
    await call(member,{action:'upload',kind,key,...file,index:0});
    const details = {quantity:29,material:'검토',option:kind==='print'?'SLM':'협의'};
    if (kind==='mold') Object.assign(details,{etching:'협의',transfer:true});
    return (await call(member,{action:'create',title:'테스트',kind,files:[key],details,agree:true},201)).body.id;
  }
  return {config,redis,deliveries,call,hubCookie,operator,member,create};
}

test('staff-only setup cannot be overwritten, even with concurrent writes',integration,async()=>{
  const {config,redis,call,operator,hubCookie,member} = await fixture();
  for (const payload of ['?pricing=1',setup]) {
    await call('',payload,401);
    await call(member,payload,403);
  }
  await call(operator,setup,403,'https://other.invalid');
  assert.equal((await call(operator,'?pricing=1')).body,null);
  const attempts = await Promise.all([call(operator,setup,[201,409]),call(hubCookie,setup,[201,409])]);
  assert.deepEqual(attempts.map(res=>res.statusCode).sort(),[201,409]);
  await call(operator,{...setup,multiplier:'2.00'},409);
  assert.deepEqual((await call(hubCookie,'?pricing=1')).body,sample);
  assert.deepEqual((await call(operator,'?pricing=1')).body,sample);
  const stored = await redis.command('GET',config.namespace+':pricing');
  assert.deepEqual(Security.decrypt(stored,config.key),sample);
  await call(member,'?pricing=1',403);
});

test('only the verified whole-won amount enters replies, feeds and delivery events, with manual mode on every process',integration,async()=>{
  const {config,redis,call,operator,member,deliveries,create} = await fixture();
  const reply = {action:'reply',message:'견적 안내',usdTotal:'37.43',amount:57736,lead:'협의'};
  const first = await create('print');
  await call(operator,{...reply,id:first},409);
  await call(operator,setup,201);
  for (const kind of ['print','cnc','mold','pcb','design','tooling']) {
    const id = kind==='print'?first:await create(kind);
    const initial = deliveries.length;
    await call(member,{...reply,id},403);
    if (kind==='print' || kind==='cnc') {
      await call(operator,{...reply,id,amount:null},400);
      await call(operator,{...reply,id,usdTotal:null},400);
      await call(operator,{...reply,id,usdTotal:'1.001'},400);
      await call(operator,{...reply,id,amount:reply.amount*29},409);
      await call(operator,{...reply,id,amount:reply.amount-1},409);
      assert.equal(deliveries.length,initial);
      await call(operator,{...reply,id});
      const post = (await call(member,'?id='+id)).body;
      assert.equal(post.replies.length,1);
      assert.equal(post.replies[0].amount,reply.amount);
      assert.deepEqual(Object.keys(post.replies[0]).sort(),['amount','created','lead','message','reviewer']);
      const raw = await redis.command('GET',config.namespace+':post:'+id);
      assert.doesNotMatch(JSON.stringify(Security.decrypt(raw,config.key)),/usdTotal|multiplier|exchange|37\.43/);
      assert.match(deliveries.at(-1),/^r-\d+-\d+$/);
    } else {
      await call(operator,{...reply,id},400);
      assert.equal(deliveries.length,initial);
    }
    await call(operator,{action:'reply',id,message:'원화 직접 견적',amount:777});
    const post = (await call(member,'?id='+id)).body;
    assert.equal(post.replies.at(-1).amount,777);
    await call(member,'?updates=1');
    await call(member,'?mine=1');
    await call('','');
    await call(member,{action:'delete',id});
  }
});
