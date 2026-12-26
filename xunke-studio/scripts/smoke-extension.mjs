import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';

// Runs the real MV3 popup and service worker in an isolated Chromium runtime.
// It uses only loopback HTTP and sample records. It never visits Google Maps.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xunke-extension-smoke-'));
const outputIndex = process.argv.indexOf('--output');
const output = outputIndex >= 0 ? path.resolve(process.argv[outputIndex + 1] || '') : path.join(directory, 'extension-smoke.json');
const scriptPath = path.join(directory, 'main.cjs');
const resultPath = path.join(directory, 'result.json');
const extensionDirectory = path.join(root, 'chrome-extension');
const script = String.raw`
const {app, BrowserWindow, session} = require('electron');
const fs = require('node:fs/promises');
app.setPath('userData', __PROFILE__);
let bridge, window, service;
const requests = [], imported = [], diagnostics = {};
const output = __RESULT__;
let finished = false;
async function finish(report, code) {
  if (finished) return;
  finished = true;
  clearTimeout(timeout);
  await fs.writeFile(output, JSON.stringify({...report, diagnostics, requests}, null, 2));
  await bridge?.close();
  await service?.close();
  window?.destroy();
  app.exit(code);
}
const timeout = setTimeout(() => void finish({ok:false, error:'Extension runtime check timed out'}, 1), 35000);
app.whenReady().then(async () => {
  const {startExtensionBridge} = await import(__BRIDGE__);
  const {startLocalService} = await import(__SERVICE__);
  service = await startLocalService(__DATA__);
  bridge = await startExtensionBridge({userDataDir:__BRIDGE_PROFILE__, approvePair:async()=>true,
    importPayload:async payload=>{imported.push(payload);const response=await service.fetch('/api/jobs/browser',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});return {status:response.status,data:await response.json()};}});
  bridge.server.on('request', request => requests.push({path:request.url, method:request.method, origin:request.headers.origin || null}));
  diagnostics.bridgePort=bridge.port;diagnostics.discovery=await (await fetch('http://127.0.0.1:'+bridge.port+'/bridge/info')).json();
  const extension = await session.defaultSession.extensions.loadExtension(__EXTENSION__);
  diagnostics.extensionId=extension.id;
  window = new BrowserWindow({show:false,webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false}});
  await window.loadURL('chrome-extension://' + extension.id + '/popup.html');
  const pairing = await window.webContents.executeJavaScript('chrome.runtime.sendMessage(' + JSON.stringify({type:'XUNKE_PAIR',port:bridge.port}) + ')');
  if (!pairing?.ok) throw Error('MV3 pairing failed: ' + (pairing?.error || 'No response'));
  const result = await window.webContents.executeJavaScript(String.raw
evalCodeStart(async () => {
  const {bridgePort,bridgeToken} = await chrome.storage.local.get(['bridgePort','bridgeToken']);
  const response = await chrome.runtime.sendMessage({type:'XUNKE_BRIDGE',url:'http://127.0.0.1:' + bridgePort + '/bridge/import',token:bridgeToken,
    payload:{source:'chrome',ownerAuthorized:true,crawl:false,enrich:false,verify:false,ai:false,market:{country:'United Kingdom',region:'London',category:'home decor'},leads:[{name:'Chromium sample store',mapsUrl:'https://www.google.com/maps/place/Chromium+sample+store/',rating:4.5,reviewCount:1,reviews:[{text:'Sample restocking feedback',rating:3}],photos:[{url:'https://lh3.googleusercontent.com/xunke-sample-photo=w600',alt:'Sample store photo URL'}]}]}});
  return {hasToken:!!bridgeToken,port:bridgePort,response};
})()evalCodeEnd);
  if (!result.hasToken || !result.response?.ok || typeof result.response?.data?.jobId !== 'string' || imported.length !== 1) throw Error('MV3 import did not reach the paired local bridge');
  let job;
  for(let attempt=0;attempt<100;attempt++){job=await (await service.fetch('/api/jobs/'+result.response.data.jobId)).json();if(job.status==='completed')break;await new Promise(resolve=>setTimeout(resolve,20));}
  if(job.status!=='completed'||job.input.browserImported!==true||job.leads[0]?.photos?.length!==1||job.leads[0]?.reviews?.[0]?.text!=='Sample restocking feedback')throw Error('Real desktop import did not preserve browser review/photo evidence');
  const persisted=JSON.parse(await fs.readFile(__STORE__,'utf8'));
  if(!persisted.jobs.some(value=>value.id===job.id&&value.leads[0]?.photos?.length===1))throw Error('Real desktop import was not persisted');
  const unapproved = await fetch('http://127.0.0.1:' + bridge.port + '/bridge/pair', {method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  if (unapproved.status !== 403) throw Error('Non-extension pairing request was accepted');
  await unapproved.text();
  await finish({ok:true,finishedAt:new Date().toISOString(),runtime:{electron:process.versions.electron,chrome:process.versions.chrome,node:process.versions.node},extensionId:extension.id,
    checks:{realMv3Popup:true,realServiceWorker:true,pairing:true,extensionTokenStored:true,authorizedImport:true,realDesktopImport:true,reviewAndPhotoEvidence:true,localPersistence:true,nonExtensionPairingRejected:true},
    importedCount:imported[0].leads.length,jobId:result.response.data.jobId}, 0);
}).catch(error => void finish({ok:false,error:error.stack}, 1));
`.replace('evalCodeStart', '`').replace('evalCodeEnd', '`')
  .replace('__PROFILE__', JSON.stringify(path.join(directory, 'profile')))
  .replace('__RESULT__', JSON.stringify(resultPath))
  .replace('__BRIDGE__', JSON.stringify(pathToFileURL(path.join(root, 'desktop/extension-bridge.js')).href))
  .replace('__SERVICE__', JSON.stringify(pathToFileURL(path.join(root, 'desktop/local-service.js')).href))
  .replace('__DATA__', JSON.stringify(path.join(directory, 'desktop-data')))
  .replace('__STORE__', JSON.stringify(path.join(directory, 'desktop-data', 'store.json')))
  .replace('__BRIDGE_PROFILE__', JSON.stringify(path.join(directory, 'bridge')))
  .replace('__EXTENSION__', JSON.stringify(extensionDirectory));
await fs.mkdir(path.join(directory, 'profile'), {recursive: true});
await fs.mkdir(path.dirname(output), {recursive: true});
await fs.writeFile(scriptPath, script, 'utf8');
const env = {...process.env};delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(require('electron'), [scriptPath, '--disable-gpu'], {cwd: root, windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe']});
let logs = '';
child.stdout.on('data', chunk => {logs += chunk;});
child.stderr.on('data', chunk => {logs += chunk;});
const exitCode = await new Promise((resolve, reject) => {child.once('exit', resolve);child.once('error', reject);});
let report;
try {report = JSON.parse(await fs.readFile(resultPath, 'utf8'));} catch {report = {ok: false, error: 'Chromium runtime exited without a report'};}
report = {...report, exitCode, reportPath: output, testProfile: directory, ...(logs.trim() ? {logs: logs.trim()} : {})};
await fs.writeFile(output, JSON.stringify(report, null, 2), 'utf8');
console.log(JSON.stringify(report, null, 2));
if (exitCode !== 0 || !report.ok) process.exitCode = 1;
