import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import ExcelJS from 'exceljs';
import {createApp, exportWorkbook, safeCell} from '../server.js';
import {demoLeads, request, setNetworkProxy} from '../lib/services.js';

const sampleInput = {country:'United Kingdom',region:'London',category:'home decor stores',limit:3,icp:'独立家居零售商',demo:true,crawl:true,enrich:true,verify:true,ai:true};
function seededJob(id='seeded-job') {
  return {id,input:{...sampleInput,demo:false},status:'completed',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),message:'已完成',processed:1,total:1,warnings:0,leads:demoLeads({...sampleInput,limit:1})};
}
async function fixture(t, seed, overrides = {}) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'local-lead-test-'));
  if(seed)fs.writeFileSync(path.join(dir,'store.json'),JSON.stringify(seed));
  const instance=createApp(dir, overrides);
  const server=instance.app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{instance.shutdown(); await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  const base=`http://127.0.0.1:${server.address().port}`;
  async function api(url,method='GET',body,headers={}) {
    const response=await fetch(base+url,{method,headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const raw=await response.text();let data;try{data=JSON.parse(raw);}catch{data={error:raw};}
    return {response,data};
  }
  async function waitJob(id, deadline=5000) {
    const until=Date.now()+deadline;
    while(Date.now()<until){const {data}=await api(`/api/jobs/${id}`);if(!['queued','running','cancelling','analyzing'].includes(data.status))return data;await new Promise(r=>setTimeout(r,20));}
    throw new Error('任务未在测试时限内完成');
  }
  return {...instance,dir,server,base,api,waitJob};
}
async function mockModel(t, responder, protocol = 'openai') {
  const seen=[];
  const server=http.createServer(async(req,res)=>{
    try {const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString()||'{}');seen.push({url:req.url,headers:req.headers,body});
      const content=await responder(body,seen.length);res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(protocol==='anthropic'?{content:[{type:'text',text:content}],stop_reason:'end_turn'}:{choices:[{message:{role:'assistant',content}}]}));
    }catch(e){res.writeHead(500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:e.message}));}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
  return {url:`http://127.0.0.1:${server.address().port}${protocol==='anthropic'?'/anthropic':'/v1'}`,seen};
}
function rawRequest(base,headers={}) {
  return new Promise((resolve,reject)=>{const req=http.get(base+'/api/settings',{headers},res=>{let body='';res.on('data',x=>body+=x);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}));});req.on('error',reject);});
}

