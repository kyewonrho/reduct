'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {randomBytes,randomUUID} = require('node:crypto');
const {Redis} = require('../project-hub/store');
const Security = require('../project-hub/security');
const {boardConfig,Members} = require('./members');
const {Portfolio} = require('./portfolio');
const seed = require('./cases.json');
const {createHandler} = require('../../api/quotes');

const local = process.env.QUOTE_TEST_LOCAL_REDIS==='1';
const url = local ? 'http://127.0.0.1:17862' : process.env.QUOTE_TEST_REDIS_URL;
const integration = {skip:!url};
const operator = {admin:true,operator:true,id:'staff'};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// Two synthetic 1×1 pixels. Distinct formats catch full/thumbnail mixups.
const jpeg = '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AIoAaE//2Q==';
const webp = 'UklGRjAAAABXRUJQVlA4ICQAAABwAQCdASoBAAEAAUAmJYwCdAFAAAD++U8+6T9T/RcGyRTXYAA=';
const upload = {action:'caseUpload',image:jpeg,thumb:webp};
const save = photos=>({action:'caseSave',title:'테스트 부품',body:'첫 줄\n둘째 줄',category:'CNC 가공',photos});
const edit = ({id,version,photos})=>({...save(photos),id,version});
const remove = ({id,version})=>({action:'caseDelete',id,version});

// Enlarge the source with JPEG comment segments, preserving a valid image at
// the exact upload limits (and one byte over).
function jpegBytes(length) {
  const original = Buffer.from(jpeg,'base64');
  const segments = [original.subarray(0,2)];
  let extra = length-original.length;
  while (extra) {
    const segment = Buffer.alloc(Math.min(extra,65535));
    segment.writeUInt16BE(0xfffe);
    segment.writeUInt16BE(segment.length-2,2);
    segments.push(segment);
    extra -= segment.length;
  }
  return Buffer.concat([...segments,original.subarray(2)]).toString('base64');
}

function fixture() {
  assert.match(url,/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/);
  const hub = {url,token:local?'test-only':process.env.QUOTE_TEST_REDIS_TOKEN || '',
    secret:randomBytes(32),key:randomBytes(32),hash:randomUUID(),namespace:'test:portfolio:'+randomUUID()};
  const config = boardConfig(hub);
  const redis = new Redis(config);
  const portfolio = new Portfolio(config,redis);
  const write = data=>portfolio.write(operator,data);
  const stage = async()=>(await write(upload)).key;
  const prefix = config.namespace+':portfolio:';
  return {hub,config,redis,portfolio,write,stage,prefix};
}

test('portfolio writes require both operator and admin permissions before storage access',async()=>{
  const db = {command(){assert.fail('Unexpected storage access');}};
  const portfolio = new Portfolio({namespace:'test',key:randomBytes(32)},db);
  for (const actor of [null,{}, {admin:true},{operator:true},{admin:1,operator:true},{admin:true,operator:'true'}]) {
    for (const data of [upload,edit(seed[0]),remove(seed[0])])
      await assert.rejects(portfolio.write(actor,data),{status:403});
  }
});

test('rejects malformed or oversized images, bad project fields and incomplete revision pairs',integration,async()=>{
  const {write,portfolio,redis,prefix} = fixture();
  const broken = Buffer.from(webp,'base64');
  broken.writeUInt32LE(broken.length,4);
  for (const delta of [
    {image:''},{image:'<svg/>'},{image:'data:image/jpeg;base64,'+jpeg},{thumb:jpeg.slice(0,-4)},
    {thumb:broken.toString('base64')},{image:Buffer.from('<html>hello</html>').toString('base64')},
    {image:jpegBytes(860*1024+1)},{thumb:jpegBytes(120*1024+1)},
    {key:randomUUID()}
  ]) await assert.rejects(write({...upload,...delta}),{status:400});
  assert.equal(await redis.command('ZCARD',prefix+'pending'),0);
  const draft = save([randomUUID()]);
  for (const delta of [
    {title:' '},{title:'x'.repeat(101)},{body:[]},{body:'글'.repeat(3001)},{category:'unknown'},{kind:'cnc'},
    {photos:[]},{photos:[...draft.photos,...draft.photos]},{photos:Array.from({length:13},()=>randomUUID())},
    {photos:['https://example.org/image.webp']},{photos:['../a']},{photos:[seed[0].photos[0]]},
    {id:seed[0].id},{version:0},{id:seed[0].id,version:'0'},{id:seed[0].id,version:-1}
  ]) await assert.rejects(write({...draft,...delta}),{status:400});
  await assert.rejects(write(draft),{status:409});
  await assert.rejects(write({action:'caseDelete',id:seed[0].id}),{status:400});
  await assert.rejects(write(remove({id:randomUUID(),version:1})),{status:404});
  assert.deepEqual((await portfolio.list()).projects,seed);
});

