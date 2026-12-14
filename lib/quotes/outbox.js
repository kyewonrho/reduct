'use strict';

const {randomUUID} = require('node:crypto');
const {HubError,uuid,number} = require('../project-hub/validation');

const LEASE_MS = 60000;
const CONTACT_LIFETIME = 90 * 86400000;
const DELAYS = [60000,300000,1800000,7200000];
const MANUAL = new Set(['not_configured','authentication','invalid_address','rejected','uncertain']);
const AUTO = new Set(['smtp_unavailable','timeout','limit','upstream','storage']);
const CONTACT = /^c-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-([1-9]\d{0,15})$/i;
const QUOTE = /^([qrot])-([1-9]\d{0,15})-([1-9]\d{0,15})$/;
const QUOTE_TYPES = {q:'request',r:'reply',o:'order',t:'transfer'};

function failureCode(value) {
  return MANUAL.has(value) || AUTO.has(value) ? value : 'uncertain';
}

function reference(key) {
  if (typeof key !== 'string' || key.length > 60) return null;
  const quote = QUOTE.exec(key);
  if (quote && Number.isSafeInteger(+quote[2]) && Number.isSafeInteger(+quote[3])) {
    return {key,id:+quote[2],at:+quote[3],type:QUOTE_TYPES[quote[1]]};
  }
  const contact = CONTACT.exec(key);
  if (contact && Number.isSafeInteger(+contact[2])) return {key,id:contact[1],at:+contact[2],type:'contact'};
  return null;
}

// Board.save appends these keys to its existing Redis transaction. Only
// event identifiers, timing, counters, random lease tokens and fixed error
// codes belong here. Resolve recipients and message contents at send time.
const INDEX_NAMES = ['timeline','due','attempts','errors','leases','paused','contacts'];
function outboxKeys(namespace) {
  return INDEX_NAMES.map(name=>namespace+':mail:'+name);
}

const OUTBOX = `
local queueStart=#KEYS-${INDEX_NAMES.length-1}
local timeline,due,attempts,errors,leases=KEYS[queueStart],KEYS[queueStart+1],KEYS[queueStart+2],KEYS[queueStart+3],KEYS[queueStart+4]
local paused,contacts=KEYS[queueStart+5],KEYS[queueStart+6]
local function enqueue(job,at)
  if redis.call('ZADD',timeline,'NX',at,job)==1 then
    redis.call('ZADD',due,at,job)
    if string.sub(job,1,2)=='c-' then redis.call('ZADD',contacts,at,job) end
  end
end
local function forget(job)
  redis.call('ZREM',timeline,job)
  redis.call('ZREM',due,job)
  redis.call('HDEL',attempts,job)
  redis.call('HDEL',errors,job)
  redis.call('HDEL',leases,job)
  redis.call('ZREM',paused,job)
  redis.call('ZREM',contacts,job)
end
local function expired(job,now)
  if string.sub(job,1,2)~='c-' then return false end
  local at=redis.call('ZSCORE',timeline,job)
  if not at or tonumber(at)>now-${CONTACT_LIFETIME} then return false end
  forget(job)
  return true
end
local function sweep(now)
  local jobs=redis.call('ZRANGEBYSCORE',contacts,'-inf',now-${CONTACT_LIFETIME},'LIMIT',0,100)
  for _,job in ipairs(jobs) do forget(job) end
  return #jobs
end`;

const ADD = OUTBOX + `
sweep(tonumber(ARGV[3]))
if tonumber(ARGV[2])>tonumber(ARGV[3])-${CONTACT_LIFETIME} then enqueue(ARGV[1],ARGV[2]) end
return 1`;

// A due score is either the next allowed attempt or the current lease expiry.
// A missing score on a listed event means that a manual retry is required.
const CLAIM = OUTBOX + `
local now=tonumber(ARGV[1])
sweep(now)
local candidates={}
if ARGV[2]~='' then
  local when=redis.call('ZSCORE',due,ARGV[2])
  if when and tonumber(when)<=now then candidates={ARGV[2]} end
else
  candidates=redis.call('ZRANGEBYSCORE',due,'-inf',ARGV[1],'LIMIT',0,10)
end
for _,job in ipairs(candidates) do
  local previous=tonumber(redis.call('HGET',attempts,job) or 0)
  if expired(job,now) then
    -- Removed by expired().
  elseif previous>=tonumber(ARGV[5]) and redis.call('HEXISTS',leases,job)==1 then
    redis.call('HDEL',leases,job)
    redis.call('ZREM',due,job)
    redis.call('HSET',errors,job,'uncertain')
  else
    redis.call('HSET',leases,job,ARGV[3])
    redis.call('ZADD',due,ARGV[4],job)
    return {job,redis.call('HINCRBY',attempts,job,1)}
  end
end
return nil`;

