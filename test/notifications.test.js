'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
require('../src/notifications.js');

// Each instance represents a page. Only its saved preference is shared on reload.
function page({permission='default',decision='granted',storage=new Map(),tab='tab-1',
  supported=true,secure=true,fail=false}={}) {
  const sent=[],states=[],calls={requests:0,focus:0,input:0};
  class Notification {
    static permission=permission;
    static async requestPermission(){
      calls.requests++;
      if(decision instanceof Error) throw decision;
      return Notification.permission=decision;
    }
    constructor(title,options) {
      if(fail) throw new Error('Delivery unsupported');
      Object.assign(this,{title,options,closed:false});
      sent.push(this);
    }
    close(){this.closed=true}
  }
  let focused=true;
  const doc=Object.assign(new EventTarget(),{
    title:'Private-workbook.xlsx',hidden:false,hasFocus:()=>focused,
    getElementById:()=>({value:'private-answer',textContent:'private-lot'})
  });
  const win=Object.assign(new EventTarget(),{
    isSecureContext:secure,
    focus(){calls.focus++},
    localStorage:{
      getItem:key=>storage.get(key)??null,
      setItem:(key,value)=>storage.set(key,String(value)),
      removeItem:key=>storage.delete(key)
    }
  });
  if(supported) win.Notification=Notification;
  const alerts=globalThis.VerificationAlerts.create({
    win,doc,tab,focusAnswer:()=>calls.input++,onState:s=>states.push({...s})
  });
  function visibility(hidden,hasFocus) {
    doc.hidden=hidden;
    focused=hasFocus;
    win.dispatchEvent(new Event(focused?'focus':'blur'));
    doc.dispatchEvent(new Event('visibilitychange'));
  }
  return {alerts,calls,doc,Notification,sent,visibility,state:()=>states.at(-1)};
}

test('permission is requested by enable only, and opt-in and opt-out persist across reloads',async()=>{
  const storage=new Map(),p=page({storage});
  p.visibility(true,false);
  p.alerts.begin(0,100);
  p.alerts.refresh();
  p.alerts.clear();
  assert.equal(p.calls.requests,0);
  assert.equal(p.sent.length,0);
  await p.alerts.enable();
  assert.equal(p.calls.requests,1);
  assert.equal(p.state().enabled,true);
  const restored=page({storage,permission:'granted'});
  assert.equal(restored.state().enabled,true);
  assert.equal(restored.calls.requests,0);
  restored.alerts.disable();
  const off=page({storage,permission:'granted'});
  off.visibility(true,false);
  off.alerts.begin(1,5);
  assert.equal(off.state().enabled,false);
  assert.equal(off.sent.length,0);
});

test('denial, dismissal, request errors, missing support or insecure origins never block verification',async()=>{
  for(const options of [{decision:'denied'},{decision:'default'},{decision:new Error('unavailable')},
    {permission:'denied'},{supported:false},{secure:false}]) {
    const p=page(options);
    await p.alerts.enable();
    if(options.permission || options.supported===false || options.secure===false)
      assert.equal(p.calls.requests,0);
    p.visibility(true,false);
    p.alerts.begin(1,2);
    p.alerts.clear();
    assert.equal(p.state().enabled,false);
    assert.equal(p.sent.length,0);
  }
});

test('the active page stays quiet, including while permission is already granted',async()=>{
  const p=page({permission:'granted'});
  const original=p.doc.title;
  await p.alerts.enable();
  assert.equal(p.calls.requests,0);
  p.alerts.begin(0,100);
  p.visibility(false,true);
  p.alerts.refresh();
  assert.equal(p.sent.length,0);
  assert.notEqual(p.doc.title,original);
  p.visibility(false,false); // The user switches to Excel while an answer is pending.
  assert.equal(p.sent.length,1);
  p.visibility(false,true);
  assert.ok(p.sent[0].closed);
  p.visibility(true,false);
  assert.equal(p.sent.length,1);
  p.alerts.clear();
  assert.equal(p.doc.title,original);
});

