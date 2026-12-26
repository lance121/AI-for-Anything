import test, {afterEach} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import dns from 'node:dns/promises';
import {once} from 'node:events';
import ExcelJS from 'exceljs';
import {createApp} from '../server.js';
import {browserPhotoUrl, normalizeBrowserImport} from '../lib/import.js';
import {analyzeLead, emailFormat, publicUrl} from '../lib/services.js';
import {startExtensionBridge} from '../desktop/extension-bridge.js';

const originalFetch = globalThis.fetch;
afterEach(() => {globalThis.fetch = originalFetch;});
const photoUrl = 'https://lh3.googleusercontent.com/p/fixture-store=w800';
const mapUrl = 'https://www.google.com/maps/place/Fixture+Retail';
const market = {country: 'United Kingdom', region: 'London', category: 'home decor stores'};
const payload = (extra = {}) => ({source: 'chrome', ownerAuthorized: true, market, limit: 1, icp: '独立家居零售商', crawl: false, enrich: false, verify: false, ai: false,
  leads: [{name: 'Fixture Retail', address: 'High Street, London', mapsUrl: mapUrl, phone: '+4412345', rating: 4.6, reviewCount: 130,
    email: 'sales@fixture.example', whatsapp: ['https://wa.me/4412345'], socials: [{url: 'https://instagram.com/fixture', followers: 1200}],
    reviews: [{text: '补货时间太长，希望有更多现货选择。', rating: 3, author: 'Public reviewer', time: '两周前'}],
    photos: [{url: photoUrl, alt: '公开门店照片'}], source: 'Chrome Google Maps'}], ...extra});
const normalizationServices = {publicUrl: async value => new URL(value), emailFormat};
const modelResult = {score: 86, icpMatch: '匹配', rationale: '评论提及补货需求', sizeEstimate: '中小型门店，照片视角有限', sizeConfidence: '低', painPoints: [{pain: '补货周期长', evidence: '补货时间太长'}], nextAction: '了解采购周期'};
const response = value => new Response(JSON.stringify(value), {headers: {'Content-Type': 'application/json'}});

async function fixture(t, overrides = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xunke-browser-import-'));
  const instance = createApp(directory, overrides);
  const server = instance.app.listen(0, '127.0.0.1');await once(server, 'listening');
  t.after(async () => {instance.shutdown();await new Promise(resolve => server.close(resolve));await fs.rm(directory, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});});
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  async function call(resource, body, method = body === undefined ? 'GET' : 'POST') {
    const result = await originalFetch(baseUrl + resource, {method, ...(body === undefined ? {} : {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})});
    return {status: result.status, data: await result.json()};
  }
  async function wait(id) {
    for (let index = 0; index < 250; index++) {const {data} = await call('/api/jobs/' + id);if (!['queued', 'running', 'cancelling'].includes(data.status)) return data;await new Promise(resolve => setTimeout(resolve, 15));}
    throw Error('Chrome 导入任务未完成');
  }
  return {directory, instance, server, baseUrl, call, wait};
}

test('Chrome import requires the browser source marker and explicit owner authorization', async () => {
  for (const input of [null, [], {...payload(), source: 'csv'}, {...payload(), source: undefined}, {...payload(), ownerAuthorized: false}, {...payload(), ownerAuthorized: undefined}]) await assert.rejects(normalizeBrowserImport(input, normalizationServices), /Chrome/);
  const normalized = await normalizeBrowserImport(payload(), normalizationServices);
  assert.equal(normalized.input.browserImported, true);assert.equal(normalized.input.imported, true);assert.equal(normalized.input.dataSource, 'chrome');assert.equal(normalized.input.authorizedData, true);assert.equal(normalized.input.googleWrittenLicense, undefined);
});

test('Chrome normalization preserves public reviews, ratings and browser photo evidence while dropping unrecognized fields', async () => {
  const raw = payload();raw.leads[0].reviews[0].authorUrl = 'https://instagram.com/reviewer';raw.leads[0].apiKey = 'must-not-persist';
  raw.leads[0].photos.push(photoUrl, {url: 'https://lh5.ggpht.com/p/second', alt: 'x'.repeat(500)}, {url: 'http://127.0.0.1/private'}, {url: 'https://lh3.googleusercontent.com.evil.test/image'});
  const {leads} = await normalizeBrowserImport(raw, normalizationServices);const lead = leads[0];
  assert.equal(lead.rating, 4.6);assert.equal(lead.reviewCount, 130);assert.equal(lead.reviews[0].author, 'Public reviewer');assert.equal(lead.reviews[0].time, '两周前');assert.equal(lead.reviews[0].rating, 3);assert.equal(lead.reviews[0].source, mapUrl);
  assert.equal(lead.reviews[0].authorUrl, 'https://instagram.com/reviewer');assert.equal(lead.photos.length, 2);assert.equal(lead.photos[0].url, photoUrl);assert.equal(lead.photos[0].kind, 'browser');assert.equal(lead.photos[0].source, mapUrl);assert.equal(lead.photos[1].alt.length, 300);assert.deepEqual(lead.photos[0].authors, []);
  assert.ok(lead.sources.includes(mapUrl));assert.match(lead.notes[0], /Chrome/);assert.equal(lead.emails[0].source, mapUrl);assert.equal(lead.socials[0].source, mapUrl);assert.ok(!JSON.stringify(lead).includes('must-not-persist'));
});