test('configured proxy routes outbound HTTP, switches immediately, bypasses local service, and clears safely',async t=>{
  const f=await fixture(t);
  const createProxy=async name=>{
    const seen=[];
    const server=http.createServer((req,res)=>{seen.push(req.url);res.writeHead(200,{'Content-Type':'text/plain'});res.end(name);});
    server.on('connect',(req,socket)=>{
      seen.push(req.url);
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      socket.once('data',()=>socket.end(`HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(name)}\r\nConnection: close\r\n\r\n${name}`));
    });
    server.listen(0,'127.0.0.1');await once(server,'listening');
    return {server,seen,url:`http://127.0.0.1:${server.address().port}`};
  };
  const first=await createProxy('first proxy'),second=await createProxy('second proxy');
  try {
    let saved=await f.api('/api/settings','PUT',{httpProxy:first.url});
    assert.equal(saved.response.status,200);
    assert.equal(await (await request('http://xunke-route-test.invalid/first')).text(),'first proxy');
    assert.match(first.seen[0],/xunke-route-test\.invalid:80/);
    assert.equal((await f.api('/api/settings')).response.status,200,'local app requests must bypass the external proxy');
    saved=await f.api('/api/settings','PUT',{httpProxy:second.url});
    assert.equal(saved.response.status,200);
    assert.equal(await (await request('http://xunke-route-test.invalid/second')).text(),'second proxy');
    assert.equal(second.seen.length,1);
    const rejected=await f.api('/api/settings','PUT',{httpProxy:first.url,providers:[{type:'invalid'}]});
    assert.equal(rejected.response.status,400);
    assert.equal(await (await request('http://xunke-route-test.invalid/after-invalid-save')).text(),'second proxy');
    assert.equal(second.seen.length,2,'invalid settings must not partially switch the proxy');
    saved=await f.api('/api/settings','PUT',{httpProxy:''});
    assert.equal(saved.response.status,200);
    await assert.rejects(request('http://xunke-route-test.invalid/direct',{timeout:1200}));
    assert.equal(first.seen.length,1);
    assert.equal(second.seen.length,2,'clearing the proxy must restore direct requests');
  } finally {
    setNetworkProxy('');
    for(const proxy of [first,second])await new Promise(resolve=>proxy.server.close(resolve));
  }
});
test('配置密钥在读取及保存响应中脱敏，空输入保留，清除字段生效',async t=>{
  const f=await fixture(t);
  const secrets={googleKey:'google-secret-123',aiKey:'ai-secret-456',verifyKey:'verify-secret-789'};
  let result=await f.api('/api/settings','PUT',{...secrets,aiUrl:'http://127.0.0.1:9999/v1',aiModel:'test-model',providers:[{name:'本机适配器',url:'http://127.0.0.1:9999/enrich',key:'provider-secret'}]});
  assert.equal(result.response.status,200);
  for(const key of Object.keys(secrets)){assert.equal(result.data[key],'');assert.equal(result.data[key+'Set'],true);assert.ok(!JSON.stringify(result.data).includes(secrets[key]));}
  assert.equal(result.data.providers[0].key,'');assert.equal(result.data.providers[0].keySet,true);
  result=await f.api('/api/settings','PUT',{googleKey:'',aiKey:'',verifyKey:'',providers:[{name:'本机适配器',url:'http://127.0.0.1:9999/enrich',key:''}]});
  assert.equal(f.getStore().settings.googleKey,secrets.googleKey);assert.equal(f.getStore().settings.aiKey,secrets.aiKey);assert.equal(f.getStore().settings.providers[0].key,'provider-secret');
  result=await f.api('/api/settings','PUT',{googleKeyClear:true,aiKeyClear:true,verifyKeyClear:true,providers:[{name:'本机适配器',url:'http://127.0.0.1:9999/enrich',keyClear:true}]});
  for(const key of Object.keys(secrets)){assert.equal(result.data[key+'Set'],false);assert.equal(f.getStore().settings[key],'');}
  assert.equal(result.data.providers[0].keySet,false);
  const reread=await f.api('/api/settings');assert.equal(reread.response.headers.get('Cache-Control'),'no-store');
  result=await f.api('/api/settings','PUT',{httpProxy:'http://127.0.0.1:7890'});assert.equal(result.response.status,200);assert.equal(result.data.httpProxy,'http://127.0.0.1:7890/');assert.equal(f.getStore().settings.httpProxy,'http://127.0.0.1:7890/');
  assert.equal((await f.api('/api/settings','PUT',{httpProxy:'https://user:pass@example.com'})).response.status,400);
  assert.equal((await f.api('/api/settings','PUT',{httpProxy:'file:///proxy'})).response.status,400);
  result=await f.api('/api/settings','PUT',{httpProxy:''});assert.equal(result.response.status,200);assert.equal(result.data.httpProxy,'');assert.equal(f.getStore().settings.httpProxy,'');
});

test('本机 Host 与 Origin 校验拒绝外部站点，不允许 CORS',async t=>{
  const f=await fixture(t);
  assert.equal((await rawRequest(f.base,{Host:'evil.example'})).status,403);
  const external=await rawRequest(f.base,{Origin:'https://evil.example'});assert.equal(external.status,403);assert.equal(external.headers['access-control-allow-origin'],undefined);
  const same=await rawRequest(f.base,{Origin:f.base});assert.equal(same.status,200);assert.equal(same.headers['x-content-type-options'],'nosniff');assert.ok(same.headers['content-security-policy'].includes("frame-ancestors 'none'"));
});

test('演示任务可创建、轮询、查看、列出并删除，持久保存结果',async t=>{
  const f=await fixture(t);
  const created=await f.api('/api/jobs','POST',sampleInput);assert.equal(created.response.status,201);assert.ok(created.data.id);
  const job=await f.waitJob(created.data.id);assert.equal(job.status,'completed');assert.equal(job.leads.length,3);assert.equal(job.processed,3);assert.ok(job.leads.every(l=>l.sources.some(s=>s.includes('演示'))));
  const listed=await f.api('/api/jobs');assert.equal(listed.data[0].count,3);assert.equal(listed.data[0].leads,undefined);
  const stored=JSON.parse(fs.readFileSync(path.join(f.dir,'store.json'),'utf8'));assert.equal(stored.jobs[0].status,'completed');assert.equal(stored.jobs[0].leads.length,3);
  assert.equal((await f.api(`/api/jobs/${job.id}/cancel`,'POST',{})).response.status,200);
  assert.equal((await f.api(`/api/jobs/${job.id}`,'DELETE')).response.status,200);
  assert.equal((await f.api(`/api/jobs/${job.id}`)).response.status,404);
  assert.equal((await f.api('/api/jobs')).data.length,0);
});