test('a background tab or an unfocused browser sends one private reminder per challenge',async()=>{
  for(const hidden of [true,false]) {
    const p=page();
    await p.alerts.enable();
    p.visibility(hidden,false);
    p.alerts.begin(93,100);
    p.visibility(hidden,false);
    p.alerts.refresh();
    assert.equal(p.sent.length,1);
    const [notice]=p.sent;
    const text=notice.title+' '+notice.options.body;
    assert.match(text,/93/);
    assert.match(text,/100/);
    assert.doesNotMatch(JSON.stringify(notice),/private-|\.xlsx|data:image/i);
    notice.onclick(new Event('click',{cancelable:true}));
    assert.equal(p.calls.focus,1);
    assert.equal(p.calls.input,1);
    assert.ok(notice.closed);
    p.alerts.clear();
    p.visibility(hidden,false);
    p.alerts.begin(99,100);
    assert.equal(p.sent.length,2);
    p.alerts.clear();
    assert.ok(p.sent[1].closed);
    p.visibility(hidden,false);
    assert.equal(p.sent.length,2);
  }
});

test('a test notification can be sent without starting or focusing a verification',async()=>{
  const p=page();
  await p.alerts.enable();
  p.alerts.test();
  assert.equal(p.sent.length,1);
  p.sent[0].onclick(new Event('click'));
  assert.equal(p.calls.input,0);
  assert.equal(p.calls.requests,1);
});

test('notices belong to separate tabs and stale events cannot dismiss a new challenge',async()=>{
  const storage=new Map(),a=page({storage});
  await a.alerts.enable();
  const b=page({storage,permission:'granted',tab:'tab-2'});
  for(const p of [a,b]) {
    p.visibility(true,false);
    p.alerts.begin(0,100);
  }
  const old=a.sent[0],other=b.sent[0];
  assert.notEqual(old.options.tag,other.options.tag);
  a.alerts.clear();
  a.alerts.begin(93,100);
  old.onclick(new Event('click'));
  old.onerror(new Event('error'));
  assert.equal(a.calls.focus,0);
  assert.equal(a.calls.input,0);
  assert.equal(a.sent[1].closed,false);
  a.sent[1].onclick(new Event('click'));
  assert.equal(a.calls.input,1);
  assert.equal(b.calls.input,0);
  assert.equal(other.closed,false);
});

test('turning reminders off closes the current notice and prevents later ones',async()=>{
  const p=page();
  await p.alerts.enable();
  p.visibility(true,false);
  p.alerts.begin(0,100);
  p.alerts.disable();
  assert.ok(p.sent[0].closed);
  p.alerts.clear();
  p.alerts.begin(93,100);
  assert.equal(p.sent.length,1);
});

test('permission revoked outside the page takes effect before the next reminder',async()=>{
  const p=page();
  await p.alerts.enable();
  p.Notification.permission='denied';
  p.alerts.refresh();
  p.visibility(true,false);
  p.alerts.begin(93,100);
  assert.equal(p.state().enabled,false);
  assert.equal(p.sent.length,0);
  assert.equal(p.calls.requests,1);
});

test('blocked storage and notification errors leave the verification lifecycle usable',async()=>{
  const blocked=()=>{throw new Error('Storage disabled')};
  for(const options of [{fail:true},{storage:{get:blocked,set:blocked,delete:blocked}}]) {
    const p=page(options);
    await p.alerts.enable();
    p.visibility(true,false);
    p.alerts.begin(93,100);
    if(!options.fail) {
      assert.equal(p.sent.length,1);
      p.sent[0].onerror(new Event('error'));
      assert.ok(p.sent[0].closed);
    }
    assert.ok(p.state().message);
    p.alerts.clear();
    p.alerts.disable();
    assert.equal(p.state().enabled,false);
    assert.equal(p.calls.requests,1);
  }
});
