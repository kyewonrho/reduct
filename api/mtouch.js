'use strict';

// The provider may deliver form-encoded NOTI or the JSON checkout callback.
// Both are untrusted signals. Verify the full approval at MTouch before
// acknowledging the notification, including when the customer closed the tab.
const Security=require('../lib/project-hub/security');
const {Redis}=require('../lib/project-hub/store');
const {Members,boardConfig}=require('../lib/quotes/members');
const {Board}=require('../lib/quotes/board');
const {MTouch,ticket}=require('../lib/quotes/mtouch');

async function parse(req) {
  const type=String(req.headers['content-type']||'').split(';')[0].trim().toLowerCase();
  const form=type==='application/x-www-form-urlencoded';
  if (!form && type!=='application/json') return null;
  const limit=32768;
  if (Number(req.headers['content-length'])>limit) return null;
  let v=req.body;
  if (v===undefined) {
    const bytes=[];
    let size=0;
    for await (const b of req) {
      size+=b.length;
      if (size>limit) return null;
      bytes.push(b);
    }
    v=Buffer.concat(bytes);
  }
  if (Buffer.isBuffer(v)) v=v.toString('utf8');
  if (typeof v==='string') {
    if (Buffer.byteLength(v)>limit) return null;
    v=form ? Object.fromEntries(new URLSearchParams(v)) : JSON.parse(v);
  }
  if (!v || typeof v!=='object' || Array.isArray(v) || Buffer.byteLength(JSON.stringify(v))>limit) return null;
  if (v.pay && v.result?.resultCd!=='0000') return null;
  if (!v.pay && v.trxType!=='PAY') return null;
  const {trackId,trxId,amount}=v.pay||v;
  const id=ticket(trackId);
  return id ? {id,trackId,trxId,amount} : null;
}

function createHandler(deps={}) {
  return async(req,res)=>{
    function send(status) {
      res.statusCode=status;
      res.setHeader('Content-Type','text/plain; charset=utf-8');
      res.setHeader('Cache-Control','no-store');
      res.end(status===200?'OK':'');
    }
    if (req.method!=='POST') return send(405);
    const notice=await parse(req).catch(()=>null);
    if (!notice) return send(400);
    try {
      const hub=(deps.configuration||Security.configuration)();
      const config=boardConfig(hub);
      const redis=deps.redis||new Redis(config);
      const members=new Members(hub,config,redis);
      const board=new Board(config,redis);
      const gateway=new MTouch(config,redis,deps.mtouch);
      const {id,trxId}=notice;
      await gateway.verify({admin:true,id:'mtouch'},{action:'mtouchVerify',id,trxId},board,members,notice);
      return send(200);
    } catch {return send(409);}
  };
}

module.exports=createHandler();
module.exports.createHandler=createHandler;
module.exports.parse=parse;
