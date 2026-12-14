'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomBytes, randomUUID} = require('node:crypto');
const {Redis} = require('../project-hub/store');
const {Files,supported,BIND} = require('./files');

const MiB = 1024 * 1024;
const sample = () => ({key: randomUUID(), kind:'mold', name:'외관-금형.STEP', index:0, size:3, data:'QUJD'});
const config = () => ({key: randomBytes(32), namespace:'test:attachments:' + randomUUID()});
function certificate(ext='pdf',blob=Buffer.from('%PDF-1.7\n%synthetic\n%%EOF\n')) {
  return {key:randomUUID(),kind:'certificate',name:'테스트 사업자등록증.'+ext,
    index:0,size:blob.length,data:blob.toString('base64')};
}

test('business certificate uploads require the exact document type, matching signature and at most 5 MiB',async()=>{
  let writes=0;
  const service=new Files(config(),{async command(){writes++;return 1;}});
  const jpeg=Buffer.from([0xff,0xd8,0xff,0xe1,0x00,0x00]);
  const png=Buffer.from('89504e470d0a1a0a00000000','hex');
  for (const part of [certificate('pDf'),certificate('JPG',jpeg),certificate('jpeg',jpeg),certificate('PNG',png)]) {
    assert.equal(supported('certificate',part.name),true);
    await service.upload('buyer',part);
    for (const kind of ['print','cnc','mold','tooling','design','pcb']) {
      assert.equal(supported(kind,part.name),false);
      await assert.rejects(service.upload('buyer',{...part,kind,name:kind==='pcb'?'board.zip':'part.step'}),{status:400});
    }
  }
  for (const part of [certificate('pdf',jpeg),certificate('jpeg',png),certificate('png'),
    certificate('jpg',Buffer.from([0xff,0xd8])),certificate('png',png.subarray(0,7)),
    certificate('pdf',Buffer.from('x%PDF-1.7')),certificate('zip'),certificate('step'),
    certificate('pdf.exe'),certificate('webp'),certificate('heic'),{...certificate(),index:5,size:5*MiB+1,data:'AQ=='}]) {
    await assert.rejects(service.upload('buyer',part),{code:'invalid_file'});
  }
  assert.equal(writes,4);
});

test('file extensions are checked against the requested process on every upload', async () => {
  let accepted = 0;
  const service = new Files(config(), {async command(){ accepted++; return 1; }});
  for (const kind of ['print','cnc','mold','tooling','design']) {
    for (const extension of ['STP','StEp','StL','pdf','iges','obj','3mf','zip','step.exe','step ','stp1']) {
      const name = '시제품.part.' + extension;
      const allowed = extension==='STP' || extension==='StEp' || (kind==='print' && extension==='StL');
      assert.equal(supported(kind,name),allowed);
      const request = service.upload('author',{...sample(),kind,name});
      if (allowed) await request;
      else await assert.rejects(request,{code:'invalid_file'});
    }
  }
  assert.equal(accepted,11);
});

test('only PCB accepts ZIP files and only the first chunk requires the ZIP local header', async () => {
  let accepted = 0;
  const service = new Files(config(), {async command(){ accepted++; return 1; }});
  const archive = {...sample(),kind:'pcb',name:'거버.rev2.ZiP',size:4,data:'UEsDBA=='};
  for (const kind of ['print','cnc','mold','tooling','design']) {
    assert.equal(supported(kind,archive.name),false);
    await assert.rejects(service.upload('author',{...archive,kind}),{code:'invalid_file'});
  }
  for (const name of ['board.stp','board.STEP','board.stl','a.gbr','a.drl','a.7z','a.zip.exe','.zip']) {
    assert.equal(supported('pcb',name),false);
    await assert.rejects(service.upload('author',{...archive,name}),{code:'invalid_file'});
  }
  for (const raw of ['PK','PK\x05\x06','PK\x01\x02','fake-zip','xPK\x03\x04']) {
    const bytes = Buffer.from(raw);
    await assert.rejects(service.upload('author',{...archive,size:bytes.length,data:bytes.toString('base64')}),{code:'invalid_file'});
  }
  for (const name of ['gerber.zip','board.ZIP',archive.name]) {
    assert.equal(supported('pcb',name),true);
    await service.upload('author',{...archive,name});
  }
  await service.upload('author',{...archive,index:1,size:MiB+3,data:'QUJD'});
  assert.equal(accepted,4);
});

test('file metadata, extension, size, index and byte count are validated before storage', async () => {
  const service = new Files(config(), {command(){ assert.fail('Unexpected Redis write'); }});
  for (const delta of [
    {kind:undefined}, {kind:'other'}, {name:'.stp'}, {name:'sample.exe'}, {name:'../a.stp'},
    {name:'a.pdf\u0000.stp'}, {name:'a.pdf\u202e.step'},
    {size:0}, {size:20*MiB+1}, {size:4}, {size:1.5}, {index:1}, {index:-1},
    {data:'QUJD='}, {data:'%^&*'}, {key:'bad'}
  ]) {
    await assert.rejects(service.upload('author', {...sample(),...delta}), {status:400});
  }
  const key = randomUUID();
  for (const keys of [[], [key,key], Array.from({length:7},()=>randomUUID())])
    await assert.rejects(service.bind('author',1,keys),{status:400});
});

