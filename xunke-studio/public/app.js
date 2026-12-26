'use strict';
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const arr = value => Array.isArray(value) ? value : [];
const state = { jobs: [], selected: null, filter: 'all', query: '', view: 'leads', polling: null, busy: false, loading: false };
const statusNames = { queued: '等待启动', running: '进行中', cancelling: '正在取消', completed: '已完成', cancelled: '已取消', failed: '失败', interrupted: '已中断' };
const active = job => ['queued','running','cancelling'].includes(job?.status);
const dateText = value => value && !Number.isNaN(new Date(value).valueOf()) ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '时间未知';
const persist = id => { try { if (id) localStorage.setItem('leadStudioJob', id); else localStorage.removeItem('leadStudioJob'); } catch {} };
let toastTimer;
function toast(message, error = false) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  $('#toast').classList.toggle('error', error);
  $('#toast').classList.remove('hidden');
  toastTimer = setTimeout(() => $('#toast').classList.add('hidden'), error ? 8000 : 4500);
}
async function api(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers }, signal: AbortSignal.timeout(45000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `请求失败（HTTP ${response.status}）`);
  return data;
}
function safeUrl(value, allowed = ['http:', 'https:']) {
  try { const url = new URL(String(value)); return allowed.includes(url.protocol) && !url.username && !url.password ? url.href : ''; } catch { return ''; }
}
function link(value, label = value, allowed) {
  const href = safeUrl(value, allowed);
  return href ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>` : escapeHtml(label || '未知');
}
function host(value) { try { return new URL(value).hostname.replace(/^www\./, ''); } catch { return '未知平台'; } }
function scoreHtml(analysis) {
  const score = analysis?.score;
  if (!Number.isFinite(score)) return '<span class="score unknown">未分析</span>';
  return `<span class="score ${score < 60 ? 'low' : score < 80 ? 'mid' : ''}">✧ ${escapeHtml(score)}</span>`;
}
function setView(view) {
  state.view = view;
  $$('.view').forEach(el => el.classList.toggle('hidden', el.id !== `view-${view}`));
  $$('.nav').forEach(el => { el.classList.toggle('active', el.dataset.view === view); el.setAttribute('aria-current', el.dataset.view === view ? 'page' : 'false'); });
  $('#page-name').textContent = { leads: '客户线索', history: '采集任务', settings: '服务设置' }[view];
  if (view === 'history') refreshJobs().catch(e => toast(e.message, true));
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function setStat(id, number, suffix) { $(id).innerHTML = `${number}<small>${escapeHtml(suffix)}</small>`; }
function marketOf(input = {}) { return input.market || input; }
function browserImported(input = {}) { return input.browserImported === true || input.dataSource === 'chrome'; }
function render() {
  const job = state.selected;
  const leads = arr(job?.leads);
  const running = state.jobs.find(active) || (active(job) ? job : null);
  setStat('#stat-total', leads.length, '家');
  setStat('#stat-high', leads.filter(l => l.analysis?.score >= 80).length, '≥ 80 分');
  setStat('#stat-email', leads.filter(l => arr(l.emails).length).length, '家');
  setStat('#stat-wa', leads.filter(l => arr(l.whatsapp).length).length, '家');
  $('#nav-count').textContent = leads.length;
  $('#result-count').textContent = leads.length;
  $('#result-sub').textContent = job ? `${marketOf(job.input).country} / ${marketOf(job.input).region} / ${marketOf(job.input).category} · ${job.input.demo ? '演示数据，非真实客户 · ' : browserImported(job.input) ? 'Chrome 插件采集 · ' : job.input.imported || job.input.authorizedData ? 'CSV 导入 · ' : ''}${statusNames[job.status] || job.status}` : '选择目标市场，开始建立你的客户清单';
  $('#start').disabled = !!running || state.busy;
  for (const id of ['#demo-top','#demo-empty','#import-csv','#import-browser']) $(id).disabled = !!running || state.busy;
  for (const id of ['#export-top','#export-results']) $(id).disabled = !leads.length;
  $('#analyze-again').disabled = !leads.length || !!running || state.busy;
  $('#job-status').classList.toggle('hidden', !job && !running);
  const shownJob = running || job;
  $('#job-message').textContent = shownJob ? shownJob.message || statusNames[shownJob.status] : '';
  $('#job-counter').textContent = shownJob ? `${shownJob.processed || 0} / ${shownJob.total || 0} 家 · ${shownJob.warnings || 0} 条阶段异常${running && running.id !== job?.id ? ' · 其他任务正在运行' : ''}` : '';
  const progress=shownJob?.total?Math.min(100,Math.round((shownJob.processed||0)/shownJob.total*100)):shownJob?.status==='completed'?100:0;
  $('#job-progress').setAttribute('aria-valuenow',String(progress));
  $('#job-progress-fill').className=`progress-fill progress-${Math.round(progress/5)*5}`;
  $('#job-stage').textContent=shownJob?`${statusNames[shownJob.status]||shownJob.status} · 自动保存`:'';
  $('#job-status .pulse').classList.toggle('hidden', !running);
  $('#cancel-job').classList.toggle('hidden', !running);
  $('#cancel-job').disabled = running?.status === 'cancelling' || state.busy;
  const visible = leads.map((lead,index) => ({lead,index})).filter(({lead}) => {
    const category = state.filter === 'all' || state.filter === 'high' && lead.analysis?.score >= 80 || state.filter === 'email' && arr(lead.emails).length;
    return category && `${lead.name} ${lead.address}`.toLowerCase().includes(state.query.toLowerCase());
  });
  const cardSource = job?.input.demo ? '演示数据，非真实客户' : browserImported(job?.input) ? 'Chrome 采集 · Google Maps' : job?.input.imported || job?.input.authorizedData ? 'CSV 导入' : 'Google Maps · Places API';
  $('#lead-rows').innerHTML = visible.map(({lead:l,index}) => `<tr>
    <td data-label="客户 / 地址"><div class="business"><span class="business-icon">${escapeHtml(String(l.name || '?').slice(0,1).toUpperCase())}</span><div><div class="business-name">${escapeHtml(l.name)}</div><div class="business-address" title="${escapeHtml(l.address)}">${escapeHtml(l.address || '地址未知')}</div><span class="tiny">${l.rating != null ? `★ ${escapeHtml(l.rating)} · ${escapeHtml(l.reviewCount ?? 0)} 条评价` : '暂无评价数据'}${job.input.demo ? ' · 演示' : ''}</span></div></div></td>
    <td data-label="AI 评分">${scoreHtml(l.analysis)}<span class="tiny">${escapeHtml(l.analysis ? '需人工复核' : '等待 AI 分析')}</span></td>
    <td data-label="规模估算"><span class="size-text" title="${escapeHtml(l.analysis?.sizeEstimate || '')}">${escapeHtml(l.analysis?.sizeEstimate || '未分析')}</span><span class="tiny">${l.analysis ? `置信度 ${escapeHtml(l.analysis.sizeConfidence || '低')}` : '无估算结果'}</span></td>
    <td data-label="联系方式"><span class="contact-chip ${arr(l.emails).length ? '' : 'dim'}">✉ ${arr(l.emails).length ? `${arr(l.emails).length} 个邮箱` : '邮箱未知'}</span><span class="contact-chip ${arr(l.whatsapp).length ? '' : 'dim'}">${arr(l.whatsapp).length ? 'WhatsApp' : 'WA 未知'}</span>${l.phone ? '<span class="tiny">有公开电话</span>' : ''}</td>
    <td data-label="社媒 / 粉丝数">${arr(l.socials).length ? `${arr(l.socials).length} 个公开账号<span class="tiny">${arr(l.socials).some(s=>Number.isFinite(s.followers)) ? '粉丝数见详情' : '粉丝数未知'}</span>` : '<span class="tiny">尚未发现</span>'}</td>
    <td data-label="查看详情"><span class="card-source">${escapeHtml(cardSource)}</span><button class="details-btn" data-detail="${index}" aria-label="查看 ${escapeHtml(l.name)} 的详情">查看 →</button></td>
  </tr>`).join('');
  $('#empty').classList.toggle('hidden', visible.length > 0);
  if (!visible.length) {
    $('#empty h3').textContent = leads.length ? '没有符合当前条件的线索' : job ? '这次任务还没有客户结果' : '你的下一笔生意，从这里开始';
    $('#empty p').textContent = leads.length ? '试试清除搜索内容，或切换到全部线索。' : job ? job.message || '任务完成后会在此显示结果。' : '填写上方市场信息，让寻客帮你整理第一批客户。';
    $('#demo-empty').classList.toggle('hidden', !!job);
  }
  $('#table-footer').textContent = job ? `当前显示 ${visible.length} / ${leads.length} 家 · ${job.input.demo ? '演示结果' : browserImported(job.input) ? 'Chrome 采集 Google Maps' : job.input.imported || job.input.authorizedData ? '用户导入数据' : 'Google Maps 提供地图资料'}` : '暂无客户数据';
  renderHistory();
}
function renderHistory() {
  $('#history-list').innerHTML = state.jobs.length ? state.jobs.map(j => `<article class="history-item"><span class="badge ${['failed','interrupted'].includes(j.status) ? 'error' : ''}">${escapeHtml(statusNames[j.status] || j.status)}</span><div class="history-body"><h3>${escapeHtml(marketOf(j.input).country)} / ${escapeHtml(marketOf(j.input).region)} · ${escapeHtml(marketOf(j.input).category)}</h3><p>${escapeHtml(dateText(j.createdAt))} · ${j.count ?? 0} 家客户${j.input.demo ? ' · 演示任务' : browserImported(j.input) ? ' · Chrome 插件采集' : j.input.imported || j.input.authorizedData ? ' · CSV 导入' : ' · Google Maps'}<br>${escapeHtml(j.message || '')}</p></div><div class="history-buttons"><button class="btn small light" data-job-open="${escapeHtml(j.id)}">查看结果</button><button class="btn small light" data-job-export="${escapeHtml(j.id)}" ${j.count ? '' : 'disabled'}>↓ Excel</button>${active(j) ? `<button class="btn small light danger" data-job-cancel="${escapeHtml(j.id)}" ${j.status === 'cancelling' ? 'disabled' : ''}>取消</button>` : `<button class="btn small light danger" data-job-delete="${escapeHtml(j.id)}">删除</button>`}</div></article>`).join('') : '<div class="results-card empty"><div class="empty-symbol">◷</div><h3>还没有采集任务</h3><p>新建一次任务，采集和分析记录会保存在这里。</p></div>';
}
async function refreshJobs() {
  if (state.loading) return;
  state.loading = true;
  try {
    state.jobs = await api('/api/jobs');
    const selectedId = state.selected?.id;
    if (selectedId) state.selected = state.jobs.some(j=>j.id===selectedId) ? await api(`/api/jobs/${encodeURIComponent(selectedId)}`) : null;
    render();
  } finally {
    state.loading = false;
    schedulePoll();
  }
}
function schedulePoll() {
  clearTimeout(state.polling);
  if (state.jobs.some(active)) state.polling = setTimeout(() => refreshJobs().catch(e => { toast(`更新任务失败 · ${e.message}`, true); state.polling = setTimeout(()=>refreshJobs().catch(()=>{}),5000); }), 1800);
}
async function selectJob(id, populate = true) {
  const job = await api(`/api/jobs/${encodeURIComponent(id)}`);
  state.selected = job;
  persist(id);
  if (populate) {
    const form = $('#market-form');
    const market=marketOf(job.input);
    for (const key of ['country','region','category','icp']) {const value=key==='icp'?job.input.icp:market[key];if(value!=null&&form.elements[key])form.elements[key].value=value;}
    if ([5,10,20,40,60].includes(job.input.limit)) form.elements.limit.value = job.input.limit;
    for (const key of ['crawl','enrich','verify','ai']) form.elements[key].checked = job.input[key] !== false;
  }
  state.filter = 'all'; state.query = ''; $('#search-leads').value = '';
  $$('.filter-tab').forEach(b=>b.classList.toggle('active',b.dataset.filter==='all'));
  render();
  setView('leads');
}
async function startTask(demo = false) {
  const form = $('#market-form');
  if (!form.reportValidity()) { setView('leads'); return; }
  if (state.busy) return;
  const input = Object.fromEntries(new FormData(form));
  for (const key of ['crawl','enrich','verify','ai']) input[key] = form.elements[key].checked;
  input.limit = Number(input.limit); input.demo = demo;
  state.busy = true; render();
  try {
    const job = await api('/api/jobs', { method: 'POST', body: JSON.stringify(input) });
    state.selected = job; persist(job.id); state.filter = 'all'; state.query=''; $('#search-leads').value='';
    $$('.filter-tab').forEach(b=>b.classList.toggle('active',b.dataset.filter==='all'));
    state.jobs.unshift({...job,count:0}); setView('leads'); render();
    await refreshJobs();
    toast(demo ? '演示任务已启动，数据均为虚构示例' : '任务已启动，可以在此查看进度');
  } catch(e) { toast(e.message,true); }
  finally { state.busy=false; render(); }
}
const csvHeaders={
  name:['name','business','businessname','company','companyname','客户','客户名称','公司','公司名称','商户','商户名称','店名','名称'],
  address:['address','地址','详细地址'], website:['website','websiteurl','site','url','官网','网站','网址'],
  phone:['phone','telephone','tel','电话','联系电话'], mapsUrl:['mapsurl','mapurl','googlemapsurl','maps','地图','地图链接','谷歌地图'],
  email:['email','emails','邮箱','电子邮箱','联系邮箱'], whatsapp:['whatsapp','whatsappurl','whatsappcontact','whatsapp联系方式'],
  social:['social','socials','socialmedia','socialaccount','社媒','社交媒体','社交账号','社媒账号'],
  followers:['followers','followercount','followerscount','粉丝','粉丝数'], review:['review','reviews','comment','评论','评价','用户评论']
};
function normalizeHeader(value){return String(value||'').trim().toLowerCase().replace(/[\s_./()（）-]+/g,'');}
function parseCsv(text){
  if(new TextEncoder().encode(text).byteLength>2*1024*1024)throw new Error('CSV 文件不能超过 2 MB');
  text=String(text).replace(/^\uFEFF/,'');const rows=[];let row=[],field='',quoted=false,closed=false;
  const finishField=()=>{row.push(field);field='';closed=false;};
  const finishRow=()=>{finishField();if(row.some(cell=>String(cell).trim()!==''))rows.push(row);row=[];};
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(quoted){if(ch==='"'&&text[i+1]==='"'){field+='"';i++;}else if(ch==='"'){quoted=false;closed=true;}else field+=ch;continue;}
    if(closed){if(ch===','){finishField();continue;}if(ch==='\r'||ch==='\n'){if(ch==='\r'&&text[i+1]==='\n')i++;finishRow();continue;}if(ch===' '||ch==='\t')continue;throw new Error('CSV 引号后出现多余字符，请检查文件格式');}
    if(ch==='"'){if(field.trim()!=='')throw new Error('CSV 未加引号字段中包含双引号');field='';quoted=true;continue;}
    if(ch===','){finishField();continue;}if(ch==='\r'||ch==='\n'){if(ch==='\r'&&text[i+1]==='\n')i++;finishRow();continue;}field+=ch;
  }
  if(quoted)throw new Error('CSV 包含未闭合的引号');if(field!==''||row.length)finishRow();if(!rows.length)throw new Error('CSV 文件没有可读取的数据');
  const header=rows.shift().map(normalizeHeader);const columns={};
  for(const [key,aliases] of Object.entries(csvHeaders)){const names=new Set(aliases.map(normalizeHeader));columns[key]=header.findIndex(value=>names.has(value));}
  if(columns.name<0)throw new Error('未找到客户名称列，支持 name、company、公司名称、客户名称等标题');
  const nonempty=rows.filter(record=>record.some(cell=>String(cell).trim()!==''));if(nonempty.length>60)throw new Error('单个 CSV 最多导入 60 行客户');
  const cell=(record,key)=>columns[key]<0?'':String(record[columns[key]]??'').trim();const parts=value=>value.split(';').map(v=>v.trim()).filter(Boolean);
  const leads=nonempty.map((record,index)=>{
    const name=cell(record,'name');if(!name)throw new Error(`第 ${index+2} 行缺少客户名称`);
    const socials=parts(cell(record,'social')).map((url,i)=>{const href=safeUrl(url);if(!href)return null;const follower=parts(cell(record,'followers'))[i];const count=follower==null||follower===''?null:Number(follower.replaceAll(',',''));return {url:href,followers:Number.isFinite(count)&&count>=0?count:null};}).filter(Boolean);
    const review=cell(record,'review');
    return {name,address:cell(record,'address'),website:safeUrl(cell(record,'website'))||'',phone:cell(record,'phone'),mapsUrl:safeUrl(cell(record,'mapsUrl'))||'',emails:parts(cell(record,'email')).map(email=>({email})),whatsapp:parts(cell(record,'whatsapp')),socials,reviews:review?[{text:review}]:[],source:'用户导入数据'};
  });
  if(!leads.length)throw new Error('CSV 文件中没有客户行');return leads;
}
function downloadCsvTemplate(){
  const content='\uFEFFname,address,website,phone,mapsurl,email,whatsapp,social,followers,review\r\n';
  const url=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='lead-import-template.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function importCsvFile(file){
  if(!file)return;if(file.size>2*1024*1024){toast('CSV 文件不能超过 2 MB',true);return;}
  const form=$('#market-form');if(!form.reportValidity()){setView('leads');return;}
  let leads;try{leads=parseCsv(await file.text());}catch(e){toast(e.message,true);return;}
  if(state.busy)return;state.busy=true;render();
  try{
    const market={country:form.elements.country.value.trim(),region:form.elements.region.value.trim(),category:form.elements.category.value.trim()};
    const body={market,icp:form.elements.icp.value,limit:leads.length,crawl:form.elements.crawl.checked,enrich:form.elements.enrich.checked,verify:form.elements.verify.checked,ai:form.elements.ai.checked,authorizedData:true,leads};
    const job=await api('/api/jobs/import',{method:'POST',body:JSON.stringify(body)});
    state.selected=job;persist(job.id);state.filter='all';state.query='';$('#search-leads').value='';$$('.filter-tab').forEach(b=>b.classList.toggle('active',b.dataset.filter==='all'));
    state.jobs.unshift({...job,count:job.leads?.length||leads.length});setView('leads');render();await refreshJobs();toast(`已导入 ${leads.length} 行本地 CSV 客户数据`);
  }catch(e){toast(e.message,true);}finally{state.busy=false;render();}
}

async function importBrowserFile(file) {
  if(!file)return;
  if(file.size>5*1024*1024){toast('插件 JSON 文件不能超过 5 MB',true);return;}
  let body;
  try{
    const text=await file.text();if(new TextEncoder().encode(text).byteLength>5*1024*1024)throw Error('插件 JSON 文件不能超过 5 MB');
    body=JSON.parse(text.replace(/^\uFEFF/,''));
    if(!body||Array.isArray(body)||body.source!=='chrome'||body.ownerAuthorized!==true)throw Error('请选择 Chrome 插件导出的 JSON，须包含原始 source 和 ownerAuthorized 标记');
    if(!Array.isArray(body.leads)||!body.leads.length||body.leads.length>60)throw Error('插件 JSON 须包含 1–60 家客户');
    if(!body.market||!['country','region','category'].every(key=>typeof body.market[key]==='string'&&body.market[key].trim()))throw Error('插件 JSON 缺少国家、区域或类目信息');
  }catch(e){toast(e instanceof SyntaxError?'JSON 格式无效，请使用插件导出的原始文件':e.message,true);return;}
  if(state.busy)return;state.busy=true;render();
  try{
    const job=await api('/api/jobs/browser',{method:'POST',body:JSON.stringify(body)});
    await refreshJobs();await selectJob(job.id);toast('已导入 '+body.leads.length+' 家 Chrome 采集客户，开始整理与分析');
  }catch(e){toast(e.message,true);}finally{state.busy=false;render();}
}

async function cancelJob(id) {
  await api(`/api/jobs/${encodeURIComponent(id)}/cancel`,{method:'POST',body:'{}'});
  await refreshJobs(); toast('已请求取消，已采集数据会保留');
}
function download(id) { const anchor=document.createElement('a');anchor.href=`/api/jobs/${encodeURIComponent(id)}/export`;anchor.download='';document.body.append(anchor);anchor.click();anchor.remove(); }
function detail(index) {
  const lead=state.selected?.leads?.[index]; if(!lead)return;
  const a=lead.analysis;
  const browser=browserImported(state.selected.input);
  const imported=state.selected.input.imported||state.selected.input.authorizedData;
  const demo=state.selected.input.demo;
  const dataSource=demo?'演示数据':browser?'Chrome 采集 Google Maps':imported?'用户导入数据':'Google Maps 与公开官网';
  const section=(title,body)=>`<section class="detail-section"><h3>${escapeHtml(title)}</h3>${body}</section>`;
  const list=items=>items.length?`<ul>${items.map(item=>`<li>${item}</li>`).join('')}</ul>`:'<p>尚无数据</p>';
  $('#detail-body').innerHTML=`<h2 class="detail-title" id="detail-title">${escapeHtml(lead.name)}</h2><p class="detail-meta">${escapeHtml(lead.address || '地址未知')}<br>${lead.rating!=null?`★ ${escapeHtml(lead.rating)} · ${escapeHtml(lead.reviewCount??0)} 条评价`:'暂无评价数据'} · ${escapeHtml(dateText(lead.collectedAt||state.selected.updatedAt))}</p>${state.selected.input.demo?'<div class="demo-banner">以下为虚构演示数据，联系方式不可使用，评分未调用大模型。</div>':''}
  <div class="detail-score">${scoreHtml(a)}<span class="detail-meta">${escapeHtml(a?.model || '尚未分析')}${a?.analyzedAt ? ' · '+escapeHtml(dateText(a.analyzedAt)) : ''}</span></div>
  ${section('公开联系方式',list([
    ...(lead.website?[`官网 ${link(lead.website)}`]:[]),...(lead.mapsUrl?[browser?`Chrome 采集页面 ${link(lead.mapsUrl,'打开 Google Maps')}`:imported?`用户提供的地图链接 ${link(lead.mapsUrl,'打开地图')}`:`地图资料由 ${link(lead.mapsUrl,'Google Maps')} 提供`]:[]),...(lead.phone?[`电话 ${link(`tel:${lead.phone}`,lead.phone,['tel:'])}`]:[]),
    ...arr(lead.emails).map(e=>`邮箱 ${link(`mailto:${e.email}`,e.email,['mailto:'])}<br><span class="tiny">${escapeHtml(e.status)} · 来源 ${link(e.source,e.source)}${e.verificationSource?' · 验证服务 '+link(e.verificationSource):''}${e.verificationError?' · '+escapeHtml(e.verificationError):''}</span>`),
    ...arr(lead.whatsapp).map(w=>`WhatsApp ${link(w)}`)
  ]))}
  ${section('社媒账号与粉丝数',list(arr(lead.socials).map(s=>`${link(s.url,host(s.url))} · ${Number.isFinite(s.followers)&&s.followers>=0?`${s.approximate?'约 ':''}${escapeHtml(s.followers.toLocaleString('zh-CN'))} 位粉丝`:'粉丝数未知'}${s.source?`<span class="tiny">${link(s.source,'查看来源')}</span>`:''}${s.status?`<span class="tiny">采集状态 ${escapeHtml(s.status)}</span>`:''}${s.method?`<span class="tiny">采集方式 ${escapeHtml(s.method)}</span>`:''}${s.evidence?`<span class="tiny">页面证据 ${escapeHtml(s.evidence)}</span>`:''}${s.checkedAt?`<span class="tiny">采集时间 ${escapeHtml(dateText(s.checkedAt))}</span>`:''}`)))}
  ${section('ICP 匹配与评分依据',a?`<p>${escapeHtml(a.icpMatch)}</p><p>${escapeHtml(a.rationale)}</p><p class="detail-gap">建议行动 ${escapeHtml(a.nextAction||'尚无建议')}</p>`:'<p>尚未分析。保存模型配置后，可使用重新分析。</p>')}
  ${section('门店规模估算',`<p>${escapeHtml(a?.sizeEstimate||'尚未分析')}</p><p>置信度 ${escapeHtml(a?.sizeConfidence||'未知')} · 实际提供给模型 ${escapeHtml(a?.photoCount??0)} 张照片</p><p class="tiny">照片视角有限，无法据此确认精确面积。无照片时不应输出具体面积。</p>`)}
  ${section('评论痛点与证据',arr(a?.painPoints).length?arr(a.painPoints).map(p=>`<p><strong>${escapeHtml(p.pain)}</strong></p><blockquote>${escapeHtml(p.evidence||'未提供引用')}</blockquote><p class="${p.supported?'tiny':'warning'}">${p.supported?'引用已在原始评论中匹配，仍需核对语境':'引用未能在评论中匹配，请人工复核'}</p>`).join(''):'<p>尚无有证据支持的痛点分析。</p>')}
  ${section(`${demo?'演示评论':browser?'Chrome 采集评论':imported?'用户提供评论':'Google Maps 抽样评论'}（${arr(lead.reviews).length} 条）`,arr(lead.reviews).length?arr(lead.reviews).map(r=>`<blockquote>${escapeHtml(r.text||'无文字内容')}</blockquote><p class="tiny">${r.authorUrl?link(r.authorUrl,r.author||'作者'):escapeHtml(r.author||'作者未知')} · ${r.rating!=null?'★ '+escapeHtml(r.rating)+' · ':''}${escapeHtml(dateText(r.time))} ${r.source?link(r.source,'查看来源'):''}</p>`).join(''):`<p>${demo?'演示客户没有可用评论。':browser?'没有采集到已加载的评论内容。':imported?'未导入评论内容。':'没有可用的评论。Google Places 仅返回部分评论。'}</p>`)}
  ${section('照片链接',arr(lead.photos).length?`<p class="photo-note">照片链接，点击打开。链接可能过期。</p><div class="photo-references">${arr(lead.photos).map((p,i)=>`<div><strong>照片 ${i+1}</strong>${p.url?`<p class="photo-link-row">照片链接 · ${link(p.url,'打开原图')}</p>`:'<p class="photo-link-row">暂未生成照片链接</p>'}${arr(p.authors).map(author=>`<p class="photo-credit">${author.uri?link(author.uri,author.displayName||'照片作者'):escapeHtml(author.displayName||'照片作者')}</p>`).join('')}${browser&&!arr(p.authors).length?'':''}</div>`).join('')}</div>`:'<p>没有可用照片链接。</p>')}
  ${section('瀑布式补全记录',list(arr(lead.waterfall).map(w=>`${escapeHtml(w.provider)} · ${escapeHtml(w.status)} · 新增 ${escapeHtml(w.addedEmails??0)} 个邮箱`)))}
  ${section('数据来源与限制',`<p>本条线索的数据入口 ${escapeHtml(dataSource)}</p>`+list([...arr(lead.sources).map(s=>link(s)),...arr(lead.attributions).map(at=>at.providerUri?link(at.providerUri,at.provider||at.providerUri):escapeHtml(at.provider||'')),...arr(lead.notes).map(n=>escapeHtml(n))]))}`;
  $('#detail').setAttribute('aria-labelledby','detail-title');
  $('#detail').showModal();
}
function updateProviderFields() {
  $$('.provider-row').forEach(row => {
    const i = row.dataset.provider;
    const type = row.querySelector('select').value;
    $('[data-provider-custom]',row).classList.toggle('hidden',type!=='custom');
    $('[data-provider-custom] input',row).disabled=type!=='custom';
    $$('[data-provider-tomba]',row).forEach(el=>el.classList.toggle('hidden',type!=='tomba'));
    const changed=type!==row.dataset.savedType;
    const key=$('input[name="providerKey'+i+'"]',row);
    if(changed&&!key.value){$('input[name="providerClear'+i+'"]',row).checked=true;row.dataset.autoKeyClear='1';key.placeholder='服务类型已更改，请填写对应 Key';}else if(!changed&&row.dataset.autoKeyClear){$('input[name="providerClear'+i+'"]',row).checked=false;delete row.dataset.autoKeyClear;key.placeholder='留空可保留已保存的 Key';}
  });
}
function updateVerifyFields() {
  const form=$('#settings-form');const type=form.elements.verifyType.value;
  $('[data-verify-custom]').classList.toggle('hidden',type!=='custom');
  form.elements.verifyUrl.disabled=type!=='custom';
  $$('[data-verify-tomba]').forEach(el=>el.classList.toggle('hidden',type!=='tomba'));
}
function populateSettings(data) {
  const form=$('#settings-form');
  for(const key of ['aiUrl','aiModel','httpProxy','verifyUrl'])form.elements[key].value=data[key]||'';
  form.elements.vision.checked=data.vision!==false;
  form.elements.verifyType.value=data.verifyType||'custom';
  form.elements.verifyType.dataset.savedType=data.verifyType||'custom';
  updateVerifyFields();
  for(const key of ['googleKey','aiKey','verifyKey','verifySecret']){form.elements[key].value='';form.elements[key].placeholder=data[key+'Set']?'已保存，留空保持不变':key==='aiKey'?'粘贴模型 API Key':'粘贴 API Key';form.elements[key+'Clear'].checked=false;}
  $('#providers').innerHTML=Array.from({length:3},(_,i)=>{
    const p=data.providers?.[i]||{};
    const type=['custom','hunter','tomba'].includes(p.type)?p.type:'custom';
    return `<div class="provider-row" data-provider="${i}" data-saved-type="${type}"><label>补全服务 ${i+1}<select name="providerType${i}"><option value="custom" ${type==='custom'?'selected':''}>自定义 JSON</option><option value="hunter" ${type==='hunter'?'selected':''}>Hunter</option><option value="tomba" ${type==='tomba'?'selected':''}>Tomba</option></select></label><label>备注名称<input name="providerName${i}" value="${escapeHtml(p.name||'')}" maxlength="80" placeholder="可选备注"></label><label>API Key<div class="key-input-row"><input type="password" data-api-key name="providerKey${i}" autocomplete="off" placeholder="${p.keySet?'已保存':'粘贴 API Key'}"><button type="button" class="btn small light key-save" data-save-key="providerKey${i}">保存 Key</button></div></label><label class="check"><input type="checkbox" name="providerClear${i}">清除 Key</label><label data-provider-custom>接口 URL<input type="url" name="providerUrl${i}" value="${escapeHtml(p.url||'')}" placeholder="https://your-service.example/enrich"></label><label data-provider-tomba>Tomba API Secret<div class="key-input-row"><input type="password" data-api-key name="providerSecret${i}" autocomplete="off" placeholder="${p.secretSet?'已保存':'粘贴 Secret'}"><button type="button" class="btn small light key-save" data-save-key="providerSecret${i}">保存</button></div></label><label class="check" data-provider-tomba><input type="checkbox" name="providerSecretClear${i}">清除 Secret</label></div>`;
  }).join('');
  updateProviderFields();
}
async function saveCredential(fieldName,button){
  const form=$('#settings-form'),input=form.elements[fieldName];if(!input)return;
  const value=input.value.trim();if(!value){toast('请先粘贴 API Key',true);input.focus();return;}
  button.disabled=true;
  try{
    const body={value};
    if(fieldName.startsWith('providerKey')||fieldName.startsWith('providerSecret')){
      const index=Number(fieldName.match(/\d+$/)?.[0]),type=form.elements['providerType'+index].value;
      body.name=fieldName.startsWith('providerKey')?'providerKey':'providerSecret';body.index=index;
      body.provider={type,name:form.elements['providerName'+index].value,url:type==='custom'?form.elements['providerUrl'+index].value:''};
    }else body.name=fieldName;
    await api('/api/settings/credential',{method:'PUT',body:JSON.stringify(body)});
    input.value='';input.placeholder='已保存，留空保持不变';
    const clear=form.elements[fieldName+'Clear'];if(clear)clear.checked=false;
    if(fieldName.startsWith('providerKey')){
      const index=Number(fieldName.match(/\d+$/)?.[0]),row=$$('.provider-row').find(row=>Number(row.dataset.provider)===index);
      form.elements[fieldName.replace('providerKey','providerClear')].checked=false;row.dataset.savedType=form.elements['providerType'+index].value;delete row.dataset.autoKeyClear;
    }
    if(fieldName.startsWith('providerSecret'))form.elements[fieldName.replace('providerSecret','providerSecretClear')].checked=false;
    $('#save-result').textContent='Key 已保存到本机';toast(fieldName.includes('Secret')?'Secret 已保存到本机':'API Key 已保存到本机');
  }catch(error){toast(error.message,true);}finally{button.disabled=false;}
}
async function saveSettings(event) {
  event.preventDefault(); const form=event.currentTarget;const button=$('button[type=submit]',form);button.disabled=true;$('#save-result').textContent='正在保存…';
  const body={};for(const key of ['aiUrl','aiModel','httpProxy','verifyUrl','googleKey','aiKey','verifyKey','verifyType','verifySecret'])body[key]=form.elements[key].value;
  for(const key of ['googleKeyClear','aiKeyClear','verifyKeyClear','verifySecretClear','vision'])body[key]=form.elements[key].checked;
  if(body.verifyKey)body.verifyKeyClear=false;
  body.providers=Array.from({length:3},(_,i)=>{
    const type=form.elements[`providerType${i}`].value;
    return {type,name:form.elements[`providerName${i}`].value,url:type==='custom'?form.elements[`providerUrl${i}`].value:'',key:form.elements[`providerKey${i}`].value,keyClear:form.elements[`providerClear${i}`].checked&&!form.elements[`providerKey${i}`].value,secret:type==='tomba'?form.elements[`providerSecret${i}`].value:'',secretClear:type!=='tomba'||form.elements[`providerSecretClear${i}`].checked};
  });
  if(body.verifyType!=='custom')body.verifyUrl='';
  if(body.verifyType!=='tomba'){body.verifySecret='';body.verifySecretClear=true;}
  try{populateSettings(await api('/api/settings',{method:'PUT',body:JSON.stringify(body)}));$('#save-result').textContent='已保存到本机';$('#test-result').textContent='';toast('服务配置已保存，密钥已从表单中清空');}catch(e){$('#save-result').textContent='保存失败';toast(e.message,true);}finally{button.disabled=false;}
}
async function reanalyze() {
  if(!state.selected||state.busy)return;
  state.busy=true;render();
  try{const job=await api(`/api/jobs/${encodeURIComponent(state.selected.id)}/analyze`,{method:'POST',body:JSON.stringify({icp:$('#market-form').elements.icp.value})});state.selected=job;await refreshJobs();toast('重新分析已启动');}catch(e){toast(e.message,true);}finally{state.busy=false;render();}
}
$$('.nav').forEach(button=>button.addEventListener('click',()=>setView(button.dataset.view)));
$('#market-form').addEventListener('submit',event=>{event.preventDefault();startTask(false);});
for(const id of ['#demo-top','#demo-empty'])$(id).addEventListener('click',()=>startTask(true));
for(const id of ['#export-top','#export-results'])$(id).addEventListener('click',()=>state.selected&&download(state.selected.id));
$('#new-job').addEventListener('click',()=>{setView('leads');$('#market-form').elements.country.focus();});
$('#import-browser').addEventListener('click',()=>$('#browser-file').click());
$('#browser-file').addEventListener('change',event=>{const file=event.target.files?.[0];importBrowserFile(file).finally(()=>{event.target.value='';});});
$('#import-csv').addEventListener('click',()=>$('#csv-file').click());
$('#download-template').addEventListener('click',downloadCsvTemplate);
$('#csv-file').addEventListener('change',event=>{const file=event.target.files?.[0];importCsvFile(file).finally(()=>{event.target.value='';});});
$('#cancel-job').addEventListener('click',()=>{const job=state.jobs.find(active);if(job)cancelJob(job.id).catch(e=>toast(e.message,true));});
$('#analyze-again').addEventListener('click',reanalyze);
$('#search-leads').addEventListener('input',event=>{state.query=event.target.value;render();});
$$('.filter-tab').forEach(button=>button.addEventListener('click',()=>{state.filter=button.dataset.filter;$$('.filter-tab').forEach(b=>b.classList.toggle('active',b===button));render();}));
$('#lead-rows').addEventListener('click',event=>{const button=event.target.closest('[data-detail]');if(button)detail(Number(button.dataset.detail));});
$('#close-detail').addEventListener('click',()=>$('#detail').close());
$('#detail').addEventListener('click',event=>{if(event.target===$('#detail')){const rect=event.target.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)event.target.close();}});
$('#history-list').addEventListener('click',async event=>{
  const button=event.target.closest('button');if(!button||button.disabled)return;
  try{
    if(button.dataset.jobOpen)await selectJob(button.dataset.jobOpen);
    else if(button.dataset.jobExport)download(button.dataset.jobExport);
    else if(button.dataset.jobCancel)await cancelJob(button.dataset.jobCancel);
    else if(button.dataset.jobDelete&&window.confirm('删除此任务及其本地客户数据？已导出的 Excel 不受影响。')){
      button.disabled=true;await api(`/api/jobs/${encodeURIComponent(button.dataset.jobDelete)}`,{method:'DELETE'});
      if(state.selected?.id===button.dataset.jobDelete){state.selected=null;persist(null);}
      await refreshJobs();toast('任务及本地客户数据已删除');
    }
  }catch(e){toast(e.message,true);button.disabled=false;}
});
$('#settings-form').addEventListener('click',event=>{
  const button=event.target.closest('[data-save-key]');if(button)void saveCredential(button.dataset.saveKey,button);
});
$('#settings-form').addEventListener('keydown',event=>{
  if(event.key!=='Enter'||!event.target.matches('[data-api-key]'))return;
  event.preventDefault();const button=$$('[data-save-key]').find(item=>item.dataset.saveKey===event.target.name);
  if(button)void saveCredential(event.target.name,button);
});
$('#settings-form').addEventListener('submit',saveSettings);
$('#providers').addEventListener('change',event=>{if(event.target.matches('select'))updateProviderFields();});
$('#settings-form').elements.verifyType.addEventListener('change',event=>{
  const form=$('#settings-form');
  if(event.target.value!==event.target.dataset.savedType&&!form.elements.verifyKey.value){form.elements.verifyKeyClear.checked=true;event.target.dataset.autoKeyClear='1';form.elements.verifyKey.placeholder='服务类型已更改，请填写对应 Key';}else if(event.target.value===event.target.dataset.savedType&&event.target.dataset.autoKeyClear){form.elements.verifyKeyClear.checked=false;delete event.target.dataset.autoKeyClear;form.elements.verifyKey.placeholder='留空可保留已保存的 Key';}
  updateVerifyFields();
});
$('#test-ai').addEventListener('click',async()=>{const button=$('#test-ai');button.disabled=true;$('#test-result').textContent='正在连接…';try{const result=await api('/api/settings/test',{method:'POST',body:'{}'});$('#test-result').textContent=result.message||'连接成功';}catch(e){$('#test-result').textContent=e.message;toast(e.message,true);}finally{button.disabled=false;}});
(async()=>{
  try{
    const [settings,jobs]=await Promise.all([api('/api/settings'),api('/api/jobs')]);populateSettings(settings);state.jobs=jobs;
    const requestedId=new URLSearchParams(location.search).get('job');let id;try{id=localStorage.getItem('leadStudioJob');}catch{}
    const selected=jobs.find(j=>j.id===requestedId)||jobs.find(j=>j.id===id)||jobs.find(active)||jobs[0];
    if(selected){state.selected=await api(`/api/jobs/${encodeURIComponent(selected.id)}`);persist(selected.id);const form=$('#market-form');const market=marketOf(state.selected.input);for(const key of ['country','region','category'])if(market[key]!=null)form.elements[key].value=market[key];if(state.selected.input.icp!=null)form.elements.icp.value=state.selected.input.icp;}
    render();schedulePoll();
  }catch(e){toast(`初始化失败 · ${e.message}`,true);populateSettings({});render();}
})();



