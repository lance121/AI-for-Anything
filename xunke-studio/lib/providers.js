import net from 'node:net';

// Credentials use headers so they never appear in saved source URLs.
export function providerSource(type) {
  return type === 'hunter' ? 'https://api.hunter.io/v2/domain-search' : 'https://api.tomba.io/v1/domain-search';
}

export function companyDomain(website) {
  try {
    const url = new URL(website);
    const domain = url.hostname.replace(/^www\./i, '').toLowerCase();
    if (!['http:', 'https:'].includes(url.protocol) || net.isIP(domain) || !domain.includes('.') || domain.endsWith('.local') || domain.endsWith('.localhost')) return '';
    return domain;
  } catch { return ''; }
}

async function apiGet(url, headers, signal, fetcher) {
  signal?.throwIfAborted();
  const timer = AbortSignal.timeout(30000);
  let res;
  try {
    res = await fetcher(url, { headers, redirect: 'error', signal: signal ? AbortSignal.any([signal, timer]) : timer });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('邮箱服务连接失败，请检查网络或 API 配置');
  }
  if (!res.ok) { await res.body?.cancel(); throw new Error(`邮箱服务请求失败（HTTP ${res.status}）`); }
  if (res.status === 202) { await res.body?.cancel(); return { pending: true }; }
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > 1500000) throw new Error('邮箱服务响应过大');
      chunks.push(Buffer.from(part.value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new Error('邮箱服务返回了无效 JSON'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('邮箱服务响应格式不正确');
  return data;
}

function credentials(type, key, secret) {
  if (!key) throw new Error('请填写邮箱服务 API Key');
  if (type === 'hunter') return { 'X-API-KEY': key };
  if (type === 'tomba') {
    if (!secret) throw new Error('Tomba 需要同时填写 API Key 和 Secret');
    return { 'X-Tomba-Key': key, 'X-Tomba-Secret': secret };
  }
  throw new Error('不支持的原生邮箱服务');
}

export async function nativeProvider(lead, provider, signal, fetcher = globalThis.fetch) {
  const headers = credentials(provider.type, provider.key, provider.secret);
  const domain = companyDomain(lead.website);
  // Avoid company-name guesses that could attribute another company's contacts to this lead.
  if (!domain) return { emails: [], socials: [], whatsapp: [], skipped: '缺少官网域名，未调用邮箱服务' };
  const url = new URL(providerSource(provider.type));
  url.searchParams.set('domain', domain);
  url.searchParams.set('limit', '10');
  const response = await apiGet(url, headers, signal, fetcher);
  if (!response.data || !Array.isArray(response.data.emails)) throw new Error('邮箱服务未返回预期的邮箱列表');
  const emails = response.data.emails.slice(0, 20).filter(item => item && typeof item === 'object').map(item => ({
    email: String(provider.type === 'hunter' ? item.value || '' : item.email || ''),
    source: providerSource(provider.type),
  }));
  return { emails, socials: [], whatsapp: [] };
}

export function verificationStatus(raw, acceptAll = false) {
  const status = String(raw || 'unknown').toLowerCase();
  if (acceptAll || ['accept_all', 'catch_all'].includes(status)) return 'catch_all';
  if (status === 'valid') return 'valid';
  if (status === 'invalid') return 'invalid';
  return 'unknown';
}

export async function nativeVerify(email, config, signal, fetcher = globalThis.fetch) {
  const type = config.verifyType;
  const headers = credentials(type, config.verifyKey, config.verifySecret);
  const base = type === 'hunter' ? 'https://api.hunter.io/v2/email-verifier' : 'https://api.tomba.io/v1/email-verifier';
  const url = new URL(base);
  url.searchParams.set('email', email);
  const response = await apiGet(url, headers, signal, fetcher);
  if (response.pending) return { status: 'unknown', providerStatus: 'pending', source: base };
  const data = type === 'hunter' ? response.data : response.data?.email;
  if (!data || typeof data !== 'object') throw new Error('邮箱验证服务响应缺少结果');
  return {
    status: verificationStatus(data.status, data.accept_all === true),
    providerStatus: String(data.status || 'unknown'),
    source: base,
    verifiedAt: new Date().toISOString(),
    // Only retain known useful fields, never echo the whole provider response or request metadata.
    score: typeof data.score === 'number' ? data.score : null,
  };
}
