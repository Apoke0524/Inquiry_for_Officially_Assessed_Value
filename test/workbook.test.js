const test = require('node:test');
const assert = require('node:assert/strict');
globalThis.ExcelJS = require('../vendor/exceljs.min.js');
globalThis.JSZip = require('../vendor/jszip.min.js');
require('../src/land.js');
require('../src/annual.js');
require('../src/workbook.js');
const {Sheets} = globalThis;

test('prefixed SpreadsheetML with absolute part targets can be loaded again without altering the input',async()=>{
  const bytes=await Sheets.sample([['縣市','鄉鎮區','段','地號'],['屏東縣','高樹鄉','泰興','879']]);
  const z=await JSZip.loadAsync(bytes);
  const part=z.file('xl/workbook.xml');
  const xml=(await part.async('string')).replace('xmlns="http://schemas.openxmlformats.org/spreadsheetml','xmlns:x="http://schemas.openxmlformats.org/spreadsheetml')
    .replace(/<(\/?)([a-zA-Z][\w]*)(?=[\s/>])/g,'<$1x:$2');
  z.file(part.name,xml);
  const input=await z.generateAsync({type:'uint8array'});
  const copy=input.slice();
  const b=await Sheets.load(input);
  const sheet=b.worksheets[0],info=Sheets.detect(sheet);
  assert.equal(Sheets.rows(sheet,info.header,info.mapping)[0].lot,'879');
  assert.deepEqual(input,copy);
});

const sample = [
  ['地區', '鄉鎮', '地段名', '地號', '備註'],
  ['新北市', '板橋區', '某段', '05960000', '其他資料'],
  ['新北市', '板橋區', '某段', '1109-3', '保留文字'],
  ['新北市', '板橋區', '某段', 626, '主號']
];

test('sample round trip keeps text identifiers, styles and Chinese headers', async () => {
  const bytes = await Sheets.sample(sample);
  const source = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const book = await Sheets.load(source);
  const sheet = book.worksheets[0];
  const {header, columns, mapping} = Sheets.detect(sheet);
  assert.equal(header, 1);
  assert.equal(columns.length, 5);
  assert.deepEqual(columns[0], {index: 1, label: 'A · 地區'});
  assert.deepEqual(mapping, {city: 1, town: 2, section: 3, sub: 0, lot: 4});
  assert.deepEqual(Sheets.rows(sheet, header, mapping).map(r => r.lot), ['05960000', '1109-3', '626']);
  assert.equal(sheet.getColumn(4).numFmt, '@');
  assert.equal(sheet.getCell('D2').numFmt, '@');
  assert.equal(sheet.getCell('D4').value, '626');
  assert.equal(sheet.getCell('E2').value, '其他資料');
  assert.equal(sheet.getCell('A1').font.bold, true);
  assert.notEqual(sheet.getCell('A2').fill.fgColor.argb, sheet.getCell('A3').fill.fgColor.argb);
  assert.equal(sheet.views[0].ySplit, 1);
  assert.equal(sheet.autoFilter, 'A1:E4');
});

test('explicit header override, reordered fields, gaps and merged cells', () => {
  const sheet = new ExcelJS.Workbook().addWorksheet('清單');
  sheet.addRow(['清單']);
  sheet.mergeCells('A1:F1');
  sheet.getRow(3).values = ['備註', '地號（母號-子號）', '小段（選填）', '鄉（鎮、市、區）', '段 名', '坐落縣市'];
  sheet.getRow(4).values = ['一', '00250003', '一', '東區', '某段', '臺中市'];
  sheet.getRow(5).values = ['二', '25-4', '二'];
  for (const letter of ['D', 'E', 'F']) sheet.mergeCells(letter + '4:' + letter + '5');
  sheet.getCell('B6').value = '  ';
  sheet.getCell('A7').value = '只有備註';
  sheet.getCell('G9').value = '欄位沒有標題';
  const {header, columns, mapping} = Sheets.detect(sheet);
  assert.equal(header, 3);
  assert.equal(columns[6].label, 'G · 未命名');
  assert.equal(Sheets.detect(sheet, 1).header, 1);
  assert.equal(Sheets.detect(sheet, 1).mapping.city, 0);
  assert.deepEqual(mapping, {city: 6, town: 4, section: 5, sub: 3, lot: 2});
  const records = Sheets.rows(sheet, header, mapping);
  assert.deepEqual(records.map(r => r.row), [4, 5, 7, 9]);
  assert.deepEqual(records[1], {row: 5, city: '臺中市', town: '東區', section: '某段', sub: '二', lot: '25-4'});
  assert.equal(records[2].city, '');
  assert.equal(records[3].lot, '');
  assert.equal(Sheets.rows(sheet, header, {...mapping, lot: 7})[3].lot, '欄位沒有標題');
});

