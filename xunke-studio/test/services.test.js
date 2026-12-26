import {test, afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {request, robotsAllowed, extractContacts, emailFormat, verifyEmail, normalizePlace, searchPlaces, placeDetails, parseAnalysis, analyzeLead, enrich, chatUrl, aiProtocol, aiEndpoint, publicUrl, limitedText, crawlWebsite, setNetworkProxy} from '../lib/services.js';
const originalFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=originalFetch;});
const response=(data,status=200,headers={})=>new Response(typeof data==='string'?data:JSON.stringify(data),{status,headers:{'Content-Type':'application/json',...headers}});
const lead=()=>normalizePlace({id:'test',displayName:{text:'Store'},formattedAddress:'Address',websiteUri:'https://example.com',reviews:[{text:{text:'补货时间太长，希望有更多现货选择。'},rating:3} ]},'UK');
const analysis=(extra={})=>({score:86,icpMatch:'匹配',rationale:'证据',sizeEstimate:'大型门店',sizeConfidence:'高',painPoints:[{pain:'补货周期长',evidence:'补货时间太长'}],nextAction:'跟进',...extra});

test('request allows manual redirects and rejects HTTP errors',async()=>{
 globalThis.fetch=async()=>response('',302,{Location:'/contact'});assert.equal((await request('http://93.184.216.34',{redirect:'manual'})).status,302);
 await assert.rejects(request('http://93.184.216.34'),/HTTP 302/);
 globalThis.fetch=async()=>response({error:'secret'},429);await assert.rejects(request('http://93.184.216.34'),/HTTP 429/);
});
test('robots handles longest match, end anchor, wildcard and agent group',()=>{
 const rules='User-agent: *\nDisallow: /private\nAllow: /private/public\nDisallow: /*.pdf$';assert.equal(robotsAllowed(rules,'/private/a'),false);assert.equal(robotsAllowed(rules,'/private/public/a'),true);assert.equal(robotsAllowed(rules,'/a.pdf'),false);assert.equal(robotsAllowed(rules,'/a.pdf?x'),true);
 assert.equal(robotsAllowed('User-agent: *\nDisallow: /\nUser-agent: LocalLeadStudio\nAllow: /','/anything'),true);
});
test('extracts public contacts safely with correct same-origin contact pages',()=>{
 const data=extractContacts('<body>Email sales@example.com <a href="mailto:sales%40example.com">Email</a><a href="https://instagram.com/store">IG</a><a href="https://instagram.com.evil.test/store">fake</a><a href="https://wa.me/123456">WA</a><a href="/contact">Contact</a><script>secret@evil.com</script></body>','https://example.com');
 assert.deepEqual(data.emails,['sales@example.com']);assert.equal(data.socials.length,1);assert.deepEqual(data.contactPages,['https://example.com/contact']);assert.equal(data.whatsapp.length,1);
});
test('validates conservative email syntax',()=>{assert.ok(emailFormat('sales+uk@example.co.uk'));for(const x of ['a..b@example.com','.a@example.com','a.@example.com','a@-example.com','x@y',null])assert.equal(emailFormat(x),false);});
test('email MX check does not claim mailbox deliverability',async()=>{
 const e={email:'sales@example.com'};await verifyEmail(e,{},undefined,{resolveMx:async()=>[{exchange:'mx.example.com'}]});assert.equal(e.verificationCode,'mx_only');assert.match(e.status,/未确认/);
 const n={email:'sales@example.com'};await verifyEmail(n,{},undefined,{resolveMx:async()=>[{exchange:'.'}]});assert.equal(n.verificationCode,'null_mx');
 const blank={email:'sales@example.com'};await verifyEmail(blank,{},undefined,{resolveMx:async()=>[{exchange:'',priority:0}]});assert.equal(blank.verificationCode,'null_mx');
});
test('email verification stores documented fields only and normalizes catch-all',async()=>{
 globalThis.fetch=async()=>response({status:'catch_all',key:'do-not-store'});const e={email:'sales@example.com'};await verifyEmail(e,{verifyUrl:'http://127.0.0.1/verify?token=x'},undefined,{resolveMx:async()=>[]});assert.equal(e.verificationCode,'catch_all');assert.equal(e.verificationSource,'http://127.0.0.1/verify');assert.ok(!JSON.stringify(e).includes('do-not-store'));
});
test('aborted email verification skips DNS and external service',async()=>{const c=new AbortController();c.abort();let n=0;await assert.rejects(verifyEmail({email:'a@example.com'},{},c.signal,{resolveMx:async()=>{n++;return [];}}));assert.equal(n,0);});
test('Google search deduplicates and retains pagination parameters',async()=>{
 const calls=[],saved=[];globalThis.fetch=async(_url,opts)=>{calls.push(JSON.parse(opts.body));return response(calls.length===1?{places:[{id:'a'},{id:'b'}],nextPageToken:'p2'}:{places:[{id:'b'},{id:'c'}]});};
 const found=await searchPlaces({category:'store',region:'London',country:'UK',limit:3},{googleKey:'x'},undefined,(n,rows)=>saved.push([n,rows.length]));assert.deepEqual(found.map(x=>x.id),['a','b','c']);assert.equal(calls[0].pageSize,calls[1].pageSize);assert.equal(calls[1].textQuery,calls[0].textQuery);assert.equal(calls[1].pageToken,'p2');assert.deepEqual(saved,[[2,2],[3,3]]);
});
test('Google repeated page token stops with partial results callback',async()=>{
 let pages=0,saved=0;globalThis.fetch=async()=>response({places:[{id:'a'}],nextPageToken:'same'});await assert.rejects(searchPlaces({category:'x',region:'x',country:'x',limit:20},{googleKey:'x'},undefined,n=>{saved=n;pages++;}),/重复分页/);assert.equal(pages,2);assert.equal(saved,1);
});
test('Google place details preserves enrichment, analysis and notes',async()=>{
 const l=lead();l.emails=[{email:'a@example.com'}];l.analysis={score:99};l.notes.push('keep');globalThis.fetch=async()=>response({id:'test',displayName:{text:'Updated'},reviews:[]});await placeDetails(l,{googleKey:'x'});assert.equal(l.name,'Updated');assert.equal(l.emails[0].email,'a@example.com');assert.equal(l.analysis.score,99);assert.ok(l.notes.includes('keep'));
});
test('AI parser verifies exact evidence and rejects malformed scores',()=>{
 const a=parseAnalysis('```json\n'+JSON.stringify(analysis({painPoints:[{pain:'x',evidence:'补货时间太长'},{pain:'y',evidence:'不存在的评论'},null]}))+'\n```',lead());assert.equal(a.painPoints[0].supported,true);assert.equal(a.painPoints[1].supported,false);assert.equal(a.painPoints.length,2);assert.throws(()=>parseAnalysis('null',lead()),/评分/);assert.throws(()=>parseAnalysis(JSON.stringify(analysis({score:101})),lead()),/评分/);
});
test('AI uses plain text content without images and forces unknown store size',async()=>{
 let body;globalThis.fetch=async(_url,opts)=>{body=JSON.parse(opts.body);return response({choices:[{message:{content:JSON.stringify(analysis())}}]});};const result=await analyzeLead(lead(),{country:'UK',region:'London',category:'home'},{aiUrl:'http://127.0.0.1:9999/v1',aiModel:'test'});assert.equal(typeof body.messages[1].content,'string');assert.equal(result.photoCount,0);assert.equal(result.sizeConfidence,'低');assert.match(result.sizeEstimate,/无法判断/);
});
test('Anthropic-compatible URL selects Messages API endpoint',()=>{
 assert.equal(aiProtocol('https://api.deepseek.com/anthropic'),'anthropic');
 assert.equal(aiEndpoint('https://api.deepseek.com/anthropic'),'https://api.deepseek.com/anthropic/v1/messages');
 assert.equal(aiEndpoint('https://api.deepseek.com/anthropic/v1/messages'),'https://api.deepseek.com/anthropic/v1/messages');
 assert.equal(aiProtocol('http://127.0.0.1:11434/v1'),'openai');assert.throws(()=>aiEndpoint('https://api.deepseek.com/anthropic?key=secret'));
});
test('Anthropic analysis sends system separately, uses x-api-key and parses text blocks',async()=>{
 let url,options;globalThis.fetch=async(target,opts)=>{url=String(target);options=opts;return response({content:[{type:'text',text:JSON.stringify(analysis())}],stop_reason:'end_turn'});};
 const result=await analyzeLead(lead(),{country:'UK',region:'London',category:'home'},{aiUrl:'https://api.deepseek.com/anthropic',aiKey:'anthropic-secret',aiModel:'deepseek-flash'});
 const body=JSON.parse(options.body);assert.equal(url,'https://api.deepseek.com/anthropic/v1/messages');assert.equal(options.headers['x-api-key'],'anthropic-secret');assert.equal(options.headers['anthropic-version'],'2023-06-01');assert.equal(body.model,'deepseek-flash');assert.equal(body.max_tokens,2048);assert.match(body.system,/B2B/);assert.equal(body.messages.length,1);assert.equal(body.messages[0].role,'user');assert.equal(result.score,86);assert.equal(result.model,'deepseek-flash');
});
test('Anthropic vision converts images to base64 source blocks',async()=>{
 const l=lead();l.photos=[{name:'places/test/photos/photo1',authors:[]}];let aiBody;let aiHeaders;let aiUrl;
 globalThis.fetch=async(url,opts={})=>{const target=String(url);if(target.includes('/media?'))return response({photoUri:'https://93.184.216.34/photo.jpg'});if(target.endsWith('/photo.jpg'))return new Response(new Uint8Array([255,216,255,217]),{headers:{'Content-Type':'image/jpeg'}});aiBody=JSON.parse(opts.body);aiHeaders=opts.headers;aiUrl=target;return response({content:[{type:'text',text:JSON.stringify(analysis({sizeEstimate:'小型门店',sizeConfidence:'低'}))}]});};
 const result=await analyzeLead(l,{country:'UK',region:'London',category:'home'},{vision:true,googleKey:'photo-key',aiUrl:'https://api.deepseek.com/anthropic',aiKey:'anthropic-secret',aiModel:'deepseek-flash'});
 assert.equal(result.photoCount,1);assert.equal(aiUrl,'https://api.deepseek.com/anthropic/v1/messages');assert.equal(aiHeaders['x-api-key'],'anthropic-secret');assert.equal(aiBody.messages[0].content[1].type,'image');assert.deepEqual(aiBody.messages[0].content[1].source,{type:'base64',media_type:'image/jpeg',data:Buffer.from([255,216,255,217]).toString('base64')});assert.equal(aiBody.messages[0].content[1].image_url,undefined);
});
test('enrichment continues after errors and ignores bad records',async()=>{
 let n=0;globalThis.fetch=async()=>{n++;if(n===1)return response({},503);return response({emails:[null,{},'bad','a@example.com'],socials:[null,{url:'javascript:alert(1)'},{url:'https://instagram.com/store',followers:12}],whatsapp:['javascript:x','https://wa.me/123']});};const l=lead();await enrich(l,{providers:[{url:'http://127.0.0.1/one'},{url:'http://127.0.0.1/two'}]});assert.equal(l.waterfall.length,2);assert.equal(l.emails.length,1);assert.equal(l.socials[0].followers,12);assert.equal(l.whatsapp.length,1);
});
test('invalid existing email does not stop waterfall and unknown follower count does not erase known count',async()=>{
 const l=lead();l.emails=[{email:'old@example.com',verificationCode:'invalid',status:'第三方判定无效'}];l.whatsapp=['https://wa.me/123'];l.socials=[{url:'https://instagram.com/store',followers:20,source:'old'}];let n=0;globalThis.fetch=async()=>{n++;return response(n===1?{socials:[{url:'https://instagram.com/store',followers:null}]}:{emails:['new@example.com']});};await enrich(l,{providers:[{url:'http://127.0.0.1/one'},{url:'http://127.0.0.1/two'}]});assert.equal(n,2);assert.equal(l.socials[0].followers,20);assert.equal(l.emails.length,2);
});
test('native providers missing credentials skip without request',async()=>{let calls=0;globalThis.fetch=async()=>{calls++;return response({});};const l=lead();await enrich(l,{providers:[{type:'hunter'},{type:'tomba',key:'k'}]});assert.equal(calls,0);assert.equal(l.waterfall.length,2);assert.match(l.waterfall[0].status,/跳过/);});
test('crawler follows canonical HTTPS redirect and same-origin contact link',async()=>{
 const urls=[];globalThis.fetch=async url=>{const u=String(url);urls.push(u);if(u.endsWith('/robots.txt'))return response('',404);if(u==='http://93.184.216.34/')return response('',301,{Location:'https://93.184.216.34/'});return response(u.endsWith('/contact')?'<body>sales@example.com</body>':'<body><a href="/contact">Contact</a></body>',200,{'Content-Type':'text/html'});};const l=lead();l.website='http://93.184.216.34/';await crawlWebsite(l);assert.equal(l.emails[0].email,'sales@example.com');assert.ok(urls.includes('https://93.184.216.34/contact'));
});
test('public URL validation rejects localhost, credentials and unsafe protocols',async()=>{for(const url of ['http://127.0.0.1/','http://[::1]/','http://user:password@example.com','file:///x'])await assert.rejects(publicUrl(url));});
test('chat URL builds completion path and rejects query credential URLs',()=>{assert.equal(chatUrl('http://127.0.0.1:11434/v1/'),'http://127.0.0.1:11434/v1/chat/completions');assert.throws(()=>chatUrl('https://example.com/v1?key=foo'));});
test('oversized service body is rejected',async()=>{await assert.rejects(limitedText(response('abcdef'),3),/大小限制/);});

