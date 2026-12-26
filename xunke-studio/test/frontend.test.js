import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {Window} from 'happy-dom';

const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const initialSettings = {
  aiUrl: 'http://127.0.0.1:11434/v1', aiModel: 'local-vision', httpProxy: 'http://127.0.0.1:7890', vision: true,
  googleKeySet: true, aiKeySet: true, verifyKeySet: true, verifySecretSet: true,
  verifyType: 'custom', verifyUrl: 'https://verify.example/lookup',
  providers: [
    {type: 'custom', name: 'First "provider"', url: 'https://enrich.example/lookup', keySet: true},
    {type: 'hunter', name: 'Hunter lookup', keySet: true},
    {type: 'tomba', name: 'Tomba lookup', keySet: true, secretSet: true},
  ],
};
const market = {country: 'United Kingdom', region: 'London', category: 'home decor stores'};
const clone = value => JSON.parse(JSON.stringify(value));
const completedJob = (overrides = {}) => ({
  id: 'job-one', input: {...market, icp: 'Independent stores', limit: 20, crawl: true, enrich: true, verify: true, ai: true, demo: false},
  status: 'completed', processed: 0, total: 0, warnings: 0, message: '任务已完成',
  createdAt: '2026-12-21T01:00:00.000Z', updatedAt: '2026-12-21T01:00:01.000Z', leads: [], ...overrides,
});
const leadFixture = (overrides = {}) => ({
  id: 'place-one', name: 'Sample Store', address: 'London', website: 'https://store.example/',
  mapsUrl: 'https://maps.google.com/?cid=1', phone: '', rating: null, reviewCount: 0,
  emails: [], whatsapp: [], socials: [], reviews: [], photos: [], waterfall: [],
  sources: ['用户导入数据'], notes: [], attributions: [], analysis: null, ...overrides,
});

async function until(predicate, message = 'UI did not reach the expected state') {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return;
    await nextTurn();
  }
  assert.fail(message);
}