test('ignore merged header extensions and SUM-only totals while preserving source row numbers and formulas', async () => {
  const source = new ExcelJS.Workbook();
  const sheet = source.addWorksheet('清冊');
  sheet.getRow(1).values = ['編號', '備註', '縣市', '鄉鎮區', '段', '地號'];
  for (const col of ['C','D','E','F']) sheet.mergeCells(col + '1:' + col + '2');
  sheet.getCell('U1').value = '重測前';
  sheet.mergeCells('U1:X1');
  sheet.getCell('Y1').value = '其他';
  for (const [i, label] of ['舊鄉鎮','舊段','舊地號','舊面積'].entries()) sheet.getCell(2, 21+i).value = label;
  sheet.getRow(3).values = [1, '', '屏東縣', '高樹鄉', '泰興', '879'];
  sheet.getRow(1125).values = [2, '', '屏東縣', '高樹鄉', '泰興', '880'];
  sheet.getCell('I1126').value = {formula:'SUM(I3:I1125)', result:321};
  sheet.getCell('P1126').value = {formula:'SUM(P3:P1125)'};
  const book = await Sheets.load(await source.xlsx.writeBuffer());
  const tab = book.worksheets[0];
  const {header, mapping} = Sheets.detect(tab);
  assert.equal(header, 1);
  assert.deepEqual(mapping, {city:3, town:4, section:5, sub:0, lot:6});
  const records = Sheets.rows(tab, header, mapping);
  assert.deepEqual(records.map(r => [r.row, r.lot]), [[3, '879'], [1125, '880']]);
  const out = await Sheets.output(book, tab, header, records.map(r => ({row:r.row, source:'portal', value:650})));
  const saved = (await Sheets.load(out)).worksheets[0];
  assert.equal(saved.getCell('Z2').value, null);
  assert.equal(saved.getCell('Z3').value, 650);
  assert.equal(saved.getCell('Z1125').value, 650);
  assert.equal(saved.getCell('Z1126').value, null);
  assert.equal(saved.getCell('P1126').formula, 'SUM(P3:P1125)');
  assert.equal(saved.getCell('I1126').formula, 'SUM(I3:I1125)');
  assert.equal(saved.getCell('U2').value, '舊鄉鎮');
});

test('keep incomplete records, non-SUM content and formulas in mapped columns', () => {
  const sheet = new ExcelJS.Workbook().addWorksheet('資料');
  sheet.addRow(['鄉鎮', '段', '地號', '其他', '備註']);
  sheet.mergeCells('A1:A2');
  sheet.getCell('B2').value = '泰興段';
  sheet.getCell('A3').value = '高樹鄉';
  sheet.mergeCells('A3:A4');
  sheet.getCell('B3').value = '泰興段';
  for (const n of [3,4,5,6]) sheet.getCell('D'+n).value = {formula:'SUM($D$1:$D$2)', result:50};
  sheet.getCell('E5').value = '待查';
  sheet.getCell('E6').value = 0;
  sheet.getCell('D7').value = {formula:'SUM(D3:D6)+1', result:201};
  sheet.getCell('D8').value = '=SUM(D3:D6)';
  sheet.getCell('C9').value = {formula:'SUM(C3:C6)', result:879};
  sheet.getCell('D10').value = {formula:'sum( $D$3 : $D$6 )', result:200};
  const rows = Sheets.rows(sheet, 1, Sheets.detect(sheet).mapping);
  assert.deepEqual(rows.map(r => r.row), [2,3,4,5,6,7,8,9]);
  assert.equal(rows[1].lot, '');
  assert.equal(rows[2].town, '高樹鄉');
  assert.equal(rows.at(-1).lot, '879');
});

