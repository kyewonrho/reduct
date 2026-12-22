'use strict';

const {encrypt,decrypt} = require('../project-hub/security');
const {HubError,keys,number,uuid} = require('../project-hub/validation');

const {printMethods,quoteStages} = require('../../quotes/catalog');
const {BIND,REMOVE,supported,KINDS} = require('./files');
const {OUTBOX,outboxKeys} = require('./outbox');
const {Pricing,MAX_WON} = require('./pricing');
const {track} = require('./mtouch');

const PAGE_SIZE = 10;
const SEARCH_LIMIT = 1000;
const fail = (message,status=400) => {throw new HubError('quote_error',message,status);};
const forbidden = () => fail('작성자와 담당자만 확인할 수 있습니다.',403);

function validId(value) {
  const id = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(id) || id < 1) fail('접수번호를 확인해 주세요.');
  return id;
}
function field(value,max,optional=false) {
  if (value === undefined && optional) return '';
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim()) || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) {
    fail('필수 항목과 입력한 글자 수를 확인해 주세요.');
  }
  return value.trim();
}
function specifications(kind,d,legacy) {
  if (!KINDS.includes(kind)) fail('제작 방식을 선택해 주세요.');
  const allowed = ['material','quantity','option','due','note'];
  if (kind === 'mold' || legacy) allowed.push('etching','texture','transfer');
  if (legacy) allowed.push('phone');
  keys(d,allowed,'제작 사양');
  number(d.quantity,'수량',1,99999999,false,true);
  const details = {
    material:field(d.material,100),quantity:d.quantity,option:field(d.option,100,kind === 'cnc'),
    due:field(d.due,10,true),note:field(d.note,3000,true)
  };
  if (kind === 'print' && !printMethods.includes(details.option)) fail('출력 방식을 선택해 주세요');
  if (details.due) {
    const time = Date.parse(details.due);
    const today = new Date(Date.now()+9*3600000).toISOString().slice(0,10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(details.due) || !Number.isFinite(time) || new Date(time).toISOString().slice(0,10) !== details.due || details.due < today) {
      fail('오늘 이후 유효한 납기일을 선택해 주세요.');
    }
  }
  if (kind === 'mold') {
    if (!['필요','불필요','협의'].includes(d.etching) || typeof d.transfer !== 'boolean') fail('부식 및 금형 이관 여부를 확인해 주세요.');
    details.etching = d.etching;
    details.texture = field(d.texture,150,true);
    details.transfer = d.transfer;
  }
  return details;
}

function request(actor,data) {
  const legacy = !Object.hasOwn(data,'items');
  const fields = legacy ? ['kind','details','files'] : ['phone','items'];
  keys(data,['action','title','agree','language',...fields],'견적 요청');
  const {language} = data;
  if (language !== undefined && !['ko','en','ja'].includes(language)) fail('요청 형식을 확인해 주세요.');
  if (data.agree !== true) fail('개인정보 수집 및 이용에 동의해 주세요.');
  const input = legacy ? [data] : data.items;
  if (!Array.isArray(input) || !input.length || input.length > 6) fail('품목은 1~6개까지 등록할 수 있습니다.');

  // Keep each drawing with its own process, but claim all reservations in one transaction.
  const fileKinds = new Map();
  const items = input.map(item=>{
    if (!legacy) keys(item,['name','kind','details','files'],'견적 요청');
    const {kind,files} = item;
    const details = specifications(kind,item.details,legacy);
    if (!Array.isArray(files) || !files.length || fileKinds.size + files.length > 6) {
      fail('파일을 1~6개 첨부해 주세요.');
    }
    for (const key of files) {
      uuid(key,'첨부파일');
      if (fileKinds.has(key)) fail('파일을 1~6개 첨부해 주세요.');
      fileKinds.set(key,kind);
    }
    return {name:field(item.name,100,true),kind,details,files};
  });
  // Older clients, order handling and notifications still use the first specification
  // and the requester's shared contact information at the top level.
  const kinds = [...new Set(items.map(item=>item.kind))];
  const details = {name:actor.name,company:actor.company,email:actor.email,
    phone:field(legacy ? data.details.phone : data.phone,40,true),...items[0].details};
  const post = {owner:actor.id,kind:kinds[0],title:field(data.title,100),state:0,created:Date.now(),details,replies:[],
    ...(legacy ? {} : {items}),...(kinds.length > 1 ? {kinds} : {}),...(language ? {language} : {})};
  return {post,fileKinds};
}