test('opaque owner-scoped keys and authenticated ciphertext bind chunks to their position', async () => {
  let raw;
  const server = new Files(config(), {
    async command(op, ...args) {
      if (op === 'EVAL') {
        raw = args.at(-1);
        return 1;
      }
      assert.equal(op, 'HMGET');
      return ['4',raw];
    }
  });
  const data = randomBytes(300).toString('base64');
  const file = {...sample(),size:300,data};
  await server.upload('author',file);
  assert.notEqual(server.file('author',file.key),server.file('other',file.key));
  assert.ok(!raw.includes(data));
  assert.equal((await server.read('author',4,file.key,0)).data,data);
  await assert.rejects(server.read('author',4,file.key,1), {code:'corrupt_file'});
  await assert.rejects(server.read('author',4,randomUUID(),0), {code:'corrupt_file'});
  await assert.rejects(server.read('author',5,file.key,0), {status:404});
});

// Optional integration tests target only a local Redis REST fixture with Lua.
// Set QUOTE_TEST_REDIS_URL to its loopback origin and QUOTE_TEST_REDIS_TOKEN to its test token.
const useLocalFixture = process.env.QUOTE_TEST_LOCAL_REDIS==='1';
const url = useLocalFixture ? 'http://127.0.0.1:17862' : process.env.QUOTE_TEST_REDIS_URL;
const local = {skip: !url};
function service(t) {
  assert.match(url, /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/);
  const c = {...config(), url, token:useLocalFixture ? 'test-only' : process.env.QUOTE_TEST_REDIS_TOKEN || ''};
  const redis = new Redis(c);
  const files = new Files(c,redis);
  const registered = new Set([files.pending, files.usage]);
  t.after(async()=>redis.command('DEL',...registered));
  const send = (owner,part)=>{
    registered.add(files.file(owner,part.key));
    return files.upload(owner,part);
  };
  return {files,redis,send};
}

test('a certificate is a separate one-use reservation for the buyer and is deleted with the post',local,async t=>{
  const {files,redis,send}=service(t);
  const drawing=sample(),doc=certificate(),owner='buyer',postId=43;
  const key=files.file(owner,doc.key);
  await send(owner,drawing);
  await send(owner,doc);
  assert.ok(await redis.command('TTL',key)>0);
  const meta=await redis.command('HGET',key,'meta');
  assert.ok(!meta.includes(doc.name) && !meta.includes(doc.key) && !meta.includes('certificate'));
  assert.ok(!(await redis.command('HGET',key,'part0')).includes(doc.data));
  await assert.rejects(files.stagedCertificate('other',doc.key),{status:409});
  await assert.rejects(files.stagedCertificate(owner,[doc.key,doc.key]),{status:400});
  await assert.rejects(files.stagedCertificate(owner,drawing.key),{status:400});
  await assert.rejects(files.staged(owner,[drawing.key,doc.key]),{status:400});
  await assert.rejects(files.bind(owner,postId,[doc.key]),{status:400});
  await assert.rejects(files.read(owner,postId,doc.key,0),{status:404});
  const drawings=await files.bind(owner,postId,[drawing.key]);
  const staged=await files.stagedCertificate(owner,doc.key);
  assert.deepEqual(staged.files,[{key:doc.key,name:doc.name,size:doc.size}]);
  const claim=()=>redis.command('EVAL',BIND+'\nreturn bind(KEYS,ARGV)',3,
    files.pending,files.usage,key,String(postId),...staged.raw);
  assert.deepEqual((await Promise.all([claim(),claim()])).sort(),[-1,1]);
  assert.equal(Number(await redis.command('GET',files.usage)),2*16384);
  assert.equal(await redis.command('TTL',key),-1);
  await assert.rejects(files.stagedCertificate(owner,doc.key),{status:409});
  await assert.rejects(send(owner,doc),{status:409});
  await assert.rejects(files.read('other',postId,doc.key,0),{status:404});
  await assert.rejects(files.read(owner,postId+1,doc.key,0),{status:404});
  assert.equal((await files.read(owner,postId,doc.key,0)).data,doc.data);
  assert.equal((await files.read(owner,postId,drawing.key,0)).data,drawing.data);
  await files.remove(owner,postId,[...drawings,...staged.files]);
  assert.equal(Number(await redis.command('GET',files.usage)),0);
  assert.equal(await redis.command('EXISTS',key),0);
  await assert.rejects(files.read(owner,postId,doc.key,0),{status:404});
});