test('Excel 下载可重新读取，包含线索、评论、验证、照片及说明',async t=>{
  const f=await fixture(t);const created=await f.api('/api/jobs','POST',sampleInput);const job=await f.waitJob(created.data.id);
  const response=await fetch(`${f.base}/api/jobs/${job.id}/export`);assert.equal(response.status,200);assert.ok(response.headers.get('Content-Type').includes('spreadsheetml'));assert.ok(response.headers.get('Content-Disposition').includes('.xlsx'));
  const book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(await response.arrayBuffer()));
  for(const name of ['客户线索','评论与痛点','补全与验证','照片与归属','使用说明'])assert.ok(book.getWorksheet(name));
  assert.equal(book.getWorksheet('客户线索').rowCount,4);assert.ok(book.getWorksheet('客户线索').getCell('A2').value.includes('演示'));
  assert.ok(book.getWorksheet('使用说明').getCell('B3').value.includes('演示'));
});

test('导出转义公式前缀，外部数据不会成为 Excel 公式',async()=>{
  for(const value of ['=SUM(A1:A2)','+1','-1','@HYPERLINK("url")','  =1'])assert.equal(safeCell(value),"'"+value);
  assert.equal(safeCell('正常客户'),'正常客户');
  const job=seededJob();job.leads[0].name='=HYPERLINK("https://example.com","x")';job.leads[0].phone='+441234567';
  const book=await exportWorkbook(job),out=new ExcelJS.Workbook();await out.xlsx.load(await book.xlsx.writeBuffer());
  const cell=out.getWorksheet('客户线索').getCell('A2');assert.equal(cell.type,ExcelJS.ValueType.String);assert.ok(cell.value.startsWith("'="));assert.equal(cell.formula,undefined);assert.ok(out.getWorksheet('客户线索').getCell('F2').value.startsWith("'+"));
});

test('真实 Google Places 照片引用、归属与安全链接正确导出',async()=>{
  const job=seededJob();const lead=job.leads[0];
  const map='https://www.google.com/maps/place/Fixture+Store';const secret='GOOGLE_EXPORT_SECRET_123';
  lead.mapsUrl=map;lead.website=`https://fixture.example/?key=${secret}`;lead.sources.push(`https://www.google.com/maps/place/Fixture?key=${secret}`);
  lead.photos=[
    {name:'places/place-1/photos/AbCdEf_123',source:map,authors:[{displayName:'Public contributor',uri:`https://www.google.com/maps/contrib/123?key=${secret}`,photoUri:'https://lh3.googleusercontent.com/a/author-photo'}]},
    {name:'Chrome 可见照片',url:'https://lh3.googleusercontent.com/p/fixture-store=w800',kind:'browser',source:map,authors:[]},
    {name:'',url:`https://lh3.googleusercontent.com/p/invalid?key=${secret}`,source:map,authors:[]},
    {name:'javascript:alert(1)',url:'file:///private/photo.png',source:'https://attacker.example/not-a-map',authors:[{uri:'javascript:alert(1)'}]},
  ];
  const book=await exportWorkbook(job),out=new ExcelJS.Workbook();await out.xlsx.load(await book.xlsx.writeBuffer());
  const photos=out.getWorksheet('照片与归属');assert.equal(photos.rowCount,3);
  assert.equal(photos.getCell('A2').value,lead.name);assert.equal(photos.getCell('B2').value||'','');assert.equal(photos.getCell('C2').value,'Public contributor');assert.equal(photos.getCell('D2').value||'','');assert.equal(photos.getCell('E2').value,'https://lh3.googleusercontent.com/a/author-photo');assert.equal(photos.getCell('F2').value,map);assert.equal(photos.getCell('G2').value,'places/place-1/photos/AbCdEf_123');assert.equal(photos.getCell('H2').value,'Google Places');
  assert.equal(photos.getCell('B3').value,'https://lh3.googleusercontent.com/p/fixture-store=w800');assert.equal(photos.getCell('F3').value,map);assert.equal(photos.getCell('G3').value||'','');assert.equal(photos.getCell('H3').value,'Chrome 采集 Google Maps');
  const values=out.worksheets.flatMap(sheet=>sheet.getSheetValues().flatMap(row=>Array.isArray(row)?row:[])).join('\n');assert.ok(!values.includes(secret));assert.ok(!values.includes('file:///private/photo.png'));assert.ok(!values.includes('attacker.example'));assert.ok(values.includes('places/place-1/photos/AbCdEf_123'));
});

