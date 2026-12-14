'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {randomBytes,randomUUID} = require('node:crypto');
const {Redis} = require('../project-hub/store');
const Security = require('../project-hub/security');
const {boardConfig} = require('./members');
const {Board} = require('./board');
const {Files} = require('./files');
const {MailService,validAddress,providerError} = require('./mail');

// Synthetic records, loopback Redis and an injected mail transport only.
// No service in this file reads SMTP settings from the process environment.
const local = process.env.QUOTE_TEST_LOCAL_REDIS === '1';
const url = local ? 'http://127.0.0.1:17862' : process.env.QUOTE_TEST_REDIS_URL;
const integration = {skip:!url};
const STAFF = 'contact@reduct.co.kr';
const SENDER = 'notifications@reduct.co.kr';
const MEMBER = 'client+quotes@example.org';
const PASS = 'synthetic-'+randomUUID();
const PRIVATE = 'PRIVATE-CONTENT-'+randomUUID();
const staff = {admin:true,id:'staff',email:STAFF,company:'담당자',name:'담당자'};

function fixture(standalone=false) {
  if (!standalone) assert.match(url,/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/);
  const hub = {url,token:local?'test-only':process.env.QUOTE_TEST_REDIS_TOKEN || '',
    hash:randomUUID(),secret:randomBytes(32),key:randomBytes(32),namespace:'test:mail:'+randomUUID()};
  const config = boardConfig(hub);
  const redis = standalone ? {command(){assert.fail('No storage expected.');}} : new Redis(config);
  const calls = [];
  let accept = async msg=>({accepted:[msg.to.address]});
  const transport = options=>({
    async sendMail(msg) {
      calls.push({options,msg});
      return accept(msg);
    }
  });
  const dependencies = {configuration:()=>hub,redis,env:{},transport};
  const service = new MailService(config,redis,dependencies);
  const files = new Files(config,redis);
  const board = new Board(config,redis,files);
  return {hub,config,redis,calls,service,files,board,dependencies,
    respond(fn){accept=fn;},accept(){accept=async msg=>({accepted:[msg.to.address]});}};
}

function safeMessage({msg,options},recipient,language='ko') {
  assert.equal(options.host,'smtps.hiworks.com');
  assert.equal(options.port,465);
  assert.equal(options.secure,true);
  assert.equal(options.tls.rejectUnauthorized,true);
  assert.equal(options.disableFileAccess,true);
  assert.equal(options.disableUrlAccess,true);
  assert.equal(options.debug,false);
  assert.equal(options.logger,false);
  assert.deepEqual(msg.to,{address:recipient});
  assert.equal(msg.replyTo,STAFF);
  assert.equal(msg.from.address,SENDER);
  for (const field of ['cc','bcc','attachments','headers','html','envelope']) assert.equal(msg[field],undefined);
  assert(!JSON.stringify(msg).includes(PRIVATE));
  assert(!JSON.stringify(msg).includes(PASS));
  const query = language==='ko' ? '' : '?lang='+language;
  assert(msg.text.includes('https://www.reduct.co.kr/quotes'+query+'#'));
}

async function quote({board,files,config,redis},email=MEMBER,language) {
  const actor = {id:randomUUID(),admin:false,email,name:PRIVATE,company:PRIVATE,field:randomUUID()};
  actor.raw = Security.encrypt(actor,config.key);
  await redis.command('HSET',config.namespace+':accounts',actor.field,actor.raw);
  const key = randomUUID();
  await files.upload(actor.id,{key,name:PRIVATE+'.step',kind:'cnc',size:3,index:0,data:'AQID'});
  const {id,mailKey} = await board.create(actor,{action:'create',kind:'cnc',title:PRIVATE,files:[key],agree:true,
    ...(language===undefined ? {} : {language}),
    details:{material:'ABS',option:'연마',quantity:1,note:PRIVATE,phone:'010-0000-1234'}});
  return {actor,id,mailKey};
}
function inquiry(kind='contact') {
  return {kind,consent:true,startedAt:Date.now()-2500,Name:PRIVATE,Company:PRIVATE,Phone:'010-0000-1234',
    Email:'hidden@example.org',Message:PRIVATE,Inquiry_Type:PRIVATE,Diagnosis_Type:PRIVATE,Additional_Note:PRIVATE};
}

