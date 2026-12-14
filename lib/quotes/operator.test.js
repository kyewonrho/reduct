'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {randomBytes,randomUUID,scryptSync} = require('node:crypto');
const {Redis} = require('../project-hub/store');
const Security = require('../project-hub/security');
const {boardConfig,Members} = require('./members');
const {createHandler} = require('../../api/quotes');

const local = process.env.QUOTE_TEST_LOCAL_REDIS === '1';
const url = local ? 'http://127.0.0.1:17862' : process.env.QUOTE_TEST_REDIS_URL;
const integration = {skip:!url};
const user = 'reduct-admin';
const login = password=>({action:'operatorLogin',username:user,password});
const change = (currentPassword,newPassword)=>({action:'operatorPassword',currentPassword,newPassword});
const passwordHash = (password,salt)=>scryptSync(password,Buffer.from(salt,'base64url'),32,
  {N:32768,r:8,p:3,maxmem:64*1024*1024}).toString('base64url');

function fixture(standalone=false) {
  if (!standalone) assert.match(url,/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/);
  const hub = {url,token:local?'test-only':process.env.QUOTE_TEST_REDIS_TOKEN || '',
    hash:randomUUID(),secret:randomBytes(32),key:randomBytes(32),namespace:'test:operator:'+randomUUID()};
  const config = boardConfig(hub);
  const redis = standalone ? {command(){assert.fail('No Redis call expected.');}} : new Redis(config);
  const handler = createHandler({configuration:()=>hub,redis,deliver:async()=>({status:'skipped'})});
  const staff = Security.COOKIE+'='+Security.issueSession(hub);
  const operatorKey = config.namespace+':operator';
  const pass = randomUUID();
  const salt = randomBytes(16).toString('base64url');
  const members = new Members(hub,config,redis);
  async function insert() {
    const record = {username:user,salt,hash:passwordHash(pass,salt),version:randomUUID()};
    await redis.command('SET',operatorKey,Security.encrypt(record,config.key));
    return record;
  }
  async function request(cookie,payload,status=200,extra={}) {
    const headers = {cookie,host:'local.invalid',origin:'https://local.invalid','content-type':'application/json',...extra};
    const req = typeof payload==='string' ? {method:'GET',headers,url:'/api/quotes'+payload} :
      {method:'POST',headers,url:'/api/quotes',body:payload};
    const res = {setHeader(k,v){this[k]=v;},end(s){
      assert(!s.includes(pass) && !s.includes(salt));
      this.body=JSON.parse(s);
    }};
    await handler(req,res);
    assert.equal(res.statusCode,status,res.body.message);
    assert.match(res['Cache-Control'],/no-store/);
    const cookies = res['Set-Cookie'] || [];
    return {body:res.body,cookie:cookies[0]?.split(';')[0],cookies};
  }
  return {config,hub,redis,insert,request,members,operatorKey,pass,staff};
}

test('the operator endpoints reject cross-site requests and cannot use a Project Hub session for password changes',async()=>{
  const {request,staff,pass} = fixture(true);
  await request('',login(pass),403,{origin:'https://other.invalid'});
  await request('',{...login(pass),admin:true},400);
  await request('',change(pass,randomUUID()),401);
  await request(staff,change(pass,randomUUID()),403);
  assert.equal((await request(staff,'?session=1')).body.member.operator,undefined);
});

