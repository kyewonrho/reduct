'use strict';

const {encrypt,decrypt} = require('../project-hub/security');
const {HubError,keys,required} = require('../project-hub/validation');

const BANK = '하나은행';
const FIELDS = ['action','account','holder'];
function fail(message,status=400) {
  throw new HubError('bank_transfer',message,status);
}
function validAccount(value) {
  return typeof value === 'string' && value.length <= 31 &&
    /^\d+(?:-\d+)*$/.test(value) && /^\d{12,16}$/.test(value.replaceAll('-',''));
}
function validHolder(value) {
  return typeof value === 'string' && value.length <= 60 && !!value.trim() &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
}

class Bank {
  constructor(config,redis) {
    this.key = config.namespace + ':bank:transfer';
    this.config = config;
    this.redis = redis;
  }

  async setup(actor,data) {
    if (!actor) fail('로그인 후 이용해 주세요.',401);
    if (actor.admin !== true || actor.operator !== true) fail('운영자만 입금 계좌를 등록할 수 있습니다.',403);
    keys(data,FIELDS,'입금 계좌');
    required(data,FIELDS,'입금 계좌');
    if (data.action !== 'bankSetup') fail('입금 계좌 등록 요청을 확인해 주세요.');
    if (!validAccount(data.account)) fail('계좌번호는 숫자 12~16자리와 구분용 하이픈만 입력해 주세요.');
    if (!validHolder(data.holder)) fail('예금주를 60자 이내로 입력해 주세요.');
    const value = encrypt({bank:BANK,account:data.account,holder:data.holder.trim()},this.config.key);
    const result = await this.redis.command('SET',this.key,value,'NX');
    if (result === null) fail('입금 계좌가 이미 등록되어 있습니다.',409);
    if (result !== 'OK') fail('입금 계좌를 등록하지 못했습니다.',503);
    return {ok:true};
  }

  // The API restricts reads to authorized orders. Never fall back to a default account.
  async read() {
    const raw = await this.redis.command('GET',this.key);
    if (raw === null) return null;
    const saved = decrypt(raw,this.config.key);
    if (saved?.bank !== BANK || !validAccount(saved.account) || !validHolder(saved.holder))
      fail('등록된 입금 계좌를 확인할 수 없습니다.',503);
    return {bank:BANK,account:saved.account,holder:saved.holder};
  }
}

module.exports = {Bank};
