import { test } from 'node:test';
import assert from 'node:assert/strict';
import { companyDomain, nativeProvider, nativeVerify, verificationStatus } from '../lib/providers.js';

const response = data => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
test('company domain rejects missing websites, IP addresses and unsupported protocols', () => {
  assert.equal(companyDomain('https://www.company.example/store'), 'company.example');
  for (const value of ['', 'broken', 'javascript:alert(1)', 'http://127.0.0.1', 'http://local.local']) assert.equal(companyDomain(value), '');
});
test('Hunter domain search uses documented endpoint and keeps key in header', async () => {
  const result = await nativeProvider({ website: 'https://www.shop.example' }, { type: 'hunter', key: 'secret-key' }, undefined, async (url, options) => {
    assert.equal(url.origin, 'https://api.hunter.io');
    assert.equal(url.pathname, '/v2/domain-search');
    assert.equal(url.searchParams.get('domain'), 'shop.example');
    assert.equal(url.href.includes('secret-key'), false);
    assert.equal(options.headers['X-API-KEY'], 'secret-key');
    return response({ data: { emails: [{ value: 'sales@shop.example' }] } });
  });
  assert.equal(result.emails[0].email, 'sales@shop.example');
});
test('Tomba domain search uses both documented auth headers', async () => {
  const result = await nativeProvider({ website: 'https://shop.example' }, { type: 'tomba', key: 'key', secret: 'secret' }, undefined, async (url, options) => {
    assert.equal(url.pathname, '/v1/domain-search');
    assert.equal(options.headers['X-Tomba-Secret'], 'secret');
    return response({ data: { emails: [{ email: 'team@shop.example' }] } });
  });
  assert.equal(result.emails[0].email, 'team@shop.example');
});
test('missing domain never invokes the native API and missing credentials fail clearly', async () => {
  const result = await nativeProvider({ website: '' }, { type: 'hunter', key: 'key' }, undefined, () => { throw Error('must not call'); });
  assert.equal(result.emails.length, 0);
  await assert.rejects(nativeProvider({ website: '' }, { type: 'tomba', key: 'key' }), /Secret/);
});
test('verification preserves catch-all and risky statuses as unconfirmed', () => {
  assert.equal(verificationStatus('valid', true), 'catch_all');
  assert.equal(verificationStatus('accept_all'), 'catch_all');
  assert.equal(verificationStatus('webmail'), 'unknown');
  assert.equal(verificationStatus('disposable'), 'unknown');
  assert.equal(verificationStatus('invalid'), 'invalid');
});
test('Hunter 202 is recorded as pending without pretending valid', async () => {
  const result = await nativeVerify('team@shop.example', { verifyType: 'hunter', verifyKey: 'key' }, undefined, async () => new Response('', { status: 202 }));
  assert.equal(result.status, 'unknown');
  assert.equal(result.providerStatus, 'pending');
});
test('Tomba nested verifier response is normalized conservatively', async () => {
  const result = await nativeVerify('team@shop.example', { verifyType: 'tomba', verifyKey: 'key', verifySecret: 'secret' }, undefined, async url => {
    assert.equal(url.searchParams.get('email'), 'team@shop.example');
    return response({ data: { email: { status: 'valid', accept_all: true, score: 90 } } });
  });
  assert.equal(result.status, 'catch_all');
});
test('native HTTP errors and malformed response never echo server bodies or keys', async () => {
  const p = { type: 'hunter', key: 'private-secret' };
  await assert.rejects(nativeProvider({ website: 'https://shop.example' }, p, undefined, async () => new Response('private-secret', { status: 401 })), /HTTP 401/);
  await assert.rejects(nativeProvider({ website: 'https://shop.example' }, p, undefined, async () => response({ data: null })), /邮箱列表/);
});