test('dedicated session grants quote review and replies but never access to Project Hub',integration,async()=>{
  const {request,hub,pass,staff,redis,insert,members,operatorKey} = fixture();
  await request('',login(pass),401);
  assert.equal(await redis.command('GET',operatorKey),null);
  const account = await insert();
  await request('',{...login(pass),username:'other'},401);
  await request('',login(randomUUID()),401);
  const op = await request('',login(pass));
  assert.deepEqual(Object.keys(op.body.member).sort(),['admin','company','email','name','operator']);
  assert.equal(op.body.member.admin,true);
  assert.equal(op.body.member.operator,true);
  assert.match(op.cookies[0],/^__Host-reduct_quote_operator=[\w-]{43}; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200$/);
  const token = op.cookie.split('=')[1];
  const sessionKey = members.operatorKey(token);
  assert(!sessionKey.includes(token));
  assert.equal(await redis.command('GET',sessionKey),account.version);
  const ttl = await redis.command('TTL',sessionKey);
  assert(ttl>=43190 && ttl<=43200);
  assert.equal(Security.authenticated({headers:{cookie:op.cookie}},hub),false);
  assert.equal(Security.authenticated({headers:{cookie:Security.COOKIE+'='+token}},hub),false);
  assert.equal((await request('__Host-reduct_quotes='+token,'?session=1')).body.member,null);
  const both = staff+'; '+op.cookie;
  assert.equal((await request(both,'?session=1')).body.member.operator,true);
  const customer = {action:'signup',email:'customer@example.org',password:randomUUID(),name:'고객',agree:true};
  await request(op.cookie,customer,409);
  const {cookie} = await request('',customer);
  await request(cookie,change(pass,randomUUID()),403);
  await request('',{...customer,operator:true},400);
  const key = randomUUID();
  await request(cookie,{action:'upload',kind:'cnc',key,name:'도면.step',size:3,index:0,data:'AQID'});
  const {body:{id}} = await request(cookie,{action:'create',kind:'cnc',title:'부품',agree:true,files:[key],
    details:{material:'알루미늄',quantity:4,option:'연마'}},201);
  assert.equal((await request(op.cookie,'?updates=1')).body.items[0].id,id);
  await request(op.cookie,{action:'review',id});
  await request(op.cookie,{action:'reply',id,message:'금액 안내',amount:123456});
  const detail = (await request(cookie,'?id='+id)).body;
  assert.equal(detail.state,2);
  assert.equal(detail.replies[0].reviewer,true);
  assert.equal(detail.replies[0].amount,123456);
  const out = await request(both,{action:'logout'});
  assert(out.cookies.some(v=>v.startsWith('__Host-reduct_quote_operator=;') && v.includes('Max-Age=0')));
  assert(out.cookies.some(v=>v.startsWith(Security.COOKIE+'=;') && v.includes('Max-Age=0')));
  assert.equal(await redis.command('GET',sessionKey),null);
  assert.equal((await request(op.cookie,'?session=1')).body.member,null);
  await request(op.cookie,{action:'reply',id,message:'무효'},401);
});

test('changing the operator password rotates the session, invalidates other devices and stores a fresh salt and version',integration,async()=>{
  const {insert,request,redis,operatorKey,pass,config} = fixture();
  const before = await insert();
  const a = (await request('',login(pass))).cookie;
  const b = (await request('',login(pass))).cookie;
  assert.notEqual(a,b);
  const next = randomUUID();
  await request(a,change(randomUUID(),next),403);
  await request(a,change(pass,pass),400);
  await request(a,change(pass,'short'),400);
  await request(a,change(pass,next),403,{origin:'https://other.invalid'});
  assert.deepEqual(Security.decrypt(await redis.command('GET',operatorKey),config.key),before);
  const changed = await request(a,change(pass,next));
  assert.equal(changed.body.member.operator,true);
  assert.notEqual(changed.cookie,a);
  const raw = await redis.command('GET',operatorKey);
  assert(!raw.includes(user) && !raw.includes(next) && !raw.includes(pass));
  const after = Security.decrypt(raw,config.key);
  assert.deepEqual(Object.keys(after).sort(),['hash','salt','username','version']);
  assert.equal(after.username,user);
  assert.notEqual(after.salt,before.salt);
  assert.notEqual(after.version,before.version);
  assert.equal(after.hash,passwordHash(next,after.salt));
  for (const old of [a,b]) {
    assert.equal((await request(old,'?session=1')).body.member,null);
    await request(old,change(next,randomUUID()),401);
  }
  assert.equal((await request(changed.cookie,'?session=1')).body.member.operator,true);
  await request('',login(pass),401);
  assert.equal((await request('',login(next))).body.member.operator,true);
  await redis.command('DEL',operatorKey);
  assert.equal((await request(changed.cookie,'?session=1')).body.member,null);
});

test('operator login has a shared per-IP rate limit and no fallback account',integration,async()=>{
  const {request,pass,redis,operatorKey} = fixture();
  for (let i=0;i<10;i++) await request('',login('short'),400);
  await request('',login(pass),429);
  await request('',login(pass),401,{'x-vercel-forwarded-for':'192.0.2.44'});
  assert.equal(await redis.command('GET',operatorKey),null);
});
