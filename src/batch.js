(() => {
  'use strict';
  const portal = 'https://www2.land.pthg.gov.tw/query/valueprice.jsp?menu=true&type=P';
  const section = name => String(name ?? '').replace(/\s+/g,'').replaceAll('台','臺')
    .replaceAll('巿','市').replaceAll('ㄧ','一');

  function prepare(towns, rows, period) {
    const year = period === 'current' ? '當期' : period+'年';
    return rows.map(row => {
      const match = Land.resolve(towns,row);
      return {...row,code:'',...match,source:'portal',year,date:'',value:null,moi:null,county:null,
        status:match.error || '尚未查詢',done:!!match.error,url:match.error ? '' : portal};
    });
  }

  // Deterministic trial: keep some leading rows, include different townships
  // and sublots, then broaden section coverage. Never send the other rows.
  function sample(towns,rows) {
    const seen=new Set(), chosen=new Set(), townsUsed=new Set(), sectionsUsed=new Set();
    const lots=rows.map(row=>({row,...Land.resolve(towns,row)})).filter(item=>{
      const id=item.key+item.lotId;
      if(item.error || seen.has(id)) return false;
      seen.add(id);return true;
    });
    function take(item) {
      if(chosen.size>=20) return;
      chosen.add(item.row);
      townsUsed.add(item.townName);
      sectionsUsed.add(item.key);
    }
    lots.slice(0,6).forEach(take);
    for(const item of lots) if(!townsUsed.has(item.townName)) take(item);
    for(const item of lots) if(!item.lotId.endsWith('0000')) take(item);
    for(const item of lots) if(!sectionsUsed.has(item.key)) take(item);
    lots.forEach(take);
    return rows.filter(r=>chosen.has(r));
  }

  // A range may include additional sublots in the portal's response.
  // Only the exact eight-digit identifiers in the user's list are consumed.
  function adjacent(a,b,start) {
    if (a.key !== b.key) return false;
    if (a.lotId.endsWith('0000') && b.lotId.endsWith('0000')) return b.lotId-a.lotId === 10000;
    // Child 0000 may precede 0001 only when the entire group has one parent.
    // A range of consecutive main numbers must end at a main number.
    const parent=b.lotId.slice(0,4);
    return start.lotId.slice(0,4)===parent && a.lotId.slice(0,4)===parent && b.lotId-a.lotId===1;
  }

  function check(entries, row, expected) {
    if (!entries.length) return {status:'縣府未列此地號，請核對基期與地號'};
    const matches = entries.filter(item=>item.period === expected);
    if (!matches.length) return {status:'縣府回傳基期不符，請核對年度'};
    if (matches.length !== 1) return {status:'縣府同一基期有重複資料，請人工核對'};
    const item = matches[0];
    if (section(item.section) !== section(row.sectionName)) return {status:'縣府回傳段名不符，請核對段碼及小段'};
    if (!Number.isFinite(item.price) || item.price <= 0) return {status:'縣府公告土地現值異常，請人工核對'};
    return {value:item.price,year:item.period,status:'縣府查詢成功'};
  }

  async function run(records, period, {signal, progress=()=>{}, lookup}) {
    const expected = period === 'current' ? '當期' : period+'年01月';
    const lots = new Map();
    for (const row of records) {
      if (row.error) continue;
      const id = row.key + row.lotId;
      if (!lots.has(id)) lots.set(id,[]);
      lots.get(id).push(row);
    }
    const pending = Array.from(lots.keys()).sort().map(id=>lots.get(id)[0]).filter(row=>!row.done);
    let done = lots.size - pending.length;
    progress(done,lots.size);

    async function query(group) {
      signal?.throwIfAborted();
      const {key,lotId:first} = group[0];
      const data = await lookup({key,first,last:group[group.length-1].lotId,period});
      signal?.throwIfAborted();
      if (!data?.date || (!data.issue && !Array.isArray(data.entries))) {
        throw new Error('縣府回應格式異常，請稍後續查。');
      }
      const missing = [];
      for (const row of group) {
        const entries = data.issue ? [] : data.entries.filter(item=>item.lot === row.lotId);
        if (!data.issue && !entries.length && group.length > 1) {
          missing.push(row);
          continue;
        }
        const result = data.issue ? {status:data.issue} : check(entries,row,expected);
        const copies = lots.get(key+row.lotId);
        for (const copy of copies) {
          Object.assign(copy,{date:data.date,done:true,value:null},result);
        }
        progress(++done,lots.size,copies);
      }
      // A truncated range is not proof of absence. Retry each missing lot once.
      for (const row of missing) await query([row]);
    }

    for (let start=0;start<pending.length;) {
      let end = start+1;
      while (end<pending.length && end-start<6 && adjacent(pending[end-1],pending[end],pending[start])) ++end;
      await query(pending.slice(start,end));
      start = end;
    }
    return records;
  }

  globalThis.Batch = Object.freeze({prepare,run,sample});
})();