test('重启将未完成任务标记中断，保留已采集线索',async t=>{
  const job=seededJob();job.status='running';job.processed=0;
  const f=await fixture(t,{settings:{},jobs:[job]});const result=await f.api(`/api/jobs/${job.id}`);assert.equal(result.data.status,'interrupted');assert.equal(result.data.leads.length,1);assert.ok(result.data.message.includes('中断'));
});

test('市场参数、非法 URL、无密钥与不存在任务都有可读错误',async t=>{
  const f=await fixture(t);
  for(const body of [{},null,{...sampleInput,country:''},{...sampleInput,region:' '.repeat(4)},{...sampleInput,category:'x'.repeat(161)},{...sampleInput,limit:0},{...sampleInput,limit:61},{...sampleInput,limit:1.5},{...sampleInput,limit:'bad'}]){
    const r=await f.api('/api/jobs','POST',body);assert.equal(r.response.status,400,JSON.stringify(body));assert.equal(typeof r.data.error,'string');
  }
  const real=await f.api('/api/jobs','POST',{...sampleInput,demo:false});assert.equal(real.response.status,400);assert.ok(real.data.error.includes('Key'));
  for(const url of ['file:///c:/Windows','javascript:alert(1)','https://user:pass@example.com'])assert.equal((await f.api('/api/settings','PUT',{aiUrl:url})).response.status,400);
  assert.equal((await f.api('/api/jobs/missing')).response.status,404);
  assert.equal((await f.api('/api/jobs/missing/export')).response.status,404);
});

test('本机兼容模型配置和连通性测试使用正确 URL、模型和 Bearer Key',async t=>{
  const model=await mockModel(t,()=> 'OK');const f=await fixture(t);
  const saved=await f.api('/api/settings','PUT',{aiUrl:model.url,aiModel:'local-test-model',aiKey:'local-test-secret'});assert.equal(saved.response.status,200);
  const result=await f.api('/api/settings/test','POST',{});assert.equal(result.response.status,200);assert.equal(result.data.ok,true);assert.equal(model.seen.length,1);assert.equal(model.seen[0].url,'/v1/chat/completions');assert.equal(model.seen[0].body.model,'local-test-model');assert.equal(model.seen[0].headers.authorization,'Bearer local-test-secret');
});

test('DeepSeek Anthropic-compatible settings test and job analysis use Messages API',async t=>{
 const payload={score:88,icpMatch:'匹配',rationale:'有采购需求',sizeEstimate:'无法判断',sizeConfidence:'低',painPoints:[],nextAction:'跟进'};
 const model=await mockModel(t,()=>JSON.stringify(payload),'anthropic');const original=seededJob();const f=await fixture(t,{settings:{aiUrl:model.url,aiModel:'deepseek-flash',aiKey:'anthropic-local-secret'},jobs:[original]});
 const connection=await f.api('/api/settings/test','POST',{});assert.equal(connection.response.status,200,JSON.stringify(connection.data));
 const started=await f.api(`/api/jobs/${original.id}/analyze`,'POST',{});assert.ok([200,202].includes(started.response.status),JSON.stringify(started.data));
 const result=await f.waitJob(original.id);assert.equal(result.status,'completed');assert.equal(result.leads[0].analysis.score,88);assert.equal(model.seen.length,2);
 for(const seen of model.seen){assert.equal(seen.url,'/anthropic/v1/messages');assert.equal(seen.headers['x-api-key'],'anthropic-local-secret');assert.equal(seen.headers['anthropic-version'],'2023-06-01');assert.equal(seen.body.model,'deepseek-flash');assert.ok(seen.body.max_tokens>=16);assert.equal(seen.body.messages.length,1);assert.equal(seen.body.messages[0].role,'user');}
 assert.equal(typeof model.seen[1].body.system,'string');
});

