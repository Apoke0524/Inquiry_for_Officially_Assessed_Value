const {test}=require('node:test');
const assert=require('node:assert/strict');
const {validSpec}=require('../src/county.js');
require('../src/land.js');
require('../src/batch.js');

const towns=[
  {id:'11',name:'高樹鄉',sections:[['1367','泰興',''],['1326','泰山','']]},
  {id:'01',name:'屏東市',sections:[['0004','大埔','一']]}
];
const make=(lots,period='current')=>Batch.prepare(towns,lots.map((lot,i)=>({
  row:i+2,town:'高樹鄉',section:'泰興',lot
})),period);
const entry=(lot='08790000',price=650,period='當期',section='泰興段')=>({lot,price,period,section});
const date='2027-01-01';

test('a trial selects at most 20 distinct lots, including later towns and sublots, in source order',()=>{
  const rows=Array.from({length:40},(_,i)=>({row:i+3,town:'高樹',section:'泰興',lot:i+1}));
  rows[1].lot=1;
  rows[2].lot='';
  rows.push({row:43,town:'屏東市',section:'大埔段一小段',lot:'141-1'},
    {row:44,town:'高樹',section:'泰興',lot:'427-13'});
  const sample=Batch.sample(towns,rows);
  assert.equal(sample.length,20);
  assert.deepEqual(sample.slice(-2).map(r=>r.row),[43,44]);
  assert.deepEqual(sample.slice(0,3).map(r=>r.row),[3,6,7]);
  assert.equal(rows.length,42);
});

test('county query retains input order, separates periods and deduplicates padded IDs',async()=>{
  const rows=make(['880',879,'0879-0000','錯誤']);
  assert.equal(rows[1].year,'當期');
  assert.equal(rows[1].date,'');
  assert.equal(rows[1].code,'T-1367');
  assert.equal(rows[1].source,'portal');
  assert.ok(rows[1].url.includes('www2.land.pthg.gov.tw'));
  assert.ok(rows[3].error);
  const calls=[],progress=[];
  await Batch.run(rows,'current',{progress:(...args)=>progress.push(args),lookup:async spec=>{
    calls.push(spec);
    return {date,entries:[entry(),entry('08790000',640,'115年01月'),entry('08790001',99),entry('08800000',720)]};
  }});
  assert.deepEqual(calls,[{key:'111367',first:'08790000',last:'08800000',period:'current'}]);
  assert.deepEqual(progress,[[0,2],[1,2,[rows[1],rows[2]]],[2,2,[rows[0]]]]);
  assert.deepEqual(rows.map(r=>r.value),[720,650,650,null]);
  assert.deepEqual(rows.map(r=>r.date),[date,date,date,'']);
  assert.ok(rows.every(r=>r.done && r.status && r.moi===null && r.county===null));
});

test('range limits apply to main lots and children, without spanning gaps, mothers or sections',async()=>{
  const rows=make([8,7,6,5,4,3,2,1,'8-1','8-2','8-4','9-1','11']);
  rows.push(...Batch.prepare(towns,[{town:'高樹',section:'泰山',lot:'12'}],'current'));
  const calls=[];
  await Batch.run(rows,'current',{lookup:async ({key,first,last})=>{
    calls.push([key,first,last]);
    return {date,issue:'請核對段名'};
  }});
  assert.deepEqual(calls,[
    ['111326','00120000','00120000'],
    ['111367','00010000','00060000'],
    ['111367','00070000','00080000'],
    ['111367','00080001','00080002'],
    ['111367','00080004','00080004'],
    ['111367','00090001','00090001'],
    ['111367','00110000','00110000']
  ]);
  assert.ok(rows.every(r=>r.status==='請核對段名' && r.value===null));
});

test('a range can start at child 0000 but may not straddle parents, gaps or the six-lot limit',async()=>{
  const rows=make(['10-1','10-0','10-7','10-3','10-4','10-2','10-5','10-6','10-9',
    '11-9999','12','12-1','13','14','14-1','14-2','15']);
  const calls=[];
  await Batch.run(rows,'current',{lookup:async spec=>{
    assert.ok(validSpec(spec));
    calls.push([spec.first,spec.last]);
    return {date,issue:'待核對'};
  }});
  assert.deepEqual(calls,[
    ['00100000','00100005'],['00100006','00100007'],['00100009','00100009'],
    ['00119999','00119999'],['00120000','00120001'],
    ['00130000','00140000'],['00140001','00140002'],['00150000','00150000']
  ]);
});

