import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {startExtensionBridge} from '../desktop/extension-bridge.js';

const extensionA = 'a'.repeat(32), extensionB = 'b'.repeat(32);
const origin = id => `chrome-extension://${id}`;
const payload = {source: 'chrome', ownerAuthorized: true, market: {country: 'United Kingdom', region: 'London', category: 'home decor'}, leads: [{name: 'Store'}]};
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function launch(t, overrides = {}) {
  const userDataDir = await mkdtemp(path.join(os.tmpdir(), 'xunke-bridge-'));
  t.after(() => rm(userDataDir, {recursive: true, force: true}));
  const imported = [], focused = [], approvals = [];
  const bridge = await startExtensionBridge({userDataDir, port: 0,
    importPayload: async value => {imported.push(value);return {status: 202, data: {id: 'imported-job', leads: value.leads}};},
    approvePair: async value => {approvals.push(value);return true;},
    onImported: async id => focused.push(id), ...overrides,
  });
  t.after(() => bridge.close());
  const baseUrl = `http://127.0.0.1:${bridge.port}`;
  async function call(resource, {method = 'GET', extensionId = extensionA, token, body, raw, headers = {}} = {}) {
    const response = await fetch(baseUrl + resource, {method, headers: {...(extensionId === null ? {} : {Origin: origin(extensionId)}), ...(body !== undefined || raw !== undefined ? {'Content-Type': 'application/json'} : {}), ...(token ? {Authorization: `Bearer ${token}`} : {}), ...headers}, ...(body === undefined && raw === undefined ? {} : {body: raw === undefined ? JSON.stringify(body) : raw})});
    const text = await response.text();
    return {status: response.status, headers: response.headers, data: text ? JSON.parse(text) : null};
  }
  async function pair(extensionId = extensionA) {
    const result = await call('/bridge/pair', {method: 'POST', extensionId, body: {name: 'Test Chrome collector'}});
    assert.equal(result.status, 200);
    assert.match(result.data.token, /^[a-f0-9]{64}$/);
    return result.data.token;
  }
  return {bridge, baseUrl, userDataDir, call, pair, imported, focused, approvals};
}

test('extension bridge binds loopback and limits public discovery to non-sensitive app information', async t => {
  const h = await launch(t);
  assert.equal(h.bridge.server.address().address, '127.0.0.1');
  const info = await h.call('/bridge/info');
  assert.equal(info.status, 200);
  assert.deepEqual(info.data, {app: 'xunke-desktop-bridge', version: 1, port: h.bridge.port, paired: false});
  assert.equal(info.headers.get('Access-Control-Allow-Origin'), origin(extensionA));
  const publicInfo = await h.call('/bridge/info', {extensionId:null});
  assert.equal(publicInfo.status,200);
  assert.deepEqual(publicInfo.data,{app:'xunke-desktop-bridge',version:1,port:h.bridge.port,paired:false});
  assert.equal(publicInfo.headers.get('Access-Control-Allow-Origin'),null);
  assert.equal((await h.call('/bridge/pair',{method:'POST',extensionId:null,body:{name:'No origin'}})).status,403);
  for (const extensionId of ['short', 'z'.repeat(32), `${extensionA}.attacker.example`]) {
    const result = await h.call('/bridge/info', {extensionId});
    assert.equal(result.status, 403);
    assert.equal(result.headers.get('Access-Control-Allow-Origin'), null);
  }
  const website = await h.call('/bridge/info', {extensionId: null, headers: {Origin: 'https://attacker.example'}});
  assert.equal(website.status, 403);
  assert.equal(website.headers.get('Access-Control-Allow-Origin'), null);
});

