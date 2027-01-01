(() => {
  'use strict';
  const sources = Object.freeze({
    114: 'https://data.gov.tw/dataset/172462',
    115: 'https://data.gov.tw/dataset/176394'
  });

  // This mode reads only the selected annual snapshot. It never consults
  // the portal or treats a value from a different period as a replacement.
  function query(towns, packed, rows, year, date, custom = false) {
    if (!/^[1-9]\d{2}$/.test(String(year)) || (!custom && !sources[year]))
      throw new Error('請確認年度檔的民國年及來源。');
    const url = custom ? '' : sources[year];
    const label = year + ' 年' + (custom ? '自行載入年檔' : '縣府年度檔');
    const results = Land.prepare(towns, packed, rows, year, date);
    for (const r of results) {
      r.source = 'annual';
      r.custom = custom;
      r.url = url;
      if (r.error) {
        r.status = label + '，' + r.error;
      } else if (r.county == null) {
        r.status = label + '未列此地號，請核對年度與地段';
      } else if (!Number.isSafeInteger(r.county) || r.county <= 0) {
        r.county = null;
        r.status = label + '現值異常，請人工核對';
      } else {
        r.value = r.county;
        r.status = label + '查詢成功';
      }
    }
    return results;
  }

  globalThis.Annual = Object.freeze({query, sources});
})();
