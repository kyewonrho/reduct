'use strict';

const Security = require('../lib/project-hub/security');
const {Redis} = require('../lib/project-hub/store');
const {HubError,keys} = require('../lib/project-hub/validation');
const {boardConfig,Members,publicMember} = require('../lib/quotes/members');
const {Board} = require('../lib/quotes/board');
const {Files} = require('../lib/quotes/files');
const {failureCode} = require('../lib/quotes/outbox');
const {Pricing} = require('../lib/quotes/pricing');
const {Portfolio} = require('../lib/quotes/portfolio');
const {Bank} = require('../lib/quotes/bank');
const {MTouch,operator} = require('../lib/quotes/mtouch');

const BODY_LIMIT = 1500000;
function reject(message,status=400) {throw new HubError('bad_request',message,status);}
async function body(req) {
  if (String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
    reject('JSON 요청만 지원합니다.',415);
  }
  if (Number(req.headers['content-length']) > BODY_LIMIT) reject('요청 크기를 줄여 주세요.',413);
  try {
    let data = req.body;
    if (data === undefined) {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > BODY_LIMIT) reject('요청 크기를 줄여 주세요.',413);
        chunks.push(chunk);
      }
      data = Buffer.concat(chunks);
    }
    if (Buffer.isBuffer(data)) data = data.toString('utf8');
    if (typeof data === 'string') data = JSON.parse(data);
    if (!data || typeof data !== 'object' || Array.isArray(data)) reject('요청 형식을 확인해 주세요.');
    // Six independent notes of 3,000 Korean characters alone exceed 50 KB.
    const limit = ['upload','caseUpload'].includes(data.action) ? BODY_LIMIT :
      data.action === 'create' && Array.isArray(data.items) ? 150000 : 50000;
    if (Buffer.byteLength(JSON.stringify(data)) > limit) {
      reject('요청 크기를 줄여 주세요.',413);
    }
    return data;
  } catch (error) {
    if (error instanceof HubError) throw error;
    reject('요청을 읽을 수 없습니다.');
  }
}

function send(res,value,status=200) {
  res.statusCode = status;
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('Cache-Control','no-store, private, max-age=0');
  res.setHeader('Vary','Cookie');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
  if (status === 429) res.setHeader('Retry-After','900');
  res.end(JSON.stringify(value));
}

function session(res,{member,cookies}) {
  res.setHeader('Set-Cookie',cookies);
  return send(res,{member});
}

// Delivery is best effort only after the post and its mail job are committed.
// Do not let a failed attempt trigger resubmission or leak provider details.
async function deliver(config,redis,dependencies,key) {
  if (!key) return {status:'skipped'};
  try {
    let result;
    if (dependencies.deliver) {
      result = await dependencies.deliver(key);
    } else {
      const {MailService} = require('../lib/quotes/mail');
      result = await new MailService(config,redis,dependencies).deliver(key);
    }
    if (['sent','pending','skipped','idle'].includes(result?.status)) {
      const mail = {status:result.status};
      if (result.error) mail.error = failureCode(result.error);
      return mail;
    }
  } catch {
    // The persisted job can still be claimed by the retry worker.
  }
  return {status:'pending',error:'uncertain'};
}

