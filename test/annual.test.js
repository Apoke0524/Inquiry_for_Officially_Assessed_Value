const test = require('node:test');
const assert = require('node:assert/strict');
require('../src/land.js');
require('../src/annual.js');

const towns = [
  {id:'11', name:'高樹鄉', sections:[['1367','泰興','']]},
  {id:'01', name:'屏東市', sections:[['0004','大埔','一']]}
];
const rows = [
  {row:2, city:'屏東縣', town:'高樹鄉', section:'泰興', lot:'879'},
  {row:3, town:'屏東市', section:'大埔段一小段', lot:'141-1'},
  {row:5, town:'屏東市', section:'大埔段', lot:'879'},
  {row:6, town:'高樹鄉', section:'泰興', lot:'879-1'},
  {row:7, town:'高樹鄉', section:'1367', lot:'08790000'}
];
const packed = Land.pack(new Map([
  ['111367', new Map([[8790000, 640]])],
  ['010004', new Map([[1410001, 30000]])]
]));
const date = '2027-01-01';

test('offline annual lookup preserves row order, eight-digit lot IDs and the chosen snapshot', t => {
  const network = t.mock.method(globalThis,'fetch',()=>assert.fail('offline mode must not make requests'));
  const found = Annual.query(towns,packed,rows,'115',date);
  assert.equal(network.mock.calls.length,0);
  assert.deepEqual(found.map(r=>r.row), [2,3,5,6,7]);
  assert.deepEqual(found.map(r=>r.value), [640,30000,null,null,640]);
  assert.equal(found[0].lotId,'08790000');
  assert.equal(found[1].lotId,'01410001');
  assert.equal(found[1].code,'T-0004');
  assert.match(found[2].status,/小段/);
  assert.match(found[3].status,/未列/);
  for (const r of found) {
    assert.equal(r.year,115);
    assert.equal(r.date,date);
    assert.equal(r.source,'annual');
    assert.equal(r.url,'https://data.gov.tw/dataset/176394');
    assert.equal(r.moi,null);
    assert.equal(r.custom,false);
    assert.match(r.status,/115 年縣府年度檔/);
  }
  assert.equal(Annual.query(towns,packed,rows,114,date)[0].url,'https://data.gov.tw/dataset/172462');
});

test('imported snapshots never inherit a government URL or claim a current value', () => {
  for (const year of [115,116]) {
    const result = Annual.query(towns,packed,rows,year,date,true);
    assert.equal(result[0].value,640);
    assert.ok(result.every(r=>r.year===year && r.custom && !r.url && r.status.includes('自行載入年檔')));
    assert.ok(result.every(r=>!/當期|地政司|直查/.test(r.status)));
  }
  assert.throws(()=>Annual.query(towns,packed,rows,116,date),/來源/);
  assert.throws(()=>Annual.query(towns,packed,rows,'current',date,true),/民國年/);
});

test('zero, negative, non-numeric, fractional and unsafe prices are not filled', () => {
  for (const bad of ['0','-1','abc','1.2','Infinity','9007199254740992','']) {
    const [r]=Annual.query(towns,{'111367':'8790000,'+bad},rows,115,date);
    assert.equal(r.value,null);
    assert.equal(r.county,null);
    assert.match(r.status,/現值異常/);
  }
});
