import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { categories, openLibrary } from './library.mjs';
import { applyMaterials, config, configureModel, modelSettings, review, verifyConnection } from './teacher.mjs';
import { example, shortExample, exampleReport, exampleMaterials } from './examples.mjs';

const dataDir = process.env.STUDIO_DATA_DIR || fileURLToPath(new URL('./data/', import.meta.url));
await mkdir(dataDir, { recursive: true });
const library = openLibrary(join(dataDir, 'studio.sqlite'));
modelSettings(library);
const collection = JSON.parse(await readFile(new URL('./content/public-essays.json', import.meta.url), 'utf8'));
if (collection.count < 100 || collection.documents.length !== collection.count) {
  throw new Error('公开范文语料未通过启动检查。请运行 npm run curate:essays 收集 110 篇来源可核验的原文。');
}
const seeded = library.seedOnce('public-essay-collection-2026-12-v1', collection.documents.map(doc => ({
  title: doc.title, category: 'essay', format: '网页', pages: [{ text: doc.text }],
  sourceUrl: doc.sourceUrl, published: doc.published, author: doc.author,
})));
console.log('已载入 ' + collection.count + ' 篇公开范文，新增 ' + seeded.added + ' 篇。');
const port = Number(process.env.PORT || 4782);
const allowedHosts = new Set(['127.0.0.1:' + port, 'localhost:' + port]);
const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
};

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function json(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function bytes(req, limit) {
  if (Number(req.headers['content-length']) > limit) fail(413, '超出大小限制。单份文件最多 20 MB。');
  const parts = [];
  let total = 0;
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    total += part.length;
    if (total > limit) {
      req.resume();
      fail(413, '超出请求大小限制。');
    }
    parts.push(part);
  }
  return Buffer.concat(parts);
}

async function body(req, limit = 128000) {
  if (!req.headers['content-type']?.startsWith('application/json')) fail(415, '请求格式应为 JSON。');
  const raw = await bytes(req, limit);
  let data;
  try {
    data = JSON.parse(raw.toString('utf8'));
  } catch {
    fail(400, '无法读取请求内容。');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, '请求格式错误。');
  return data;
}

function field(value, label, max, required = true) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (required && !text) fail(422, '请填写' + label + '。');
  if (text.length > max) fail(422, label + '最多 ' + max + ' 字符。');
  return text;
}

function category(value) {
  if (!Object.hasOwn(categories, value)) fail(422, '请选择资料分类。');
  return value;
}

function clean(text) {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\0/g, '').trim();
}

async function extract(file, extension) {
  try {
    if (extension === '.docx') {
      const { default: mammoth } = await import('mammoth');
      const { value } = await mammoth.extractRawText({ buffer: file });
      return [{ text: clean(value) }];
    }
    if (extension === '.pdf') {
      const { PDFParse } = await import('pdf-parse');
      const parser = new PDFParse({ data: new Uint8Array(file) });
      try {
        const result = await parser.getText();
        return result.pages.map(page => ({ text: clean(page.text), number: page.num }));
      } finally {
        await parser.destroy();
      }
    }
    if (file[0] === 255 && file[1] === 254) return [{ text: clean(new TextDecoder('utf-16le').decode(file)) }];
    if (file[0] === 254 && file[1] === 255) return [{ text: clean(new TextDecoder('utf-16be').decode(file)) }];
    try {
      return [{ text: clean(new TextDecoder('utf-8', { fatal: true }).decode(file)) }];
    } catch {
      return [{ text: clean(new TextDecoder('gb18030', { fatal: true }).decode(file)) }];
    }
  } catch {
    fail(422, '这份文件无法读取，请检查文件格式或尝试粘贴正文。');
  }
}

