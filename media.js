/* Browser media adapters. No video downloading, private APIs, or access-control bypass. */
(function(global){
'use strict';
const hostIs=(host,base)=>host===base||host.endsWith('.'+base);
const socialNames=[['facebook.com','Facebook'],['fb.watch','Facebook'],['instagram.com','Instagram'],['tiktok.com','TikTok'],['twitter.com','X'],['x.com','X']];
function parseSource(raw,youtubeId){
 const value=String(raw||'').trim();
 if(!value)return null;
 const id=youtubeId(value);
 if(id)return {kind:'youtube',id,provider:'YouTube',url:'https://www.youtube.com/watch?v='+id};
 let u;
 try{
  const v=/^[a-z][a-z0-9+.-]*:/i.test(value)?value:'https://'+value;
  u=new URL(v);
 }catch{return null}
 if(u.protocol!=='https:'&&u.protocol!=='http:')return null;
 if(u.username||u.password||!u.hostname.includes('.'))return null;
 const hostname=u.hostname.toLowerCase(),domain=socialNames.find(([h])=>hostIs(hostname,h));
 if(domain){
  u.protocol='https:';
  if(domain[1]==='TikTok'){
   const v=u.pathname.match(/^\/@[^/]+\/video\/(\d{10,25})(?:\/|$)/)||u.pathname.match(/^\/player\/v1\/(\d{10,25})(?:\/|$)/);
   if(v)return {kind:'tiktok',provider:'TikTok',id:'tiktok:'+v[1],postId:v[1],url:u.href};
  }
  return {kind:'social',provider:domain[1],id:'social:'+u.href,url:u.href};
 }
 if(hostIs(hostname,'youtube.com')||hostIs(hostname,'youtu.be'))return null;
 if(u.protocol==='https:'&&/\.(mp4|webm|ogv|ogg|m4v|mov)(?:$)/i.test(u.pathname)){
  return {kind:'direct',provider:'فيديو مباشر',id:'direct:'+u.href,url:u.href,title:decodeSegment(u.pathname.split('/').pop())};
 }
 return {kind:'external',provider:hostname.replace(/^www\./,''),id:'external:'+u.href,url:u.href};
}
function decodeSegment(s){try{return decodeURIComponent(s)}catch{return s}}
function cuesFromTracks(video,language='auto'){
 const tracks=Array.from(video?.textTracks||[]).filter(t=>['subtitles','captions'].includes(t.kind)&&t.cues?.length);
 const matching=language==='auto'?tracks.find(t=>t.mode==='showing')||tracks[0]:tracks.find(t=>t.language?.toLowerCase().split('-')[0]===language);
 if(!matching)return [];
 return Array.from(matching.cues).slice(0,10000).map(c=>({start:c.startTime,end:c.endTime,text:String(c.text||'').replace(/<[^>]+>/g,'').trim()})).filter(c=>Number.isFinite(c.start)&&Number.isFinite(c.end)&&c.end>c.start&&c.text);
}
const rates=[.25,.5,.75,1,1.25,1.5,1.75,2];
function nativePlayer(container,source,events){
 const video=document.createElement('video');
 video.controls=true;video.playsInline=true;video.preload='metadata';video.className='native-video';
 video.setAttribute('aria-label','مشغل الفيديو');video.disablePictureInPicture=false;
 let disposed=false,ready=false;
 const state=()=>video.ended?0:video.paused?2:video.readyState<3?3:1;
 function notify(){if(!disposed)events.state(state())}
 video.addEventListener('loadedmetadata',()=>{if(disposed)return;if(Number.isFinite(video.duration)&&video.duration>0){if(!ready){ready=true;events.ready()}notify()}else events.error('هذا بث مباشر أو فيديو بلا مدة محددة. اختر فيديو مسجلًا.');});
 for(const event of ['playing','pause','waiting','ended','seeked'])video.addEventListener(event,notify);
 video.addEventListener('ratechange',()=>{if(!disposed)events.rate(video.playbackRate)});
 video.addEventListener('error',()=>{if(!disposed)events.error('تعذر تشغيل الملف. جرّب ملف MP4 أو WebM متوافقًا، أو رابط فيديو يسمح بالتشغيل.')});
 container.replaceChildren(video);
 const adapter={
  supportsSpeed:true,
  getCurrentTime:()=>Number(video.currentTime)||0,getDuration:()=>Number.isFinite(video.duration)?video.duration:0,
  getPlayerState:state,getVideoData:()=>({title:source.title||'فيديو مباشر'}),
  getPlaybackRate:()=>video.playbackRate,getAvailablePlaybackRates:()=>rates,
  setPlaybackRate:r=>{video.playbackRate=r},seekTo:t=>{video.currentTime=Math.max(0,Math.min(adapter.getDuration()||t,t))},
  playVideo:()=>{video.play().catch(()=>{if(!disposed)events.blocked()})},pauseVideo:()=>video.pause(),
  getCues:language=>cuesFromTracks(video,language),
  destroy:()=>{disposed=true;video.pause();video.removeAttribute('src');video.load();video.remove();if(source.kind==='file')URL.revokeObjectURL(source.url)}
 };
 video.src=source.url;
 return adapter;
}
function tiktokPlayer(container,source,events){
 const iframe=document.createElement('iframe'),origin='https://www.tiktok.com';
 let disposed=false,ready=false,time=0,duration=0,state=-1;
 iframe.title='مشغل TikTok';iframe.allow='autoplay; fullscreen';iframe.allowFullscreen=true;iframe.referrerPolicy='strict-origin-when-cross-origin';
 const send=(type,value)=>{if(!disposed)iframe.contentWindow?.postMessage({'x-tiktok-player':true,type,value},origin)};
 const fail=msg=>{if(!disposed)events.error(msg)};
 const timer=setTimeout(()=>{if(!ready)fail('لم يستجب مشغل TikTok. افتح الفيديو في صفحته الأصلية باستخدام الإضافة.')},18000);
 const receive=e=>{
  if(disposed||e.origin!==origin||e.source!==iframe.contentWindow||e.data?.['x-tiktok-player']!==true)return;
  const {type,value}=e.data;
  if(type==='onPlayerReady'){if(!ready){ready=true;clearTimeout(timer);events.ready()}}
  else if(type==='onCurrentTime'){
   if(Number.isFinite(value?.currentTime))time=Math.max(0,value.currentTime);
   if(Number.isFinite(value?.duration)&&value.duration>0)duration=value.duration;
  }else if(type==='onStateChange'&&[-1,0,1,2,3].includes(value)){state=value;events.state(state)}
  else if(type==='onPlayerError'||type==='onError'){
   if(value?.errorCode===3002){events.blocked();return}
   fail('هذا الفيديو غير متاح للتشغيل داخل TikTok. جرّب تشغيله في الصفحة الأصلية.')
  }else if(type==='onImageChange'){fail('هذا المنشور صور وليس فيديو للتدريب.')}
 };
 global.addEventListener('message',receive);
 // Use the published embed player API and its official controls.
 iframe.src=origin+'/player/v1/'+source.postId+'?autoplay=0&loop=0&rel=0&description=0&music_info=0';
 container.replaceChildren(iframe);
 return {
  supportsSpeed:false,getCurrentTime:()=>time,getDuration:()=>duration,getPlayerState:()=>state,
  getVideoData:()=>({title:'فيديو TikTok'}),getPlaybackRate:()=>1,getAvailablePlaybackRates:()=>[1],setPlaybackRate:()=>{},
  seekTo:t=>send('seekTo',Math.max(0,duration?Math.min(duration,t):t)),playVideo:()=>send('play'),pauseVideo:()=>send('pause'),
  getCues:()=>[],destroy:()=>{disposed=true;clearTimeout(timer);global.removeEventListener('message',receive);iframe.remove()}
 };
}
function remotePlayer(container,source,events,request){
 let disposed=false,session='',ready=false,pollTimer=null,queue=Promise.resolve(),fails=0;
 let info={ready:false,time:0,duration:0,state:-1,rate:1,title:source.provider};
 let box=document.createElement('div');box.className='empty-video social-placeholder';
 let title=document.createElement('strong');title.textContent='الفيديو في صفحة '+source.provider;
 let description=document.createElement('span');description.textContent='أدوات ShadowLing تظهر في صفحة الفيديو. ارجع هنا لعرض النص والتحكم عن بُعد.';
 let link=document.createElement('a');link.className='secondary';link.textContent='افتح صفحة الفيديو';link.href=source.url;link.target='_blank';link.rel='noopener noreferrer';
 box.append(title,description,link);container.replaceChildren(box);
 const send=async(action,value)=>{if(!session||disposed)return {ok:false};return request({type:'SHADOWLING_SOCIAL_COMMAND',session,action,value},4000)};
 link.addEventListener('click',e=>{if(session){e.preventDefault();send('focus')}});
 const apply=r=>{
  if(disposed||!r?.ok||!r.info)return;
  fails=0;const previous=info.state;info=r.info;
  if(info.ready&&!ready){ready=true;events.ready()}
  if(!info.ready&&ready){ready=false;events.waiting('اختر فيديو ظاهرًا في الصفحة الأصلية لتفعيل الأدوات.')}
  if(info.ready&&previous!==info.state)events.state(info.state);
 };
 async function poll(){
  if(disposed||!session)return;
  const r=await send('state');
  if(disposed)return;
  if(r.ok){apply(r);fails=0}
  else if(++fails===5){ready=false;events.waiting('الاتصال بالفيديو غير متاح. افتح الصفحة الأصلية واضغط أيقونة ShadowLing، ثم حاول مرة أخرى.')}
  if(!disposed)pollTimer=setTimeout(poll,350)
 }
 function cmd(action,value){
  queue=queue.then(async()=>{if(disposed||!session)return;const r=await send(action,value);if(r.ok){apply(r);if(r.blocked)events.blocked()}else if(action!=='pause')events.message('لم يستجب الفيديو. اضغط تشغيل في الصفحة الأصلية.');}).catch(()=>{});
 }
 const adapter={
  remote:true,supportsSpeed:true,getCurrentTime:()=>Number(info.time)||0,getDuration:()=>Number(info.duration)||0,getPlayerState:()=>info.state,
  getVideoData:()=>({title:info.title||source.provider}),getPlaybackRate:()=>Number(info.rate)||1,getAvailablePlaybackRates:()=>rates,
  setPlaybackRate:r=>cmd('rate',r),seekTo:t=>cmd('seek',t),playVideo:()=>cmd('play'),pauseVideo:()=>cmd('pause'),
  getCues:async language=>{const r=await send('captions',language);return r?.ok?r.cues||[]:[]},
  focus:()=>send('focus'),destroy:()=>{disposed=true;clearTimeout(pollTimer);if(session)request({type:'SHADOWLING_SOCIAL_RELEASE',session},2000)}
 };
 // Only a link explicitly submitted by the user opens a new tab.
 request({type:'SHADOWLING_SOCIAL_OPEN',url:source.url},18000).then(r=>{
  if(disposed){if(r.ok&&r.session)request({type:'SHADOWLING_SOCIAL_RELEASE',session:r.session},2000);return}
  if(r.ok&&r.session){session=r.session;description.textContent='تم فتح صفحة الفيديو. شغّل الفيديو أو اختره من لوحة ShadowLing.';events.waiting('تم فتح الفيديو في تبويب مستقل. اضغط تشغيل هناك.');poll()}
  else{description.textContent='ثبّت أو حدّث إضافة Chrome، ثم جرّب مرة أخرى. يمكنك فتح الرابط يدويًا والضغط على أيقونة الإضافة.';events.error('تحتاج إضافة ShadowLing الجديدة على Chrome للكمبيوتر للتحكم في هذه المنصة.')}
 });
 return adapter;
}
const api={parseSource,cuesFromTracks,nativePlayer,tiktokPlayer,remotePlayer};
if(typeof module==='object'&&module.exports)module.exports=api;
else global.ShadowLingMedia=api;
})(typeof window!=='undefined'?window:globalThis);
