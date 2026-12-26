import * as cheerio from 'cheerio';

const supportedHost = /(^|\.)(instagram\.com|facebook\.com|linkedin\.com|tiktok\.com|youtube\.com|x\.com|twitter\.com)$/;
const text = (value, limit = 500) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '';
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};

export function socialProfileUrl(value) {
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !supportedHost.test(url.hostname.toLowerCase())) return null;
    url.hash = '';
    // Remove tracking parameters while keeping profile identifiers such as Facebook's id.
    for (const key of [...url.searchParams.keys()]) if (/^(utm_|fbclid$|igsh|ref$|s$|t$)/i.test(key)) url.searchParams.delete(key);
    return url;
  } catch { return null; }
}

export function parseFollowerNumber(value) {
  if (Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value !== 'string') return null;
  const match = value.replace(/[\u00a0\u202f]/g, ' ').trim().match(/^([\d][\d\s.,]*?)\s*(k|m|b|万|萬|亿|億)?$/i);
  if (!match) return null;
  let number = match[1].replace(/\s/g, '');
  const suffix = (match[2] || '').toLowerCase();
  if (suffix) {
    if (/^[\d]+,[\d]{1,2}$/.test(number)) number = number.replace(',', '.');
    else number = number.replaceAll(',', '');
    if (!/^\d+(\.\d+)?$/.test(number)) return null;
  } else {
    if (/^\d{1,3}(,\d{3})+$/.test(number)) number = number.replaceAll(',', '');
    else if (/^\d{1,3}(\.\d{3})+$/.test(number)) number = number.replaceAll('.', '');
    else if (!/^\d+$/.test(number)) return null;
  }
  const multiplier = ({k: 1000, m: 1000000, b: 1000000000, '万': 10000, '萬': 10000, '亿': 100000000, '億': 100000000})[suffix] || 1;
  const result = Number(number) * multiplier;
  return Number.isSafeInteger(Math.round(result)) && result >= 0 ? Math.round(result) : null;
}

function fromText(value, source) {
  const clean = text(value, 4000);
  const patterns = [
    /([\d][\d.,\s]*\s*(?:[KMB]|万|萬|亿|億)?)\s*(?:followers|subscribers|位粉丝|個追蹤者|名追蹤者|粉丝|粉絲|位訂閱者|位订阅者|订阅者|訂閱者)/i,
    /(?:followers|subscribers|粉丝|粉絲|追蹤者|订阅者|訂閱者)\s*[:：]?\s*([\d][\d.,\s]*\s*(?:[KMB]|万|萬|亿|億)?)/i,
  ];
  for (const pattern of patterns) {
    const match = clean.match(pattern);
    if (!match) continue;
    const followers = parseFollowerNumber(match[1]);
    if (followers !== null) return {followers, evidence: match[0].trim().slice(0, 180), method: source, approximate: /[KMB万萬亿億]/i.test(match[1])};
  }
  return null;
}
function handleFor(url) {
  const path = url.pathname.split('/').filter(Boolean);
  return String(path[0] === 'in' || path[0] === 'company' ? path[1] : path[0] || '').replace(/^@/, '').toLowerCase();
}
function sameHandle(value, expected) {return typeof value === 'string' && value.replace(/^@/, '').toLowerCase() === expected;}
function fromJsonProfile(data, url) {
  const expected = handleFor(url), host = url.hostname.toLowerCase();
  const candidates = [];
  if (/instagram\.com$/.test(host)) {
    for (const user of [data?.data?.user, data?.graphql?.user, data?.user]) if (sameHandle(user?.username, expected)) candidates.push([user.edge_followed_by?.count ?? user.follower_count, 'Instagram 公开资料字段']);
  }
  if (/tiktok\.com$/.test(host)) {
    for (const info of [data?.__DEFAULT_SCOPE__?.['webapp.user-detail']?.userInfo, data?.props?.pageProps?.userInfo, data?.userInfo]) if (sameHandle(info?.user?.uniqueId, expected)) candidates.push([info?.stats?.followerCount, 'TikTok 公开资料字段']);
    for (const [id, user] of Object.entries(object(data?.UserModule?.users))) if (sameHandle(user?.uniqueId, expected)) candidates.push([data?.UserModule?.stats?.[id]?.followerCount, 'TikTok 公开资料字段']);
  }
  if (/(?:x|twitter)\.com$/.test(host)) {
    for (const result of [data?.data?.user?.result, data?.user?.result]) if (sameHandle(result?.legacy?.screen_name, expected)) candidates.push([result?.legacy?.followers_count, 'X 公开资料字段']);
  }
  for (const [value, method] of candidates) {
    const followers = parseFollowerNumber(value);
    if (followers !== null) return {followers, evidence: `followers = ${followers}`, method, approximate: false};
  }
  return null;
}
function fromJsonLd(data, url) {
  const entities = Array.isArray(data) ? data : [data];
  for (const entity of entities) {
    if (!entity || typeof entity !== 'object') continue;
    // Follow counters on a page's named organization/person describe its profile.
    // Ignore ratings, likes, views and all unrelated interaction types.
    const identity = Array.isArray(entity['@type']) ? entity['@type'] : [entity['@type']];
    const entityUrl = socialProfileUrl(entity.url || entity['@id']);
    const profileType = identity.some(type => /^(Person|Organization|ProfilePage|SocialMediaPosting)$/.test(String(type)));
    const target = entity.mainEntity && typeof entity.mainEntity === 'object' ? entity.mainEntity : entity;
    if (profileType && !identity.includes('SocialMediaPosting') && (!entityUrl || entityUrl.pathname.replace(/\/$/, '') === url.pathname.replace(/\/$/, ''))) {
      const counters = Array.isArray(target.interactionStatistic) ? target.interactionStatistic : [target.interactionStatistic];
      for (const counter of counters) {
        const type = typeof counter?.interactionType === 'string' ? counter.interactionType : counter?.interactionType?.['@type'];
        if (!/(?:^|\/)(?:FollowAction|SubscribeAction)$/.test(type || '')) continue;
        const followers = parseFollowerNumber(counter.userInteractionCount);
        if (followers !== null) return {followers, evidence: `${type} userInteractionCount = ${followers}`, method: '公开 JSON-LD', approximate: false};
      }
    }
    if (Array.isArray(entity['@graph'])) {
      const found = fromJsonLd(entity['@graph'], url);
      if (found) return found;
    }
  }
  return null;
}

