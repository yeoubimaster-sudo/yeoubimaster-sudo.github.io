import {isUticStream, localPreviewHost, gyeongjuLoader, compatibilityPath} from './utic.mjs';
// Keep player creation separate from catalog access. No recording or credentials.
export function streamUrl(input) {
  try {
    const u = new URL(input);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.href.length > 1500 ||
        !/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,63}$/.test(u.hostname) ||
        /(^|\.)(localhost|local|internal|lan|test|invalid|example|home|onion)$/.test(u.hostname) ||
        [...u.searchParams.keys()].some(k=>/^(token|access_token|auth|password|passwd|key|api_key|signature|sig)$/i.test(k))) return null;
    if (['youtu.be','www.youtu.be','youtube.com','www.youtube.com','m.youtube.com'].includes(u.hostname)) {
      const id = u.hostname.endsWith('youtu.be') ? u.pathname.slice(1) :
        u.pathname === '/watch' ? u.searchParams.get('v') : /^\/(?:live|embed)\/([^/]+)\/?$/.exec(u.pathname)?.[1];
      return /^[\w-]{11}$/.test(id || '') ? 'https://www.youtube.com/watch?v='+id : null;
    }
    if (/\.m3u8$/i.test(u.pathname) && !u.search && !u.hash) return u.href;
  } catch {}
  return null;
}

export function playHls(target, url, {ready, fail, waiting, previewProvider}) {
  const valid = previewProvider ? localPreviewHost() && isUticStream(url,previewProvider) :
    url && streamUrl(url)===url && /\.m3u8$/i.test(url);
  if (valid && previewProvider && url.startsWith('https://cctv.gklink.com/hls/')) {
    url='/api/utic-bridge/'+url.split('/').pop();
  }
  return mountHls(target, valid ? url : null, {ready,fail,waiting,previewProvider});
}

// Never accept a signed URL from a shared link or provider application.
export function playIts(target, item, callbacks) {
  const {id,station,provider}=item;
  const controller = new AbortController();
  let stop;
  const local = ['127.0.0.1','localhost'].includes(location.hostname);
  const endpoint = local ? '/api/itsWebPlayback' :
    'https://asia-northeast3-horizon-4be45.cloudfunctions.net/itsWebPlayback';
  fetch(endpoint+'?camera='+encodeURIComponent(id), {
    signal:controller.signal, cache:'no-store', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
  }).then(async response=>{
    if (!response.ok) throw new Error('Camera unavailable');
    const body=await response.json();
    if (controller.signal.aborted) return;
    const url=new URL(body.url);
    if (body.id!==id || body.station!==station || body.provider!==provider ||
        url.origin!=='https://cctvsec.ktict.co.kr:8082' || url.username || url.password ||
        url.hash || !url.pathname.endsWith('.m3u8') || url.href.length>4096 ||
        [...url.searchParams.keys()].length!==1 || !url.searchParams.get('wmsAuthSign')) {
      throw new Error('Invalid camera response');
    }
    stop=mountHls(target,url.href,callbacks);
  }).catch(()=>{if(!controller.signal.aborted)callbacks.fail();});
  return ()=>{controller.abort();stop?.();};
}

const lightCodec='video/mp4; codecs="avc1.42C01E"';

// A live pipe cannot serve byte-range seeks. Android Chrome can re-request
// it after ~90 s and reset the clock. Keep a single fetch and a bounded MSE
// window instead. The URL is generated from an authorized local camera.
function attachLightStream(video,path,fail) {
  const source=new MediaSource();
  const objectURL=URL.createObjectURL(source);
  const controller=new AbortController();
  const {signal}=controller;
  source.addEventListener('sourceopen',async()=>{
    try {
      source.duration=Infinity;
      const buffer=source.addSourceBuffer(lightCodec);
      buffer.addEventListener('error',fail,{once:true,signal});
      const response=await fetch(path+'?light=1',{signal,cache:'no-store',redirect:'error',credentials:'omit'});
      if (!response.ok || response.headers.get('content-type')!=='video/mp4') throw Error();
      const reader=response.body.getReader();
      const updated=()=>new Promise(resolve=>buffer.addEventListener('updateend',resolve,{once:true}));
      let trimmed=0;
      while (!signal.aborted) {
        const {done,value}=await reader.read();
        if (signal.aborted) return;
        if (done) throw Error();
        if (video.currentTime>trimmed+30) {
          trimmed=video.currentTime-15;
          buffer.remove(0,trimmed);
          await updated();
        }
        buffer.appendBuffer(value);
        await updated();
      }
    } catch { if (!signal.aborted) fail(); }
  },{once:true,signal});
  video.src=objectURL;
  return ()=>{controller.abort();URL.revokeObjectURL(objectURL);};
}

