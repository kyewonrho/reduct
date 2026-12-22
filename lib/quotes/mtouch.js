'use strict';

// MTouch manual entry 2026-12-08, sections 3.3.2, 3.3.5 and 4.2.
const {createHash,randomBytes} = require('node:crypto');
const {encrypt,decrypt} = require('../project-hub/security');
const {keys,number,HubError} = require('../project-hub/validation');

const provider='https://svcapi.mtouch.com';
const webhookUrl='https://reduct.co.kr/api/mtouch';
const setupScript=[
  "if redis.call('GET',KEYS[1])~=ARGV[1] or redis.call('GET',KEYS[2])~=ARGV[2] then return -1 end",
  "if redis.call('EXISTS',KEYS[3])==1 then return 0 end",
  "redis.call('SET',KEYS[3],ARGV[3])",
  "return 1"
].join('\n');
function fail(message,status=400){throw new HubError('mtouch',message,status);}
function forbidden(){fail('결제 권한이 없습니다.',403);}
function operator(actor){if (!actor?.admin || !actor.operator) forbidden();}
function pending(){fail('승인 내역을 확인하지 못했습니다. 다시 결제하지 말고 승인 결과를 확인해 주세요.',409);}
function track(id){return 'RDT-'+id+'-'+randomBytes(12).toString('hex');}
function ticket(trackId) {
  const match=typeof trackId==='string' && /^RDT-([1-9]\d{0,14})-[a-f0-9]{24}$/.exec(trackId);
  return match ? Number(match[1]) : null;
}
function signature(id,amount,key,secret,requestDatetime) {
  return createHash('sha256').update(id+String(amount)+key+secret+requestDatetime,'utf8').digest('hex');
}
function signed(id,amount,key,licenseKey) {
  const requestDatetime=new Date(Date.now()+9*3600000).toISOString().slice(0,19).replace(/\D/g,'');
  return {requestDatetime,requestHash:signature(id,amount,key,licenseKey,requestDatetime)};
}
function validKeys({publicKey,payKey,licenseKey}) {
  return [publicKey,payKey,licenseKey].every(k=>typeof k==='string'&&/^[!-~]{8,512}$/.test(k)&&
    !/^(pk|sk|lc)_test(?:_|$)/i.test(k)&&!k.includes('*')) &&
    publicKey.startsWith('pk_')&&licenseKey!==publicKey&&licenseKey!==payKey;
}
function amountEquals(v,expected) {return v===expected || v===String(expected);}
function validTrxId(id){return typeof id==='string'&&/^[a-zA-Z0-9_-]{1,13}$/.test(id);}
function approved(data,order,trxId) {
  const s=data?.payStatus;
  return data?.result?.resultCd==='0000' && s?.status==='PAY' && s.trackId===order.trackId &&
    s.trxId===trxId && typeof s.authCd==='string' && /^[0-9a-zA-Z]{1,8}$/.test(s.authCd) &&
    amountEquals(s.payAmount??s.rootAmount,order.amount) &&
    (s.rootAmount===undefined || amountEquals(s.rootAmount,order.amount)) &&
    amountEquals(s.remainAmount,order.amount) && amountEquals(s.cancelAmount,0) && amountEquals(s.cancelCount,0) &&
    (s.refundList==null || (Array.isArray(s.refundList)&&s.refundList.length===0));
}
class MTouch {
  constructor(config,redis,dependencies={}) {
    this.config=config;
    this.redis=redis;
    this.key=config.namespace+':mtouch:settings';
    this.fetch=dependencies.fetch || globalThis.fetch;
  }
  async credentials() {
    const raw=await this.redis.command('GET',this.key);
    const value=raw?decrypt(raw,this.config.key):null;
    if (value && !validKeys(value)) fail('엠터치 연결 설정을 확인해 주세요.',503);
    return value;
  }
  async configured(){return !!await this.credentials();}
  async required(){
    const values=await this.credentials();
    if (!values) fail('엠터치 카드결제 연결을 확인해 주세요.',503);
    return values;
  }
  async call(payKey,status) {
    // Card entry is isolated on the provider origin. No card or refund submissions here.
    try {
      const res=await this.fetch(provider+(status?'/api/status':'/api/echo'),{
        method:status?'POST':'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000),
        headers:{Authorization:payKey,'Content-Type':'application/json',Accept:'application/json'},
        ...(status?{body:JSON.stringify({status})}:{})
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {return null;}
  }
  async setup(req,actor,data,members) {
    operator(actor);
    keys(data,['action','password','publicKey','payKey','licenseKey','agree'],'엠터치 연결');
    const {publicKey,payKey=publicKey,licenseKey}=data;
    const values={publicKey,payKey,licenseKey};
    if (!validKeys(values)||data.agree!==true) fail('엠터치 운영 키와 등록 동의를 확인해 주세요.');
    const {key,raw}=await members.paymentAuth(req,actor,data.password);
    const exists=()=>fail('엠터치가 이미 연결되어 있습니다.',409);
    if (await this.configured()) exists();
    if ((await this.call(payKey))?.result?.resultCd!=='0000') fail('엠터치 PayKey를 확인하지 못했습니다.',503);
    const saved=await this.redis.command('EVAL',setupScript,3,key,members.operatorAccount,this.key,
      actor.operatorVersion,raw,encrypt({...values,created:Date.now()},this.config.key));
    if (saved===-1) fail('다시 로그인해 주세요.',401);
    if (saved!==1) exists();
    return {ok:true};
  }
  async start(actor,data,board) {
    keys(data,['action','id'],'결제창');
    number(data.id,'접수번호',1,Number.MAX_SAFE_INTEGER,false,true);
    if (actor.admin) forbidden();
    const {post}=await board.load(actor,data.id);
    const o=post.order, c=o?.card;
    if (post.state!==3 || o?.payment!=='card' || c?.method!=='mtouch' || o.paidAt || !o.trackId) {
      fail('결제 대기 중인 발주가 없습니다.',409);
    }
    const {publicKey,licenseKey}=await this.required();
    return {checkout:{
      payRoute:'regular',publicKey,trackId:o.trackId,amount:o.amount,webhookUrl,
      product:{name:c.product,qty:1,price:String(o.amount)},
      payerName:c.name,payerEmail:c.email||c.statementEmail,payerTel:c.phone,
      ...signed(o.trackId,o.amount,publicKey,licenseKey)
    }};
  }
  async verify(actor,data,board,members,notification=null) {
    keys(data,['action','id','trxId'],'승인 조회');
    const {id,trxId}=data;
    number(id,'접수번호',1,Number.MAX_SAFE_INTEGER,false,true);
    if (!validTrxId(trxId)) fail('엠터치 거래번호를 확인해 주세요.');
    if (actor.admin&&!actor.operator&&!notification) forbidden();
    const {post}=await board.load(actor,id);
    const o=post.order;
    if (o?.card?.method!=='mtouch'||!o.trackId||ticket(o.trackId)!==id) pending();
    if (notification && (notification.trackId!==o.trackId||!amountEquals(notification.amount,o.amount))) pending();
    if (o.paidAt) {
      if (o.trxId!==trxId||!o.productionAt) pending();
      return {ok:true};
    }
    if (post.state!==3 || o.productionAt) pending();
    await members.rate('mtouch-status:'+id,12,600);
    const {payKey,licenseKey}=await this.required();
    const status={trxId,amount:o.amount,...signed(trxId,o.amount,payKey,licenseKey)};
    const response=await this.call(payKey,status);
    if (!approved(response,o,trxId)) pending();
    // Persist only the validated transaction reference and timestamps.
    return board.recordApproval(actor,id,o.trackId,o.amount,trxId);
  }
}
module.exports={MTouch,operator,track,ticket,signature,approved};
