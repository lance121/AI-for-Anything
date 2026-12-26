(() => {
  'use strict';
  if (globalThis.XunKeMapsParser) return;
  const text = value => String(value || '').replace(/\s+/g, ' ').trim();
  const list = (root, selector) => root ? Array.from(root.querySelectorAll(selector)) : [];
  const visible = el => {if(!el||el.hidden||el.closest('[hidden]')||el.style?.display==='none')return false;const css=el.ownerDocument?.defaultView?.getComputedStyle?.(el);return !css||(css.display!=='none'&&css.visibility!=='hidden');};
  const first = (root, selector) => list(root, selector).find(visible);
  const value = (root, selector) => text(first(root, selector)?.textContent);
  const url = raw => {try { const u = new URL(raw); return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.href : ''; } catch { return ''; }};
  const maps = raw => {try {const u=new URL(raw);return u.protocol==='https:'&&((u.hostname==='www.google.com'&&/^\/maps(?:\/|$)/.test(u.pathname))||u.hostname==='maps.google.com');}catch{return false;}};
  const key = raw => {try {const u=new URL(raw);return (u.searchParams.get('cid') || u.pathname.match(/!1s([^!]+)/)?.[1] || u.pathname.replace(/\/@.*$/,'') || u.href).toLowerCase();}catch{return raw;}};
  const number = raw => {const m=text(raw).match(/\d[\d,.]*/);if(!m)return null;const n=Number(m[0].replace(/,/g,''));return Number.isFinite(n)?n:null;};
  function blocked(doc, locationUrl='') {
    if (/accounts\.google\.com|\/sorry\//i.test(locationUrl) || doc.querySelector('#captcha-form,form[action*="/sorry/"],iframe[src*="recaptcha"][title*="challenge"]')) return 'Google 要求登录或人机验证，请在地图页手动处理后重新开始。';
    const body=text(doc.body?.innerText || doc.body?.textContent).slice(0,16000);
    if (/Our systems have detected unusual traffic|我们的系统检测到您的计算机网络中存在异常流量|unusual traffic from your computer network|请证明您不是机器人|检测到异常流量/i.test(body)) return 'Google 检测到异常流量，采集已暂停。请手动处理，扩展不会绕过验证。';
    if (doc.querySelector('form[action*="consent.google"]') || /Before you continue to Google|在继续前往 Google 之前/.test(text(doc.title))) return 'Google 正在显示隐私或登录确认页，请先在页面完成操作。';
    return '';
  }
  function cards(doc) {
    const feed=first(doc,'[role="feed"]');
    const anchors=list(feed||doc,'a[href*="/maps/place/"],a[href*="maps.google.com/maps?cid="]');
    const found=new Map();
    for(const a of anchors){const href=url(a.href||a.getAttribute('href'));if(!maps(href))continue;const id=key(href);if(!found.has(id))found.set(id,{id,url:href,name:text(a.getAttribute('aria-label')||a.closest('[role="article"]')?.querySelector('h3')?.textContent||a.textContent)});}
    return [...found.values()];
  }
  function parsePlace(doc, locationUrl='') {
    const name=value(doc,'h1.DUwDvf,h1.fontHeadlineLarge,[role="main"] h1,h1');
    const addressEl=first(doc,'[data-item-id="address"]');
    const phoneEl=first(doc,'[data-item-id^="phone:"]');
    let website=first(doc,'a[data-item-id="authority"],a[data-item-id*="website"]')?.href||'';
    try{const u=new URL(website);if(u.hostname==='www.google.com'&&u.pathname==='/url')website=u.searchParams.get('q')||u.searchParams.get('url')||'';}catch{}
    const ratingEl=first(doc,'.F7nice span[aria-hidden="true"],[role="img"][aria-label*="stars"],[role="img"][aria-label*="星"]');
    const rating=number(ratingEl?.textContent||ratingEl?.getAttribute('aria-label'));
    const countEl=first(doc,'.F7nice span[aria-label*="review"],.F7nice span[aria-label*="评价"],button[aria-label*="reviews"],button[aria-label*="评价"]');
    const reviewNodes=list(doc,'[data-review-id],.jftiEf').filter(visible);
    const reviewTexts=new Set();const reviews=[];
    for(const node of reviewNodes){const raw=value(node,'.wiI7pd,.MyEned,[data-review-text]');if(!raw||reviewTexts.has(raw))continue;reviewTexts.add(raw);reviews.push({text:raw.slice(0,4000),rating:number(node.querySelector('[role="img"]')?.getAttribute('aria-label')),source:locationUrl});if(reviews.length>=20)break;}
    const nameNode=first(doc,'h1.DUwDvf,h1.fontHeadlineLarge,[role="main"] h1,h1');const detailPane=nameNode?.closest('[role="main"]');
    const photos=[];const imageUrls=new Set();
    for(const img of list(detailPane,'img[src*="googleusercontent.com"],img[src*="ggpht.com"]')){if(!visible(img)||img.closest('[data-review-id] a[href*="contrib"]'))continue;const src=url(img.currentSrc||img.src||img.getAttribute('src'));if(!src||!/^https:\/\/(?:[^/]+\.)?(?:googleusercontent\.com|ggpht\.com)\//i.test(src)||imageUrls.has(src))continue;const w=Number(img.getAttribute('width')||img.naturalWidth||0);if(w&&w<80)continue;imageUrls.add(src);photos.push({url:src,source:locationUrl,kind:'visible_google_maps',alt:text(img.alt).slice(0,200)});if(photos.length>=12)break;}
    const cleanLabel=(el,prefix)=>text(el?.querySelector('.Io6YTe')?.textContent||el?.textContent||el?.getAttribute('aria-label')).replace(prefix,'').trim();
    return {name,address:cleanLabel(addressEl,/^(?:Address|地址|地址信息)[:：]?\s*/i),website:url(website),phone:cleanLabel(phoneEl,/^(?:Phone|电话|电话号码)[:：]?\s*/i),mapsUrl:maps(locationUrl)?locationUrl:'',rating:rating!==null&&rating<=5?rating:null,reviewCount:number(countEl?.getAttribute('aria-label')||countEl?.textContent),reviews,photos,photoUrls:photos.map(p=>p.url),emails:[],socials:[],whatsapp:[],source:'chrome',sources:[locationUrl].filter(Boolean),collectedAt:new Date().toISOString()};
  }
  globalThis.XunKeMapsParser=Object.freeze({text,url,isMapsUrl:maps,key,blocked,cards,parsePlace});
})();