function mountHls(target, url, {ready, fail, waiting, previewProvider}) {
  const apple = /Apple/.test(navigator.vendor);
  const seoulFeed = /^https:\/\/strm[1-4]\.spatic\.go\.kr\//.test(url) && isUticStream(url,'utic');
  const appleSeoul = apple && seoulFeed && !!(window.ManagedMediaSource || window.MediaSource);
  const seoul = seoulFeed && (previewProvider==='utic' || appleSeoul);
  const video = document.createElement('video');
  video.playsInline = true;
  video.crossOrigin = 'anonymous';
  video.preload = 'metadata';
  let hls, disposed = false;
  // Native controls can leave the middle of the video inert on mobile.
  const play = document.createElement('button');
  play.type = 'button';
  play.className = 'stream-play';
  play.setAttribute('aria-label',document.documentElement.lang === 'ko' ? '실시간 영상 재생' : 'Play live video');
  play.textContent = '▶';
  let fallback = previewProvider==='utic' && localPreviewHost() && compatibilityPath(url);
  let requested = false, started = false, stopLight;
  function useCompatibility(light=false) {
    const path=fallback;
    fallback=null;
    waiting();
    const old=hls;
    hls=null;
    old?.destroy();
    if (light) stopLight=attachLightStream(video,path,fail);
    else video.src=path;
    if (requested) video.play().catch(()=>{if (!disposed) fail();});
  }
  const error = () => {
    if (disposed) return;
    // A few feeds play in software but fail mid-GOP on the Mac decoder.
    // Only on the dev server, try a single in-memory compatibility stream.
    if (fallback && video.error?.code===3) {
      useCompatibility();
      return;
    }
    fail();
  };
  const native = !!video.canPlayType('application/vnd.apple.mpegurl');
  let nativeStarted = false;
  function startNative() {
    if (disposed) return;
    if (!native || nativeStarted) return error();
    nativeStarted = true;
    if (appleSeoul) {
      const old=hls;
      hls=null;
      old?.destroy();
      video.disableRemotePlayback=false;
    }
    play.disabled = false;
    video.src=url;
    if (requested) video.play().catch(()=>{if (!disposed && video.error) error();});
  }
  play.onclick = () => {
    requested = true;
    play.disabled = true;
    video.play().catch(() => {
      if (disposed) return;
      play.disabled = false;
      if (video.error) error();
    });
  };
  video.onerror = () => {
    // Android WebView can signal an error on the empty element while
    // hls.js is still loading. No stream has been attached at that point.
    if (!video.error && !video.currentSrc && !video.hasAttribute('src') && !video.srcObject) return;
    error();
  };
  video.onended = error;
  if (previewProvider==='utic' && url?.startsWith('https://carcctv.daegu.go.kr/')) {
    // Some offline Daegu channels keep sending perfectly flat frames.
    // Only inspect startup, in memory, and leave low-light footage alone.
    let last=-Infinity, blank=0;
    const probe=document.createElement('canvas');
    probe.width=32;
    probe.height=18;
    video.ontimeupdate=()=>{
      if (disposed || video.readyState<2 || video.paused || video.currentTime-last<2) return;
      last=video.currentTime;
      try {
        const ctx=probe.getContext('2d',{willReadFrequently:true});
        ctx.drawImage(video,0,0,32,18);
        const pixels=ctx.getImageData(0,0,32,18).data;
        if (pixels.some((value,i)=>Math.abs(value-pixels[i%4])>2)) video.ontimeupdate=null;
        else if (++blank>=4) {
          video.ontimeupdate=null;
          error();
        }
      } catch {video.ontimeupdate=null;}
    };
  }
  video.onwaiting = () => {if (!disposed) waiting();};
  video.oncanplay = () => {if (!disposed) ready(video);};
  video.onplaying = () => {
    if (disposed) return;
    started=true;
    // Android Chrome otherwise draws a second play button under our own.
    video.controls = true;
    play.remove();
    ready(video);
  };
  target.replaceChildren(video,play);
  async function init() {
    if (disposed) return;
    try {
      if (!window.Hls?.isSupported()) return startNative();
      const options={autoStartLoad:true, maxBufferLength:15};
      // Some river playlists report 404 on first access and then start.
      // Retry the same manifest once, within the page's startup deadline.
      if (previewProvider==='utic' && /^https:\/\/(?:lw\.hrfco|cctvlo\.(?:nakdongriver|yeongsanriver))\.go\.kr\//.test(url)) {
        const policy=window.Hls.DefaultConfig.manifestLoadPolicy.default;
        const started=performance.now();
        options.manifestLoadPolicy={default:{...policy,errorRetry:{
          ...policy.errorRetry, maxNumRetry:1, retryDelayMs:2200,
          shouldRetry:(_,count,timeout,response,normal)=>normal ||
            (!timeout && count===0 && response?.code===404 && performance.now()-started<5500)
        }}};
      }
      if (previewProvider && url.startsWith('https://streamits.gyeongju.go.kr:1935/')) {
        options.pLoader=gyeongjuLoader(window.Hls.DefaultConfig.loader);
      }
      // Start decoding while a multi-megabyte TS segment is still arriving.
      // Limit the new loader to the Android feeds tested with it.
      if (/Android/i.test(navigator.userAgent) && previewProvider==='utic' &&
          (seoul || url.startsWith('https://carcctv.daegu.go.kr/')) &&
          window.ReadableStream && window.fetch && window.AbortController) {
        options.progressive=true;
      }
      let wrapSeoul;
      if (seoul) {
        const {seoulLoader}=await import('./seoul_hls.mjs');
        if (disposed) return;
        wrapSeoul=seoulLoader;
        options.lowLatencyMode=false;
        options.backBufferLength=30;
        // Native HLS skips the Seoul PES repair. Use the same bounded
        // remux path as the iOS app, including iPhones with only MMS.
        if (appleSeoul) {
          options.preferManagedMediaSource=true;
          options.enableWorker=false;
          options.maxBufferLength=24;
          options.maxMaxBufferLength=35;
          options.liveDurationInfinity=true;
          video.disableRemotePlayback=true;
        }
      }
      hls = new window.Hls(options);
      // The constructor selects FetchLoader or XHR based on browser support.
      if (wrapSeoul) hls.config.fLoader=wrapSeoul(hls.config.loader,video);
      // Only the loopback Seoul preview can offer a lighter rendition.
      // A single wait, a seek or a paused/hidden tab must not switch it.
      const instance=hls;
      let stalls=[];
      if (seoul && options.progressive) {
        video.onpause=()=>{stalls=[];};
      }
      hls.on(window.Hls.Events.ERROR,(_,info)=>{
        if (disposed || instance!==hls) return;
        if (info.fatal) {
          if (appleSeoul && native && !started && !nativeStarted) return startNative();
          return error();
        }
        if (!seoul || !options.progressive || !fallback || !started || !requested ||
            info.details!=='bufferStalledError' || video.paused || video.seeking || document.hidden) return;
        const now=performance.now();
        stalls=stalls.filter(t=>now-t<20000);
        stalls.push(now);
        if (stalls.length>=3 && now-stalls[0]>=1500 && window.MediaSource?.isTypeSupported(lightCodec)) useCompatibility(true);
      });
      hls.loadSource(url);
      hls.attachMedia(video);
      play.disabled = false;
    } catch {
      if (appleSeoul && native && !started && !nativeStarted) startNative();
      else error();
    }
  }
  if (!url) queueMicrotask(error);
  // Some Chromium builds advertise native HLS, then fail on live MPEG-TS.
  // Keep native playback for other Apple feeds and older devices.
  else if (native && !appleSeoul && (!window.MediaSource || apple)) startNative();
  else if (window.Hls) queueMicrotask(init);
  else {
    const script=document.createElement('script');
    script.src='/vendor/hls-1.7.3.min.js';
    script.onload=init;
    play.disabled = true;
    script.onerror=startNative;
    document.head.append(script);
  }
  return () => {
    disposed=true;
    stopLight?.();
    play.remove();
    hls?.destroy();
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
  };
}
