import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  activeJobs, desktopArguments, downloadName, externalNavigation,
  localNavigation, startLocalService,
} from '../desktop/local-service.js';
import {startFrameCapture} from '../desktop/frame-capture.js';

async function temporaryDirectory(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'xunke-desktop-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  return directory;
}

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await predicate();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail('Desktop service did not reach the expected state');
}

test('desktop arguments accept absolute paths and reject ambiguous values', () => {
  const profile = path.resolve('temporary-profile'), output = path.resolve('smoke-result.json'), frameDir = path.resolve('recording-frames');
  assert.deepEqual(desktopArguments(['electron', '.', '--smoke-test', '--recording-portrait', '--user-data-dir', profile, `--smoke-output=${output}`, '--recording-frame-dir', frameDir]), {smoke: true, recordingPortrait: true, recordingFrameDir: frameDir, smokeOutput: output, userDataDir: profile});
  assert.equal(desktopArguments([`--recording-frame-dir=${frameDir}`]).recordingFrameDir, frameDir);
  assert.deepEqual(desktopArguments([]), {smoke: false, recordingPortrait: false, recordingFrameDir: '', smokeOutput: '', userDataDir: ''});
  assert.throws(() => desktopArguments(['--user-data-dir', 'relative/profile']), /绝对路径/);
  assert.throws(() => desktopArguments(['--smoke-output']), /绝对路径/);
  assert.throws(() => desktopArguments(['--user-data-dir', '--smoke-test']), /绝对路径/);
  assert.throws(() => desktopArguments(['--recording-frame-dir', 'relative/frames']), /绝对路径/);
  assert.throws(() => desktopArguments(['--recording-frame-dir']), /绝对路径/);
});

test('recording frame capture saves main-window PNGs sequentially and tolerates transient errors', async t => {
  const directory = await temporaryDirectory(t);
  await writeFile(path.join(directory, 'frame-000005.png'), Buffer.from('prior'));
  let calls = 0;
  const errors = [];
  const browserWindow = {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      async capturePage() {
        calls++;
        if (calls === 1) throw Error('temporary capture error');
        return {toPNG: () => Buffer.from('main window frame')};
      },
    },
  };
  const stop = await startFrameCapture(browserWindow, directory, {fps: 60, onError: error => errors.push(error.message)});
  try {await waitFor(() => calls >= 2);} finally {await stop();}
  const names = (await readdir(directory)).sort();
  assert.deepEqual(names, ['frame-000005.png', 'frame-000006.png']);
  assert.deepEqual(errors, ['temporary capture error']);
});

test('desktop local navigation stays within its exact service origin', () => {
  const origin = 'http://127.0.0.1:32190';
  for (const value of [`${origin}/`, `${origin}/api/jobs?download=1`, `${origin}/#section`]) assert.equal(localNavigation(value, origin), true, value);
  for (const value of ['http://localhost:32190/', 'http://127.0.0.1:32191/', 'https://127.0.0.1:32190/', 'http://127.0.0.1.attacker.example:32190/', 'file:///C:/Windows/System32/', 'javascript:alert(1)', 'data:text/html,hello', 'http://user:pass@127.0.0.1:32190/', 'invalid']) assert.equal(localNavigation(value, origin), false, value);
});

test('desktop external navigation limits operating-system handoff to web links and email', () => {
  assert.equal(externalNavigation('https://store.example/contact'), 'https://store.example/contact');
  assert.equal(externalNavigation('mailto:sales@store.example'), 'mailto:sales@store.example');
  for (const value of ['file:///C:/Windows/System32/cmd.exe', 'javascript:alert(1)', 'data:text/html,hello', 'powershell:command', 'ms-settings:privacy', 'https://user:pass@store.example/', 'not a URL']) assert.equal(externalNavigation(value), '', value);
});