async function launch(t, options = {}) {
  const window = new Window({url: options.url || 'http://127.0.0.1:3210/', settings: {
    enableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true,
    disableCSSFileLoading: true, enableImageFileLoading: false,
    suppressInsecureJavaScriptEnvironmentWarning: true,
  }});
  const calls = [], errors = [], timers = new Map();
  let timerId = 0, settings = clone(options.settings || initialSettings);
  let jobs = clone(options.jobs || []);
  window.setTimeout = (callback, delay, ...args) => {const id = ++timerId;timers.set(id, {callback, delay, args});return id;};
  window.clearTimeout = id => timers.delete(id);
  window.scrollTo = () => {};
  window.confirm = () => true;
  window.addEventListener('error', event => {errors.push(event.error || event.message);event.preventDefault();});
  window.addEventListener('unhandledrejection', event => {errors.push(event.reason);event.preventDefault();});
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, window.location.href);
    assert.equal(url.origin, window.location.origin, `External request attempted: ${url.href}`);
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({url: url.pathname, method, body});
    let data;
    if (url.pathname === '/api/settings' && method === 'GET') data = settings;
    else if (url.pathname === '/api/jobs' && method === 'GET') data = jobs.map(job => ({...job, count: job.leads.length, leads: undefined}));
    else if (url.pathname === '/api/settings/credential' && method === 'PUT') {data = {saved: true};}
    else if (url.pathname === '/api/settings' && method === 'PUT') {settings = {...settings, ...body};if (body.providers) settings.providers=body.providers.map((provider,index)=>({...provider,key:provider.key||settings.providers?.[index]?.key||'',secret:provider.secret||settings.providers?.[index]?.secret||'',keySet:!!(provider.key||settings.providers?.[index]?.key),secretSet:!!(provider.secret||settings.providers?.[index]?.secret)}));data = {...settings, googleKey: undefined, aiKey: undefined, verifyKey: undefined, verifySecret: undefined};}
    else if (url.pathname === '/api/jobs' && method === 'POST') {const job = completedJob({id: 'maps-created', input: body});jobs.unshift(job);data = job;}
    else if (url.pathname === '/api/jobs/browser' && method === 'POST') {const job = completedJob({id: 'browser-created', input: {...body, browserImported: true, dataSource: 'chrome'}, leads: body.leads, processed: body.leads.length, total: body.leads.length});jobs.unshift(job);data = job;}
    else if (url.pathname === '/api/jobs/import' && method === 'POST') {const job = completedJob({id: 'csv-created', input: {...body, imported: true}, leads: body.leads, processed: body.leads.length, total: body.leads.length});jobs.unshift(job);data = job;}
    else if (method === 'GET' && /^\/api\/jobs\/[^/]+$/.test(url.pathname)) {data = jobs.find(job => job.id === decodeURIComponent(url.pathname.split('/').at(-1)));assert.ok(data, `Missing fixture for ${url.pathname}`);}
    else throw new Error(`Unexpected mocked request ${method} ${url.pathname}`);
    return {ok: true, status: 200, json: async () => clone(data)};
  };
  window.document.write(html);
  window.eval(app + '\n;globalThis.__uiHooks = {parseCsv, importCsvFile, importBrowserFile};');
  const document = window.document;
  t.after(async () => {timers.clear();await window.happyDOM.close();assert.deepEqual(errors, [], 'Frontend emitted an unexpected browser error');});
  await until(() => document.querySelectorAll('.provider-row').length === 3, 'Settings did not initialize');
  const query = selector => {const node = document.querySelector(selector);assert.ok(node, `Missing selector ${selector}`);return node;};
  const change = (node, value) => {node.value = value;node.dispatchEvent(new window.Event('change', {bubbles: true}));};
  return {window, document, query, change, calls, timers,
    parseCsv: text => clone(window.__uiHooks.parseCsv(text)),
    importFile: async text => window.__uiHooks.importCsvFile({size: Buffer.byteLength(text), text: async () => text}),
    getJobs: () => jobs,
  };
}

test('frontend initializes settings and all form selectors without exposing saved secrets', async t => {
  const h = await launch(t);
  const form = h.query('#settings-form');
  assert.equal(form.elements.aiUrl.value, initialSettings.aiUrl);
  assert.equal(form.elements.aiModel.value, initialSettings.aiModel);
  assert.equal(form.elements.httpProxy.value, initialSettings.httpProxy);
  assert.equal(form.elements.httpProxy.placeholder, 'http://127.0.0.1:7890');
  assert.equal(form.elements.vision.checked, true);
  assert.match(h.query('.provider-example').textContent, /https:\/\/api\.deepseek\.com.*deepseek-flash.*不加 \/v1/);
  for (const name of ['googleKey', 'aiKey', 'verifyKey', 'verifySecret']) {
    assert.equal(form.elements[name].value, '');
    assert.match(form.elements[name].placeholder, /已保存/);
    assert.equal(form.elements[name + 'Clear'].checked, false);
  }
  for (let i = 0; i < 3; i++) {
    for (const field of ['Type', 'Name', 'Key', 'Clear', 'Url', 'Secret', 'SecretClear']) assert.ok(form.elements[`provider${field}${i}`], `Missing provider ${field}${i}`);
  }
  assert.equal(form.elements.providerName0.value, 'First "provider"');
  assert.equal(h.query('#providers').querySelectorAll('.provider-row').length, 3);
  assert.equal(h.query('#start').disabled, false);
  assert.equal(h.query('#export-top').disabled, true);
  assert.equal(h.query('#toast').classList.contains('error'), false);
});

