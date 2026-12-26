import fs from 'node:fs/promises';
import path from 'node:path';
import {unzipSync, strFromU8} from 'fflate';
import http from 'node:http';
import {once} from 'node:events';
import {request, setNetworkProxy} from '../lib/services.js';

const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
function check(value, message) {if (!value) throw Error(message);}

export async function writeSmokeReport(outputPath, report) {
  await fs.mkdir(path.dirname(outputPath), {recursive: true});
  await fs.writeFile(outputPath, JSON.stringify(report, null, 2), 'utf8');
}

export async function runDesktopSmoke({app, window, service, dataDir, outputPath, download, bridge}) {
  const startedAt = new Date().toISOString();
  async function json(resource, method = 'GET', body) {
    const response = await service.fetch(resource, {method, ...(body === undefined ? {} : {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})});
    const result = await response.json();check(response.ok, `${resource} 返回 ${response.status} ${result.error || ''}`);return result;
  }
  const unauthorized = await fetch(service.baseUrl + '/api/health');
  check(unauthorized.status === 403, '普通本机请求未被拒绝');
  check(Number.isInteger(bridge?.port) && bridge.port > 0, 'Chrome 插件连接服务未启动');
  const bridgeUrl = 'http://127.0.0.1:' + bridge.port;
  const discovery = await fetch(bridgeUrl + '/bridge/info');
  check(discovery.status === 200, '无 Origin 的插件发现请求失败');
  const publicInfo = await discovery.json();
  check(JSON.stringify(Object.keys(publicInfo).sort()) === JSON.stringify(['app', 'paired', 'port', 'version']), '插件发现接口暴露了非公开字段');
  check(publicInfo.app === 'xunke-desktop-bridge' && publicInfo.version === 1 && publicInfo.port === bridge.port && publicInfo.paired === false, '插件公开发现字段无效');
  const noOriginPairing = await fetch(bridgeUrl + '/bridge/pair', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name: 'Untrusted smoke request'})});
  check(noOriginPairing.status === 403, '无 Origin 的插件配对请求未被拒绝');
  const extensionOrigin = 'chrome-extension://' + 'a'.repeat(32);
  const bridgeInfo = await fetch(bridgeUrl + '/bridge/info', {headers: {Origin: extensionOrigin}});
  check(bridgeInfo.ok && (await bridgeInfo.json()).app === 'xunke-desktop-bridge', '插件连接服务发现失败');
  const pairing = await fetch(bridgeUrl + '/bridge/pair', {method: 'POST', headers: {Origin: extensionOrigin, 'Content-Type': 'application/json'}, body: JSON.stringify({name: 'Desktop smoke'})});
  check(pairing.status === 403, '未经桌面批准的插件配对未被拒绝');
  const proxy = http.createServer();
  let tunnelTarget = '';
  proxy.on('connect', (incoming, socket) => {
    tunnelTarget = incoming.url;
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    socket.once('data', () => socket.end('HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 15\r\nConnection: close\r\n\r\nproxy-routed-ok'));
  });
  proxy.listen(0, '127.0.0.1');await once(proxy, 'listening');
  const proxyUrl = 'http://127.0.0.1:' + proxy.address().port;
  let proxyRouted = false, loopbackBypassed = false;
  try {
    setNetworkProxy(proxyUrl);
    const proxied = await request('http://desktop-smoke.invalid/proxy-check', {timeout: 5000});
    proxyRouted = proxied.status === 200 && await proxied.text() === 'proxy-routed-ok' && tunnelTarget === 'desktop-smoke.invalid:80';
    const localHealth = await service.fetch('/api/health');loopbackBypassed = localHealth.ok && (await localHealth.json()).app === 'local-lead-studio';
  } finally {
    setNetworkProxy('');
    await new Promise(resolve => {proxy.close(resolve);proxy.closeAllConnections();});
  }
  check(proxyRouted, 'Electron 运行时没有通过保存的 HTTP 代理转发外部请求');
  check(loopbackBypassed, '开启网络代理后本机服务请求未直连');
  const health = await json('/api/health');check(health.app === 'local-lead-studio', '健康检查响应无效');
  const settings = await json('/api/settings');
  check(settings.googleKey === '' && settings.aiKey === '', '设置响应未隐藏密钥');
  const preferences = window.webContents.getLastWebPreferences();
  check(preferences.contextIsolation === true && preferences.sandbox === true && preferences.nodeIntegration === false, '桌面窗口隔离选项错误');
  const renderer = await window.webContents.executeJavaScript(`(async () => {
    const response = await fetch('/api/health');
    return {title: document.title, form: !!document.querySelector('#market-form'), nodeRequire: typeof window.require, nodeProcess: typeof window.process, healthStatus: response.status, health: await response.json()};
  })()`);
  check(renderer.form && renderer.title.includes('寻客'), '应用界面没有正确加载');
  check(renderer.nodeRequire === 'undefined' && renderer.nodeProcess === 'undefined', '渲染进程暴露了 Node.js');
  check(renderer.healthStatus === 200 && renderer.health.app === health.app, '桌面会话未能访问本机服务');
  const created = await json('/api/jobs', 'POST', {country: 'United Kingdom', region: 'London', category: 'home decor stores', icp: '独立家居零售商', limit: 2, demo: true, crawl: false, enrich: false, verify: false, ai: false});
  let job;
  const deadline = Date.now() + 10000;
  do {job = await json('/api/jobs/' + created.id);if (!['queued', 'running', 'cancelling'].includes(job.status)) break;await pause(40);} while (Date.now() < deadline);
  check(job.status === 'completed' && job.leads.length === 2 && job.processed === 2, '演示任务没有完成');
  const exportUrl = service.baseUrl + '/api/jobs/' + job.id + '/export';
  const workbookPath = outputPath.replace(/\.json$/i, '') + '.xlsx';
  await download(exportUrl, workbookPath);
  const workbookBytes = await fs.readFile(workbookPath);
  const archive = unzipSync(workbookBytes);
  const xml = strFromU8(archive['xl/workbook.xml'] || new Uint8Array());
  const worksheets = Object.keys(archive).filter(name => /^xl\/worksheets\/sheet\d+\.xml$/.test(name));
  check(worksheets.length === 5 && xml.includes('客户线索') && xml.includes('使用说明'), '导出工作簿结构无效');
  const firstSheet = strFromU8(archive['xl/worksheets/sheet1.xml'] || new Uint8Array());
  check(firstSheet.includes('Harbor Living') && firstSheet.includes('Northline Interiors'), '导出缺少演示线索');
  const stored = JSON.parse(await fs.readFile(path.join(dataDir, 'store.json'), 'utf8'));
  check(stored.jobs.some(item => item.id === job.id && item.status === 'completed'), '任务未写入本机数据文件');
  return {
    ok: true, startedAt, finishedAt: new Date().toISOString(), packaged: app.isPackaged,
    app: {name: app.getName(), version: app.getVersion()}, runtime: {electron: process.versions.electron, node: process.versions.node, chrome: process.versions.chrome},
    userData: app.getPath('userData'), dataDir, bridgePort: bridge?.port, workbookPath, workbookBytes: workbookBytes.length,
    checks: {bridgeDiscovery: true, bridgePublicDiscoveryLimited: true, pairingRejectsMissingOrigin: true, pairingRequiresConsent: true, proxyRoutesExternalFetch: true, proxyBypassesLoopback: true, health: true, settingsKeysHidden: true, unauthorizedLocalRequestRejected: true, rendererSessionAuthenticated: true, rendererNodeUnavailable: true, contextIsolation: true, sandbox: true, demoCompleted: true, nativeDownload: true, workbookFiveSheets: true, workbookData: true, localPersistence: true},
    renderer: {title: renderer.title, form: renderer.form}, demo: {id: job.id, leads: job.leads.length, status: job.status},
  };
}