test('desktop downloads strip path traversal, invalid Windows characters and device names', () => {
  assert.equal(downloadName('..\\..\\contacts.xlsx'), 'contacts.xlsx');
  assert.equal(downloadName('../../contacts.xlsx'), 'contacts.xlsx');
  assert.equal(downloadName('contacts:2026?*.xlsx'), 'contacts_2026__.xlsx');
  assert.equal(downloadName('CON.xlsx'), 'download-CON.xlsx');
  assert.equal(downloadName('lpt1'), 'download-lpt1');
  assert.equal(downloadName('contacts.xlsx. '), 'contacts.xlsx');
  assert.equal(downloadName(''), 'download');
  assert.ok(downloadName('a'.repeat(300)).length <= 180);
});

test('desktop active-job detection includes queued work and pending cancellation only', () => {
  const jobs = ['queued', 'running', 'cancelling', 'completed', 'failed', 'cancelled', 'interrupted'].map((status, index) => ({id: index, status}));
  assert.deepEqual(activeJobs({getStore: () => ({jobs})}).map(job => job.status), ['queued', 'running', 'cancelling']);
});

test('desktop service uses an ephemeral loopback port and rejects missing or incorrect access tokens', async t => {
  const dataDir = await temporaryDirectory(t);
  const service = await startLocalService(dataDir);
  t.after(() => service.close());
  const address = service.server.address();
  assert.equal(address.address, '127.0.0.1');
  assert.ok(address.port > 0);
  assert.equal(new URL(service.baseUrl).port, String(address.port));
  assert.match(service.token, /^[a-f0-9]{64}$/);
  const denied = await fetch(`${service.baseUrl}/api/settings`);
  assert.equal(denied.status, 403);
  assert.match((await denied.json()).error, /桌面窗口/);
  const wrong = await fetch(`${service.baseUrl}/api/health`, {headers: {'X-Local-Desktop-Token': 'wrong'}});
  assert.equal(wrong.status, 403);
  await wrong.text();
  await assert.rejects(service.fetch('https://external.example/api/health'), /本机服务地址/);
  await assert.rejects(service.fetch('//external.example/api/health'), /本机服务地址/);
  await assert.rejects(service.fetch('http://user:pass@127.0.0.1:' + address.port + '/api/health'), /本机服务地址/);
  const accepted = await service.fetch('/api/health');
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).app, 'local-lead-studio');
  await service.close();
  assert.equal(service.server.listening, false);
});

test('desktop service persists a local demo task and supports repeated close without orphaned listeners', async t => {
  const dataDir = await temporaryDirectory(t);
  const service = await startLocalService(dataDir);
  t.after(() => service.close());
  const response = await service.fetch('/api/jobs', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({country: 'United Kingdom', region: 'London', category: 'home decor', limit: 1, demo: true})});
  assert.equal(response.status, 201);
  const submitted = await response.json();
  const complete = await waitFor(async () => {
    const job = await (await service.fetch(`/api/jobs/${submitted.id}`)).json();
    return job.status === 'completed' && job;
  });
  assert.equal(complete.leads.length, 1);
  assert.match(complete.leads[0].name, /演示/);
  await Promise.all([service.close(), service.close()]);
  assert.equal(service.server.listening, false);
  const stored = JSON.parse(await readFile(path.join(dataDir, 'store.json'), 'utf8'));
  assert.equal(stored.jobs[0].id, submitted.id);
  assert.equal(stored.jobs[0].leads.length, 1);
});

test('desktop service shutdown waits for active work to record its cancellation', async t => {
  const dataDir = await temporaryDirectory(t);
  const jobs = [{id: 'running-job', status: 'running'}];
  let shutdownCalls = 0;
  const service = await startLocalService(dataDir, {appFactory: () => ({
    app: (_request, response) => {response.writeHead(200);response.end('ok');},
    getStore: () => ({jobs: structuredClone(jobs)}),
    shutdown: () => {shutdownCalls++;setTimeout(() => {jobs[0].status = 'cancelled';}, 40);},
  })});
  t.after(() => service.close());
  assert.equal(service.activeJobs().length, 1);
  await Promise.all([service.close(), service.close()]);
  assert.equal(shutdownCalls, 1);
  assert.equal(jobs[0].status, 'cancelled');
  assert.deepEqual(service.activeJobs(), []);
  assert.equal(service.server.listening, false);
});
