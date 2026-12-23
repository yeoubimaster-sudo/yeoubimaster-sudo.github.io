import {active, camera, picks, roadPicks, reviewedChannel, pageLink, loadReview} from './catalog.mjs';
import {playHls, playIts} from './media.mjs';
import {previewPicks} from './utic.mjs';

const params = new URLSearchParams(location.search);
const id = params.getAll('camera').length === 1 ? params.get('camera') : null;
const en = params.has('lang') ? params.get('lang') === 'en' : !navigator.language.startsWith('ko');
const text = (ko, english) => en ? english : ko;
const el = name => document.getElementById(name);
const stage = el('stage');
const message = el('message');
const title = el('place');
const original = el('original');
const openApp = el('open-app');
openApp.textContent = text('앱에서 열기', 'Open in app');
const retry = el('retry');
const unavailable = text('현재 이 영상을 볼 수 없어요.', 'This camera is unavailable right now.');
const kind = el('kind');
// Share one lookup across the player and nearby links. Recheck long-running pages.
let review, renewAt = 0;
const unavailableReview = {schema:1,entries:new Map()};
async function readReview() {
  try {
    return await loadReview() ?? unavailableReview;
  } catch {
    return unavailableReview;
  }
}
async function lookup(key) {
  if (!key?.startsWith('global_youtube_')) {
    const item = await camera(key,en);
    // The two approved direct links alone have short-lived server-side issuance.
    // The directory never suggests a trial stream. Retain the original app target.
    const trial = id === key && roadPicks.includes(key) &&
      Date.now() < Date.parse('2026-12-23T05:12:00Z');
    return item?.its && !trial ? {...item,embed:false} : item;
  }
  if (!review || Date.now() >= renewAt) {
    renewAt = Date.now() + 300000;
    review = readReview();
  }
  return camera(key,en,fetch,await review);
}
document.documentElement.lang = en ? 'en' : 'ko';
el('language').href = pageLink(id, !en);
el('language').textContent = text('English','한국어');
el('language').lang = en ? 'ko' : 'en';
kind.textContent = text('현장 영상','Camera view');
title.textContent = text('카메라 확인 중','Checking camera…');
el('more').textContent = params.has('camera') ? text('다른 장소 보기','More places') : text('장소 선택','Choose a place');
original.textContent = text('YouTube에서 보기','Watch on YouTube');
retry.textContent = text('다시 시도','Try again');
retry.onclick = () => location.reload();
document.title = text('보는날씨 · 현장 영상','Bonun Weather · Camera view');
stage.replaceChildren();

async function otherPlaces(item) {
  const links = el('alternatives');
  const shown = new Set([id,item?.id]);
  async function appendPlaces(keys) {
    const results = await Promise.allSettled(keys.filter(key => !shown.has(key)).map(lookup));
    for (const {value:place} of results) {
      if (!place?.embed || shown.has(place.id)) continue;
      shown.add(place.id);
      const link = document.createElement('a');
      link.className = 'place';
      link.href = pageLink(place.id, en);
      link.rel = 'noreferrer';
      const entry = document.createElement('span');
      entry.textContent = place.title;
      const source = document.createElement('small');
      source.textContent = place.channel;
      entry.append(source);
      link.append(entry);
      links.append(link);
    }
  }
  await appendPlaces(item?.previewProvider ? previewPicks : picks);
  // Reuse the approved index. Fetch further titles only in small batches.
  const list = await review;
  const remaining = list ? [...list.entries.keys()]
    .filter(key => reviewedChannel(list,key))
    .map(key => 'global_youtube_'+key)
    .filter(key => !shown.has(key) && !picks.includes(key)) : [];
  if (!links.childElementCount && remaining.length) await appendPlaces(remaining.splice(0,6));
  if (remaining.length) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'more-places';
    more.textContent = text('장소 더 보기','Show more places');
    more.onclick = async () => {
      more.disabled = true;
      try {
        if (!await active()) throw new Error('Inactive catalog');
        await appendPlaces(remaining.splice(0,6));
        more.hidden = !remaining.length;
        more.textContent = text('장소 더 보기','Show more places');
      } catch {
        more.textContent = text('다시 시도','Try again');
      } finally { more.disabled = false; }
    };
    links.after(more);
  }
  if (!links.childElementCount && !remaining.length) {
    const home = document.createElement('a');
    home.className = 'place';
    home.href = '/cctv/';
    home.textContent = text('현장 영상 이용 안내','Camera guide');
    links.append(home);
    el('more').textContent = text('이용 안내','Help');
  }
  el('more').parentElement.hidden = false;
}

