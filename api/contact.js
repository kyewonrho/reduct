'use strict';

const Security = require('../lib/project-hub/security');
const {Redis,RATE_SCRIPT} = require('../lib/project-hub/store');
const {HubError} = require('../lib/project-hub/validation');
const {boardConfig} = require('../lib/quotes/members');
const {Contacts} = require('../lib/quotes/contacts');

const BODY_LIMIT = 20000;
const RATE_WINDOW = 600;

function reply(res,status,value) {
  res.statusCode = status;
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('Cache-Control','private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options','nosniff');
  if (status===429) res.setHeader('Retry-After',String(RATE_WINDOW));
  res.end(JSON.stringify(value));
}

async function readBody(req) {
  if (String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json')
    throw new HubError('invalid_format','JSON 요청만 지원합니다.',415);
  const tooLarge = ()=>{throw new HubError('oversized','문의 내용이 너무 깁니다.',413);};
  if (Number(req.headers['content-length']) > BODY_LIMIT) tooLarge();
  let data = req.body;
  if (data === undefined) {
    const chunks = [];
    let length = 0;
    for await (const chunk of req) {
      length += Buffer.byteLength(chunk);
      if (length > BODY_LIMIT) tooLarge();
      chunks.push(Buffer.from(chunk));
    }
    data = Buffer.concat(chunks);
  }
  if (Buffer.isBuffer(data)) data = data.toString('utf8');
  if (typeof data === 'string') {
    if (Buffer.byteLength(data)>BODY_LIMIT) tooLarge();
    try { data = JSON.parse(data); } catch { data = null; }
  }
  if (!data || typeof data!=='object' || Array.isArray(data))
    throw new HubError('invalid_body','문의 양식을 확인해 주세요.',400);
  if (Buffer.byteLength(JSON.stringify(data))>BODY_LIMIT) tooLarge();
  return data;
}

function createHandler(dependencies={}) {
  return async function handler(req,res) {
    try {
      if (req.method!=='POST') return reply(res,405,{success:false,message:'POST 요청만 지원합니다.'});
      Security.checkOrigin(req);
      const data = await readBody(req);
      const hub = (dependencies.configuration || Security.configuration)();
      const config = boardConfig(hub);
      const redis = dependencies.redis || new Redis(config);
      const rateKey = config.namespace+':limit:contact:'+Security.rateIdentity(req,config);
      const count = await redis.command('EVAL',RATE_SCRIPT,1,rateKey,RATE_WINDOW);
      if (!Number.isSafeInteger(count) || count<1) throw new Error('Invalid rate counter');
      if (count>5) return reply(res,429,{success:false,message:'문의 요청이 많습니다. 10분 후 다시 시도해 주세요.'});
      const {id,key} = await new Contacts(config,redis).save(data);
      // The inbox and pending job already exist. Delivery failures stay in the
      // outbox for staff review and must not cause a duplicate submission.
      try {
        if (dependencies.deliver) await dependencies.deliver(key);
        else {
          const {MailService} = require('../lib/quotes/mail');
          await new MailService(config,redis,dependencies).deliver(key);
        }
      } catch {
        console.warn('REDUCT contact notification pending');
      }
      return reply(res,200,{success:true,reference:id});
    } catch (error) {
      if (error instanceof HubError && error.status<500)
        return reply(res,error.status,{success:false,message:error.message});
      return reply(res,503,{success:false,message:'문의 접수를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.'});
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
