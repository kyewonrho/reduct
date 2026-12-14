'use strict';

const {createHmac} = require('node:crypto');
const nodemailer = require('nodemailer');
const {encrypt,decrypt} = require('../project-hub/security');
const {RATE_SCRIPT} = require('../project-hub/store');
const {HubError} = require('../project-hub/validation');
const {Contacts} = require('./contacts');
const {Outbox} = require('./outbox');

const STAFF = 'contact@reduct.co.kr';
const BOARD = 'https://www.reduct.co.kr/quotes';
const REASONS = {
  not_configured:'발송 계정을 연결해 주세요.',
  authentication:'하이웍스 계정과 메일 전용 비밀번호, 외부 메일 사용 설정을 확인해 주세요.',
  invalid_address:'수신 이메일 주소를 확인해 주세요.',
  rejected:'메일 서버에서 발송을 거절했습니다. 발신 계정과 수신 주소를 확인해 주세요.',
  uncertain:'서버에서 발송 결과를 확인하지 못했습니다. 받은편지함을 확인한 후 재시도해 주세요.',
  limit:'메일 서버의 발송 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.',
  smtp_unavailable:'하이웍스 메일 서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.',
  timeout:'메일 서버 연결 시간이 초과됐습니다. 잠시 후 다시 시도해 주세요.',
  upstream:'메일 서버에서 일시적으로 발송을 처리하지 못했습니다.',
  storage:'저장된 발송 정보를 확인할 수 없습니다.'
};