test('invalid addressing cannot reach the injected transport, provider errors use fixed codes',async()=>{
  const {service,calls} = fixture(true);
  assert(validAddress(MEMBER));
  for (const to of ['a@example.org,b@example.org','a@example.org\r\nBcc: b@example.org',
    'Name <a@example.org>','a@example.org; b@example.org','a@example.org\n','a@bad..org']) {
    assert.equal(validAddress(to),false);
    assert.equal(await service.send({user:SENDER,pass:PASS},{to}),'invalid_address');
  }
  for (const user of ['x@outside.example','x@reduct.co.kr.evil.org','bad\n@reduct.co.kr']) {
    assert.equal(await service.send({user,pass:PASS},{to:STAFF}),'not_configured');
  }
  assert.equal(calls.length,0);
  for (const [error,expected] of [
    [{code:'EAUTH'},'authentication'],[{responseCode:452},'limit'],[{responseCode:550},'rejected'],
    [{responseCode:451},'upstream'],[{command:'CONN',code:'ETIMEDOUT'},'timeout'],
    [{code:'EDNS'},'smtp_unavailable'],[{command:'DATA',code:'ETIMEDOUT'},'uncertain']
  ]) assert.equal(providerError(error),expected);
});

test('setup persists encrypted credentials only after exact staff acceptance, failed rotation preserves the account',integration,async()=>{
  const s = fixture();
  const {service,redis,calls} = s;
  await assert.rejects(service.setup('connect','sender@example.org',PASS),{status:400});
  assert.equal(calls.length,0);
  s.respond(async()=>({accepted:['other@example.org']}));
  await assert.rejects(service.setup('connect',SENDER,PASS),{code:'rejected'});
  assert.equal(await redis.command('GET',service.settings),null);
  let savedDuringAttempt;
  s.respond(async msg=>{
    savedDuringAttempt = await redis.command('GET',service.settings);
    return {accepted:[msg.to.address]};
  });
  await service.setup('connect',SENDER,PASS);
  assert.equal(savedDuringAttempt,null);
  const raw = await redis.command('GET',service.settings);
  assert(raw && !raw.includes(PASS) && !raw.includes(SENDER));
  const status = await service.status();
  assert.equal(status.configured,true);
  assert.equal(status.source,'stored');
  assert.equal(status.user,SENDER);
  assert.equal(status.sentToday,1);
  assert(!JSON.stringify(status).includes(PASS));
  s.respond(async()=>{throw Object.assign(new Error(PASS),{code:'EAUTH',response:PRIVATE});});
  await assert.rejects(service.setup('connect',SENDER,'another-pass'),e=>
    e.code==='authentication' && !e.message.includes(PASS) && !e.message.includes(PRIVATE));
  assert.equal(await redis.command('GET',service.settings),raw);
  s.accept();
  await service.setup('test');
  assert.equal(calls.at(-1).options.auth.pass,PASS);
  for (const call of calls) safeMessage(call,STAFF);
  await service.setup('disconnect');
  assert.equal(await redis.command('GET',service.settings),null);
  assert.equal((await service.status()).configured,false);
});

test('only staff receives new requests, only the post owner receives staff replies and all contents stay private',integration,async()=>{
  const s = fixture();
  const {service,board,calls} = s;
  await service.setup('connect',SENDER,PASS);
  const {id,actor,mailKey} = await quote(s);
  assert.deepEqual(await service.deliver(mailKey),{status:'sent'});
  assert.deepEqual(await service.deliver(mailKey),{status:'idle'});
  safeMessage(calls[1],STAFF);
  assert(!JSON.stringify(calls[1].msg).includes(MEMBER));
  assert(!JSON.stringify(calls[1].msg).includes('010-0000-1234'));
  assert(calls[1].msg.text.includes('#staff/'+id));
  const ownerReply = await board.update(actor,{action:'reply',id,message:PRIVATE});
  assert(!ownerReply.mailKey);
  for (const params of [{},{amount:9784321,lead:PRIVATE}]) {
    const answer = await board.update(staff,{action:'reply',id,message:PRIVATE,...params});
    assert.deepEqual(await service.deliver(answer.mailKey),{status:'sent'});
    const call = calls.at(-1);
    safeMessage(call,MEMBER);
    assert(!call.msg.text.includes('9784321'));
    assert(call.msg.text.includes('#view/'+id+'/new'));
  }
  assert.notEqual(calls[2].msg.messageId,calls[3].msg.messageId);
  assert.deepEqual(await service.box.list(),{count:0,items:[]});
  await board.update(actor,{action:'delete',id});
  assert.equal(calls.length,4);
});