test('已有线索可用本机模型重新分析，保留联系方式和评论证据',async t=>{
  const payload={score:89,icpMatch:'独立家居零售，具备补货需求',rationale:'评论提及补货周期',sizeEstimate:'无法判断',sizeConfidence:'低',painPoints:[{pain:'补货周期较长',evidence:'补货时间太长'}],nextAction:'询问采购频率'};
  const model=await mockModel(t,()=>JSON.stringify(payload));const original=seededJob();const f=await fixture(t,{settings:{aiUrl:model.url,aiModel:'mock-research-model'},jobs:[original]});
  const response=await f.api(`/api/jobs/${original.id}/analyze`,'POST',{});assert.ok([200,202].includes(response.response.status),JSON.stringify(response.data));
  const result=await f.waitJob(original.id);assert.equal(result.status,'completed');assert.equal(result.leads[0].analysis.score,89);assert.equal(result.leads[0].emails[0].email,original.leads[0].emails[0].email);assert.equal(result.leads[0].analysis.painPoints[0].supported,true);assert.equal(result.leads[0].analysis.photoCount,0);assert.equal(model.seen.length,1);
});


test('缺少模型配置时重新分析返回错误，原有结果保持不变',async t=>{
  const original=seededJob();const f=await fixture(t,{settings:{},jobs:[original]});
  const response=await f.api(`/api/jobs/${original.id}/analyze`,'POST',{});assert.equal(response.response.status,400);
  const after=await f.api(`/api/jobs/${original.id}`);assert.equal(after.data.leads[0].analysis.score,original.leads[0].analysis.score);assert.equal(after.data.status,'completed');
});

test('重新分析期间阻止并发创建和删除，取消后保留已保存数据',async t=>{
  const model=await mockModel(t,async()=>{await new Promise(r=>setTimeout(r,500));return JSON.stringify({score:99,icpMatch:'test',rationale:'test',sizeEstimate:'无法判断',sizeConfidence:'低',painPoints:[],nextAction:'test'});});
  const original=seededJob();const f=await fixture(t,{settings:{aiUrl:model.url,aiModel:'slow-model'},jobs:[original]});
  const started=await f.api(`/api/jobs/${original.id}/analyze`,'POST',{});assert.ok([200,202].includes(started.response.status),JSON.stringify(started.data));
  assert.equal((await f.api('/api/jobs','POST',sampleInput)).response.status,409);
  assert.equal((await f.api(`/api/jobs/${original.id}`,'DELETE')).response.status,400);
  assert.equal((await f.api(`/api/jobs/${original.id}/cancel`,'POST',{})).response.status,200);
  const after=await f.waitJob(original.id);assert.equal(after.status,'cancelled');assert.equal(after.leads[0].emails[0].email,original.leads[0].emails[0].email);assert.equal(after.leads[0].analysis.score,original.leads[0].analysis.score);
});

test('原生服务类型及 Secret 可保存、脱敏、保留和清除，切换类型不会沿用旧 Key',async t=>{
  const f=await fixture(t);
  let result=await f.api('/api/settings','PUT',{verifyType:'tomba',verifyKey:'verify-key',verifySecret:'verify-secret',providers:[{type:'tomba',name:'Tomba',key:'provider-key',secret:'provider-secret'}]});
  assert.equal(result.response.status,200);assert.equal(result.data.verifySecret,'');assert.equal(result.data.verifySecretSet,true);assert.equal(result.data.providers[0].secret,'');assert.equal(result.data.providers[0].secretSet,true);assert.ok(!JSON.stringify(result.data).includes('provider-secret'));
  result=await f.api('/api/settings','PUT',{verifyType:'tomba',verifyKey:'',verifySecret:'',providers:[{type:'tomba',name:'Tomba',key:'',secret:''}]});
  assert.equal(f.getStore().settings.verifySecret,'verify-secret');assert.equal(f.getStore().settings.providers[0].secret,'provider-secret');
  result=await f.api('/api/settings','PUT',{verifyType:'tomba',verifySecretClear:true,providers:[{type:'tomba',name:'Tomba',secretClear:true}]});assert.equal(result.data.verifySecretSet,false);assert.equal(result.data.providers[0].secretSet,false);
  result=await f.api('/api/settings','PUT',{verifyType:'hunter',providers:[{type:'hunter',name:'Hunter'}]});assert.equal(result.data.verifyKeySet,false);assert.equal(result.data.providers[0].keySet,false);
  assert.equal((await f.api('/api/settings','PUT',{verifyType:'invalid'})).response.status,400);assert.equal((await f.api('/api/settings','PUT',{providers:[{type:'invalid'}]})).response.status,400);
});