const FINISH = OUTBOX + `
local job=ARGV[1]
if expired(job,tonumber(ARGV[3])) then return 0 end
if redis.call('HGET',leases,job)~=ARGV[2] then return 0 end
if tonumber(redis.call('ZSCORE',due,job) or 0)<=tonumber(ARGV[3]) then return 0 end
if ARGV[4]=='' then
  forget(job)
else
  redis.call('HDEL',leases,job)
  redis.call('HSET',errors,job,ARGV[4])
  if ARGV[4]=='not_configured' or ARGV[4]=='authentication' then
    redis.call('ZADD',paused,ARGV[3],job)
  end
  local attemptsMade=tonumber(redis.call('HGET',attempts,job))
  local delay=ARGV[4+attemptsMade]
  if delay then
    redis.call('ZADD',due,tonumber(ARGV[3])+tonumber(delay),job)
  else
    redis.call('ZREM',due,job)
  end
end
return 1`;

const RETRY = OUTBOX + `
local job=ARGV[1]
if expired(job,tonumber(ARGV[2])) then return 0 end
if not redis.call('ZSCORE',timeline,job) then return 0 end
local when=tonumber(redis.call('ZSCORE',due,job) or 0)
if redis.call('HEXISTS',leases,job)==1 and when>tonumber(ARGV[2]) then return 0 end
redis.call('HDEL',leases,job)
redis.call('HDEL',errors,job)
redis.call('ZREM',paused,job)
redis.call('ZADD',due,ARGV[2],job)
return 1`;

// Only credentials-related holds are resumed after a successful setup. Never
// release unrelated delivery failures or disturb a live worker's lease.
const RESUME = OUTBOX + `
local now=tonumber(ARGV[1])
local jobs=redis.call('ZRANGEBYSCORE',paused,'-inf',ARGV[1],'LIMIT',0,100)
local count=0
for _,job in ipairs(jobs) do
  local code=redis.call('HGET',errors,job)
  redis.call('ZREM',paused,job)
  if (code=='not_configured' or code=='authentication') and not expired(job,now)
    and redis.call('ZSCORE',timeline,job) and not redis.call('ZSCORE',due,job)
    and redis.call('HEXISTS',leases,job)==0 then
    redis.call('HDEL',errors,job)
    redis.call('ZADD',due,ARGV[1],job)
    count=count+1
  end
end
return {count,#jobs}`;

const LIST = OUTBOX + `
if sweep(tonumber(ARGV[1]))==100 then return nil end
local items={}
for _,job in ipairs(redis.call('ZREVRANGE',timeline,0,49)) do
  table.insert(items,{
    job,redis.call('HGET',attempts,job) or '0',redis.call('HGET',errors,job) or '',
    redis.call('ZSCORE',due,job) or '',redis.call('HEXISTS',leases,job)
  })
end
return {redis.call('ZCARD',timeline),items}`;

class Outbox {
  constructor(config,redis) {
    this.keys = outboxKeys(config.namespace);
    this.redis = redis;
  }
  run(script,...args) {
    return this.redis.command('EVAL',script,this.keys.length,...this.keys,...args);
  }
  async addContact(id,at) {
    uuid(id,'문의 번호');
    number(at,'접수 시각',1,Number.MAX_SAFE_INTEGER,false,true);
    const key = 'c-'+id+'-'+at;
    await this.run(ADD,key,at,Date.now());
    return key;
  }
  async claim(key) {
    if (key !== undefined && !reference(key)) return null;
    const now = Date.now();
    const token = randomUUID();
    const result = await this.run(CLAIM,now,key || '',token,now+LEASE_MS,DELAYS.length+1);
    if (!result) return null;
    const job = reference(result[0]);
    if (!job) throw new HubError('invalid_job','발송 기록을 확인할 수 없습니다.',503);
    return {...job,attempt:Number(result[1]),token};
  }
  async finish(job,errorCode=null) {
    if (!reference(job?.key) || !job.token || typeof job.token !== 'string') return false;
    // Never persist a provider response or raw exception message.
    const code = errorCode === null ? '' : failureCode(errorCode);
    const delays = AUTO.has(code) ? DELAYS : [];
    return await this.run(FINISH,job.key,job.token,Date.now(),code,...delays) === 1;
  }
  async list() {
    const now = Date.now();
    let result;
    do { result = await this.run(LIST,now); } while (!result);
    const [count,rows] = result;
    return {count:Number(count),items:rows.map(([key,tries,error,scheduled,held])=>{
      const next = scheduled === '' ? null : Number(scheduled);
      return {...reference(key),attempt:Number(tries),error,next,active:!!Number(held) && next>now};
    })};
  }
  async retry(key) {
    if (!reference(key)) return false;
    return await this.run(RETRY,key,Date.now()) === 1;
  }
  async resume() {
    const now = Date.now();
    let total = 0;
    for (;;) {
      const [count,processed] = await this.run(RESUME,now);
      total += count;
      if (processed < 100) return total;
    }
  }
}
module.exports = {Outbox,outboxKeys,OUTBOX,failureCode};