test('only customer replies use the private language of each request, with the original Korean fallback',integration,async()=>{
  const s = fixture();
  const {service,board,calls} = s;
  await service.setup('connect',SENDER,PASS);
  for (const language of [undefined,'ko','en','ja']) {
    const {id,actor,mailKey} = await quote(s,MEMBER,language);
    const {post} = await board.load(actor,id);
    assert.equal(post.language,language);
    assert.equal(Object.hasOwn(post,'language'),language!==undefined);
    assert(!JSON.stringify(await board.list(null,new URLSearchParams())).includes('"language"'));
    assert(!JSON.stringify(await board.read(actor,new URLSearchParams({id}))).includes('"language"'));
    assert.deepEqual(await service.deliver(mailKey),{status:'sent'});
    const request = calls.at(-1);
    safeMessage(request,STAFF);
    assert.equal(request.msg.subject,'[리덕트] 새 견적 요청이 접수되었습니다.');
    assert(request.msg.text.includes('/quotes#staff/'+id));
    await assert.rejects(board.update(staff,{action:'reply',id,language:'en',message:PRIVATE}),{status:400});
    const answer = await board.update(staff,{action:'reply',id,message:PRIVATE,amount:9784321,lead:PRIVATE});
    assert.match(answer.mailKey,new RegExp('^r-'+id+'-\\d+$'));
    assert.deepEqual(await service.deliver(answer.mailKey),{status:'sent'});
    const reply = calls.at(-1);
    safeMessage(reply,MEMBER,language);
    const {subject,text} = reply.msg;
    assert(!text.includes('9784321') && !text.includes('010-0000-1234'));
    assert(text.includes(STAFF));
    if (language==='en') {
      assert.match(subject,/New reply/);
      assert(text.includes('Sign in') && text.includes('/quotes?lang=en#view/'+id+'/new'));
    } else if (language==='ja') {
      assert.match(subject,/返信/);
      assert(text.includes('ログイン') && text.includes('/quotes?lang=ja#view/'+id+'/new'));
    } else {
      assert.equal(subject,'[리덕트] 견적 요청에 답변이 등록되었습니다.');
      assert.equal(text,'요청하신 견적에 답변이 등록되었습니다.\n가입하신 이메일로 로그인해 답변을 확인해 주세요.\n\n'+
        'https://www.reduct.co.kr/quotes#view/'+id+'/new\n\n직접 요청하지 않으셨다면 '+STAFF+'로 알려 주세요.');
    }
  }
});

test('unsupported languages are rejected before storage or notification',async()=>{
  const {board,calls} = fixture(true);
  for (const language of ['','EN','fr','ja-JP','en#staff/1',null,1,['ja'],{}]) {
    await assert.rejects(board.create({id:randomUUID()},{action:'create',kind:'cnc',title:PRIVATE,
      details:{material:'ABS',quantity:1,option:'test'},files:[randomUUID()],agree:true,language}),{status:400});
  }
  assert.equal(calls.length,0);
});

async function transferOrder(s) {
  const {service,board,files} = s;
  s.dependencies.env.REDUCT_SMTP_USER = SENDER;
  s.dependencies.env.REDUCT_SMTP_PASS = PASS;
  const {actor,id,mailKey:requestKey} = await quote(s);
  const {mailKey:replyKey} = await board.update(staff,{action:'reply',id,message:PRIVATE,amount:9784321,lead:PRIVATE});
  const {post} = await board.load(actor,id);
  const quoteAt = post.replies.at(-1).created;
  assert.equal(await service.notification({type:'order',id,at:quoteAt}),null);
  await service.box.finish(await service.box.claim(requestKey));
  await service.box.finish(await service.box.claim(replyKey));
  const key = randomUUID();
  const pdf = Buffer.from('%PDF-1.7\n%synthetic\n%%EOF\n');
  await files.upload(actor.id,{kind:'certificate',key,name:PRIVATE+'.pdf',size:pdf.length,index:0,data:pdf.toString('base64')});
  const {mailKey} = await board.update(actor,{action:'order',id,quoteAt,certificate:key,payment:'transfer',agree:true});
  return {actor,id,key,mailKey};
}

test('each order notifies staff once without customer, certificate or payment data',integration,async()=>{
  const s = fixture();
  const {service,board,calls} = s;
  const {actor,id,key,mailKey} = await transferOrder(s);
  const at = (await board.load(actor,id)).post.order.created;
  assert.equal(mailKey,'o-'+id+'-'+at);
  assert.deepEqual(await service.box.list(),{count:1,items:[
    {type:'order',key:mailKey,id,at,attempt:0,error:'',next:at,active:false}
  ]});
  assert.equal(await service.notification({type:'order',id,at:at-1}),null);
  assert.deepEqual(await service.deliver(mailKey),{status:'sent'});
  assert.deepEqual(await service.deliver(mailKey),{status:'idle'});
  const confirmation = await board.update(staff,{action:'confirmOrder',id});
  assert(!confirmation.mailKey);
  assert.deepEqual(await service.box.list(),{count:0,items:[]});
  assert.equal(calls.length,1);
  safeMessage(calls[0],STAFF);
  const {msg}=calls[0];
  assert(msg.subject.includes('발주'));
  assert(msg.text.endsWith('#staff/'+id));
  for (const value of [MEMBER,actor.id,key,'010-0000-1234','9784321','transfer','사업자등록증','.pdf','계좌']) {
    assert(!(msg.subject+msg.text).includes(value));
  }
});

