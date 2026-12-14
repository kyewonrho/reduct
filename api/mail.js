'use strict';

const Security = require('../lib/project-hub/security');
const {Redis} = require('../lib/project-hub/store');
const {HubError,keys} = require('../lib/project-hub/validation');
const {boardConfig,Members} = require('../lib/quotes/members');
const {MailService,REASONS} = require('../lib/quotes/mail');

function send(res,status,data) {
  res.statusCode = status;
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('Cache-Control','private, no-store, max-age=0');
  res.setHeader('Vary','Cookie');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
  res.end(JSON.stringify(data));
}

async function read(req) {
  if (String(req.headers['content-type']||'').split(';')[0].trim().toLowerCase()!=='application/json') {
    throw new HubError('format','JSON 요청만 지원합니다.',415);
  }
  const limit = size=>{
    if (size>2048) throw new HubError('size','입력한 내용을 줄여 주세요.',413);
  };
  limit(Number(req.headers['content-length']));
  let data = req.body;
  if (data===undefined) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      limit(size+=chunk.length);
      chunks.push(chunk);
    }
    data = Buffer.concat(chunks);
  }
  if (Buffer.isBuffer(data)) data = data.toString('utf8');
  if (typeof data==='string') {
    limit(Buffer.byteLength(data));
    try { data = JSON.parse(data); } catch { data = null; }
  }
  if (!data || typeof data!=='object' || Array.isArray(data)) throw new HubError('body','입력을 확인해 주세요.',400);
  limit(Buffer.byteLength(JSON.stringify(data)));
  return data;
}

function createHandler(dependencies={}) {
  return async function handler(req,res) {
    try {
      const hub = (dependencies.configuration || Security.configuration)();
      const config = boardConfig(hub);
      const redis = dependencies.redis || new Redis(config);
      const members = new Members(hub,config,redis);
      const actor = await members.current(req);
      if (!actor?.admin) return send(res,401,{message:'담당자 로그인이 필요합니다.'});
      const mail = new MailService(config,redis,dependencies);
      if (req.method==='GET') {
        const page = new URL(req.url,'https://local.invalid').searchParams.get('page') || '1';
        return send(res,200,await mail.status(page));
      }
      if (req.method!=='POST') return send(res,405,{message:'지원하지 않는 요청입니다.'});
      Security.checkOrigin(req);
      const data = await read(req);
      const {action} = data;
      if (['connect','test','disconnect'].includes(action)) {
        keys(data,action==='connect'?['action','email','password']:['action']);
        await members.rate('mail:setup',6,600);
        const message = await mail.setup(action,data.email,data.password);
        return send(res,200,{ok:true,message});
      }
      if (action==='retry') {
        keys(data,['action','key']);
        await members.rate('mail:retry',30,600);
        if (!await mail.box.retry(data.key)) return send(res,409,{message:'이미 처리 중이거나 대기 목록에 없는 알림입니다.'});
        const result = await mail.deliver(data.key);
        if (result.error) return send(res,502,{message:REASONS[result.error]});
        return send(res,200,{ok:true,message:result.status==='sent'?'메일 서버가 알림을 접수했습니다.':'알림 대기 목록을 확인해 주세요.'});
      }
      if (action==='drain') {
        keys(data,['action']);
        // Staff activity drives bounded retries. The first attempt always runs
        // from the submission API, regardless of who is logged in.
        const lock = await redis.command('SET',config.namespace+':mail:poll','1','NX','EX',10);
        const result = lock ? await mail.deliver() : {status:'idle'};
        return send(res,200,{ok:true,status:result.status});
      }
      return send(res,400,{message:'지원하지 않는 요청입니다.'});
    } catch (error) {
      if (error instanceof HubError) return send(res,error.status,{message:error.message});
      return send(res,503,{message:'메일 설정과 발송 상태를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.'});
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