function quoteLines({lines,amount,vat=0,discount=0}) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 30) fail('견적 품목은 1~30개까지 등록할 수 있습니다.');
  let sum = 0n;
  const result = lines.map(line=>{
    keys(line,['name','quantity','unitPrice'],'게시글');
    const name = field(line.name,100);
    const {quantity,unitPrice} = line;
    number(quantity,'수량',1,99999999,false,true);
    number(unitPrice,'단가',0,MAX_WON,false,true);
    sum += BigInt(quantity)*BigInt(unitPrice);
    return {name,quantity,unitPrice};
  });
  // The document supplies VAT explicitly. A discount must never mask an oversized supply total.
  if (sum < 1n || sum > BigInt(MAX_WON)) fail('품목별 금액의 합계가 입력 가능 범위를 벗어납니다.');
  number(vat,'부가세',0,Number(sum),false,true);
  number(discount,'할인 금액',0,MAX_WON,false,true);
  if (sum + BigInt(vat) - BigInt(discount) !== BigInt(amount)) {
    fail('품목별 금액의 합계와 견적 금액이 일치하지 않습니다.');
  }
  return result;
}

function summary({id,owner,kind,kinds,title,state,created}) {
  return {id,owner,kind,...(kinds ? {kinds} : {}),title,state,created};
}
function visible(record,actor) {
  const {id,owner,kind,kinds,title,state,created} = record;
  const mine = owner === actor?.id;
  return {id,kind,...(kinds ? {kinds} : {}),title:mine || actor?.admin ? title : null,state,created,mine};
}

function nextEvent(post) {
  const last = Math.max(post.created,post.replies.at(-1)?.created ?? 0,
    post.order?.created ?? 0,post.order?.confirmedAt ?? 0,
    post.order?.productionAt ?? 0,post.order?.paidAt ?? 0,post.order?.reportedAt ?? 0,
    post.order?.shippedAt ?? 0,post.order?.completedAt ?? 0);
  return Math.max(Date.now(),last+1);
}

// Card requests contain only the contact information needed to arrange a
// payment. No card credentials or customer-supplied amounts are accepted.
function cardContact(data) {
  keys(data,['method','product','name','phone','email','statementEmail'],'결제 요청');
  const {method} = data;
  if (!['manual','mtouch'].includes(method)) fail('카드 결제 요청 방식을 선택해 주세요.');
  const product = field(data.product,100);
  const name = field(data.name,50);
  const phone = field(data.phone,40);
  const email = field(data.email,254,true);
  const statementEmail = field(data.statementEmail,254);
  if (/[\r\n\t]/.test(product+name+phone+email+statementEmail)) fail('결제 요청 정보를 확인해 주세요.');
  if (!/^\+?\d(?:[ -]?\d){7,14}$/.test(phone)) fail('결제 연락처는 숫자 8~15자리로 입력해 주세요.');
  if (email && !/^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/.test(email)) fail('결제 이메일 주소를 확인해 주세요.');
  if (!require('./mail').validAddress(statementEmail)) fail('결제 이메일 주소를 확인해 주세요.');
  if (method==='mtouch' && ((email||statementEmail).length>100 || phone.length>20)) {
    fail('결제 연락처는 20자, 이메일은 100자 이내로 입력해 주세요.');
  }
  return {method,product,name,phone,email,statementEmail};
}