test('transfer reports notify staff once with no amount, banking or customer data and stop after payment',integration,async()=>{
  const s = fixture();
  const {service,board,calls} = s;
  const {actor,id,mailKey:orderKey} = await transferOrder(s);
  await service.box.finish(await service.box.claim(orderKey));
  const {mailKey} = await board.update(actor,{action:'reportTransfer',id});
  const at = (await board.load(actor,id)).post.order.reportedAt;
  const job = {type:'transfer',id,at};
  assert.equal(mailKey,'t-'+id+'-'+at);
  assert.deepEqual(await service.box.list(),{count:1,items:[
    {...job,key:mailKey,attempt:0,error:'',next:at,active:false}
  ]});
  assert.equal(await service.notification({...job,at:at-1}),null);
  assert.deepEqual(await service.deliver(mailKey),{status:'sent'});
  assert.deepEqual(await service.deliver(mailKey),{status:'idle'});
  assert.equal(calls.length,1);
  safeMessage(calls[0],STAFF);
  const {msg} = calls[0];
  assert(msg.subject.includes('이체 완료 알림'));
  assert(msg.text.endsWith('#staff/'+id));
  assert(!/9784321|9,784,321|계좌|은행|010-0000-1234/.test(msg.subject+msg.text));
  assert(!JSON.stringify(msg).includes(MEMBER));
  await board.update(staff,{action:'confirmPayment',id});
  assert.equal(await service.notification(job),null);
  assert.deepEqual(await service.box.list(),{count:0,items:[]});
  await board.update(staff,{action:'startProduction',id});
  assert.equal(await service.notification(job),null);
  assert.deepEqual(await service.box.list(),{count:0,items:[]});
});

test('a transfer event cannot generate mail for a card order even with a matching timestamp',async()=>{
  const {service,config,redis} = fixture(true);
  const event = {type:'transfer',at:Date.now(),id:19};
  const post = {id:event.id,owner:randomUUID(),order:{payment:'card',reportedAt:event.at,paidAt:null}};
  redis.command = async()=>Security.encrypt(post,config.key);
  assert.equal(await service.notification(event),null);
});

test('contact and diagnosis route to staff, and stale references cannot generate mail',integration,async()=>{
  const {service,calls} = fixture();
  await service.setup('connect',SENDER,PASS);
  for (const kind of ['contact','diagnosis']) {
    const item = await service.contacts.save(inquiry(kind));
    assert.deepEqual(await service.deliver(item.key),{status:'sent'});
    safeMessage(calls.at(-1),STAFF);
    assert(!JSON.stringify(calls.at(-1).msg).includes('hidden@example.org'));
    assert(calls.at(-1).msg.text.includes('#mail'));
    const stale = await service.box.addContact(item.id,item.at-1);
    assert.deepEqual(await service.deliver(stale),{status:'skipped'});
  }
  const missing = await service.box.addContact(randomUUID(),Date.now());
  assert.deepEqual(await service.deliver(missing),{status:'skipped'});
  assert.equal(calls.length,3);
});

test('unconfigured and authentication holds require successful setup, temporary failures honor retries',integration,async()=>{
  const s = fixture();
  const {service,calls} = s;
  const {key} = await service.contacts.save(inquiry());
  assert.deepEqual(await service.deliver(key),{status:'pending',error:'not_configured'});
  assert.deepEqual(await service.deliver(key),{status:'idle'});
  assert.equal(calls.length,0);
  await service.setup('connect',SENDER,PASS);
  s.respond(async()=>{throw Object.assign(new Error(PRIVATE),{code:'EAUTH'});});
  assert.deepEqual(await service.deliver(key),{status:'pending',error:'authentication'});
  await assert.rejects(service.setup('test'),{code:'authentication'});
  assert.deepEqual(await service.deliver(key),{status:'idle'});
  s.accept();
  await service.setup('test');
  s.respond(async()=>{throw Object.assign(new Error(PRIVATE),{responseCode:451});});
  assert.deepEqual(await service.deliver(key),{status:'pending',error:'upstream'});
  const msgId = calls.at(-1).msg.messageId;
  assert.deepEqual(await service.deliver(key),{status:'idle'});
  assert.equal(await service.box.retry(key),true);
  s.accept();
  assert.deepEqual(await service.deliver(key),{status:'sent'});
  assert.equal(calls.at(-1).msg.messageId,msgId);
  assert.equal((await service.box.list()).count,0);
});

