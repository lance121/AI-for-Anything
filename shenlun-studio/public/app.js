const $ = (s) => document.querySelector(s);
const page = $('#page'), dialog = $('#dialog');
const names = { review: 'AI 批改', library: '我的知识库', materials: '素材应用', history: '批改记录', report: '批改报告' };
const cats = { essay: ['范文', 'book-open', 'violet'], terms: ['规范词', 'list-checks', 'mint'], news: ['时政摘要', 'newspaper', 'peach'], other: ['其他资料', 'file-text', 'slate'] };
const types = { essay: '大作文', short: '小题作答' };
const blank = (type) => ({ type, question: '', material: '', answer: '', useLibrary: true });
const drafts = { essay: blank('essay'), short: blank('short') };
let type = 'essay';
try {
  const saved = JSON.parse(localStorage.getItem('shenlun-draft-v1') || '{}');
  for (const kind of Object.keys(drafts)) {
    for (const field of ['question', 'material', 'answer']) {
      if (typeof saved[kind]?.[field] === 'string') drafts[kind][field] = saved[kind][field];
    }
    drafts[kind].useLibrary = saved[kind]?.useLibrary !== false;
  }
  if (Object.hasOwn(drafts, saved.type)) type = saved.type;
} catch { /* A fresh draft remains available. */ }

let state = { documents: [], reports: [], model: null };
let startupError = '', filter = 'all', filterText = '', gradeError = '';
let exampleCache, toastTimer, displayedSources = [];
let grading = false, importing = false, renderVersion = 0;
const materials = { query: '', includeSamples: true, hits: [], items: [], notes: new Map(), busy: false, searched: false, error: '', sample: false, resultQuery: '' };
try {
  const saved = JSON.parse(localStorage.getItem('shenlun-material-notes-v1') || '[]');
  materials.notes = new Map(saved);
} catch { /* No saved practice is available. */ }

const esc = (v = '') => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const icon = (name, css = '') => '<img class="icon ' + css + '" src="/icons/' + name + '.svg" alt="">';
const btn = (label, glyph, action, variant = 'secondary', attrs = '') =>
  '<button type="button" class="btn ' + variant + '" data-action="' + action + '" ' + attrs + '>' + (glyph ? icon(glyph) : '') + label + '</button>';
const count = (s) => [...s.replace(/\s/gu, '')].length;
const date = (v) => new Date(v).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric', year: 'numeric' });
const tag = (label, tint = 'violet') => '<span class="tag ' + tint + '">' + label + '</span>';
const rich = (text) => text.trim().split(/\n\s*\n/).map(p => '<p>' + esc(p) + '</p>').join('');
const route = () => (location.hash.slice(2) || '').split('/');
const current = () => route()[0] || 'review';
const goto = (path = '') => { location.hash = '#/' + path; };
const attr = (name, value) => 'data-' + name + '="' + esc(value) + '"';

async function api(path, options) {
  const res = await fetch('/api/' + path, options);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '请求失败，请重试。');
  return data;
}
const post = (path, value) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
const examples = async () => exampleCache ??= await api('examples');

function saveDraft() {
  try {
    localStorage.setItem('shenlun-draft-v1', JSON.stringify({ ...drafts, type }));
    return true;
  } catch {
    return false;
  }
}

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, 3300);
}

function errorBox(message) {
  return message ? '<p class="error-box" role="alert">' + icon('circle-alert') + esc(message) + '</p>' : '';
}

function modal(title, contents, narrow = false) {
  dialog.className = narrow ? 'narrow' : '';
  dialog.innerHTML = '<header class="dialog-head"><h2 id="dialog-title">' + esc(title) + '</h2><button type="button" aria-label="关闭" class="icon-btn" data-action="close">' + icon('x') + '</button></header>' + contents;
  if (!dialog.open) dialog.showModal();
}

function intro(title, description, controls = '') {
  return '<div class="view-intro"><div><h1>' + title + '</h1><p>' + description + '</p></div>' + controls + '</div>';
}

function empty(title, detail, symbol = 'file-search') {
  return '<div class="empty"><span class="tile violet">' + icon(symbol) + '</span><h3>' + title + '</h3><p>' + detail + '</p></div>';
}

