'use strict';

const {randomUUID} = require('node:crypto');
const {HubError,keys,number,uuid} = require('../project-hub/validation');
const defaults = require('./cases.json');

const seeds = new Map(defaults.map(project=>[project.id,project]));
const kinds = new Map([
  ['CNC 가공','cnc'],['금형','mold'],['3D 프린팅','print'],['PCB','pcb'],['설계·제작','']
]);
const MAX_PROJECTS = 100; // Additional to the bundled cases.
const MAX_STORAGE = 64*1024*1024; // Published base64 bytes.
const MAX_PENDING = 24;
const TTL = 3600;
const IMAGE_LIMIT = 860*1024;
const THUMB_LIMIT = 120*1024;

function fail(message,status=400) {
  throw new HubError('portfolio',message,status);
}

function photo(value,limit) {
  const invalid = ()=>fail('용량과 형식에 맞는 JPEG 또는 WebP 사진을 첨부해 주세요.');
  if (typeof value !== 'string' || value.length > Math.ceil(limit/3)*4) invalid();
  const data = Buffer.from(value,'base64');
  if (data.length < 28 || data.length > limit || data.toString('base64') !== value) invalid();
  if (data.readUIntBE(0,3) === 0xffd8ff && data.readUInt16BE(data.length-2) === 0xffd9 &&
      data.includes(Buffer.from([0xff,0xda]))) {
    return {data,type:'image/jpeg'};
  }
  if (data.toString('latin1',0,4) === 'RIFF' && data.readUInt32LE(4) === data.length-8 &&
      data.toString('latin1',8,12) === 'WEBP' && ['VP8 ','VP8L','VP8X'].includes(data.toString('latin1',12,16)) &&
      data.readUInt32LE(16) > 0 && data.readUInt32LE(16) <= data.length-20) {
    return {data,type:'image/webp'};
  }
  invalid();
}

function project(data,id,previous) {
  const {title,body='',category,photos} = data;
  if (typeof title !== 'string' || !title.trim() || title.length>100 || /[\x00-\x1f\x7f]/.test(title)) {
    fail('제목을 100자 이내로 입력해 주세요.');
  }
  if (typeof body !== 'string' || body.length>3000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body)) {
    fail('내용을 3,000자 이내로 입력해 주세요.');
  }
  if (!kinds.has(category)) fail('제작 분야를 선택해 주세요.');
  if (!Array.isArray(photos) || !photos.length || photos.length>12 || new Set(photos).size!==photos.length) {
    fail('사진을 중복 없이 1~12개 첨부해 주세요.');
  }
  // A static asset can only be retained on its own case. All additions must
  // be newly staged portfolio images, checked again inside the transaction.
  for (const key of photos) if (!previous?.photos.includes(key)) uuid(key,'사진 ID');
  return {id,title:title.trim(),body:body.trim(),category,kind:kinds.get(category),photos,
    version:(previous?.version ?? 0)+1};
}

// Each temporary hash expires independently. A bounded sorted set prevents
// abandoned drafts from allocating an unlimited number of image keys.
const STAGE = `
local pending, file = KEYS[1], KEYS[2]
local now, ttl = tonumber(ARGV[1]), tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE',pending,'-inf',now)
if redis.call('ZCARD',pending) >= tonumber(ARGV[3]) then return -1 end
if redis.call('EXISTS',file) == 1 then return 0 end
redis.call('HSET',file,'image',ARGV[4],'thumb',ARGV[5])
redis.call('EXPIRE',file,ttl)
redis.call('ZADD',pending,now+ttl,file)
redis.call('EXPIRE',pending,ttl+60)
return 1`;

// KEYS[5..] are the new image keys followed by retired image keys. Compare
// the exact previous case and check all reservations before the first write.
const SAVE = `
local projects, order, pending, usage = KEYS[1], KEYS[2], KEYS[3], KEYS[4]
local id, before, after, op = ARGV[1], ARGV[2], ARGV[3], ARGV[4]
local lastNew = 4 + tonumber(ARGV[5])
if (redis.call('HGET',projects,id) or '') ~= before then return 0 end
if op == 'create' and redis.call('LLEN',order) >= tonumber(ARGV[6]) then return -2 end
local bytes = tonumber(redis.call('GET',usage) or 0)
for i=5,#KEYS do
  local file = KEYS[i]
  local size = redis.call('HSTRLEN',file,'image') + redis.call('HSTRLEN',file,'thumb')
  if i <= lastNew then
    if not redis.call('ZSCORE',pending,file) or redis.call('HEXISTS',file,'owner') == 1
       or redis.call('HLEN',file) ~= 2 then return -1 end
    bytes = bytes + size
  else
    if redis.call('HGET',file,'owner') ~= id then return -1 end
    bytes = bytes - size
  end
end
if bytes > tonumber(ARGV[7]) then return -2 end
for i=5,lastNew do
  redis.call('ZREM',pending,KEYS[i])
  redis.call('HSET',KEYS[i],'owner',id)
  redis.call('PERSIST',KEYS[i])
end
for i=lastNew+1,#KEYS do redis.call('DEL',KEYS[i]) end
if #KEYS > 4 then redis.call('SET',usage,bytes) end
if op == 'create' then redis.call('LPUSH',order,id) end
if after == '' then
  redis.call('HDEL',projects,id)
  redis.call('LREM',order,1,id)
else
  redis.call('HSET',projects,id,after)
end
return 1`;