test('extension bridge CORS preflight returns only the requesting valid extension origin', async t => {
  const h = await launch(t);
  const result = await h.call('/bridge/import', {method: 'OPTIONS'});
  assert.equal(result.status, 204);
  assert.equal(result.headers.get('Access-Control-Allow-Origin'), origin(extensionA));
  assert.match(result.headers.get('Access-Control-Allow-Headers'), /Authorization/);
  assert.notEqual(result.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal((await h.call('/bridge/import', {method: 'OPTIONS', extensionId: null})).status, 403);
});

test('extension bridge pairing requires native approval and persists the extension-specific token', async t => {
  const h = await launch(t);
  const token = await h.pair();
  assert.deepEqual(h.approvals, [{extensionId: extensionA, name: 'Test Chrome collector'}]);
  const saved = JSON.parse(await readFile(path.join(h.userDataDir, 'extension-pairings.json'), 'utf8'));
  assert.equal(saved[extensionA].token, token);
  assert.match(saved[extensionA].pairedAt, /^\d{4}-/);
  assert.equal((await h.call('/bridge/info')).data.paired, true);
  assert.equal((await h.call('/bridge/info', {extensionId: extensionB})).data.paired, false);
});

test('extension bridge denied pairing creates no usable authorization', async t => {
  const h = await launch(t, {approvePair: async () => false});
  const response = await h.call('/bridge/pair', {method: 'POST', body: {name: 'Denied collector'}});
  assert.equal(response.status, 403);
  assert.equal(response.data.token, undefined);
  assert.equal((await h.call('/bridge/import', {method: 'POST', token: 'fake-token', body: payload})).status, 401);
  assert.deepEqual(h.imported, []);
});

test('extension bridge token is bound to its paired origin and forwards valid Chrome import without exposing desktop credentials', async t => {
  const h = await launch(t);
  const token = await h.pair();
  for (const options of [{}, {token: 'wrong'}, {token, extensionId: extensionB}]) assert.equal((await h.call('/bridge/import', {method: 'POST', body: payload, ...options})).status, 401);
  const result = await h.call('/bridge/import', {method: 'POST', token, body: payload});
  assert.equal(result.status, 202);
  assert.equal(result.data.jobId, 'imported-job');
  assert.equal(result.data.count, 1);
  assert.deepEqual(h.imported, [payload]);
  assert.deepEqual(h.focused, ['imported-job']);
  assert.equal('token' in result.data, false);
});

test('extension bridge rejects malformed JSON, unsupported media, invalid source and oversized imports', async t => {
  const h = await launch(t), token = await h.pair();
  assert.equal((await h.call('/bridge/import', {method: 'POST', token, raw: '{'})).status, 400);
  assert.equal((await h.call('/bridge/import', {method: 'POST', token, raw: '[]'})).status, 400);
  assert.equal((await h.call('/bridge/import', {method: 'POST', token, body: payload, headers: {'Content-Type': 'text/plain'}})).status, 415);
  assert.equal((await h.call('/bridge/import', {method: 'POST', token, body: {...payload, source: 'csv'}})).status, 400);
  assert.equal((await h.call('/bridge/import', {method: 'POST', token, body: {...payload, ownerAuthorized: false}})).status, 400);
  assert.equal((await h.call('/bridge/import', {method: 'POST', token, raw: JSON.stringify({...payload, padding: 'x'.repeat(5 * 1024 * 1024)})})).status, 413);
  assert.deepEqual(h.imported, []);
});

test('extension bridge restarts with existing pairing and re-pairing invalidates the previous token', async t => {
  const h = await launch(t), oldToken = await h.pair();
  await h.bridge.close();
  const restarted = await startExtensionBridge({userDataDir: h.userDataDir, port: 0, approvePair: async () => true, importPayload: async value => ({status: 202, data: {id: 'persisted-import', leads: value.leads}})});
  t.after(() => restarted.close());
  const send = (resource, body, token) => fetch(`http://127.0.0.1:${restarted.port}${resource}`, {method: 'POST', headers: {Origin: origin(extensionA), 'Content-Type': 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})}, body: JSON.stringify(body)});
  const accepted = await send('/bridge/import', payload, oldToken);
  assert.equal(accepted.status, 202);await accepted.text();
  const paired = await send('/bridge/pair', {name: 'Paired again'});
  const newToken = (await paired.json()).token;
  assert.notEqual(newToken, oldToken);
  const invalidated = await send('/bridge/import', payload, oldToken);
  assert.equal(invalidated.status, 401);await invalidated.text();
});

test('extension bridge rejects a malformed desktop import response without returning a fake job', async t => {
  for (const malformed of [{status: 200, data: {}}, {status: 200, data: {id: ''}}, {status: 200, data: {id: 123}}, {status: '202', data: {id: 'wrong-type'}}]) {
    const h = await launch(t, {importPayload: async () => malformed});
    const token = await h.pair();
    const response = await h.call('/bridge/import', {method: 'POST', token, body: payload});
    assert.equal(response.status, 502);
    assert.match(response.data.error, /任务编号|桌面导入失败/);
  }
});

test('extension bridge rejects a concurrent import while preserving the first accepted batch', async t => {
  let finish, began;
  const started = new Promise(resolve => {began = resolve;});
  const h = await launch(t, {importPayload: value => {began();return new Promise(resolve => {finish = () => resolve({status: 202, data: {id: 'first-batch', leads: value.leads}});});}});
  const token = await h.pair();
  const first = h.call('/bridge/import', {method: 'POST', token, body: payload});
  await started;
  const second = await h.call('/bridge/import', {method: 'POST', token, body: payload});
  assert.equal(second.status, 409);
  finish();
  assert.equal((await first).status, 202);
});

test('extension bridge reserves native pairing before reading a slow request body', async t => {
  let approvals = 0, release;
  const approval = new Promise(resolve => {release = resolve;});
  const h = await launch(t, {approvePair: async () => {approvals++;return approval;}});
  const pending = [];
  for (let i = 0; i < 2; i++) {
    let resolve, reject;
    const response = new Promise((yes, no) => {resolve = yes;reject = no;});
    const request = http.request(h.baseUrl + '/bridge/pair', {method: 'POST', headers: {Origin: origin(extensionA), 'Content-Type': 'application/json'}}, incoming => {incoming.resume();incoming.on('end', () => resolve(incoming.statusCode));});
    request.on('error', reject);request.flushHeaders();
    pending.push({request, response});
  }
  await pause(30);
  for (const entry of pending) entry.request.end(JSON.stringify({name: 'Slow pairing'}));
  await pause(30);
  release(true);
  const statuses = await Promise.all(pending.map(entry => entry.response));
  assert.deepEqual(statuses.sort(), [200, 409]);
  assert.equal(approvals, 1);
});