test('真实采集管线按阶段顺序执行，保存评论、官网联系方式、补全、邮箱验证和 AI 分析',async t=>{
  const events=[];const lead=demoLeads({...sampleInput,limit:1})[0];
  lead.id='place-1';lead.name='Fixture Retail';lead.website='https://fixture.example';lead.analysis=null;lead.notes=[];lead.waterfall=[];
  const overrides={
    searchPlaces:async(input,config,signal,onPage)=>{events.push('search');assert.equal(config.googleKey,'fake-google-key');signal.throwIfAborted();onPage(1,[structuredClone(lead)]);return [structuredClone(lead)];},
    placeDetails:async(value)=>{events.push('details');value.reviews=[{text:'评论证据：补货周期偏长',rating:2,source:'fixture'}];},
    crawlWebsite:async(value)=>{events.push('crawl');value.emails.push({email:'hello@fixture.example',source:'https://fixture.example/contact',status:'未验证'});value.sources.push('https://fixture.example/contact');},
    enrich:async(value,config)=>{events.push('enrich');assert.equal(config.requireVerifiedEmails,true);value.socials.push({url:'https://instagram.com/fixture',followers:234,source:'fixture provider'});value.waterfall.push({provider:'fixture provider',status:'成功',addedEmails:1});},
    collectSocialProfiles:async(value)=>{events.push('social');value.socials[0].followers=345;},
    verifyEmail:async(value)=>{events.push('verify');value.status='本机模拟验证';},
    analyzeLead:async(value,input,config,signal)=>{events.push('analyze');signal.throwIfAborted();assert.equal(value.reviews[0].text,'评论证据：补货周期偏长');assert.equal(input.icp,'独立家居零售商');return {score:91,icpMatch:'匹配',rationale:'测试证据',sizeEstimate:'无法判断',sizeConfidence:'低',photoCount:0,painPoints:[],nextAction:'后续联系',model:'fixture'};}
  };
  const f=await fixture(t,undefined,overrides);
  await f.api('/api/settings','PUT',{googleKey:'fake-google-key',aiUrl:'http://127.0.0.1:9/v1',aiModel:'fixture-model'});
  const created=await f.api('/api/jobs','POST',{...sampleInput,demo:false,crawl:true,enrich:true,verify:true,ai:true});assert.equal(created.response.status,201);
  const result=await f.waitJob(created.data.id);assert.equal(result.status,'completed');
  assert.deepEqual(events,['search','details','crawl','enrich','social','verify','verify','analyze']);
  assert.equal(result.processed,1);assert.equal(result.leads[0].analysis.score,91);assert.equal(result.leads[0].emails[0].status,'本机模拟验证');assert.equal(result.leads[0].socials[0].followers,345);
  assert.ok(result.leads[0].sources.includes('https://fixture.example/contact'));
});

test('搜索回调传入部分结果后失败，任务中保留已发现的客户线索',async t=>{
  const leads=demoLeads({...sampleInput,limit:2}).map((lead,index)=>({...lead,id:`partial-${index}`,analysis:null}));
  const f=await fixture(t,undefined,{searchPlaces:async(_input,_config,_signal,onPage)=>{onPage(2,structuredClone(leads));throw Error('模拟搜索中断');}});
  await f.api('/api/settings','PUT',{googleKey:'fake-google-key'});
  const created=await f.api('/api/jobs','POST',{...sampleInput,demo:false,ai:false,crawl:false,enrich:false,verify:false});const result=await f.waitJob(created.data.id);
  assert.equal(result.status,'failed');assert.equal(result.leads.length,2);assert.equal(result.total,2);assert.equal(result.processed,0);assert.ok(result.message.includes('模拟搜索中断'));
  const reloaded=JSON.parse(fs.readFileSync(path.join(f.dir,'store.json'),'utf8')).jobs[0];assert.equal(reloaded.leads.length,2);assert.equal(reloaded.leads[1].name,leads[1].name);
});