test('a malformed stored destination cannot add a second recipient or inject a mail header',integration,async()=>{
  const s = fixture();
  const {service,board,calls} = s;
  await service.setup('connect',SENDER,PASS);
  for (const email of ['alice@example.org,bob@example.org','alice@example.org\r\nBcc:bob@example.org']) {
    const {id,actor} = await quote(s,email);
    const {mailKey} = await board.update(staff,{action:'reply',id,message:PRIVATE});
    assert.deepEqual(await service.deliver(mailKey),{status:'pending',error:'invalid_address'});
    assert.deepEqual(await service.deliver(mailKey),{status:'idle'});
    await board.update(actor,{action:'delete',id});
  }
  assert.equal(calls.length,1);
});

function mailApi({hub,dependencies}) {
  const handler = require('../../api/mail').createHandler(dependencies);
  const staffCookie = Security.COOKIE+'='+Security.issueSession(hub);
  return async (body,status=200,headers={})=>{
    const req = {method:body===undefined?'GET':'POST',url:'/api/mail?page=1',body,
      headers:{cookie:staffCookie,host:'test.invalid',origin:'https://test.invalid','content-type':'application/json',...headers}};
    const res = {setHeader(name,value){this[name]=value;},end(payload){
      assert(!payload.includes(PASS));
      assert(!payload.includes('"pass"'));
      this.body=JSON.parse(payload);
    }};
    await handler(req,res);
    assert.match(res['Cache-Control'],/no-store/);
    assert.equal(res.statusCode,status,res.body.message);
    return res.body;
  };
}

test('only a valid staff session with a same-origin request may change mail settings',async()=>{
  const s = fixture(true);
  const request = mailApi(s);
  const payload = {action:'connect',email:SENDER,password:PASS};
  for (const cookie of ['','__Host-reduct_quotes='+randomUUID(),Security.COOKIE+'=invalid']) {
    await request(undefined,401,{cookie});
    await request(payload,401,{cookie});
  }
  await request(payload,403,{origin:'https://other.invalid'});
  await request(payload,403,{'sec-fetch-site':'cross-site'});
  await request(payload,415,{'content-type':'text/plain'});
  await request(payload,413,{'content-length':'9999'});
  await request({...payload,to:'malicious@example.com'},400);
  await request({action:'test',bcc:'malicious@example.com'},400);
  await request({action:'retry',key:'fake',email:'malicious@example.com'},400);
  assert.equal(s.calls.length,0);
});

test('mail API delivers fixed-destination tests, drains a single pending job, retries a selected job and disconnects',integration,async()=>{
  const s = fixture();
  const {service,calls} = s;
  const request = mailApi(s);
  const first = await service.contacts.save(inquiry());
  assert.deepEqual(await service.deliver(first.key),{status:'pending',error:'not_configured'});
  const before = await request();
  assert.equal(before.configured,false);
  assert.equal(before.pending.count,1);
  assert.equal(before.contacts.count,1);
  await request({action:'connect',email:SENDER,password:PASS});
  await request({action:'test'});
  assert.equal(calls.length,2);
  const setup = await request();
  assert.equal(setup.sentToday,2);
  assert.equal(setup.user,SENDER);
  assert.equal(setup.configured,true);
  assert.equal((await request({action:'drain'})).status,'sent');
  const second = await service.contacts.save(inquiry('diagnosis'));
  assert.equal((await request({action:'drain'})).status,'idle');
  await request({action:'retry',key:first.key},409);
  s.respond(async()=>{throw Object.assign(new Error(PASS),{responseCode:550,response:PASS});});
  const error = await request({action:'retry',key:second.key},502);
  assert.equal(typeof error.message,'string');
  const afterFailure = await request();
  assert.equal(afterFailure.pending.items[0].error,'rejected');
  assert.equal(afterFailure.pending.items[0].next,null);
  s.accept();
  assert.equal((await request({action:'retry',key:second.key})).ok,true);
  assert.equal((await request()).pending.count,0);
  for (const call of calls) safeMessage(call,STAFF);
  await request({action:'disconnect'});
  assert.equal((await request()).configured,false);
});