function eventFor(action,actor,post) {
  if (action === 'create') {
    return {staffAt:post.created, job:actor.admin ? '' : 'q-'+post.id+'-'+post.created};
  }
  if (action === 'order') return {staffAt:post.order.created,job:'o-'+post.id+'-'+post.order.created};
  if (action === 'mtouchPaid') return {staffAt:post.order.productionAt,ownerAt:post.order.productionAt};
  if (action === 'reportTransfer') return {staffAt:post.order.reportedAt,job:'t-'+post.id+'-'+post.order.reportedAt};
  if (action === 'confirmOrder') return {ownerAt:post.order.confirmedAt};
  if (action === 'startProduction'||action === 'confirmAndStart') return {ownerAt:post.order.productionAt};
  if (action === 'shipOrder') return {ownerAt:post.order.shippedAt};
  if (action === 'completeOrder') return {ownerAt:post.order.completedAt};
  if (action === 'confirmPayment') return {ownerAt:post.order.paidAt};
  if (action === 'reply') {
    const at = post.replies.at(-1).created;
    if (!actor.admin) return {staffAt:at};
    return {ownerAt:at,job:actor.id === post.owner ? '' : 'r-'+post.id+'-'+at};
  }
  return {};
}

// All public and personal filters are bounded sorted-set reads. Only the small,
// encrypted summaries are loaded for a list or a private title search.
// The last key holds the summaries. Each ID belongs to exactly one of
// the preceding state indexes, with the ID itself as the sort score.
const PAGE = `
local n=#KEYS-1
local start,limit=tonumber(ARGV[1]),tonumber(ARGV[2])
local count=0
for i=1,n do count=count+redis.call('ZCARD',KEYS[i]) end
if start>=count then return {count,{}} end
local ids={}
if n==1 then
  ids=redis.call('ZREVRANGE',KEYS[1],start,start+limit-1)
else
  -- Find the first ID of a later page without reading every prior page.
  local upper='+inf'
  if start>0 then
    local lo,hi=1,1
    for i=1,n do
      local top=redis.call('ZREVRANGE',KEYS[i],0,0)
      hi=math.max(hi,tonumber(top[1]) or 0)
    end
    while lo<hi do
      local mid=lo+math.ceil((hi-lo)/2)
      local above=0
      for i=1,n do above=above+redis.call('ZCOUNT',KEYS[i],mid,'+inf') end
      if above>start then lo=mid else hi=mid-1 end
    end
    upper=lo
  end
  for i=1,n do
    local part=redis.call('ZREVRANGEBYSCORE',KEYS[i],upper,'-inf','LIMIT',0,limit)
    for _,id in ipairs(part) do table.insert(ids,id) end
  end
  table.sort(ids,function(a,b) return tonumber(a)>tonumber(b) end)
end
local rows={}
for i=1,math.min(limit,#ids) do
  local row=redis.call('HGET',KEYS[#KEYS],ids[i])
  if row then table.insert(rows,row) end
end
return {count,rows}`;
const EXACT = `
for i=1,#KEYS-1 do
  if redis.call('ZSCORE',KEYS[i],ARGV[1]) then
    return redis.call('HGET',KEYS[#KEYS],ARGV[1])
  end
end
return nil`;

// One sorted-set member per unread post. Committing a new reply changes its
// score, so an acknowledgment from a stale browser cannot clear that reply.
const UPDATES = `
return {redis.call('ZCARD',KEYS[1]),redis.call('ZREVRANGE',KEYS[1],0,49,'WITHSCORES')}`;
const SEEN = `
local score=redis.call('ZSCORE',KEYS[1],ARGV[1])
if score and tonumber(score)==tonumber(ARGV[2]) then
  return redis.call('ZREM',KEYS[1],ARGV[1])
end
return 0`;

