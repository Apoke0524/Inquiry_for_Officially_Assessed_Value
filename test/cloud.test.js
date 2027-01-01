'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes,randomUUID}=require('node:crypto');
const {createHandler}=require('../src/cloud.js');

// Two independent functions, one ephemeral deployment secret, no external I/O.
const host='land.example.test';
const tab=randomUUID();
const spec={key:'111367',first:'08790000',last:'08790000',period:'current'};
const next={...spec,first:'08800000',last:'08800000'};
const ttl=600000;
const base='https://www2.land.pthg.gov.tw/query/';
const cookie='session=dummyPrivateCookie';
const csrf='dummyFormParam';
const menu='泰興段#,#1367#;#';
const image=()=>new Response(Buffer.alloc(128),{headers:{'Content-Type':'image/png'}});
function page(main='',price='') {
  const fields={r:'G',R48:'1367',NUM1:main,NUM2:'0000',NUM3:'',NUM4:'',OldYear:''};
  return '<script>var cookieExpiryTime = '+ttl+'; checkNumImageajax(v, \'web\', \''+
    base+'valueprice.jsp?csrf.param='+csrf+'\');</script>'+
    '<form action="valueprice.jsp?csrf.param='+csrf+'&amp;menu=true&amp;type=P" method="POST">'+
    '<input name="g-image-response"><select name="SiteArea"><option selected value="TB-11">高樹鄉</option></select>'+
    Object.entries(fields).map(([name,v])=>'<input name="'+name+'" value="'+v+'">').join('')+
    '<input name="Type" checked value="1"></form>'+
    (main?'<table id="table02"><caption>公告土地現值及公告地價查詢 元/平方公尺</caption>'+
      '<tr><th>基期年月</th><th>段小段名</th><th>地號</th><th>公告土地現值</th><th>公告地價</th></tr>'+
      '<tr><td>當期</td><td>泰興段</td><td>'+main+'-0000</td><td>'+price+'</td><td>100</td></tr></table>':'');
}
function start() {
  return [new Response(page(),{headers:{'Set-Cookie':cookie+'; Path=/query; HttpOnly'}}),menu,image()];
}
function setup(t,...responses) {
  const calls=[],waits=[],secret=randomBytes(32).toString('hex');
  let time=Date.now();
  const now=()=>time;
  const advance=ms=>{time+=ms};
  t.mock.method(Date,'now',now);
  const wait=async ms=>{waits.push(ms);advance(ms)};
  const request=async (url,init)=>{
    const endpoint=new URL(url);
    calls.push({name:endpoint.pathname.split('/')[2],cookie:init.headers.Cookie,
      method:init.method,form:init.body && Object.fromEntries(init.body)});
    const step=responses.shift();
    if(step===undefined) throw new Error('Unexpected request');
    if(step instanceof Error) throw step;
    return step instanceof Response?step:new Response(step);
  };
  const instance=(key=secret)=>createHandler({secret:key,request,now,wait});
  async function post(handler,extra={},headers={},method='POST') {
    const req={method,headers:{host,origin:'https://'+host,'content-type':'application/json',...headers},
      body:{tab,spec,...extra}};
    const out={};
    const res={setHeader(k,v){out[k.toLowerCase()]=v},end(s){this.content=s}};
    await handler(req,res);
    assert.match(out['cache-control'],/no-store/);
    assert.equal(out['set-cookie'],undefined);
    assert.match(out['content-type'],/^application\/json/);
    assert.ok(!res.content.includes(secret));
    assert.doesNotMatch(res.content,/dummyPrivateCookie|dummyFormParam|valueprice\.jsp|serverExceptionDetails/);
    const body=JSON.parse(res.content);
    if (res.statusCode!==200) assert.deepEqual(Object.keys(body),['error']);
    return {status:res.statusCode,...body};
  }
  return {a:instance(),b:instance(),instance,calls,waits,post,advance};
}

test('two instances resume a manual challenge and share its fixed expiry and cooldown',async t=>{
  const {a,b,post,calls,waits,advance}=setup(t,...start(),'',page('0879',650),page('0880',710),image());
  const initial=await post(a);
  assert.equal(initial.status,200);
  assert.match(initial.image,/^data:image\/png/);
  assert.ok(initial.continuation && !initial.entries);
  assert.deepEqual(calls.map(c=>c.name),['valueprice.jsp','ajaxAreaR48.jsp','dynaNum']);
  const first=await post(b,{continuation:initial.continuation,answer:'ABC123'});
  assert.equal(first.status,200);
  assert.deepEqual(first.entries,[{period:'當期',section:'泰興段',lot:'08790000',price:650}]);
  assert.deepEqual(waits,[1100]);
  assert.equal(calls[3].name,'ajaxCheckNumImage.jsp');
  assert.equal(calls[4].form.NUM1,'0879');
  assert.equal(calls[4].form.r,'G');
  advance(ttl-2000);
  const second=await post(a,{continuation:first.continuation,spec:next});
  assert.equal(second.status,200);
  assert.deepEqual(second.entries,[{period:'當期',section:'泰興段',lot:'08800000',price:710}]);
  assert.equal(calls[5].form.NUM1,'0880');
  assert.equal(calls[5].form['g-image-response'],'');
  advance(2000);
  const expired=await post(b,{continuation:second.continuation});
  assert.ok(expired.image && !expired.entries);
  assert.equal(calls[6].name,'dynaNum');
  assert.equal(calls.filter(c=>c.method==='POST').length,2);
  assert.ok(calls.slice(1).every(c=>c.cookie===cookie));
});