test('取消中断的采集管线仍保留先前完成客户的联系方式与 AI 结果',async t=>{
  let secondStarted;
  const secondGate=new Promise(resolve=>{secondStarted=resolve;});
  let releaseSecond;
  const secondPending=new Promise(resolve=>{releaseSecond=resolve;});
  const leads=demoLeads({...sampleInput,limit:2}).map((lead,index)=>({...lead,id:`cancel-${index}`,name:`Fixture ${index+1}`,website:'',analysis:null,notes:[],waterfall:[]}));
  const overrides={searchPlaces:async()=>structuredClone(leads),placeDetails:async()=>{},crawlWebsite:async()=>{},enrich:async()=>{},verifyEmail:async()=>{},analyzeLead:async(lead,_input,_config,signal)=>{
    if(lead.id==='cancel-1'){
      secondStarted();
      await Promise.race([secondPending,new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason||Error('cancelled')),{once:true}))]);
    }
    return {score:77,icpMatch:'部分匹配',rationale:'已分析',sizeEstimate:'无法判断',sizeConfidence:'低',photoCount:0,painPoints:[],nextAction:'保存结果',model:'fixture'};
  }};
  const f=await fixture(t,undefined,overrides);
  await f.api('/api/settings','PUT',{googleKey:'fake-google-key',aiUrl:'http://127.0.0.1:9/v1',aiModel:'fixture-model'});
  const created=await f.api('/api/jobs','POST',{...sampleInput,demo:false,limit:2,ai:true,crawl:false,enrich:false,verify:false});
  await Promise.race([secondGate,new Promise((_,reject)=>setTimeout(()=>reject(Error('第二条线索没有开始')),3000))]);
  assert.equal((await f.api(`/api/jobs/${created.data.id}/cancel`,'POST',{})).response.status,200);
  const result=await f.waitJob(created.data.id);releaseSecond();
  assert.equal(result.status,'cancelled');assert.equal(result.leads.length,2);assert.equal(result.processed,1);
  assert.equal(result.leads[0].analysis.score,77);assert.equal(result.leads[1].analysis,null);
});




test('新安装默认开启照片分析，已有关闭设置在重启后保留',async t=>{
  const fresh=await fixture(t);assert.equal((await fresh.api('/api/settings')).data.vision,true);
  const existing=await fixture(t,{settings:{vision:false},jobs:[]});assert.equal((await existing.api('/api/settings')).data.vision,false);
});

test('瀑布内已验证的邮箱跳过本轮重复验证，旧邮箱继续验证，未开启官网时跳过社媒采集',async t=>{
  const lead=demoLeads({...sampleInput,limit:1})[0];lead.id='verified-fixture';lead.notes=[];lead.socials=[];lead.analysis=null;
  lead.emails=[{email:'old@fixture.example',status:'未验证',verificationCheckedAt:'2020-01-01T00:00:00.000Z'}];const verified=[];
  const f=await fixture(t,undefined,{searchPlaces:async()=>[structuredClone(lead)],placeDetails:async()=>{},enrich:async(value,config)=>{
    assert.equal(config.requireVerifiedEmails,true);value.emails.push({email:'fresh@fixture.example',status:'已验证',verificationCheckedAt:new Date().toISOString()});
  },collectSocialProfiles:async()=>{throw Error('此任务不应采集社媒');},verifyEmail:async(value)=>{verified.push(value.email);value.status='检查完成';}});
  await f.api('/api/settings','PUT',{googleKey:'fake-google-key'});const created=await f.api('/api/jobs','POST',{...sampleInput,demo:false,crawl:false,enrich:true,verify:true,ai:false});
  const result=await f.waitJob(created.data.id);assert.equal(result.status,'completed');assert.equal(result.warnings,0);assert.deepEqual(verified,['old@fixture.example']);assert.equal(result.leads[0].emails[1].status,'已验证');
});