function validAddress(s) {
  return typeof s==='string' && s.length<=254 && !/[\r\n]/.test(s) &&
    /^[a-z0-9_+%'-]+(?:\.[a-z0-9_+%'-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(s);
}

function validSender(user,pass) {
  return validAddress(user) && user.toLowerCase().endsWith('@reduct.co.kr') &&
    typeof pass==='string' && pass.trim().length>0 && pass.length<=256 && !/[\x00-\x1f\x7f]/.test(pass);
}

function providerError(error) {
  const n = Number(error?.responseCode);
  if (error?.code==='EAUTH' || n===535 || n===530) return 'authentication';
  if (n===452 || /quota|daily limit|rate limit|too many messages|발송 한도/i.test(error?.response || '')) return 'limit';
  if (n>=500 && n<600) return 'rejected';
  if (n>=400 && n<500) return 'upstream';
  if (error?.code==='EDNS' || error?.code==='ECONNECTION' || error?.command==='CONN') {
    return error.code==='ETIMEDOUT'?'timeout':'smtp_unavailable';
  }
  // A dropped connection after DATA can mean the provider already accepted it.
  return 'uncertain';
}

class MailService {
  constructor(config,redis,dependencies={}) {
    this.config = config;
    this.redis = redis;
    this.env = dependencies.env || process.env;
    this.transport = dependencies.transport || (options=>nodemailer.createTransport(options));
    this.box = new Outbox(config,redis);
    this.contacts = new Contacts(config,redis);
    this.prefix = config.namespace+':mail:';
    this.settings = this.prefix+'sender';
    this.key = createHmac('sha256',config.key).update(this.settings).digest();
  }
  dayKey() {
    return this.prefix+'accepted:'+new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  }
  async sender() {
    const {REDUCT_SMTP_USER:user,REDUCT_SMTP_PASS:pass} = this.env;
    if (user || pass) return {source:'environment',user,pass};
    const raw = await this.redis.command('GET',this.settings);
    return raw?{...decrypt(raw,this.key),source:'stored'}:{source:'none'};
  }
  async status(page) {
    const [account,count,pending,contacts] = await Promise.all([
      this.sender(),this.redis.command('GET',this.dayKey()),this.box.list(),this.contacts.list(page)
    ]);
    return {configured:validSender(account.user,account.pass),source:account.source,
      user:validAddress(account.user)?account.user:'',sentToday:Number(count||0),pending,contacts};
  }
  async notification(job) {
    // Resolve every address and link from the committed event. Member content,
    // drawings, prices and contact details never enter a notification.
    if (job.type==='contact') {
      const contact = await this.contacts.get(job.id);
      if (!contact || contact.at!==job.at) return null;
      const label = contact.kind==='diagnosis'?'원가 최적화 진단 요청':'홈페이지 문의';
      return {to:STAFF,subject:'[리덕트] '+label+(contact.kind==='diagnosis'?'이':'가')+' 접수되었습니다.',
        text:label+' 내용을 담당자 화면에서 확인해 주세요.\n\n'+BOARD+'#mail'};
    }
    const raw = await this.redis.command('GET',this.config.namespace+':post:'+job.id);
    if (!raw) return null;
    const post = decrypt(raw,this.config.key);
    if (post.id!==job.id || post.owner==='staff') return null;
    if (job.type==='request' && post.created===job.at) {
      return {to:STAFF,subject:'[리덕트] 새 견적 요청이 접수되었습니다.',
        text:'견적 요청 '+job.id+'번이 접수되었습니다. 담당자 로그인 후 내용을 확인해 주세요.\n\n'+BOARD+'#staff/'+job.id};
    }
    if (job.type==='order' && post.order?.created===job.at) {
      return {to:STAFF,subject:'[리덕트] 새 발주가 접수되었습니다.',
        text:'견적 요청 '+job.id+'번에 대한 발주가 접수되었습니다. 담당자 로그인 후 내용을 확인해 주세요.\n\n'+BOARD+'#staff/'+job.id};
    }
    if (job.type==='transfer' && post.order?.payment==='transfer' &&
        post.order.reportedAt===job.at && !post.order.paidAt) {
      return {to:STAFF,subject:'[리덕트] 이체 완료 알림',
        text:'견적 요청 '+job.id+'번의 의뢰인이 이체 완료를 알렸습니다. 실제 입금 여부를 확인해 주세요.\n\n'+BOARD+'#staff/'+job.id};
    }
    if (job.type==='reply' && post.replies.some(reply=>reply.reviewer===true && reply.created===job.at)) {
      if (post.language==='en') {
        return {to:post.details.email,subject:'[REDUCT] New reply to your quote request',
          text:'You have a new reply to your quote request.\nSign in with your registered email address to read it.\n\n'+
            BOARD+'?lang=en#view/'+job.id+'/new\n\nIf you did not make this request, please contact '+STAFF+'.'};
      }
      if (post.language==='ja') {
        return {to:post.details.email,subject:'[REDUCT] 見積依頼に返信が届きました',
          text:'見積依頼に新しい返信が届きました。\nご登録のメールアドレスでログインして、返信をご確認ください。\n\n'+
            BOARD+'?lang=ja#view/'+job.id+'/new\n\nお心当たりがない場合は、'+STAFF+'までご連絡ください。'};
      }
      return {to:post.details.email,subject:'[리덕트] 견적 요청에 답변이 등록되었습니다.',
        text:'요청하신 견적에 답변이 등록되었습니다.\n가입하신 이메일로 로그인해 답변을 확인해 주세요.\n\n'+
          BOARD+'#view/'+job.id+'/new\n\n직접 요청하지 않으셨다면 '+STAFF+'로 알려 주세요.'};
    }
    return null;
  }
  async send(account,message,job) {
    if (!validSender(account.user,account.pass)) return 'not_configured';
    if (!validAddress(message.to)) return 'invalid_address';
    let client;
    try {
      client = this.transport({
        host:'smtps.hiworks.com',port:465,secure:true,tls:{minVersion:'TLSv1.2',rejectUnauthorized:true},
        auth:{user:account.user,pass:account.pass},
        dnsTimeout:3500,connectionTimeout:5000,greetingTimeout:5000,socketTimeout:8500,
        disableFileAccess:true,disableUrlAccess:true,logger:false,debug:false
      });
      const info = await client.sendMail({
        from:{name:'리덕트',address:account.user},replyTo:STAFF,
        to:{address:message.to},subject:message.subject,text:message.text,
        ...(job?{messageId:'<'+createHmac('sha256',this.key).update(job.key).digest('hex')+'@reduct.co.kr>'}:{})
      });
      if (!info?.accepted?.some(address=>String(address).toLowerCase()===message.to.toLowerCase())) return 'rejected';
    } catch (err) {
      return providerError(err);
    } finally {
      client?.close?.();
    }
    // Keep metrics failures independent of the mail submission result.
    await this.redis.command('EVAL',RATE_SCRIPT,1,this.dayKey(),172800).catch(()=>{});
    return null;
  }
  async setup(action,email,password) {
    const existing = await this.sender();
    if (existing.source==='environment' && action!=='test') {
      throw new HubError('managed','발송 계정이 서버 환경 변수로 설정되어 있습니다.',409);
    }
    if (action==='disconnect') {
      await this.redis.command('DEL',this.settings);
      return '저장된 발송 계정 연결을 해제했습니다.';
    }
    const account = action==='connect'?{user:email,pass:password}:existing;
    if (!validSender(account.user,account.pass)) {
      throw new HubError('sender','리덕트 도메인의 하이웍스 메일 주소와 메일 전용 비밀번호를 확인해 주세요.',400);
    }
    const code = await this.send(account,{to:STAFF,subject:'[리덕트 발송 테스트] 홈페이지 메일 알림',
      text:'리덕트 홈페이지의 견적 및 문의 알림을 위한 발송 테스트입니다.\n\n'+BOARD+'#mail'});
    if (code) throw new HubError(code,REASONS[code],502);
    if (action==='connect') {
      await this.redis.command('SET',this.settings,encrypt(account,this.key));
    }
    const resumed = await this.box.resume();
    return '하이웍스가 contact@reduct.co.kr로 보낼 테스트 메일을 접수했습니다. 받은편지함을 확인해 주세요.'+
      (resumed?' 발송 대기 '+resumed+'건을 다시 처리합니다.':'');
  }
  async deliver(key) {
    let job;
    try {
      job = await this.box.claim(key);
      if (!job) return {status:'idle'};
      const message = await this.notification(job);
      const error = message ? await this.send(await this.sender(),message,job) : null;
      await this.box.finish(job,error);
      if (error) return {status:'pending',error};
      return {status:message?'sent':'skipped'};
    } catch {
      if (job) await this.box.finish(job,'uncertain').catch(()=>{});
      return {status:'pending',error:job?'uncertain':'storage'};
    }
  }
}

module.exports = {MailService,REASONS,providerError,validAddress};