test('numbers and cached formulas survive import, dates and errors cannot turn into lot numbers', async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('清單');
  sheet.addRow(['縣市別', '行政區', '段小段', '地號']);
  sheet.addRow([{richText: [{text: '新北'}, {text: '市'}]}, '中和區', '某段', 10020]);
  sheet.getCell('D2').numFmt = '0000"-"0000';
  sheet.getCell('D3').value = 10020;
  sheet.getCell('D3').numFmt = '00000000';
  sheet.getCell('D4').value = 10020;
  sheet.getCell('D5').value = {formula: '1+2', result: 3};
  sheet.getCell('D6').value = {formula: '1+2'};
  sheet.getCell('D7').value = new Date('2025-01-03T00:00:00Z');
  sheet.getCell('D8').value = {error: '#N/A'};
  sheet.getCell('D9').value = '003-1';
  sheet.mergeCells('D9:D10');
  sheet.getCell('A10').value = '新北市';
  const saved = (await Sheets.load(await book.xlsx.writeBuffer())).worksheets[0];
  const {mapping, header} = Sheets.detect(saved);
  const rows = Sheets.rows(saved, header, mapping);
  assert.equal(rows[0].city, '新北市');
  assert.deepEqual(rows.map(r => r.lot), ['0001-0020', '00010020', '10020', '3', '[公式無結果]', '[Excel 日期]', '[Excel 錯誤]', '003-1', '']);
});

test('export preserves unrelated data, formulas, names, styles and original source on repeated runs', async () => {
  const source = new ExcelJS.Workbook();
  source.addWorksheet('其他').getCell('A2').value = {formula: '1+2', result: 3};
  const selected = source.addWorksheet('清單');
  selected.getRow(2).values = [...sample[0], '舊公告現值'];
  selected.getRow(3).values = [...sample[1], 455];
  selected.getRow(5).values = [...sample[2], 672];
  selected.getCell('E3').font = {bold: true};
  selected.autoFilter = 'A2:F5';
  const book = await Sheets.load(await source.xlsx.writeBuffer());
  const sheet = book.worksheets[1];
  const url = 'https://openapi.moi.gov.tw/WEBAPI/LandPrice/Lastest?CITY=T&SEC=0001';
  for (const price of [123456, 654321]) {
    const results = [
      {row: 5, value: null, status: '找不到地號', code: '', date: '2026-06-01'},
      {row: 3, value: price, status: '查詢成功', code: 'T-0001', date: '2026-06-01', year: 115,
        moi: price, county: price, lotId: '05960000', url}
    ];
    const exported = await Sheets.load(await Sheets.output(book, sheet, 2, results));
    assert.equal(sheet.columnCount, 6);
    assert.equal(sheet.autoFilter, 'A2:F5');
    assert.deepEqual(exported.worksheets.map(s => s.name), ['其他', '清單']);
    assert.deepEqual(exported.worksheets[0].getCell('A2').value, {formula: '1+2', result: 3});
    const saved = exported.getWorksheet('清單');
    assert.equal(saved.columnCount, 19);
    assert.equal(saved.autoFilter, 'A2:S5');
    assert.deepEqual(saved.getRow(2).values.slice(7), [
      '公告土地現值（核對一致，元／平方公尺）', '查詢狀態', '段碼（四碼）', '查詢日期', '核對年度（民國）',
      '地政司回傳值（未標年度）', '縣府年度核對值', '比對地號', '地政司來源', '縣府手查地號', '屏東縣查詢頁',
      '地號母號', '地號子號'
    ]);
    assert.deepEqual(saved.getRow(3).values.slice(1), [
      ...sample[1], 455, price, '查詢成功', '0001', '2026-06-01', 115,
      price, price, '05960000', {text: '地政司 T-0001', hyperlink: url},
      '0596-0000', {text: '開啟屏東縣查詢頁', hyperlink: 'https://www2.land.pthg.gov.tw/query/valueprice.jsp?menu=true&type=P'},
      '0596', '0000'
    ]);
    assert.equal(saved.getCell('N3').numFmt, '@');
    assert.equal(saved.getCell('O3').font.underline, true);
    assert.equal(saved.getCell('P3').numFmt, '@');
    assert.equal(saved.getCell('Q3').font.underline, true);
    assert.equal(saved.getCell('Q5').value, null);
    for (const column of ['I', 'R', 'S']) {
      assert.equal(saved.getCell(column + '3').numFmt, '@');
      assert.equal(saved.getCell(column + '5').value, null);
    }
    assert.equal(results[1].code, 'T-0001');
    assert.match(saved.getCell('L3').numFmt, /元／平方公尺/);
    assert.match(saved.getCell('M3').numFmt, /元／平方公尺/);
    assert.ok(saved.getColumn(7).width >= 45);
    assert.equal(saved.getCell('K5').value, null);
    assert.equal(saved.getCell('G3').numFmt, '#,##0');
    assert.equal(saved.getCell('E3').font.bold, true);
    assert.equal(saved.getCell('G4').value, null);
    assert.equal(saved.getCell('G5').value, null);
    assert.equal(saved.getCell('H5').value, '找不到地號');
  }
});