function docRow(doc) {
  const [category, glyph, tint] = cats[doc.category];
  const note = doc.sample ? '示例' : doc.sourceUrl ? '公开原文可查' : '';
  return `
    <button class="doc-row" data-action="document" ${attr('id', doc.id)}>
      <span class="tile ${tint}">${icon(glyph)}</span><span class="doc-title"><strong>${esc(doc.title)}</strong>
      <small>${category} · ${doc.format}${note ? ' · ' + note : ''}${doc.published ? ' · ' + esc(doc.published) : ''}</small></span>${icon('chevron-right', 'doc-arrow')}
    </button>`;
}

function panelHeading(title, subtitle, glyph, control = '') {
  return `<div class="panel-heading"><div class="heading-group"><span class="tile violet">${icon(glyph)}</span><div><h2>${title}</h2><p>${subtitle}</p></div></div>${control}</div>`;
}

function segments(items, selected, action, label) {
  return `<div class="segments" aria-label="${label}">${items.map(([value, title]) =>
    btn(title, '', action, selected === value ? 'selected' : '', attr('value', value) + ' aria-pressed="' + (selected === value) + '"')
  ).join('')}</div>`;
}

function dashboard() {
  const d = drafts[type], docs = state.documents;
  return `<section class="hero">
    <div class="hero-content"><div class="hero-label">${icon('sparkles')} AI 写作辅导</div>
    <h1>申论批改工作台</h1><p>逐项看懂得分和失分，把知识库里的素材用进答案。</p>
    <div class="actions">${btn('开始练习', 'pen-line', 'focus', 'primary')}${btn('查看批改示例', 'arrow-up-right', 'demo', 'hero-secondary')}</div></div>
    <div class="hero-art" aria-hidden="true"><div class="art-grid"></div><div class="art-orbit"></div><div class="art-book"><i></i><i></i><i></i><i></i></div><div class="art-paper"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><b></b></div><div class="art-pen"><i></i></div><div class="art-check">${icon('check')}</div><div class="art-spark">${icon('sparkle')}</div></div>
  </section>
  <div class="dashboard">
    <section class="panel practice" aria-label="写作练习">
      ${panelHeading('写作练习', '输入题目和作答，获取批改报告', 'square-pen', '<span class="saved" id="draft-status">' + icon('hard-drive') + '<span>草稿保存在本机</span></span>')}
      <form id="grade-form">
        <div class="practice-bar">${segments(Object.entries(types), type, 'type', '题型')}${btn('填入示例', 'wand-sparkles', 'fill', 'text-btn')}</div>
        <label class="field-label" for="question">题目要求 <span class="required">*</span></label>
        <textarea id="question" name="question" rows="2" maxlength="2500" placeholder="例如：请以“让基层治理更有温度”为主题，写一篇议论文。" required>${esc(d.question)}</textarea>
        <details class="prompt-details"${d.material ? ' open' : ''}><summary>${icon('file-text')}给定材料 <small>选填</small>${icon('chevron-down', 'push detail-chevron')}</summary>
          <label class="sr-only" for="material">给定材料</label><textarea id="material" name="material" rows="4" maxlength="20000" placeholder="粘贴题目给定的材料，帮助老师判断要点是否覆盖。">${esc(d.material)}</textarea></details>
        <div class="label-row"><label class="field-label" for="answer">我的作答 <span class="required">*</span></label><span class="count" id="answer-count">${count(d.answer)} 字</span></div>
        <textarea id="answer" name="answer" rows="5" maxlength="8000" placeholder="在这里粘贴或撰写你的作答…" required>${esc(d.answer)}</textarea>
        <div id="grade-feedback">${errorBox(gradeError)}</div>
        <div class="form-footer"><label class="check-label"><input type="checkbox" name="useLibrary"${d.useLibrary ? ' checked' : ''}>结合我的知识库</label>
          <button type="submit" class="btn primary"${grading ? ' disabled' : ''}>${icon('sparkles')}${grading ? '正在批改…' : '提交 AI 批改'}${icon('arrow-right', 'end-icon')}</button></div>
        ${state.model?.configured && !state.model.local ? '<p class="model-notice">提交时会将本次作答与启用的知识库引用片段发送至 ' + esc(state.model.destination) + '。</p>' : ''}
      </form>
    </section>
    <aside class="dashboard-aside">
      <section class="panel kb-panel">${panelHeading('我的知识库', docs.length + ' 份资料' + (docs.some(doc => doc.sample) ? ' · 含示例' : ''), 'library-big', '<button type="button" class="icon-btn kb-add" data-action="import" aria-label="导入资料" title="导入资料">' + icon('plus') + '</button>')}
      ${docs.slice(0, 3).map(docRow).join('') || empty('还没有资料', '导入范文、规范词或时政摘要。')}
      <a href="#/library" class="panel-link">管理知识库${icon('arrow-right')}</a></section>
      <section class="material-callout"><span class="tile peach">${icon('layers')}</span><h2>把素材用起来</h2><p>按题检索资料，找到能支撑观点的案例和表达，练习把它们改写进答案。</p>
      ${btn('按题找素材', 'arrow-right', 'materials', 'text-btn')}</section>
    </aside>
  </div>`;
}

