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
  const fail=()=>{res.statusCode=404;res.end('{}');};
  if (req.method!=='POST'||req.headers.host!=='www.reduct.co.kr'||
    req.headers.origin!=='https://www.reduct.co.kr'||req.headers['content-type']!=='application/json'||
    Number(req.headers['content-length'])>512||process.env.VERCEL_ENV==='preview')return fail();
  try{
    const b=typeof req.body==='string'?JSON.parse(req.body):req.body;
    const account={username:b.username,salt:b.salt,hash:b.hash,version:b.version};
    if(createHash('sha256').update(JSON.stringify(account)).digest('hex')!=='569756129260801cffeb893482707e4f22ad4671ddaeb983ee7ecff3e0109b62')return fail();
    const config=boardConfig(Security.configuration());
    const created=await new Redis(config).command('SET',config.namespace+':operator',Security.encrypt(account,config.key),'NX');
    if(created!=='OK')return fail();
    res.statusCode=201;
    res.end('{"created":true}');
  }catch{fail();}
};
