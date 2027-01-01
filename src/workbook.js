(() => {
  'use strict';

  // Each export starts with the uploaded bytes. Retrying a query leaves the
  // preview, the input file, and the original workbook in memory unchanged.
  const originals = new WeakMap();
  const aliases = {
    city: ['縣市', '縣市別', '縣市名', '縣市名稱', '地區', '地區縣市', '縣市地區', '直轄市縣市', '縣市區域', 'city', 'county'],
    town: ['鄉鎮市區', '鄉鎮', '鄉鎮市', '鄉鎮區', '鄉鎮名稱', '鄉鎮市名', '鄉鎮市區名', '鄉鎮市區名稱', '行政區', '行政區名', '行政區名稱', '鄉鎮行政區', '區名', '區', 'town', 'district', 'township', '鄉鎮代碼', '鄉鎮市代碼', 'towncode'],
    section: ['地段名', '地段名稱', '地段', '段名', '段名稱', '段', '段小段', '地段小段', '段小段名', '段小段名稱', '段別', 'section', 'segment', '段代碼', '地段代碼', '段碼', '地段碼', 'sectioncode', '段碼四碼'],
    sub: ['小段', '小段名', '小段名稱', '地小段', 'subsection'],
    lot: ['地號', '土地地號', '地號碼', '地號母號子號', '地號母子號', '地號8碼', '地號八碼', '地號完整', '完整地號', 'landno', 'lid', 'lot', 'landsn', '地號母號', '母號', '母地號'],
    child: ['地號子號', '子號', '子地號']
  };
  const fields = Object.keys(aliases);
  const lookupLabels = ['縣府手查地號', '屏東縣查詢頁', '地號母號', '地號子號'];
  const comparisonLabels = [
    '公告土地現值（核對一致，元／平方公尺）', '查詢狀態', '段碼（四碼）', '查詢日期', '核對年度（民國）',
    '地政司回傳值（未標年度）', '縣府年度核對值', '比對地號', '地政司來源', ...lookupLabels
  ];
  const portalLabels = [
    '公告土地現值（屏東縣政府，元／平方公尺）', '查詢狀態', '段碼（四碼）', '查詢日期', '縣府基期',
    '鄉鎮市（標準名稱）', '段小段（標準名稱）', '比對地號', ...lookupLabels
  ];
  const annualLabels = [
    '公告土地現值（年度檔，元／平方公尺）', '查詢狀態', '段碼（四碼）', '查詢日期', '年度檔年份（民國）',
    '鄉鎮市（標準名稱）', '段小段（標準名稱）', '比對地號', '年度檔來源', ...lookupLabels
  ];

  // Some spreadsheet producers explicitly prefix SpreadsheetML elements
  // with x: and use package-absolute relationship targets. ExcelJS needs
  // equivalent default namespace tags and relative targets in its input.
  // Convert only in memory, only after a failed read of a matching workbook.
  async function prefixedInput(bytes,error) {
    if (!globalThis.JSZip) throw error;
    const zip=await JSZip.loadAsync(bytes);
    const ns='xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const main=await zip.file('xl/workbook.xml')?.async('string');
    if (!main?.includes('<x:workbook ') || !main.includes(ns)) throw error;
    for (const part of zip.file(/^xl\/(?:workbook|styles|sharedStrings|worksheets\/sheet\d+|tables\/table\d+)\.xml$/)) {
      const xml=await part.async('string');
      if (xml.includes(ns)) zip.file(part.name,xml.replace(ns,ns.replace('xmlns:x','xmlns')).replace(/<(\/?)x:/g,'<$1'));
    }
    for (const part of zip.file(/^xl\/(?:worksheets\/)?_rels\/(?:workbook|sheet\d+)\.xml\.rels$/)) {
      const prefix=part.name.startsWith('xl/worksheets/')?'../':'';
      const xml=await part.async('string');
      zip.file(part.name,xml.replace(/Target="\/xl\/((?:tables\/table\d+|worksheets\/sheet\d+|styles|sharedStrings)\.xml)"/g,'Target="'+prefix+'$1"'));
    }
    return zip.generateAsync({type:'uint8array'});
  }
  async function load(buffer) {
    let book = new ExcelJS.Workbook();
    try {await book.xlsx.load(buffer)}
    catch(error) {
      buffer=await prefixedInput(buffer,error);
      book=new ExcelJS.Workbook();
      await book.xlsx.load(buffer);
    }
    if (!book.worksheets.length) throw new Error('找不到工作表。');
    originals.set(book, buffer);
    return book;
  }

  function decodeCSV(buffer) {
    // A replacement character in a town or section name can change the match.
    // UTF-8 (with or without BOM) takes priority over traditional Big5 exports.
    for (const name of ['utf-8', 'big5']) {
      try {
        const value = new TextDecoder(name, {fatal: true}).decode(buffer);
        if (!value.includes('\0')) return value;
      } catch { /* Try the next encoding. */ }
    }
    throw new Error('無法判斷 CSV 編碼，請另存為 CSV UTF-8 後再試。');
  }

  // Yield one logical record at a time so a full county data file can be
  // rejected at its header before allocating hundreds of thousands of rows.
  function* csvRecords(data) {
    let record = [], value = '', quoted = false, closed = false;
    for (let i = 0; i < data.length; i++) {
      const c = data[i];
      if (quoted) {
        if (c !== '"') value += c;
        else if (data[i + 1] === '"') { value += '"'; i++; }
        else { quoted = false; closed = true; }
      } else if (c === ',' || c === '\r' || c === '\n') {
        record.push(value);
        value = '';
        closed = false;
        if (c !== ',') {
          yield record;
          record = [];
          if (c === '\r' && data[i + 1] === '\n') i++;
        }
      } else if (closed) {
        if (c !== ' ' && c !== '\t') throw new Error('CSV 引號後有多餘文字，請檢查欄位分隔。');
      } else if (c === '"' && !value) quoted = true;
      else value += c;
    }
    if (quoted) throw new Error('CSV 的雙引號未成對，請檢查含引號或換行的欄位。');
    if (record.length || value || closed) yield [...record, value];
  }

  async function loadCSV(buffer) {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('土地清單');
    let rowNumber = 0, hasContent = false;
    for (const cells of csvRecords(decodeCSV(buffer))) {
      ++rowNumber;
      if (!cells.some(c => c.trim())) continue;
      if (!hasContent && cells.length === 4 &&
          cells.map(c => c.trim().toLowerCase()).join(',') === 'township,section,landsn,curlandvalue') {
        throw new Error('這是縣府年度檔，請使用「來源與基期」選單載入。');
      }
      if (cells.length > 16384 || rowNumber > 1048576) throw new Error('CSV 超過 Excel 工作表的欄數或列數上限。');
      hasContent = true;
      // Literal strings preserve leading zeros and prevent formulas, dates
      // and scientific notation from being interpreted during Excel export.
      sheet.getRow(rowNumber).values = cells;
    }
    if (!hasContent) throw new Error('CSV 檔案沒有資料。');
    for (let i = 1; i <= sheet.columnCount; i++) {
      const column = sheet.getColumn(i);
      column.width = 22;
      column.numFmt = '@';
    }
    return book;
  }

  function text(cell, lot = false, raw = false) {
    if (!cell) return '';
    let value = cell.value;
    if (value && typeof value === 'object' && ('formula' in value || 'sharedFormula' in value)) {
      if (value.result == null) return '[公式無結果]';
      value = value.result;
    }
    if (value == null) return '';
    if (value instanceof Date) return '[Excel 日期]';
    if (value.error) return '[Excel 錯誤]';
    if (value.richText) return value.richText.map(part => part.text).join('').trim();
    if (value.hyperlink) return String(value.text ?? '').trim();
    if (lot && Number.isSafeInteger(value) && value >= 0 && value <= 99999999) {
      // Excel stores a formatted 0001-0020 as 10020. Only reapply known
      // cadastral formats, never infer a missing separator from punctuation.
      const format = (cell.numFmt || '').split(';')[0].replace(/["\\]/g, '');
      if (format === '00000000' || format === '0000-0000') {
        const padded = String(value).padStart(8, '0');
        return format === '00000000' ? padded : padded.slice(0, 4) + '-' + padded.slice(4);
      }
    }
    return raw ? String(value) : String(value).trim();
  }

  function mapHeaders(row) {
    const mapping = {city: 0, town: 0, section: 0, sub: 0, lot: 0};
    const priority = {};
    let resultEnd = 0;
    row?.eachCell((cell, index) => {
      if (cell.master !== cell || index <= resultEnd) return;
      // A reimported workbook may contain several prior exports. Their split
      // IDs must not override an edited input lot or supply a stale child.
      const heading = text(cell);
      // Check the identifier groups separately so renaming the price column
      // (e.g. adding a year) or removing a price does not affect detection.
      if (heading === '段碼（四碼）' && index > 1 && text(row.findCell(index - 1)) === '查詢狀態' &&
          text(row.findCell(index + 1)) === '查詢日期') return;
      if (heading === lookupLabels[0] && lookupLabels.every((name, i) => text(row.findCell(index + i)) === name)) {
        resultEnd = index + lookupLabels.length - 1;
        return;
      }
      const label = heading.normalize('NFKC').toLowerCase()
        .replace(/[\s_·/、()\[\]*:：-]/g, '')
        .replace(/^(?:土地坐落|坐落)/, '').replace(/(?:必填|選填)$/, '');
      for (const field of fields) {
        const rank = aliases[field].indexOf(label);
        if (rank >= 0 && rank < (priority[field] ?? Infinity)) {
          priority[field] = rank;
          mapping[field] = index;
        }
      }
    });
    return mapping;
  }

  // Formatting an entire header row in Excel can make columnCount 16,384.
  // Include gaps and merged ranges, ignoring trailing style-only cells.
  function usedWidth(sheet) {
    let last = 0;
    sheet.eachRow(row => row.eachCell((cell, index) => { last = Math.max(last, index); }));
    return last;
  }

  function detect(sheet, header) {
    if (!Number.isInteger(header) || header < 1) {
      header = 1;
      let best = -1;
      for (let i = 1; i <= Math.min(50, sheet.rowCount); i++) {
        const row = sheet.findRow(i);
        if (!row?.hasValues) continue;
        const found = mapHeaders(row);
        const score = fields.reduce((n, key) => n + (found[key] ? (key === 'sub' ? 1 : 2) : 0), 0);
        if (score > best) {
          header = i;
          best = score;
        }
        if (score >= 8) break;
      }
    }
    const row = sheet.findRow(header);
    const columns = Array.from({length: usedWidth(sheet)}, (_, offset) => {
      const index = offset + 1;
      const label = text(row?.findCell(index)) || '未命名';
      return {index, label: sheet.getColumn(index).letter + ' · ' + label};
    });
    return {header, columns, mapping: mapHeaders(row)};
  }

  function rows(sheet, header, mapping) {
    const records = [];
    const mapped = fields.map(key => mapping[key]).filter(Boolean);
    const rangeSum = /^=?\s*SUM\s*\(\s*\$?[A-Z]{1,3}\$?\d+\s*:\s*\$?[A-Z]{1,3}\$?\d+\s*\)$/i;
    sheet.eachRow((row, number) => {
      if (number <= header) return;
      // Other headings may occupy the next line, e.g. pre-resurvey parcels.
      // Skip it only if every mapped cell is still part of the chosen header.
      if (mapped.length && mapped.every(index => row.findCell(index)?.master.row === header)) return;
      let populated = false, sumsOnly = true;
      row.eachCell(cell => {
        if (!sumsOnly || cell.master !== cell || !text(cell)) return;
        populated = true;
        sumsOnly = rangeSum.test(cell.value.formula ?? '');
      });
      // Preserve incomplete records, including inherited township values,
      // notes and literal CSV text that happens to look like a formula.
      if (!populated || (sumsOnly && !mapped.some(index => text(row.findCell(index))))) return;
      const record = {row: number};
      for (const key of fields) {
        if (key === 'child' && !mapping.child) continue;
        const cell = mapping[key] ? row.findCell(mapping[key]) : null;
        // A merged town or section may apply to many rows. A merged lot
        // number is ambiguous, so never duplicate it on implicit rows.
        if (key === 'child') {
          // A blank child means no sub-number. An ambiguous merged child
          // must not silently select the main lot instead.
          record.child = cell && cell.master !== cell ? '[合併子號]' : text(cell, false, true);
        } else {
          record[key] = key === 'lot' && cell && cell.master !== cell ? '' : text(cell, key === 'lot');
        }
      }
      records.push(record);
    });
    return records;
  }

  function style(cell, isHeader, shaded, warning = false) {
    const bg = isHeader ? '155647' : warning ? 'FFF3DB' : shaded ? 'EAF5EF' : 'FFFFFF';
    const fg = isHeader ? 'FFFFFF' : warning ? '874609' : '1C3831';
    cell.fill = {type: 'pattern', pattern: 'solid', fgColor: {argb: 'FF' + bg}};
    cell.font = {name: 'Microsoft JhengHei', size: 11, bold: isHeader, color: {argb: 'FF' + fg}};
    cell.alignment = {vertical: 'middle', horizontal: isHeader ? 'center' : typeof cell.value === 'number' ? 'right' : 'left'};
  }

  function sourceLink(url) {
    if (typeof url !== 'string') return null;
    const match = /^https:\/\/openapi\.moi\.gov\.tw\/WEBAPI\/LandPrice\/Lastest\?CITY=T&SEC=(\d{4})$/.exec(url);
    return match ? {text: '地政司 T-' + match[1], hyperlink: url} : null;
  }

  function countyLink(lot, sectionCode) {
    if (!lot || +lot < 10000 || !sectionCode) return null;
    return {text: '開啟屏東縣查詢頁', hyperlink: 'https://www2.land.pthg.gov.tw/query/valueprice.jsp?menu=true&type=P'};
  }

  async function output(book, sheet, header, results) {
    const mode = results[0]?.source || 'comparison';
    const portal = mode === 'portal', annual = mode === 'annual';
    if (results.some(r => (r.source || 'comparison') !== mode))
      throw new Error('請分開匯出縣府直查、年度檔與核對結果。');
    if (annual && results.some(r => r.year !== results[0].year || r.custom !== results[0].custom ||
        !Number.isInteger(r.year) || (r.custom ? r.url : !r.url || r.url !== Annual.sources[r.year])))
      throw new Error('年度檔來源或年份不符，請確認後分開匯出。');
    const copy = new ExcelJS.Workbook();
    await copy.xlsx.load(originals.get(book) ?? await book.xlsx.writeBuffer());
    const target = copy.getWorksheet(sheet.name);
    const start = usedWidth(target) + 1;
    const labels = annual ? annualLabels : portal ? portalLabels : comparisonLabels;
    const widths = [52, 62, 19, 18, 24, portal || annual ? 24 : 35, 31, 18, ...(portal ? [] : [24]), 20, 26, 16, 16];
    const manualOffset = labels.length - lookupLabels.length;
    const end = start + labels.length - 1;
    if (end > 16384) throw new Error('工作表右側空間不足，請清除未使用的欄位。');
    labels.forEach((label, offset) => {
      target.getColumn(start + offset).width = widths[offset];
      const cell = target.getRow(header).getCell(start + offset);
      cell.style = {};
      cell.value = label;
      style(cell, true, false);
    });
    const amount = v => Number.isFinite(v) ? v : null;
    let lastRow = header;
    results.forEach(({row, value, status, code, date, year, moi, county, townName, sectionName, lotId, url}, i) => {
      const price = annual && (!Number.isSafeInteger(value) || value <= 0) ? null : amount(value);
      const sectionCode = /^T-((?!0000)\d{4})$/.exec(code)?.[1] ?? null;
      const lot = /^\d{8}$/.test(String(lotId)) ? String(lotId) : null;
      const mother = lot && +lot >= 10000 ? lot.slice(0, 4) : null;
      const child = mother ? lot.slice(4) : null;
      const manualLot = mother ? mother + '-' + child : null;
      lastRow = Math.max(lastRow, row);
      const sourceData = portal || annual ? [townName, sectionName, lot] : [amount(moi), amount(county), lot, sourceLink(url)];
      if (annual) sourceData.push(url ? {text:year+' 年縣府年度檔', hyperlink:url} : '自行載入年檔');
      [price, status, sectionCode, date, year, ...sourceData,
        manualLot, countyLink(lot, sectionCode), mother, child].forEach((v, offset) => {
        const cell = target.getRow(row).getCell(start + offset);
        cell.style = {};
        cell.value = v ?? null;
        style(cell, false, i % 2 === 0, offset === 1 && price == null);
        if (offset === 0 || (!portal && !annual && (offset === 5 || offset === 6))) {
          const number = v != null && !Number.isInteger(v) ? '#,##0.00##' : '#,##0';
          cell.numFmt = offset === 0 ? number : number + '" 元／平方公尺"';
        }
        if ([2, 7, manualOffset, manualOffset + 2, manualOffset + 3].includes(offset) ||
            (portal && offset === 4)) cell.numFmt = '@';
        if (v?.hyperlink) cell.font = {...cell.font, color: {argb: 'FF076859'}, underline: true};
      });
    });
    // Keep the new columns in the same filter as the input. Do not overlap
    // unrelated filter ranges or structured tables with a new filter.
    const filter = typeof target.autoFilter === 'string' && /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(target.autoFilter);
    if (filter && Number(filter[2]) === header && filter[3] === target.getColumn(start - 1).letter) {
      target.autoFilter = filter[1] + header + ':' + target.getColumn(end).letter + Math.max(lastRow, Number(filter[4]));
    } else if (!target.autoFilter && !target.getTables().length && lastRow > header) {
      target.autoFilter = 'A' + header + ':' + target.getColumn(end).letter + lastRow;
    }
    return copy.xlsx.writeBuffer();
  }

  async function sample(data) {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('土地清單', {views: [{state: 'frozen', ySplit: 1, showGridLines: false}]});
    const count = data[0].length;
    const lot = count - 1;
    data[0].forEach((_, offset) => {
      const i = offset + 1;
      const column = sheet.getColumn(i);
      column.width = i === count ? 48 : i === 3 ? 30 : 18;
      if (i === lot) column.numFmt = '@';
    });
    data.forEach((values, i) => {
      const row = sheet.addRow(values.map((v, j) => j + 1 === lot ? String(v ?? '') : v));
      row.height = i === 0 ? 29 : 24;
      for (let j = 1; j <= count; j++) style(row.getCell(j), i === 0, i % 2 === 1);
    });
    sheet.autoFilter = 'A1:' + sheet.getColumn(count).letter + data.length;
    return book.xlsx.writeBuffer();
  }

  globalThis.Sheets = Object.freeze({load, loadCSV, detect, rows, output, sample});
})();