function libraryList() {
  const visible = state.documents.filter(doc =>
    (filter === 'all' || doc.category === filter) && doc.title.toLowerCase().includes(filterText.toLowerCase()));
  return visible.length ? visible.map(docRow).join('') : empty('没有找到资料', '试试其他分类、资料名称，或导入新资料。');
}

function libraryView() {
  return `${intro('我的知识库', '导入常用范文、规范词手册和时政摘要，批改和素材应用时即可引用。', btn('导入资料', 'upload', 'import', 'primary'))}
    <section class="panel list-panel"><div class="filter-line">${segments([['all', '全部'], ...Object.entries(cats).map(([id, c]) => [id, c[0]])], filter, 'filter', '资料分类')}
    <label class="search-input">${icon('search')}<input id="library-search" type="search" aria-label="搜索资料名称" placeholder="搜索资料名称" value="${esc(filterText)}"></label></div>
    <div id="library-results">${libraryList()}</div></section>`;
}

function sourceCard(source) {
  return `<details class="source"><summary><span class="ref-number">${source.ref}</span><span><strong>${esc(source.title)}</strong><small>${esc(source.location)}${source.sample ? ' · 示例资料' : ''}</small></span>${icon('chevron-down', 'push detail-chevron')}</summary><div class="source-content">${rich(source.text)}
    ${source.docId ? btn('查看资料全文', 'arrow-up-right', 'document', 'text-btn', attr('id', source.docId)) : ''}
    ${trustedSource(source.sourceUrl) ? '<a class="source-link" target="_blank" rel="noopener noreferrer" href="' + esc(source.sourceUrl) + '">' + icon('external-link') + '查看公开原文</a>' : ''}</div></details>`;
}

function trustedSource(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'www.offcn.com';
  } catch { return false; }
}

function citations(refs, sources) {
  return refs.map(ref => {
    const source = sources.find(item => item.ref === ref);
    return source ? btn('[' + ref + '] ' + esc(source.title), '', 'source', 'citation', attr('ref', ref)) : '';
  }).join('');
}

