'use strict';
const http=require('node:http');
const {randomBytes,timingSafeEqual}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {CountySession,PortalError,validSpec}=require('./county.js');
const towns=require('../data/sections.json');

const ORIGIN='https://pingtung-land-value.vercel.app';
const ADDRESS='127.0.0.1',PORT=17168;
const MAX_BYTES=1024,MAX_TABS=12,IDLE=15*60000,INTERVAL=1100;
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

function validQuery(input) {
  const {spec,answer,refresh}=input;
  return Object.keys(input).every(k=>['tab','spec','token','answer','refresh'].includes(k)) &&
    validSpec(spec) && Object.keys(spec).length===4 &&
    (answer===undefined || (typeof answer==='string' && /^[0-9a-zA-Z-]{1,6}$/.test(answer))) &&
    (refresh===undefined || (typeof refresh==='boolean' && !(refresh && answer)));
}

// Only the live page gets a per-tab capability. No files, URL forwarding,
// county cookies or credentials are exchanged with the web app.
function createServer({newClient=()=>new CountySession(towns),now=Date.now,wait=delay}={}) {
  const tabs=new Map();
  let active=false,next=0,opened=0,reset=0;
  function sweep() {
    const t=now();
    for(const [tab,c] of tabs) if(t-c.used>=IDLE) tabs.delete(tab);
    if(t>=reset){opened=0;reset=t+60000}
  }
  const server=http.createServer({requestTimeout:10000,headersTimeout:10000,maxHeaderSize:8192},async(req,res)=>{
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Vary','Origin, Access-Control-Request-Method, Access-Control-Request-Headers, Access-Control-Request-Private-Network');
    const send=(status,body)=>{res.statusCode=status;res.end(JSON.stringify(body))};
    const fail=(status,error)=>send(status,{error});
    const h=req.headers;
    if(req.socket.remoteAddress!==ADDRESS || h.host!==ADDRESS+':'+req.socket.localPort ||
       req.headersDistinct.host?.length!==1 || h.origin!==ORIGIN ||
       h.cookie!==undefined || h.authorization!==undefined || h['proxy-authorization']!==undefined)
      return fail(403,'請從正式查詢網站使用本機連線。');
    if(req.url!=='/county') return fail(404,'找不到服務。');
    if(req.method==='OPTIONS'){
      const privateNetwork=h['access-control-request-private-network'];
      if(h['access-control-request-method']!=='POST' ||
         h['access-control-request-headers']?.trim().toLowerCase()!=='content-type' ||
         (privateNetwork!==undefined && privateNetwork!=='true')) return fail(403,'不支援此連線方式。');
      res.setHeader('Access-Control-Allow-Origin',ORIGIN);
      res.setHeader('Access-Control-Allow-Methods','POST');
      res.setHeader('Access-Control-Allow-Headers','Content-Type');
      if(privateNetwork==='true') res.setHeader('Access-Control-Allow-Private-Network','true');
      res.statusCode=204;
      return res.end();
    }
    if(req.method!=='POST') return fail(405,'僅接受查詢表單。');
    res.setHeader('Access-Control-Allow-Origin',ORIGIN);
    if(req.headersDistinct['content-type']?.length!==1 || h['content-encoding']!==undefined ||
       !/^application\/json(?:;\s*charset=utf-8)?$/i.test(h['content-type']))
      return fail(415,'請使用網頁查詢。');
    let input;
    try {
      if(Number(h['content-length'])>MAX_BYTES) return fail(413,'查詢內容過長。');
      const chunks=[];
      let size=0;
      for await(const chunk of req){
        size+=chunk.length;
        if(size>MAX_BYTES) return fail(413,'查詢內容過長。');
        chunks.push(chunk);
      }
      input=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {return fail(400,'無效的查詢。')}
    const {tab,token,spec,answer,refresh}=input||{};
    if(typeof tab!=='string' || !UUID.test(tab)) return fail(400,'分頁格式錯誤。');
    if(active) return fail(429,'本機查詢進行中，請稍後再試。');
    sweep();
    if(input.connect===true){
      if(Object.keys(input).length!==2) return fail(400,'請重新連線。');
      if(opened>=24 || (!tabs.has(tab) && tabs.size>=MAX_TABS))
        return fail(429,'本機連線過多，請稍後再試。');
      opened++;
      const key=randomBytes(32);
      tabs.set(tab,{key,used:now(),client:null,prompt:false});
      return send(200,{service:'pt-land-v1',token:key.toString('hex')});
    }
    const c=tabs.get(tab);
    if(!c || typeof token!=='string' || !/^[0-9a-f]{64}$/.test(token) ||
       !timingSafeEqual(c.key,Buffer.from(token,'hex')))
      return fail(401,'本機連線已失效，請再按「使用本機連線」。');
    if(!validQuery(input)) return fail(400,'請確認地號、段碼、基期及驗證格式。');
    if((answer || refresh) && !c.prompt) return fail(409,'請重新取得驗證圖。');
    active=true;
    try {
      const pause=next-now();
      if(pause>0) await wait(pause);
      if(res.destroyed) return;
      c.client??=newClient();
      const result=await c.client.lookup(spec,{answer,refresh});
      c.prompt=!!result.image;
      send(200,result);
    } catch(e) {
      c.client=null;
      c.prompt=false;
      fail(503,e instanceof PortalError?e.message:'縣府連線中斷或逾時，請稍後續查。');
    } finally {
      active=false;
      c.used=now();
      next=c.used+INTERVAL;
    }
  });
  server.maxConnections=24;
  const cleanup=setInterval(()=>{if(!active) sweep()},60000);
  cleanup.unref();
  server.on('close',()=>{clearInterval(cleanup);tabs.clear()});
  return server;
}

if(require.main===module){
  const server=createServer();
  server.on('error',e=>{
    console.error(e.code==='EADDRINUSE'
      ?'本機連接埠 17168 已在使用中。若已開啟小幫手，請回到查詢網站按「使用本機連線」。'
      :'本機查詢小幫手啟動失敗，請確認本機網路設定。');
    process.exitCode=1;
  });
  server.listen(PORT,ADDRESS,()=>{
    console.log('請回到 '+ORIGIN+' 按「使用本機連線」，查詢時保留此視窗，關閉即停止。');
  });
}
module.exports={createServer};