// Compare the encrypted previous record to prevent concurrent replies or edits
// from replacing each other. Validate membership again before accepting a post.
const SAVE = `
${BIND}
${REMOVE}
${OUTBOX}
local old=tonumber(ARGV[5])
local lastIndex=3+old+tonumber(ARGV[8])
local staffUnread,ownerUnread=KEYS[lastIndex+1],KEYS[lastIndex+2]
local attachmentKeys={}
for i=lastIndex+3,queueStart-1 do table.insert(attachmentKeys,KEYS[i]) end
if ARGV[1]=='' then
  if redis.call('EXISTS',KEYS[1])==1 then return -1 end
elseif redis.call('GET',KEYS[1])~=ARGV[1] then
  return 0
end
if ARGV[3]~='' and #attachmentKeys>0 then
  if ARGV[6]~='' and redis.call('HGET',KEYS[3],ARGV[6])~=ARGV[7] then return -2 end
  local bindArgs={ARGV[2]}
  for i=12,#ARGV do table.insert(bindArgs,ARGV[i]) end
  local result=bind(attachmentKeys,bindArgs)
  if result~=1 then return result-2 end
end
for i=4,3+old do redis.call('ZREM',KEYS[i],ARGV[2]) end
if ARGV[3]=='' then
  remove(attachmentKeys,{ARGV[2]})
  redis.call('DEL',KEYS[1])
  redis.call('HDEL',KEYS[2],ARGV[2])
  redis.call('ZREM',staffUnread,ARGV[2])
  redis.call('ZREM',ownerUnread,ARGV[2])
  for i=12,#ARGV do forget(ARGV[i]) end
else
  redis.call('SET',KEYS[1],ARGV[3])
  redis.call('HSET',KEYS[2],ARGV[2],ARGV[4])
  for i=4+old,lastIndex do redis.call('ZADD',KEYS[i],ARGV[2],ARGV[2]) end
  if ARGV[9]~='' then redis.call('ZADD',staffUnread,ARGV[9],ARGV[2]) end
  if ARGV[10]~='' then redis.call('ZADD',ownerUnread,ARGV[10],ARGV[2]) end
  if ARGV[11]~='' then enqueue(ARGV[11],ARGV[10]~='' and ARGV[10] or ARGV[9]) end
end
return 1`;

class Board {
  constructor(config,redis,files) {
    this.config = config;
    this.redis = redis;
    this.files = files;
    this.ns = config.namespace;
    this.summaries = this.ns + ':summaries';
  }
  index(owner='',kind='',state='') {
    return [this.ns,'index',owner,kind,state].join(':');
  }
  indices(q) {
    if (!q) return [];
    const result = [];
    const kinds = q.kinds || [q.kind];
    for (const owner of ['',q.owner]) for (const kind of ['',...kinds]) for (const state of ['',q.state]) {
      result.push(this.index(owner,kind,state));
    }
    return result;
  }
  recordKey(id) {return this.ns + ':post:' + id;}
  unreadKey(owner) {return this.ns + ':unread:' + owner;}

  async updates(actor) {
    const [count,rows] = await this.redis.command('EVAL',UPDATES,1,this.unreadKey(actor.id));
    const items = [];
    for (let i=0;i<rows.length;i+=2) items.push({id:Number(rows[i]),at:Number(rows[i+1])});
    return {count,items};
  }

  async seen(actor,data) {
    keys(data,['action','id','at'],'알림');
    const id = validId(data.id);
    number(data.at,'알림 시각',1,Number.MAX_SAFE_INTEGER,false,true);
    const removed = await this.redis.command('EVAL',SEEN,1,this.unreadKey(actor.id),id,data.at);
    return {ok:true,seen:removed===1};
  }