function materialsView() {
  const m = materials;
  displayedSources = m.hits;
  const heading = m.sample ? '素材用法示例' : '用法与改写练习';
  const cards = m.items.map(item => `<article class="panel usage-card"><h3>${esc(item.claim)}</h3><p>${esc(item.use)}</p><blockquote>${esc(item.sentence)}</blockquote><h4>试着改写</h4><p>${esc(item.practice)}</p><textarea rows="3" ${attr('note', item.claim)} maxlength="3000" aria-label="迁移练习作答" placeholder="试着用自己的话写一句…">${esc(m.notes.get(m.resultQuery + '\n' + item.claim) || '')}</textarea><div class="citations">${citations(item.refs, m.hits)}</div></article>`).join('');
  return `${intro('素材应用', '输入题目或分论点，找出可以用在答案里的材料，并练习迁移。', btn('查看用法示例', 'arrow-up-right', 'material-example', 'secondary', m.busy ? 'disabled' : ''))}
    <form id="materials-form" class="panel material-form">
      <label class="field-label" for="query">题目 / 主题 / 分论点</label>
      <textarea id="query" name="query" rows="3" maxlength="2500" placeholder="例如：如何用基层协商与数字服务的案例论证治理温度？" required>${esc(m.query)}</textarea>
      <div class="form-footer"><label class="check-label"><input type="checkbox" name="includeSamples"${m.includeSamples ? ' checked' : ''}>检索示例资料</label>
      <div class="actions">${btn('生成素材用法', 'sparkles', 'apply', 'secondary', m.busy ? 'disabled' : '')}<button class="btn primary" type="submit"${m.busy ? ' disabled' : ''}>${icon('search')}${m.busy ? '处理中…' : '检索素材'}</button></div></div>
      ${errorBox(m.error)}
    </form>
    ${cards ? '<section class="result-section"><h2>' + heading + '</h2><p class="result-query">' + esc(m.resultQuery) + '</p><div class="usage-grid">' + cards + '</div></section>' : ''}
    ${m.searched ? '<section class="result-section"><h2>检索片段 <span class="count">' + m.hits.length + ' 条</span></h2><div class="panel source-list">' + (m.hits.length ? m.hits.map(sourceCard).join('') : empty('暂无相关片段', '试试更具体的关键词，或先导入相关资料。')) + '</div></section>' : '<div class="panel pending-results">' + empty('按题找素材', '可以先试试“议事协商”“适老服务”等词。', 'layers') + '</div>'}`;
}

function reportView(r) {
  displayedSources = r.sources;
  const dims = r.dimensions.map(d => `<article class="panel dimension"><div><h3>${d.label}</h3><strong>${d.score}<small> / ${d.max}</small></strong></div><progress value="${d.score}" max="${d.max}" aria-label="${d.label}"></progress><p>${esc(d.feedback)}</p></article>`).join('');
  const edits = r.edits.map(edit => `<article><h3>${esc(edit.problem)}</h3>${edit.quote ? '<div class="quote-label">作答原文</div><blockquote>' + esc(edit.quote) + '</blockquote>' : ''}<div class="quote-label">改写参考</div><p>${esc(edit.rewrite)}</p><div class="citations">${citations(edit.refs, r.sources)}</div></article>`).join('');
  return `${intro(r.sample ? '批改报告示例' : '批改报告', esc(r.question), btn('返回练习', 'arrow-left', 'practice'))}
    <section class="panel score-panel"><div class="score-box"><span>综合练习分</span><div><strong>${r.score}</strong> <small>/ 100</small></div></div><div><div class="report-tags">${tag(types[r.type])}${r.sample ? tag('示例报告', 'peach') : tag(date(r.created), 'slate')}</div><h2>老师总评</h2><p>${esc(r.summary)}</p></div></section>
    <section class="result-section"><h2>评分维度</h2><div class="dimension-grid">${dims}</div></section>
    <section class="result-section"><h2>逐条修改建议</h2><div class="panel edits">${edits}</div></section>
    <section class="result-section"><h2>${r.type === 'short' ? '参考作答' : '范文参考'}</h2><article class="panel prose">${rich(r.reference)}<div class="citations">${citations(r.referenceRefs, r.sources)}</div></article></section>
    ${r.sources.length ? '<section class="result-section"><h2>批改时检索的资料</h2><div class="panel source-list">' + r.sources.map(sourceCard).join('') + '</div></section>' : ''}
    <section class="panel submission"><details><summary>查看题目与原作答 ${icon('chevron-down', 'push detail-chevron')}</summary>${rich(r.question)}${r.material ? '<h3>给定材料</h3>' + rich(r.material) : ''}<h3>我的作答</h3>${rich(r.answer)}</details></section>`;
}

function historyView() {
  const rows = state.reports.map(r => `<a class="doc-row history-row" href="#/report/${esc(r.id)}"><span class="tile violet">${icon('file-check')}</span><span class="doc-title"><strong>${esc(r.question)}</strong><small>${types[r.type]} · ${date(r.created)}</small></span><span class="history-score">${r.score}<small> / 100</small></span>${icon('chevron-right', 'doc-arrow')}</a>`).join('');
  return intro('批改记录', '回顾练过的题目、得分和老师的修改建议。', btn('返回练习', 'pen-line', 'practice', 'primary'))
    + '<div class="panel list-panel">' + (rows || empty('还没有批改记录', '提交作答并生成报告后，可以在这里回看。', 'history')) + '</div>';
}