test('a continuation belongs to one tab, origin and deployment secret',async t=>{
  const {a,b,post,instance,calls}=setup(t,...start(),'',page('0879',650));
  const initial=await post(a);
  const {continuation}=await post(b,{continuation:initial.continuation,answer:'ABC123'});
  assert.ok(continuation);
  assert.equal((await post(a,{continuation,tab:randomUUID()})).status,409);
  assert.equal((await post(a,{continuation},{host:'other.example.test',origin:'https://other.example.test'})).status,409);
  assert.equal((await post(instance(randomBytes(32).toString('hex')),{continuation})).status,409);
  assert.equal(calls.length,5);
});

test('no upstream traffic for requests with missing configuration, user claims or unrelated data',async t=>{
  const {a,post,calls,instance}=setup(t);
  for(const key of ['',null,'invalid']) assert.equal((await post(instance(key))).status,503);
  for(const extra of [{verified:true},{until:123},{spec:{...spec,verified:true}},{filename:'demo.xlsx'},
    {spec:{...spec,comment:'private'}},{spec:{...spec,first:'879'}},{answer:'incorrect format'},{tab:''}]) {
    assert.equal((await post(a,extra)).status,400);
  }
  assert.equal((await post(a,{}, {origin:'https://other.example.test'})).status,403);
  assert.equal((await post(a,{}, {'content-type':'text/plain'})).status,415);
  assert.equal((await post(a,{}, {'content-length':'65536'})).status,413);
  assert.equal((await post(a,{}, {},'GET')).status,405);
  assert.equal(calls.length,0);
});

test('expired sessions start clean and a wrong response cannot release a result',async t=>{
  const {a,b,post,advance,calls}=setup(t,...start(),'驗證碼錯誤',image(),...start());
  const initial=await post(a);
  const wrong=await post(b,{answer:'ABC123',continuation:initial.continuation});
  assert.ok(wrong.image && wrong.message && !wrong.entries);
  advance(15*60000);
  const again=await post(a,{answer:'ABC123',continuation:wrong.continuation});
  assert.ok(again.image && !again.entries);
  assert.equal(calls[5].cookie,undefined);
  assert.deepEqual(calls.slice(5).map(c=>c.name),['valueprice.jsp','ajaxAreaR48.jsp','dynaNum']);
  assert.ok(calls.every(c=>c.method==='GET'));
});

test('refresh and failed captcha retain the county form target across instances',async t=>{
  const {a,b,post,calls}=setup(t,...start(),image(),'驗證碼錯誤',image(),'',page('0879',650));
  const initial=await post(a);
  const fresh=await post(b,{continuation:initial.continuation,refresh:true});
  const retry=await post(a,{continuation:fresh.continuation,answer:'wrong'});
  assert.ok(retry.image && retry.message && !retry.entries);
  const result=await post(b,{continuation:retry.continuation,answer:'ABC123'});
  assert.equal(result.status,200);
  assert.equal(result.entries[0].price,650);
  assert.equal(calls.at(-1).name,'valueprice.jsp');
});

test('connection problems are distinguished without exposing upstream details or prices',async t=>{
  const cases=[
    [{code:'UND_ERR_CONNECT_TIMEOUT'},/逾時/],
    [{errors:[{code:'ETIMEDOUT'}]},/逾時/],
    [{code:'EAI_AGAIN'},/網址/],
    [{code:'ECONNRESET'},/中斷/],
    [{code:'UNABLE_TO_VERIFY_LEAF_SIGNATURE'},/憑證/],
    [{code:'serverExceptionDetails'},/連線失敗/]
  ];
  const {a,post}=setup(t,...cases.map(([cause])=>new TypeError('serverExceptionDetails '+csrf,{cause})));
  for(const [,message] of cases) {
    const response=await post(a);
    assert.equal(response.status,503);
    assert.match(response.error,message);
  }
});

test('upstream interruption or rate limit returns no price, cookie, state or debug data',async t=>{
  const {a,b,post,calls}=setup(t,...start(),new Error('serverExceptionDetails '+cookie),new Response('',{status:429}));
  const initial=await post(a);
  const error=await post(b,{answer:'ABC123',continuation:initial.continuation});
  assert.equal(error.status,503);
  assert.match(error.error,/連線/);
  const limited=await post(b);
  assert.equal(limited.status,503);
  assert.match(limited.error,/限制/);
  assert.equal(calls.length,5);
});