async function api(req, res, url) {
  const match = req.method + ' ' + url.pathname;
  if (match === 'GET /api/state') return json(res, {
    documents: library.list(), reports: library.history(), model: modelSettings(library),
    collection: { count: collection.count, title: collection.collection, description: collection.description, sourcePage: collection.sourcePage },
  });
  if (match === 'POST /api/settings/model') {
    const input = await body(req);
    const baseUrl = field(input.baseUrl, '模型基础 URI', 600);
    const name = field(input.model, '模型名称', 120);
    const apiKey = field(input.apiKey, 'API Key', 4096, false);
    if (typeof input.clearKey !== 'boolean') fail(422, '密钥清除选项无效。');
    if (apiKey && input.clearKey) fail(422, '请输入新密钥，或选择清除已有密钥。');
    const previous = modelSettings(library);
    const addressChanged = baseUrl.replace(/\/+$/, '') !== previous.baseUrl;
    const savedKey = apiKey || (addressChanged ? '' : library.getSetting('model.apiKey')) || '';
    const clearKey = input.clearKey || (!apiKey && (addressChanged || library.getSetting('model.clearKey') === '1'));
    const next = { baseUrl, model: name, savedKey, clearKey, apiKey };
    configureModel(next);
    library.setSettings({
      'model.baseUrl': baseUrl, 'model.name': name,
      'model.apiKey': clearKey ? '' : (apiKey || savedKey), 'model.clearKey': clearKey ? '1' : '0',
    });
    return json(res, { model: modelSettings(library) });
  }
  if (match === 'POST /api/settings/verify') return json(res, await verifyConnection());
  if (match === 'GET /api/examples') return json(res, { essay: example, short: shortExample, report: exampleReport, materials: exampleMaterials });
  const item = /^\/api\/(documents|reports)\/([a-f0-9-]+)$/.exec(url.pathname);
  if (item && req.method === 'GET') {
    const found = item[1] === 'documents' ? library.read(item[2]) : library.report(item[2]);
    if (!found) fail(404, '找不到这条记录。');
    return json(res, found);
  }
  if (item?.[1] === 'documents' && req.method === 'DELETE') {
    if (!library.remove(item[2])) fail(404, '找不到这份资料。');
    return json(res, { deleted: true });
  }
  if (match === 'POST /api/documents/text') {
    const { title, text, category: kind } = await body(req, 2400000);
    return json(res, library.add({
      title: field(title, '资料名称', 150), category: category(kind), format: '文本',
      pages: [{ text: clean(field(text, '资料正文', 600000)) }],
    }), 201);
  }
  if (match === 'POST /api/documents/file') {
    const name = field(url.searchParams.get('name'), '文件名', 180);
    const kind = category(url.searchParams.get('category'));
    const extension = extname(name).toLowerCase();
    if (!['.pdf', '.docx', '.txt', '.md'].includes(extension)) fail(415, '支持 PDF、DOCX、TXT 和 Markdown 文件。');
    const pages = await extract(await bytes(req, 20 * 1024 * 1024), extension);
    return json(res, library.add({
      title: name.slice(0, -extension.length), category: kind, format: extension.slice(1).toUpperCase(), pages,
    }), 201);
  }
  if (['POST /api/search', 'POST /api/materials'].includes(match)) {
    const { query, includeSamples } = await body(req);
    const question = field(query, '题目或主题', 2500);
    const sources = library.search(question, { includeSamples: includeSamples !== false });
    if (match === 'POST /api/search') return json(res, { sources });
    return json(res, await applyMaterials(question, sources));
  }
  if (match === 'POST /api/review') {
    const input = await body(req);
    if (!['essay', 'short'].includes(input.type)) fail(422, '请选择题型。');
    const draft = {
      type: input.type, question: field(input.question, '题目要求', 2500),
      material: field(input.material, '给定材料', 20000, false),
      answer: field(input.answer, '你的作答', 8000),
    };
    const sources = input.useLibrary === false ? [] : library.search(draft.question + ' ' + draft.material.slice(0, 450), {
      includeSamples: input.includeSamples !== false,
    });
    return json(res, library.saveReport(await review(draft, sources)), 201);
  }
  fail(404, '接口不存在。');
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  try {
    if (!allowedHosts.has(req.headers.host)) fail(403, '请使用本机的研习室地址。');
    const origin = req.headers.origin;
    if (origin && origin !== 'http://' + req.headers.host) fail(403, '请求来源不匹配。');
    const url = new URL(req.url, 'http://' + req.headers.host);
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET') fail(405, '请求方法不受支持。');
    const icon = /^\/icons\/([a-z0-9-]+\.svg)$/.exec(url.pathname);
    const asset = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css' }[url.pathname];
    if (!icon && !asset) fail(404, '页面不存在。');
    const file = icon ? 'node_modules/lucide-static/icons/' + icon[1] : 'public/' + asset;
    const content = await readFile(new URL(file, import.meta.url));
    res.writeHead(200, { 'Content-Type': contentTypes[extname(file)] });
    res.end(content);
  } catch (error) {
    if (error.status) return json(res, { error: error.message }, error.status);
    if (error.code === 'ENOENT') return json(res, { error: '文件不存在。' }, 404);
    console.error(error.name, error.code || '');
    return json(res, { error: '处理请求时遇到问题，请重试。' }, 500);
  }
});

server.listen(port, '127.0.0.1', () => console.log('申论研习室  http://127.0.0.1:' + port));
