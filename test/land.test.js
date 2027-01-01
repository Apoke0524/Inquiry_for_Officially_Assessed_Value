const {test}=require('node:test');
const assert=require('node:assert/strict');
require('../src/land.js');
const towns=require('../data/sections.json');
const row={row:2,city:'屏東縣',town:'屏東市',section:'大埔段一小段',lot:'141-1'};
const fixture={'010004':'1410001,30000,3890017,33000'};
const prep=(rows=[row])=>Land.prepare(towns,fixture,rows,115,'2026-12-31');
const response=data=>async()=>({ok:true,status:200,json:async()=>data});

test('all named Pingtung subdivisions resolve within the correct town and preserve codes',()=>{
  assert.equal(towns.length,33);
  for (const town of towns) for(const s of town.sections) {
    const resolved=Land.resolve(towns,{...row,town:town.name,section:Land.fullName(s)});
    assert.equal(resolved.key,town.id+s[0],JSON.stringify([town.name,s]));
  }
});
test('partial and conflicting sections, wrong county, retired codes and dates fail closed',()=>{
  for(const item of [{city:'屏東市'},{city:'高雄市'},{town:'萬丹鄉'},{section:'大埔段'},{section:'0037'},{sub:'二'},{lot:'[Excel 日期]'},{lot:'1410001'}]) {
    assert.ok(Land.resolve(towns,{...row,...item}).error);
  }
  for(const item of [{town:'01',section:'0004'},{section:'大埔',sub:'一'},{section:'大埔段1小段'},{section:'大埔段一段'}])
    assert.equal(Land.resolve(towns,{...row,...item}).key,'010004');
});
test('lot IDs require an unambiguous main/sub number or all eight digits',()=>{
  for(const id of ['141-1','141之1','１４１－１','0141-0001','01410001','141之1地號']) assert.equal(Land.parseLot(id),'01410001');
  assert.equal(Land.parseLot('141'),'01410000');
  for (const lot of ['-1','0-1','1.1','114/5/1','00000000','00001','1234567','1-2-3','10000-2','1-12345','1 2','1\n2']) assert.equal(Land.parseLot(lot),null);
});
test('Pingtung 11-1367, lot 879 has an annual value even when the Ministry returns []',async()=>{
  const inputs=[879,'0879-0000','08790000','８７９','0879','879-0'].map((lot,i)=>({
    row:i+2,city:'屏東縣',town:'高樹鄉',section:i%2?'泰興段':'泰興',lot
  }));
  for(const [year,amount] of [[114,630],[115,640]]) {
    const packed=await Land.inflate(require('../data/cache/'+year+'.json').data);
    const rows=Land.prepare(towns,packed,inputs,year,'2026-12-31');
    let calls=0;
    await Land.query(rows,{request:async url=>{
      assert.equal(url,'https://openapi.moi.gov.tw/WEBAPI/LandPrice/Lastest?CITY=T&SEC=1367');
      ++calls;
      return response([])();
    }});
    assert.equal(calls,1);
    for (const r of rows){
      assert.equal(Land.displayLot(r.lot),'0879-0000');
      assert.equal(r.lotId,'08790000');
      assert.equal(r.key,'111367');
      assert.equal(r.county,amount);
      assert.equal(r.moi,null);
      assert.equal(r.value,null);
      assert.match(r.status,/整段.*縣府年檔有此筆/);
    }
    await Land.query(rows,{request:response([{LANDNO:'0879-0001',CURRENTVALUE:'640'}])});
    assert.match(rows[0].status,/清單未含此地號/);
    assert.equal(rows[0].value,null);
    await Land.query(rows,{request:response([{LANDNO:'0879-0000',CURRENTVALUE:amount}])});
    assert.equal(rows[0].value,amount);
    await Land.query(rows,{request:response([])});
    assert.equal(rows[0].value,null);
  }
});
test('annual file schema, duplicate keys, compression round trip and non-price fields',()=>{
  const header='township,section,landSN,curLandValue\n',line='01,0004,01410001,30000\n';
  const sample=Land.parseCountyCSV(header+line+',,,\n01,0004,05300018,33000');
  assert.equal(sample.count,2);
  assert.deepEqual(Land.pack(sample.groups),fixture);
  assert.deepEqual(Land.unpackSection(fixture['010004']),sample.groups.get('010004'));
  for (const file of [header+line+line,header.replace('curLandValue','announcedLandVal')+line,header+'1,4,1410001,30000',header]) {
    assert.throws(()=>Land.parseCountyCSV(file));
  }
});
test('one request per section, preserves order, never substitutes LANDPRICE for CURRENTVALUE',async()=>{
  const rows=prep([row,{...row,lot:'530-18'},{...row,lot:'missing'},row]);
  const urls=[];
  await Land.query(rows,{request:async url=>{
    urls.push(url);
    return response([{LANDNO:'01410001',CURRENTVALUE:'29000',LANDPRICE:'30000'},{LANDNO:'05300018',CURRENTVALUE:'33000'}])();
  }});
  assert.deepEqual(urls,['https://openapi.moi.gov.tw/WEBAPI/LandPrice/Lastest?CITY=T&SEC=0004']);
  assert.deepEqual(rows.map(r=>r.value),[null,33000,null,null]);
  assert.deepEqual(rows.map(r=>r.moi),[29000,33000,null,29000]);
  assert.equal(rows[0].county,30000);
});
test('no verified result on API errors, missing county, blank/zero prices or duplicate lot IDs',async()=>{
  const item={LANDNO:'01410001',CURRENTVALUE:'30000'};
  for (const data of [[],[item,item],[{LANDNO:item.LANDNO,LANDPRICE:'30000'}],[{...item,CURRENTVALUE:'0'}],[{...item,CURRENTVALUE:''}]]) {
    const rows=await Land.query(prep(),{request:response(data)});
    assert.equal(rows[0].value,null);
  }
  const rows=await Land.query(prep(),{request:async()=>{throw new Error('offline')}});
  assert.equal(rows[0].value,null);assert.match(rows[0].status,/連線/);
  const missing=Land.prepare(towns,{},[row],115,'2026-12-31');
  await Land.query(missing,{request:response([item])});
  assert.equal(missing[0].moi,30000);assert.equal(missing[0].value,null);
});
test('screen all 791 recorded Ministry lots against the 115 county file without assuming an API year',async()=>{
  const recorded=require('../data/check-0004.json');
  const sample=await Land.inflate(require('../data/cache/115.json').data);
  const input=recorded.map((item,i)=>({...row,row:i+2,lot:item.LANDNO}));
  const results=Land.prepare(towns,sample,input,115,'2026-12-31');
  await Land.query(results,{request:response(recorded)});
  assert.equal(Land.unpackSection(sample['010004']).size,791);assert.equal(results.length,791);
  assert.equal(results.filter(r=>r.value!==null).length,9);
  assert.equal(results.filter(r=>r.county>0&&r.moi>0&&r.county!==r.moi&&r.value===null).length,782);
});