test('unconfirmed prices stay separate, missing data stays blank, and untrusted links are omitted', async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('清單');
  const url = 'https://openapi.moi.gov.tw/WEBAPI/LandPrice/Lastest?CITY=T&SEC=0001';
  const links = [url + '&id=1', url.slice(0, -1), url.replace('CITY=T', 'CITY=A'),
    url.replace('https:', 'http:'), url.replace('.tw/', '.tw.invalid/'), '=1+2', {hyperlink: url}];
  sheet.addRow(sample[0]);
  const results = links.map((link, i) => {
    sheet.addRow(sample[1]);
    return {row: i + 2, value: null, status: '尚未核對', code: 'T-0001', date: '2026-06-02',
      year: 115, moi: i === 0 ? 4500 : null, county: i === 0 ? 4600 : i === 1 ? 0 : '', lotId: '00010002', url: link};
  });
  const saved = (await Sheets.load(await Sheets.output(book, sheet, 1, results))).worksheets[0];
  assert.equal(saved.autoFilter, 'A1:R' + (links.length + 1));
  assert.equal(saved.getCell('F2').value, null);
  assert.equal(saved.getCell('K2').value, 4500);
  assert.equal(saved.getCell('L2').value, 4600);
  assert.equal(saved.getCell('M2').value, '00010002');
  assert.equal(saved.getCell('K3').value, null);
  assert.equal(saved.getCell('L3').value, 0);
  assert.equal(saved.getCell('L4').value, null);
  for (const result of results) assert.equal(saved.getCell('N' + result.row).value, null);
});

test('formatting after the last real column does not move results offscreen', async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('清單');
  sheet.addRows(sample);
  sheet.getCell('XFD1').numFmt = '@';
  sheet.getCell('E2').numFmt = 'yyyy/mm/dd';
  sheet.getCell('J2').numFmt = 'yyyy/mm/dd';
  assert.equal(Sheets.detect(sheet).columns.length, 5);
  const saved = await Sheets.load(await Sheets.output(book, sheet, 1, [
    {row: 2, value: 123, status: '查詢成功', code: 'F-0001', date: '2026-06-01', year: 115}
  ]));
  const result = saved.worksheets[0];
  assert.equal(result.getCell('F2').value, 123);
  assert.equal(result.getCell('E2').numFmt, 'yyyy/mm/dd');
  assert.equal(result.getCell('J2').value, 115);
});

test('CSV preserves 879, padded numbers, quoted notes, blank rows and literal formula-like text', async () => {
  const source = '\uFEFF地區,鄉鎮市,地段名,地號,備註\r\n' +
    '屏東縣,屏東市,和平段,879,"有逗號,有""引號""\n換行"\r\n\r\n' +
    '屏東縣,屏東市,和平段,0879-0000,=1+2\r\n' +
    '屏東縣,屏東市,和平段,"08790000",\r\n' +
    '屏東縣,屏東市,和平段,0879-0003,  附註  ';
  const book = await Sheets.loadCSV(new TextEncoder().encode(source).buffer);
  const sheet = book.worksheets[0];
  const {mapping, header} = Sheets.detect(sheet);
  const records = Sheets.rows(sheet, header, mapping);
  assert.deepEqual(records.map(r => [r.row, r.lot]), [[2, '879'], [4, '0879-0000'], [5, '08790000'], [6, '0879-0003']]);
  assert.equal(sheet.getCell('E2').value, '有逗號,有"引號"\n換行');
  const results = records.map(({row}) => ({row, code: 'T-0014', lotId: row === 6 ? '08790003' : '08790000'}));
  const saved = (await Sheets.load(await Sheets.output(book, sheet, header, results))).worksheets[0];
  assert.equal(saved.getCell('D2').value, '879');
  assert.equal(saved.getCell('E2').value, '有逗號,有"引號"\n換行');
  assert.equal(saved.getCell('E4').type, ExcelJS.ValueType.String);
  assert.equal(saved.getCell('E4').value, '=1+2');
  assert.equal(saved.getCell('D5').value, '08790000');
  assert.equal(saved.getCell('E6').value, '  附註  ');
  assert.equal(saved.getCell('M2').value, '08790000');
  assert.equal(saved.getCell('O2').value, '0879-0000');
  assert.equal(saved.getCell('O2').numFmt, '@');
  assert.equal(saved.getCell('O3').value, null);
  assert.equal(saved.getCell('O6').value, '0879-0003');
  assert.equal(saved.getCell('H2').value, '0014');
  assert.equal(saved.getCell('Q2').value, '0879');
  assert.equal(saved.getCell('R2').value, '0000');
  assert.equal(saved.getCell('R6').value, '0003');
  assert.equal(saved.getCell('P2').value.hyperlink, 'https://www2.land.pthg.gov.tw/query/valueprice.jsp?menu=true&type=P');
});