  async list(actor,params) {
    const mine = params.get('mine') === '1';
    if (mine && !actor) fail('로그인 후 이용해 주세요.',401);
    const kind = params.get('kind') || '';
    const state = params.get('state') || '';
    const stage = params.get('stage') || '';
    const term = field(params.get('term') || '',100,true).toLowerCase();
    const page = validId(params.get('page') || 1);
    if (page > 1000000 || (kind && !KINDS.includes(kind)) || (state && !/^[0-9]$/.test(state)) ||
        (stage && (state || !/^[0-9]$/.test(stage) || !quoteStages[stage]))) fail('검색 조건을 확인해 주세요.');
    // Numeric state is still accepted by older clients. New clients filter by progress.
    const states = stage ? quoteStages[stage].states : [state];
    const lookup = (script,owner,...args)=>this.redis.command('EVAL',script,states.length+1,
      ...states.map(value=>this.index(owner,kind,value)),this.summaries,...args);
    const owner = mine ? actor.id : '';
    const start = (page-1)*PAGE_SIZE;
    if (!term) {
      const [count,rows] = await lookup(PAGE,owner,start,PAGE_SIZE);
      return {count,items:rows.map(raw=>visible(decrypt(raw,this.config.key),actor))};
    }

    const matches = new Map();
    if (/^#?\d{1,15}$/.test(term)) {
      const raw = await lookup(EXACT,owner,Number(term.replace('#','')));
      if (raw) {
        const row = visible(decrypt(raw,this.config.key),actor);
        matches.set(row.id,row);
      }
    }
    if (actor) {
      const [,rows] = await lookup(PAGE,mine || actor.admin ? owner : actor.id,0,SEARCH_LIMIT);
      for (const raw of rows) {
        const row = visible(decrypt(raw,this.config.key),actor);
        if (row.title?.toLowerCase().includes(term)) matches.set(row.id,row);
      }
    }
    return {count:matches.size,items:[...matches.values()].sort((a,b)=>b.id-a.id).slice(start,start+PAGE_SIZE)};
  }

  async load(actor,id) {
    const raw = await this.redis.command('GET',this.recordKey(validId(id)));
    if (!raw) fail('해당 게시글을 찾을 수 없습니다.',404);
    const post = decrypt(raw,this.config.key);
    if (post.id !== Number(id) || !(actor.admin || actor.id === post.owner)) forbidden();
    return {raw,post};
  }

  async read(actor,params) {
    const {post} = await this.load(actor,params.get('id'));
    if (params.has('file')) {
      const key = params.get('file');
      if (!post.files.some(file=>file.key===key) && post.order?.certificate.key !== key) forbidden();
      const index = params.get('index');
      if (!/^\d{1,3}$/.test(index)) fail('파일의 위치를 확인해 주세요.');
      return this.files.read(post.owner,post.id,key,Number(index));
    }
    const {details,items,files,replies,order} = post;
    return {...visible(post,actor),details,...(items ? {items} : {}),files,replies,...(order ? {order} : {})};
  }

  async save(actor,raw,previous,next,action,metadata=[]) {
    const {id,owner,files} = previous || next;
    const old = this.indices(previous);
    const updated = this.indices(next);
    const dbkeys = [this.recordKey(id),this.summaries,this.ns+':accounts',...old,...updated,
      this.unreadKey('staff'),this.unreadKey(owner)];
    const {staffAt='',ownerAt='',job=''} = eventFor(action,actor,next);
    // A post holds at most 100 replies. Use its server-side timestamps to
    // remove all matching jobs, including suspended and currently leased ones.
    if (!next) {
      metadata = ['q-'+id+'-'+previous.created,
        ...previous.replies.filter(r=>r.reviewer).map(r=>'r-'+id+'-'+r.created)];
      if (previous.order) metadata.push('o-'+id+'-'+previous.order.created);
      if (previous.order?.reportedAt) metadata.push('t-'+id+'-'+previous.order.reportedAt);
    }
    // Bind file reservations and post records together. A lost network response
    // cannot persist unclaimed files or leave deleted attachments behind.
    if (action === 'create' || action === 'order' || action === 'delete') {
      if (next) dbkeys.push(this.files.pending);
      const attachments = action === 'order' ? [next.order.certificate] :
        previous?.order ? [...files,previous.order.certificate] : files;
      dbkeys.push(this.files.usage,...attachments.map(({key})=>this.files.file(owner,key)));
    }
    dbkeys.push(...outboxKeys(this.ns));
    const saved = await this.redis.command('EVAL',SAVE,dbkeys.length,...dbkeys,raw,id,
      next ? encrypt(next,this.config.key) : '',next ? encrypt(summary(next),this.config.key) : '',
      old.length,actor.field || '',actor.raw || '',updated.length,staffAt,ownerAt,job,...metadata);
    return {saved,mailKey:job};
  }

