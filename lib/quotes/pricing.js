'use strict';

const Security = require('../project-hub/security');
const {HubError,keys} = require('../project-hub/validation');

const MAX_WON = 999999999999;
const factorPattern = /^(?:0|[1-9]\d{0,5})\.\d{2}$/;
const exchangePattern = /^[1-9]\d{0,8}$/;
const dollarsPattern = /^(?:0|[1-9]\d{0,13})(?:\.\d{1,2})?$/;

function fail(message,status=400) {
  throw new HubError('pricing',message,status);
}
function staffOnly(actor) {
  if (!actor) fail('로그인 후 이용해 주세요.',401);
  if (actor.admin !== true) fail('리덕트 담당자만 이용할 수 있습니다.',403);
}
function ratesValid(data) {
  return typeof data?.multiplier === 'string' && factorPattern.test(data.multiplier) &&
    data.multiplier !== '0.00' && typeof data.exchange === 'string' && exchangePattern.test(data.exchange);
}

// Keep the two decimal inputs in hundredths and round only the final total.
// The request's quantity is already reflected in the supplied dollar total.
function wonTotal(usdTotal,rates) {
  if (typeof usdTotal !== 'string' || !dollarsPattern.test(usdTotal)) {
    fail('달러 총액은 소수점 아래 두 자리까지 입력해 주세요.');
  }
  if (!ratesValid(rates)) fail('환산 설정을 확인해 주세요.',503);
  const [whole,fraction=''] = usdTotal.split('.');
  const cents = BigInt(whole + fraction.padEnd(2,'0'));
  const factor = BigInt(rates.multiplier.replace('.',''));
  const total = (cents * factor * BigInt(rates.exchange) + 5000n) / 10000n;
  if (total < 1n || total > BigInt(MAX_WON)) fail('환산한 견적 금액이 입력 가능 범위를 벗어납니다.');
  return Number(total);
}

class Pricing {
  constructor(config,redis) {
    this.key = config.namespace + ':pricing';
    this.config = config;
    this.redis = redis;
  }
  async setup(actor,data) {
    staffOnly(actor);
    keys(data,['action','multiplier','exchange'],'환산 설정');
    if (!ratesValid(data)) fail('환산 설정의 입력 형식을 확인해 주세요.');
    const {multiplier,exchange} = data;
    const value = Security.encrypt({multiplier,exchange},this.config.key);
    const result = await this.redis.command('SET',this.key,value,'NX');
    if (result === null) fail('환산 설정이 이미 저장되어 있습니다.',409);
    if (result !== 'OK') fail('환산 설정을 저장하지 못했습니다.',503);
    return {ok:true};
  }
  async read(actor) {
    staffOnly(actor);
    const raw = await this.redis.command('GET',this.key);
    if (raw === null) return null;
    const rates = Security.decrypt(raw,this.config.key);
    if (!ratesValid(rates)) fail('환산 설정을 확인해 주세요.',503);
    return {multiplier:rates.multiplier,exchange:rates.exchange};
  }
  async verify(actor,kind,usdTotal,amount) {
    staffOnly(actor);
    if (kind !== 'print' && kind !== 'cnc') fail('이 제작 방식은 원화 견적만 등록할 수 있습니다.');
    const rates = await this.read(actor);
    if (!rates) fail('환산 설정을 먼저 등록해 주세요.',409);
    const expected = wonTotal(usdTotal,rates);
    if (amount !== expected) fail('환산 금액이 일치하지 않습니다. 새로고침 후 다시 확인해 주세요.',409);
    return expected;
  }
}

module.exports = {Pricing,wonTotal,MAX_WON};