test('frontend saves only the explicitly configured HTTP proxy', async t => {
  const h = await launch(t), form = h.query('#settings-form');
  form.elements.httpProxy.value = 'http://127.0.0.1:7890';
  form.dispatchEvent(new h.window.Event('submit', {bubbles: true, cancelable: true}));
  await until(() => h.calls.some(call => call.url === '/api/settings' && call.method === 'PUT'));
  assert.equal(h.calls.find(call => call.url === '/api/settings' && call.method === 'PUT').body.httpProxy, 'http://127.0.0.1:7890');
  await until(() => !form.querySelector('button[type=submit]').disabled);
  form.elements.httpProxy.value = '';
  form.dispatchEvent(new h.window.Event('submit', {bubbles: true, cancelable: true}));
  await until(() => h.calls.filter(call => call.url === '/api/settings' && call.method === 'PUT').length === 2);
  assert.equal(h.calls.filter(call => call.url === '/api/settings' && call.method === 'PUT')[1].body.httpProxy, '');
  await until(() => !form.querySelector('button[type=submit]').disabled);
});
test('frontend saves a pasted service API key with button or Enter without exposing it', async t => {
  const h = await launch(t), form = h.query('#settings-form');
  form.elements.googleKey.value = 'google-secret-value';
  h.query('[data-save-key="googleKey"]').click();
  await until(() => h.calls.some(call => call.url === '/api/settings/credential' && call.method === 'PUT'));
  const googleSave = h.calls.find(call => call.url === '/api/settings/credential' && call.method === 'PUT');
  assert.deepEqual(googleSave.body, {name: 'googleKey', value: 'google-secret-value'});
  await until(() => h.query('[data-save-key="googleKey"]').disabled === false);
  assert.equal(form.elements.googleKey.value, '');
  assert.equal(form.elements.googleKey.placeholder, '已保存，留空保持不变');
  form.elements.providerKey0.value = 'provider-secret-value';
  form.elements.providerKey0.dispatchEvent(new h.window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
  await until(() => h.calls.filter(call => call.url === '/api/settings/credential' && call.method === 'PUT').length === 2);
  const providerSave = h.calls.filter(call => call.url === '/api/settings/credential' && call.method === 'PUT')[1];
  assert.deepEqual(providerSave.body, {value: 'provider-secret-value', name: 'providerKey', index: 0, provider: {type: 'custom', name: 'First "provider"', url: 'https://enrich.example/lookup'}});
  await until(() => h.query('#toast').textContent === 'API Key 已保存到本机');
});

test('frontend switches provider types and resets saved-key clearing when switching back', async t => {
  const h = await launch(t), form = h.query('#settings-form');
  const row = h.query('[data-provider="0"]');
  h.change(form.elements.providerType0, 'tomba');
  assert.equal(row.querySelector('[data-provider-custom]').classList.contains('hidden'), true);
  assert.equal(form.elements.providerUrl0.disabled, true);
  assert.equal(row.querySelector('[data-provider-tomba]').classList.contains('hidden'), false);
  assert.equal(form.elements.providerClear0.checked, true);
  h.change(form.elements.providerType0, 'custom');
  assert.equal(form.elements.providerClear0.checked, false);
  assert.equal(form.elements.providerUrl0.disabled, false);
  assert.equal(row.querySelector('[data-provider-tomba]').classList.contains('hidden'), true);
  form.elements.providerKey0.value = 'replacement-key';
  h.change(form.elements.providerType0, 'hunter');
  assert.equal(form.elements.providerClear0.checked, false);
  assert.equal(form.elements.providerUrl0.disabled, true);
});

test('frontend switches verification service fields and protects saved credentials', async t => {
  const h = await launch(t), form = h.query('#settings-form');
  h.change(form.elements.verifyType, 'tomba');
  assert.equal(h.query('[data-verify-custom]').classList.contains('hidden'), true);
  assert.equal(form.elements.verifyUrl.disabled, true);
  assert.equal(h.query('[data-verify-tomba]').classList.contains('hidden'), false);
  assert.equal(form.elements.verifyKeyClear.checked, true);
  h.change(form.elements.verifyType, 'custom');
  assert.equal(form.elements.verifyKeyClear.checked, false);
  assert.equal(form.elements.verifyUrl.disabled, false);
  h.change(form.elements.verifyType, 'hunter');
  assert.equal(h.query('[data-verify-tomba]').classList.contains('hidden'), true);
  assert.equal(form.elements.verifyKeyClear.checked, true);
});

test('frontend CSV parser handles BOM, quoted commas, escaped quotes, multiline reviews and account followers', async t => {
  const h = await launch(t);
  const rows = h.parseCsv('\ufeff客户名称,地址,官网,邮箱,社媒账号,粉丝数,评论\r\n"Store, \"\"North\"\"","London, UK",https://store.example,sales@store.example;hello@store.example,https://instagram.com/store;https://youtube.com/@store,"1,234;567","Slow restock,\nplease improve"\r\n');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, 'Store, "North"');
  assert.equal(rows[0].address, 'London, UK');
  assert.deepEqual(rows[0].emails, [{email: 'sales@store.example'}, {email: 'hello@store.example'}]);
  assert.deepEqual(rows[0].socials.map(social => social.followers), [1234, 567]);
  assert.equal(rows[0].reviews[0].text, 'Slow restock,\nplease improve');
  assert.equal(rows[0].source, '用户导入数据');
  assert.throws(() => h.parseCsv('name,review\nStore,"Unclosed'), /未闭合/);
  assert.throws(() => h.parseCsv('name\n"Store"oops'), /多余字符/);
});

