const test=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('../server.js');
const {randomUUID}=require('node:crypto');
const spec={key:'111367',first:'08790000',last:'08790000',period:'current'};

test('only local app requests can use a tab-specific form session',async t=>{
  let sessions=0;
  const server=createServer(towns=>{
    assert.ok(towns.find(t=>t.name==='高樹鄉'));
    const number=++sessions;
    return {lookup:async query=>{assert.deepEqual(query,spec);return {number}}};
  });
  await new Promise(res=>server.listen(0,'127.0.0.1',res));
  t.after(()=>server.close());
  const root='http://127.0.0.1:'+server.address().port;
  const response=await fetch(root);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.ok((await response.text()).includes('<body data-county="enabled">'));
  assert.equal((await fetch(root+'/src/county.js')).status,404);
  const tab=randomUUID();
  const post=(body,origin=root)=>fetch(root+'/county',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post({tab,spec},'https://example.com')).status,403);
  assert.equal((await post({tab,spec:{...spec,last:'89990000'}})).status,400);
  assert.equal((await post({tab,spec,answer:'bad&value'})).status,400);
  assert.equal((await post({tab,spec,extra:'x'.repeat(2000)})).status,413);
  assert.equal(sessions,0);
  assert.equal((await (await post({tab,spec})).json()).number,1);
  assert.equal((await (await post({tab,spec})).json()).number,1);
  assert.equal((await (await post({tab:randomUUID(),spec})).json()).number,2);
});
