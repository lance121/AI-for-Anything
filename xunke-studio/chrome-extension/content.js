(() => {
  'use strict';
  if(globalThis.XunKeMapsCollector)return;
  const P=globalThis.XunKeMapsParser;
  let stopped=false,running=false,job=null;
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const ensure=()=>{if(stopped)throw Error('USER_STOP');const reason=P.blocked(document,location.href);if(reason)throw Error('BLOCKED:'+reason);};
  async function persist(message,status){if(!job)return;job.message=message||job.message;job.status=status||job.status;job.updatedAt=new Date().toISOString();await chrome.storage.local.set({xunkeJob:job});chrome.runtime.sendMessage({type:'XUNKE_PROGRESS',id:job.id}).catch(()=>{});}
  async function waitFor(test,timeout=14000){const start=Date.now();while(Date.now()-start<timeout){ensure();const result=test();if(result)return result;await sleep(400);}return null;}
  async function collect(input,resume){
    if(running)throw Error('已有采集任务正在运行');
    if(!P.isMapsUrl(location.href))throw Error('请在 Google Maps 页面启动采集');
    stopped=false;running=true;job=resume||{id:crypto.randomUUID(),status:'running',input,leads:[],errors:[],queue:[],processed:0,total:0,message:'正在读取地图列表',startedAt:new Date().toISOString(),tabUrl:location.href,tabId:input.tabId};
    await persist();
    try{
      ensure();await waitFor(()=>document.querySelector('[role="feed"],h1.DUwDvf,h1.fontHeadlineLarge'),18000);
      if(!job.queue.length){
      const seen=new Map();let stable=0;
      for(let round=0;round<70&&seen.size<input.limit&&stable<5;round++){
        ensure();const before=seen.size;for(const card of P.cards(document))if(!seen.has(card.id))seen.set(card.id,card);
        stable=seen.size===before?stable+1:0;
        job.total=Math.min(seen.size,input.limit);await persist('发现 '+seen.size+' 家商户，正在滚动列表');
        const feed=document.querySelector('[role="feed"]');if(!feed)break;feed.scrollBy({top:Math.max(500,feed.clientHeight*.9),behavior:'smooth'});await sleep(1100);
      }
      job.queue=[...seen.values()].slice(0,input.limit);job.total=job.queue.length;
      if(!job.queue.length&&document.querySelector('h1.DUwDvf,h1.fontHeadlineLarge'))job.queue=[{id:P.key(location.href),url:location.href,name:''}];
      job.total=job.queue.length;if(!job.total)throw Error('没有识别到商户。请确认地图已显示搜索结果列表，再开始采集。');
      await persist('找到 '+job.total+' 家，准备逐店采集');
      }
      for(const [index,card] of job.queue.entries()){
        if(index<job.processed)continue;
        ensure();await persist('正在采集 '+(index+1)+' / '+job.total+' '+card.name);
        try{
          const expectedName=P.text(card.name).toLocaleLowerCase();
          const matchingPlace=()=>{const data=P.parsePlace(document,location.href);return data.name&&P.key(location.href)===card.id&&(!expectedName||P.text(data.name).toLocaleLowerCase()===expectedName)?data:null;};
          let anchor=[...document.querySelectorAll('a[href]')].find(a=>P.key(a.href)===card.id);
          if(P.key(card.url)!==P.key(location.href)||!document.querySelector('h1.DUwDvf,h1.fontHeadlineLarge')){
            if(anchor)anchor.click();else{anchor=document.createElement('a');anchor.href=card.url;anchor.style.display='none';document.body.append(anchor);anchor.click();anchor.remove();}
            await sleep(1400);
            const loaded=await waitFor(matchingPlace,14000);if(!loaded)throw Error('商户详情未完成加载或名称不匹配，已跳过以避免错配');
          }
          ensure();await sleep(900);
          let lead=matchingPlace();if(!lead)throw Error('商户身份不匹配，已跳过以避免错配');
          const reviews=[...document.querySelectorAll('button[role="tab"],button[aria-label]')].find(el=>/^(?:Reviews|评价|评论)(?:\s|$)|\d[\d,]*\s+(?:reviews|条评价)/i.test(P.text(el.getAttribute('aria-label')||el.textContent)));
          if(reviews){reviews.click();await sleep(1200);ensure();for(const more of [...document.querySelectorAll('button')].filter(b=>/^(?:More|更多|全文|展开)$/.test(P.text(b.textContent))).slice(0,8))more.click();await sleep(400);const expanded=matchingPlace();if(!expanded)throw Error('读取评论时商户详情发生变化，已跳过');lead={...lead,reviews:expanded.reviews.length?expanded.reviews:lead.reviews,photos:[...lead.photos,...expanded.photos].filter((p,i,a)=>a.findIndex(x=>x.url===p.url)===i).slice(0,12)};lead.photoUrls=lead.photos.map(p=>p.url);}
          lead.mapsUrl=card.url;lead.country=input.market.country;lead.region=input.market.region;
          if(!job.leads.some(l=>P.key(l.mapsUrl)===card.id))job.leads.push(lead);
        }catch(error){if(stopped||String(error.message).startsWith('BLOCKED:'))throw error;job.errors.push({name:card.name,url:card.url,error:error.message});}
        job.processed=index+1;await persist('已采集 '+job.leads.length+' 家，已处理 '+job.processed+' / '+job.total);await sleep(900);
      }
      await persist('采集完成，可发送桌面或下载 JSON','completed');
    }catch(error){if(error.message==='USER_STOP')await persist('已停止，采集结果已保留','stopped');else if(error.message.startsWith('BLOCKED:'))await persist(error.message.slice(8),'blocked');else await persist(error.message,'failed');}
    finally{running=false;}
  }
  chrome.runtime.onMessage.addListener((message,sender,respond)=>{
    if(message.type==='XUNKE_START'){if(running){respond({error:'已有任务运行中'});return;}collect(message.input,message.resume).catch(error=>persist(error.message,'failed'));respond({ok:true});}
    if(message.type==='XUNKE_STOP'){stopped=true;respond({ok:true});}
    if(message.type==='XUNKE_PING')respond({ok:true,running});
  });
  globalThis.XunKeMapsCollector=Object.freeze({stop:()=>{stopped=true;}});
})();
