'use strict';

const crypto = require('node:crypto');
const scrypt = require('node:util').promisify(crypto.scrypt);
const Security = require('../project-hub/security');
const {RATE_SCRIPT} = require('../project-hub/store');
const {HubError, keys} = require('../project-hub/validation');

const COOKIE = '__Host-reduct_quotes';
const OPERATOR_COOKIE = '__Host-reduct_quote_operator';
const MAX_AGE = 12 * 60 * 60;
const staff = {id: 'staff', admin: true, email: 'contact@reduct.co.kr', name: '리덕트 담당자', company: '주식회사 리덕트'};

function hmac(key, value) {
  return crypto.createHmac('sha256', key).update(value).digest();
}

// The customer login, records and files use their own namespace and key material.
// No customer-issued cookie can be presented to Project Hub as a staff session.
function boardConfig(hub) {
  const namespace = hub.namespace + ':quotes:v1';
  return {
    ...hub, namespace,
    key: hmac(hub.key, namespace + ':data'),
    secret: hmac(hub.secret, namespace + ':sessions')
  };
}

function publicMember(actor) {
  if (!actor) return null;
  const {admin, name, email, company} = actor;
  return {admin, name, email, company, ...(admin && actor.operator ? {operator:true} : {})};
}

function reject(message, status = 400) {
  throw new HubError('member_error', message, status);
}

function text(value, max, optional = false) {
  if (optional && value === undefined) return '';
  if (typeof value !== 'string' || (!optional && !value.trim()) || value.length > max || /[\x00-\x1f\x7f]/.test(value)) {
    reject('회원 정보를 확인해 주세요.');
  }
  return value.trim();
}

function cookie(token, name=COOKIE) {
  return `${name}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${token ? MAX_AGE : 0}`;
}

async function passwordKey(password, salt) {
  if (typeof password !== 'string' || password.length < 10 || password.length > 128 || !password.trim()) {
    reject('비밀번호는 10자 이상 128자 이하로 입력해 주세요.');
  }
  return scrypt(password, Buffer.from(salt, 'base64url'), 32, {N:32768, r:8, p:3, maxmem:64 * 1024 * 1024});
}

function operatorRecord(raw,config) {
  if (raw === null) return null;
  const account = Security.decrypt(raw,config.key);
  if (account?.username !== 'reduct-admin' || !/^[\w-]{22}$/.test(account.salt) ||
      !/^[\w-]{43}$/.test(account.hash) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(account.version)) {
    reject('담당자 계정 정보를 확인할 수 없습니다.',503);
  }
  return account;
}

// An operator token is separate from the customer and Project Hub sessions.
// Compare the encrypted account again after scrypt so that an in-flight login
// cannot issue a usable token for a password that was just replaced.
const OPERATOR_LOGIN = `
if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end
redis.call('SET',KEYS[2],ARGV[2],'EX',ARGV[3])
for i=3,#KEYS do redis.call('DEL',KEYS[i]) end
return 1`;
const OPERATOR_CHANGE = `
if redis.call('GET',KEYS[1])~=ARGV[1] or redis.call('GET',KEYS[2])~=ARGV[2] then return 0 end
redis.call('SET',KEYS[1],ARGV[3])
redis.call('SET',KEYS[3],ARGV[4],'EX',ARGV[5])
redis.call('DEL',KEYS[2])
return 1`;

// A random account ID prevents a newly registered email address from inheriting
// any previous sessions. Only the hashed email index and account ID are stored
// in the expiring session, never the cookie token itself.
const SESSION = `
local session=redis.call('GET',KEYS[1])
if not session then return nil end
local field,id=string.match(session,'^([^:]+):([^:]+)$')
if not field then return nil end
local account=redis.call('HGET',KEYS[2],field)
if not account then return nil end
return {field,id,account}`;
const WITHDRAW = `
if redis.call('HGET',KEYS[1],ARGV[1])~=ARGV[2] then return 0 end
if redis.call('ZCARD',KEYS[2])>0 then return -1 end
redis.call('HDEL',KEYS[1],ARGV[1])
redis.call('DEL',KEYS[3])
return 1`;

class Members {
  constructor(hub, config, redis) {
    this.hub = hub;
    this.config = config;
    this.redis = redis;
    this.accounts = config.namespace + ':accounts';
    this.operatorAccount = config.namespace + ':operator';
  }

  sessionKey(token) {
    return this.config.namespace + ':session:' + hmac(this.config.secret, token).toString('hex');
  }

  operatorKey(token) {
    return this.config.namespace + ':operator-session:' + hmac(this.config.secret,'operator:'+token).toString('hex');
  }

