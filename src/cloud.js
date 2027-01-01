'use strict';
const {createCipheriv,createDecipheriv,randomBytes}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {CountySession,PortalError,validSpec}=require('./county.js');
const towns=require('../data/sections.json');
const MAX_BYTES=32768;
const INTERVAL=1100;

// Never return raw fetch errors. They can include the county's form URL.
function failureMessage(e) {
  if(e instanceof PortalError) return e.message;
  const codes=[e?.code,e?.cause?.code,e?.cause?.errors?.[0]?.code];
  const has=(...items)=>items.some(code=>codes.includes(code));
  if(e?.name==='TimeoutError' || has('UND_ERR_CONNECT_TIMEOUT','ETIMEDOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'))
    return '網站連線至屏東縣府逾時，請稍後續查。若持續逾時，請改用本機版或縣府手查。';
  if(has('EAI_AGAIN','ENOTFOUND')) return '網站暫時無法解析屏東縣府的網址，請稍後續查。';
  if(has('ECONNREFUSED','ECONNRESET','UND_ERR_SOCKET')) return '網站與屏東縣府的連線中斷，請稍後續查。';
  if(has('UNABLE_TO_VERIFY_LEAF_SIGNATURE','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
    'CERT_HAS_EXPIRED','ERR_TLS_CERT_ALTNAME_INVALID')) return '無法驗證屏東縣府的網站憑證，已暫停查詢。';
  return '縣府服務連線失敗，請稍後續查。';
}

// An opaque continuation is held in tab memory only. Bind it to this origin
// and tab. The portal's original verification deadline never slides.
function seal(state,key,aad) {
  const nonce=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(aad);
  const data=Buffer.concat([cipher.update(JSON.stringify(state),'utf8'),cipher.final()]);
  return Buffer.concat([nonce,cipher.getAuthTag(),data]).toString('base64url');
}
function read(token,key,aad) {
  const data=Buffer.from(token,'base64url');
  const cipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
  cipher.setAAD(aad);
  cipher.setAuthTag(data.subarray(12,28));
  const json=Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]);
  return JSON.parse(json.toString('utf8'));
}
function allowed(input) {
  if(!input || typeof input!=='object') return false;
  const {tab,spec,answer,refresh,continuation}=input;
  return typeof tab==='string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(tab) &&
    validSpec(spec) && Object.keys(spec).length===4 &&
    Object.keys(input).every(k=>['tab','spec','answer','refresh','continuation'].includes(k)) &&
    (answer===undefined || (typeof answer==='string' && /^[0-9A-Za-z-]{1,6}$/.test(answer))) &&
    (refresh===undefined || typeof refresh==='boolean') &&
    (continuation===undefined || (typeof continuation==='string' && /^[a-zA-Z0-9_-]+$/.test(continuation)));
}
function createHandler({request=fetch,now=Date.now,wait=delay,secret=process.env.COUNTY_SESSION_SECRET}={}) {
  const key=typeof secret==='string' && /^[a-f0-9]{64}$/i.test(secret)?Buffer.from(secret,'hex'):null;
  let active=false,next=0;
  return async function county(req,res) {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options','nosniff');
    const send=(status,body)=>{res.statusCode=status;res.end(JSON.stringify(body))};
    const fail=(status,error)=>send(status,{error});
    if(req.method!=='POST') return fail(405,'僅接受查詢表單。');
    const {origin,host}=req.headers;
    if(!host || (origin!=='https://'+host &&
        !(process.env.VERCEL_ENV!=='production' && /^(localhost|127\.0\.0\.1):\d+$/.test(host) && origin==='http://'+host)))
      return fail(403,'請使用本站查詢頁。');
    if(req.headers['content-type']?.split(';')[0]!=='application/json') return fail(415,'請使用網頁查詢。');
    if(!key) return fail(503,'尚未設定縣府直查服務。請設定 COUNTY_SESSION_SECRET 並重新部署，或另選年度檔。');
    let body;
    try {
      if(Number(req.headers['content-length'])>MAX_BYTES) return fail(413,'查詢內容過大。');
      body=req.body;
      if(!allowed(body) || Buffer.byteLength(JSON.stringify(body))>MAX_BYTES) return fail(400,'請確認地號、基期及驗證格式。');
    } catch {return fail(400,'查詢內容無法讀取。')}
    const {spec,tab,continuation}=body;
    const aad=Buffer.from('pt-v1|'+origin+'|'+tab);
    const client=new CountySession(towns,request);
    let startAt=next;
    if(continuation) {
      try {
        const state=read(continuation,key,aad);
        if(now()-state.saved<15*60000) {
          client.restore(state.portal);
          startAt=Math.max(startAt,state.saved+INTERVAL);
        }
      } catch {return fail(409,'驗證狀態已失效，請按續查重新驗證。')}
    }
    if(active) return fail(429,'網站正在處理其他查詢，請稍後續查。');
    active=true;
    try {
      const cooldown=Math.min(INTERVAL,Math.max(0,startAt-now()));
      if(cooldown) await wait(cooldown);
      if(res.destroyed) return;
      const result=await client.lookup(spec,{answer:body.answer,refresh:body.refresh});
      const token=seal({saved:now(),portal:client.snapshot()},key,aad);
      if(token.length>MAX_BYTES-1024) return fail(503,'縣府回應過大，請暫停後重試。');
      return send(200,{...result,continuation:token});
    } catch(e) {
      return fail(503,failureMessage(e));
    } finally {
      active=false;
      next=now()+INTERVAL;
    }
  };
}
module.exports={createHandler};
