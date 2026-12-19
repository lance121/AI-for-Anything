import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { exampleDocs } from './examples.mjs';

export const categories = { essay: '范文', terms: '规范词', news: '时政摘要', other: '其他资料' };
const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
const stopWords = new Set(['我们', '自己', '需要', '根据', '要求', '以下', '一篇', '什么', '内容', '进行', '一个', '如何', '为主', '主题', '以其', '可以', '材料', '资料', '议论文', '题目', '答题', '自拟', '标题', '概括', '具体', '做法', '申论', '范文', '字以']);

function words(text) {
  return [...segmenter.segment(text.toLowerCase())]
    .filter(({ isWordLike, segment }) => isWordLike && segment.length > 1 && !stopWords.has(segment))
    .map(({ segment }) => segment);
}

function bigrams(text) {
  const terms = [];
  for (const run of text.match(/\p{Script=Han}+/gu) ?? []) {
    for (let i = 0; i < run.length - 1; i += 1) {
      const pair = run.slice(i, i + 2);
      if (!stopWords.has(pair)) terms.push(pair);
    }
  }
  return terms;
}

function excerpts(text) {
  const pieces = text.match(/[^。！？；\n]{1,419}[。！？；\n]?|[。！？；\n]/gu) ?? [text];
  const chunks = [];
  let buffer = '';
  for (const piece of pieces) {
    if (buffer.length + piece.length > 420 && buffer.trim()) {
      chunks.push(buffer.trim());
      buffer = '';
    }
    buffer += piece;
  }
  if (buffer.trim()) chunks.push(buffer.trim());
  return chunks;
}