test('CSV accepts Big5 and code-based headers, including English names', async () => {
  const big5 = Buffer.from('B66DC2EDA5AB2CA661AC71A6572CA661B8B90D0AABCCAA46A5AB2CA94DA5ADAC712C303837392D30303030', 'hex');
  const sheet = (await Sheets.loadCSV(big5)).worksheets[0];
  assert.deepEqual(Sheets.rows(sheet, 1, Sheets.detect(sheet).mapping), [
    {row: 2, city: '', town: '屏東市', section: '和平段', sub: '', lot: '0879-0000'}
  ]);
  for (const labels of ['township,section,landSN', '鄉鎮市,段代碼,地號', 'TownCode,SectionCode,LANDNO']) {
    const tab = (await Sheets.loadCSV(Buffer.from(labels + '\r01,0014,08790000\r'))).worksheets[0];
    assert.deepEqual(Sheets.rows(tab, 1, Sheets.detect(tab).mapping), [
      {row: 2, city: '', town: '01', section: '0014', sub: '', lot: '08790000'}
    ]);
  }
});

test('CSV rejects annual data, malformed quoted cells, empty files and undecodable input', async () => {
  await assert.rejects(Sheets.loadCSV(Buffer.from('\uFEFF\n"township","section","landSN","curLandValue"\r\n01,0014,08790000,123')), /這是縣府年度檔/);
  await assert.rejects(Sheets.loadCSV(Buffer.from('地號,備註\n879,"未結束')), /雙引號/);
  await assert.rejects(Sheets.loadCSV(Buffer.from('地號,備註\n879,"錯"字')), /多餘文字/);
  await assert.rejects(Sheets.loadCSV(Buffer.from(' , ,\n\n')), /沒有資料/);
  await assert.rejects(Sheets.loadCSV(Buffer.from([0x81])), /編碼/);
});

test('county lookup link is available only when both section and parcel are valid', async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('清單');
  sheet.addRow(['地號']);
  const rows = [['T-0014', '08790000'], ['F-0014', '08790000'], ['T-0000', '08790000'], ['T-0014', '00000000'], ['T-0014', '879'], ['', '08790000']];
  const results = rows.map(([code, lotId], i) => {
    sheet.addRow([lotId]);
    return {code, lotId, row: i+2};
  });
  const exported = (await Sheets.load(await Sheets.output(book, sheet, 1, results))).worksheets[0];
  assert.ok(exported.getCell('L2').hyperlink);
  for (let i = 3; i <= 7; i++) assert.equal(exported.getCell('L'+i).value, null);
});