test('a full 5 MiB certificate needs all five chunks and consumes the shared storage quota only once',local,async t=>{
  const {files,redis,send}=service(t);
  files.limit=5*MiB;
  const bytes=Buffer.alloc(MiB);
  bytes.write('%PDF-1.7\n');
  const doc={...certificate('pdf',bytes),size:files.limit};
  const owner='buyer',key=files.file(owner,doc.key);
  const claim=async()=>{
    const {raw}=await files.stagedCertificate(owner,doc.key);
    return redis.command('EVAL',BIND+'\nreturn bind(KEYS,ARGV)',3,files.pending,files.usage,key,'1',...raw);
  };
  for(let index=1;index<5;index++) {
    await send(owner,{...doc,index,data:Buffer.alloc(MiB,index).toString('base64')});
  }
  assert.equal(await claim(),-1);
  await assert.rejects(send(owner,{...doc,kind:'mold',name:'part.stp',index:1,data:Buffer.alloc(MiB).toString('base64')}),{code:'file_conflict'});
  await assert.rejects(send(owner,certificate()),{code:'storage_full'});
  await send(owner,doc);
  assert.equal(await claim(),1);
  assert.equal(Number(await redis.command('GET',files.usage)),5*MiB);
  await assert.rejects(send('other',certificate()),{code:'storage_full'});
  assert.ok((await files.read(owner,1,doc.key,0)).data===doc.data);
  await files.remove(owner,1,[doc]);
  await send('other',certificate());
});

test('multipart data persists only after a successful claim and deletes idempotently', local, async t => {
  const {files,redis,send} = service(t);
  const part = {...sample(),size:MiB+3,index:1};
  const head = {...part,index:0,data:randomBytes(MiB).toString('base64')};
  const redisKey = files.file('author',part.key);
  await send('author',part);
  assert.ok(await redis.command('TTL',redisKey)>0);
  await assert.rejects(files.read('author',1,part.key,1), {status:404});
  await assert.rejects(files.bind('author',1,[part.key]), {code:'incomplete_files'});
  await assert.rejects(send('author',{...head,name:'different.stp'}), {code:'file_conflict'});
  await send('author',head);
  await send('author',head);
  await assert.rejects(files.bind('other',2,[part.key]), {code:'incomplete_files'});
  const list = await files.bind('author',1,[part.key]);
  assert.deepEqual(list,[{key:part.key,name:part.name,size:part.size}]);
  assert.equal(await redis.command('TTL',redisKey),-1);
  await assert.rejects(send('author',part),{code:'file_conflict'});
  await assert.rejects(files.read('other',1,part.key,1),{status:404});
  await assert.rejects(files.read('author',2,part.key,1),{status:404});
  await files.remove('author',2,list);
  assert.equal((await files.read('author',1,part.key,'0')).data,head.data);
  assert.equal((await files.read('author',1,part.key,1)).data,part.data);
  assert.equal(Number(await redis.command('GET',files.usage)),part.size);
  await files.remove('author',1,list);
  await files.remove('author',1,list);
  assert.equal(Number(await redis.command('GET',files.usage)),0);
  await assert.rejects(files.read('author',1,part.key,1),{status:404});
});

test('simultaneous submissions claim a file once and incomplete lists bind no files', local, async t => {
  const {files,send} = service(t);
  const a = sample(), b = sample();
  await send('author',a);
  await assert.rejects(files.bind('author',4,[a.key,b.key]),{code:'incomplete_files'});
  await send('author',b);
  const outcomes = await Promise.allSettled([5,6].map(id=>files.bind('author',id,[a.key,b.key])));
  assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
  const postId = 5+outcomes.findIndex(r=>r.status==='fulfilled');
  assert.equal((await files.read('author',postId,a.key,0)).data,a.data);
  assert.equal((await files.read('author',postId,b.key,0)).data,b.data);
});

test('reservations and submitted files share a quota which is released on deletion', local, async t => {
  const {files,send} = service(t);
  files.limit = MiB;
  const a = {...sample(),size:MiB,data:randomBytes(MiB).toString('base64')};
  const b = sample();
  await send('author',a);
  await assert.rejects(send('other',b),{code:'storage_full'});
  const list = await files.bind('author',1,[a.key]);
  await assert.rejects(send('other',b),{code:'storage_full'});
  await files.remove('author',1,list);
  await send('other',b);
  assert.equal((await files.bind('other',2,[b.key]))[0].key,b.key);
});

test('a new upload revision invalidates the old claim and temporary reservations are bounded', local, async t => {
  const {files,redis,send} = service(t);
  const part = sample();
  await send('author',part);
  const {raw} = await files.staged('author',[part.key]);
  await send('author',{...part,data:'REVG'});
  const result = await redis.command('EVAL',BIND+'\nreturn bind(KEYS,ARGV)',3,
    files.pending,files.usage,files.file('author',part.key),'9',...raw);
  assert.equal(result,-1);
  for (let i=1;i<12;i++) await send('author',sample());
  await assert.rejects(send('author',sample()),{code:'upload_limit'});
  await files.bind('author',10,[part.key]);
  await send('author',sample());
  assert.equal((await files.read('author',10,part.key,0)).data,'REVG');
});
