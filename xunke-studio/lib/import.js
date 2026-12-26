import {randomUUID} from 'node:crypto';

const plainObject = value => value && typeof value === 'object' && !Array.isArray(value);
const list = (value, label, max = 20) => {
  if (value === undefined || value === null || value === '') return [];
  const values = Array.isArray(value) ? value : [value];
  if (values.length > max) throw Error(`${label}过多`);
  return values;
};
const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const socialHost = /(^|\.)(instagram\.com|facebook\.com|linkedin\.com|tiktok\.com|youtube\.com|x\.com|twitter\.com)$/;

function safeMapsUrl(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || value.length > 2000) throw Error('地图链接无效');
  let u;
  try {u = new URL(value.trim());} catch {throw Error('地图链接无效');}
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw Error('地图链接须使用 HTTP/HTTPS');
  const host = u.hostname.toLowerCase();
  const googleHost = /^(?:maps|www)\.google\.(?:com|[a-z]{2}|(?:co|com)\.[a-z]{2})$/.test(host);
  const allowed = host === 'maps.app.goo.gl' || host === 'goo.gl' && u.pathname.startsWith('/maps') || googleHost && (host.startsWith('maps.') || u.pathname.startsWith('/maps'));
  if (!allowed) throw Error('地图链接须为 Google Maps 链接');
  u.hash = '';
  return u.href;
}
function safeSocial(value) {
  const raw = typeof value === 'string' ? value : plainObject(value) ? value.url : '';
  if (typeof raw !== 'string' || raw.length > 2000) return '';
  try {
    const u = new URL(raw.trim());
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || !socialHost.test(u.hostname.toLowerCase())) return '';
    u.hash = '';
    return u.href;
  } catch {return '';}
}
function safeWhatsapp(value) {
  if (typeof value !== 'string' || value.length > 2000) return '';
  try {
    const u = new URL(value.trim());
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || !['wa.me', 'api.whatsapp.com', 'web.whatsapp.com'].includes(u.hostname.toLowerCase())) return '';
    u.hash = '';
    return u.href;
  } catch {return '';}
}

export async function normalizeAuthorizedImport(payload, services) {
  if (!plainObject(payload)) throw Error('请求内容必须为 JSON 对象');
  if (payload.authorizedData !== true) throw Error('请确认导入数据由你提供或获授权，可用于本地整理、AI 分析及 Excel 导出');
  const market = plainObject(payload.market) ? payload.market : payload;
  for (const key of ['country', 'region', 'category']) if (typeof market[key] !== 'string' || !market[key].trim() || market[key].length > 160) throw Error('请填写有效的国家、区域和商品类目');
  if (!Array.isArray(payload.leads) || payload.leads.length < 1 || payload.leads.length > 60) throw Error('导入线索须为 1–60 条');
  const leads = [];
  for (let index = 0; index < payload.leads.length; index++) {
    const raw = payload.leads[index];
    if (!plainObject(raw)) throw Error(`导入线索第 ${index + 1} 条格式无效`);
    const name = text(raw.name, 200);
    if (!name) throw Error(`导入线索第 ${index + 1} 条缺少客户名称`);
    const rawSource = text(raw.source, 280);
    const source = rawSource ? `用户提供来源：${rawSource}` : '用户提供来源：未注明';
    let website = '';
    if (raw.website !== undefined && raw.website !== null && raw.website !== '') {
      if (typeof raw.website !== 'string' || raw.website.length > 2000) throw Error('官网 URL 无效');
      try {const u = await services.publicUrl(raw.website.trim());u.hash = '';website = u.href;} catch {throw Error(`第 ${index + 1} 条官网须为可公开访问的 HTTP/HTTPS 网址`);}
    }
    const mapsUrl = safeMapsUrl(raw.mapsUrl);
    const emailItems = [...list(raw.email, '邮箱'), ...list(raw.emails, '邮箱')];
    const emails = [];
    for (const item of emailItems) {
      const email = typeof item === 'string' ? item.trim() : plainObject(item) ? text(item.email, 254) : '';
      if (!email || !services.emailFormat(email) || emails.some(e => e.email.toLowerCase() === email.toLowerCase())) continue;
      emails.push({email, source, status: '用户导入，未验证'});
    }
    const socials = [];
    for (const item of [...list(raw.social, '社媒', 20), ...list(raw.socials, '社媒', 20)]) {
      const url = safeSocial(item);
      if (!url) continue;
      const followers = plainObject(item) && Number.isSafeInteger(item.followers) && item.followers >= 0 ? item.followers : null;
      const found = socials.find(s => s.url === url);
      if (found) {if (followers !== null) found.followers = followers;} else socials.push({url, followers, source});
    }
    const whatsapp = [...new Set([...list(raw.whatsapp, 'WhatsApp', 20).map(safeWhatsapp).filter(Boolean)])];
    const reviewItems = [...list(raw.review, '评论', 20), ...list(raw.reviews, '评论', 20)];
    const reviews = reviewItems.map(item => {
      const value = typeof item === 'string' ? {text: item} : plainObject(item) ? item : {};
      const review = text(value.text, 4000);
      if (!review) return null;
      return {text: review, rating: Number.isFinite(value.rating) && value.rating >= 1 && value.rating <= 5 ? value.rating : null, author: '用户导入', authorUrl: '', time: '', source};
    }).filter(Boolean);
    leads.push({id: randomUUID(), name, address: text(raw.address, 500), country: market.country.trim(), website, phone: text(raw.phone, 100), mapsUrl, rating: null, reviewCount: reviews.length, businessStatus: '', location: null, reviews, photos: [], attributions: [], emails, whatsapp, socials, sources: [source], notes: ['用户导入授权数据；未通过 Google Places 采集'], waterfall: [], analysis: null});
  }
  const limit = Number(payload.limit ?? leads.length);
  if (!Number.isInteger(limit) || limit < 1 || limit > 60) throw Error('客户数量须为 1–60 的整数');
  return {
    market: {country: market.country.trim(), region: market.region.trim(), category: market.category.trim()},
    leads,
    input: {country: market.country.trim(), region: market.region.trim(), category: market.category.trim(), icp: typeof payload.icp === 'string' ? payload.icp.slice(0, 6000) : '', limit: Math.min(limit, leads.length), demo: false, imported: true, authorizedData: true, crawl: payload.crawl !== false, enrich: payload.enrich !== false, verify: payload.verify !== false, ai: payload.ai !== false},
  };
}