test('CSV detects separate parcel columns without silently converting missing or malformed numbers', async () => {
  for (const [mainName, childName] of [['地號母號','地號子號'], ['母號','子號'], ['母地號','子地號'], ['地號','子號']]) {
    const csv = '鄉鎮市,段碼（四碼）,' + mainName + ',' + childName + '\r\n' +
      '01,1367,879,0000\r\n01,1367,0879,0003\r\n01,1367,879,\r\n01,1367,,3\r\n01,1367,879,  ';
    const sheet = (await Sheets.loadCSV(Buffer.from(csv))).worksheets[0];
    const {header, mapping} = Sheets.detect(sheet);
    assert.deepEqual(mapping, {city: 0, town: 1, section: 2, sub: 0, lot: 3, child: 4});
    const rows = Sheets.rows(sheet, header, mapping);
    assert.deepEqual(rows.map(r => [r.lot, r.child]), [
      ['879', '0000'], ['0879', '0003'], ['879', ''], ['', '3'], ['879', '  ']
    ]);
    assert.equal('child' in Sheets.rows(sheet, header, {...mapping, child: 0})[0], false);
  }
});

test('split Excel numbers retain dates, missing values and merged-cell warnings', async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('地號');
  sheet.addRows([
    ['鄉鎮', '段碼', '地號母號', '地號子號'],
    ['01', '1367', 879, 0],
    ['01', '1367', 879, new Date('2026-05-13T00:00:00Z')],
    ['01', '1367', new Date('2026-05-14T00:00:00Z'), 3],
    ['01', '1367', null, 3],
    ['01', '1367', 12, {formula:'A1+A2'}],
    ['01', '1367', 13, 2],
    ['01', '1367', 14, null]
  ]);
  sheet.mergeCells('D7:D8');
  const saved = (await Sheets.load(await book.xlsx.writeBuffer())).worksheets[0];
  const {header, mapping} = Sheets.detect(saved);
  const records = Sheets.rows(saved, header, mapping);
  assert.deepEqual(records.map(r => [r.lot, r.child]), [
    ['879', '0'], ['879', '[Excel 日期]'], ['[Excel 日期]', '3'], ['', '3'],
    ['12', '[公式無結果]'], ['13', '2'], ['14', '[合併子號]']
  ]);
  const output = (await Sheets.load(await Sheets.output(book, sheet, 1,
    [{row: 2, code: 'T-1367', lotId: '08790000'}]))).worksheets[0];
  assert.equal(output.getCell('G2').value, '1367');
  assert.equal(output.getCell('P2').value, '0879');
  assert.equal(output.getCell('Q2').value, '0000');
});

test('portal export preserves the returned period and official identifiers without fallback values', async () => {
  const book = await Sheets.loadCSV(Buffer.from('鄉鎮,段名,地號,備註\n高樹,泰興,879,保留\n高樹,泰興,879,歷年\n高樹,泰興,880,未完成\n'));
  const result = {
    source: 'portal', code: 'T-1367', townName: '高樹鄉', sectionName: '泰興段', lotId: '08790000',
    date: '2026-12-31', year: '當期', value: 650, status: '縣府查詢成功', county: 640, moi: 610,
    url: 'https://openapi.moi.gov.tw/WEBAPI/LandPrice/Lastest?CITY=T&SEC=1367'
  };
  const buffer = await Sheets.output(book, book.worksheets[0], 1, [
    {...result, row: 3, year: '115年01月', value: 640},
    {...result, row: 2},
    {...result, row: 4, year: null, value: null, lotId: '08800000', status: '等待驗證'}
  ]);
  const sheet = (await Sheets.load(buffer)).worksheets[0];
  assert.equal(sheet.autoFilter, 'A1:P4');
  assert.deepEqual(sheet.getRow(1).values.slice(5), [
    '公告土地現值（屏東縣政府，元／平方公尺）', '查詢狀態', '段碼（四碼）', '查詢日期', '縣府基期',
    '鄉鎮市（標準名稱）', '段小段（標準名稱）', '比對地號', '縣府手查地號', '屏東縣查詢頁', '地號母號', '地號子號'
  ]);
  assert.deepEqual(sheet.getRow(2).values.slice(1), [
    '高樹', '泰興', '879', '保留', 650, '縣府查詢成功', '1367', '2026-12-31', '當期', '高樹鄉', '泰興段',
    '08790000', '0879-0000', {text: '開啟屏東縣查詢頁', hyperlink: 'https://www2.land.pthg.gov.tw/query/valueprice.jsp?menu=true&type=P'},
    '0879', '0000'
  ]);
  assert.equal(sheet.getCell('E2').numFmt, '#,##0');
  for (const column of ['G','I','L','M','O','P']) assert.equal(sheet.getCell(column + '2').numFmt, '@');
  assert.equal(sheet.getCell('N2').font.underline, true);
  assert.equal(sheet.getCell('I3').value, '115年01月');
  assert.equal(sheet.getCell('E3').value, 640);
  assert.equal(sheet.getCell('E4').value, null);
  assert.equal(sheet.getCell('F4').value, '等待驗證');
  assert.equal(sheet.getCell('I4').value, null);
  await assert.rejects(Sheets.output(book, book.worksheets[0], 1, [{...result, row: 2}, {row: 3}]), /分開匯出/);
});