async function render() {
  const [view = '', reportId] = route(), active = view || 'review';
  const version = ++renderVersion;
  document.querySelectorAll('[data-nav]').forEach(item => {
    const selected = item.dataset.nav === active || (active === 'report' && item.dataset.nav === (reportId === 'example' ? 'review' : 'history'));
    if (selected) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
  $('#breadcrumb').textContent = names[active] || '工作台';
  const model = state.model;
  $('#model-status').innerHTML = model?.configured ? '<span></span> 模型已配置' : '<span></span> 演示模式';
  $('#model-status').classList.toggle('online', Boolean(model?.configured));
  if (startupError) {
    page.innerHTML = errorBox(startupError) + btn('重试', 'refresh-cw', 'reload');
    return;
  }
  if (active === 'report') {
    page.innerHTML = '<p class="loading">正在载入批改报告…</p>';
    try {
      const report = reportId === 'example' ? (await examples()).report : await api('reports/' + encodeURIComponent(reportId || ''));
      if (version === renderVersion) page.innerHTML = reportView(report);
    } catch (error) {
      if (version === renderVersion) page.innerHTML = errorBox(error.message) + btn('返回练习', 'arrow-left', 'practice');
    }
    return;
  }
  page.innerHTML = ({ library: libraryView, materials: materialsView, history: historyView }[active] || dashboard)();
}

function importView(mode = 'file') {
  const options = Object.entries(cats).map(([id, cat]) => '<option value="' + id + '">' + cat[0] + '</option>').join('');
  modal('导入资料', `<div class="dialog-body">
    ${segments([['file', '上传文件'], ['text', '粘贴正文']], mode, 'import-mode', '导入方式')}
    <form id="import-form" ${attr('mode', mode)}>
      <label class="field-label" for="category">资料分类</label><select id="category" name="category">${options}</select>
      ${mode === 'file'
        ? '<label class="upload-zone" for="files"><span class="tile violet">' + icon('upload') + '</span><strong>选择资料文件</strong><small>PDF、DOCX、TXT、Markdown · 单份不超过 20 MB</small><input type="file" id="files" name="files" accept=".pdf,.docx,.txt,.md" multiple required></label>'
        : '<label class="field-label" for="doc-title">资料名称</label><input id="doc-title" name="title" maxlength="150" required><label class="field-label" for="doc-body">资料正文</label><textarea id="doc-body" name="text" rows="7" maxlength="600000" required placeholder="粘贴范文、规范表达或时政摘要…"></textarea>'}
      <div id="import-feedback" aria-live="polite"></div>
      <div class="form-footer"><span class="count">导入后可按题检索原文</span><button type="submit" class="btn primary">${icon('upload')}导入知识库</button></div>
    </form></div>`);
}

function settingsView() {
  const model = state.model;
  modal('模型设置', `<div class="dialog-body model-body">
    <dl><dt>服务</dt><dd>${esc(model?.destination || '未配置')}${model?.endpoint ? esc(model.endpoint) : ''}</dd><dt>模型</dt><dd>${esc(model?.model || '未配置')}</dd><dt>API Key</dt><dd>${model?.keySaved ? '已保存在本机，页面不会读取或回显密钥。' : '尚未设置。可在此处填写 DeepSeek API Key。'}</dd></dl>
    <form id="settings-form" autocomplete="off">
      <label class="field-label" for="model-base-url">模型 API 基础 URI</label>
      <input id="model-base-url" name="baseUrl" type="url" maxlength="600" required value="${esc(model?.baseUrl || 'https://api.deepseek.com')}" placeholder="https://api.deepseek.com">
      <small class="field-hint">DeepSeek 默认地址为 https://api.deepseek.com，也支持兼容 OpenAI Chat Completions 的服务。无需附加 /chat/completions。更换服务地址后请重新填写密钥。</small>
      <label class="field-label" for="model-name">模型名称</label>
      <input id="model-name" name="model" maxlength="120" required value="${esc(model?.model || 'deepseek-flash')}" placeholder="deepseek-flash">
      <label class="field-label" for="api-key">API Key</label>
      <input id="api-key" name="apiKey" type="password" maxlength="4096" autocomplete="new-password" placeholder="${model?.keySaved ? '留空则保留已保存的密钥' : '粘贴你的 DeepSeek API Key'}">
      <label class="check-label clear-key-label"><input name="clearKey" type="checkbox" ${model?.keySaved ? '' : 'disabled'}>清除本机保存的 API Key</label>
      <div id="settings-feedback" aria-live="polite"></div>
      <div class="settings-actions"><button type="button" class="btn secondary" data-action="close">取消</button><button type="submit" class="btn secondary">保存设置</button><button type="submit" data-verify="true" class="btn primary">${icon('plug-zap')}保存并测试连接</button></div>
    </form>
    <p class="privacy-note">密钥保存在本机 SQLite 数据库中，限定本机网页使用，页面不回显密钥。连接测试只发送验证请求。批改或生成素材时，本次作答和检索出的资料会发送到上方所示的模型服务。云模型的 API 调用可能产生供应商费用。</p>
  </div>`, true);
}

async function saveModelSettings(form, verify) {
  const feedback = $('#settings-feedback');
  const buttons = [...form.querySelectorAll('[type=submit]')];
  buttons.forEach(button => { button.disabled = true; });
  feedback.innerHTML = '<p class="success-line">正在保存模型设置…</p>';
  try {
    const values = Object.fromEntries(new FormData(form));
    values.clearKey = form.elements.clearKey.checked;
    const updated = await post('settings/model', values);
    state.model = updated.model;
    form.elements.apiKey.value = '';
    form.elements.clearKey.checked = false;
    form.elements.clearKey.disabled = !state.model.keySaved;
    feedback.innerHTML = '<p class="success-line">模型设置已保存在本机。</p>';
    render();
    if (verify) {
      feedback.innerHTML = '<p class="success-line">正在连接模型服务并验证 JSON 输出…</p>';
      const result = await post('settings/verify', {});
      feedback.innerHTML = '<p class="success-line">连接成功。' + esc(result.model) + ' 可以接收批改与素材生成请求。</p>';
    }
  } catch (error) {
    feedback.innerHTML = errorBox(error.message);
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
}

async function viewDocument(id) {
  const doc = await api('documents/' + encodeURIComponent(id));
  const pages = doc.passages.map(p => `<section><h3>${p.page ? '第 ' + p.page + ' 页 · ' : ''}片段 ${p.ordinal}</h3>${rich(p.text)}</section>`).join('');
  modal(doc.title, `<div class="dialog-body"><div class="report-tags">${tag(cats[doc.category][0])}${tag(doc.format, 'slate')}${doc.sample ? tag('示例资料', 'peach') : ''}${doc.published ? tag(doc.published, 'slate') : ''}${tag(doc.chars + ' 字', 'slate')}</div>
    ${doc.author ? '<p class="source-byline">作者 · ' + esc(doc.author) + '</p>' : ''}
    ${trustedSource(doc.sourceUrl) ? '<a class="source-link" target="_blank" rel="noopener noreferrer" href="' + esc(doc.sourceUrl) + '">' + icon('external-link') + '查看中公教育公开原文</a>' : ''}
    <div class="document-text">${pages}</div><div class="form-footer">${btn('删除资料', 'trash-2', 'confirm-delete', 'danger', attr('id', id))}${btn('关闭', '', 'close', 'secondary')}</div></div>`);
}

async function importDocs(form) {
  if (importing) return;
  const data = new FormData(form);
  const upload = form.dataset.mode === 'file';
  const files = upload ? [...$('#files').files] : [];
  const feedback = $('#import-feedback');
  const submit = form.querySelector('[type=submit]');
  importing = true;
  submit.disabled = true;
  submit.textContent = '正在导入…';
  const messages = [];
  const added = [];
  try {
    if (upload) {
      for (const file of files) {
        try {
          const query = new URLSearchParams({ name: file.name, category: data.get('category') });
          const doc = await api('documents/file?' + query, { method: 'POST', body: file });
          if (!doc.duplicate) added.push(doc);
          messages.push({ text: file.name + (doc.duplicate ? ' · 已在知识库中' : ' · 已导入') });
        } catch (error) {
          messages.push({ text: file.name + ' · ' + error.message, error: true });
        }
        feedback.innerHTML = messages.map(m => m.error ? errorBox(m.text) : '<p class="success-line">' + esc(m.text) + '</p>').join('');
      }
    } else {
      const doc = await post('documents/text', Object.fromEntries(data));
      if (!doc.duplicate) added.push(doc);
      feedback.innerHTML = '<p class="success-line">' + (doc.duplicate ? '这份正文已在知识库中。' : '已导入知识库。') + '</p>';
    }
    if (added.length) {
      state.documents = [...added.reverse(), ...state.documents];
      if (current() === 'library' || current() === 'review') render();
      if (!upload) form.reset();
      toast('已导入 ' + added.length + ' 份资料');
    }
  } catch (error) {
    feedback.innerHTML = errorBox(error.message);
  } finally {
    importing = false;
    submit.disabled = false;
    submit.innerHTML = icon('upload') + '导入知识库';
  }
}

async function runReview(form) {
  if (grading) return;
  if (!state.model?.configured) {
    gradeError = '当前为演示模式。配置模型后，即可批改你的作答。';
    $('#grade-feedback').innerHTML = errorBox(gradeError);
    settingsView();
    return;
  }
  const draft = { ...drafts[type], includeSamples: !state.documents.some(doc => !doc.sample) };
  const submit = form.querySelector('[type=submit]');
  const startedAt = renderVersion;
  grading = true;
  gradeError = '';
  $('#grade-feedback').innerHTML = '';
  submit.disabled = true;
  submit.textContent = '正在批改…';
  try {
    const result = await post('review', draft);
    state.reports.unshift(result);
    if (current() === 'review' && renderVersion === startedAt) goto('report/' + result.id);
    else {
      if (current() === 'history') render();
      toast('批改完成，可在批改记录查看');
    }
  } catch (error) {
    gradeError = error.message;
  } finally {
    grading = false;
    if (current() === 'review') render();
  }
}

async function runMaterial(generate) {
  const m = materials;
  if (m.busy) return;
  if (generate && !state.model?.configured) {
    settingsView();
    return;
  }
  const form = $('#materials-form');
  if (!form.reportValidity()) return;
  const query = m.query;
  const includeSamples = m.includeSamples;
  m.busy = true;
  m.error = '';
  const submit = form.querySelector('[type=submit]');
  const apply = form.querySelector('[data-action=apply]');
  submit.disabled = apply.disabled = true;
  (generate ? apply : submit).textContent = '处理中…';
  try {
    const result = await post(generate ? 'materials' : 'search', { query, includeSamples });
    m.hits = result.sources;
    m.items = result.items || [];
    m.searched = true;
    m.sample = false;
    m.resultQuery = query;
  } catch (error) {
    m.error = error.message;
  } finally {
    m.busy = false;
    if (current() === 'materials') render();
  }
}

async function fill() {
  const kind = type;
  const sample = (await examples())[kind];
  drafts[kind] = { ...sample, useLibrary: drafts[kind].useLibrary };
  const saved = saveDraft();
  gradeError = '';
  render();
  if (dialog.open) dialog.close();
  toast(saved ? '已填入示例' : '已填入示例，浏览器未保存草稿');
}

function focusQuestion() {
  $('#question')?.focus();
}

const actions = {
  focus: focusQuestion,
  demo: () => goto('report/example'),
  practice: () => {
    if (current() === 'review') focusQuestion();
    else goto();
  },
  settings: settingsView,
  toggleKey: () => {
    const input = $('#api-key');
    if (input) {
      input.type = input.type === 'password' ? 'text' : 'password';
      if (input.type === 'text') input.focus();
    }
  },
  type: (target) => {
    type = target.dataset.value;
    gradeError = '';
    saveDraft();
    render();
    page.querySelector('[data-action=type][aria-pressed=true]')?.focus();
  },
  fill: () => {
    const d = drafts[type];
    if (d.question || d.answer || d.material) {
      return modal('替换当前草稿？', '<div class="dialog-body"><p>填入示例会替换当前题型的题目、给定材料和作答。</p><div class="form-footer">' + btn('取消', '', 'close') + btn('替换并填入', '', 'fill-confirm', 'primary') + '</div></div>', true);
    }
    return fill();
  },
  'fill-confirm': fill,
  import: () => importView(),
  'import-mode': (target) => { if (!importing) importView(target.dataset.value); },
  close: () => { if (!importing) dialog.close(); },
  filter: (target) => {
    filter = target.dataset.value;
    render();
    page.querySelector('[data-action=filter][aria-pressed=true]')?.focus();
  },
  document: (target) => viewDocument(target.dataset.id),
  'confirm-delete': (target) => modal('删除这份资料？', '<div class="dialog-body"><p>这份资料将从本机知识库移除，之后的检索将跳过它。</p><div class="form-footer">' + btn('取消', '', 'close') + btn('删除资料', 'trash-2', 'delete', 'danger', attr('id', target.dataset.id)) + '</div></div>', true),
  delete: async (target) => {
    target.disabled = true;
    const id = target.dataset.id;
    try {
      await api('documents/' + encodeURIComponent(id), { method: 'DELETE' });
    } finally {
      target.disabled = false;
    }
    state.documents = state.documents.filter(doc => doc.id !== id);
    dialog.close();
    render();
    toast('资料已删除');
  },
  materials: () => {
    if (!materials.busy && drafts[type].question && drafts[type].question !== materials.query) {
      Object.assign(materials, { query: drafts[type].question, hits: [], items: [], searched: false, error: '', sample: false });
    }
    goto('materials');
  },
  'material-example': async () => {
    const sample = (await examples()).materials;
    if (current() !== 'materials' || materials.busy) return;
    Object.assign(materials, {
      hits: sample.sources, items: sample.items, searched: true, error: '', sample: true, resultQuery: sample.question,
    });
    if (!materials.query) materials.query = sample.question;
    render();
  },
  apply: () => runMaterial(true),
  source: (target) => {
    const source = displayedSources.find(s => s.ref === Number(target.dataset.ref));
    if (source) modal(source.title, '<div class="dialog-body"><div class="report-tags">' + tag(esc(source.location)) + '</div>' + rich(source.text)
      + (source.docId ? btn('查看资料全文', 'arrow-up-right', 'document', 'text-btn', attr('id', source.docId)) : '') + '</div>');
  },
  reload: () => location.reload(),
};

document.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  try {
    await actions[target.dataset.action]?.(target);
  } catch (error) {
    toast(error.message);
  }
});

document.addEventListener('input', ({ target }) => {
  if (target.form?.id === 'grade-form' && ['question', 'material', 'answer', 'useLibrary'].includes(target.name)) {
    drafts[type][target.name] = target.type === 'checkbox' ? target.checked : target.value;
    const saved = saveDraft();
    $('#draft-status span').textContent = saved ? '草稿保存在本机' : '草稿尚未保存';
    if (target.name === 'answer') $('#answer-count').textContent = count(target.value) + ' 字';
  }
  if (target.id === 'library-search') {
    filterText = target.value.trim();
    $('#library-results').innerHTML = libraryList();
  }
  if (target.form?.id === 'materials-form') {
    if (target.name === 'query') materials.query = target.value;
    if (target.name === 'includeSamples') materials.includeSamples = target.checked;
  }
  if (target.form?.id === 'settings-form' && target.name === 'clearKey') {
    $('#api-key').disabled = target.checked;
    if (target.checked) $('#api-key').value = '';
  }
  if (target.dataset.note) {
    materials.notes.set(materials.resultQuery + '\n' + target.dataset.note, target.value);
    try {
      localStorage.setItem('shenlun-material-notes-v1', JSON.stringify([...materials.notes]));
    } catch { /* Keep the current practice available in memory. */ }
  }
});

document.addEventListener('submit', (event) => {
  const { target } = event;
  event.preventDefault();
  if (target.id === 'grade-form') runReview(target);
  if (target.id === 'materials-form') runMaterial(false);
  if (target.id === 'import-form') importDocs(target);
  if (target.id === 'settings-form') saveModelSettings(target, event.submitter?.dataset.verify === 'true');
});

dialog.addEventListener('cancel', (event) => { if (importing) event.preventDefault(); });
window.addEventListener('hashchange', () => {
  window.scrollTo(0, 0);
  render();
});

try {
  state = await api('state');
  materials.includeSamples = !state.documents.some(doc => !doc.sample);
} catch (error) {
  startupError = error.message;
}
render();
