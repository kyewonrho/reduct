'use strict';

const crypto = require('node:crypto');
const {encrypt, decrypt} = require('../project-hub/security');
const {HubError, uuid} = require('../project-hub/validation');

const KINDS = Object.freeze(['print','cnc','mold','tooling','design','pcb']);
const CHUNK = 1024 * 1024;
const LIMIT = 20 * CHUNK;
const CERTIFICATE_LIMIT = 5 * CHUNK;
const LIFETIME = 3600;
const ZIP_HEADER = Buffer.from([0x50,0x4b,0x03,0x04]);
const JPEG_HEADER = Buffer.from([0xff,0xd8,0xff]);
const CERTIFICATE_HEADERS = new Map([
  ['pdf',Buffer.from('%PDF-')],
  ['jpg',JPEG_HEADER],['jpeg',JPEG_HEADER],
  ['png',Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])]
]);

function supported(kind,name) {
  if ((kind !== 'certificate' && !KINDS.includes(kind)) || typeof name !== 'string') return false;
  const dot = name.lastIndexOf('.');
  if (dot < 1 || !name.slice(0,dot).trim()) return false;
  const extension = name.slice(dot+1).toLowerCase();
  if (kind === 'certificate') return CERTIFICATE_HEADERS.has(extension);
  if (kind === 'pcb') return extension === 'zip';
  return extension === 'stp' || extension === 'step' || (kind === 'print' && extension === 'stl');
}

// One expiring hash per file. Reserve its full declared size before accepting
// the first chunk. A bounded ledger accounts for both pending and saved files.
const UPLOAD = `
local file, pending, usage = KEYS[1], KEYS[2], KEYS[3]
local owner, tag = ARGV[1], ARGV[2]
local size, now, ttl = tonumber(ARGV[3]), tonumber(ARGV[4]), tonumber(ARGV[5])
local existing = redis.call('HGET',file,'tag')
if existing and (existing ~= tag or redis.call('HEXISTS',file,'post') == 1) then return -1 end
local charge = math.max(size,16384)
local used, count, own, ownCount = tonumber(redis.call('GET',usage) or 0), 0, 0, 0
local ledger = redis.call('HGETALL',pending)
for i=1,#ledger,2 do
  local user, bytes, deadline = string.match(ledger[i+1],'^([^:]+):(%d+):(%d+)$')
  if tonumber(deadline) <= now then
    redis.call('HDEL',pending,ledger[i])
  elseif ledger[i] ~= file then
    used, count = used + tonumber(bytes), count + 1
    if user == owner then own, ownCount = own + tonumber(bytes), ownCount + 1 end
  end
end
if ownCount >= 12 or own+charge > 42*1024*1024 then return -2 end
if count >= 256 or used+charge > tonumber(ARGV[6]) then return -3 end
redis.call('HSET',pending,file,owner..':'..charge..':'..(now+ttl))
redis.call('EXPIRE',pending,ttl+60)
redis.call('HSET',file,'tag',tag,'meta',ARGV[7],'size',size,ARGV[8],ARGV[9])
redis.call('EXPIRE',file,ttl)
return 1`;

// Check every file before moving any from staging to persistent storage.
// Three non-chunk fields are present before the post ID is assigned.
const STAGED = `
local result = {}
for i=1,#KEYS do
  local meta = redis.call('HGET',KEYS[i],'meta')
  if not meta or redis.call('HEXISTS',KEYS[i],'post') == 1 then return -1 end
  result[i] = meta
end
return result`;

// Board.save embeds these two routines in the same transaction as the post
// and index changes. Match the exact encrypted headers read by staged().
const BIND = `
local function bind(KEYS,ARGV)
  if #KEYS<3 or #KEYS>8 or #ARGV~=#KEYS-1 then return -1 end
  local seen = {}
  local total, charge = 0, 0
  for i=3,#KEYS do
    local f=KEYS[i]
    if seen[f] then return -1 end
    seen[f]=true
    local size=tonumber(redis.call('HGET',f,'size'))
    if not size or redis.call('HEXISTS',f,'post') == 1 or redis.call('HEXISTS',KEYS[1],f) == 0 or
       redis.call('HLEN',f) ~= math.ceil(size/1048576)+3 then return -1 end
    total=total+size
    charge=charge+math.max(size,16384)
    if redis.call('HGET',f,'meta') ~= ARGV[i-1] then return -1 end
  end
  if total > 20*1048576 then return -2 end
  redis.call('INCRBY',KEYS[2],charge)
  for i=3,#KEYS do
    redis.call('HDEL',KEYS[1],KEYS[i])
    redis.call('HSET',KEYS[i],'post',ARGV[1])
    redis.call('PERSIST',KEYS[i])
  end
  return 1
end`;