// Only seed overrides, seed tombstones ("null") and up to MAX_PROJECTS
// additional records can be present. Original seed order stays stable.
const LIST = `
return {redis.call('LRANGE',KEYS[1],0,tonumber(ARGV[1])-1),redis.call('HGETALL',KEYS[2])}`;
const READ = `
if redis.call('HEXISTS',KEYS[1],'owner') == 0 then return false end
return redis.call('HGET',KEYS[1],ARGV[1])`;

class Portfolio {
  constructor(config,redis) {
    this.redis = redis;
    this.prefix = config.namespace+':portfolio:';
    this.projects = this.prefix+'projects';
    this.order = this.prefix+'order';
    this.pending = this.prefix+'pending';
    this.usage = this.prefix+'usage';
  }
  #file(key) {
    uuid(key,'사진 ID');
    return this.prefix+'photo:'+key;
  }
  async list() {
    const [order,entries] = await this.redis.command('EVAL',LIST,2,this.order,this.projects,MAX_PROJECTS);
    const records = new Map();
    for (let i=0;i<entries.length;i+=2) records.set(entries[i],JSON.parse(entries[i+1]));
    const projects = order.map(id=>records.get(id));
    for (const seed of defaults) {
      const item = records.has(seed.id) ? records.get(seed.id) : structuredClone(seed);
      if (item) projects.push(item);
    }
    return {projects};
  }
  async image(key,thumb=false) {
    const raw = await this.redis.command('EVAL',READ,1,this.#file(key),thumb?'thumb':'image');
    if (!raw) fail('사진을 찾을 수 없습니다.',404);
    return photo(raw,thumb?THUMB_LIMIT:IMAGE_LIMIT);
  }
  async write(actor,data) {
    if (actor?.admin !== true || actor.operator !== true) fail('운영자 로그인이 필요합니다.',403);
    if (data?.action === 'caseUpload') {
      keys(data,['action','image','thumb'],'사진');
      photo(data.image,IMAGE_LIMIT);
      photo(data.thumb,THUMB_LIMIT);
      const key = randomUUID();
      const result = await this.redis.command('EVAL',STAGE,2,this.pending,this.#file(key),
        Math.floor(Date.now()/1000),TTL,MAX_PENDING,data.image,data.thumb);
      if (result === -1) fail('임시 사진은 최대 24장입니다. 저장하거나 한 시간 후 다시 시도해 주세요.',429);
      if (result !== 1) fail('사진을 저장하지 못했습니다. 다시 첨부해 주세요.',409);
      return {key};
    }
    const deleting = data?.action === 'caseDelete';
    if (!deleting && data?.action !== 'caseSave') fail('지원하지 않는 작업입니다.');
    const creating = !deleting && !Object.hasOwn(data,'id');
    const allowed = creating ? ['action'] : ['action','id','version'];
    if (!deleting) allowed.push('title','body','category','photos');
    keys(data,allowed,'제작 사례');
    const id = creating ? randomUUID() : data.id;
    const seed = seeds.get(id);
    let raw,previous;
    if (!creating) {
      if (!seed) uuid(id,'사례 ID');
      number(data.version,'버전',0,Number.MAX_SAFE_INTEGER-1,false,true);
      raw = await this.redis.command('HGET',this.projects,id);
      previous = raw ? JSON.parse(raw) : seed;
      if (!previous) fail('제작 사례를 찾을 수 없습니다.',404);
      if (previous.version !== data.version) fail('다른 곳에서 수정했습니다. 새로고침 후 다시 시도해 주세요.',409);
    }
    const next = deleting ? null : project(data,id,previous);
    const before = previous?.photos ?? [];
    const after = next?.photos ?? [];
    const added = after.filter(key=>!before.includes(key));
    const removed = before.filter(key=>!after.includes(key) && !seed?.photos.includes(key));
    const files = [...added,...removed].map(key=>this.#file(key));
    // Keep a tombstone only for bundled cases, so a removed default does
    // not reappear and deleted custom cases do not consume storage.
    const value = deleting && !seed ? '' : JSON.stringify(next);
    const result = await this.redis.command('EVAL',SAVE,4+files.length,
      this.projects,this.order,this.pending,this.usage,...files,
      id,raw ?? '',value,creating?'create':'edit',added.length,MAX_PROJECTS,MAX_STORAGE);
    if (result === -2) fail('제작 사례 저장 공간이 부족합니다. 기존 사례나 사진을 정리해 주세요.',507);
    if (result === -1) fail('사진이 만료되었거나 이미 사용 중입니다. 다시 첨부해 주세요.',409);
    if (result !== 1) fail('다른 곳에서 수정했습니다. 새로고침 후 다시 시도해 주세요.',409);
    return deleting ? {ok:true} : {ok:true,id};
  }
}

module.exports = {Portfolio};
