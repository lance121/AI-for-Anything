import express from 'express';
import ExcelJS from './lib/workbook.js';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import * as serviceModule from './lib/services.js';
import {browserPhotoUrl, normalizeAuthorizedImport, normalizeBrowserImport} from './lib/import.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const defaults = {httpProxy: '', googleKey: '', aiUrl: 'https://api.openai.com/v1', aiKey: '', aiModel: '', vision: true, verifyType: 'custom', verifyUrl: '', verifyKey: '', verifySecret: '', providers: []};
const plainObject = value => value && typeof value === 'object' && !Array.isArray(value);
function bodyObject(value) {if (!plainObject(value)) throw Error('请求内容必须为 JSON 对象');return value;}
function serviceUrl(value, label) {
  if (!value) return '';
  try {const u = new URL(value);if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw Error();return u.href;} catch {throw Error(`${label}必须为不含账号密码的 HTTP/HTTPS 地址`);}
}
export function createApp(dataDir = path.join(root, 'data'), overrides = {}) {
  const services = {...serviceModule, ...overrides};
  fs.mkdirSync(dataDir, {recursive: true});
  const file = path.join(dataDir, 'store.json');
  let db;
  try {db = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {settings: {...defaults}, jobs: []};} catch {throw Error('本地数据文件无法读取，请先备份并检查 data/store.json');}
  if (!plainObject(db) || !Array.isArray(db.jobs)) throw Error('本地数据格式错误，请先备份并检查 data/store.json');
  db.settings = {...defaults, ...(plainObject(db.settings) ? db.settings : {})};
  db.settings.providers = Array.isArray(db.settings.providers) ? db.settings.providers.filter(plainObject) : [];
  services.setNetworkProxy?.(typeof db.settings.httpProxy === 'string' ? db.settings.httpProxy : '');
  const controllers = new Map();
  let importing = false;
  function save() {const tmp = file + '.tmp';fs.writeFileSync(tmp, JSON.stringify(db, null, 2), {mode: 0o600});fs.renameSync(tmp, file);}
  for (const job of db.jobs) {
    if (job.input) delete job.input.googleWrittenLicense;
    if (['queued', 'running', 'cancelling'].includes(job.status)) {job.status = 'interrupted';job.message = '上次运行中断，已保留已采集结果';}
  }
  save();
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const host = req.headers.host || '';
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return res.status(403).json({error: '仅允许本机访问'});
    if (req.headers.origin && req.headers.origin !== `http://${host}`) return res.status(403).json({error: '不允许跨站请求'});
    res.set({'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"});
    next();
  });
  // CSV JSON escaping and per-record fields can expand a 2 MB source file.
  app.use(express.json({limit: '5mb'}));
  app.use('/api', (_req, res, next) => {res.set('Cache-Control', 'no-store');next();});
  app.get('/api/health', (_req, res) => res.json({app: 'local-lead-studio', version: '1.0.0', workspace: root}));
  function safeSettings() {
    const s = structuredClone(db.settings);
    for (const key of ['googleKey', 'aiKey', 'verifyKey', 'verifySecret']) {s[key + 'Set'] = !!s[key];s[key] = '';}
    s.providers = s.providers.map(p => ({...p, type: p.type || 'custom', key: '', keySet: !!p.key, secret: '', secretSet: !!p.secret}));
    return s;
  }
  function cleanError(e, config = db.settings) {
    let message = String(e?.message || e || '未知错误');
    const secrets = [config.googleKey, config.aiKey, config.verifyKey, config.verifySecret, ...config.providers.flatMap(p => [p.key, p.secret]), db.settings.googleKey, db.settings.aiKey, db.settings.verifyKey, db.settings.verifySecret, ...db.settings.providers.flatMap(p => [p.key, p.secret])].filter(Boolean);
    for (const value of secrets) message = message.split(value).join('[已隐藏]');
    return message.slice(0, 500);
  }
  function findJob(id) {const job = db.jobs.find(j => j.id === id);if (!job) throw Object.assign(Error('任务不存在'), {status: 404});return job;}
  function available() {if (controllers.size || importing) throw Object.assign(Error('已有任务运行或正在准备导入，请等待完成或取消'), {status: 409});}
  function validateAi(config) {if (!config.aiUrl || !config.aiModel) throw Error('AI 分析需要保存接口 URL 和模型名称');services.aiEndpoint(config.aiUrl);}
  app.get('/api/settings', (_req, res) => res.json(safeSettings()));
  app.put('/api/settings', (req, res) => {
    const b = bodyObject(req.body), old = db.settings, next = {...old};
    for (const k of ['httpProxy', 'aiUrl', 'aiModel', 'verifyUrl']) if (k in b) {if (typeof b[k] !== 'string' || b[k].length > 2000) throw Error('设置字段格式无效或过长');next[k] = b[k].trim();}
    for (const k of ['googleKey', 'aiKey', 'verifyKey', 'verifySecret']) {
      if (b[k + 'Clear'] === true) next[k] = '';
      else if (k in b) {if (typeof b[k] !== 'string' || b[k].length > 2000) throw Error('密钥格式无效或过长');if (b[k].trim()) next[k] = b[k].trim();}
    }
    if ('vision' in b) {if (typeof b.vision !== 'boolean') throw Error('照片设置必须为布尔值');next.vision = b.vision;}
    if ('verifyType' in b) {if (!['custom', 'hunter', 'tomba'].includes(b.verifyType)) throw Error('邮箱验证服务类型无效');next.verifyType = b.verifyType;if (next.verifyType !== (old.verifyType || 'custom')) {next.verifyKey = !b.verifyKeyClear && typeof b.verifyKey === 'string' ? b.verifyKey.trim() : '';next.verifySecret = !b.verifySecretClear && typeof b.verifySecret === 'string' ? b.verifySecret.trim() : '';}}
    next.aiUrl = serviceUrl(next.aiUrl, 'AI URL ');
    next.verifyUrl = serviceUrl(next.verifyUrl, '验证 URL ');
    next.httpProxy = serviceUrl(next.httpProxy, '网络代理 URL ');
    if (next.aiUrl) services.aiEndpoint(next.aiUrl);
    if ('providers' in b) {
      if (!Array.isArray(b.providers) || b.providers.length > 3) throw Error('最多配置三个补全服务');
      next.providers = b.providers.map((raw, i) => {
        const p = bodyObject(raw), type = p.type || 'custom';
        if (!['custom', 'hunter', 'tomba'].includes(type)) throw Error('补全服务类型无效');
        for (const k of ['name', 'url', 'key', 'secret']) if (k in p && (typeof p[k] !== 'string' || p[k].length > 2000)) throw Error('补全服务字段格式无效');
        return {type, name: String(p.name || `服务 ${i + 1}`).slice(0, 80), url: serviceUrl(String(p.url || '').trim(), '补全 URL '), key: p.keyClear ? '' : String(p.key?.trim() || (type === (old.providers[i]?.type || 'custom') ? old.providers[i]?.key : '') || ''), secret: p.secretClear ? '' : String(p.secret?.trim() || (type === (old.providers[i]?.type || 'custom') ? old.providers[i]?.secret : '') || '')};
      });
    }
    services.setNetworkProxy?.(next.httpProxy);
    db.settings = next;save();res.json(safeSettings());
  });
  app.put('/api/settings/credential', (req, res) => {
    const b = bodyObject(req.body), value = typeof b.value === 'string' ? b.value.trim() : '';
    if (!value || value.length > 2000) throw Error('API Key 格式无效或为空');
    const next = structuredClone(db.settings);
    if (['googleKey', 'aiKey', 'verifyKey', 'verifySecret'].includes(b.name)) next[b.name] = value;
    else if (['providerKey', 'providerSecret'].includes(b.name)) {
      if (!Number.isInteger(b.index) || b.index < 0 || b.index > 2) throw Error('补全服务编号无效');
      const provider = bodyObject(b.provider), type = provider.type || 'custom';
      if (!['custom', 'hunter', 'tomba'].includes(type)) throw Error('补全服务类型无效');
      if (typeof provider.name !== 'string' || provider.name.length > 80 || typeof provider.url !== 'string') throw Error('补全服务设置无效');
      const url = type === 'custom' ? serviceUrl(provider.url.trim(), '补全 URL ') : '';
      const fallbackName = '服务 ' + (b.index + 1), old = next.providers[b.index] || {type: 'custom', name: fallbackName, url: '', key: '', secret: ''};
      next.providers[b.index] = {type, name: provider.name.trim() || fallbackName, url, key: b.name === 'providerKey' ? value : type === old.type ? old.key : '', secret: b.name === 'providerSecret' ? value : type === 'tomba' && type === old.type ? old.secret : ''};
    } else throw Error('密钥字段无效');
    db.settings = next;save();res.json(safeSettings());
  });
  app.post('/api/settings/test', async (_req, res, next) => {
    try {
      const c = structuredClone(db.settings);validateAi(c);
      const protocol = services.aiProtocol(c.aiUrl);
      const headers = {'Content-Type': 'application/json', ...(protocol === 'anthropic' ? {...(c.aiKey ? {'x-api-key': c.aiKey} : {}), 'anthropic-version': '2023-06-01'} : (c.aiKey ? {Authorization: `Bearer ${c.aiKey}`} : {}))};
      const body = protocol === 'anthropic'
        ? {model: c.aiModel, max_tokens: 16, messages: [{role: 'user', content: 'Reply OK.'}]}
        : {model: c.aiModel, messages: [{role: 'user', content: 'Reply OK.'}], max_tokens: 16};
      const response = await services.request(services.aiEndpoint(c.aiUrl), {method: 'POST', headers, body: JSON.stringify(body)});
      const data = JSON.parse(await services.limitedText(response));
      const valid = protocol === 'anthropic'
        ? Array.isArray(data?.content) && data.content.some(block => block?.type === 'text' && typeof block.text === 'string' && block.text)
        : typeof data?.choices?.[0]?.message?.content === 'string' && !!data.choices[0].message.content;
      if (!valid) throw Error(protocol === 'anthropic' ? '接口未返回兼容的 Anthropic Messages 响应' : '接口未返回兼容的 chat/completions 响应');
      res.json({ok: true, message: '连接成功，模型已返回响应'});
    } catch (e) {next(e);}
  });
  app.get('/api/jobs', (_req, res) => res.json(db.jobs.map(({leads, ...j}) => ({...j, count: leads.length}))));
  app.get('/api/jobs/:id', (req, res) => res.json(findJob(req.params.id)));
  async function run(job, config, controller, analyzeOnly = false) {
    const signal = controller.signal;
    const update = message => {job.message = message;job.updatedAt = new Date().toISOString();save();};
    try {
      signal.throwIfAborted();job.status = 'running';update(analyzeOnly ? '正在重新分析已有客户' : '正在搜索区域客户');
      if (job.input.demo) {
        if (!analyzeOnly) job.leads = services.demoLeads(job.input);
        else {const demos = services.demoLeads({...job.input, limit: 6});for (const lead of job.leads) {const demo = demos.find(d => d.id === lead.id);if (demo) lead.analysis = demo.analysis;}}
        job.total = job.leads.length;job.processed = job.leads.length;update('演示数据已生成，未调用外部服务');
      } else {
        if (!analyzeOnly && !job.input.imported) {
          const found = await services.searchPlaces(job.input, config, signal, (n, partial) => {if (partial) job.leads = partial;job.total = n;update(`已发现 ${n} 家客户`);});
          job.leads = found;
        }
        job.total = job.leads.length;save();
        for (const lead of job.leads) {
          signal.throwIfAborted();update(`${analyzeOnly ? '正在分析' : '正在研究'} ${lead.name}`);
          const stage = async (label, fn) => {
            try {await fn();} catch (e) {if (signal.aborted) throw e;lead.notes.push(`${label}失败 · ${cleanError(e, config)}`);job.warnings++;}
            save();
          };
          if (!analyzeOnly) {
            if (!job.input.imported) await stage('评论与照片', () => services.placeDetails(lead, config, signal));
            if (job.input.crawl) await stage('官网采集', () => services.crawlWebsite(lead, signal));
            if (job.input.enrich) await stage('瀑布式补全', () => services.enrich(lead, {...config, requireVerifiedEmails: job.input.verify}, signal));
            if (job.input.crawl) await stage('社媒公开资料', () => services.collectSocialProfiles?.(lead, signal));
            if (job.input.verify) for (const email of lead.emails) if (!(Date.parse(email.verificationCheckedAt || '') >= Date.parse(job.createdAt))) await stage('邮箱检查', () => services.verifyEmail(email, config, signal));
          }
          if (analyzeOnly || job.input.ai) await stage('AI 分析', async () => {lead.analysis = await services.analyzeLead(lead, job.input, config, signal);});
          if (!analyzeOnly) lead.collectedAt = new Date().toISOString();
          job.processed++;save();
        }
      }
      signal.throwIfAborted();job.status = 'completed';
      update(job.total ? `已完成 ${job.processed} 家客户${analyzeOnly ? '分析' : '研究'}${job.warnings ? `，有 ${job.warnings} 项警告，请查看客户详情` : ''}` : '未找到客户，请调整国家、区域或类目');
    } catch (e) {job.status = signal.aborted ? 'cancelled' : 'failed';update(signal.aborted ? '任务已取消，已有结果已保存' : cleanError(e, config));}
    finally {controllers.delete(job.id);save();}
  }
  app.post('/api/jobs', (req, res) => {
    const b = bodyObject(req.body);
    for (const k of ['country', 'region', 'category']) if (typeof b[k] !== 'string' || !b[k].trim() || b[k].length > 160) throw Error('请填写国家、区域和商品类目，每项最多 160 字');
    available();
    const limit = Number(b.limit ?? 20);
    if (!Number.isInteger(limit) || limit < 1 || limit > 60) throw Error('客户数量须为 1–60 的整数');
    const input = {country: b.country.trim(), region: b.region.trim(), category: b.category.trim(), icp: typeof b.icp === 'string' ? b.icp.slice(0, 6000) : '', limit, demo: b.demo === true, imported: false, crawl: b.crawl !== false, enrich: b.enrich !== false, verify: b.verify !== false, ai: b.ai !== false};
    const config = structuredClone(db.settings);
    if (!input.demo) {if (!config.googleKey) throw Error('请在设置中保存 Google Places API Key');if (input.ai) validateAi(config);}
    const job = {id: randomUUID(), input, status: 'queued', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), message: '等待启动', processed: 0, total: 0, warnings: 0, leads: []};
    db.jobs.unshift(job);save();const controller = new AbortController();controllers.set(job.id, controller);res.status(201).json(job);setImmediate(() => run(job, config, controller));
  });
  app.post('/api/jobs/import', async (req, res) => {
    available();
    importing = true;
    try {
    const imported = await normalizeAuthorizedImport(req.body, services);
    delete imported.input.googleWrittenLicense;
    const config = structuredClone(db.settings);
    if (imported.input.ai) validateAi(config);
    const job = {id: randomUUID(), input: imported.input, status: 'queued', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), message: '等待启动', processed: 0, total: imported.leads.length, warnings: 0, leads: imported.leads};
    db.jobs.unshift(job);save();
    const controller = new AbortController();controllers.set(job.id, controller);
    res.status(202).json(job);setImmediate(() => run(job, config, controller));
    } finally {importing = false;}
  });
  app.post('/api/jobs/browser', async (req, res) => {
    available();
    importing = true;
    try {
      const imported = await normalizeBrowserImport(req.body, services);
      const config = structuredClone(db.settings);
      if (imported.input.ai) validateAi(config);
      const job = {id: randomUUID(), input: imported.input, status: 'queued', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), message: '等待整理 Chrome 采集资料', processed: 0, total: imported.leads.length, warnings: 0, leads: imported.leads};
      db.jobs.unshift(job);save();
      const controller = new AbortController();controllers.set(job.id,controller);
      res.status(202).json(job);setImmediate(()=>run(job,config,controller));
    } finally {importing=false;}
  });
  app.post('/api/jobs/:id/analyze', (req, res) => {
    const job = findJob(req.params.id);available();
    if (!job.leads.length) throw Error('当前任务还没有可分析的客户');
    const config = structuredClone(db.settings);
    if (!job.input.demo) validateAi(config);
    if (req.body !== undefined) {
      const b = bodyObject(req.body);
      if ('icp' in b) {if (typeof b.icp !== 'string' || b.icp.length > 6000) throw Error('ICP 格式无效或超过 6000 字');job.input.icp = b.icp;}
    }
    job.processed = 0;job.total = job.leads.length;job.warnings = 0;job.status = 'queued';job.message = '等待重新分析';job.updatedAt = new Date().toISOString();save();
    const controller = new AbortController();controllers.set(job.id, controller);res.status(202).json(job);setImmediate(() => run(job, config, controller, true));
  });
  app.post('/api/jobs/:id/cancel', (req, res) => {const job = findJob(req.params.id), c = controllers.get(job.id);if (c) {job.status = 'cancelling';job.message = '正在取消';c.abort();save();}res.json({ok: true});});
  app.delete('/api/jobs/:id', (req, res) => {const job = findJob(req.params.id);if (controllers.has(job.id)) throw Error('请先取消正在运行的任务');db.jobs = db.jobs.filter(j => j.id !== job.id);save();res.json({ok: true});});
  app.get('/api/jobs/:id/export', async (req, res, next) => {try {const job = findJob(req.params.id), book = await exportWorkbook(structuredClone(job));res.set({'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="leads-${job.id.slice(0, 8)}.xlsx"`});res.send(Buffer.from(await book.xlsx.writeBuffer()));} catch (e) {next(e);}});
  app.use(express.static(path.join(root, 'public'), {etag: true}));
  app.use('/api', (_req, res) => res.status(404).json({error: '接口不存在'}));
  app.use((e, _req, res, _next) => res.status(e.status && e.status >= 400 && e.status <= 599 ? e.status : 400).json({error: cleanError(e)}));
  return {app, shutdown: () => {for (const c of controllers.values()) c.abort();}, getStore: () => structuredClone(db)};
}
function containsApiKey(url) {
  return [...url.searchParams.keys()].some(key => /^(?:key|api[_-]?key|x-goog-api-key)$/i.test(key)) ||
    /[?&#](?:key|api[_-]?key|x-goog-api-key)=|AIza[\w-]{35}/i.test(url.href);
}
export function safeCell(value) {
  // Map URLs can also occur in sources, author links and notes on other sheets.
  const s = String(value ?? '').replace(/https?:\/\/[^\s<>"']+/gi, link => {
    try {return containsApiKey(new URL(link)) ? '[已省略含密钥的链接]' : link;} catch {return link;}
  });
  return /^[\s]*[=+@-]/.test(s) ? "'" + s : s;
}
function publicExportUrl(value) {
  if (typeof value !== 'string' || !value) return '';
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || containsApiKey(url)) return '';
    return url.href;
  } catch {return '';}
}
function mapsExportUrl(value) {
  const safe = publicExportUrl(value);
  if (!safe) return '';
  try {
    const url = new URL(safe), host = url.hostname.toLowerCase();
    const googleHost = /^(?:maps|www)\.google\.(?:com|[a-z]{2}|(?:co|com)\.[a-z]{2})$/.test(host);
    if (host === 'maps.app.goo.gl' || host === 'goo.gl' && url.pathname.startsWith('/maps') || googleHost && (host.startsWith('maps.') || url.pathname.startsWith('/maps'))) return safe;
  } catch {}
  return '';
}
function addPhotoRows(sheet, job) {
  sheet.addRow(['客户名称', '照片链接（可能过期）', '作者署名', '作者链接', '作者头像链接（如有）', '地图来源', 'Google Places 照片引用（非网址）', '采集来源']);
  for (const lead of job.leads) {
    for (const photo of lead.photos || []) {
      if (!photo) continue;
      // A Places resource name cannot be opened directly and must never be expanded into a keyed media URL.
      const reference = typeof photo.name === 'string' && /^places\/[\w.-]+\/photos\/[\w.-]+$/.test(photo.name) ? photo.name : '';
      const direct = publicExportUrl(browserPhotoUrl(photo.url));
      if (!reference && !direct) continue;
      const authors = Array.isArray(photo.authors) ? photo.authors.filter(plainObject) : [];
      const map = mapsExportUrl(photo.source) || mapsExportUrl(lead.mapsUrl);
      const origin = reference ? 'Google Places' : photo.kind === 'browser' || job.input.browserImported ? 'Chrome 采集 Google Maps' : '';
      sheet.addRow([lead.name, direct, authors.map(a => a.displayName || '').join('\n'),
        authors.map(a => publicExportUrl(a.uri)).filter(Boolean).join('\n'), authors.map(a => publicExportUrl(a.photoUri)).filter(Boolean).join('\n'), map, reference, origin].map(safeCell));
    }
  }
}
function emailExportText(entry) {
 return [entry.email, entry.status, entry.source && `来源 ${entry.source}`, entry.verificationSource && `验证来源 ${entry.verificationSource}`, entry.verificationCode && `验证代码 ${entry.verificationCode}`, entry.verificationCheckedAt && `验证时间 ${entry.verificationCheckedAt}`, entry.verificationError && `验证错误 ${entry.verificationError}`, entry.verification?.pending && '异步验证待回查'].filter(Boolean).join(' | ');
}
function socialExportText(entry) {
 const followers = Number.isFinite(entry.followers) && entry.followers >= 0 ? `${entry.approximate ? '~' : ''}${entry.followers}` : '未知';
 return [entry.url, `粉丝 ${followers}`, entry.source && `来源 ${entry.source}`, entry.status && `状态 ${entry.status}`, entry.method && `方法 ${entry.method}`, entry.evidence && `证据 ${entry.evidence}`, entry.checkedAt && `检查时间 ${entry.checkedAt}`].filter(Boolean).join(' | ');
}
export async function exportWorkbook(job){
 const book=new ExcelJS.Workbook();book.creator='Local Lead Studio';book.created=new Date();
 const leads=book.addWorksheet('客户线索',{views:[{state:'frozen',ySplit:1}]});
 const headers=['客户名称','国家','地址','官网','地图','电话','WhatsApp（公开链接）','邮箱与状态','社媒与粉丝数','评分','ICP 匹配','评分依据','规模估算','规模置信度','AI 照片数量','下一步','数据来源','备注','采集时间'];
 leads.addRow(headers);
 for(const l of job.leads)leads.addRow([l.name,l.country,l.address,l.website,l.mapsUrl,l.phone,l.whatsapp.join('\n'),l.emails.map(emailExportText).join('\n'),l.socials.map(socialExportText).join('\n'),l.analysis?.score??'',l.analysis?.icpMatch,l.analysis?.rationale,l.analysis?.sizeEstimate||'未分析',l.analysis?.sizeConfidence||'',l.analysis?.photoCount??0,l.analysis?.nextAction,l.sources.join('\n'),l.notes.join('\n'),l.collectedAt||''].map(safeCell));
 const reviews=book.addWorksheet('评论与痛点');reviews.addRow(['客户名称','类型','内容','证据原文','证据已匹配','作者','评分','时间','来源']);
 for(const l of job.leads){for(const r of l.reviews)reviews.addRow([l.name,job.input.browserImported ? 'Chrome 采集评论' : job.input.imported ? '用户提供评论' : 'Google Places 抽样评论',r.text,'','',r.author,r.rating,r.time,r.source].map(safeCell));for(const p of l.analysis?.painPoints||[])reviews.addRow([l.name,'AI 痛点',p.pain,p.evidence,p.supported?'是':'否，请人工复核','','','',l.mapsUrl].map(safeCell));}
 const waterfall=book.addWorksheet('补全与验证');waterfall.addRow(['客户名称','类型','服务或邮箱','状态','新增邮箱或来源','验证代码','验证时间','验证错误','异步待回查']);
 for(const l of job.leads){for(const w of l.waterfall)waterfall.addRow([l.name,'瀑布补全',w.provider,w.status,w.addedEmails].map(safeCell));for(const e of l.emails)waterfall.addRow([l.name,'邮箱验证',e.email,e.status,e.verificationSource||e.source,e.verificationCode||'',e.verificationCheckedAt||'',e.verificationError||'',e.verification?.pending?'是':''].map(safeCell));}
 addPhotoRows(book.addWorksheet('照片与归属'), job);
 const info=book.addWorksheet('使用说明');for(const row of [['项目','内容'],['市场',`${job.input.country} / ${job.input.region} / ${job.input.category}`],['任务类型',job.input.browserImported?'Chrome 插件采集 Google Maps':job.input.imported?'用户导入授权数据':job.input.demo?'演示数据，非真实线索':'Google Places 采集'],['ICP',job.input.icp||'未定义'],['导出状态',job.status],['重要限制',job.input.imported?'评论与线索来自用户导入，来源和使用授权由用户负责核实。规模为 AI 估计，粉丝数尝试从公开社媒页面读取，也可通过自定义补全服务提供，可能因访问限制或近似显示而不准确。MX 存在不代表邮箱可投递。':'评论为 Google Places 抽样，可能无法反映全部客户意见。规模为 AI 估计，粉丝数尝试从公开社媒页面读取，也可通过自定义补全服务提供，可能因访问限制或近似显示而不准确。MX 存在不代表邮箱可投递。'],['隐私','数据保存在本机。采集和分析会访问已配置外部服务。'],['Google Maps 数据来源',job.input.browserImported?'来自 Chrome 插件读取的 Google Maps 公开页面。照片 URL 可能过期，照片不保存在本地。':'Google Places 的照片引用可能过期。链接列为空时，可通过地图来源查看商家公开照片。照片不保存在本地。'],['AI 提醒','网页和评论均不可信。模型结论需要人工复核。未匹配的评论引用会单独标记。']])info.addRow(row.map(safeCell));
 for(const sheet of book.worksheets){sheet.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};sheet.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF193C35'}};sheet.getRow(1).height=28;sheet.autoFilter={from:{row:1,column:1},to:{row:1,column:sheet.columnCount}};sheet.columns.forEach((c,i)=>{c.width=i===0?28:36;});sheet.eachRow((row,n)=>{row.alignment={vertical:'top',wrapText:true};if(n>1&&n%2===0)row.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF1F6F3'}};});}
 return book;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const {app,shutdown}=createApp(process.env.DATA_DIR||undefined);const port=Number(process.env.PORT||3210);const server=app.listen(port,'127.0.0.1',error=>{if(error)return;const address=server.address();if(address)console.log(`Local Lead Studio running at http://127.0.0.1:${address.port}`);});server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'端口已被占用，请关闭已有实例或设置 PORT。':e.message);process.exitCode=1;});for(const event of ['SIGINT','SIGTERM'])process.on(event,()=>{shutdown();server.close(()=>process.exit(0));});
}