export function browserPhotoUrl(value) {
  if (typeof value !== 'string' || value.length > 6000) return '';
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || !/(^|\.)(googleusercontent\.com|ggpht\.com)$/.test(url.hostname.toLowerCase())) return '';
    url.hash = '';
    return url.href;
  } catch { return ''; }
}
export async function normalizeBrowserImport(payload, services) {
  if (!plainObject(payload) || payload.source !== 'chrome' || payload.ownerAuthorized !== true) throw Error('Chrome 采集数据格式无效');
  const normalized = await normalizeAuthorizedImport({...payload, authorizedData: true}, services);
  normalized.input.browserImported = true;
  normalized.input.dataSource = 'chrome';
  for (let index=0;index<normalized.leads.length;index++) {
    const lead=normalized.leads[index], raw=payload.leads[index];
    const source=lead.mapsUrl || 'Chrome 浏览器采集 Google Maps';
    lead.sources=[...new Set([source,...lead.sources])];
    lead.notes=['Chrome 浏览器采集的公开页面资料，评论与照片仅限当前可见或已加载内容'];
    lead.rating=Number.isFinite(raw.rating)&&raw.rating>=0&&raw.rating<=5?raw.rating:null;
    lead.reviewCount=Number.isSafeInteger(raw.reviewCount)&&raw.reviewCount>=0?raw.reviewCount:lead.reviews.length;
    const photos=[...list(raw.photos,'照片',20),...list(raw.photoUrls,'照片',20)];
    lead.photos=[...new Map(photos.map(item=>{const entry=typeof item==='string'?{url:item}:plainObject(item)?item:{};const url=browserPhotoUrl(entry.url);return url?[url,{name:'Chrome 可见照片',url,source,kind:'browser',alt:text(entry.alt,300),authors:[]}]:null;}).filter(Boolean)).values()].slice(0,12);
    const reviews=[...list(raw.review,'评论',20),...list(raw.reviews,'评论',20)];
    lead.reviews=reviews.map(item=>{const entry=typeof item==='string'?{text:item}:plainObject(item)?item:{};return {text:text(entry.text,4000),rating:Number.isFinite(entry.rating)&&entry.rating>=1&&entry.rating<=5?entry.rating:null,author:text(entry.author,200)||'Chrome 页面公开评论',authorUrl:safeSocial(entry.authorUrl)||'',time:text(entry.time,120),source};}).filter(entry=>entry.text);
    for(const email of lead.emails) email.source=source;
    for(const social of lead.socials) social.source=source;
  }
  return normalized;
}