  async create(actor,data) {
    const {post,fileKinds} = request(actor,data);
    const {files,raw} = await this.files.staged(actor.id,[...fileKinds.keys()]);
    // A customer can change the requested process after uploading. Recheck
    // server-stored file names before reserving a number or claiming any file.
    for (const file of files) {
      const kind = fileKinds.get(file.key);
      if (supported(kind,file.name)) continue;
      if (kind === 'pcb') fail('PCB 제작은 ZIP 파일만 등록할 수 있습니다.');
      fail(kind === 'print'
        ? '3D 프린팅은 STP, STEP, STL 파일만 등록할 수 있습니다.'
        : '선택한 제작 방식은 STP, STEP 파일만 등록할 수 있습니다.');
    }
    post.id = validId(await this.redis.command('INCR',this.ns+':sequence'));
    post.files = files;
    let saved,mailKey;
    try {
      ({saved,mailKey} = await this.save(actor,'',null,post,'create',raw));
    } catch (err) {
      // A lost HTTP response can follow a successful Redis transaction.
      const current = await this.redis.command('GET',this.recordKey(post.id));
      if (current && decrypt(current,this.config.key).owner === actor.id) {
        return {id:post.id,mailKey:actor.admin?'':'q-'+post.id+'-'+post.created};
      }
      throw err;
    }
    if (saved === -4) fail('첨부파일 용량은 합계 20MB까지 가능합니다.',413);
    if (saved !== 1) fail('로그인 또는 첨부파일 상태를 다시 확인해 주세요.',409);
    return {id:post.id,mailKey};
  }

  async prepareOrder(actor,post,data) {
    if (actor.admin || post.owner !== actor.id) forbidden();
    if (post.order) fail('이미 발주가 접수된 견적입니다.',409);
    if (data.agree !== true) fail('발주 내용과 사업자등록증 제출에 동의해 주세요.');
    if (!['transfer','card'].includes(data.payment)) fail('결제 방법을 선택해 주세요.');
    if (data.payment === 'transfer' && Object.hasOwn(data,'card')) fail('계좌이체 발주에 카드 결제 정보를 포함할 수 없습니다.');
    const card = data.payment === 'card' ? cardContact(data.card) : null;
    number(data.quoteAt,'견적 시각',1,Number.MAX_SAFE_INTEGER,false,true);
    uuid(data.certificate,'사업자등록증');
    const quote = post.replies.findLast(r=>r.reviewer === true && r.amount > 0);
    if (!quote || post.state !== 2) fail('견적 금액이 등록된 후 발주할 수 있습니다.',409);
    if (quote.created !== data.quoteAt) fail('견적이 변경되었습니다. 최신 견적을 다시 확인해 주세요.',409);
    const {files:[certificate],raw} = await this.files.stagedCertificate(actor.id,data.certificate);
    const {key,name,size} = certificate;
    // A request never moves funds. Staff must verify the payment first.
    const created = nextEvent(post);
    post.order = {created,quoteAt:quote.created,amount:quote.amount,lead:quote.lead || '',
      payment:data.payment,...(card ? {card} : {}),certificate:{key,name,size},
      confirmedAt:null,productionAt:null,paidAt:null,reportedAt:null};
    if (card?.method==='mtouch') post.order.trackId=track(post.id);
    post.state = 3;
    return raw;
  }