export function openLibrary(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 4000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL, format TEXT NOT NULL,
      fingerprint TEXT NOT NULL UNIQUE, sample INTEGER NOT NULL, created TEXT NOT NULL, chars INTEGER NOT NULL,
      source_url TEXT NOT NULL DEFAULT '', published TEXT NOT NULL DEFAULT '', author TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS passages (
      id INTEGER PRIMARY KEY, doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      ordinal INTEGER NOT NULL, page INTEGER, text TEXT NOT NULL
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS passage_search USING fts5(terms, pairs);
    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY, created TEXT NOT NULL, question TEXT NOT NULL,
      type TEXT NOT NULL, score INTEGER NOT NULL, payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  if (!db.prepare('PRAGMA table_info(documents)').all().some(column => column.name === 'source_url')) {
    db.exec("ALTER TABLE documents ADD COLUMN source_url TEXT NOT NULL DEFAULT ''");
  }
  const existingColumns = new Set(db.prepare('PRAGMA table_info(documents)').all().map(column => column.name));
  if (!existingColumns.has('published')) db.exec("ALTER TABLE documents ADD COLUMN published TEXT NOT NULL DEFAULT ''");
  if (!existingColumns.has('author')) db.exec("ALTER TABLE documents ADD COLUMN author TEXT NOT NULL DEFAULT ''");
  const metadata = 'id, title, category, format, sample, created, chars, source_url AS sourceUrl, published, author';
  const insertDoc = db.prepare('INSERT INTO documents (id, title, category, format, fingerprint, sample, created, chars, source_url, published, author) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const insertPassage = db.prepare('INSERT INTO passages (doc_id, ordinal, page, text) VALUES (?, ?, ?, ?)');
  const indexPassage = db.prepare('INSERT INTO passage_search (rowid, terms, pairs) VALUES (?, ?, ?)');
  const getDoc = db.prepare('SELECT ' + metadata + ' FROM documents WHERE id = ?');

  function transaction(write) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = write();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function addDocument({ title, category, format, pages, sample = false, sourceUrl = '', published = '', author = '' }) {
    const chars = pages.reduce((total, page) => total + page.text.replace(/\s/g, '').length, 0);
    if (!chars) throw Object.assign(new Error('未提取到正文。扫描版 PDF 请先转成可选中的文字。'), { status: 422 });
    if (chars > 600000) throw Object.assign(new Error('单份资料最多支持 60 万非空白字符，可拆分后导入。'), { status: 413 });
    const fingerprint = createHash('sha256').update(pages.map(page => page.text).join('\n').replace(/\s+/g, ' ').trim()).digest('hex');
    const known = db.prepare('SELECT id FROM documents WHERE fingerprint = ?').get(fingerprint);
    if (known) return { ...getDoc.get(known.id), duplicate: true };
    const id = randomUUID();
    insertDoc.run(id, title, category, format, fingerprint, Number(sample), new Date().toISOString(), chars, sourceUrl, published, author);
    let ordinal = 0;
    for (const page of pages) {
      for (const excerpt of excerpts(page.text)) {
        ordinal += 1;
        const passage = insertPassage.run(id, ordinal, page.number ?? null, excerpt);
        const searchable = title + ' ' + excerpt;
        indexPassage.run(passage.lastInsertRowid, words(searchable).join(' '), bigrams(searchable).join(' '));
      }
    }
    return getDoc.get(id);
  }

  if (!db.prepare('SELECT key FROM app_meta WHERE key = ?').get('seeded')) {
    transaction(() => {
      for (const doc of exampleDocs) addDocument({ ...doc, pages: [{ text: doc.text }], sample: true });
      db.prepare('INSERT OR IGNORE INTO app_meta VALUES (?)').run('seeded');
    });
  }

  function list() {
    return db.prepare('SELECT ' + metadata + ' FROM documents ORDER BY sample, created DESC, rowid ASC').all();
  }

  function read(id) {
    const doc = getDoc.get(id);
    if (!doc) return null;
    const passages = db.prepare('SELECT ordinal, page, text FROM passages WHERE doc_id = ? ORDER BY ordinal').all(id);
    return { ...doc, passages };
  }

  function remove(id) {
    return transaction(() => {
      db.prepare('DELETE FROM passage_search WHERE rowid IN (SELECT id FROM passages WHERE doc_id = ?)').run(id);
      return db.prepare('DELETE FROM documents WHERE id = ?').run(id).changes;
    });
  }

  function search(query, { includeSamples = true } = {}) {
    const tokens = [...new Set([...words(query), ...bigrams(query)])].slice(0, 80);
    if (!tokens.length) return [];
    const match = tokens.map(token => '"' + token.replaceAll('"', '""') + '"').join(' OR ');
    const matches = db.prepare(`
      SELECT p.doc_id AS docId, p.ordinal, p.page, p.text, d.title, d.category, d.sample,
             d.source_url AS sourceUrl, d.published, d.author,
             bm25(passage_search, 5.0, 0.4) AS rank
      FROM passage_search JOIN passages p ON p.id = passage_search.rowid
      JOIN documents d ON p.doc_id = d.id
      WHERE passage_search MATCH ? AND (d.sample = 0 OR ?)
      ORDER BY rank, p.id LIMIT 36
    `).all(match, Number(includeSamples));
    const picked = [];
    const perDoc = new Map();
    for (const hit of matches) {
      const count = perDoc.get(hit.docId) ?? 0;
      if (count === 2) continue;
      perDoc.set(hit.docId, count + 1);
      delete hit.rank;
      const location = hit.page ? '第 ' + hit.page + ' 页' : '第 ' + hit.ordinal + ' 段';
      picked.push({ ...hit, location, ref: picked.length + 1 });
      if (picked.length === 6) break;
    }
    return picked;
  }

  function saveReport(report) {
    const stored = { ...report, id: randomUUID(), created: new Date().toISOString() };
    db.prepare('INSERT INTO reports VALUES (?, ?, ?, ?, ?, ?)').run(
      stored.id, stored.created, stored.question, stored.type, stored.score, JSON.stringify(stored),
    );
    return stored;
  }

  function seedOnce(key, documents) {
    return transaction(() => {
      if (db.prepare('SELECT key FROM app_meta WHERE key = ?').get(key)) {
        return { added: 0, total: documents.length };
      }
      const results = documents.map(addDocument);
      db.prepare('INSERT INTO app_meta VALUES (?)').run(key);
      return { added: results.filter(document => !document.duplicate).length, total: documents.length };
    });
  }

  return {
    list, read, remove, search, saveReport, seedOnce,
    add: (doc) => transaction(() => addDocument(doc)),
    getSetting: (key) => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null,
    setSettings: (values) => transaction(() => {
      const statement = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
      for (const [key, value] of Object.entries(values)) statement.run(key, value);
    }),
    history: () => db.prepare('SELECT id, created, question, type, score FROM reports ORDER BY rowid DESC').all(),
    report: (id) => JSON.parse(db.prepare('SELECT payload FROM reports WHERE id = ?').get(id)?.payload ?? 'null'),
  };
}
