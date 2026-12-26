import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {Window} from 'happy-dom';

const parserSource = await readFile(new URL('../chrome-extension/parser.js', import.meta.url), 'utf8');
const manifest = JSON.parse(await readFile(new URL('../chrome-extension/manifest.json', import.meta.url), 'utf8'));
const MAPS_URL = 'https://www.google.com/maps/place/Sample+Store/data=!4m2!3m1!1sstore-id';

function documentFixture(t, html = '') {
  const window = new Window({url: MAPS_URL, settings: {disableJavaScriptFileLoading: true, disableCSSFileLoading: true, enableImageFileLoading: false}});
  window.document.write(html);
  const context = vm.createContext({URL, Date});
  vm.runInContext(parserSource, context, {filename: 'chrome-extension/parser.js'});
  t.after(() => window.happyDOM.close());
  return {document: window.document, parser: context.XunKeMapsParser};
}

const plain = value => JSON.parse(JSON.stringify(value));

test('Chrome extension manifest uses MV3, a local service worker and an explicit Google Maps host scope', async () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.service_worker, 'background.js');
  assert.equal(manifest.action.default_popup, 'popup.html');
  assert.ok(manifest.permissions.includes('scripting'));
  assert.ok(manifest.permissions.includes('storage'));
  assert.equal(manifest.host_permissions.includes('<all_urls>'), false);
  assert.ok(manifest.host_permissions.includes('https://www.google.com/maps/*'));
  for (const file of [manifest.background.service_worker, manifest.action.default_popup, manifest.icons['128']]) assert.ok((await readFile(new URL('../chrome-extension/' + file, import.meta.url))).length, `Extension asset ${file} exists`);
});

test('Chrome Maps parser accepts Maps HTTPS pages and rejects unrelated or unsafe URLs', t => {
  const {parser} = documentFixture(t);
  assert.equal(parser.isMapsUrl(MAPS_URL), true);
  assert.equal(parser.isMapsUrl('https://maps.google.com/maps?cid=123'), true);
  for (const value of ['https://example.com/maps', 'https://www.google.com.attacker.example/maps', 'http://www.google.com/maps', 'https://www.google.com/search?q=maps', 'javascript:alert(1)', 'file:///maps']) assert.equal(parser.isMapsUrl(value), false, value);
  assert.equal(parser.url('javascript:alert(1)'), '');
  assert.equal(parser.url('https://user:pass@store.example'), '');
  assert.equal(parser.url('https://store.example/contact'), 'https://store.example/contact');
});

test('Chrome Maps parser deduplicates place cards by Maps identity and keeps accessible names', t => {
  const {document, parser} = documentFixture(t, `<div role="feed"><article role="article"><a aria-label="Sample Store" href="${MAPS_URL}"></a></article><a aria-label="Repeated" href="${MAPS_URL}"></a><a aria-label="Second Store" href="https://maps.google.com/maps?cid=456"></a><a href="https://attacker.example/maps/place/fake">Fake</a></div>`);
  const cards = plain(parser.cards(document));
  assert.equal(cards.length, 2);
  assert.equal(cards[0].name, 'Sample Store');
  assert.equal(cards[0].id, 'store-id');
  assert.equal(cards[1].id, '456');
});

