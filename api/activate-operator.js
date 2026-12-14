'use strict';
// Temporary, single-use production provisioning. The commitment matches just
// one precomputed, independently salted verifier. There is no reset action.
const {createHash}=require('node:crypto');
const Security=require('../lib/project-hub/security');
const {Redis}=require('../lib/project-hub/store');
const {boardConfig}=require('../lib/quotes/members');
module.exports=async function(req,res){
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Type','application/json');
  const fail=code=>{res.statusCode=code;res.end('{}');};
  if(req.method!=='POST')return fail(405);
  if(process.env.VERCEL_ENV==='preview')return fail(403);
  if(!String(req.headers['content-type']).toLowerCase().startsWith('application/json'))return fail(415);
  if(Number(req.headers['content-length'])>512)return fail(413);
  try{
    Security.checkOrigin(req);
    if(req.headers.origin!=='https://www.reduct.co.kr')return fail(403);
    let b=req.body;
    if (b===undefined) {
      let chunks=[],size=0;
      for await(const chunk of req){
        if((size+=chunk.length)>512)return fail(413);
        chunks.push(chunk);
      }
      b=Buffer.concat(chunks);
    }
    if(Buffer.isBuffer(b))b=b.toString('utf8');
    if(typeof b==='string')b=JSON.parse(b);
    if(!b || typeof b!=='object')return fail(400);
    const account={username:b.username,salt:b.salt,hash:b.hash,version:b.version};
    if(createHash('sha256').update(JSON.stringify(account)).digest('hex')!=='569756129260801cffeb893482707e4f22ad4671ddaeb983ee7ecff3e0109b62')return fail(422);
    const config=boardConfig(Security.configuration());
    const created=await new Redis(config).command('SET',config.namespace+':operator',Security.encrypt(account,config.key),'NX');
    if(created!=='OK')return fail(409);
    res.statusCode=201;
    res.end('{"created":true}');
  }catch(e){fail(e.status || 500);}
};
