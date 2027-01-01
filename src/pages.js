'use strict';
// No Node compatibility flags, persistent session storage or third-party dependencies.
async function readBody(request,limit) {
  const reader=request.body.getReader();
  const bytes=new Uint8Array(limit);
  let offset=0;
  while(true){
    const {value,done}=await reader.read();
    if(done) break;
    if(value.length+offset>limit) {
      await reader.cancel();
      throw new Error('Request too large');
    }
    bytes.set(value,offset);
    offset+=value.length;
  }
  return JSON.parse(new TextDecoder().decode(bytes.subarray(0,offset)));
}

function createWorker({createService,county,towns}) {
  const serve=createService({county,towns,request:(url,options)=>fetch(url,{...options,cache:'no-store'})});
  return {
    async fetch(request,env) {
      const target=new URL(request.url);
      if(target.pathname!=='/api/county') return env.ASSETS.fetch(request);
      const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
        'Content-Type':'application/json; charset=utf-8'};
      try {
        const h=request.headers;
        const {status,body}=await serve({method:request.method,origin:h.get('origin'),
          host:target.protocol==='https:'?target.host:null,secret:env.COUNTY_SESSION_SECRET,
          contentType:h.get('content-type'),contentLength:h.get('content-length'),
          readBody:limit=>readBody(request,limit),aborted:()=>request.signal?.aborted});
        return new Response(JSON.stringify(body),{status,headers});
      } catch {
        return new Response(JSON.stringify({error:'暫時無法完成查詢，請稍後續查。'}),{status:503,headers});
      }
    }
  };
}
module.exports={createWorker};
