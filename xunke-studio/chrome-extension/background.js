'use strict';
const isMaps=raw=>{try{const u=new URL(raw);return u.protocol==='https:'&&((u.hostname==='www.google.com'&&/^\/maps(?:\/|$)/.test(u.pathname))||u.hostname==='maps.google.com');}catch{return false;}};
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  (async()=>{
    if(message.type==='XUNKE_OPEN'){const q=[message.market.category,message.market.region,message.market.country].map(v=>String(v||'').trim()).filter(Boolean).join(' ');const tab=await chrome.tabs.create({url:'https://www.google.com/maps/search/'+encodeURIComponent(q)+'/?hl=en',active:true});await chrome.storage.local.set({xunkeTabId:tab.id});return {ok:true,tabId:tab.id};}
    if(message.type==='XUNKE_START_REQUEST'){
      const tab=await chrome.tabs.get(message.tabId);if(!isMaps(tab.url))throw Error('当前标签页需要是 www.google.com/maps 或 maps.google.com');
      const existing=(await chrome.storage.local.get('xunkeJob')).xunkeJob;
      if(existing?.status==='running'&&existing.tabId!==tab.id)throw Error('已有采集任务运行。请先停止后再创建新任务。');
      await chrome.scripting.executeScript({target:{tabId:tab.id},files:['parser.js','content.js']});
      const result=await chrome.tabs.sendMessage(tab.id,{type:'XUNKE_START',input:{...message.input,limit:Math.max(1,Math.min(60,Number(message.input?.limit)||20)),tabId:tab.id}});await chrome.storage.local.set({xunkeTabId:tab.id});return result;
    }
    if(message.type==='XUNKE_STOP_REQUEST'){const data=await chrome.storage.local.get(['xunkeTabId','xunkeJob']);if(data.xunkeJob?.status==='running'){data.xunkeJob.status='stopped';data.xunkeJob.message='已请求停止，已采集结果保留';data.xunkeJob.updatedAt=new Date().toISOString();await chrome.storage.local.set({xunkeJob:data.xunkeJob});}if(data.xunkeTabId)try{await chrome.tabs.sendMessage(data.xunkeTabId,{type:'XUNKE_STOP'});}catch{const saved=await chrome.storage.local.get('xunkeJob');if(saved.xunkeJob){saved.xunkeJob.status='stopped';saved.xunkeJob.message='地图页已关闭，已保留缓存';await chrome.storage.local.set(saved);}}return {ok:true};}
    if(message.type==='XUNKE_PAIR'){
      let port=Number(message.port)||3211;let detected=null;
      for(const candidate of [port,...Array.from({length:10},(_,i)=>3211+i)].filter((v,i,a)=>v>=3211&&v<=3220&&a.indexOf(v)===i)){
        try{const response=await fetch('http://127.0.0.1:'+candidate+'/bridge/info',{signal:AbortSignal.timeout(900)});if(response.ok){const info=await response.json();if(info?.app==='xunke-desktop-bridge'&&info.version===1){detected=candidate;break;}}}catch{}
      }
      if(!detected)throw Error('没有找到寻客桌面，请先打开软件。连接端口为3211至3220。');
      const response=await fetch('http://127.0.0.1:'+detected+'/bridge/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'寻客 Chrome 采集助手'}),signal:AbortSignal.timeout(120000)});
      const data=await response.json().catch(()=>({}));if(!response.ok||!data.token)throw Error(data.error||'桌面配对未获批准');
      await chrome.storage.local.set({bridgePort:detected,bridgeToken:data.token});return {ok:true,port:detected};
    }
    if(message.type==='XUNKE_BRIDGE'){const endpoint=new URL(message.url);if(endpoint.protocol!=='http:'||!['127.0.0.1','localhost'].includes(endpoint.hostname)||!Number.isInteger(Number(endpoint.port))||Number(endpoint.port)<3211||Number(endpoint.port)>3220||endpoint.username||endpoint.password||endpoint.pathname!=='/bridge/import'||endpoint.search||endpoint.hash||typeof message.token!=='string'||!message.token)throw Error('只允许连接本机 3211–3220 端口的 /bridge/import');const response=await fetch(endpoint.href,{method:'POST',headers:{'Content-Type':'application/json',...(message.token?{'Authorization':'Bearer '+message.token}:{})},body:JSON.stringify(message.payload),signal:AbortSignal.timeout(20000)});const data=await response.json().catch(()=>({}));if(!response.ok)throw Error(data.error||'桌面导入失败 HTTP '+response.status);return {ok:true,data};}
    return {ok:true};
  })().then(respond,error=>respond({error:error.message}));return true;
});

chrome.tabs.onUpdated.addListener(async(tabId,change,tab)=>{
  if(change.status!=='complete')return;
  const {xunkeJob:job}=await chrome.storage.local.get('xunkeJob');
  if(!job||job.status!=='running'||job.tabId!==tabId)return;
  if(!isMaps(tab.url)){job.status='blocked';job.message='页面已离开Google Maps，可能需要登录或验证。已保留结果，请手动处理后重新开始。';await chrome.storage.local.set({xunkeJob:job});return;}
  try{await chrome.scripting.executeScript({target:{tabId},files:['parser.js','content.js']});await chrome.tabs.sendMessage(tabId,{type:'XUNKE_START',input:job.input,resume:job});}catch{}
});
chrome.tabs.onRemoved.addListener(async tabId=>{const {xunkeJob:job}=await chrome.storage.local.get('xunkeJob');if(job?.tabId===tabId&&job.status==='running'){job.status='stopped';job.message='采集标签页已关闭，已有结果保留在扩展中';await chrome.storage.local.set({xunkeJob:job});}});
