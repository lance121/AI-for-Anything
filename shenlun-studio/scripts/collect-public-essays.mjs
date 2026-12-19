import * as cheerio from 'cheerio';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const publisher = 'https://www.offcn.com';
const listPages = [
  new URL('shenlunpd/fanwen/', publisher),
  new URL('shenlunpd/fanwen/2.html', publisher),
  new URL('shenlunpd/fanwen/3.html', publisher),
];
const targetCount = 110;
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function html(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ShenlunStudy/1.0; personal research)' },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error('公开文章页面返回 HTTP ' + response.status + '：' + url);
  return response.text();
}

function parseIndex(markup, source) {
  const $ = cheerio.load(markup);
  return $('a').toArray().flatMap(element => {
    const title = $(element).text().replace(/\s+/gu, ' ').trim();
    const href = $(element).attr('href');
    if (!href || !/^申论范文[：:]/u.test(title)) return [];
    const url = new URL(href, source);
    if (url.hostname !== 'www.offcn.com' || !/^\/shenlunpd\/20\d{2}\/\d{4}\/\d+\.html$/u.test(url.pathname)) return [];
    return [{ title, url: url.href, sourceIndex: source.href }];
  });
}

function parseArticle(markup, listing) {
  const $ = cheerio.load(markup);
  const articleTitle = $('h1.zg_Htitle').text().replace('进入阅读模式', '').replace(/\s+/gu, ' ').trim();
  const paragraphs = $('.offcn_shocont p').toArray().map(p => $(p).text()
    .replace(/还在为考编竞争激烈发愁[\s\S]*$/u, '').replace(/\s+/gu, ' ').trim())
    .filter(text => text.length >= 48 && /\p{Script=Han}/u.test(text))
    .filter(text => !/^(?:综合分析|归纳概括|贯彻执行|提出对策|文章写作|分享到：)/u.test(text));
  const body = paragraphs.join('\n\n');
  const meta = $('body').text().match(/(20\d{2}-\d{2}-\d{2})\s+\d{2}:\d{2}:\d{2}\s*[|｜]?\s*来源：中公教育\s*([^|｜分享\n]{0,40})/u);
  const location = listing.url.match(/\/(20\d{2})\/(\d{2})(\d{2})\/\d+\.html$/u);
  const published = meta?.[1] ?? (location ? location[1] + '-' + location[2] + '-' + location[3] : '');
  if (!articleTitle.startsWith('申论范文') || paragraphs.length < 3 || body.length < 350) {
    throw new Error('文章页面缺少可验证的范文正文：' + listing.url);
  }
  return {
    title: articleTitle.replace(/\s+/gu, ' '), publisher: '中公教育', published,
    author: meta?.[2]?.trim() || '', sourceUrl: listing.url, listUrl: listing.sourceIndex,
    text: body, category: 'essay', format: '网页',
  };
}

const unique = new Map();
for (const source of listPages) {
  console.log('读取公开范文目录：' + source.href);
  for (const essay of parseIndex(await html(source), source)) unique.set(essay.url, essay);
  if (unique.size >= targetCount + 45) break;
  await sleep(500);
}

const essays = [...unique.values()];
if (essays.length < targetCount) throw new Error('找到的公开范文不足 ' + targetCount + ' 篇，目前为 ' + essays.length + ' 篇。');
console.log('目录已验证 ' + essays.length + ' 篇，开始逐篇核实正文和来源。');

const good = [];
const seenContent = new Set();
const seenUrls = new Set();
let completed = 0;
const chunkSize = 24;
for (let offset = 0; offset < essays.length && good.length < targetCount; offset += chunkSize) {
  const batch = essays.slice(offset, offset + chunkSize);
  const checked = new Array(batch.length);
  let next = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next < batch.length) {
      const index = next++;
      const article = batch[index];
      try {
        checked[index] = parseArticle(await html(article.url), article);
      } catch (error) {
        checked[index] = { error: error.message, url: article.url };
      }
      completed += 1;
      if (completed % 24 === 0) console.log('已核实 ' + completed + ' 篇，发现 ' + good.length + ' 篇不重复的有效全文。');
      await sleep(220);
    }
  }));

  for (const article of checked) {
    if (article.error) continue;
    const fingerprint = article.text.replace(/\s+/gu, ' ').trim();
    if (seenContent.has(fingerprint) || seenUrls.has(article.sourceUrl)) continue;
    seenContent.add(fingerprint);
    seenUrls.add(article.sourceUrl);
    good.push(article);
    if (good.length === targetCount) break;
  }
}
if (good.length !== targetCount) throw new Error('经正文质量与重复检查后仅剩 ' + good.length + ' 篇，未达到 ' + targetCount + ' 篇。');

const output = fileURLToPath(new URL('../content/public-essays.json', import.meta.url));
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify({
  collection: '中公教育公开申论范文精选练习语料',
  researchedAt: new Date().toISOString(),
  sourcePage: 'https://www.offcn.com/shenlunpd/fanwen/',
  count: good.length,
  description: '从中公教育申论范文栏目目录中逐篇核对题目、文章全文、发布时间及原文链接。公开教学范文供个人学习练笔，不是官方阅卷标准答案，也非保证得分的官方范文。',
  documents: good,
}, null, 2) + '\n', 'utf8');

console.log('已保存 ' + good.length + ' 篇可追溯的范文全文。');
