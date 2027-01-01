'use strict';
// Shared between the Pages Worker and Node. The host adapters handle I/O and secrets.
const encoder=new TextEncoder(),decoder=new TextDecoder();
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const MAX_BYTES=32768;
const INTERVAL=1100;

// Never return raw fetch errors. They can include the county's form URL.
function failureMessage(e,PortalError) {
  if(e instanceof PortalError) return e.message;
  const codes=[e?.code,e?.cause?.code,e?.cause?.errors?.[0]?.code];
  const has=(...items)=>items.some(code=>codes.includes(code));
  if(e?.name==='TimeoutError' || has('UND_ERR_CONNECT_TIMEOUT','ETIMEDOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'))
    return '網站連線至屏東縣府逾時，請稍後續查。若持續逾時，請至縣府手查頁確認。';
  if(has('EAI_AGAIN','ENOTFOUND')) return '網站暫時無法解析屏東縣府的網址，請稍後續查。';
  if(has('ECONNREFUSED','ECONNRESET','UND_ERR_SOCKET')) return '網站與屏東縣府的連線中斷，請稍後續查。';
  if(has('UNABLE_TO_VERIFY_LEAF_SIGNATURE','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
    'CERT_HAS_EXPIRED','ERR_TLS_CERT_ALTNAME_INVALID')) return '無法驗證屏東縣府的網站憑證，已暫停查詢。';
  return '縣府服務連線失敗，請稍後續查。';
}

// An opaque continuation is held in tab memory only. Bind it to this origin
// and tab. The portal's original verification deadline never slides.
async function seal(state,key,additionalData) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},
    key,encoder.encode(JSON.stringify(state))));
  // Preserve the deployed v1 wire format, nonce + tag + ciphertext.
  if(encrypted.length+12>23000) return null;
  const raw=String.fromCharCode(...iv,...encrypted.subarray(-16),...encrypted.subarray(0,-16));
  return btoa(raw).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
async function read(token,key,additionalData) {
  const raw=atob(token.replaceAll('-','+').replaceAll('_','/'));
  if(raw.length<29) throw new Error('invalid state');
  const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
  const encrypted=new Uint8Array(bytes.length-12);
  encrypted.set(bytes.subarray(28));
  encrypted.set(bytes.subarray(12,28),encrypted.length-16);
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.subarray(0,12),additionalData},key,encrypted);
  return JSON.parse(decoder.decode(plain));
}
function allowed(input,validSpec) {
  if(!input || typeof input!=='object') return false;
  const {tab,spec,answer,refresh,continuation}=input;
  return typeof tab==='string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(tab) &&
    validSpec(spec) && Object.keys(spec).length===4 &&
    Object.keys(input).every(k=>['tab','spec','answer','refresh','continuation'].includes(k)) &&
    (answer===undefined || (typeof answer==='string' && /^[0-9A-Za-z-]{1,6}$/.test(answer))) &&
    (refresh===undefined || typeof refresh==='boolean') &&
    (continuation===undefined || (typeof continuation==='string' && /^[a-zA-Z0-9_-]+$/.test(continuation)));
}
function createService({county,towns,request=fetch,now=Date.now,wait=delay,dev=false}) {
  const {CountySession,PortalError,validSpec}=county;
  let active=false,next=0;
  return async function handle({method,origin,host,contentType,contentLength,secret,readBody,aborted}) {
    const fail=(status,error)=>({status,body:{error}});
    if(method!=='POST') return fail(405,'僅接受查詢表單。');
    if(!host || (origin!=='https://'+host &&
        !(dev && /^(localhost|127\.0\.0\.1):\d+$/.test(host) && origin==='http://'+host)))
      return fail(403,'請使用本站查詢頁。');
    if(contentType?.split(';')[0]!=='application/json') return fail(415,'請使用網頁查詢。');
    if(typeof secret!=='string' || !/^[a-f0-9]{64}$/i.test(secret))
      return fail(503,'尚未設定縣府直查服務，請通知網站管理員。');
    if(Number(contentLength)>MAX_BYTES) return fail(413,'查詢內容過大。');
    let body;
    try {
      body=await readBody(MAX_BYTES);
      if(!allowed(body,validSpec) || encoder.encode(JSON.stringify(body)).length>MAX_BYTES)
        return fail(400,'請確認地號、基期及驗證格式。');
    } catch {return fail(400,'查詢內容無法讀取。')}
    const key=await crypto.subtle.importKey('raw',Uint8Array.from(secret.match(/../g),x=>parseInt(x,16)),
      'AES-GCM',false,['encrypt','decrypt']);
    const {spec,tab,continuation}=body;
    const aad=encoder.encode('pt-v1|'+origin+'|'+tab);
    const client=new CountySession(towns,request);
    let startAt=0;
    if(continuation) {
      try {
        const state=await read(continuation,key,aad);
        if(now()-state.saved<15*60000) {
          client.restore(state.portal);
          startAt=Math.max(startAt,state.saved+INTERVAL);
        }
      } catch {return fail(409,'驗證狀態已失效，請按續查重新驗證。')}
    }
    if(active) return fail(429,'網站正在處理其他查詢，請稍後續查。');
    active=true;
    try {
      const cooldown=Math.min(INTERVAL,Math.max(0,Math.max(startAt,next)-now()));
      if(cooldown) await wait(cooldown);
      if(aborted()) return fail(499,'查詢已取消。');
      const result=await client.lookup(spec,{answer:body.answer,refresh:body.refresh});
      const token=await seal({saved:now(),portal:client.snapshot()},key,aad);
      if(!token) return fail(503,'縣府回應過大，請暫停後重試。');
      return {status:200,body:{...result,continuation:token}};
    } catch(e) {
      return fail(503,failureMessage(e,PortalError));
    } finally {
      active=false;
      next=now()+INTERVAL;
    }
  };
}
module.exports={createService};
