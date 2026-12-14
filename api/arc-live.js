// ARC AI. Authenticated, memory-only relay. Audio, text and turn history are encrypted by the endpoints.
const {createServer}=require('node:http');
const {createHash,randomUUID,timingSafeEqual}=require('node:crypto');
const {WebSocketServer,WebSocket}=require('ws');
const server=createServer((_req,res)=>{res.writeHead(426,{'Cache-Control':'no-store','X-Robots-Tag':'noindex'});res.end()});
const wss=new WebSocketServer({noServer:true,perMessageDeflate:false,maxPayload:420000});
const origins=new Set(['https://reduct.co.kr','https://reduct-tan.vercel.app']);
const clients=new Map(),engines=new Set();
const keys={station:'f5000aeb739e97f3c1b81dbf18d594a24d45ecff7ee1d45fdb009423ef8da3ad',browser:'e8ea8c117a9a885061b20f9ef1282ecd2d80c649fe1788a63728627ff4ed4e9a'};
const send=(ws,data)=>{if(ws.readyState===WebSocket.OPEN&&ws.bufferedAmount<1048576)ws.send(JSON.stringify(data));else ws.terminate()};
server.on('upgrade',(req,socket,head)=>{
 if(!origins.has(req.headers.origin)||req.url.split('?')[0]!=='/api/arc-live'||req.url.includes('?')||wss.clients.size>=32)return socket.destroy();
 wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws))
});
wss.on('connection',ws=>{
 let role='',id=randomUUID(),n=0,since=Date.now();
 const timer=setTimeout(()=>ws.close(1008),6000);
 const age=setTimeout(()=>ws.close(1001),271000);
 ws.on('error',()=>ws.terminate());
 ws.on('message',raw=>{
  try{
   if(!role&&raw.length>200)return ws.close(1008);
   const m=JSON.parse(raw.toString());
   if(!m||typeof m!=='object')return ws.close(1008);
   if(!role){
    if(!['browser','station'].includes(m.role)||typeof m.token!=='string'||m.token.length!==64||
       !timingSafeEqual(createHash('sha256').update(m.token).digest(),Buffer.from(keys[m.role],'hex')))return ws.close(1008);
    clearTimeout(timer);role=m.role;
    if(role==='station'){
      engines.add(ws);send(ws,{t:'linked'});for(const c of clients.values())send(c,{t:'ready'});
    }else{clients.set(id,ws);send(ws,{t:engines.size?'ready':'offline'})}
    return
   }
   if(m.t==='ping')return send(ws,{t:'pong'});
   if(Date.now()-since>10000){since=Date.now();n=0}
   if(++n>(role==='station'?1800:28)||typeof m.job!=='string'||!/^[a-f0-9-]{36}$/.test(m.job)||typeof m.box!=='string'||m.box.length>408000)return ws.close(1008);
   if(role==='station'){
    const c=clients.get(m.to);
    if(c)send(c,{t:'data',job:m.job,box:m.box});
   }else{
    const peer=Array.from(engines).at(-1);
    if(!peer)return send(ws,{t:'offline'});
    send(peer,{t:'data',to:id,job:m.job,box:m.box});
   }
  }catch{ws.close(1008)}
 });
 ws.on('close',()=>{
  clearTimeout(timer);clearTimeout(age);
  if(role==='station'){
   engines.delete(ws);if(!engines.size)for(const c of clients.values())send(c,{t:'offline'});
  }else clients.delete(id)
 })
});
module.exports=server;

