import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {once} from 'node:events';
import ExcelJS from 'exceljs';
import {createApp} from '../server.js';

async function fixture(t, overrides={}) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'local-lead-import-'));
  const app=createApp(dir,overrides);const server=app.app.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{app.shutdown();await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:50});});
  const base=`http://127.0.0.1:${server.address().port}`;
  async function api(route,method='GET',body){const res=await fetch(base+route,{method,headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const raw=await res.text();let data;try{data=JSON.parse(raw);}catch{data={error:raw};}return {res,data};}
  async function wait(id){for(let i=0;i<200;i++){const {data}=await api(`/api/jobs/${id}`);if(!['queued','running','cancelling'].includes(data.status))return data;await new Promise(r=>setTimeout(r,10));}throw Error('timeout');}
  return {app,api,wait,dir,base};
}
const payload=(extra={})=>({authorizedData:true,market:{country:'UK',region:'London',category:'home decor'},crawl:false,enrich:false,verify:false,ai:false,leads:[{name:'Owner Store',address:'High Street',website:'',phone:'+44123',mapsUrl:'https://www.google.com/maps/place/Owner+Store',email:'sales@example.com',whatsapp:['https://wa.me/44123','https://evil.test/44123'],socials:[{url:'https://instagram.com/owner',followers:321},{url:'javascript:alert(1)',followers:999}],reviews:[{text:'Owner supplied review',source:'Provided sheet'}],source:'Owner CRM'}],...extra});

test('authorized import skips Google search and Place Details and runs locally without Google key',async t=>{
  const events=[];const overrides={searchPlaces:async()=>{events.push('Google search');throw Error('must not call');},placeDetails:async()=>{events.push('Google details');throw Error('must not call');}};
  const f=await fixture(t,overrides);const created=await f.api('/api/jobs/import','POST',payload());assert.equal(created.res.status,202);assert.equal(created.data.input.imported,true);assert.equal(created.data.input.authorizedData,true);assert.equal(created.data.input.googleWrittenLicense,undefined);
  const result=await f.wait(created.data.id);assert.equal(result.status,'completed');assert.equal(result.leads.length,1);assert.equal(events.length,0);
  const lead=result.leads[0];assert.equal(lead.name,'Owner Store');assert.equal(lead.emails[0].email,'sales@example.com');assert.equal(lead.emails[0].source,'用户提供来源：Owner CRM');assert.deepEqual(lead.whatsapp,['https://wa.me/44123']);assert.equal(lead.socials.length,1);assert.equal(lead.socials[0].followers,321);assert.equal(lead.reviews[0].text,'Owner supplied review');assert.equal(lead.reviews[0].source,'用户提供来源：Owner CRM');assert.ok(lead.notes[0].includes('未通过 Google Places'));
  const exported=await fetch(`${f.base}/api/jobs/${result.id}/export`);assert.equal(exported.status,200);const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(Buffer.from(await exported.arrayBuffer()));const sheet=workbook.getWorksheet('评论与痛点');assert.equal(sheet.getCell('B2').value,'用户提供评论');assert.equal(sheet.getCell('I2').value,'用户提供来源：Owner CRM');assert.ok(workbook.getWorksheet('使用说明').getCell('B3').value.includes('用户导入授权数据'));
});

test('import requires explicit owner authorization while Google tasks run with configured API credentials',async t=>{
  const f=await fixture(t,{searchPlaces:async()=>[]});let result=await f.api('/api/jobs/import','POST',{...payload(),authorizedData:false});assert.equal(result.res.status,400);assert.match(result.data.error,/获授权/);
  await f.api('/api/settings','PUT',{googleKey:'test-google-key'});
  result=await f.api('/api/jobs','POST',{country:'UK',region:'London',category:'retail',limit:1,ai:false});assert.equal(result.res.status,201,JSON.stringify(result.data));assert.equal(result.data.input.googleWrittenLicense,undefined);
  const job=await f.wait(result.data.id);assert.equal(job.status,'completed');
});

test('import strictly validates market, rows and URL fields',async t=>{
  const f=await fixture(t);
  for(const body of [{...payload(),market:{country:'',region:'London',category:'home'}},{...payload(),leads:[]},{...payload(),leads:Array.from({length:61},()=>({name:'x'}))},{...payload(),leads:[{name:'',website:''}]},{...payload(),leads:[{name:'x',mapsUrl:'https://evil.example/maps'}]},{...payload(),leads:[{name:'x',website:'http://127.0.0.1'}]}]){
    const result=await f.api('/api/jobs/import','POST',body);assert.equal(result.res.status,400,JSON.stringify(body));assert.equal(typeof result.data.error,'string');
  }
  const invalidSocial=await f.api('/api/jobs/import','POST',{...payload(),leads:[{name:'x',email:'not-an-email',whatsapp:'javascript:alert(1)',social:'https://instagram.com.evil.test/a',source:'x'.repeat(1000)}]});
  assert.equal(invalidSocial.res.status,202);const job=await f.wait(invalidSocial.data.id);assert.equal(job.leads[0].emails.length,0);assert.equal(job.leads[0].whatsapp.length,0);assert.equal(job.leads[0].socials.length,0);assert.ok(job.leads[0].sources[0].length<=300);
});


test('JSON import accepts expanded CSV payloads above 2 MB and keeps normalized fields bounded',async t=>{
  const f=await fixture(t);const longReview='x'.repeat(40000);
  const body=payload({leads:Array.from({length:60},(_,i)=>({name:'Store '+i,review:longReview,source:'CRM'}))});
  assert.ok(Buffer.byteLength(JSON.stringify(body))>2*1024*1024);
  const result=await f.api('/api/jobs/import','POST',body);assert.equal(result.res.status,202,JSON.stringify(result.data));const job=await f.wait(result.data.id);assert.equal(job.status,'completed');assert.equal(job.leads.length,60);assert.ok(job.leads.every(l=>l.reviews[0].text.length===4000));
});

test('JSON import rejects payloads larger than the 5 MB transport bound',async t=>{
  const f=await fixture(t);const body=payload({leads:[{name:'Store',review:'x'.repeat(5*1024*1024)}]});
  const result=await f.api('/api/jobs/import','POST',body);assert.equal(result.res.status,413);assert.equal(typeof result.data.error,'string');
});