test('each completed lot reports its own copies across files, with no cross-section or extra values',async()=>{
  const rows=Batch.prepare(towns,[
    {fileIndex:0,row:2,town:'高樹',section:'泰興',lot:'879-1'},
    {fileIndex:0,row:3,town:'高樹',section:'泰山',lot:'879-1'},
    {fileIndex:1,row:2,town:'高樹',section:'泰興',lot:'08790001'},
    {fileIndex:1,row:3,town:'高樹',section:'泰興',lot:'879'},
    {fileIndex:1,row:4,town:'高樹',section:'泰興',lot:'879-2'},
    {fileIndex:1,row:5,town:'高樹',section:'泰興',lot:'不明'}
  ],'current');
  const calls=[],progress=[];
  await Batch.run(rows,'current',{
    progress(done,total,copies){
      if (copies) assert.ok(copies.every(r=>r.done && r.date===date));
      progress.push([done,total,copies?.map(r=>[r.fileIndex,r.row,r.value])]);
    },
    lookup:async spec=>{
      assert.ok(validSpec(spec));
      calls.push([spec.key,spec.first,spec.last]);
      if(spec.key==='111326')return {date,entries:[entry('08790001',750,'當期','泰山段')]};
      if(spec.first===spec.last)return {date,entries:[]};
      // Missing child 2 is checked separately. Unrequested child 3 is ignored.
      return {date,entries:[entry('08790003',900),entry('08790001',640),entry()]};
    }
  });
  assert.deepEqual(calls,[
    ['111326','08790001','08790001'],
    ['111367','08790000','08790002'],
    ['111367','08790002','08790002']
  ]);
  assert.deepEqual(progress,[
    [0,4,undefined],[1,4,[[0,3,750]]],[2,4,[[1,3,650]]],
    [3,4,[[0,2,640],[1,2,640]]],[4,4,[[1,4,null]]]
  ]);
  assert.deepEqual(rows.map(r=>r.value),[640,750,640,650,null,null]);
});

test('historical value needs exact period, full section, lot and an unambiguous positive amount',async()=>{
  const historical=entry('08790000',640,'115年01月');
  for(const entries of [
    [],[entry()],[historical,historical],[{...historical,lot:'8790000'}],
    [{...historical,section:'泰山段'}],[{...historical,period:'115年02月'}],
    ...[null,'650',0,-1,NaN,Infinity].map(price=>[{...historical,price}])
  ]) {
    const rows=make([879],'115');
    assert.equal(rows[0].year,'115年');
    await Batch.run(rows,'115',{lookup:async()=>({date,entries})});
    assert.equal(rows[0].value,null);
    assert.ok(rows[0].done && rows[0].status);
  }
  const rows=Batch.prepare(towns,[{town:'屏東市',section:'大埔段一小段',lot:'141-1'}],'115');
  await Batch.run(rows,'115',{lookup:async spec=>{
    assert.deepEqual(spec,{key:'010004',first:'01410001',last:'01410001',period:'115'});
    return {date,entries:[entry('01410001',30000,'115年01月',' 大埔段 ㄧ小段 ')]};
  }});
  assert.equal(rows[0].value,30000);
  assert.equal(rows[0].year,'115年01月');
});

test('missing range entries are retried individually once, preserving all completed rows on interruption',async()=>{
  const rows=make([879,880,881,'08790000','881-0']);
  const calls=[];
  await assert.rejects(Batch.run(rows,'current',{lookup:async ({first,last})=>{
    calls.push([first,last]);
    if(first===last) throw new Error('暫停');
    return {date,entries:[entry(),entry('08810000',660)]};
  }}),/暫停/);
  assert.deepEqual(rows.map(r=>r.done),[true,false,true,true,true]);
  assert.deepEqual(rows.map(r=>r.value),[650,null,660,650,660]);
  const progress=[];
  await Batch.run(rows,'current',{progress:(...args)=>progress.push(args),lookup:async ({first,last})=>{
    calls.push([first,last]);
    return {date,entries:[]};
  }});
  assert.deepEqual(calls,[['08790000','08810000'],['08800000','08800000'],['08800000','08800000']]);
  assert.deepEqual(progress,[[2,3],[3,3,[rows[1]]]]);
  assert.equal(rows[1].value,null);
  assert.match(rows[1].status,/未列/);
});

test('aborts and malformed responses keep unresolved work pending',async()=>{
  const rows=make([879]);
  const controller=new AbortController();
  await assert.rejects(Batch.run(rows,'current',{signal:controller.signal,lookup:async()=>{
    controller.abort();
    return {date,entries:[entry()]};
  }}),{name:'AbortError'});
  await assert.rejects(Batch.run(rows,'current',{lookup:async()=>({date})}),/格式/);
  assert.equal(rows[0].done,false);
  assert.equal(rows[0].value,null);
});