function createHandler(dependencies={}) {
  return async function handler(req,res) {
    try {
      const hub = (dependencies.configuration || Security.configuration)();
      const config = boardConfig(hub);
      const redis = dependencies.redis || new Redis(config);
      const members = new Members(hub,config,redis);
      const files = new Files(config,redis);
      const board = new Board(config,redis,files);
      const mtouch = new MTouch(config,redis,dependencies.mtouch);
      const params = new URL(req.url,'https://local.invalid').searchParams;
      if (req.method === 'GET') {
        if (params.has('caseImage')) {
          const {type,data} = await new Portfolio(config,redis).image(params.get('caseImage'),params.get('size') === 'thumb');
          res.statusCode = 200;
          res.setHeader('Content-Type',type);
          res.setHeader('X-Content-Type-Options','nosniff');
          res.setHeader('Cache-Control','public, max-age=0, must-revalidate');
          res.setHeader('Content-Length',String(data.length));
          return res.end(data);
        }
        const actor = await members.current(req);
        if (params.get('mtouchSetup')==='1') {
          operator(actor);
          return send(res,{configured:await mtouch.configured()});
        }
        if (params.get('cases') === '1') {
          return send(res,{member:publicMember(actor),...await new Portfolio(config,redis).list()});
        }
        if (params.get('bank')==='1') {
          if (!actor?.admin || !actor.operator) reject('운영자 로그인이 필요합니다.',403);
          return send(res,await new Bank(config,redis).read());
        }
        if (params.get('pricing') === '1') return send(res,await new Pricing(config,redis).read(actor));
        if (params.get('updates') === '1') {
          if (!actor) reject('로그인 후 이용해 주세요.',401);
          return send(res,await board.updates(actor));
        }
        if (params.get('session')==='1') return send(res,{member:publicMember(actor)});
        if (!params.has('id')) {
          const result = await board.list(actor,params);
          return send(res,{member:publicMember(actor),...result});
        }
        if (!actor) reject('로그인 후 이용해 주세요.',401);
        const record = await board.read(actor,params);
        if (record.mine && !actor.admin && record.state===2 && await mtouch.configured()) record.mtouchEnabled=true;
        // Only the owner and staff can read a post. Reveal bank details only
        // for its submitted bank-transfer order, never on list or file routes.
        if (record.order?.payment==='transfer') record.order.bank=await new Bank(config,redis).read();
        return send(res,record);
      }
      if (req.method !== 'POST') reject('지원하지 않는 요청 방식입니다.',405);
      Security.checkOrigin(req);
      const data = await body(req);
      const {action} = data;
      if (action === 'operatorLogin') return session(res,await members.operatorLogin(req,data));
      if (action === 'login' || action === 'signup') return session(res,await members.signIn(req,data));
      if (action === 'logout') return session(res,await members.logout(req));
      const actor = await members.current(req);
      if (!actor) reject('로그인 후 이용해 주세요.',401);
      if (action==='mtouchSetup') return send(res,await mtouch.setup(req,actor,data,members));
      if (action==='mtouchStart' || action==='mtouchVerify') {
        await members.rate('mtouch:'+actor.id,actor.admin?120:30);
        return send(res,action==='mtouchStart'?await mtouch.start(actor,data,board):await mtouch.verify(actor,data,board,members));
      }
      if (['caseUpload','caseSave','caseDelete'].includes(action)) {
        if (!actor.admin || !actor.operator) reject('운영자 로그인이 필요합니다.',403);
        await members.rate('portfolio:'+actor.id,300);
        return send(res,await new Portfolio(config,redis).write(actor,data));
      }
      if (action === 'bankSetup') return send(res,await new Bank(config,redis).setup(actor,data),201);
      if (action === 'pricingSetup') return send(res,await new Pricing(config,redis).setup(actor,data),201);
      if (action === 'operatorPassword') return session(res,await members.operatorPassword(req,actor,data));
      if (action === 'seen') return send(res,await board.seen(actor,data));
      if (action === 'withdraw') return session(res,await members.withdraw(req,actor,data,board.index(actor.id)));
      if (action === 'upload') {
        keys(data,['action','kind','key','name','size','index','data'],'첨부파일');
        await members.rate('upload:'+actor.id,120);
        return send(res,await files.upload(actor.id,data));
      }
      if (action === 'create') {
        await members.rate('create:'+actor.id,20);
        const {id,mailKey} = await board.create(actor,data);
        if (mailKey) await deliver(config,redis,dependencies,mailKey);
        return send(res,{id},201);
      }
      if (['reply','review','delete','order','confirmOrder','startProduction','confirmPayment','reportTransfer',
        'shipOrder','completeOrder','confirmAndStart'].includes(action)) {
        await members.rate('update:'+actor.id,actor.admin ? 300 : 60);
        if (action==='order' && data.payment==='card' && data.card?.method==='mtouch') await mtouch.required();
        if (action === 'order' && data.payment === 'transfer' && !await new Bank(config,redis).read()) {
          reject('계좌이체를 준비 중입니다. 담당자에게 문의해 주세요.',503);
        }
        const {ok,mailKey} = await board.update(actor,data);
        if (['order','reportTransfer'].includes(action) && mailKey) await deliver(config,redis,dependencies,mailKey);
        if (action === 'reply' && actor.admin) {
          const mail = await deliver(config,redis,dependencies,mailKey);
          return send(res,{ok,mail});
        }
        return send(res,{ok});
      }
      reject('지원하지 않는 요청입니다.');
    } catch (error) {
      if (error instanceof HubError) return send(res,{message:error.message},error.status);
      return send(res,{message:'처리 중 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.'},500);
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