test('drafts expire, stay private until published and cannot be borrowed or re-used after removal',integration,async()=>{
  const {portfolio,stage,write,prefix,redis,config} = fixture();
  const a = await stage(), b = await stage();
  assert.match(a,uuid);
  assert.notEqual(a,b);
  const ttl = await redis.command('TTL',prefix+'photo:'+a);
  assert(ttl>0 && ttl<=3600);
  for (const thumb of [false,true]) await assert.rejects(portfolio.image(a,thumb),{status:404});
  assert.deepEqual(await portfolio.list(),{projects:seed});
  const {ok,id} = await write(save([b,a]));
  assert.equal(ok,true);
  assert.match(id,uuid);
  const other = new Portfolio(config,redis);
  const [created,...initial] = (await other.list()).projects;
  assert.deepEqual(initial,seed);
  assert.deepEqual(created,{id,version:1,title:'테스트 부품',body:'첫 줄\n둘째 줄',category:'CNC 가공',kind:'cnc',photos:[b,a]});
  assert.equal(await redis.command('TTL',prefix+'photo:'+a),-1);
  assert.equal(await redis.command('ZCARD',prefix+'pending'),0);
  assert.deepEqual(await other.image(a,false),{type:'image/jpeg',data:Buffer.from(jpeg,'base64')});
  assert.deepEqual(await other.image(a,true),{type:'image/webp',data:Buffer.from(webp,'base64')});
  await assert.rejects(write(save([a])),{status:409});
  await assert.rejects(write({...edit(seed[0]),photos:[a]}),{status:409});
  await assert.rejects(write({...edit(created),photos:[seed[0].photos[0]]}),{status:400});
  await write({...edit(created),category:'PCB',photos:[b]});
  const latest = (await other.list()).projects[0];
  assert.deepEqual(latest,{...created,version:2,category:'PCB',kind:'pcb',photos:[b]});
  await assert.rejects(other.image(a,false),{status:404});
  await assert.rejects(write(save([a])),{status:409});
  await assert.rejects(write(remove(created)),{status:409});
  assert.deepEqual(await write(remove(latest)),{ok:true});
  for (const thumb of [false,true]) await assert.rejects(other.image(b,thumb),{status:404});
  assert.equal(await redis.command('EXISTS',prefix+'photo:'+a,prefix+'photo:'+b),0);
  assert.deepEqual(await other.list(),{projects:seed});
});

test('seed changes persist across instances and deleted entries cannot be resurrected',integration,async()=>{
  const {write,stage,config,redis} = fixture();
  const [first,second] = seed;
  const key = await stage();
  const other = new Portfolio(config,redis);
  await assert.rejects(write({...edit(first),photos:second.photos}),{status:400});
  const photos = [key,first.photos[0]];
  assert.deepEqual(await write({...edit(first),photos}),{ok:true,id:first.id});
  const updated = (await other.list()).projects.find(p=>p.id===first.id);
  assert.equal(updated.version,1);
  assert.deepEqual(updated.photos,photos);
  await assert.rejects(write(edit(first)),{status:409});
  await assert.rejects(write(remove(first)),{status:409});
  await write(remove(updated));
  await write(remove(second));
  assert.deepEqual((await other.list()).projects,seed.slice(2));
  await assert.rejects(other.image(key,false),{status:404});
  await assert.rejects(write(edit(first)),{status:404});
});

test('concurrent edits cannot overwrite each other or publish the losing photo',integration,async()=>{
  const {stage,write,portfolio,config,redis} = fixture();
  const original = await stage();
  const {id} = await write(save([original]));
  const photos = await Promise.all([stage(),stage()]);
  const jobs = photos.map((key,i)=>({...save([key]),title:'수정 '+i,id,version:1}));
  const results = await Promise.allSettled(jobs.map(data=>new Portfolio(config,redis).write(operator,data)));
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  const winner = results.findIndex(x=>x.status==='fulfilled');
  assert.equal(results[1-winner].reason.status,409);
  const entry = (await portfolio.list()).projects[0];
  assert.equal(entry.version,2);
  assert.equal(entry.title,jobs[winner].title);
  assert.deepEqual(entry.photos,[photos[winner]]);
  await assert.rejects(portfolio.image(original,false),{status:404});
  await assert.rejects(portfolio.image(photos[1-winner],false),{status:404});
  assert.equal((await portfolio.image(photos[winner],true)).type,'image/webp');
});