test('frontend submits a normal Google Maps task without a permission gate', async t => {
  const h = await launch(t), form = h.query('#market-form');
  assert.equal(h.document.querySelector('[name="googleWrittenLicense"]'), null);
  assert.equal(h.document.querySelector('#license-confirm'), null);
  form.elements.country.value = 'Germany';form.elements.region.value = 'Berlin';form.elements.category.value = 'furniture stores';
  form.elements.icp.value = 'Independent retailers';form.elements.limit.value = '10';
  form.dispatchEvent(new h.window.Event('submit', {bubbles: true, cancelable: true}));
  await until(() => h.calls.some(call => call.url === '/api/jobs' && call.method === 'POST'));
  await until(() => !h.query('#start').disabled);
  const submitted = h.calls.find(call => call.url === '/api/jobs' && call.method === 'POST').body;
  assert.deepEqual(submitted, {country: 'Germany', region: 'Berlin', category: 'furniture stores', limit: 10, icp: 'Independent retailers', crawl: true, enrich: true, verify: true, ai: true, demo: false});
  assert.match(h.query('#table-footer').textContent, /Google Maps/);
  assert.doesNotMatch(h.query('#toast').textContent, /初始化失败|授权|许可|书面/);
});

test('frontend imports CSV directly without a permission gate and labels its source', async t => {
  const h = await launch(t);
  await h.importFile('name,address,review\n"Imported, Store",London,"Please restock"');
  const submitted = h.calls.find(call => call.url === '/api/jobs/import' && call.method === 'POST');
  assert.ok(submitted);
  assert.deepEqual(submitted.body.market, market);
  assert.equal(submitted.body.leads[0].name, 'Imported, Store');
  assert.equal(submitted.body.leads[0].reviews[0].text, 'Please restock');
  assert.equal('googleWrittenLicense' in submitted.body, false);
  assert.match(h.query('#result-sub').textContent, /CSV 导入/);
  assert.match(h.query('#table-footer').textContent, /用户导入数据/);
  assert.match(h.query('#history-list').textContent, /CSV 导入/);
  h.query('[data-detail="0"]').click();
  const detail = h.query('#detail-body').textContent;
  assert.match(detail, /用户提供评论/);
  assert.match(detail, /本条线索的数据入口 用户导入数据/);
  assert.doesNotMatch(detail, /Google Maps 抽样评论/);
});