test('Chrome normalization bounds photo and review data and handles invalid numeric fields conservatively', async () => {
  const raw = payload();raw.leads[0].rating = 9;raw.leads[0].reviewCount = -100;raw.leads[0].reviews = [{text: 'a'.repeat(6000), rating: 20, author: 'b'.repeat(300), time: 'c'.repeat(200)}];
  raw.leads[0].photos = Array.from({length: 20}, (_, index) => `https://lh3.googleusercontent.com/p/photo-${index}`);
  const lead = (await normalizeBrowserImport(raw, normalizationServices)).leads[0];
  assert.equal(lead.rating, null);assert.equal(lead.reviewCount, 1);assert.equal(lead.photos.length, 12);assert.equal(lead.reviews[0].text.length, 4000);assert.equal(lead.reviews[0].rating, null);assert.equal(lead.reviews[0].author.length, 200);assert.equal(lead.reviews[0].time.length, 120);
  raw.leads[0].photos.push('https://lh3.googleusercontent.com/p/21');await assert.rejects(normalizeBrowserImport(raw, normalizationServices), /照片过多/);
});

test('browser photo URLs accept only credential-free HTTPS Google image hosts', () => {
  for (const url of [photoUrl, 'https://googleusercontent.com/p/photo', 'https://lh5.ggpht.com/p/photo']) assert.equal(browserPhotoUrl(url + '#fragment'), url);
  for (const value of [null, 'http://lh3.googleusercontent.com/p/photo', 'https://user:pass@lh3.googleusercontent.com/p/photo', 'https://lh3.googleusercontent.com.evil.test/p/photo', 'https://googleusercontent.com.attacker.example/image', 'https://127.0.0.1/image', 'file:///C:/private.png', 'data:image/png;base64,AAAA', 'javascript:alert(1)', 'https://lh3.googleusercontent.com/' + 'a'.repeat(6000)]) assert.equal(browserPhotoUrl(value), '', String(value).slice(0, 100));
});

test('Chrome import works without Google credentials, skips all Places calls and exports accurate browser source labels', async t => {
  const calls = [];const h = await fixture(t, {searchPlaces: async () => {calls.push('search');throw Error('Google search must not be called');}, placeDetails: async () => {calls.push('details');throw Error('Google details must not be called');}});
  const created = await h.call('/api/jobs/browser', payload());assert.equal(created.status, 202, JSON.stringify(created.data));
  const job = await h.wait(created.data.id);assert.equal(job.status, 'completed');assert.equal(job.warnings, 0);assert.equal(job.leads.length, 1);assert.equal(job.leads[0].rating, 4.6);assert.equal(job.leads[0].photos[0].url, photoUrl);assert.deepEqual(calls, []);assert.equal(h.instance.getStore().settings.googleKey, '');
  const result = await originalFetch(h.baseUrl + '/api/jobs/' + job.id + '/export');assert.equal(result.status, 200);
  const book = new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(await result.arrayBuffer()));assert.equal(book.worksheets.length, 5);
  assert.match(book.getWorksheet('使用说明').getCell('B3').value, /Chrome/);assert.match(book.getWorksheet('使用说明').getCell('B8').value, /Chrome/);assert.equal(book.getWorksheet('评论与痛点').getCell('B2').value, 'Chrome 采集评论');assert.equal(book.getWorksheet('评论与痛点').getCell('I2').value, mapUrl);
  assert.equal(book.getWorksheet('照片与归属').getCell('B2').value, photoUrl);assert.match(book.getWorksheet('客户线索').getCell('Q2').value, /google\.com\/maps/);
});

test('Chrome import rejects unauthorized payloads and malicious website or impersonating map URLs without saving jobs', async t => {
  const h = await fixture(t, {publicUrl});
  for (const body of [{...payload(), source: 'csv'}, {...payload(), ownerAuthorized: false}, {...payload(), leads: [{name: 'Private Store', website: 'http://127.0.0.1/admin'}]}, {...payload(), leads: [{name: 'Fake Maps', mapsUrl: 'https://www.google.evil.test/maps/place/Store'}]}, {...payload(), leads: [{name: 'Fake Maps', mapsUrl: 'https://maps.google.attacker.example/maps/place/Store'}]}]) {
    const result = await h.call('/api/jobs/browser', body);assert.equal(result.status, 400, JSON.stringify(body));assert.equal(typeof result.data.error, 'string');
  }
  assert.equal(h.instance.getStore().jobs.length, 0);
});

