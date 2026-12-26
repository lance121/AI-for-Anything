import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes, timingSafeEqual} from 'node:crypto';

const extensionOrigin = /^chrome-extension:\/\/([a-p]{32})$/;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const equals = (a, b) => typeof a === 'string' && typeof b === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const errorResponse = (status, error) => Object.assign(Error(error), {status});
async function readJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) throw errorResponse(415, '请发送 JSON 数据');
  const chunks = [];let size = 0;
  for await (const chunk of request) {size += chunk.length;if (size > 5 * 1024 * 1024) throw errorResponse(413, '插件数据超过 5 MB');chunks.push(chunk);}
  let result;
  try {result = JSON.parse(Buffer.concat(chunks).toString('utf8'));} catch {throw errorResponse(400, '插件请求不是有效 JSON');}
  if (!object(result)) throw errorResponse(400, '插件请求须为 JSON 对象');
  return result;
}
export async function startExtensionBridge({userDataDir, importPayload, approvePair, onImported, port} = {}) {
  if (!userDataDir || typeof importPayload !== 'function' || typeof approvePair !== 'function') throw Error('插件连接服务配置不完整');
  const file = path.join(userDataDir, 'extension-pairings.json');
  await fs.mkdir(userDataDir, {recursive:true});
  let pairings = {};
  try {const parsed = JSON.parse(await fs.readFile(file, 'utf8'));if (object(parsed)) pairings = parsed;} catch(error) {if(error.code !== 'ENOENT') throw Error('插件配对文件无法读取，请备份并检查 extension-pairings.json');}
  let pairing = false, closing, boundPort, imports = 0;
  const server = http.createServer(async (request, response) => {
    const origin = request.headers.origin || '';
    const match = origin.match(extensionOrigin);
    const extensionId = match?.[1];
    const host = request.headers.host || '';
    const send = (status, body) => {if(response.writableEnded)return;response.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(extensionId?{'Access-Control-Allow-Origin':origin,'Vary':'Origin'}:{})});response.end(JSON.stringify(body));};
    try {
      if (!/^127\.0\.0\.1:\d+$/.test(host)) throw errorResponse(403, '插件服务仅允许本机访问');
      const url = new URL(request.url, 'http://' + host);
      // Chromium omits Origin on extension GET discovery. This endpoint reveals no user data.
      if (!origin && request.method === 'GET' && url.pathname === '/bridge/info') {send(200,{app:'xunke-desktop-bridge',version:1,port:boundPort,paired:false});return;}
      if (!extensionId) throw errorResponse(403, '仅允许 Chrome 采集插件访问');
      if (request.method === 'OPTIONS') {response.writeHead(204,{'Access-Control-Allow-Origin':origin,'Vary':'Origin','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type,Authorization','Access-Control-Max-Age':'300'});response.end();return;}
      if (request.method === 'GET' && url.pathname === '/bridge/info') {send(200,{app:'xunke-desktop-bridge',version:1,port:boundPort,paired:!!pairings[extensionId]});return;}
      if (request.method === 'POST' && url.pathname === '/bridge/pair') {
        if (pairing) throw errorResponse(409,'已有插件配对等待确认，请先处理桌面提示');
        pairing = true;
        try {
          const body = await readJson(request);
          const name = typeof body.name === 'string' ? body.name.replace(/[\r\n]/g,' ').slice(0,100) : 'Chrome 采集插件';
          const allowed = await approvePair({extensionId,name});
          if (!allowed) throw errorResponse(403,'桌面软件未批准插件配对');
          const token = randomBytes(32).toString('hex');
          pairings[extensionId] = {token,name,pairedAt:new Date().toISOString()};
          const temp = file + '.tmp';await fs.writeFile(temp,JSON.stringify(pairings,null,2),{mode:0o600});await fs.rename(temp,file);
          send(200,{app:'xunke-desktop-bridge',token,port:boundPort});
        } finally {pairing=false;}
        return;
      }
      if (request.method === 'POST' && url.pathname === '/bridge/import') {
        const token = String(request.headers.authorization || '').replace(/^Bearer /,'');
        if (!equals(token,pairings[extensionId]?.token)) throw errorResponse(401,'插件尚未配对，或配对已失效');
        if (imports) throw errorResponse(409,'已有一批插件数据正在传入，请稍后重试');
        imports++;
        try {
          const payload = await readJson(request);
          if(payload.source !== 'chrome' || payload.ownerAuthorized !== true) throw errorResponse(400,'插件数据来源格式无效');
          const result = await importPayload(payload);
          if(!result || !Number.isInteger(result.status) || result.status < 200 || result.status >= 300) {const status=Number.isInteger(result?.status)&&result.status>=400&&result.status<=599?result.status:502;send(status,{error:result?.data?.error || '桌面导入失败'});return;}
          if(typeof result.data?.id !== 'string' || !result.data.id) throw errorResponse(502,'桌面导入响应缺少任务编号');
          const jobId = result.data.id;
          send(202,{jobId,count:result.data.leads?.length || payload.leads?.length || 0,message:'已发送到寻客桌面工作台'});
          try {await onImported?.(jobId);} catch { /* Data is already saved. Window focus may be retried by the user. */ }
        } finally {imports--;}
        return;
      }
      send(404,{error:'插件接口不存在'});
    } catch(error) {send(error.status || 500,{error: error.status ? error.message : '插件连接服务暂时无法处理请求'});}
  });
  server.requestTimeout=20000;server.headersTimeout=10000;
  const candidates = port === undefined ? Array.from({length:10},(_,i)=>3211+i) : [port];
  let lastError;
  for(const candidate of candidates) {
    try {await new Promise((resolve,reject)=>{const failed=error=>{server.removeListener('listening',ready);reject(error);};const ready=()=>{server.removeListener('error',failed);resolve();};server.once('error',failed);server.once('listening',ready);server.listen(candidate,'127.0.0.1');});boundPort=server.address().port;lastError=undefined;break;}
    catch(error){lastError=error;if(error.code!=='EADDRINUSE')break;}
  }
  if(lastError)throw Error('插件连接端口 3211–3220 均不可用，请关闭占用端口的程序后重试');
  return {port:boundPort,server,close(){if(closing)return closing;closing=new Promise(resolve=>{const timer=setTimeout(()=>{server.closeAllConnections();resolve();},1500);server.close(()=>{clearTimeout(timer);resolve();});server.closeIdleConnections();});return closing;}};
}
