// Explicitly selected transport for the production site's Windows helper.
// A failed link stays selected. Never send a local query to the cloud as a retry.
(() => {
  'use strict';
  const endpoint='http://127.0.0.1:17168/county';
  const offline='無法連上本機。請先開啟「啟動本機連線.cmd」，允許瀏覽器連線到本機後再試。';
  const expired='本機連線已失效，請重新連線後再續查。';
  function create(tab,request=fetch) {
    let selected=false,token;
    async function post(body,signal) {
      try {
        const res=await request(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
          mode:'cors',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
          signal,body:JSON.stringify({tab,...body})});
        if(!res.headers.get('content-type')?.includes('application/json')) throw new Error();
        return {res,data:await res.json()};
      } catch {
        if(signal?.aborted && signal.reason?.name==='AbortError') throw signal.reason;
        token=undefined;
        throw new Error(offline);
      }
    }
    return Object.freeze({
      get selected(){return selected},
      get connected(){return !!token},
      disconnect(){selected=false;token=undefined},
      async connect(){
        selected=true;
        token=undefined;
        const {res,data}=await post({connect:true},AbortSignal.timeout(30000));
        if(!res.ok || data?.service!=='pt-land-v1' || !/^[0-9a-f]{64}$/.test(data.token)) throw new Error(offline);
        token=data.token;
      },
      async query(spec,{answer,refresh},signal) {
        signal.throwIfAborted();
        if(!token) throw new Error(expired);
        const {res,data}=await post({token,spec,answer,refresh},AbortSignal.any([signal,AbortSignal.timeout(95000)]));
        if(res.status===401){token=undefined;throw new Error(expired)}
        if(!res.ok) throw new Error(data?.error||'本機無法連線到屏東縣府。');
        return data;
      }
    });
  }
  globalThis.LocalLink=Object.freeze({create});
})();
