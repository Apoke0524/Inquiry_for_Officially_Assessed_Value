// Build offline from the checked-in public snapshots. Repack only on request.
const fs = require('node:fs');
const zlib = require('node:zlib');
const assert = require('node:assert/strict');
const path = require('node:path');
const {createHash} = require('node:crypto');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const sources = require('./data/sources.json');
process.chdir(__dirname);
require('./src/land.js');
require('./src/annual.js');
const read = file => fs.readFileSync(file,'utf8');
const refresh=process.argv.includes('--refresh');
const towns = refresh ? JSON.parse(read('data/sections-raw.json')).filter(t=>t.CITY==='屏東縣')
  .map(t=>({id:t.TownCode,name:t.TOWN,sections:t.Sections.map(s=>[s.SectionCode,s.Section,s.SubSection])}))
  .sort((a,b)=>+a.id-+b.id) : require('./data/sections.json');
assert.equal(towns.length,33);
const codes = towns.flatMap(t=>t.sections.map(s=>s[0]));
assert.equal(new Set(codes).size,codes.length);
assert(codes.every(c=>/^\d{4}$/.test(c)));
if(refresh) fs.writeFileSync('data/sections.json',JSON.stringify(towns)+'\n');
fs.mkdirSync('data/cache',{recursive:true});
const years={};
for(const [year,source] of Object.entries(sources)) {
  assert.equal(Annual.sources[year],source.catalog);
  const file = 'data/'+year+'.csv', target = 'data/cache/'+year+'.json';
  if (refresh) {
    const raw=fs.readFileSync(file);
    assert.equal(sha256(raw),source.csvSha256,year+' 年原始檔有變更，請先核對縣府來源及版本。');
    const {count,townCount,groups} = Land.parseCountyCSV(raw.toString('utf8'));
    assert.equal(townCount,33);
    assert.equal(count,source.count);
    const packed = Land.pack(groups);
    for(const [key, section] of groups) {
      const back = Land.unpackSection(packed[key]);
      assert.equal(back.size,section.size);
      for (const [lot,value] of section) assert.equal(back.get(lot),value);
    }
    const encoded = JSON.stringify(packed);
    assert.equal(sha256(encoded),source.packedSha256,year+' 年資料轉換結果不符。');
    const data = zlib.gzipSync(encoded,{level:9}).toString('base64');
    fs.writeFileSync(target,JSON.stringify({count,data}));
  }
  years[year]=JSON.parse(read(target));
  const bytes=zlib.gunzipSync(Buffer.from(years[year].data,'base64'));
  assert.equal(sha256(bytes),source.packedSha256,year+' 年內建資料核對失敗。');
  const snapshot=JSON.parse(bytes);
  const total=Object.values(snapshot).reduce((n,section)=>n+Land.unpackSection(section).size,0);
  assert.equal(total,source.count);
  assert.equal(total,years[year].count);
}
const files = {
  'theme':read('src/style.css'), 'landscape':read('src/landscape.svg'),
  'code':['vendor/exceljs.min.js','vendor/jszip.min.js','src/land.js','src/batch.js','src/annual.js','src/workbook.js','src/notifications.js','src/app.js'].map(f=>read(f).replace(/\/\/# sourceMappingURL=.*/g,'')).join('\n;\n').replace(/<\/script/gi,'<\\/script'),
  'license':read('vendor/LICENSE')+'\n'+read('vendor/JSZIP-LICENSE'),
  'db':JSON.stringify({towns,years}).replace(/</g,'\\u003c')
};
const page=read('src/template.html').replace(/\{\{(\w+)\}\}/g,(_,k)=>files[k]);
const dest=path.resolve('屏東縣公告土地現值查詢.html');
fs.writeFileSync(dest,page);
fs.mkdirSync('dist',{recursive:true});
fs.writeFileSync('dist/index.html',page.replace('<body>','<body data-county="enabled" data-cloud="true">'));
console.log(dest,fs.statSync(dest).size);