export function extractFollowerCount(html, profileUrl) {
  const url = socialProfileUrl(profileUrl);
  if (!url || typeof html !== 'string') return null;
  const $ = cheerio.load(html);
  const title = text($('title').text());
  if (/^(?:log in|login|sign in|登录|登入|security check|access denied|just a moment)/i.test(title)) return null;
  for (const selector of ['meta[property="og:description"]', 'meta[name="description"]', 'meta[property="twitter:description"]', 'meta[name="twitter:description"]']) {
    const found = fromText($(selector).attr('content') || '', '公开页面描述');
    if (found) return found;
  }
  for (const script of $('script').toArray().slice(0, 150)) {
    const raw = $(script).html() || '';
    if (raw.length > 1500000) continue;
    let data;
    try {data = JSON.parse(raw);} catch {continue;}
    const found = String($(script).attr('type')).toLowerCase() === 'application/ld+json' ? fromJsonLd(data, url) : fromJsonProfile(data, url);
    if (found) return found;
  }
  $('script,style,noscript,nav,footer').remove();
  // Only inspect the profile's main header. General body text may contain other accounts.
  for (const selector of ['[data-e2e="followers-count"]', '#subscriber-count', '[itemprop="subscriberCount"]']) {
    const elements = $(selector);
    if (elements.length !== 1) continue;
    const value = elements.attr('content') || elements.text();
    const followers = parseFollowerNumber(text(value));
    if (followers !== null) return {followers, evidence: text(value, 180), method: '公开粉丝数字段', approximate: /[KMB万萬亿億]/i.test(value)};
    const found = fromText(value, '公开粉丝数字段');
    if (found) return found;
  }
  if ($('main header').length === 1) return fromText($('main header').text(), '公开个人资料标题区');
  return null;
}

export async function collectSocialProfiles(lead, signal, deps = {}) {
  const {getPage} = deps;
  if (typeof getPage !== 'function') throw Error('社媒资料读取器未配置');
  const seen = new Set();
  for (const social of (Array.isArray(lead.socials) ? lead.socials : []).slice(0, 6)) {
    signal?.throwIfAborted();
    if (Number.isFinite(social.followers) && social.followers >= 0) continue;
    const url = socialProfileUrl(social.url);
    if (!url || seen.has(url.href)) continue;
    seen.add(url.href);
    social.checkedAt = new Date().toISOString();
    try {
      const page = await getPage(url.href, signal);
      const finalUrl = socialProfileUrl(page.url);
      if (!finalUrl || finalUrl.hostname.replace(/^www\./, '') !== url.hostname.replace(/^www\./, '') || /\/login(?:\/|$)|\/accounts\/(?:login|signup)|\/checkpoint|\/challenge|\/auth\//i.test(finalUrl.pathname)) throw Error('登录或验证页面');
      const count = extractFollowerCount(page.html, finalUrl.href);
      if (count) {
        Object.assign(social, count, {status: '已读取公开粉丝数', source: finalUrl.href});
      } else social.status = '公开页面未提供可识别粉丝数';
    } catch (error) {
      signal?.throwIfAborted();
      social.status = '公开页面不可读取，粉丝数未知';
    }
  }
}