test('native Hunter records standard source without leaking API credentials',async()=>{let called='';globalThis.fetch=async(url)=>{called=String(url);return response({data:{emails:[{value:'native@example.com'}]}});};const l=lead();await enrich(l,{providers:[{type:'hunter',key:'secret-key'}]});assert.equal(l.emails[0].source,'https://api.hunter.io/v2/domain-search');assert.match(called,/domain=example.com/);assert.ok(!JSON.stringify(l).includes('secret-key'));});

test('waterfall verifies candidates before advancing and stops when all contact fields are complete',async()=>{
 const l=lead();l.emails=[{email:'old@example.com'}];l.socials=[{url:'https://instagram.com/store',followers:123}];l.whatsapp=['https://wa.me/44123456'];const events=[];
 globalThis.fetch=async url=>{events.push(String(url));return response({emails:[String(url).endsWith('one')?'bad@example.com':'good@example.com']});};
 await enrich(l,{requireVerifiedEmails:true,providers:[{url:'http://127.0.0.1/one'},{url:'http://127.0.0.1/two'},{url:'http://127.0.0.1/three'}]},undefined,{verifyEmail:async e=>{events.push(e.email);e.verificationCode=e.email.startsWith('good')?'valid':'invalid';e.status=e.verificationCode==='valid'?'第三方判定有效':'第三方判定无效';}});
 assert.deepEqual(events,['old@example.com','http://127.0.0.1/one','bad@example.com','http://127.0.0.1/two','good@example.com']);assert.equal(l.waterfall.length,2);assert.equal(l.waterfall[1].validEmails,1);
});
test('public social collector service uses injected page reader and preserves evidence',async()=>{
 const {collectSocialProfiles}=await import('../lib/services.js');const l=lead();l.socials=[{url:'https://instagram.com/store',followers:null}];
 await collectSocialProfiles(l,undefined,{getPage:async url=>({url,html:'<meta property="og:description" content="Store — 1,234 followers">'})});assert.equal(l.socials[0].followers,1234);assert.match(l.socials[0].method,/公开/);
});
test('visual analysis sends fetched photos with attribution and preserves image-based size estimate',async()=>{
 const l=lead();l.photos=[{name:'places/test/photos/photo1',authors:[{displayName:'Public photographer'}]}];let aiBody;const paths=[];
 globalThis.fetch=async(url,opts={})=>{paths.push(String(url));if(String(url).includes('/media?'))return response({photoUri:'https://93.184.216.34/photo.jpg'});if(String(url).endsWith('/photo.jpg'))return new Response(new Uint8Array([255,216,255,217]),{headers:{'Content-Type':'image/jpeg'}});aiBody=JSON.parse(opts.body);return response({choices:[{message:{content:JSON.stringify(analysis({sizeEstimate:'中小型门店，照片视角有限',sizeConfidence:'低'}))}}]});};
 const result=await analyzeLead(l,{country:'UK',region:'London',category:'home'},{vision:true,googleKey:'photo-key',aiUrl:'http://127.0.0.1/v1',aiModel:'vision-model'});assert.equal(result.photoCount,1);assert.equal(result.sizeEstimate,'中小型门店，照片视角有限');assert.equal(aiBody.messages[1].content[1].type,'image_url');assert.match(aiBody.messages[1].content[1].image_url.url,/^data:image\/jpeg;base64,/);assert.equal(l.photos[0].authors[0].displayName,'Public photographer');assert.ok(!JSON.stringify(l).includes('photo-key'));assert.equal(paths.length,3);
});


test('network proxy configuration updates Node environment and restores only values changed by this module',()=>{
 const keys=['NODE_USE_ENV_PROXY','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY'];
 const snapshot=Object.fromEntries(keys.map(key=>[key,{present:Object.hasOwn(process.env,key),value:process.env[key]}]));
 try {
  assert.equal(setNetworkProxy('http://127.0.0.1:7890'),'http://127.0.0.1:7890');
  assert.equal(process.env.NODE_USE_ENV_PROXY,'1');
  for(const key of ['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY'])assert.equal(process.env[key],'http://127.0.0.1:7890');
 } finally {
  setNetworkProxy('');
  for(const key of keys){if(snapshot[key].present)assert.equal(process.env[key],snapshot[key].value);else assert.equal(Object.hasOwn(process.env,key),false);}
 }
});
