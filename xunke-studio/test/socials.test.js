import test from 'node:test';
import assert from 'node:assert/strict';
import {parseFollowerNumber, extractFollowerCount, socialProfileUrl, collectSocialProfiles} from '../lib/socials.js';

const profile='https://www.instagram.com/owner/';
test('follower number parser supports exact counts, abbreviations and local units without guessing ambiguous decimals',()=>{
  for(const [value,want] of [['1,234',1234],['1.234',1234],['1 234',1234],['1.2K',1200],['1,2 M',1200000],['2.35万',23500],['1億',100000000],[0,0]])assert.equal(parseFollowerNumber(value),want,value);
  for(const value of ['-2','1.25','12 followers','1.2.3M','not known',null])assert.equal(parseFollowerNumber(value),null,String(value));
});
test('social URL accepts recognized profile domains and removes tracking without accepting impersonating hosts',()=>{
  assert.equal(socialProfileUrl('https://instagram.com/owner/?utm_source=site&igsh=abc#x').href,'https://instagram.com/owner/');
  assert.equal(socialProfileUrl('https://facebook.com/profile.php?id=123&ref=link').search,'?id=123');
  for(const value of ['https://instagram.com.evil.test/owner','javascript:alert(1)','https://user:key@instagram.com/owner'])assert.equal(socialProfileUrl(value),null);
});
test('public profile description reads followers with evidence and handles rounded zero counts',()=>{
  let result=extractFollowerCount('<title>Owner</title><meta property="og:description" content="Owner - 1.2K Followers, 81 Following, 40 Posts">',profile);
  assert.equal(result.followers,1200);assert.equal(result.approximate,true);assert.match(result.evidence,/1.2K Followers/);
  result=extractFollowerCount('<meta name="description" content="0 followers">',profile);assert.equal(result.followers,0);
  result=extractFollowerCount('<meta name="description" content="粉丝：1.5万">',profile);assert.equal(result.followers,15000);
});
test('public JSON-LD follows explicit FollowAction and ignores view and like counters',()=>{
  const data={'@context':'https://schema.org','@type':'ProfilePage',url:profile,mainEntity:{'@type':'Organization',interactionStatistic:[{'@type':'InteractionCounter',interactionType:'https://schema.org/LikeAction',userInteractionCount:9000},{'@type':'InteractionCounter',interactionType:{'@type':'FollowAction'},userInteractionCount:456}]}};
  assert.equal(extractFollowerCount(`<script type="application/ld+json">${JSON.stringify(data)}</script>`,profile).followers,456);
  data.mainEntity.interactionStatistic.shift();data.mainEntity.interactionStatistic[0].interactionType='https://schema.org/WatchAction';
  assert.equal(extractFollowerCount(`<script type="application/ld+json">${JSON.stringify(data)}</script>`,profile),null);
});
test('structured profile payload is matched to the requested handle and ignores another user',()=>{
  const data={data:{user:{username:'owner',edge_followed_by:{count:819}}}};
  assert.equal(extractFollowerCount(`<script type="application/json">${JSON.stringify(data)}</script>`,profile).followers,819);
  data.data.user.username='someoneElse';assert.equal(extractFollowerCount(`<script type="application/json">${JSON.stringify(data)}</script>`,profile),null);
  const tik={__DEFAULT_SCOPE__:{'webapp.user-detail':{userInfo:{user:{uniqueId:'owner'},stats:{followerCount:2100}}}}};
  assert.equal(extractFollowerCount(`<script>${JSON.stringify(tik)}</script>`,'https://www.tiktok.com/@owner').followers,2100);
});
test('unrelated body content and login pages never supply follower counts',()=>{
  assert.equal(extractFollowerCount('<main>Suggested friend has 900 followers</main>',profile),null);
  assert.equal(extractFollowerCount('<title>Log in • Instagram</title><meta name="description" content="900 followers">',profile),null);
});
test('collector preserves existing data, records evidence/time, and continues after unavailable profiles',async()=>{
  const lead={socials:[{url:profile,followers:99},{url:'https://www.tiktok.com/@owner',followers:null},{url:'https://www.linkedin.com/company/owner',followers:null},{url:'https://www.youtube.com/@owner',followers:null}]};
  let calls=0;await collectSocialProfiles(lead,undefined,{getPage:async url=>{calls++;if(url.includes('linkedin'))throw Error('Forbidden');if(url.includes('youtube'))return {url:'https://www.youtube.com/login',html:'<meta name="description" content="999 subscribers">'};return {url,html:'<meta name="description" content="2.3K Followers">'};}});
  assert.equal(calls,3);assert.equal(lead.socials[0].followers,99);assert.equal(lead.socials[1].followers,2300);assert.ok(lead.socials[1].checkedAt);assert.match(lead.socials[1].evidence,/2.3K/);assert.match(lead.socials[2].status,/未知/);assert.equal(lead.socials[3].followers,null);
});
test('collector respects abort before any network and limits each lead to six public profiles',async()=>{
  const c=new AbortController();c.abort();let calls=0;
  await assert.rejects(collectSocialProfiles({socials:[{url:profile,followers:null}]},c.signal,{getPage:async()=>{calls++;}}));assert.equal(calls,0);
  const lead={socials:Array.from({length:8},(_,i)=>({url:`https://instagram.com/owner${i}`,followers:null}))};
  await collectSocialProfiles(lead,undefined,{getPage:async url=>{calls++;return {url,html:''};}});assert.equal(calls,6);
});