  currentKey(req, name=COOKIE) {
    const entry = String(req.headers.cookie || '').split(';').map(v=>v.trim()).find(v=>v.startsWith(name + '='));
    const token = entry && entry.slice(name.length + 1);
    if (!token || !/^[\w-]{43}$/.test(token)) return null;
    return name === OPERATOR_COOKIE ? this.operatorKey(token) : this.sessionKey(token);
  }

  async currentOperator(req) {
    const key = this.currentKey(req,OPERATOR_COOKIE);
    if (!key) return null;
    const [version,raw] = await this.redis.command('MGET',key,this.operatorAccount);
    if (!version || !raw) return null;
    const account = operatorRecord(raw,this.config);
    if (account.version !== version) return null;
    return {...staff,operator:true,operatorVersion:version};
  }

  async current(req) {
    const operator = await this.currentOperator(req);
    if (operator) return operator;
    if (Security.authenticated(req, this.hub)) return staff;
    const key = this.currentKey(req);
    if (!key) return null;
    const row = await this.redis.command('EVAL', SESSION, 2, key, this.accounts);
    if (!row) return null;
    const [field,id,raw] = row;
    const account = Security.decrypt(raw, this.config.key);
    if (account.id !== id) return null;
    return {...account, admin:false, field, raw};
  }

  async rate(label, max, seconds=900) {
    const key = this.config.namespace + ':limit:' + label;
    const n = await this.redis.command('EVAL', RATE_SCRIPT, 1, key, seconds);
    if (!Number.isSafeInteger(n) || n < 1) reject('요청을 확인할 수 없습니다.', 503);
    if (n > max) reject('요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',429);
  }