test('frontend renders social follower evidence, timestamps, approximate counts and unknown states safely', async t => {
  const lead = leadFixture({socials: [
    {url: 'https://instagram.com/store', followers: 1200, approximate: true, evidence: '1.2K followers <script>bad()</script>', method: '公开页面描述', source: 'https://instagram.com/store', checkedAt: '2026-12-21T01:02:03.000Z', status: '已读取公开粉丝数'},
    {url: 'https://facebook.com/store', followers: null, status: '公开页面不可读取，粉丝数未知', checkedAt: '2026-12-21T01:02:04.000Z'},
  ]});
  const h = await launch(t, {jobs: [completedJob({input: {...market, imported: true}, leads: [lead], total: 1, processed: 1})]});
  await until(() => h.document.querySelector('[data-detail="0"]'));
  h.query('[data-detail="0"]').click();
  const body = h.query('#detail-body'), text = body.textContent;
  assert.match(text, /1,200/);
  assert.match(text, /约|近似/);
  assert.match(text, /1.2K followers <script>bad\(\)<\/script>/);
  assert.match(text, /公开页面描述/);
  assert.match(text, /采集时间/);
  assert.ok(text.includes(new Date(lead.socials[0].checkedAt).toLocaleString('zh-CN', {hour12: false})), 'Social capture timestamp should be visible');
  assert.match(text, /公开页面不可读取，粉丝数未知/);
  assert.equal(body.querySelector('script'), null);
  assert.ok([...body.querySelectorAll('a')].some(anchor => anchor.textContent.includes('来源') && anchor.href === 'https://instagram.com/store'));
});

test('frontend imports Chrome plugin JSON only with provenance markers and preserves browser evidence', async t => {
  const h = await launch(t);
  const browserPayload = {source: 'chrome', ownerAuthorized: true, market, limit: 1, crawl: false, enrich: false, verify: false, ai: false, leads: [{name: 'Browser Store', address: 'London', mapsUrl: 'https://www.google.com/maps/place/Browser+Store/', reviews: [{text: 'Restock feedback'}], photos: [{url: 'https://lh3.googleusercontent.com/browser-photo=w600', alt: 'front'}]}]};
  await h.window.__uiHooks.importBrowserFile({size: Buffer.byteLength(JSON.stringify(browserPayload)), text: async () => JSON.stringify(browserPayload)});
  const submitted = h.calls.find(call => call.url === '/api/jobs/browser' && call.method === 'POST');
  assert.ok(submitted);
  assert.deepEqual(submitted.body, browserPayload);
  assert.match(h.query('#result-sub').textContent, /Chrome 插件采集/);
  assert.match(h.query('#table-footer').textContent, /Chrome 采集 Google Maps/);
  h.query('[data-detail="0"]').click();
  const detail = h.query('#detail-body').textContent;
  assert.match(detail, /Chrome 采集 Google Maps/);
  assert.match(detail, /Chrome 页面公开评论|Restock feedback/);
  assert.match(detail, /照片链接/);assert.match(detail, /打开原图/);assert.doesNotMatch(detail, /lh3\.googleusercontent\.com\/browser-photo/);
});

test('frontend rejects unmarked or malformed Chrome plugin JSON before making a request', async t => {
  const h = await launch(t);
  const before = h.calls.length;
  const invalid = {source: 'csv', ownerAuthorized: false, market, leads: [{name: 'Wrong source'}]};
  await h.window.__uiHooks.importBrowserFile({size: Buffer.byteLength(JSON.stringify(invalid)), text: async () => JSON.stringify(invalid)});
  assert.equal(h.calls.length, before);
  assert.match(h.query('#toast').textContent, /原始 source|ownerAuthorized/);
  await h.window.__uiHooks.importBrowserFile({size: 1, text: async () => '{'});
  assert.equal(h.calls.length, before);
  assert.match(h.query('#toast').textContent, /JSON 格式无效/);
});