test('Chrome Maps parser reads name, address, phone, redirected website, rating and review count', t => {
  const {document, parser} = documentFixture(t, `<main role="main"><h1 class="DUwDvf"> Sample Store </h1><button data-item-id="address"><span class="Io6YTe">10 Sample Road, London</span></button><button data-item-id="phone:tel:+441234567890"><span class="Io6YTe">+44 1234 567890</span></button><a data-item-id="authority" href="https://www.google.com/url?q=https%3A%2F%2Fstore.example%2Fcontact">Website</a><div class="F7nice"><span aria-hidden="true">4.7</span><span aria-label="1,234 reviews">(1,234)</span></div></main>`);
  const lead = plain(parser.parsePlace(document, MAPS_URL));
  assert.equal(lead.name, 'Sample Store');
  assert.equal(lead.address, '10 Sample Road, London');
  assert.equal(lead.phone, '+44 1234 567890');
  assert.equal(lead.website, 'https://store.example/contact');
  assert.equal(lead.rating, 4.7);
  assert.equal(lead.reviewCount, 1234);
  assert.equal(lead.mapsUrl, MAPS_URL);
  assert.equal(lead.source, 'chrome');
  assert.match(lead.collectedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(lead.emails, []);
  assert.deepEqual(lead.whatsapp, []);
});

test('Chrome Maps parser keeps distinct visible review evidence and caps it at twenty samples', t => {
  const reviews = Array.from({length: 24}, (_, i) => `<article data-review-id="r${i}"><span class="wiI7pd">Review evidence ${i}</span><span role="img" aria-label="3 stars"></span></article>`).join('');
  const {document, parser} = documentFixture(t, `<h1 class="DUwDvf">Sample</h1>${reviews}<article data-review-id="duplicate"><span class="wiI7pd">Review evidence 0</span></article><article data-review-id="hidden" hidden><span class="wiI7pd">Hidden review</span></article>`);
  const lead = plain(parser.parsePlace(document, MAPS_URL));
  assert.equal(lead.reviews.length, 20);
  assert.equal(lead.reviews[0].text, 'Review evidence 0');
  assert.equal(lead.reviews[0].rating, 3);
  assert.equal(lead.reviews[0].source, MAPS_URL);
  assert.equal(lead.reviews.some(review => review.text === 'Hidden review'), false);
});

test('Chrome Maps parser only collects visible allowed-host photos, ignores avatars and caps photos at twelve', t => {
  const photos = Array.from({length: 14}, (_, i) => `<img width="400" src="https://lh3.googleusercontent.com/photo-${i}" alt="Store ${i}">`).join('');
  const {document, parser} = documentFixture(t, `<main role="main"><h1 class="DUwDvf">Sample</h1><img src="https://example.com/tracker.png"><img width="30" src="https://lh3.googleusercontent.com/small"><img hidden width="400" src="https://lh3.googleusercontent.com/hidden"><div data-review-id="r1"><a href="https://www.google.com/maps/contrib/author"><img width="100" src="https://lh3.googleusercontent.com/avatar"></a></div>${photos}<img width="400" src="https://lh3.googleusercontent.com/photo-0"></main>`);
  const lead = plain(parser.parsePlace(document, MAPS_URL));
  assert.equal(lead.photos.length, 12);
  assert.equal(lead.photos[0].url, 'https://lh3.googleusercontent.com/photo-0');
  assert.equal(lead.photos[0].source, MAPS_URL);
  assert.equal(lead.photos[0].kind, 'visible_google_maps');
  assert.deepEqual(lead.photoUrls, lead.photos.map(photo => photo.url));
  assert.equal(lead.photos.some(photo => /small|hidden|avatar|tracker/.test(photo.url)), false);
});

test('Chrome Maps parser excludes photos outside the active business detail pane', t => {
  const {document, parser} = documentFixture(t, '<div role="feed"><img width="400" src="https://lh3.googleusercontent.com/outside-feed"></div><main role="main"><h1 class="DUwDvf">Sample</h1><img width="400" src="https://lh3.googleusercontent.com/inside-detail"></main>');
  const lead = plain(parser.parsePlace(document, MAPS_URL));
  assert.deepEqual(lead.photos.map(photo => photo.url), ['https://lh3.googleusercontent.com/inside-detail']);
});
test('Chrome Maps parser identifies captcha, unusual-traffic and consent pages without bypassing them', t => {
  const first = documentFixture(t, '<form id="captcha-form"></form>');
  assert.match(first.parser.blocked(first.document, MAPS_URL), /人机验证/);
  const second = documentFixture(t, '<p>Our systems have detected unusual traffic from your computer network</p>');
  assert.match(second.parser.blocked(second.document, MAPS_URL), /异常流量/);
  const third = documentFixture(t, '<title>Before you continue to Google</title>');
  assert.match(third.parser.blocked(third.document, MAPS_URL), /确认页/);
  assert.match(third.parser.blocked(third.document, 'https://accounts.google.com/signin'), /登录/);
  const fourth = documentFixture(t, '<h1 class="DUwDvf">Sample Store</h1>');
  assert.equal(fourth.parser.blocked(fourth.document, MAPS_URL), '');
});

test('Chrome Maps parser does not invent contacts, reviews or ratings when fields are missing', t => {
  const {document, parser} = documentFixture(t, '<h1 class="DUwDvf">Minimal Store</h1>');
  const lead = plain(parser.parsePlace(document, MAPS_URL));
  assert.equal(lead.name, 'Minimal Store');
  assert.equal(lead.rating, null);
  assert.equal(lead.website, '');
  assert.equal(lead.phone, '');
  for (const field of ['reviews', 'photos', 'emails', 'socials', 'whatsapp']) assert.deepEqual(lead[field], []);
});
