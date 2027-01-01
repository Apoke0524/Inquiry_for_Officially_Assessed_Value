'use strict';
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const {CountySession,PortalError,validSpec}=require('./src/county.js');

function createServer(newClient=towns=>new CountySession(towns)) {
  const html=fs.readFileSync(path.join(__dirname,'屏東縣公告土地現值查詢.html'),'utf8')
    .replace('<body>','<body data-county="enabled">');
  const {towns}=JSON.parse(html.match(/<script id="db" type="application\/json">(.+?)<\/script>/)[1]);
  const clients=new Map();
  let active=false,next=0;
  const server=http.createServer(async (req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    const fail=(status,error)=>{res.statusCode=status;res.end(JSON.stringify({error}))};
    const host='127.0.0.1:'+server.address().port;
    if(req.headers.host!==host) return fail(403,'僅限本機使用。');
    if(req.method==='GET' && req.url==='/') {
      res.setHeader('Content-Type','text/html; charset=utf-8');
      return res.end(html);
    }
    if(req.url==='/favicon.ico'){res.statusCode=204;return res.end()}
    if(req.url!=='/county' || req.method!=='POST') return fail(404,'找不到網頁。');
    if(req.headers.origin!=='http://'+host || req.headers['content-type']!=='application/json')
      return fail(403,'請從本機查詢網頁送出。');
    let json='',input;
    try {
      for await(const part of req) {
        json+=part;
        if(json.length>1024) return fail(413,'查詢內容過長。');
      }
      input=JSON.parse(json);
    }catch{return fail(400,'無效的查詢。')}
    const {tab,spec,answer,refresh}=input||{};
    if(typeof tab!=='string' || !/^[a-f0-9-]{36}$/.test(tab) || !validSpec(spec)
      || (answer!==undefined && (typeof answer!=='string' || !/^[0-9A-Za-z-]{1,6}$/.test(answer)))
      || (refresh!==undefined && typeof refresh!=='boolean')) return fail(400,'請確認查詢內容與驗證碼格式。');
    if(active) return fail(409,'其他查詢進行中，請稍後再繼續。');
    active=true;
    try{
      if(!clients.has(tab)){
        if(clients.size>=12) clients.delete(clients.keys().next().value);
        clients.set(tab,newClient(towns));
      }
      const client=clients.get(tab);
      client.lastUse=Date.now();
      if(next>Date.now()) await delay(next-Date.now());
      if(res.destroyed) return;
      const result=await client.lookup(spec,{answer,refresh});
      res.end(JSON.stringify(result));
    }catch(e){
      clients.delete(tab);
      fail(503,e instanceof PortalError?e.message:'縣府連線中斷或逾時，請稍後續查。');
    }finally{
      active=false;
      next=Date.now()+1100;
    }
  });
  const cleanup=setInterval(()=>{
    for(const [id,c] of clients) if(Date.now()-c.lastUse>15*60000) clients.delete(id);
  },60000);
  cleanup.unref();
  server.on('close',()=>clearInterval(cleanup));
  return server;
}
if(require.main===module){
  const server=createServer();
  server.on('error',e=>{
    if(e.code==='EADDRINUSE' && !server.listening) return server.listen(0,'127.0.0.1');
    console.error('無法開啟本機查詢服務。',e.code);
    process.exitCode=1;
  });
  server.on('listening',()=>{
    const address='http://127.0.0.1:'+server.address().port+'/';
    console.log('屏東縣公告土地現值查詢  '+address+'\n使用期間請保留此視窗。查詢結束後可關閉視窗。');
    if(process.argv.includes('--open') && process.platform==='win32') {
      require('node:child_process').execFile('powershell.exe',['-NoProfile','-Command',
        "Start-Process -FilePath '"+address+"'"],{windowsHide:true},err=>{
        if(err) console.log('請用瀏覽器開啟上方網址。');
      });
    }
  });
  server.listen(17167,'127.0.0.1');
}
module.exports={createServer};