test('启动端口被占用时给出可读错误并正常退出，无空地址异常',async t=>{
  const f=await fixture(t);const dir=fs.mkdtempSync(path.join(os.tmpdir(),'local-lead-busy-port-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const child=spawn(process.execPath,['server.js'],{cwd:fileURLToPath(new URL('..',import.meta.url)),env:{...process.env,PORT:String(f.server.address().port),DATA_DIR:dir},windowsHide:true});
  let stdout='',stderr='';child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stderr+=chunk);
  const timer=setTimeout(()=>child.kill(),5000);t.after(()=>{clearTimeout(timer);if(child.exitCode===null)child.kill();});
  const [code]=await once(child,'exit');clearTimeout(timer);assert.equal(code,1,stderr);assert.equal(stdout,'');assert.match(stderr,/端口已被占用/);assert.doesNotMatch(stderr,/TypeError|Cannot read|at file/);
});


test('Excel 保留五张表并导出社媒近似值、来源证据和邮箱验证时间及错误',async()=>{
  const job=seededJob();const lead=job.leads[0];lead.waterfall=[];
  lead.socials=[{url:'https://instagram.com/fixture',followers:1200,approximate:true,source:'https://instagram.com/fixture',status:'已读取公开粉丝数',method:'公开页面描述',evidence:'1.2K followers',checkedAt:'2026-12-21T01:02:03.000Z'},{url:'https://facebook.com/fixture',followers:null,status:'公开页面不可读取，粉丝数未知'}];
  lead.emails=[{email:'sales@fixture.example',source:'https://fixture.example/contact',status:'存在 MX，邮箱未确认',verificationSource:'测试验证服务',verificationCode:'mx_only',verificationCheckedAt:'2026-12-21T02:03:04.000Z',verificationError:'第三方验证请求失败',verification:{status:'unknown',pending:true}}];
  const written=await exportWorkbook(job);const book=new ExcelJS.Workbook();await book.xlsx.load(await written.xlsx.writeBuffer());assert.equal(book.worksheets.length,5);
  const main=book.getWorksheet('客户线索');const social=main.getCell('I2').value;
  for(const value of ['粉丝 ~1200','1.2K followers','公开页面描述','已读取公开粉丝数','2026-12-21T01:02:03.000Z','粉丝 未知'])assert.ok(social.includes(value),value);
  const email=main.getCell('H2').value;for(const value of ['sales@fixture.example','测试验证服务','mx_only','2026-12-21T02:03:04.000Z','第三方验证请求失败','异步验证待回查'])assert.ok(email.includes(value),value);
  const log=book.getWorksheet('补全与验证');assert.equal(log.getCell('F2').value,'mx_only');assert.equal(log.getCell('G2').value,'2026-12-21T02:03:04.000Z');assert.equal(log.getCell('H2').value,'第三方验证请求失败');assert.equal(log.getCell('I2').value,'是');
  const notes=book.getWorksheet('使用说明');assert.ok(notes.getCell('B6').value.includes('公开社媒页面'));assert.ok(notes.getCell('B6').value.includes('自定义补全服务'));
});

test('导入准备期间阻止并发导入、创建和重新分析，只保存一个新任务',async t=>{
  let announce;const started=new Promise(resolve=>{announce=resolve;});let release;const gate=new Promise(resolve=>{release=resolve;});
  const original=seededJob();const f=await fixture(t,{settings:{},jobs:[original]},{publicUrl:async value=>{announce();await gate;return new URL(value);}});
  const body={...sampleInput,demo:false,authorizedData:true,crawl:false,enrich:false,verify:false,ai:false,leads:[{name:'Concurrent Import',website:'https://fixture.example'}]};
  const first=f.api('/api/jobs/import','POST',body);
  try {
    await Promise.race([started,new Promise((_,reject)=>setTimeout(()=>reject(Error('导入没有进入准备阶段')),2000))]);
    assert.equal((await f.api('/api/jobs/import','POST',body)).response.status,409);
    assert.equal((await f.api('/api/jobs','POST',sampleInput)).response.status,409);
    assert.equal((await f.api('/api/jobs/'+original.id+'/analyze','POST',{})).response.status,409);
  } finally {release();}
  const accepted=await first;assert.equal(accepted.response.status,202);assert.equal((await f.waitJob(accepted.data.id)).status,'completed');assert.equal(f.getStore().jobs.length,2);
});

test('导入网址验证失败后释放准备锁，后续任务可以正常创建',async t=>{
  const f=await fixture(t,undefined,{publicUrl:async()=>{await Promise.resolve();throw Error('模拟 DNS 失败');}});
  const body={...sampleInput,authorizedData:true,crawl:false,enrich:false,verify:false,ai:false,leads:[{name:'Invalid Import',website:'https://fixture.example'}]};
  const imported=await f.api('/api/jobs/import','POST',body);assert.equal(imported.response.status,400);assert.equal(f.getStore().jobs.length,0);
  const created=await f.api('/api/jobs','POST',sampleInput);assert.equal(created.response.status,201);assert.equal((await f.waitJob(created.data.id)).status,'completed');
});

