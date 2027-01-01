(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const {towns,years} = JSON.parse($('db').textContent);
  const count = n => n.toLocaleString('zh-TW');
  const show = (id,visible=true) => $(id).hidden = !visible;
  const on = (id,event,fn) => $(id).addEventListener(event,fn);
  const click = (id,fn) => on(id,'click',fn);
  const sample = [
    ['地區','鄉鎮','地段名','地號','備註'],
    ['屏東縣','屏東市','大埔段一小段','530-18','母號與子號'],
    ['屏東縣','屏東市','大埔段一小段','01410001','八碼地號'],
    ['屏東縣','屏東市','和平段','1','只有母號']
  ];
  const day = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date());
  const customYears = new Map();
  const connected=document.body.dataset.county==='enabled';
  const cloud=document.body.dataset.cloud==='true';
  const onPages=document.body.dataset.host==='pages';
  const tab=connected?crypto.randomUUID():null;
  const local=cloud && !onPages && location.origin==='https://pingtung-land-value.vercel.app'?LocalLink.create(tab):null;
  let connecting=false;
  let continuation,annualOnly=false;
  const direct=()=>typeof year==='string';
  const period=()=>year==='current'?'current':year.slice(2);
  const periodTitle=()=>year==='current'?'當期':period()+'年';
  let view,mode='batch',year,book,sheet,header,records=[],results=[],page=0,task;
  let trialMode=false;
  // Counters survive a pause in this tab. No image or answer is retained here.
  let totals;
  function updateTotals() {
    const text='縣府回覆 '+count(totals.groups)+' 組　·　人工送出 '+count(totals.manual)+' 次　·　中途重驗 '+count(totals.again)+' 次';
    $('liveTotals').textContent=$('runTotals').textContent=text;
  }
  let alerts, alertsEnabled=false;
  function focusAnswer() {
    if ($('verify').hidden) return;
    if ($('guide').open) $('guide').close();
    $('answer').focus();
  }
  function renderAlerts({enabled,permission,requesting,message}) {
    alertsEnabled=enabled;
    const toggle=$('alertToggle');
    const supported=permission!=='unsupported';
    show('alertToggle',supported);
    show('alertTest',enabled);
    toggle.disabled=requesting;
    toggle.textContent=requesting?'等待授權…':enabled?'關閉通知':permission==='denied'?'重新檢查':'開啟通知';
    const hint=!supported?'請用支援桌面通知的瀏覽器開啟本機或 HTTPS 網站。仍可在此頁輸入驗證碼。':
      permission==='denied'?'通知已封鎖。請在網址列的網站設定中允許通知，再按「重新檢查」。':
      requesting?'請在瀏覽器的通知提示中選擇「允許」。':
      message || (enabled?'已開啟。請保留此分頁，收到通知後點一下即可回來繼續查詢。':
        '切到 Excel 或其他分頁時，提醒你回來輸入驗證碼。');
    if ($('alertStatus').textContent!==hint) $('alertStatus').textContent=hint;
  }
  if(connected) {
    alerts=VerificationAlerts.create({win:window,doc:document,tab,focusAnswer,onState:renderAlerts});
    click('alertToggle',()=>alertsEnabled?alerts.disable():alerts.enable());
    click('alertTest',()=>alerts.test());
    const group=document.createElement('optgroup');
    group.label='屏東縣政府查詢系統';
    group.append(new Option('縣府直查 · 當期','current'));
    const history=document.createElement('optgroup');
    history.label='縣府指定歷年資料';
    for(let i=Number(day().slice(0,4))-1912;i>=100;i--)
      history.append(new Option('縣府直查 · '+i+' 年','pt'+i));
    $('year').prepend(group);
    $('snapshots').after(history);
    sample.splice(1,3,['屏東縣','高樹鄉','泰興段','879','只有母號'],
      ['屏東縣','高樹鄉','泰興段','0880-0000','含前導零'],
      ['屏東縣','屏東市','大埔段一小段','141-1','母號與子號']);
  }
  function message(msg='') {
    $('error').textContent=msg;
    show('error',!!msg);
  }
  function routeHelp(open) {
    show('routeHelp',open);
    $('routeAction').setAttribute('aria-expanded',String(open));
    $('routeAction').textContent=open?'收合說明':local.connected?'變更連線':'使用本機連線';
  }
  function renderRoute(note='') {
    if(!local) return;
    show('route',direct() && view!=='busy');
    $('route').dataset.active=String(local.connected);
    $('routeStatus').textContent=note || (local.connected?'本機已連線，將從這台電腦直查縣府。':
      local.selected?'本機連線已中斷，請重新連線。':'雲端直查可能逾時，Windows 使用者可從這台電腦直查縣府。');
    $('routeAction').disabled=$('connectLocal').disabled=$('returnCloud').disabled=connecting;
    show('returnCloud',local.selected);
    show('connectLocal',!local.connected);
    if(direct()) $('privacy').textContent=local.selected?'原檔留在瀏覽器，查詢欄位及驗證資料由這台電腦傳至縣府':
      '原檔留在瀏覽器，查詢欄位及驗證資料經 Vercel 傳至縣府';
    routeHelp(!$('routeHelp').hidden);
  }
  if(local) {
    click('routeAction',()=>routeHelp($('routeHelp').hidden));
    click('connectLocal',async()=>{
      connecting=true;
      continuation=undefined;
      renderRoute('正在連線到這台電腦，請確認瀏覽器提示…');
      let error='';
      try { await local.connect() } catch(e){ error=e.message }
      connecting=false;
      renderRoute(error);
      if(!error){
        routeHelp(false);
        if(view==='result' && direct() && !$('resume').hidden) {
          $('warning').textContent='已切換至本機，請按下方按鈕繼續查詢剩餘地號。';
          $('resume').focus();
        }
      }
    });
    click('returnCloud',()=>{
      local.disconnect();
      continuation=undefined;
      routeHelp(false);
      renderRoute();
      if(view==='result' && !$('resume').hidden) $('warning').textContent='已切換至雲端，請按下方按鈕繼續查詢剩餘地號。';
    });
  }

  // Keep each workbook and its row numbers in this tab. Only query rows
  // are combined, so Batch.run can resolve duplicates across files.
  const queue=[];
  let packing=false;
  function queueView() {
    const queued=queue.length>0, result=view==='result', mapping=view==='mapping';
    $('manual').disabled=$('year').disabled=view==='busy'||queued;
    $('scope').disabled=queued;
    show('queueTip',direct() && !queued);
    show('run',!queued);
    show('queueBox',queued && view!=='busy');
    show('queueGo',queued && view==='upload');
    show('back',!queued);
    $('exportLabel').textContent=queued?'下載併查結果 ZIP':'下載核對結果';
    $('restart').textContent=queued?'返回併查清單':'換一份清單';
    $('queueFiles').replaceChildren();
    if(!queued || view==='busy')return;
    const ids=new Set();
    let rows=0,invalid=0;
    for(const item of queue){
      rows+=item.records.length;
      invalid+=item.invalid;
      item.keys.forEach(key=>ids.add(key));
      const li=document.createElement('li');
      li.textContent=item.name+' · '+item.sheet.name+' · '+count(item.records.length)+' 列';
      if(item.invalid)li.append('（'+count(item.invalid)+' 列需核對）');
      if(!result){
        const remove=document.createElement('button');
        remove.type='button';
        remove.className='link';
        remove.textContent='移除';
        remove.setAttribute('aria-label','移除 '+item.name+' 的 '+item.sheet.name);
        remove.onclick=()=>{
          queue.splice(queue.indexOf(item),1);
          message();
          queueView();
        };
        li.append(remove);
      }
      $('queueFiles').append(li);
    }
    $('queueInfo').textContent='併查清單 · '+periodTitle()+' · '+queue.length+' 份 · '+count(rows)+' 列 · '+count(ids.size)+' 個有效地號';
    $('queueHint').textContent=(result?'結果按檔案編號及原列號排列。下載 ZIP 可取得每份 Excel。':
      mapping?'目前預覽的工作表尚未加入。請確認後加入，或按「更換檔案」略過。':
      '可繼續加入其他檔案，或合併查詢。重複地號只查一次。')+
      (invalid?' 有 '+count(invalid)+' 列無法辨識，會保留原列並標示原因。':'')+
      ' 匯出時會保留原活頁簿的其他工作表。清空併查清單後可更換基期或改查單筆。';
  }
  click('queueAdd',()=>{
    if(view!=='mapping'||mode!=='batch'||!direct()||trialMode||!records.length||!sheet)return;
    if(queue.some(item=>item.year!==year))return message('請核對併查清單的基期。');
    const keys=new Set();
    let invalid=0;
    for(const row of records){
      const match=Land.resolve(towns,row);
      if(match.error)invalid++;
      else keys.add(match.key+match.lotId);
    }
    if(!keys.size)return message('這張工作表沒有可查詢的地號。請修正欄位對應、鄉鎮、地段或地號後再加入。');
    queue.push({year,book,sheet,header,records,keys,invalid,name:$('filename').textContent});
    reset();
  });
  click('queueClear',()=>{
    if(view==='busy'||packing)return;
    if(view==='result' && !confirm('清空後，查詢結果與進度都會移除。需要留存時請先下載 ZIP。確定清空？'))return;
    queue.length=0;
    if(view==='mapping'){message();queueView()}else reset();
  });
  click('queueGo',()=>{
    if(view!=='upload'||!queue.length||mode!=='batch'||!direct()||queue.some(item=>item.year!==year))return;
    trialMode=false;
    const merged=queue.flatMap((file,fileIndex)=>file.records.map(row=>({...row,fileIndex})));
    return runDirect(merged);
  });
  async function queueExport(){
    if(packing||view!=='result'||!queue.length)return;
    packing=true;
    $('exportLabel').textContent='正在打包…';
    const controls=['queueClear','restart','resume','export'];
    for(const id of controls)$(id).disabled=true;
    const suffix='_縣府現值_'+periodTitle()+'_'+day();
    try {
      message();
      const zip=new JSZip(),byFile=queue.map(()=>[]);
      for(const row of results)byFile[row.fileIndex].push(row);
      for(const [i,file] of queue.entries()){
        if(byFile[i].length!==file.records.length)throw Error('Row count mismatch');
        const bytes=await Sheets.output(file.book,file.sheet,file.header,byFile[i]);
        const stem=Array.from(file.name.replace(/\.(xlsx|csv)$/i,'').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_')).slice(0,90).join('');
        zip.file(String(i+1).padStart(2,'0')+'_'+stem+suffix+'.xlsx',bytes);
      }
      download(await zip.generateAsync({type:'uint8array'}),'併查'+queue.length+'份'+suffix+'.zip');
    }catch{message('無法打包併查結果。請確認工作表可在右側新增欄位。')}
    finally{
      packing=false;
      $('exportLabel').textContent='下載併查結果 ZIP';
      for(const id of controls)$(id).disabled=false;
    }
  }
  function panel(id) {
    message();
    view=id;
    show('liveTotals',false);
    show('runTotals',id==='result' && direct() && mode==='batch');
    ['upload','single','busy','mapping','result'].forEach(x=>show(x,x===id));
    show('example',id==='upload');
    for (const key of ['batch','manual']) {
      $(key).disabled = id==='busy';
      $(key).setAttribute('aria-pressed',String(key===mode));
    }
    queueView();
    if(local) show('route',direct() && view!=='busy');
  }
  function reset() {
    if(packing)return;
    if(queue.length && view==='result' && !confirm('返回後會保留併查清單，並移除查詢結果與進度。需要留存時請先下載 ZIP。確定返回？'))return;
    book=sheet=null;
    records=[]; results=[];
    $('file').value='';
    $('filename').textContent='';
    ['sheet','fields','preview','matches'].forEach(id=>$(id).replaceChildren());
    panel('upload');
  }
  click('manual',()=>{if(mode!=='manual' && !queue.length){mode='manual';panel('single')}});
  click('batch',()=>{if(mode!=='batch'){mode='batch';panel(book?'mapping':'upload');if(book) preview()}});
  for(const button of document.querySelectorAll('.reset')) button.onclick=reset;
  for(const button of document.querySelectorAll('dialog .close')) button.onclick=()=>button.closest('dialog').close();
  for(const id of ['help','sources']) click(id,()=>$('guide').showModal());

  function changeYear(next) {
    annualOnly=/^file\d{3}$/.test(next);
    year=annualOnly?+next.slice(4):connected && /^(?:current|pt\d{3})$/.test(next)?next:+next;
    $('year').value=String(next);
    show('alerts',connected && direct());
    show('queueTip',direct() && !queue.length);
    const otherYear = !direct() && +day().slice(0,4) !== year+1911;
    const custom = customYears.has(year);
    $('intro').textContent=direct()?'使用內政部地政司連結的屏東縣政府查詢頁，支援當期與歷年。':'輔助比對地政司開放資料與屏東縣年度公告檔。';
    $('privacy').textContent=direct()?(cloud?'原檔留在瀏覽器，查詢欄位及驗證資料經 '+(onPages?'Cloudflare':'Vercel')+' 傳至縣府':'清單留在本機，只送出鄉鎮、段碼、地號、基期及驗證資料'):'檔案留在本機，只傳送縣市與段代碼';
    renderRoute();
    $('sourceNote').textContent=direct()?'縣府要求驗證時，請依畫面輸入。可暫停後在原分頁續查。':'地政司 API 未標示年度，僅在兩方金額相同時填入現值。';
    show('yearNote',!connected || otherYear || custom);
    $('yearNote').textContent=(!connected?'若要直接查縣府當期現值，請雙擊同資料夾的「啟動屏東縣查詢.cmd」。':'')+
      (otherYear?'核對檔為民國 '+year+' 年，與目前年度不同。':'')+
      (custom?'使用自行載入的 '+customYears.get(year).file+'，請確認來源與年度。':'');
    if(annualOnly){
      $('intro').textContent='在瀏覽器內查詢 '+year+' 年公告土地現值，免輸入驗證碼。';
      $('privacy').textContent='清單與地號都留在瀏覽器，不會上傳';
      $('sourceNote').textContent='本次只使用選定的年度檔，未連線查詢縣府。';
      $('yearNote').textContent=(custom?'自行載入的 '+customYears.get(year).file+'，請核對來源與年度。':'')+
        (otherYear?'目前使用民國 '+year+' 年公告檔。':'')+
        (!connected?'要查當期資料，請使用網站或「啟動屏東縣查詢.cmd」。':otherYear?'需要最新金額時請改選縣府當期直查。':'');
      show('yearNote',!connected || otherYear || custom);
    }
    previewLot();
    if (view==='result') panel(mode==='batch'?'mapping':'single');
    if (view==='mapping') preview();
  }
  on('year','change',()=>{
    if(queue.length){$('year').value=String(year);return}
    if ($('year').value!=='add') return changeYear($('year').value);
    $('year').value=annualOnly?'file'+year:String(year);
    $('csv').value='';
    $('csvStatus').textContent='';
    $('useCsv').disabled=true;
    $('importer').showModal();
  });
  const fileYear = file => Number(/^ptCurLandValue_(\d{3})\.csv$/i.exec(file?.name)?.[1]);
  on('csv','change',()=>{
    const y=fileYear($('csv').files[0]);
    const ok=y>=100 && y<=+day().slice(0,4)-1911 && !(y in years) && !customYears.has(y);
    $('csvStatus').textContent=ok?'將載入民國 '+y+' 年檔案，請先確認年度。':'請確認檔名及年度。已載入的年度不可覆寫，也無法載入未來的年度。';
    $('useCsv').disabled=!ok;
  });
  click('useCsv',async()=>{
    const file=$('csv').files[0],y=fileYear(file);
    $('csv').disabled=$('useCsv').disabled=true;
    $('csvStatus').textContent='正在檢查資料…';
    try {
      const data=Land.parseCountyCSV(await file.text());
      if (data.townCount!==33) throw new Error('資料未涵蓋屏東縣 33 個鄉鎮市，請確認檔案。');
      if (!$('importer').open) return;
      customYears.set(y,{packed:Land.pack(data.groups),file:file.name});
      $('annual').prepend(new Option('比對 '+y+' 年檔（匯入）',String(y)));
      $('snapshots').prepend(new Option(y+' 年匯入檔（免驗證）','file'+y));
      changeYear('file'+y);
      $('importer').close();
    } catch(e){$('csvStatus').textContent=e.message}
    finally{$('csv').disabled=false}
  });

  function download(buffer,name) {
    const type=name.endsWith('.zip')?'application/zip':name.endsWith('.csv')?'text/csv;charset=utf-8':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const href=URL.createObjectURL(new Blob([buffer],{type}));
    const a=document.createElement('a');
    a.download=name;a.href=href;a.click();
    setTimeout(()=>URL.revokeObjectURL(href),45000);
  }
  function table(parent,labels,rows) {
    const t=document.createElement('table');
    const title=t.createTHead().insertRow();
    for(const label of labels) {
      const th=document.createElement('th');
      th.scope='col'; th.textContent=label;title.append(th);
    }
    const body=t.createTBody();
    for(const cells of rows){
      const tr=body.insertRow();
      for (const v of cells) {
        const cell=tr.insertCell();
        if (v instanceof Node) cell.append(v);
        else cell.textContent=v ?? '—';
      }
    }
    $(parent).replaceChildren(t);
    return body;
  }
  table('examples',sample[0],sample.slice(1));
  click('template',async()=>download(await Sheets.sample(sample),'屏東縣土地清單範例.xlsx'));
  click('csvTemplate',()=>download('\uFEFF'+sample.map(row=>row.join(',')).join('\r\n')+'\r\n','屏東縣土地清單範例.csv'));
  click('demo',async()=>{
    if(view!=='upload')return;
    busy('正在準備範例清單…');
    try{await openBook(await Sheets.sample(sample),'屏東縣土地清單範例.xlsx')}
    catch{reset();message('無法載入範例，請再試一次。')}
  });
  click('pick',()=>$('file').click());
  click('drop',e=>{if(!e.target.closest('button,input')) $('file').click()});
  on('file','change',()=>selectFile($('file').files[0]));
  document.addEventListener('dragover',e=>e.preventDefault());
  document.addEventListener('drop',e=>e.preventDefault());
  on('drop','dragover',e=>{e.preventDefault();$('drop').classList.add('over')});
  on('drop','dragleave',()=>$('drop').classList.remove('over'));
  on('drop','drop',e=>{
    e.preventDefault();$('drop').classList.remove('over');
    if (e.dataTransfer.files.length!==1) return message(direct()?'請逐份拖曳，確認欄位後按「加入併查清單」。':'一次請選擇一份清單。');
    selectFile(e.dataTransfer.files[0]);
  });
  async function selectFile(file) {
    if (!file || view!=='upload') return;
    $('file').value='';
    if (!/\.(xlsx|csv)$/i.test(file.name)) return message('請選擇 .xlsx 或 .csv 格式的清單。');
    busy('正在本機讀取清單…');
    try{await openBook(await file.arrayBuffer(),file.name)}
    catch{reset();message('無法讀取檔案，請檢查檔案權限與格式。')}
  }
  function busy(label,cancel=false) {
    panel('busy');
    show('verify',false);
    $('cancel').textContent=direct()?'暫停並查看進度':'取消查詢';
    $('progressText').textContent=label;
    $('progress').removeAttribute('value');
    show('cancel',cancel);
  }
  async function openBook(buffer,name) {
    const csv=/\.csv$/i.test(name);
    try {
      book=csv ? await Sheets.loadCSV(buffer) : await Sheets.load(buffer);
      $('filename').textContent=name;
      $('sheet').replaceChildren(...book.worksheets.map((s,i)=>new Option(s.name,String(i))));
      const chosen=book.worksheets.findIndex(s=>s.state==='visible' && Sheets.detect(s).mapping.lot);
      $('sheet').selectedIndex=Math.max(0,chosen);
      configure();
    } catch(e){
      reset();message(csv ? e.message : '無法讀取這份活頁簿。請使用未加密的 .xlsx 檔案，並確認至少有一張工作表。');
    }
  }
  const headings={city:'縣市',town:'鄉鎮市',section:'地段名',sub:'小段（選填）',lot:'地號或母號',child:'子號（選填）'};
  function configure(line) {
    sheet=book.worksheets[+$('sheet').value];
    const info=Sheets.detect(sheet,line);
    header=info.header;
    $('header').max=Math.max(1,sheet.rowCount);
    $('header').value=header;
    $('fields').replaceChildren();
    for(const [key,label] of Object.entries(headings)){
      const l=document.createElement('label'), select=document.createElement('select');
      l.textContent=label;
      select.id='map-'+key;
      select.add(new Option(key==='city'?'全為屏東縣':key==='sub'?'未另設小段欄':key==='child'?'未另設子號欄':'請選擇欄位','0'));
      for(const {index,label} of info.columns) select.add(new Option(label,index));
      select.value=String(info.mapping[key] || 0);
      select.onchange=preview;
      l.append(select); $('fields').append(l);
    }
    $('scope').value='all';
    panel('mapping');preview();
  }
  on('sheet','change',()=>configure());
  on('scope','change',preview);
  on('header','change',()=>configure(Math.min(sheet.rowCount,Math.max(1,Math.trunc(+$('header').value)))));
  function preview() {
    message();
    const mapping=Object.fromEntries(Object.keys(headings).map(k=>[k,+$('map-'+k).value]));
    const cols=Object.values(mapping).filter(Boolean);
    const reason=!mapping.town || !mapping.section || !mapping.lot ? '請指定鄉鎮市、地段名及地號欄。' :
      cols.length!==new Set(cols).size?'不同欄位請選擇不同的 Excel 欄。':'';
    records=reason?[]:Sheets.rows(sheet,header,mapping);
    if (mapping.city) for(const r of records) {
      if (!r.city) r.city='[縣市空白]';
    }
    const total=records.length;
    const canSample=direct() && total>20;
    show('trial',canSample);
    trialMode=canSample && $('scope').value==='sample';
    if(trialMode) records=Batch.sample(towns,records);
    $('scopeNote').textContent=trialMode?'從 '+count(total)+' 列挑出 '+records.length+' 筆，優先涵蓋不同鄉鎮、地段和子號。若要併查多檔，請改選整份清單。':'將處理全部 '+count(total)+' 列，查詢途中可暫停。';
    $('run').textContent=trialMode?'試查 '+records.length+' 筆':'開始批次查詢';
    $('run').disabled=records.length===0;
    show('queueAdd',direct());
    $('queueAdd').disabled=trialMode||!records.length;
    show('preview',records.length>0);
    const shown=trialMode?records:records.slice(0,5);
    $('recordCount').textContent=reason || (!records.length?(total?'沒有可試查的地號，請核對欄位。':'標題列下方沒有資料。'):trialMode?'抽樣共 '+records.length+' 筆，依原列順序顯示。':'共 '+count(records.length)+' 筆，預覽前 '+shown.length+' 筆。');
    table('preview',['列','縣市','鄉鎮市','地段及小段','段碼','母號','子號','縣府手查地號'],shown.map(r=>{
      const resolved=Land.resolve(towns,r),lot=Land.parseLot(r.lot,r.child);
      return [r.row,r.city||'屏東縣',r.town,resolved.sectionName||[r.section,r.sub].filter(Boolean).join(' '),
        resolved.code?.slice(2)||'請核對',lot?.slice(0,4)||r.lot,lot?.slice(4)||r.child||'—',Land.displayLot(lot)||'請核對'];
    }));
  }
  $('town').replaceChildren(...towns.map(t=>new Option(t.name,t.id)));
  const currentTown=()=>towns.find(t=>t.id===$('town').value);
  function setSections(){
    $('section').value='';$('sectionCode').value='';
    $('sections').replaceChildren(...currentTown().sections.map(s=>new Option('段碼 '+s[0],Land.fullName(s))));
    message();
  }
  on('town','change',setSections); setSections();
  function fillSection(finish=false) {
    const {section}=Land.sectionMatch(currentTown(),$('section').value,'');
    $('sectionCode').value=section?.[0]||'';
    if(finish && section) $('section').value=Land.fullName(section);
  }
  on('section','input',()=>{message();fillSection()});
  on('section','blur',()=>fillSection(true));
  function previewLot() {
    const lot=Land.displayLot($('lot').value,$('child').value);
    $('lotPreview').textContent=lot?'縣府手查地號為 '+lot+(direct()||annualOnly?'。':'，地政司比對碼為 '+Land.parseLot(lot)+'。'):'母號、子號各補足四碼。沒有子號請保留 0000。';
  }
  function padLot() {
    const raw=$('lot').value.normalize('NFKC').trim();
    const full=Land.parseLot(raw);
    if(full && !/^\d{1,4}$/.test(raw)) {
      $('lot').value=full.slice(0,4);
      $('child').value=full.slice(4);
    } else if(full) $('lot').value=full.slice(0,4);
    const child=$('child').value.normalize('NFKC').trim();
    if(/^\d{0,4}$/.test(child)) $('child').value=child.padStart(4,'0');
    previewLot();
  }
  let previousMain='';
  on('lot','focus',()=>{previousMain=$('lot').value});
  on('lot','input',()=>{
    message();
    const raw=$('lot').value.normalize('NFKC').trim();
    // Replacing a previous main lot must not carry over its old sub-number.
    if (!raw || (previousMain && /^\d{1,4}$/.test(raw) && +previousMain!==+raw)) $('child').value='0000';
    const lot=Land.displayLot(raw);
    if (lot && !/^\d{1,4}$/.test(raw)) $('child').value=lot.slice(5);
    previewLot();
  });
  on('child','input',()=>{message();previewLot()});
  for (const id of ['lot','child']) {
    on(id,'focus',() => $(id).select());
    on(id,'blur',padLot);
  }
  on('single','submit',e=>{
    e.preventDefault(); fillSection(true);padLot();
    const row={row:2,city:'屏東縣',town:$('town').value,section:$('section').value,lot:$('lot').value,child:$('child').value};
    const resolved=Land.resolve(towns,row);
    if(resolved.error) return message(resolved.error);
    row.lot=Land.displayLot(resolved.lotId);
    run([row]);
  });
  click('run',()=>run(records));
  click('cancel',()=>task?.abort());
  const goBack=()=>panel(mode==='batch'?'mapping':'single');
  click('back',goBack);
  click('resume',()=>runDirect(null));

  // Resize the displayed image only. The answer always comes from the form.
  let enlarged=true;
  function sizeChallenge() {
    const image=$('challenge');
    if(enlarged && image.naturalWidth)image.width=2*image.naturalWidth;
    else image.removeAttribute('width');
    $('challengeSize').textContent=enlarged?'原始大小':'放大圖片';
  }
  on('challenge','load',sizeChallenge);
  click('challengeSize',()=>{
    enlarged=!enlarged;
    sizeChallenge();
    focusAnswer();
  });
  window.addEventListener('focus',()=>{
    if(!$('verify').hidden && !$('guide').open && document.activeElement===document.body)focusAnswer();
  });
  function askCode(data,signal) {
    signal.throwIfAborted();
    return new Promise((resolve,reject)=>{
      const clear=()=>{
        alerts.clear();
        signal.removeEventListener('abort',abort);
        $('refresh').onclick=$('verify').onsubmit=null;
        $('answer').value='';
        $('challenge').removeAttribute('src');
        $('challenge').removeAttribute('width');
        show('verify',false);
      };
      const abort=()=>{clear();reject(signal.reason)};
      signal.addEventListener('abort',abort,{once:true});
      $('challenge').src=data.image;
      $('verifyNote').textContent=data.message||'';
      $('refresh').onclick=()=>{clear();resolve({refresh:true})};
      $('verify').onsubmit=event=>{
        event.preventDefault();
        const answer=$('answer').value.normalize('NFKC').trim();
        if(!/^[a-zA-Z0-9-]{1,6}$/.test(answer)){
          $('verifyNote').textContent='請輸入圖中英數字或運算結果。';
          focusAnswer();
          return;
        }
        totals.manual++;updateTotals();
        clear();resolve({answer});
      };
      show('verify');
      alerts.begin($('progress').value,$('progress').max);
      if (!document.hidden && document.hasFocus() && !$('guide').open) focusAnswer();
    });
  }
  async function lookup(spec,signal) {
    let response={};
    while(true) {
      signal.throwIfAborted();
      let data;
      if(local?.selected) {
        data=await local.query(spec,response,signal);
      } else {
        const res=await fetch(cloud?'/api/county':'/county',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({tab,spec,...response,continuation}),redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(95000)])});
        if(!res.headers.get('content-type')?.includes('application/json')) throw new Error('網站未傳回查詢結果，請稍後續查。');
        data=await res.json();
        if(cloud && res.status!==429) continuation=data.continuation;
        if(!res.ok) throw new Error(data.error||'無法連線到縣府。');
      }
      if(!data.image) {
        if(Array.isArray(data.entries)){totals.groups++;updateTotals()}
        return data;
      }
      if(totals.groups && !response.answer && !response.refresh){
        totals.again++;updateTotals();
      }
      response=await askCode(data,signal);
    }
  }
  async function runDirect(rows) {
    if(connecting) return message('請等本機連線完成後再查詢。');
    if(local?.selected && !local.connected) {
      routeHelp(true);
      $('connectLocal').focus();
      return message('請重新連線，或選擇「改回雲端連線」。');
    }
    const signal=(task=new AbortController()).signal;
    if(rows){
      totals={groups:0,manual:0,again:0};
      results=Batch.prepare(towns,rows,period());
    }
    busy('正在連線至屏東縣政府…',true);
    updateTotals();
    show('liveTotals',mode==='batch');
    let reason='';
    try {
      await Batch.run(results,period(),{signal,lookup:spec=>lookup(spec,signal),progress:(done,n)=>{
        $('progressText').textContent='縣府直查 · '+periodTitle()+'　已完成 '+done+' / '+n+' 個地號';
        $('progress').max=n || 1;$('progress').value=done;
      }});
    } catch(e) {
      reason=signal.aborted?'已暫停。':e.name==='Error'?e.message:cloud?'連線中斷或逾時，請稍後續查。':'連線中斷或逾時，請確認本機查詢視窗仍開啟。';
    } finally {alerts.clear();task=null}
    const pending=results.filter(r=>!r.done);
    for(const r of pending) r.status='尚未完成，可續查';
    const found=results.filter(r=>r.value!=null).length;
    $('issues').checked=false;page=0;
    const batch=mode==='batch';
    $('summary').textContent=batch?'共 '+count(results.length)+' 筆，已查得 '+count(found)+' 筆，待確認 '+count(results.length-found)+' 筆':'縣府直查 · '+periodTitle();
    show('restart',batch);show('filters',batch);show('resume',!!pending.length);
    $('back').textContent=batch?'調整欄位或重查':'返回單筆查詢';
    $('warning').classList.toggle('confirmed',!pending.length && found===results.length);
    $('warning').textContent=pending.length?reason+'還有 '+pending.length+' 筆未完成。請保留本分頁，可先下載目前結果。':
      '來源為屏東縣政府「公告土地現值」欄，單位為元／平方公尺。'+(year==='current'?'縣府只標示「當期」，查詢日期另列。':'')+
      (found<results.length?'未能確認的金額已留白。':'');
    panel('result');render();
    if(local && !signal.aborted && pending.length && !local.connected) {
      renderRoute();
      routeHelp(true);
    }
  }
  async function run(rows) {
    if(direct()) return runDirect(rows);
    show('resume',false); $('warning').classList.remove('confirmed');
    const signal=(task=new AbortController()).signal;
    busy('正在確認地段與地號…',true);
    try {
      const packed=customYears.get(year)?.packed ?? await Land.inflate(years[year].data);
      signal.throwIfAborted();
      if(annualOnly) {
        const custom=customYears.has(year);
        results=Annual.query(towns,packed,rows,year,day(),custom);
        $('issues').checked=false;page=0;
        const found=results.filter(r=>r.value!=null).length;
        const batch=mode==='batch';
        $('summary').textContent=batch?'共 '+count(results.length)+' 筆，已查得 '+count(found)+' 筆，待確認 '+count(results.length-found)+' 筆':year+' 年公告檔查詢結果';
        show('restart',batch);show('filters',batch);
        $('back').textContent=batch?'調整欄位或重查':'返回單筆查詢';
        $('warning').textContent='本次使用 '+year+' 年'+(custom?'自行載入檔案，請確認出處':'屏東縣政府公告檔')+'。未連線查詢縣府當期資料。';
        panel('result');render();return;
      }
      const input=Land.prepare(towns,packed,rows,year,day());
      results=await Land.query(input,{signal,progress:(done,n)=>{
        $('progressText').textContent='正在查詢地政司資料，已完成 '+done+' / '+n+' 個地段';
        $('progress').max=n || 1;$('progress').value=done;
      }});
      $('issues').checked=false;page=0;
      const matched=results.filter(r=>r.value!=null).length;
      const batch=mode==='batch';
      $('summary').textContent=batch?'共 '+count(results.length)+' 筆，'+count(matched)+' 筆一致，'+count(results.length-matched)+' 筆待確認':'單筆核對結果';
      show('restart',batch);show('filters',batch);
      $('back').textContent=batch?'調整欄位或重查':'返回單筆查詢';
      const emptySections=new Set(results.filter(r=>r.status.startsWith('地政司整段')).map(r=>r.key));
      const empty=emptySections.size?'地政司有 '+emptySections.size+' 個地段整段回傳 0 筆，無法據此判斷地號是否存在。':'';
      $('warning').textContent=(results.some(r=>r.status.includes('連線'))?'部分地段連線失敗，請稍後重查。':'')+
        empty+'地政司資料未標年度，僅與縣府 '+year+' 年檔相符時填入核對現值。兩份資料都未經縣府手查頁驗證。';
      panel('result'); render();
    } catch(e) {
      goBack();
      if (!signal.aborted) message('無法完成核對。請用新版 Chrome 或 Edge 開啟，確認連線後重試。');
    } finally {task=null}
  }
  function detail(first,second) {
    const box=document.createElement('div'), small=document.createElement('small');
    small.textContent=second;box.append(first,small);return box;
  }
  const price = n => n==null?'—':count(n);
  function render() {
    show('copyInfo',false);
    const all=$('issues').checked?results.filter(r=>r.value==null):results;
    const start=page*50,list=all.slice(start,start+50);
    const labels=direct()||annualOnly?['列','鄉鎮市及地段','地號',annualOnly?'年度檔':'縣府基期','查詢日期','公告土地現值','狀態']:['列','鄉鎮市及地段','手查地號','地政司 API','縣府 '+year+' 年檔','核對現值','狀態'];
    const body=table('matches',labels,list.map(r=>[
      mode==='batch'?r.row:'–',detail((r.fileIndex==null?'':'檔 '+(r.fileIndex+1)+' · 列 '+r.row+'　')+(r.townName||r.town)+' '+(r.sectionName||[r.section,r.sub].filter(Boolean).join(' ')),r.code),
      detail(r.lotId?Land.displayLot(r.lotId):r.lot,r.lotId && !r.child && Land.displayLot(r.lotId)!==r.lot?'原始 '+r.lot:''),
      ...(direct()||annualOnly?[annualOnly?r.year+' 年':r.year,r.date||'—']:[price(r.moi),price(r.county)]),price(r.value),r.status
    ]));
    Array.from(body.rows).forEach((tr,i)=>{
      for (const n of [3,4,5]) tr.cells[n].dataset.heading=body.parentNode.tHead.rows[0].cells[n].textContent;
      if(list[i].lotId) {
        if(list[i].url) {
        const a=document.createElement('a');
        a.textContent='段碼 '+list[i].code.slice(2)+' ↗';a.target='_blank';a.rel='noopener';
        a.href=list[i].url;a.title=annualOnly?'查看該年縣府公告檔來源':direct()?'開啟屏東縣政府查詢頁':'查看地政司該段原始資料';
        tr.cells[1].querySelector('small').replaceChildren(a);
        }
        const info=tr.cells[2].firstChild, formatted=Land.displayLot(list[i].lotId);
        const copy=document.createElement('button');
        copy.className='copyLot';copy.textContent=formatted;
        copy.title='複製縣府手查地號 '+formatted;
        copy.onclick=async()=>{
          const r=list[i], description=(direct()?r.year:'民國 '+r.year+' 年')+'　'+r.townName+' '+r.sectionName+'　'+formatted;
          try {
            await navigator.clipboard.writeText(formatted);
            $('copyInfo').textContent='已複製地號。請在屏東縣政府查詢頁核對 '+description;
          } catch {
            const selection=window.getSelection(), range=document.createRange();
            range.selectNodeContents(copy);selection.removeAllRanges();selection.addRange(range);
            $('copyInfo').textContent='請按 Ctrl+C 複製已選取的地號。'+description;
          }
          show('copyInfo');
        };
        info.firstChild.replaceWith(copy);
      }
      tr.cells[6].className=list[i].value==null?'check':'good';
      if(list[i].value!=null) tr.cells[5].className='good';
    });
    $('range').textContent=all.length?'第 '+(start+1)+'–'+(start+list.length)+' 筆，共 '+count(all.length)+' 筆':'沒有待確認的資料';
    show('prev',all.length>50);show('next',all.length>50);
    $('prev').disabled=page===0;$('next').disabled=start+50>=all.length;
  }
  on('issues','change',()=>{page=0;render()});
  click('prev',()=>{page--;render()});
  click('next',()=>{page++;render()});
  click('export',async()=>{
    if(queue.length)return queueExport();
    const suffix=direct()?'_縣府現值_'+periodTitle()+'_'+day():annualOnly?'_公告檔_'+year+'年':'_現值核對_'+year+'年', data=results, isBatch=mode==='batch';
    let exported=data;
    let source=book,target=sheet,line=header,filename=isBatch?$('filename').textContent.replace(/\.(xlsx|csv)$/i,''):'單筆土地';
    $('export').disabled=true;
    try {
      if (isBatch && trialMode && direct()) {
        const trimmed=[['縣市','鄉鎮市','地段名','地號','原清冊列'],...data.map(r=>['屏東縣',r.townName,r.sectionName,Land.displayLot(r.lotId),r.row])];
        source=await Sheets.load(await Sheets.sample(trimmed));
        target=source.worksheets[0];line=1;
        exported=data.map((r,i)=>({...r,row:i+2}));
        filename+='_試查'+data.length+'筆';
      } else if (!isBatch) {
        const [r]=data;
        source=await Sheets.load(await Sheets.sample([sample[0],['屏東縣',r.townName,r.sectionName,r.lot,'']]));
        target=source.worksheets[0];line=1;
      }
      const buffer=await Sheets.output(source,target,line,exported);
      download(buffer,filename+suffix+'.xlsx');
    } catch{message('無法匯出結果，請確認工作表有足夠空白欄位，或將清單另存為一般 .xlsx 再試。')}
    finally{$('export').disabled=false}
  });
  // The Ministry's open API is opt-in, including in a standalone HTML file.
  reset();changeYear(connected?'current':'file115');
})();
