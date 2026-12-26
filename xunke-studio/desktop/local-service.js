import http from 'node:http';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
import {createApp} from '../server.js';

const activeStatuses = new Set(['queued', 'running', 'cancelling']);
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

export function activeJobs(instance) {
  return instance.getStore().jobs.filter(job => activeStatuses.has(job.status));
}

export function desktopArguments(argv) {
  const result = {smoke: argv.includes('--smoke-test'), recordingPortrait: argv.includes('--recording-portrait'), recordingFrameDir: '', smokeOutput: '', userDataDir: ''};
  for (const [flag, key] of [['--smoke-output', 'smokeOutput'], ['--user-data-dir', 'userDataDir'], ['--recording-frame-dir', 'recordingFrameDir']]) {
    const index = argv.findIndex(value => value === flag || value.startsWith(`${flag}=`));
    if (index < 0) continue;
    const value = argv[index].startsWith(`${flag}=`) ? argv[index].slice(flag.length + 1) : argv[index + 1];
    if (!value || value.startsWith('--') || !path.isAbsolute(value)) throw Error(`${flag} 需要绝对路径`);
    result[key] = path.resolve(value);
  }
  return result;
}

export function localNavigation(value, origin) {
  try {const url = new URL(value);return url.protocol === 'http:' && url.origin === origin && !url.username && !url.password;} catch {return false;}
}

export function externalNavigation(value) {
  try {const url = new URL(value);return ['https:', 'http:', 'mailto:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';} catch {return '';}
}

export function downloadName(value) {
  const filename = path.win32.basename(String(value || 'download')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').slice(0, 180);
  return !filename || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(filename) ? `download-${filename || 'file'}` : filename;
}

export async function startLocalService(dataDir, options = {}) {
  const instance = (options.appFactory || createApp)(dataDir);
  const token = randomBytes(32).toString('hex');
  const server = http.createServer((request, response) => {
    if (request.headers['x-local-desktop-token'] !== token) {
      response.writeHead(403, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
      response.end(JSON.stringify({error: '此接口仅供寻客桌面窗口访问'}));
      return;
    }
    instance.app(request, response);
  });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {server.removeListener('error', reject);resolve();});
    });
  } catch (error) {instance.shutdown();throw error;}
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  let closing;
  return {
    instance, server, baseUrl, token,
    activeJobs: () => activeJobs(instance),
    async fetch(resource, options = {}) {
      const url = new URL(resource, baseUrl);
      if (!localNavigation(url.href, baseUrl)) throw Error('桌面内部请求必须使用本机服务地址');
      return fetch(url, {...options, redirect: 'error', headers: {...options.headers, 'X-Local-Desktop-Token': token}});
    },
    close() {
      if (closing) return closing;
      closing = (async () => {
        instance.shutdown();
        const deadline = Date.now() + 3500;
        while (activeJobs(instance).length && Date.now() < deadline) await pause(30);
        await new Promise(resolve => {
          const timer = setTimeout(() => {server.closeAllConnections();resolve();}, 2000);
          server.close(() => {clearTimeout(timer);resolve();});
          server.closeIdleConnections();
        });
      })();
      return closing;
    },
  };
}
