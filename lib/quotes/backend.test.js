'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const crypto = require('node:crypto');
const Security = require('../project-hub/security');
const {Redis} = require('../project-hub/store');
const {createHandler} = require('../../api/quotes');
const {boardConfig} = require('./members');

// Synthetic requests only. No production credentials or production URL are used.
// Point a local Upstash-compatible Redis REST test double at 127.0.0.1:17862.
const useLocalFixture = process.env.QUOTE_TEST_LOCAL_REDIS === '1';
const testUrl = useLocalFixture ? 'http://127.0.0.1:17862' : process.env.QUOTE_TEST_REDIS_URL;
const run = Boolean(testUrl);
const secret = ()=>crypto.randomBytes(32).toString('base64url');
function fixture(mock) {
  if (!mock) assert.match(testUrl,/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/);
  const hub = {
    url:testUrl,token:useLocalFixture ? 'test-only' : process.env.QUOTE_TEST_REDIS_TOKEN || '',key:crypto.randomBytes(32),
    hash:secret(),secret:secret(),namespace:'quote-test:' + crypto.randomUUID()
  };
  const config = boardConfig(hub);
  const redis = mock || new Redis(config);
  const handler = createHandler({configuration:()=>hub,redis});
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
  await request('__Host-reduct_hub=invalid',{action:'review',id:1},401);
  await request('__Host-reduct_quotes=invalid',{action:'delete',id:1},401);
  await request('',signup('alpha'),403,'https://other.invalid');
  await request('',{...signup('alpha'),admin:true},400);
  assert.equal(commands,0);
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
  const file = {action:'upload',key:crypto.randomUUID(),name:'사출 STEP.step',size:3,index:0,data:'AQID'};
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
    await request(ac,{action:'upload',key,name:'부품.stl',size:3,index:0,data:'AQID'});
    await request(ac,{action:'create',kind:i%2?'cnc':'print',title:'부품'+i,agree:true,files:[key],
      details:{material:'ABS',quantity:5,option:'기본'}},201);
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
});


test('two simultaneous posts cannot claim the same staged attachment', {skip:!run}, async()=>{
  const {request,redis,config,staff} = fixture();
  const {cookie} = await request('',signup('client'));
  const key = crypto.randomUUID();
  await request(cookie,{action:'upload',key,name:'합금부품.step',size:3,index:0,data:'AQID'});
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
