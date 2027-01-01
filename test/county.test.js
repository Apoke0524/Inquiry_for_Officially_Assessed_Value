const {test}=require('node:test');
const assert=require('node:assert/strict');
const {CountySession,PortalError,form,result,validSpec}=require('../src/county.js');

// Synthetic HTML and an in-memory transport. No actual county sessions, images or prices are fetched.
const towns=[{id:'11',name:'高樹鄉',sections:[['1367','泰興',''],['1326','泰山','']]}];
const single={key:'111367',first:'08790000',last:'08790000',period:'current'};
const range={...single,last:'08800000'};
const historical={...single,first:'08790001',last:'08790002',period:'115'};
const menu='泰山段#,#1326#;#泰興段#,#1367#;#';
const base='https://www2.land.pthg.gov.tw/query/';
const renew='<script>removeCookie("reCaptcha_pass");</script>';
function page({SiteArea,R48='',NUM1='',NUM2='',NUM3='',NUM4='',Type='1',OldYear=''}={},extra='') {
  const inputs=Object.entries({r:'G',R48,NUM1,NUM2,NUM3,NUM4,OldYear})
    .map(([name,value])=>'<INPUT NAME="'+name+'" VALUE="'+value+'">').join('');
  return '<script>var cookieExpiryTime = 600000; checkNumImageajax(v, \'web\', \''+base+'valueprice.jsp?csrf.param=demo\');</script>'+
    '<FORM action="valueprice.jsp?csrf.param=demo&amp;menu=true&amp;type=P" METHOD="POST">'+
    '<input name="g-image-response"><SELECT NAME="SiteArea"><OPTION VALUE="">請選擇</OPTION>'+
    '<OPTION VALUE="TA-01">屏東巿</OPTION><OPTION '+(SiteArea==='TB-11'?'SELECTED ':'')+'VALUE="TB-11">高樹鄉</OPTION></SELECT>'+
    inputs+'<INPUT TYPE="radio" NAME="Type" checked VALUE="'+Type+'"></FORM>'+extra;
}
const currentFields={SiteArea:'TB-11',R48:'1367',NUM1:'0879',NUM2:'0000'};
const fields115={...currentFields,NUM2:'0001',NUM3:'0879',NUM4:'0002',Type:'3',OldYear:'115'};
function table(rows=[['當期','泰興段','0879-0000','650','100']]){
  return '<table id="table02"><caption>公告土地現值及公告地價查詢&nbsp;元／平方公尺</caption>'+
    '<tr><th>基期年月</th><th>段小段名</th><th>地號</th><th>公告土地現值</th><th>公告地價</th></tr>'+
    rows.map(r=>'<tr>'+r.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</table>';
}
function read(fields=currentFields,extra=table(),spec=single) {
  const html=page(fields,extra);
  return result(html,form(html),'TB-11',spec);
}

test('county form requires its own destination, verification information, menu and query mode',()=>{
  const html=page();
  const formData=form(html);
  assert.equal(formData.target.href,base+'valueprice.jsp?csrf.param=demo&menu=true&type=P');
  assert.equal(formData.csrf,'demo');
  assert.equal(formData.period,'1');
  assert.equal(formData.ttl,600000);
  assert.equal(formData.areas.find(a=>a.name==='高樹鄉').id,'TB-11');
  for (const [from,to] of [
    ['action="valueprice.jsp','action="https://example.org/valueprice.jsp'],['csrf.param=demo&amp;','other=demo&amp;'],
    ['checkNumImageajax','unrecognized'],['cookieExpiryTime','other'],['g-image-response','other'],
    ['NAME="SiteArea"','NAME="other"'],['NAME="r" VALUE="G"','NAME="r" VALUE="X"']
  ]) assert.throws(()=>form(html.replace(from,to)),PortalError);
});

test('only fixed-width identifiers and short ranges within one lot or consecutive main numbers are accepted',()=>{
  for (const spec of [single,range,historical,{...single,last:'08840000'},{...historical,last:'08790006'}]) {
    assert.equal(validSpec(spec),true);
  }
  for (const bad of [{key:'1367'},{first:'8790000'},{first:8790000},{first:'00000001'},{last:'08780000'},
    {last:'08800001'},{last:'08850000'},{last:'08790006'},{period:'999'},{period:'當期'}]) {
    assert.equal(validSpec({...single,...bad}),false);
  }
});

test('response must echo the full request including start/end, town, section code and historical year',()=>{
  const t=table([['115年01月','泰興段','0879-0001','30,000','1,234'],['115年01月','泰興段','0879-0002','--','500']]);
  assert.deepEqual(read(fields115,t,historical),[
    {lot:'08790001',period:'115年01月',section:'泰興段',price:30000},
    {lot:'08790002',period:'115年01月',section:'泰興段',price:null}
  ]);
  for(const changed of [{SiteArea:''},{R48:'1326'},{NUM1:'0880'},{NUM2:'0002'},
    {NUM3:'0880'},{NUM4:'0001'},{OldYear:'114'},{Type:'1'}]) {
    assert.throws(()=>read({...fields115,...changed},t,historical),PortalError);
  }
  const wrongArea=page(currentFields,table()).replace('SELECTED VALUE="TB-11"','SELECTED VALUE="TB-10"');
  assert.throws(()=>result(wrongArea,form(wrongArea),'TB-11',single),PortalError);
  assert.throws(()=>read({...currentFields,NUM3:'0879',NUM4:'0000'}),PortalError);
});

test('the table identifies the correct unit and announcement column, and distinguishes no results from failure',()=>{
  assert.deepEqual(read(),[{period:'當期',section:'泰興段',lot:'08790000',price:650}]);
  assert.deepEqual(read(currentFields,'<p>查無此地號地價資料</p>'),[]);
  assert.deepEqual(read(currentFields,table([])+'<center><p class="red"><img alt=""><font>查無此地號地價資料，請檢查您輸入的資料是否正確 !!</font></p></center>'),[]);
  assert.deepEqual(read(currentFields,table([['查無地價資料']])),[]);
  assert.equal(read(currentFields,table().replace('650','65,0'))[0].price,null);
  for(const invalid of [
    '<p>維護中</p>',table([]),table()+table(),table().replace('公告土地現值</th>','公告地價</th>'),
    table().replace('元／平方公尺','千元／平方公尺'),table().replace('元／平方公尺','元／坪'),table().replace('0879-0000','879'),table().replace('<td>100</td>','')
  ]) assert.throws(()=>read(currentFields,invalid),PortalError);
});

// Respond to requests in order and record the actual outgoing fields.
function fake(...steps){
  const calls=[];
  const session=new CountySession(towns,async (url,init)=>{
    const target=new URL(url);
    assert.ok(target.href.startsWith(base));
    assert.equal(init.redirect,'error');
    const path=target.pathname.split('/')[2];
    const body=init.body && Object.fromEntries(init.body);
    calls.push({path,body,query:target.searchParams,headers:init.headers,method:init.method});
    assert.ok(steps.length,'Unexpected extra request to '+path);
    const step=steps.shift();
    if (step instanceof Error) throw step;
    return step instanceof Response ? step : new Response(step);
  });
  return {calls,session};
}
const image=()=>new Response(Buffer.alloc(128),{headers:{'content-type':'image/png'}});
const reply=page(currentFields,table());

test('a successful manual check precedes the first POST, subsequent lookups use the same verified session',async()=>{
  const fields={...currentFields,NUM3:'0880',NUM4:'0000'};
  const start=new Response(page(),{headers:{'set-cookie':'session=example; Path=/query; HttpOnly'}});
  const {session,calls}=fake(start,menu,image(),' ',page(fields,table([
    ['當期','泰興段','0879-0000','650','100'],['當期','泰興段','0880-0000','650','100']
  ])),page(fields115,table([['115年01月','泰興段','0879-0001','640','100']])));
  const pending=await session.lookup(range);
  assert.match(pending.image,/^data:image\/png;base64,/);
  assert.deepEqual(calls.map(c=>c.path),['valueprice.jsp','ajaxAreaR48.jsp','dynaNum']);
  assert.equal(calls[1].query.get('SiteArea'),'TB-11');
  assert.equal(calls[1].headers.Cookie,'session=example');
  assert.ok(calls.every(c=>c.method==='GET'));
  const first=await session.lookup(range,{answer:'ABC123'});
  assert.deepEqual(first.entries.map(e=>e.price),[650,650]);
  assert.equal(calls[3].path,'ajaxCheckNumImage.jsp');
  assert.equal(calls[3].query.get('ansKey'),'ABC123');
  assert.equal(calls[4].method,'POST');
  assert.equal(calls[4].path,'valueprice.jsp');
  for (const [key,value] of Object.entries({...fields,Type:'1',OldYear:'',R48check:'1367'})) {
    assert.equal(calls[4].body[key],value);
  }
  const hist=await session.lookup(historical);
  assert.equal(hist.entries[0].price,640);
  assert.equal(calls.length,6);
  assert.equal(calls[5].method,'POST');
  for(const [key,value] of Object.entries(fields115)) assert.equal(calls[5].body[key],value);
});

test('manual refresh, wrong answer, and renewed verification all wait for new input',async()=>{
  const {session,calls}=fake(page(),menu,image(),image(),'驗證碼錯誤',image(),'',reply+renew,image(),'',page(currentFields,renew),image());
  await session.lookup(single);
  assert.ok((await session.lookup(single,{refresh:true})).image);
  const failed=await session.lookup(single,{answer:'abc'});
  assert.ok(failed.image && failed.message);
  assert.ok(calls.every(c=>c.method==='GET'));
  assert.equal((await session.lookup(single,{answer:'123'})).entries[0].price,650);
  assert.ok((await session.lookup(single)).image);
  const again=await session.lookup(single,{answer:'123'});
  assert.ok(again.image && again.message && !again.entries);
  assert.equal(calls.filter(c=>c.method==='POST').length,2);
});

test('an ambiguous county area or mismatched section cannot be submitted',async()=>{
  const invalid=fake();
  await assert.rejects(invalid.session.lookup({...single,key:'011367'}),PortalError);
  assert.equal(invalid.calls.length,0);
  const duplicate=fake(page().replace('</SELECT>','<OPTION VALUE="TC-11">高樹鄉</OPTION></SELECT>'));
  await assert.rejects(duplicate.session.lookup(single),PortalError);
  const mismatch=fake(page(),menu.replace('泰興段','其他段'));
  assert.match((await mismatch.session.lookup(single)).issue,/段名/);
  assert.ok(mismatch.calls.every(c=>c.method==='GET'));
});

test('an invalid image, interrupted connection or rate limit stops the lookup without a fallback price or retry',async()=>{
  await assert.rejects(fake(page(),menu,'<html>暫停服務</html>').session.lookup(single),PortalError);
  for (const status of [403,429,503]) {
    const {session,calls}=fake(page(),menu,image(),'',new Response('暫停服務',{status}));
    await session.lookup(single);
    await assert.rejects(session.lookup(single,{answer:'123'}),PortalError);
    assert.equal(calls.length,5);
  }
  const {session,calls}=fake(page(),menu,image(),new Error('offline'));
  await session.lookup(single);
  await assert.rejects(session.lookup(single,{answer:'123'}),/offline/);
  assert.ok(calls.every(c=>c.method==='GET'));
});
