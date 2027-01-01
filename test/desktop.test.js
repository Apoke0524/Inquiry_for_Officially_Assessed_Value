'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {randomUUID}=require('node:crypto');
const {once}=require('node:events');
const {createServer}=require('../src/desktop.js');
const {PortalError}=require('../src/county.js');

const origin='https://pingtung-land-value.vercel.app';
const spec={key:'111367',first:'08790000',last:'08790000',period:'current'};
const ok={date:'2027-01-01',entries:[]};
async function setup(t,lookup=async()=>ok) {
  let time=1000,clients=0;
  const calls=[],waits=[];
  const server=createServer({
    newClient(){
      const id=++clients;
      return {lookup(query,options){calls.push({query,options,id});return lookup(query,options,id)}};
    },
    now:()=>time,wait:async ms=>{waits.push(ms);time+=ms}
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const port=server.address().port;
  const post=(payload,{headers={},method='POST',path='/county'}={})=>new Promise((resolve,reject)=>{
    const req=http.request({host:'127.0.0.1',port,method,path,agent:false,
      headers:{origin,'content-type':'application/json',...headers}},res=>{
      let raw='';
      res.setEncoding('utf8');
      res.on('data',c=>{raw+=c});
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:raw && JSON.parse(raw)}));
    });
    req.on('error',reject);
    req.end(typeof payload==='string'?payload:JSON.stringify(payload));
  });
  async function connect(tab=randomUUID()){
    const r=await post({tab,connect:true});
    assert.equal(r.status,200);
    assert.equal(r.body.service,'pt-land-v1');
    assert.match(r.body.token,/^[a-f0-9]{64}$/);
    assert.equal(r.headers['access-control-allow-origin'],origin);
    assert.equal(r.headers['cache-control'],'no-store');
    assert.equal(r.headers['set-cookie'],undefined);
    return {tab,token:r.body.token,spec};
  }
  return {post,connect,waits,calls,advance:ms=>{time+=ms}};
}

test('desktop accepts only the production origin, loopback host and JSON POST preflight',async t=>{
  const {post,calls}=await setup(t);
  const headers={'access-control-request-method':'POST','access-control-request-headers':'Content-Type',
    'access-control-request-private-network':'true'};
  const preflight=await post('',{method:'OPTIONS',headers});
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers['access-control-allow-origin'],origin);
  assert.equal(preflight.headers['access-control-allow-private-network'],'true');
  assert.equal(preflight.headers['access-control-allow-credentials'],undefined);
  assert.equal(preflight.headers['access-control-allow-methods'],'POST');
  for(const patch of [{origin:'null'},{origin:origin+'.other'},{host:'localhost:17168'},
    {'access-control-request-method':'GET'},{'access-control-request-headers':'authorization,content-type'}]){
    const r=await post('',{method:'OPTIONS',headers:{...headers,...patch}});
    assert.equal(r.status,403);
    assert.equal(r.headers['access-control-allow-origin'],undefined);
  }
  const body={tab:randomUUID(),connect:true};
  for(const h of [{origin:'http://localhost'},{origin:origin+'/'},{host:'127.0.0.1:1'},
    {cookie:'unwanted=yes'},{authorization:'dummy'}]) {
    const r=await post(body,{headers:h});
    assert.equal(r.status,403);
    assert.equal(r.headers['access-control-allow-origin'],undefined);
  }
  assert.equal((await post('',{method:'GET'})).status,405);
  assert.equal((await post(body,{path:'/county?other=1'})).status,404);
  assert.equal((await post(body,{headers:{'content-type':'text/plain'}})).status,415);
  assert.equal(calls.length,0);
});

test('desktop token is tab-specific, rotated on reconnect and expires after 15 idle minutes',async t=>{
  const {post,connect,calls,advance}=await setup(t);
  const a=await connect(),b=await connect(),c=await connect(a.tab);
  assert.notEqual(a.token,c.token);
  for(const input of [a,{...b,token:c.token},{...c,token:'bad'},{tab:b.tab,spec}])
    assert.equal((await post(input)).status,401);
  assert.equal(calls.length,0);
  assert.deepEqual((await post(c)).body,ok);
  advance(15*60000);
  assert.equal((await post(c)).status,401);
  assert.equal(calls.length,1);
});

test('desktop rejects extra fields, invalid inputs and unsolicited verification',async t=>{
  const {post,connect,calls}=await setup(t);
  const c=await connect();
  for(const input of ['{',{tab:'x',connect:true},{tab:c.tab,connect:true,spec},
    {...c,url:'ignored'},{...c,spec:{...spec,url:'ignored'}},{...c,spec:{...spec,last:'99990000'}},
    {...c,answer:'1&'},{...c,answer:1},{...c,refresh:1},{...c,answer:'TEST',refresh:true}])
    assert.equal((await post(input)).status,400);
  assert.equal((await post('屏'.repeat(360))).status,413);
  assert.equal((await post({...c,answer:'TEST'})).status,409);
  assert.equal(calls.length,0);
});

test('desktop hands the prompt to the page, keeps separate sessions and enforces cooldown',async t=>{
  const challenge={image:'data:image/png;base64,TEST',message:''};
  const {post,connect,calls,waits}=await setup(t,async(_,opts)=>opts.answer?ok:challenge);
  const c=await connect(),other=await connect();
  assert.deepEqual((await post(c)).body,challenge);
  assert.deepEqual((await post({...c,refresh:true})).body,challenge);
  assert.equal((await post({...other,answer:'TEST'})).status,409);
  assert.deepEqual((await post({...c,answer:'TEST'})).body,ok);
  assert.deepEqual((await post(other)).body,challenge);
  assert.deepEqual(calls.map(c=>c.id),[1,1,1,2]);
  assert.equal(calls[2].options.answer,'TEST');
  assert.deepEqual(waits,[1100,1100,1100]);
});

test('desktop keeps only 12 tab sessions and limits rapid reconnects',async t=>{
  const {post,connect,advance}=await setup(t);
  const first=await connect();
  for(let i=1;i<12;i++) await connect();
  assert.equal((await post({tab:randomUUID(),connect:true})).status,429);
  for(let i=0;i<12;i++) await connect(first.tab);
  assert.equal((await post({tab:first.tab,connect:true})).status,429);
  advance(16*60000);
  await connect();
});

test('desktop blocks competing calls and masks unexpected upstream errors',async t=>{
  const gate=Promise.withResolvers(),entered=Promise.withResolvers();
  const {post,connect,calls}=await setup(t,async(_q,_opts,id)=>{
    if(id===1){entered.resolve();await gate.promise;throw Error('untrusted-details')}
    if(id===2)throw new PortalError('縣府服務暫時無法使用。');
    return ok;
  });
  const c=await connect();
  const pending=post(c);
  await entered.promise;
  try {assert.equal((await post(c)).status,429)} finally {gate.resolve()}
  const failure=await pending;
  assert.equal(failure.status,503);
  assert.doesNotMatch(JSON.stringify(failure.body),/untrusted-details/);
  assert.deepEqual((await post(c)).body,{error:'縣府服務暫時無法使用。'});
  assert.deepEqual((await post(c)).body,ok);
  assert.equal(calls.length,3);
});
