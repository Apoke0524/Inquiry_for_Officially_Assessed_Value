// Optional network check. Never replace a snapshot just because the URL still works.
'use strict';
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {gunzipSync}=require('node:zlib');
const sources=require('./data/sources.json');
require('./src/land.js');

async function checkYear(year,source) {
  const link=new URL(source.csv);
  assert.equal(link.origin,'https://www-ws.pthg.gov.tw');
  assert.ok(link.pathname.endsWith('/ptCurLandValue_'+year+'.csv'));
  const response=await fetch(link,{redirect:'error',signal:AbortSignal.timeout(180000)});
  assert.equal(response.status,200);
  const csv=Buffer.from(await response.arrayBuffer());
  const digest=createHash('sha256').update(csv).digest('hex');
  assert.equal(digest,source.csvSha256,year+' 年原檔內容已變動。請核對縣府公告，勿直接更新。');
  const {count,groups,townCount}=Land.parseCountyCSV(csv.toString('utf8'));
  const cache=require('./data/cache/'+year+'.json');
  assert.equal(townCount,33);
  assert.equal(count,source.count);
  assert.equal(cache.count,count);
  const packed=JSON.parse(gunzipSync(Buffer.from(cache.data,'base64')));
  assert.equal(groups.size,Object.keys(packed).length);
  for (const [key,items] of groups) {
    const back=Land.unpackSection(packed[key]);
    assert.equal(back.size,items.size);
    for (const [lot,value] of items) assert.equal(back.get(lot),value,year+' 年有現值不一致');
  }
  console.log(year+' 年縣府原檔與內建資料逐筆相符，共 '+count+' 筆。');
}

(async()=>{
  for (const [year,source] of Object.entries(sources)) {
    try {await checkYear(year,source)}
    catch(e) {process.exitCode=1;console.error(year+' 年核對失敗',e.message)}
  }
})();
