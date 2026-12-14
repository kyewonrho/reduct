'use strict';

const {randomUUID} = require('node:crypto');
const {encrypt,decrypt} = require('../project-hub/security');
const {HubError,uuid} = require('../project-hub/validation');
const {OUTBOX,outboxKeys} = require('./outbox');

const RETENTION_SECONDS = 90 * 86400;
const PAGE_SIZE = 30;

// The index and outbox hold opaque IDs and timestamps only. The encrypted
// inquiry has its own fixed expiry, independent of list access and mail retries.
const SAVE = OUTBOX + `
if not redis.call('SET',KEYS[1],ARGV[1],'NX','EX',ARGV[2]) then return 0 end
redis.call('ZREMRANGEBYSCORE',KEYS[2],'-inf',ARGV[5])
redis.call('ZADD',KEYS[2],ARGV[3],ARGV[4])
redis.call('EXPIRE',KEYS[2],ARGV[2])
enqueue(ARGV[6],ARGV[3])
return 1`;

const PAGE = `
redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',ARGV[1])
return {redis.call('ZCARD',KEYS[1]),redis.call('ZREVRANGE',KEYS[1],ARGV[2],ARGV[3])}`;

function reject(message) {
  throw new HubError('invalid_contact',message,400);
}

function field(value,max,required=false,multiline=false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.length > max || (required && !value.trim()) ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) || (!multiline && /[\r\n]/.test(value))) {
    reject('문의의 필수 항목과 입력 길이를 확인해 주세요.');
  }
  return value.trim();
}

// Keep only the fields shown to the visitor, never provider directives,
// client-supplied record IDs, or IP addresses.
function validate(data) {
  if (data.consent !== true) reject('개인정보 수집 및 이용에 동의해 주세요.');
  if (data.website || !Number.isSafeInteger(data.startedAt) || data.startedAt < 1 ||
      Date.now()-data.startedAt < 1200) reject('입력 내용을 확인한 후 다시 접수해 주세요.');
  const {kind} = data;
  const record = {
    kind,consent:true,Name:field(data.Name,100,true),Company:field(data.Company,140) || '-',
    Email:field(data.Email,160,true),Phone:field(data.Phone,40,true)
  };
  if (!/^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/.test(record.Email) ||
      !/^[0-9+(). \-]{6,40}$/.test(record.Phone) || !/\d/.test(record.Phone)) {
    reject('이메일 주소와 연락처를 확인해 주세요.');
  }
  if (kind === 'contact') {
    record.Inquiry_Type = field(data.Inquiry_Type,120,true);
    record.Message = field(data.Message,2500,true,true);
  } else if (kind === 'diagnosis') {
    record.Language = field(data.Language,10) || 'ko';
    record.Diagnosis_Type = field(data.Diagnosis_Type,160,true);
    record.Project_Stage = field(data.Project_Stage,160);
    record.Current_Cost = field(data.Current_Cost,120);
    record.Target_Cost = field(data.Target_Cost,120);
    record.Target_Saving = field(data.Target_Saving,120);
    record.Quantity = field(data.Quantity,200);
    record.Documents = field(data.Documents,200);
    record.Additional_Note = field(data.Additional_Note,1800,false,true);
  } else reject('문의 유형을 확인해 주세요.');
  if (((record.Message || record.Additional_Note || '').match(/https?:\/\//gi) || []).length>4)
    reject('문의 내용에 포함된 링크를 줄여 주세요.');
  return record;
}

class Contacts {
  constructor(config,redis) {
    this.config = config;
    this.redis = redis;
    this.index = config.namespace+':contacts';
  }
  recordKey(id) {
    uuid(id,'문의 번호');
    return this.index+':'+id;
  }
  async save(data) {
    const fields = validate(data);
    const id = randomUUID(), at = Date.now();
    const key = 'c-'+id+'-'+at;
    const keys = [this.recordKey(id),this.index,...outboxKeys(this.config.namespace)];
    const value = encrypt({id,at,...fields},this.config.key);
    const saved = await this.redis.command('EVAL',SAVE,keys.length,...keys,value,RETENTION_SECONDS,
      at,id,at-RETENTION_SECONDS*1000,key);
    if (saved !== 1) throw new HubError('contact_unavailable','문의 접수를 확인할 수 없습니다.',503);
    return {id,at,key};
  }
  decode(raw,id) {
    if (raw === null) return null;
    const item = decrypt(raw,this.config.key);
    if (item?.id !== id || !Number.isSafeInteger(item.at))
      throw new HubError('invalid_contact_record','문의 기록을 확인할 수 없습니다.',503);
    return item.at + RETENTION_SECONDS*1000 > Date.now() ? item : null;
  }
  async get(id) {
    return this.decode(await this.redis.command('GET',this.recordKey(id)),id);
  }
  async list(page=1) {
    if (typeof page === 'string' && /^\d+$/.test(page)) page = Number(page);
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000000)
      reject('문의 목록의 페이지 번호를 확인해 주세요.');
    const start = (page-1)*PAGE_SIZE;
    const [count,ids] = await this.redis.command('EVAL',PAGE,1,this.index,
      Date.now()-RETENTION_SECONDS*1000,start,start+PAGE_SIZE-1);
    if (!ids.length) return {count:Number(count),items:[]};
    const rows = await this.redis.command('MGET',...ids.map(id=>this.recordKey(id)));
    return {count:Number(count),items:rows.map((raw,i)=>this.decode(raw,ids[i])).filter(Boolean)};
  }
}

module.exports = {Contacts};
