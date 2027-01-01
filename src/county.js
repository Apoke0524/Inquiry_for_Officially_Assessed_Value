// Client for the public Pingtung land value form. Only the user can answer
// the image challenge. Each local tab has an independent, in-memory session.
'use strict';
const BASE='https://www2.land.pthg.gov.tw/query/';
const START=BASE+'valueprice.jsp?menu=true&type=P';
const day=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date());
const norm=s=>s.normalize('NFKC').replace(/\s/g,'').replaceAll('台','臺').replaceAll('巿','市').replaceAll('ㄧ','一');
const text=s=>s.replace(/<[^>]*>/g,'').replace(/&nbsp;|&#160;/gi,' ').trim();
class PortalError extends Error {}
const check=(ok,msg='縣府頁面格式有變動，已暫停查詢。')=>{if(!ok) throw new PortalError(msg)};
function attr(tag,key) {
  const m=tag?.match(new RegExp("\\s"+key+"\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))","i"));
  return m?.[1]??m?.[2]??m?.[3]??'';
}
function form(html) {
  const action=attr(html.match(/<form\b[^>]*>/i)?.[0],'action').replaceAll('&amp;','&');
  const target=new URL(action,BASE);
  const csrf=target.searchParams.get('csrf.param');
  const path=html.match(/checkNumImageajax\(\s*v,\s*'web',\s*'(https?:\/\/www2\.land\.pthg\.gov\.tw\/query\/valueprice\.jsp\?csrf\.param=[a-zA-Z0-9]+)'/);
  const ttl=Number(html.match(/var\s+cookieExpiryTime\s*=\s*(\d+)/)?.[1]);
  check(target.origin+target.pathname===BASE+'valueprice.jsp' && /^[A-Za-z0-9]+$/.test(csrf||'') && path && ttl>0);
  const inputs=[...html.matchAll(/<input\b[^>]*>/gi)].map(m=>m[0]);
  const field=name=>attr(inputs.find(t=>attr(t,'name')===name),'value');
  const period=attr(inputs.find(t=>attr(t,'name')==='Type' && /\schecked\b/i.test(t)),'value');
  const menu=[...html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)].find(m=>attr(m[1],'name')==='SiteArea');
  check(menu && field('r')==='G' && html.includes('g-image-response'));
  const areas=[...menu[2].matchAll(/<option\b([^>]*)>([^<]*)/gi)].map(m=>({
    name:text(m[2]),id:attr(m[1],'value'),selected:/\sselected\b/i.test(m[1])
  }));
  return {target,csrf,path:path[1],ttl:Math.min(ttl,600000),field,period,areas};
}

function result(html,page,area,spec) {
  const {key,first,last,period}=spec;
  const hist=period!=='current',end=first===last?'':last;
  const selected=page.areas.filter(t=>t.selected);
  check(selected.length===1 && selected[0].id===area && page.field('R48')===key.slice(2)
    && page.period===(hist?'3':'1') && (!hist || page.field('OldYear')===period)
    && page.field('NUM1')===first.slice(0,4) && page.field('NUM2')===first.slice(4)
    && page.field('NUM3')===end.slice(0,4) && page.field('NUM4')===end.slice(4),
    '縣府回傳的行政區、段碼、地號或基期與查詢條件不符，已暫停。');
  const tables=[...html.matchAll(/<table\b([^>]*)>([\s\S]*?)<\/table>/gi)].filter(m=>attr(m[1],'id')==='table02');
  // The live site sometimes leaves the table header and puts its no-data
  // message in a separate paragraph below. An empty table alone is ambiguous.
  const notListed=[...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .some(m=>/^查無(?:此地號)?地價資料/.test(text(m[1])));
  if(!tables.length && notListed) return [];
  check(tables.length===1,'未能辨識縣府結果表，請確認連線或開啟縣府手查頁。');
  const table=tables[0][2];
  const caption=table.match(/<caption\b[^>]*>([\s\S]*?)<\/caption>/i);
  check(caption && norm(text(caption[1]))==='公告土地現值及公告地價查詢元/平方公尺','縣府金額單位無法確認。');
  const rows=[...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(m=>
    [...m[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c=>text(c[1]).replace(/\s/g,'')));
  const head=rows.shift();
  check(head && head.slice(0,5).join('|')==='基期年月|段小段名|地號|公告土地現值|公告地價',
    '縣府欄位有變動，無法確認公告土地現值欄。');
  if(!rows.length && notListed) return [];
  if(rows.length===1 && rows[0].length===1 && /查無此地號地價資料|查無地價資料/.test(rows[0][0])) return [];
  check(rows.length>0,'縣府沒有傳回可辨識的結果列。');
  return rows.map(row=>{
    const [period,section,number,raw]=row;
    check(row.length===head.length && /^\d{4}-\d{4}$/.test(number) && section && period,'縣府結果列不完整，已暫停。');
    const price=/^(?:\d{1,9}|\d{1,3}(?:,\d{3}){1,2})$/.test(raw)?Number(raw.replaceAll(',','')):null;
    return {period,section,lot:number.replace('-',''),price};
  });
}
function validSpec(spec) {
  if(!spec || typeof spec!=='object') return false;
  const {key,first,last,period}=spec;
  if(![key,first,last,period].every(s=>typeof s==='string') || !/^\d{6}$/.test(key) ||
    ![first,last].every(id=>/^(?!0000)\d{8}$/.test(id)) || last<first ||
    !(period==='current' || (/^\d{3}$/.test(period) && +period>=100 && +period<=+day().slice(0,4)-1911))) return false;
  return (first.slice(0,4)===last.slice(0,4) && +last-Number(first)<6) ||
    (first.endsWith('0000') && last.endsWith('0000') && +last-Number(first)<=50000);
}

class CountySession {
  constructor(towns,request=fetch) {
    this.towns=towns;
    this.request=request;
    this.cookies=new Map();
    this.sections=new Map();
    this.until=0;
  }
  // For stateless hosts. Only a server-authenticated envelope may be restored.
  // Keep just one town's menu and the form state, never the HTML/result rows.
  snapshot() {
    const {target,csrf,path,ttl,areas}=this.page;
    return {
      page:{target:target.href,csrf,path,ttl,areas:areas.map(({id,name})=>({id,name}))},
      cookies:[...this.cookies], challenge:!!this.challenge, until:this.until,
      sections:[...this.sections].slice(-1)
    };
  }
  restore(state) {
    this.page={...state.page,target:new URL(state.page.target)};
    this.cookies=new Map(state.cookies);
    this.challenge=state.challenge;
    this.until=state.until;
    this.sections=new Map(state.sections);
  }
  async get(url,body,image=false) {
    const headers={Referer:START};
    if(this.cookies.size) headers.Cookie=Array.from(this.cookies,([k,v])=>k+'='+v).join('; ');
    if(body) headers.Origin=new URL(BASE).origin;
    const response=await this.request(url,{method:body?'POST':'GET',body,headers,redirect:'error',signal:AbortSignal.timeout(23000)});
    check(![403,429].includes(response.status),'縣府暫時限制查詢，請稍後再試。');
    check(response.status===200,'縣府服務暫時無法使用，請稍後再試。');
    for(const cookie of response.headers.getSetCookie()) {
      const pair=cookie.split(';')[0],i=pair.indexOf('=');
      if(i>0) this.cookies.set(pair.slice(0,i),pair.slice(i+1));
    }
    if(image){
      const type=response.headers.get('content-type')?.split(';')[0];
      const bytes=new Uint8Array(await response.arrayBuffer());
      check(/^image\/(?:jpeg|png|gif|jpg)$/i.test(type) && bytes.length>100 && bytes.length<200000,'縣府驗證圖未載入，請稍後再試。');
      let image='';
      for(let i=0;i<bytes.length;i+=8192) image+=String.fromCharCode(...bytes.subarray(i,i+8192));
      return 'data:'+type+';base64,'+btoa(image);
    }
    return response.text();
  }
  async prompt(message='') {
    this.until=0;
    this.challenge=true;
    const image=await this.get(BASE+'dynaNum/'+Date.now(),undefined,true);
    return {image,message};
  }
  async lookup(spec,{answer,refresh}={}) {
    check(validSpec(spec),'地號、段碼或基期格式錯誤。');
    const {key,first,last,period}=spec;
    const town=this.towns.find(t=>t.id===key.slice(0,2));
    const sec=town?.sections.find(s=>s[0]===key.slice(2));
    check(sec,'請核對地段所屬鄉鎮及段碼。');
    if(!this.page) this.page=form(await this.get(START));
    const p=this.page;
    const matching=p.areas.filter(a=>/^T[A-Z]-\d{2}$/.test(a.id) && a.id.slice(3)===town.id && norm(a.name)===norm(town.name));
    check(matching.length===1,'無法核實縣府行政區選項。');
    const area=matching[0].id;
    if(!this.sections.has(area)){
      const list=await this.get(BASE+'ajaxAreaR48.jsp?'+new URLSearchParams({'csrf.param':p.csrf,SiteArea:area,R48:'R48',ViewActionName:'valueprice_va',dt:Date.now()}));
      check(list.trim().endsWith('#;#'),'縣府沒有傳回鄉鎮地段選單，請稍後再試。');
      this.sections.set(area,list.trim().split('#;#').filter(Boolean).map(v=>v.split('#,#')));
    }
    const choices=this.sections.get(area).filter(s=>s[1]===sec[0]);
    if(choices.length!==1 || norm(choices[0][0])!==norm(sec[1]+'段'+(sec[2]?sec[2]+'小段':'')))
      return {date:day(),issue:'縣府段名與段碼未能核對，請手查'};
    if(refresh) return this.prompt();
    if(this.challenge && typeof answer==='string' && /^[a-zA-Z0-9-]{1,6}$/.test(answer)){
      const res=await this.get(BASE+'ajaxCheckNumImage.jsp?'+new URLSearchParams({'csrf.param':p.csrf,reqType:'web',sPath:p.path,ansKey:answer,dt:Date.now()}));
      if(res.trim()) {
        check(res.length<200 && /驗證|錯誤|逾時/.test(res),'縣府驗證服務異常，請稍後再試。');
        return this.prompt('驗證未通過或已逾時，請輸入新圖。');
      }
      this.challenge=false;
      this.until=Date.now()+p.ttl;
    }
    if(Date.now()>=this.until) return this.prompt();
    const end=first===last?'':last;
    const body=new URLSearchParams({'g-image-response':answer||'',action:'Query1',r:'G',SiteArea:area,R48:sec[0],R48check:sec[0],
      NUM1:first.slice(0,4),NUM2:first.slice(4),NUM3:end.slice(0,4),NUM4:end.slice(4),
      Type:period==='current'?'1':'3',OldYear:period==='current'?'':period});
    const html=await this.get(p.target,body);
    const date=day();
    this.page=form(html);
    if(/removeCookie\(["']reCaptcha_pass["']\)/.test(html)) {
      this.until=0;
      if(!/id\s*=\s*["']?table02/i.test(html) && !/查無此地號地價資料|查無地價資料/.test(html))
        return this.prompt('縣府要求再次驗證。');
    }
    check(this.page.areas.some(a=>a.selected && a.id===area && norm(a.name)===norm(town.name)),'無法核對縣府回傳的行政區。');
    return {date,entries:result(html,this.page,area,spec)};
  }
}
module.exports={CountySession,PortalError,form,result,validSpec};