function mount(item) {
  let player, timer, promptTimer, stopped = false, buffering = false, disposeHls;
  const fail = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    clearTimeout(promptTimer);
    stage.removeAttribute('aria-busy');
    disposeHls?.();
    stage.replaceChildren();
    kind.textContent = text('현장 영상','Camera view');
    message.textContent = unavailable;
    retry.hidden = false;
    player?.destroy?.();
  };
  function wait(seconds) {
    clearTimeout(timer);
    timer = setTimeout(fail, seconds * 1000);
  }
  const target = document.createElement('div');
  stage.replaceChildren(target);
  message.textContent = text('영상을 불러오는 중이에요.', 'Loading video…');
  // The local municipal feeds can take more than one 10 s segment to start.
  const startup=item.previewProvider ? 21 : 12;
  wait(startup);
  if (item.hls) {
    const startPlayer = item.its ? playIts : playHls;
    disposeHls=startPlayer(stage,item.its ? item : item.original,{
      previewProvider:item.previewProvider,
      ready(video){
        clearTimeout(timer);
        message.textContent=video.paused ? text('재생 버튼을 누르세요.','Press play to watch.') : '';
      },
      waiting(){wait(item.previewProvider ? startup : 15);},fail,
    });
    return fail;
  }
  // A mobile iframe can paint a still image before it accepts its first tap.
  stage.setAttribute('aria-busy','true');
  // Some long-running live embeds start at the oldest available DVR segment.
  // Align once, never after the viewer intentionally pauses or seeks.
  let firstPlay = true;
  window.onYouTubeIframeAPIReady = () => {
    if (stopped) return;
    try {
      player = new window.YT.Player(target, {
        videoId:item.video,
        width:'100%', height:'100%',
        playerVars:{playsinline:1, origin:location.origin, controls:1},
        events:{
          onReady(event) {
            if (stopped) return;
            event.target.getIframe().title = item.title;
            // Let Chrome paint the cross-origin controls before prompting for
            // a tap. Delaying the frame itself just moves the missed tap later.
            stage.removeAttribute('aria-busy');
            if (!buffering) {
              clearTimeout(timer);
              promptTimer = setTimeout(() => {
                if (stopped || buffering) return;
                message.textContent = text('재생 버튼을 눌러 지금 모습을 확인하세요.', 'Press play to see the view.');
              }, 800);
            }
          },
          onStateChange({data}) {
            if (stopped) return;
            if (data === 0) return fail();
            if ([1,2,3].includes(data)) clearTimeout(promptTimer);
            if (data === 1 && firstPlay && item.id.startsWith('global_youtube_')) {
              firstPlay = false;
              const end = player.getDuration?.();
              const position = player.getCurrentTime?.();
              if (Number.isFinite(end) && Number.isFinite(position) && end - position > 120) {
                player.seekTo(end, true);
              }
            }
            if (data === 3) {
              message.textContent = text('다시 연결하고 있어요.', 'Reconnecting…');
              if (!buffering) wait(15);
              buffering = true;
            } else if (data === 1 || data === 2) {
              buffering = false;
              clearTimeout(timer);
              message.textContent = '';
            }
          },
          onError:fail,
        },
      });
    } catch { fail(); }
  };
  const script = document.createElement('script');
  script.src = 'https://www.youtube.com/iframe_api';
  script.onerror = fail;
  document.head.append(script);
  return fail;
}

