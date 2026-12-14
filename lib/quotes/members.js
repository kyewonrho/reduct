'use strict';

const crypto = require('node:crypto');
const scrypt = require('node:util').promisify(crypto.scrypt);
const Security = require('../project-hub/security');
const {RATE_SCRIPT} = require('../project-hub/store');
const {HubError, keys} = require('../project-hub/validation');

const COOKIE = '__Host-reduct_quotes';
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
  return {admin, name, email, company};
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

function cookie(token) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${token ? MAX_AGE : 0}`;
}

async function passwordKey(password, salt) {
  if (typeof password !== 'string' || password.length < 10 || password.length > 128 || !password.trim()) {
    reject('비밀번호는 10자 이상 128자 이하로 입력해 주세요.');
  }
  return scrypt(password, Buffer.from(salt, 'base64url'), 32, {N:32768, r:8, p:3, maxmem:64 * 1024 * 1024});
}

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
  }

  sessionKey(token) {
    return this.config.namespace + ':session:' + hmac(this.config.secret, token).toString('hex');
  }

  currentKey(req) {
    const entry = String(req.headers.cookie || '').split(';').map(v=>v.trim()).find(v=>v.startsWith(COOKIE + '='));
    const token = entry && entry.slice(COOKIE.length + 1);
    return token && /^[\w-]{43}$/.test(token) ? this.sessionKey(token) : null;
  }

  async current(req) {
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
    if (Security.authenticated(req, this.hub)) reject('담당자 계정에서 로그아웃한 후 이용해 주세요.',409);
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

  async logout(req) {
    const key = this.currentKey(req);
    if (key) await this.redis.command('DEL',key);
    const cookies = [cookie('')];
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
