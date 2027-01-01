(() => {
  'use strict';
  const clean = s => String(s ?? '').normalize('NFKC').replace(/\s+/g, '').replaceAll('台', '臺');
  const four = n => String(n).padStart(4, '0');
  const numberName = s => ({'壹':'一','ㄧ':'一','1':'一','2':'二','3':'三','4':'四','5':'五','6':'六','7':'七','8':'八','9':'九'}[s] || s);
  const fullName = ([,base,sub]) => base + '段' + (sub ? sub + '小段' : '');

  function parseLot(input, separateChild) {
    const raw = String(input ?? '').normalize('NFKC').trim()
      .replace(/\s*地?號$/, '').replace(/\s*[-‐‑‒–—−之]\s*/g, '-');
    const halves = /^(\d{1,4})(?:-(\d{1,4}))?$/.exec(raw);
    const child = String(separateChild ?? '').normalize('NFKC').trim();
    if (child && !/^\d{1,4}$/.test(child)) return null;
    // Require the full eight digits. A shortened number could be a typo.
    if (halves && +halves[1] > 0) {
      if (child && halves[2] && +child!==+halves[2]) return null;
      return four(halves[1]) + four(halves[2] || child || 0);
    }
    if (/^\d{8}$/.test(raw) && +raw >= 10000 && (!child || raw.slice(4)===four(child))) return raw;
    return null;
  }
  function displayLot(input, separateChild) {
    const lot = parseLot(input, separateChild);
    return lot ? lot.slice(0,4)+'-'+lot.slice(4) : '';
  }

  function sectionMatch(town, name, separateSub) {
    const input = clean(name);
    const sub = numberName(clean(separateSub).replace(/小?段$/, ''));
    if (clean(separateSub) && !sub) return {error:'請填寫完整小段名稱'};
    const numeric = /^(?:T-?)?(\d{1,4})$/i.exec(input);
    const sameBase = [];
    const matches = town.sections.filter(([code, baseName, subName]) => {
      const base = clean(baseName), part = numberName(clean(subName));
      if (numeric) return code === four(numeric[1]) && (!sub || part === sub);
      if (input === base || input === base + '段') {
        sameBase.push(code);
        return part === sub;
      }
      if (!input.startsWith(base + '段') || !part) return false;
      const tail = input.slice(base.length + 1).replace(/小?段$/, '');
      return numberName(tail) === part && (!sub || sub === part);
    });
    if (matches.length === 1) return {section: matches[0]};
    if (matches.length > 1) return {error:'地段重名，請填段代碼'};
    if (sameBase.length && !sub) return {error:'請補上小段名稱'};
    return {error:'請核對地段、小段或現行段代碼'};
  }

  // Each key includes the township. Never resolve a lot from its number alone.
  function resolve(towns, row) {
    const city = clean(row.city);
    if (city && !['屏東縣','屏東','T'].includes(city)) return {error:'縣市非屏東縣或填寫有誤'};
    const place = clean(row.town).replace(/^屏東縣/, '');
    if (!place) return {error:'缺少鄉鎮市'};
    const town = towns.find(t => [clean(t.name),clean(t.name.slice(0,-1)),t.id,String(+t.id),'T'+t.id].includes(place));
    if (!town) return {error:'請核對屏東縣鄉鎮市名稱'};
    if (!clean(row.section)) return {error:'缺少地段'};
    const {section, error} = sectionMatch(town, row.section, row.sub);
    if (error) return {error};
    const resolved = {key:town.id+section[0],code:'T-'+section[0],townName:town.name,sectionName:fullName(section)};
    const lot = parseLot(row.lot,row.child);
    if (!lot) return {...resolved, error: !clean(row.lot) ? '缺少地號' : [row.lot,row.child].includes('[Excel 日期]') ?
      '地號變成日期，請改成文字後重新輸入' : /^\d{5,7}$/.test(clean(row.lot)) ?
      '疑似遺失前導零，請填完整八碼或母號-子號' : clean(row.child) ? '請核對母號、子號是否正確且一致' : '請核對地號，例 141-1 或 01410001'};
    return {...resolved, lotId:lot};
  }

  // The county releases township,section,landSN,curLandValue as fixed-width
  // identifiers. Reject an unrelated table (especially 公告地價) or damaged CSV.
  function parseCountyCSV(text) {
    const lines = text.trim().replace(/^\uFEFF/, '').split(/\r?\n/);
    if (lines[0].replace(/["\s]/g,'').toLowerCase() !== 'township,section,landsn,curlandvalue') {
      throw new Error('欄名不符。請選擇屏東縣政府的「公告土地現值」原始 CSV，確認最後一欄為 curLandValue。');
    }
    const groups = new Map(), ids = new Set();
    let count = 0;
    for (let i=1; i<lines.length; ++i) {
      const line = lines[i].trim().replace(/"/g,'');
      if (!line || line === ',,,') continue;
      const found = /^(\d{2}),(\d{4}),(\d{8}),(\d{1,9})$/.exec(line);
      if (!found || +found[1]<1 || +found[1]>33 || +found[3]<10000)
        throw new Error('第 '+(i+1)+' 列格式不符，請使用未經 Excel 另存的原始 CSV。');
      const [,town,sec,lot,value] = found, key = town + sec;
      if (!groups.has(key)) groups.set(key,new Map());
      const group = groups.get(key);
      if (group.has(+lot)) throw new Error('第 '+(i+1)+' 列地號重複，請核對資料。');
      group.set(+lot, +value);
      ids.add(town);
      count++;
    }
    if (!count) throw new Error('查無可用資料。');
    return {groups,count,townCount:ids.size};
  }

  // Each section is stored as sorted pairs of lot-number deltas and prices.
  function pack(groups) {
    const data = {};
    for (const [key,items] of groups) {
      let last = 0;
      const parts = [];
      for (const id of Array.from(items.keys()).sort((a,b)=>a-b)) {
        parts.push(id-last,items.get(id));
        last = id;
      }
      data[key] = parts.join(',');
    }
    return data;
  }
  function unpackSection(string) {
    const items = new Map();
    if (!string) return items;
    const nums = string.split(',');
    let id = 0;
    for (let i=0;i<nums.length;i+=2) {
      id += Number(nums[i]);
      items.set(id,Number(nums[i+1]));
    }
    return items;
  }
  async function inflate(base64) {
    const bytes = Uint8Array.from(atob(base64), c=>c.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(stream).text());
  }

  function prepare(towns, packed, rows, year, date) {
    const cache = new Map();
    return rows.map(row => {
      const r = resolve(towns,row);
      const result = {...row,code:'',...r,date,year:+year,value:null,moi:null,county:null};
      if (r.error) return {...result,status:r.error};
      if (!cache.has(r.key)) cache.set(r.key,unpackSection(packed[r.key]));
      result.county = cache.get(r.key).get(+r.lotId) ?? null;
      result.url = 'https://openapi.moi.gov.tw/WEBAPI/LandPrice/Lastest?CITY=T&SEC='+r.key.slice(2);
      return result;
    });
  }

  function moiMap(data) {
    if (!Array.isArray(data)) throw new Error('格式錯誤');
    const prices = new Map();
    for (const item of data) {
      const raw = item?.LANDNO ?? item?.landno;
      const value = item?.CURRENTVALUE ?? item?.currentvalue;
      if (typeof raw !== 'string' || !/^\d{4}-?\d{4}$/.test(raw.trim())) throw new Error('地號格式異常');
      const id = raw.trim().replace('-', '');
      // Never use LANDPRICE (公告地價), silently coerce an empty string to
      // zero, or accept a duplicate even if both entries have the same value.
      const valid = ['number','string'].includes(typeof value) && /^\d{1,9}$/.test(String(value));
      prices.set(id, prices.has(id) || !valid ? null : Number(value));
    }
    return prices;
  }
  function compare(row,prices) {
    if (prices.size===0) return row.county>0 ? '地政司整段無回傳資料，縣府年檔有此筆' : '地政司整段無回傳資料，請核對年度與段碼';
    if (!prices.has(row.lotId)) return row.county>0 ? '地政司回傳清單未含此地號，縣府年檔有此筆' : '兩份清單均未列此地號，請核對段名與地號';
    row.moi = prices.get(row.lotId);
    if (row.moi == null) return '地政司資料重複或現值異常';
    if (!row.moi) return '地政司現值為 0，待確認';
    if (row.county == null) return '縣府該年度檔未列此地號';
    if (!row.county) return '縣府現值為 0，待確認';
    if (row.county !== row.moi) return '金額不同，請核對年度';
    row.value = row.moi;
    return '兩方金額一致';
  }
  async function query(rows,{signal,progress=()=>{},request=fetch}={}) {
    const groups = new Map();
    for (const row of rows) {
      if (row.error) continue;
      if (!groups.has(row.url)) groups.set(row.url,[]);
      groups.get(row.url).push(row);
    }
    const pending = groups.entries();
    let done = 0;
    progress(done,groups.size);
    async function worker() {
      for (const [url, group] of pending) {
        signal?.throwIfAborted();
        let prices;
        for (let attempt=0;attempt<2;attempt++) {
          const timeout = AbortSignal.timeout(22000);
          try {
            const response = await request(url,{cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',
              redirect:'error',signal:signal ? AbortSignal.any([signal,timeout]) : timeout});
            if (response.status === 429) break;
            if (!response.ok) throw new Error();
            prices = moiMap(await response.json());
            break;
          } catch {
            signal?.throwIfAborted();
            if (!attempt) await new Promise(resolve=>setTimeout(resolve,650));
          }
        }
        for (const row of group) {
          row.value = row.moi = null;
          row.status = prices ? compare(row,prices) : '地政司連線或資料異常，請重試';
        }
        progress(++done,groups.size);
        if (done < groups.size) await new Promise(resolve=>setTimeout(resolve,250));
      }
    }
    await Promise.all([worker(),worker()]);
    signal?.throwIfAborted();
    return rows;
  }
  globalThis.Land = Object.freeze({clean,parseLot,displayLot,fullName,sectionMatch,resolve,parseCountyCSV,pack,unpackSection,inflate,prepare,query,moiMap});
})();