test('frontend query job selects requested imported Chrome task ahead of localStorage selection', async t => {
  const first = completedJob({id: 'local-job', leads: [leadFixture({name: 'Local'})]});
  const requested = completedJob({id: 'requested-browser', input: {...market, browserImported: true, dataSource: 'chrome'}, leads: [leadFixture({name: 'Requested'})]});
  const h = await launch(t, {url: 'http://127.0.0.1:3210/?job=requested-browser', jobs: [first, requested]});
  await until(() => h.query('#result-count').textContent === '1');
  assert.match(h.query('#result-sub').textContent, /Chrome 插件采集/);
  assert.match(h.query('#lead-rows').textContent, /Requested/);
});

test('frontend renders task progress, stage, warnings and active-task controls', async t => {
  const job = completedJob({status: 'running', processed: 3, total: 8, warnings: 2, message: '正在读取公开社媒资料', leads: [leadFixture()]});
  const h = await launch(t, {jobs: [job]});
  await until(() => h.query('#job-message').textContent === job.message);
  assert.equal(h.query('#job-status').classList.contains('hidden'), false);
  assert.equal(h.query('#job-progress').getAttribute('aria-valuenow'), '38');
  assert.match(h.query('#job-progress-fill').className, /progress-40/);
  assert.match(h.query('#job-counter').textContent, /3 \/ 8 家 · 2 条阶段异常/);
  assert.match(h.query('#job-stage').textContent, /进行中.*自动保存/);
  assert.equal(h.query('#cancel-job').classList.contains('hidden'), false);
  assert.equal(h.query('#start').disabled, true);
  assert.equal(h.query('#import-csv').disabled, true);
  assert.equal(h.query('#export-top').disabled, false);
  assert.ok([...h.timers.values()].some(timer => timer.delay === 1800), 'Active task should schedule a refresh');
});

test('frontend completed empty task reaches 100 percent and hides cancellation', async t => {
  const h = await launch(t, {jobs: [completedJob()]});
  await until(() => h.query('#job-message').textContent === '任务已完成');
  assert.equal(h.query('#job-progress').getAttribute('aria-valuenow'), '100');
  assert.equal(h.query('#cancel-job').classList.contains('hidden'), true);
  assert.equal(h.query('#start').disabled, false);
});

test('portrait customer cards preserve field labels, source, analysis caveat and detail action', async t => {
  const job = completedJob({input: {...market, demo: true, limit: 5}, leads: [leadFixture({analysis: {score: 82, sizeEstimate: '无法判断', sizeConfidence: '低'}})]});
  const h = await launch(t, {jobs: [job]});
  await until(() => h.document.querySelector('[data-detail="0"]'));
  const columns = [...h.query('#lead-rows tr').querySelectorAll('td')];
  assert.deepEqual(columns.map(cell => cell.dataset.label), ['客户 / 地址', 'AI 评分', '规模估算', '联系方式', '社媒 / 粉丝数', '查看详情']);
  assert.match(columns[1].textContent, /需人工复核/);
  assert.match(columns[5].textContent, /演示数据，非真实客户/);
  assert.equal(columns[5].querySelector('button').disabled, false);
  columns[5].querySelector('button').click();
  assert.equal(h.query('#detail').open, true);
  assert.match(h.query('#detail-body').textContent, /演示/);
});

test('market form defaults to twenty and offers five customers', async t => {
  const h = await launch(t), form = h.query('#market-form');
  assert.equal(form.elements.limit.querySelector('option[selected]').value, '20');
  form.elements.limit.value = '5';
  form.dispatchEvent(new h.window.Event('submit', {bubbles: true, cancelable: true}));
  await until(() => h.calls.some(call => call.url === '/api/jobs' && call.method === 'POST'));
  await until(() => !h.query('#start').disabled);
  assert.equal(h.calls.find(call => call.url === '/api/jobs' && call.method === 'POST').body.limit, 5);
});