const REMOVE = `
local function remove(KEYS,ARGV)
  local released = 0
  for i=2,#KEYS do
    local f=KEYS[i]
    if redis.call('HGET',f,'post') == ARGV[1] then
      released = released + math.max(tonumber(redis.call('HGET',f,'size')),16384)
      redis.call('DEL',f)
    end
  end
  if released > 0 then redis.call('DECRBY',KEYS[1],released) end
  return released
end`;

function rejectFile() {
  throw new HubError('invalid_file','첨부파일의 형식과 이름, 용량을 확인해 주세요.');
}
function validate({key,kind,name,size,index,data}) {
  uuid(key,'파일 ID');
  if (kind === 'certificate' && (!supported(kind,name) || size > CERTIFICATE_LIMIT))
    throw new HubError('invalid_file','사업자등록증은 5MB 이하의 PDF, JPG, JPEG 또는 PNG 파일만 첨부해 주세요.');
  if (typeof name !== 'string' || !name.trim() || name.length > 180 ||
      /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069\\/:*?"<>|]/.test(name) ||
      /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name) || !supported(kind,name) ||
      !Number.isSafeInteger(size) || size < 1 || size > LIMIT ||
      !Number.isSafeInteger(index) || index < 0 || index >= Math.ceil(size/CHUNK)) rejectFile();
  const length = Math.min(CHUNK, size-index*CHUNK);
  if (typeof data !== 'string' || data.length !== 4*Math.ceil(length/3)) rejectFile();
  const bytes = Buffer.from(data,'base64');
  if (bytes.length !== length || data !== bytes.toString('base64')) rejectFile();
  if (index === 0) {
    const matches = header=>bytes.subarray(0,header.length).equals(header);
    if (kind === 'certificate') {
      const header = CERTIFICATE_HEADERS.get(name.slice(name.lastIndexOf('.')+1).toLowerCase());
      if (!matches(header))
        throw new HubError('invalid_file','사업자등록증의 파일 내용과 확장자가 일치하지 않습니다.');
    } else if ([...CERTIFICATE_HEADERS.values()].some(matches)) rejectFile();
  }
  // Verify the first ZIP local file signature only. Never unpack customer archives.
  if (kind === 'pcb' && index === 0 && !bytes.subarray(0,ZIP_HEADER.length).equals(ZIP_HEADER))
    throw new HubError('invalid_file','거버 파일을 비어 있지 않은 ZIP 파일로 압축해 첨부해 주세요.');
  return bytes;
}

// Encrypt the original bytes, avoiding a second layer of base64 expansion.
// Each part authenticates its owner-scoped file key and exact index.
function seal(key, field, bytes) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(Buffer.from(field));
  const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([nonce,cipher.getAuthTag(),body]).toString('base64');
}
function open(key, field, value) {
  try {
    const raw = Buffer.from(value,'base64');
    const cipher = crypto.createDecipheriv('aes-256-gcm',key,raw.subarray(0,12));
    cipher.setAAD(Buffer.from(field));
    cipher.setAuthTag(raw.subarray(12,28));
    return Buffer.concat([cipher.update(raw.subarray(28)),cipher.final()]).toString('base64');
  } catch {
    throw new HubError('corrupt_file','파일을 읽을 수 없습니다. 담당자에게 문의해 주세요.',503);
  }
}