test('browser photo visual analysis works without a Google API key and sends at most two transient images', async t => {
  t.mock.method(dns, 'lookup', async host => {assert.match(host, /googleusercontent\.com$/);return [{address: '93.184.216.34', family: 4}];});
  const raw = payload();raw.leads[0].photos = [photoUrl, 'https://lh3.googleusercontent.com/p/second', 'https://lh3.googleusercontent.com/p/third'];
  const lead = (await normalizeBrowserImport(raw, normalizationServices)).leads[0];const requested = [];let aiBody;
  globalThis.fetch = async (url, options = {}) => {
    requested.push(String(url));if (String(url).includes('googleusercontent.com/')) return new Response(new Uint8Array([255, 216, 255, 217]), {headers: {'Content-Type': 'image/jpeg'}});
    aiBody = JSON.parse(options.body);return response({choices: [{message: {content: JSON.stringify(modelResult)}}]});
  };
  const analysis = await analyzeLead(lead, market, {vision: true, googleKey: '', aiUrl: 'http://127.0.0.1:9999/v1', aiModel: 'vision-fixture'});
  assert.equal(analysis.photoCount, 2);assert.equal(analysis.sizeEstimate, modelResult.sizeEstimate);assert.equal(analysis.painPoints[0].supported, true);assert.equal(aiBody.messages[1].content.length, 3);assert.match(aiBody.messages[1].content[1].image_url.url, /^data:image\/jpeg;base64,/);assert.equal(requested.length, 3);assert.ok(requested.every(url => !url.includes('places.googleapis.com')));assert.ok(!JSON.stringify(lead).includes('data:image'));
});

test('browser visual analysis blocks private DNS addresses and unsafe photo hosts before fetching the image', async t => {
  t.mock.method(dns, 'lookup', async () => [{address: '127.0.0.1', family: 4}]);
  const lead = (await normalizeBrowserImport(payload(), normalizationServices)).leads[0];lead.photos.push({kind: 'browser', url: 'https://attacker.example/image', name: 'malicious'});
  const requests = [];let aiBody;globalThis.fetch = async (url, options) => {requests.push(String(url));aiBody = JSON.parse(options.body);return response({choices: [{message: {content: JSON.stringify(modelResult)}}]});};
  const analysis = await analyzeLead(lead, market, {vision: true, aiUrl: 'http://127.0.0.1:9999/v1', aiModel: 'vision-fixture'});
  assert.equal(analysis.photoCount, 0);assert.match(analysis.sizeEstimate, /无法判断/);assert.equal(analysis.sizeConfidence, '低');assert.equal(typeof aiBody.messages[1].content, 'string');assert.equal(requests.length, 1);assert.equal(lead.notes.filter(note => note.includes('照片未能')).length, 2);
});

test('paired extension import reaches the real local server, preserves browser evidence and opens the created job', async t => {
  const calls = [];const h = await fixture(t, {searchPlaces: async () => {calls.push('search');}, placeDetails: async () => {calls.push('details');}});const opened = [];
  const bridge = await startExtensionBridge({userDataDir: h.directory, port: 0, approvePair: async () => true,
    importPayload: async body => {const result = await h.call('/api/jobs/browser', body);return {status: result.status, data: result.data};}, onImported: async id => opened.push(id)});
  t.after(() => bridge.close());const origin = 'chrome-extension://' + 'a'.repeat(32);const baseUrl = 'http://127.0.0.1:' + bridge.port;
  const pair = await originalFetch(baseUrl + '/bridge/pair', {method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'}, body: JSON.stringify({name: 'Fixture collector'})});assert.equal(pair.status, 200);const {token} = await pair.json();
  const imported = await originalFetch(baseUrl + '/bridge/import', {method: 'POST', headers: {Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, body: JSON.stringify(payload())});assert.equal(imported.status, 202);const result = await imported.json();
  const job = await h.wait(result.jobId);assert.equal(job.status, 'completed');assert.equal(job.input.browserImported, true);assert.equal(job.leads[0].photos[0].url, photoUrl);assert.equal(job.leads[0].reviews[0].author, 'Public reviewer');assert.equal(result.count, 1);assert.deepEqual(opened, [job.id]);assert.deepEqual(calls, []);
  const saved = JSON.parse(await fs.readFile(path.join(h.directory, 'store.json'), 'utf8'));assert.equal(saved.jobs[0].id, job.id);assert.equal(saved.jobs[0].leads[0].photos[0].kind, 'browser');
});
