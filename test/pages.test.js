'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const Zip=require('../vendor/jszip.min.js');
const {randomBytes,randomUUID}=require('node:crypto');

const origin='https://land.example.test';
const tab=randomUUID();
const spec={key:'111367',first:'08790000',last:'08790000',period:'current'};
const secret=randomBytes(32).toString('hex');
const env={COUNTY_SESSION_SECRET:secret};
const endpoint='https://www2.land.pthg.gov.tw/query/valueprice.jsp?csrf.param=privateFormId';
const cookie='session=privateCookie';

// Read the actual Pages bundle, in a fresh module scope for each worker.
const bundle=readFileSync(join(__dirname,'../outputs/cloudflare/_worker.js')).toString('base64');
test('Pages release needs no loopback tool and only routes county requests to the Worker',async()=>{
  const zip=await Zip.loadAsync(readFileSync(join(__dirname,'../outputs/pingtung-pages.zip')),{checkCRC32:true});
  assert.deepEqual(Object.keys(zip.files).sort(),['_headers','_routes.json','_worker.js','index.html','print-ocr.html']);
  const html=await zip.file('index.html').async('string');
  assert.match(html,/data-host="pages"/);
  assert.ok(!/清單填寫範例|id="examples?"|show\('example'|table\('examples'/.test(html));
  const guide=html.match(/<dialog id="guide"[\s\S]*?<\/dialog>/)[0];
  assert.match(guide,/id="template"/);
  assert.match(guide,/id="csvTemplate"/);
  assert.match(html,/connect-src 'self' https:\/\/openapi\.moi\.gov\.tw;/);
  assert.ok(!/127\.0\.0\.1:17168|pingtung-windows\.zip|COUNTY_SESSION_SECRET/.test(html));
  assert.deepEqual(JSON.parse(await zip.file('_routes.json').async('string')),
    {version:1,include:['/api/county'],exclude:[]});
  assert.ok((await zip.file('_worker.js').async('base64'))===bundle);
});
test('Pages keeps print OCR isolated and ships the model in one offline asset',async()=>{
  const zip=await Zip.loadAsync(readFileSync(join(__dirname,'../outputs/pingtung-pages.zip')));
  const html=await zip.file('index.html').async('string');
  const demo=await zip.file('print-ocr.html').async('string');
  assert.ok(html.includes('href="/print-ocr" target="_blank" rel="noopener noreferrer"'));
  assert.ok(!/Tesseract|wasm-unsafe-eval|worker-src|<script[^>]*src=/.test(html));
  assert.ok(demo.includes("connect-src 'none'") && demo.includes("worker-src blob:"));
  assert.ok(demo.includes('Tesseract.createWorker') && demo.includes('tesseract.js 7.0.0'));
  assert.ok(!/\{\{\w+\}\}|\/api\/county|id="challenge"|id="answer"|<input|<script[^>]*src=/.test(demo));
  for (const id of ['language','engine']) {
    const start=demo.indexOf('id="'+id+'">');
    assert.ok(start>0 && demo.indexOf('</script>',start)-start>1000000);
  }
  assert.ok(['queueAdd','queueGo','challengeSize','verify','runTotals'].every(id=>html.includes('id="'+id+'"')));
});
async function load(){
  return (await import('data:text/javascript;base64,'+bundle+'#'+randomUUID())).default;
}
function form(main=''){
  const values={r:'G',R48:'1367',NUM1:main,NUM2:'0000',NUM3:'',NUM4:'',OldYear:''};
  return `<script>var cookieExpiryTime = 600000; checkNumImageajax(v, 'web', '${endpoint}');</script>
    <form action="${endpoint}" method="POST"><input name="g-image-response">
    <select name="SiteArea"><option selected value="TB-11">高樹鄉</option></select>
    ${Object.entries(values).map(([key,v])=>'<input name="'+key+'" value="'+v+'">').join('')}
    <input name="Type" checked value="1"></form>
    <table id="table02"><caption>公告土地現值及公告地價查詢 元/平方公尺</caption>
    <tr><th>基期年月</th><th>段小段名</th><th>地號</th><th>公告土地現值</th><th>公告地價</th></tr>
    <tr><td>當期</td><td>泰興段</td><td>${main}-0000</td><td>650</td><td>100</td></tr></table>`;
}
async function api(worker,extra={},options={}){
  const {base=origin,method='POST',headers={},bindings=env}=options;
  const request=new Request(base+'/api/county',{method,
    headers:{origin:base,'content-type':'application/json',...headers},
    body:method==='POST'?JSON.stringify({tab,spec,...extra}):undefined});
  const response=await worker.fetch(request,bindings);
  const text=await response.text();
  assert.match(response.headers.get('content-type'),/^application\/json/);
  assert.match(response.headers.get('cache-control'),/no-store/);
  assert.equal(response.headers.has('set-cookie'),false);
  assert.ok(!text.includes(secret));
  assert.doesNotMatch(text,/privateCookie|privateFormId|valueprice\.jsp|dummy\.xlsx|ABC123/);
  const body=JSON.parse(text);
  if(!response.ok) assert.deepEqual(Object.keys(body),['error']);
  return {status:response.status,...body};
}

test('Pages serves static assets and rejects invalid requests before contacting the county',async t=>{
  const upstream=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected request')});
  const worker=await load();
  const asset=new Request(origin+'/');
  const result=await worker.fetch(asset,{ASSETS:{fetch:r=>new Response(r.url)}});
  assert.equal(await result.text(),asset.url);
  assert.equal((await api(worker,{},{bindings:{}})).status,503);
  assert.equal((await api(worker,{},{method:'GET'})).status,405);
  assert.equal((await api(worker,{},{base:'http://land.example.test'})).status,403);
  assert.equal((await api(worker,{},{headers:{origin:'https://other.example.test'}})).status,403);
  assert.equal((await api(worker,{},{headers:{'content-type':'text/plain'}})).status,415);
  for(const extra of [{filename:'dummy.xlsx'},{spec:{...spec,comment:'private'}},{verified:true},{answer:'bad&'}])
    assert.equal((await api(worker,extra)).status,400);
  assert.equal(upstream.mock.calls.length,0);
});

test('Pages hands off the challenge and resumes only the original tab across workers',async t=>{
  const calls=[];
  const replies=[new Response(form(),{headers:{'set-cookie':cookie+'; Path=/query; HttpOnly'}}),
    new Response('泰興段#,#1367#;#'),new Response(new Uint8Array(120),{headers:{'content-type':'image/png'}}),
    new Response(''),new Response(form('0879')),new Response(form('0880'))];
  t.mock.method(globalThis,'fetch',async(input,init)=>{
    calls.push(new Request(input,init));
    return replies.shift();
  });
  let clock=Date.now();
  t.mock.method(Date,'now',()=>clock);
  const a=await load(),b=await load();
  const initial=await api(a);
  assert.equal(initial.status,200);
  assert.match(initial.image,/^data:image\/png/);
  assert.ok(initial.continuation && !initial.entries);
  clock+=2000;
  const resume={continuation:initial.continuation,answer:'ABC123'};
  assert.equal((await api(b,{...resume,tab:randomUUID()})).status,409);
  assert.equal(calls.length,3);
  const result=await api(b,resume);
  assert.equal(result.status,200);
  assert.deepEqual(result.entries,[{period:'當期',section:'泰興段',lot:'08790000',price:650}]);
  clock+=2000;
  const next=await api(a,{spec:{...spec,first:'08800000',last:'08800000'},continuation:result.continuation});
  assert.deepEqual(next.entries,[{period:'當期',section:'泰興段',lot:'08800000',price:650}]);
  assert.equal(calls.length,6);
  assert.ok(calls.slice(1).every(r=>r.headers.get('cookie')===cookie));
  assert.match(calls[3].url,/ajaxCheckNumImage\.jsp/);
  assert.equal(new URLSearchParams(await calls[5].text()).get('NUM1'),'0880');
});