test('draft quota, atomic photo claims and newest-first listing with twelve images per case',integration,async()=>{
  const {stage,write,portfolio,redis,prefix} = fixture();
  const drafts = [];
  for (let i=0;i<24;i++) drafts.push(await stage());
  await assert.rejects(stage(),{status:429});
  const photos = drafts.slice(0,12);
  const claims = await Promise.allSettled([write(save(photos)),write(save(photos))]);
  assert.equal(claims.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(claims.find(r=>r.status==='rejected').reason.status,409);
  assert.equal(await redis.command('ZCARD',prefix+'pending'),12);
  const {id} = await write({...save(drafts.slice(12)),category:'3D 프린팅'});
  const [newer,older,...rest] = (await portfolio.list()).projects;
  assert.equal(newer.id,id);
  assert.equal(newer.kind,'print');
  assert.deepEqual(newer.photos,drafts.slice(12));
  assert.deepEqual(older.photos,photos);
  assert.deepEqual(rest,seed);
  assert.equal(Number(await redis.command('GET',prefix+'usage')),24*(jpeg.length+webp.length));
  await write(remove(newer));
  await write(remove(older));
  assert.equal(Number(await redis.command('GET',prefix+'usage')),0);
});

test('public API returns only published projects and photos and accepts writes only from the operator',integration,async()=>{
  const {hub,config,redis} = fixture();
  const handler = createHandler({configuration:()=>hub,redis});
  const members = new Members(hub,config,redis);
  const version = randomUUID(), token = randomBytes(32).toString('base64url');
  const account = {username:'reduct-admin',version,salt:randomBytes(16).toString('base64url'),hash:randomBytes(32).toString('base64url')};
  await redis.command('SET',members.operatorAccount,Security.encrypt(account,config.key));
  await redis.command('SET',members.operatorKey(token),version,'EX',60);
  const op = '__Host-reduct_quote_operator='+token;
  const staff = Security.COOKIE+'='+Security.issueSession(hub);
  async function request(cookie,data,status=200,origin='https://local.invalid') {
    const headers = {cookie,origin,host:'local.invalid','content-type':'application/json'};
    const req = typeof data==='string' ? {method:'GET',headers,url:'/api/quotes'+data} :
      {method:'POST',headers,url:'/api/quotes',body:data};
    const res = {setHeader(k,v){this[k]=v;},end(s){this.body=Buffer.isBuffer(s)?s:JSON.parse(s);}};
    await handler(req,res);
    assert.equal(res.statusCode,status,res.body.message);
    return res;
  }
  const signup = {action:'signup',email:'reader@example.org',name:'고객',agree:true,password:randomUUID()};
  const customer = (await request('',signup))['Set-Cookie'][0].split(';')[0];
  for (const data of [upload,edit(seed[0]),remove(seed[0])]) {
    await request('',data,401);
    await request(customer,data,403);
    await request(staff,data,403);
    await request(op,data,403,'https://other.invalid');
  }
  const image = jpegBytes(860*1024), thumb = jpegBytes(120*1024);
  const {key} = (await request(op,{...upload,image,thumb})).body;
  const full = '?caseImage='+key, small = full+'&size=thumb';
  for (const cookie of ['',customer,op]) {
    const {member} = (await request(cookie,'?session=1')).body;
    assert.deepEqual((await request(cookie,'?cases=1')).body,{member,projects:seed});
  }
  for (const query of [full,small]) await request('',query,404);
  const {id} = (await request(op,save([key]))).body;
  const [entry,...others] = (await request('','?cases=1')).body.projects;
  assert.equal(entry.id,id);
  assert.deepEqual(entry.photos,[key]);
  assert.deepEqual(others,seed);
  for (const [query,expected] of [[full,image],[small,thumb]]) {
    const res = await request('',query);
    assert.equal(res['Content-Type'],'image/jpeg');
    assert.equal(res['X-Content-Type-Options'],'nosniff');
    assert(Buffer.isBuffer(res.body) && res.body.equals(Buffer.from(expected,'base64')));
  }
  await request(op,remove(entry));
  for (const query of [full,small]) await request('',query,404);
  assert.deepEqual((await request('','?cases=1')).body,{member:null,projects:seed});
});