  // Only called after the server-to-server status check. This is deliberately
  // not a generic update action. Race the browser and webhook against the same
  // record revision and write paid + production timestamps atomically.
  async recordApproval(actor,id,trackId,amount,trxId) {
    for (let attempt=0;attempt<4;attempt++) {
      const {raw,post}=await this.load(actor,id);
      const o=post.order;
      if (o?.payment!=='card' || o.card?.method!=='mtouch' || o.trackId!==trackId ||
          o.amount!==amount) fail('발주 내역이 변경됐습니다.',409);
      if (o.trxId===trxId && o.paidAt && o.productionAt) return {ok:true};
      if (post.state!==3 || o.paidAt || o.productionAt) fail('이미 처리된 발주입니다.',409);
      const previous=summary(post);
      o.trxId=trxId;
      o.paidAt=o.confirmedAt=nextEvent(post);
      o.productionAt=nextEvent(post);
      o.card={method:'mtouch'};
      post.state=5;
      const {saved}=await this.save(actor,raw,previous,post,'mtouchPaid');
      if (saved===1) return {ok:true};
    }
    fail('발주 내역이 변경됐습니다. 승인 결과를 다시 확인해 주세요.',409);
  }

  async update(actor,data) {
    const {action} = data;
    const allowed = ['action','id'];
    if (action === 'reply') allowed.push('message','amount','lead','usdTotal','lines','vat','discount');
    if (action === 'order') allowed.push('quoteAt','certificate','payment','card','agree');
    keys(data,allowed,'게시글');
    const id = validId(data.id);
    for (let attempt=0;attempt<4;attempt++) {
      const {raw,post} = await this.load(actor,id);
      const before = action === 'delete' ? post : summary(post);
      let metadata = [];
      if (action === 'order') {
        metadata = await this.prepareOrder(actor,post,data);
      } else if (action === 'reportTransfer') {
        if (actor.admin || post.owner !== actor.id) forbidden();
        if (![3,4].includes(post.state) || post.order?.payment !== 'transfer' || post.order.paidAt || post.order.reportedAt) {
          fail('이체 완료를 알릴 수 있는 발주가 없습니다.',409);
        }
        // The customer's report is distinct from a staff deposit check.
        post.order.reportedAt = nextEvent(post);
        post.state = 6;
      } else if (action === 'confirmOrder') {
        if (!actor.admin) forbidden();
        if (post.state !== 3 || post.order?.payment !== 'transfer' || post.order.confirmedAt) fail('확인 대기 중인 발주가 없습니다.',409);
        post.order.confirmedAt = nextEvent(post);
        post.state = 4;
      } else if (action === 'startProduction') {
        if (!actor.admin) forbidden();
        const {order} = post;
        const transfer = order?.payment === 'transfer' && order.reportedAt && order.paidAt > order.reportedAt;
        const card = order?.payment === 'card' && order.confirmedAt === order.paidAt && order.paidAt > order.created;
        if (post.state !== 7 || !order?.paidAt || order.productionAt || (!transfer && !card)) {
          fail('결제가 확인된 발주만 제조를 시작할 수 있습니다.',409);
        }
        // Discard card payment contacts in the same transaction as the production start.
        if (card) order.card = {method:order.card.method};
        order.productionAt = nextEvent(post);
        post.state = 5;
      } else if (action === 'shipOrder') {
        if (!actor.admin) forbidden();
        if (post.state !== 5 || !post.order?.productionAt || !post.order.paidAt || post.order.shippedAt) {
          fail('결제가 확인된 제조중 주문만 배송을 시작할 수 있습니다.',409);
        }
        post.order.shippedAt = nextEvent(post);
        post.state = 8;
      } else if (action === 'completeOrder') {
        if (!actor.admin) forbidden();
        if (post.state !== 8 || !post.order?.shippedAt || post.order.completedAt) {
          fail('배송중인 주문만 거래를 완료할 수 있습니다.',409);
        }
        post.order.completedAt = nextEvent(post);
        post.state = 9;
      } else if (action === 'confirmAndStart') {
        if (!actor.admin) forbidden();
        const o=post.order;
        if (post.state!==3 || o?.payment!=='card' || o.card?.method!=='manual' || o.paidAt || o.productionAt) {
          fail('수기 승인 확인 대기 중인 발주가 없습니다.',409);
        }
        o.paidAt=o.confirmedAt=nextEvent(post);
        o.productionAt=nextEvent(post);
        o.card={method:'manual'};
        post.state=5;
      } else if (action === 'confirmPayment') {
        if (!actor.admin) forbidden();
        if (post.order?.card?.method==='mtouch') fail('엠터치 승인 내역을 확인해 주세요.',409);
        const transfer = post.order?.payment === 'transfer' && post.state === 6 &&
          post.order.reportedAt && !post.order.productionAt;
        const card = post.order?.payment === 'card';
        const pendingCard = card && post.state === 3 && !post.order.confirmedAt && !post.order.productionAt;
        // Older card orders already started production when placed. Keep that history.
        const startedCard = card && post.state === 5 && post.order.productionAt;
        if ((!transfer && !pendingCard && !startedCard) || post.order.paidAt) fail('결제 확인을 기다리는 발주가 없습니다.',409);
        post.order.paidAt = nextEvent(post);
        if (transfer || pendingCard) {
          post.order.confirmedAt ??= post.order.paidAt;
          post.state = 7;
        }
      } else if (action === 'review') {
        if (!actor.admin) forbidden();
        if (post.state !== 0) return {ok:true};
        post.state = 1;
      } else if (action === 'reply') {
        if (post.replies.length >= 100) fail('답글은 게시글당 100개까지 등록할 수 있습니다.');
        const reply = {message:field(data.message,3000),reviewer:actor.admin,created:nextEvent(post)};
        const convert = Object.hasOwn(data,'usdTotal');
        const itemized = Object.hasOwn(data,'lines');
        const adjusted = Object.hasOwn(data,'vat') || Object.hasOwn(data,'discount');
        if (itemized || adjusted || convert || data.amount != null || data.lead) {
          if (!actor.admin) forbidden();
          if (post.order) fail('발주가 접수된 후에는 견적 금액을 변경할 수 없습니다.',409);
          number(data.amount,'견적 금액',1,MAX_WON,false,true);
          if ((itemized && convert) || (adjusted && !itemized)) fail('요청 형식을 확인해 주세요.');
          if (convert && post.kinds?.some(kind=>kind !== 'print' && kind !== 'cnc')) {
            fail('이 제작 방식은 원화 견적만 등록할 수 있습니다.');
          }
          if (itemized) {
            reply.lines = quoteLines(data);
            if (Object.hasOwn(data,'vat')) reply.vat = data.vat;
            if (Object.hasOwn(data,'discount')) reply.discount = data.discount;
          }
          reply.amount = convert
            ? await new Pricing(this.config,this.redis).verify(actor,post.kind,data.usdTotal,data.amount)
            : data.amount;
          reply.lead = field(data.lead,80,true);
          post.state = 2;
        } else if (actor.admin) {
          post.state = Math.max(1,post.state);
        }
        post.replies.push(reply);
      } else if (action === 'delete') {
        if (post.order && !actor.admin) fail('발주가 접수된 글은 담당자에게 삭제를 요청해 주세요.',403);
        if (post.order?.card?.method==='mtouch' && !post.order.paidAt &&
            Date.now()-post.order.created<15*60*1000) fail('결제 진행 중에는 발주를 삭제할 수 없습니다.',409);
      } else {
        fail('지원하지 않는 작업입니다.');
      }
      const {saved,mailKey} = await this.save(actor,raw,before,action === 'delete' ? null : post,action,metadata);
      if (saved === 1) return {ok:true,mailKey};
      if (saved < 0) fail('로그인 상태와 사업자등록증 첨부 파일을 다시 확인해 주세요.',409);
    }
    fail('다른 사용자가 글을 변경했습니다. 새로고침 후 다시 시도해 주세요.',409);
  }
}
module.exports = {Board};