class Files {
  constructor(config,redis) {
    this.redis = redis;
    this.key = crypto.createHmac('sha256',config.key).update('quote-attachments-v1').digest();
    this.prefix = config.namespace + ':files:';
    this.pending = this.prefix + 'pending';
    this.usage = this.prefix + 'usage';
    const mb = Number(process.env.QUOTE_FILE_QUOTA_MB || 64);
    this.limit = (Number.isSafeInteger(mb) && mb > 0 && mb <= 1048576 ? mb : 64) * CHUNK;
  }
  digest(...parts) {
    return crypto.createHmac('sha256',this.key).update(JSON.stringify(parts)).digest('hex');
  }
  file(owner,key) {
    uuid(key,'파일 ID');
    return this.prefix + this.digest('file',owner,key);
  }
  async upload(owner,part) {
    const bytes = validate(part);
    const {key,name,size,index} = part;
    const f = this.file(owner,key);
    const meta = {key,name,size};
    if (part.kind === 'certificate') meta.certificate = true;
    const result = await this.redis.command('EVAL',UPLOAD,3,f,this.pending,this.usage,
      this.digest('user',owner),this.digest('content',f,part.kind,name,size),size,Math.floor(Date.now()/1000),LIFETIME,this.limit,
      encrypt(meta,this.key),'part'+index,seal(this.key,f+':'+index,bytes));
    if (result === -1) throw new HubError('file_conflict','이미 사용한 파일입니다. 다시 첨부해 주세요.',409);
    if (result === -2) throw new HubError('upload_limit','임시 첨부 용량을 초과했습니다. 한 시간 후 다시 시도해 주세요.',429);
    if (result !== 1) throw new HubError('storage_full','첨부파일 저장 공간이 부족합니다. 담당자에게 문의해 주세요.',507);
    return {key};
  }
  async staged(owner,keys) {
    if (!Array.isArray(keys) || !keys.length || keys.length>6 || new Set(keys).size!==keys.length)
      throw new HubError('invalid_files','도면이나 참고 자료를 1개 이상 6개 이하로 첨부해 주세요.');
    const {files,raw} = await this.#headers(owner,keys);
    if (files.some(file=>file.certificate || supported('certificate',file.name))) rejectFile();
    if (files.reduce((n,f)=>n+f.size,0)>LIMIT)
      throw new HubError('too_large','첨부파일 용량은 합계 20MB까지 가능합니다.',413);
    return {files,raw};
  }
  // A single encrypted reservation is claimed by the existing order transaction.
  // Its metadata is compared verbatim in BIND, independently of the drawing quota.
  async stagedCertificate(owner,key) {
    const {files:[file],raw} = await this.#headers(owner,[key]);
    if (file.certificate !== true || !supported('certificate',file.name) ||
        !Number.isSafeInteger(file.size) || file.size<1 || file.size>CERTIFICATE_LIMIT) rejectFile();
    return {files:[{key,name:file.name,size:file.size}],raw};
  }
  async #headers(owner,keys) {
    const list = keys.map(key=>this.file(owner,key));
    const raw = await this.redis.command('EVAL',STAGED,list.length,...list);
    if (!Array.isArray(raw) || raw.length!==keys.length)
      throw new HubError('incomplete_files','업로드가 완료되지 않았거나 만료된 파일입니다. 다시 첨부해 주세요.',409);
    const files = raw.map(value=>decrypt(value,this.key));
    if (files.some((file,i)=>file.key!==keys[i])) rejectFile();
    return {files,raw};
  }
  async bind(owner,postId,keys) {
    const {raw,files} = await this.staged(owner,keys);
    const list = keys.map(key=>this.file(owner,key));
    const result = await this.redis.command('EVAL',BIND+'\nreturn bind(KEYS,ARGV)',2+list.length,
      this.pending,this.usage,...list,String(postId),...raw);
    if (result !== 1)
      throw new HubError('incomplete_files','업로드가 완료되지 않았거나 만료된 파일입니다. 다시 첨부해 주세요.',409);
    return files;
  }
  async read(owner,postId,key,index) {
    const f = this.file(owner,key);
    if (typeof index==='string' && /^(?:0|[1-9]\d?)$/.test(index)) index = Number(index);
    if (!Number.isSafeInteger(index) || index<0 || index>=LIMIT/CHUNK) rejectFile();
    const [post,chunk] = await this.redis.command('HMGET',f,'post','part'+index);
    if (post !== String(postId) || !chunk)
      throw new HubError('missing_file','첨부파일을 찾을 수 없습니다.',404);
    return {data:open(this.key,f+':'+index,chunk)};
  }
  async remove(owner,postId,files) {
    if (!files.length) return;
    const list = files.map(({key})=>this.file(owner,key));
    await this.redis.command('EVAL',REMOVE+'\nreturn remove(KEYS,ARGV)',1+list.length,this.usage,...list,String(postId));
  }
}
module.exports = {Files,BIND,REMOVE,supported,KINDS};
