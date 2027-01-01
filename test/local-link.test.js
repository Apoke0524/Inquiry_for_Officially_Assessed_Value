const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs');
const Zip=require('../vendor/jszip.min.js');
require('../src/local-link.js');

const tab=randomUUID(),token='ab'.repeat(32);
const spec={key:'111367',first:'08790000',last:'08790000',period:'current'};
const signal=new AbortController().signal;
const paired=()=>Response.json({service:'pt-land-v1',token});

test('Windows pairing is explicit and transmits only query fields to a fixed loopback URL',async()=>{
  const calls=[];
  const link=LocalLink.create(tab,async(url,options)=>{
    assert.equal(url,'http://127.0.0.1:17168/county');
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    assert.equal(options.referrerPolicy,'no-referrer');
    calls.push(JSON.parse(options.body));
    return calls.length===1?paired():Response.json({date:'2027-01-01',entries:[]});
  });
  assert.equal(link.selected,false);
  await assert.rejects(link.query(spec,{},signal),/重新連線/);
  assert.equal(calls.length,0);
  await link.connect();
  assert.ok(link.connected);
  await link.query(spec,{answer:'X',continuation:'do-not-forward',filename:'private'},signal);
  assert.deepEqual(calls,[{tab,connect:true},{tab,token,spec,answer:'X'}]);
  link.disconnect();
  assert.equal(link.selected,false);
  assert.equal(link.connected,false);
});

test('expired, malformed and unreachable sessions cannot silently fall back to Vercel',async()=>{
  for(const response of [()=>Response.json({},{status:401}),()=>new Response('wrong'),()=>{throw new Error('private')}]) {
    let count=0;
    const link=LocalLink.create(tab,async()=>++count===1?paired():response());
    await link.connect();
    await assert.rejects(link.query(spec,{},signal),/本機/);
    assert.equal(link.connected,false);
    assert.equal(link.selected,true);
    await assert.rejects(link.query(spec,{},signal),/重新連線/);
    assert.equal(count,2);
    await assert.rejects(link.connect(),/無法連上本機/);
    assert.equal(link.selected,true);
  }
});

test('Windows download has a fixed inventory, verified sources and CRLF launchers',async()=>{
  const zip=await Zip.loadAsync(fs.readFileSync('dist/pingtung-windows.zip'),{checkCRC32:true});
  const sources=['data/sections.json','src/county.js','src/desktop.js','server.js','屏東縣公告土地現值查詢.html'];
  const launchers=['啟動本機連線.cmd','獨立查詢.cmd'];
  assert.deepEqual(Object.keys(zip.files).filter(k=>!zip.files[k].dir).sort(),[...sources,...launchers].sort());
  for(const path of sources) assert.equal((await zip.file(path).async('nodebuffer')).equals(fs.readFileSync(path)),true,path);
  for(const path of launchers) assert.doesNotMatch(await zip.file(path).async('string'),/(?<!\r)\n/);
});
