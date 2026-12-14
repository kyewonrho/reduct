'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomBytes,randomUUID} = require('node:crypto');
const {encrypt} = require('../project-hub/security');
const {Bank} = require('./bank');

// All-zero synthetic identifiers and an in-memory Redis double only.
const operator = {admin:true,operator:true};
const input = {action:'bankSetup',account:['000','000000','000'].join('-'),holder:'테스트 전용'};
function fixture() {
  const config = {namespace:'test:'+randomUUID(),key:randomBytes(32)};
  const state = {value:null,writes:0};
  const redis = {
    async command(action,key,value,mode) {
      assert.equal(key,config.namespace+':bank:transfer');
      if (action === 'GET') return state.value;
      assert.equal(action,'SET');
      assert.equal(mode,'NX');
      state.writes++;
      if (state.value !== null) return null;
      state.value = value;
      return 'OK';
    }
  };
  return {bank:new Bank(config,redis),redis,config,state};
}

test('only an authenticated operator with admin rights may set up a transfer account',async()=>{
  const {bank,state} = fixture();
  assert.equal(await bank.read(),null);
  await assert.rejects(bank.setup(null,input),{status:401});
  for (const actor of [{},{admin:true},{operator:true},{admin:1,operator:true},{admin:true,operator:'true'}])
    await assert.rejects(bank.setup(actor,input),{status:403});
  assert.equal(state.writes,0);
});

test('requires the exact request shape and rejects invalid numbers and holder names',async()=>{
  const {bank,state} = fixture();
  for (const delta of [
    {action:'update'},{bank:'other'},{operator:true},{account:0},{account:'0'.repeat(11)},
    {account:'0'.repeat(17)},{account:'-'+input.account},{account:input.account+'-'},
    {account:input.account.replace('-','--')},{account:input.account+'a'},
    {account:input.account.replace('-',' ')},{holder:null},{holder:'  '},
    {holder:'가'.repeat(61)},{holder:'가\n나'},{holder:'\u200b'}
  ]) await assert.rejects(bank.setup(operator,{...input,...delta}),{status:400});
  await assert.rejects(bank.setup(operator,{action:input.action}),{status:400});
  assert.equal(state.writes,0);
});

test('setup is atomic and write-once across instances and never returns plaintext',async()=>{
  const {bank,config,redis,state} = fixture();
  const other = new Bank(config,redis);
  const attempts = await Promise.allSettled([bank.setup(operator,input),other.setup(operator,input)]);
  assert.equal(attempts.filter(a=>a.status==='fulfilled').length,1);
  assert.deepEqual(attempts.find(a=>a.status==='fulfilled').value,{ok:true});
  assert.equal(attempts.find(a=>a.status==='rejected').reason.status,409);
  assert.ok(!state.value.includes(input.account) && !state.value.includes(input.holder));
  const original = state.value;
  await assert.rejects(other.setup(operator,{...input,holder:'변경 테스트'}),{status:409});
  assert.equal(state.value,original);
  assert.deepEqual(await other.read(),{bank:'하나은행',account:input.account,holder:input.holder});
});

test('preserves leading zeroes, accepts boundary lengths and fails closed on unreadable data',async()=>{
  const {bank,config,state} = fixture();
  const account='0'.repeat(16), holder='가'.repeat(60);
  await bank.setup(operator,{action:'bankSetup',account,holder});
  assert.deepEqual(await bank.read(),{bank:'하나은행',account,holder});
  for (const raw of ['corrupted',encrypt({bank:'other',account,holder},config.key),
    encrypt({bank:'하나은행',account:'',holder},config.key)]) {
    state.value = raw;
    await assert.rejects(bank.read(),{status:503});
    assert.equal(state.value,raw);
  }
});