  async signIn(req, data) {
    if (Security.authenticated(req, this.hub) || await this.currentOperator(req)) reject('담당자 계정에서 로그아웃한 후 이용해 주세요.',409);
    const signup = data.action === 'signup';
    keys(data, signup ? ['action','name','email','password','company','agree'] : ['action','email','password'], '회원');
    const email = text(data.email,254).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) reject('이메일 주소를 확인해 주세요.');
    const field = hmac(this.config.key, 'email:' + email).toString('hex');
    const ip = Security.rateIdentity(req, this.config);
    await this.rate(data.action + ':' + ip, signup ? 6 : 18);
    let account;
    if (signup) {
      if (data.agree !== true) reject('개인정보 수집 및 이용에 동의해 주세요.');
      const name = text(data.name,50);
      const company = text(data.company,100,true);
      const salt = crypto.randomBytes(16).toString('base64url');
      const hash = (await passwordKey(data.password, salt)).toString('base64url');
      account = {id:crypto.randomUUID(), name, email, company, salt, hash, created:Date.now()};
      const saved = await this.redis.command('HSETNX', this.accounts, field, Security.encrypt(account,this.config.key));
      if (saved !== 1) reject('이미 가입된 이메일입니다. 로그인해 주세요.',409);
    } else {
      await this.rate('email:' + field,12);
      const raw = await this.redis.command('HGET', this.accounts, field);
      account = raw ? Security.decrypt(raw,this.config.key) : null;
      const candidate = await passwordKey(data.password, account?.salt || crypto.randomBytes(16).toString('base64url'));
      if (!account || account.email !== email || !crypto.timingSafeEqual(candidate, Buffer.from(account.hash,'base64url'))) {
        reject('이메일 또는 비밀번호가 일치하지 않습니다.',401);
      }
    }
    const token = crypto.randomBytes(32).toString('base64url');
    const old = this.currentKey(req);
    if (old) await this.redis.command('DEL', old);
    await this.redis.command('SET', this.sessionKey(token), field + ':' + account.id, 'EX', MAX_AGE);
    return {member:publicMember({...account,admin:false}),cookies:[cookie(token)]};
  }

  async operatorLogin(req,data) {
    keys(data,['action','username','password'],'담당자 로그인');
    await this.rate('operator-login:'+Security.rateIdentity(req,this.config),10);
    const raw = await this.redis.command('GET',this.operatorAccount);
    const account = operatorRecord(raw,this.config);
    const candidate = await passwordKey(data.password,account?.salt || crypto.randomBytes(16).toString('base64url'));
    if (!account || !crypto.timingSafeEqual(candidate,Buffer.from(account.hash,'base64url')) ||
        data.username !== account.username) {
      reject('담당자 아이디 또는 비밀번호가 일치하지 않습니다.',401);
    }
    const token = crypto.randomBytes(32).toString('base64url');
    const customerKey = this.currentKey(req);
    const old = [this.currentKey(req,OPERATOR_COOKIE),customerKey].filter(Boolean);
    const saved = await this.redis.command('EVAL',OPERATOR_LOGIN,2+old.length,this.operatorAccount,
      this.operatorKey(token),...old,raw,account.version,MAX_AGE);
    if (saved !== 1) reject('계정이 변경되었습니다. 다시 로그인해 주세요.',401);
    const cookies = [cookie(token,OPERATOR_COOKIE)];
    if (customerKey) cookies.push(cookie(''));
    return {member:publicMember({...staff,operator:true}),cookies};
  }

  async paymentAuth(req,actor,password) {
    if (!actor?.admin || !actor.operator) reject('운영자 로그인이 필요합니다.',403);
    const key = this.currentKey(req,OPERATOR_COOKIE);
    if (!key) reject('다시 로그인해 주세요.',401);
    await this.rate('payment-auth',8);
    const raw = await this.redis.command('GET',this.operatorAccount);
    const account = operatorRecord(raw,this.config);
    if (!account || account.version !== actor.operatorVersion) reject('다시 로그인해 주세요.',401);
    const candidate = await passwordKey(password,account.salt);
    if (!crypto.timingSafeEqual(candidate,Buffer.from(account.hash,'base64url'))) {
      reject('현재 비밀번호가 일치하지 않습니다.',403);
    }
    return {key,raw};
  }

  async operatorPassword(req,actor,data) {
    if (!actor?.admin || !actor.operator) reject('견적 담당자 계정으로 로그인해 주세요.',403);
    keys(data,['action','currentPassword','newPassword'],'담당자 비밀번호 변경');
    const oldKey = this.currentKey(req,OPERATOR_COOKIE);
    if (!oldKey) reject('로그인 상태를 다시 확인해 주세요.',401);
    await this.rate('operator-change',8);
    const raw = await this.redis.command('GET',this.operatorAccount);
    const account = operatorRecord(raw,this.config);
    if (!account || account.version !== actor.operatorVersion) reject('다시 로그인해 주세요.',401);
    const candidate = await passwordKey(data.currentPassword,account.salt);
    if (!crypto.timingSafeEqual(candidate,Buffer.from(account.hash,'base64url'))) reject('현재 비밀번호가 일치하지 않습니다.',403);
    if (data.currentPassword === data.newPassword) reject('현재 비밀번호와 다른 비밀번호를 입력해 주세요.');
    const salt = crypto.randomBytes(16).toString('base64url');
    const hash = (await passwordKey(data.newPassword,salt)).toString('base64url');
    const version = crypto.randomUUID();
    const next = Security.encrypt({username:account.username,salt,hash,version},this.config.key);
    const token = crypto.randomBytes(32).toString('base64url');
    const changed = await this.redis.command('EVAL',OPERATOR_CHANGE,3,this.operatorAccount,oldKey,
      this.operatorKey(token),raw,account.version,next,version,MAX_AGE);
    if (changed !== 1) reject('로그인 상태가 변경되었습니다. 다시 로그인해 주세요.',401);
    return {member:publicMember(actor),cookies:[cookie(token,OPERATOR_COOKIE)]};
  }

  async logout(req) {
    const operator = this.currentKey(req,OPERATOR_COOKIE);
    const sessions = [this.currentKey(req),operator].filter(Boolean);
    if (sessions.length) await this.redis.command('DEL',...sessions);
    const cookies = [cookie('')];
    if (operator) cookies.unshift(cookie('',OPERATOR_COOKIE));
    if (Security.authenticated(req,this.hub)) cookies.push(Security.sessionCookie('',true));
    return {member:null, cookies};
  }

  async withdraw(req, actor, data, mineIndex) {
    if (actor.admin) reject('담당자는 회원 탈퇴를 할 수 없습니다.',403);
    keys(data,['action','password'],'탈퇴');
    await this.rate('withdraw:' + actor.id, 8);
    const candidate = await passwordKey(data.password,actor.salt);
    if (!crypto.timingSafeEqual(candidate,Buffer.from(actor.hash,'base64url'))) reject('비밀번호가 일치하지 않습니다.',403);
    const result = await this.redis.command('EVAL',WITHDRAW,3,this.accounts,mineIndex,this.currentKey(req),actor.field,actor.raw);
    if (result === -1) reject('내 견적에서 작성한 글을 모두 삭제한 후 탈퇴해 주세요.',409);
    if (result !== 1) reject('로그인 상태를 다시 확인해 주세요.',401);
    return {member:null,cookies:[cookie('')]};
  }
}

module.exports = {boardConfig,publicMember,Members};