test('annual exports show the year and trusted source, reimporting keeps original split columns', async () => {
  const book = await Sheets.loadCSV(Buffer.from('鄉鎮,段碼,母號,子號\n高樹鄉,1367,879,0\n高樹鄉,1367,880,1'));
  const sheet = book.worksheets[0], {mapping} = Sheets.detect(sheet);
  const towns = [{id:'11', name:'高樹鄉', sections:[['1367','泰興','']]}];
  const input = Sheets.rows(sheet,1,mapping);
  const annual = (year,custom=false)=>Annual.query(towns,{'111367':'8790000,640'},input,year,'2027-01-01',custom);
  const output = results=>Sheets.output(book,sheet,1,results);
  for (const [year,custom] of [[115,false],[116,true]]) {
    const saved = (await Sheets.load(await output(annual(year,custom)))).worksheets[0];
    assert.match(saved.getCell('E1').value,/年度檔/);
    assert.equal(saved.getCell('E2').value,640);
    assert.equal(saved.getCell('E3').value,null);
    assert.match(saved.getCell('F2').value,custom?/自行載入年檔/:/縣府年度檔/);
    assert.match(saved.getCell('F3').value,/未列/);
    assert.equal(saved.getCell('I1').value,'年度檔年份（民國）');
    assert.equal(saved.getCell('I2').value,year);
    assert.equal(saved.getCell('J2').value,'高樹鄉');
    assert.equal(saved.getCell('K2').value,'泰興段');
    assert.equal(saved.getCell('L2').value,'08790000');
    assert.equal(saved.getCell('M1').value,'年度檔來源');
    assert.deepEqual(saved.getCell('M2').value,custom?'自行載入年檔':{text:'115 年縣府年度檔',hyperlink:'https://data.gov.tw/dataset/176394'});
    assert.equal(saved.getCell('N3').value,'0880-0001');
    assert.equal(saved.getCell('P2').value,'0879');
    assert.equal(saved.getCell('Q2').value,'0000');
    saved.getCell('C2').value='900';
    saved.getCell('D2').value='3';
    const again=Sheets.detect(saved);
    assert.deepEqual(again.mapping,mapping);
    assert.equal(Sheets.rows(saved,1,again.mapping)[0].child,'3');
  }
  const [a,b]=annual(115);
  for (const other of [{...b,source:'portal'},{...b,source:undefined},annual(114)[1],
    annual(115,true)[1],{...b,url:'https://example.org/'}]) {
    await assert.rejects(output([a,other]),/分開匯出/);
  }
});

test('reimporting earlier results uses the edited original lot and never borrows an exported child', async () => {
  for (const split of [true, false]) {
    const input = split ? '鄉鎮,段碼,母號,子號\n高樹鄉,1367,879,3' : '鄉鎮,段碼,地號\n高樹鄉,1367,879-3';
    let book = await Sheets.loadCSV(Buffer.from(input));
    const original = Sheets.detect(book.worksheets[0]).mapping;
    const result = {row: 2, code: 'T-1367', lotId: '08790003', townName: '高樹鄉', sectionName: '泰興段'};
    for (const source of ['portal', 'comparison', 'portal']) {
      book = await Sheets.load(await Sheets.output(book, book.worksheets[0], 1, [{...result, source}]));
      const sheet = book.worksheets[0];
      sheet.getCell(1, sheet.columnCount - (source === 'portal' ? 11 : 12)).value = '前次公告土地現值';
      const {mapping, columns} = Sheets.detect(sheet);
      assert.deepEqual(mapping, original);
      assert.match(columns.at(-1).label, /地號子號/);
      sheet.getCell('C2').value = '880';
      if (split) sheet.getCell('D2').value = '13';
      const [row] = Sheets.rows(sheet, 1, mapping);
      assert.equal(row.lot, '880');
      assert.equal(row.child, split ? '13' : undefined);
    }
  }
});