// Revalidate the original link as well as its target after a transfer.
function monitor(item) {
  let pending=false, disposed=false, recheck=false;
  let stop, unsubscribe, timeout, opened=false;
  const interval=setInterval(check,45000);
  function open(){
    if (disposed || opened) return;
    opened=true;
    clearTimeout(timeout);
    if(item.domestic){
      openApp.href = 'horizon://horizon.com/camera?id=' + encodeURIComponent(item.id);
      openApp.hidden = false;
    } else if(!item.hls){
      original.href = item.original;
      original.hidden = false;
    }
    if (item.embed) stop=mount(item);
    else if (item.domestic) message.textContent = text('이 영상은 현재 웹에서 볼 수 없어요. 앱에서 같은 카메라를 열거나 다른 장소를 선택해 주세요.',
      'Open this camera in the app or choose another place below.');
    else message.textContent = text('이 영상은 제공자의 YouTube 채널에서 볼 수 있어요.', 'Watch this camera on the provider’s YouTube channel.');
  }
  function dispose(){
    if(disposed)return;
    disposed=true;
    clearInterval(interval);
    clearTimeout(timeout);
    document.removeEventListener('visibilitychange',check);
    window.removeEventListener('offline',dispose);
    window.removeEventListener('pagehide',dispose);
    stop?.();
    unsubscribe?.();
    original.hidden=true;
    original.removeAttribute('href');
    openApp.hidden=true;
    openApp.removeAttribute('href');
    title.textContent=document.title=unavailable;
    message.textContent='';
    el('credit').textContent='';
    retry.hidden=false;
  }
  async function check(){
    if(disposed || document.hidden)return;
    if(pending){recheck=true;return;}
    pending=true;
    try {
      const [enabled,current]=await Promise.all([active(),lookup(id)]);
      if(!enabled || !current || JSON.stringify(current)!==JSON.stringify(item))dispose();
    } catch {dispose();}
    finally {
      pending=false;
      if(recheck){recheck=false;void check();}
    }
  }
  document.addEventListener('visibilitychange',check);
  window.addEventListener('pagehide',dispose,{once:true});
  if (!item.watchStatus) return open();
  // Only the server can authorize a new playback. A cache event after a
  // confirmed watch means we can no longer rely on live revocation.
  window.addEventListener('offline',dispose,{once:true});
  message.textContent=text('공개 상태를 확인하고 있어요.', 'Checking availability…');
  timeout=setTimeout(dispose,12000);
  import('../camera-client.js').then(async ({observePublication})=>{
    if (disposed) return;
    const cancel=await observePublication(item.id.slice('provider_'.length),version=>{
      if (disposed || (version===undefined && !opened)) return;
      if (!Number.isSafeInteger(version) || String(version)!==item.version) return dispose();
      open();
    },dispose);
    if (disposed) cancel();
    else unsubscribe=cancel;
  }).catch(dispose);
}

async function start() {
  try {
    const [enabled, item] = await Promise.all([active(), lookup(id)]);
    if (!enabled) throw new Error('Inactive catalog');
    void otherPlaces(item);
    if (!item) {
      title.textContent = params.has('camera') ? unavailable : text('장소별 현장 영상','Camera views');
      if (id?.startsWith('global_youtube_')) {
        message.textContent = text('잠시 후 다시 시도하거나 다른 장소를 선택해 주세요.', 'Try again later or choose another place.');
        retry.hidden = false;
      } else {
        message.textContent = params.has('camera') ? text('공유받은 링크를 확인해 주세요.', 'Please check the link you received.') : '';
      }
      return;
    }
    title.textContent = item.title;
    document.title = item.title + text(' · 보는날씨', ' · Bonun Weather');
    el('credit').textContent = text('영상 제공 · ', 'Source · ') + item.channel;
    if (item.its) {
      const license = document.createElement('a');
      license.href='https://www.data.go.kr/data/15040466/openapi.do';
      license.textContent=text('공공누리 제1유형','KOGL Type 1');
      el('credit').append(' · ',license);
    }
    monitor(item);
  } catch {
    title.textContent = text('카메라 정보를 확인할 수 없어요.', 'Couldn’t load camera details.');
    message.textContent = text('잠시 후 다시 시도해 주세요.', 'Please try again in a moment.');
    retry.hidden = false;
  }
}
start();
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
