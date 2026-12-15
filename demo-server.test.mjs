import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {demoServer} from './demo-server.mjs';

async function fixture(t,env={},fail=false) {
  const calls=[];
  const srv=demoServer(env, async (url, opts)=>{
    calls.push({url,opts});
    return Response.json({ok:!fail},{status:fail?503:200});
  });
  srv.listen(0,'127.0.0.1');
  await once(srv,'listening');
  t.after(()=>new Promise(resolve=>{srv.close(resolve);srv.closeAllConnections();}));
  const root='http://127.0.0.1:'+srv.address().port;
  const post=(body,origin=root)=>fetch(root+'/api/demo-lead',{
    method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)
  });
  return {calls,root,post};
}
const sample={service:'Пример',phone:'+0000000000'};
const settings={DEMO_SEND_LEADS:'1', TG_BOT_TOKEN:['000','fixture'].join(':'), TG_ADMIN_ID:'0',
  SHEETS_WEBHOOK_SECRET:('fixture').repeat(6),
  GOOGLE_SHEETS_URL:['https://script.google.com','macros/s','sample','exec'].join('/')};

test('defaults to offline and serves only public assets',async t=>{
  const {root,post,calls}=await fixture(t);
  for (const file of ['/', '/widget.js','/privacy.html']) assert.equal((await fetch(root+file)).status,200);
  for (const file of ['/.env','/.git/config','/demo-server.mjs','/README.md']) assert.equal((await fetch(root+file)).status,404);
  assert.equal((await post(sample)).status,404);
  assert.equal(calls.length,0);
});
test('opt-in uses server credentials, restricts origins, bounds input and rate',async t=>{
  const {root,post,calls}=await fixture(t,settings);
  const script=await (await fetch(root+'/widget.js')).text();
  assert.ok(!script.includes(settings.TG_BOT_TOKEN) && !script.includes(settings.GOOGLE_SHEETS_URL));
  assert.equal((await post(sample,'https://example.invalid')).status,403);
  assert.equal((await post({service:'Example'})).status,400);
  assert.equal((await post({...sample,client:'x'.repeat(8200)})).status,413);
  assert.equal(calls.length,0);
  assert.equal((await post(sample)).status,204);
  assert.equal(calls.length,2);
  assert.equal(JSON.parse(calls[0].opts.body).auth,settings.SHEETS_WEBHOOK_SECRET);
  assert.equal(JSON.parse(calls[0].opts.body).phone,"'"+sample.phone);
  assert.equal(JSON.parse(calls[1].opts.body).chat_id,'0');
  assert.equal((await post(sample)).status,429);
});
test('upstream failures return no provider details',async t=>{
  const {post}=await fixture(t,settings,true);
  const res=await post(sample);
  assert.equal(res.status,502);assert.equal(await res.text(),'');
});

test('example sheet handler requires the secret and excludes it from rows', async()=>{
  const {readFile}=await import('node:fs/promises');
  const {runInNewContext}=await import('node:vm');
  const rows=[];
  const script=await readFile(new URL('./sheets-example.gs',import.meta.url),'utf8');
  function execute(auth) {
    return runInNewContext(script+'\ndoPost(event)',{
      event:{postData:{contents:JSON.stringify({auth,action:'create',client:'=example'})}},
      ContentService:{MimeType:{JSON:'json'},createTextOutput(text){return {setMimeType(){return JSON.parse(text).ok;}};}},
      PropertiesService:{getScriptProperties:()=>({getProperty:k=>k==='SHEETS_WEBHOOK_SECRET'?'fixture':'test-sheet'})},
      SpreadsheetApp:{openById:()=>({getSheetByName:()=>({appendRow:r=>rows.push(r)})})}
    });
  }
  assert.equal(execute('wrong'),false);assert.equal(rows.length,0);
  assert.equal(execute('fixture'),true);
  assert.ok(!rows[0].includes('fixture') && rows[0].includes("'=example"));
});
