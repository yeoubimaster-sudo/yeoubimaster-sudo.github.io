// Only the local preview server can resolve app references. Never forward the
// viewer URL, its query string or a guessed neighbouring channel.
export function previewId(id,provider) {
  if (typeof id!=='string' || !['utic','utic_ulsan'].includes(provider)) return false;
  return /^[a-f0-9]{40}$/.test(id) || (provider==='utic' ?
    /^utic_api_[EL]\d{6}$/.test(id) : /^utic_ulsan_api_\d{3,4}$/.test(id));
}

const municipal = [
  /^gimpo\.cctvstream\.net:8443\/(?:c\d+|v\d+\/n\d+)\/playlist$/,
  /^its\.yongin\.go\.kr\/live\/video\d+\.stream\/playlist$/,
  /^utis\.changwon\.go\.kr\/live2\/(?:_definst_\/)?video\d+(?:-hls)?\.stream\/playlist$/,
  /^its-stream[45]\.busan\.go\.kr:8443\/rtplive\/(?:cctv_\d+|ID-\d+_)\.stream\/playlist$/,
  /^its-stream2\.busan\.go\.kr:8443\/rtplive\/\d+-EC-\d+-\d+\.stream\/playlist$/,
  /^211\.57\.45\.101\/media\/(?:L\d+|\d+_video\d+)\/chunklist$/,
  /^cctv\.gklink\.com\/hls\/(?:geoje_stream|busan_stream\d+|GadukTG_stream\d+|Connection\d+_stream|Restarea_stream\d+)$/,
  /^strm[1-4]\.spatic\.go\.kr\/live\/\d{1,6}\.stream\/playlist$/,
  /^carcctv\.daegu\.go\.kr\/live[1-4]\/_definst_\/ch\d{1,4}\.stream\/playlist$/,
  /^cctv\.fitic\.go\.kr\/cctv\/[LF]\d+(?:_\d+)?\.stream\/playlist$/,
  /^gjtic\.go\.kr\/cctv\d+\/livehttp\/\d+_video\d+\/chunklist$/,
  /^wowza2?\.pohang\.go\.kr\/live\/\d+\.stream\/playlist$/,
  /^its\.jinju\.go\.kr\/its\/cctv\/\d+\.stream\/playlist$/,
  /^itslive\.mokpo\.go\.kr\/live\/WCAM\d+\.stream\/playlist$/,
  /^637bef0325205\.streamlock\.net\/live\/(?:smartvideo|cctv)\d+\.stream\/playlist$/,
  /^trafficcctv\.paju\.go\.kr\/live\/cctv_\d+\.stream\/playlist$/,
  /^(?:utis\.changwon\.go\.kr|its\.gumi\.go\.kr:9443)\/live\/video\d+\.stream\/playlist$/,
  /^wowza\.cheonan\.go\.kr\/live\/cctv\d+\.stream\/playlist$/,
  /^streamits\.gyeongju\.go\.kr:1935\/live\/live\d+\.stream\/playlist$/,
  /^its\.gimhae\.go\.kr:1443\/live\/L\d+\.stream\/playlist$/,
  /^(?:lw\.hrfco|cctvlo\.(?:nakdongriver|yeongsanriver))\.go\.kr\/live\/cctv\d+\/hls$/,
  /^stream\d+\.bcits\.go\.kr\/bucheon\/TM\d+TC\d+P\.stream\/playlist$/,
  /^its-stream2\.busan\.go\.kr:8443\/rtplive\/cctv_(?:1031_|1026_|1036|1037)\.stream\/playlist$/,
];
const ulsan = /^webcctv\.its\.ulsan\.kr:7083\/server\d+\/live\/[ABCTUNM]\d+_\d+\/(?:SELF\/playlist|visumy)$/;

// HTTP-only legacy feeds are used solely on the loopback development page.
// Never accept an arbitrary host or relax streamUrl() for public sharing.
const legacy = [
  /^61\.43\.246\.(?:22[5-8]|237):1935\/rtplive\/cctv_\d+\.stream\/playlist$/,
  /^59\.27\.229\.20[36]:1935\/live\/CCTV_\d+\.stream\/playlist$/,
  /^211\.34\.147\.23[046]:2935\/live\/\d+s\.stream\/playlist$/,
  /^114\.53\.252\.3:1935\/live\/mp4:CCTV\d+\.stream\/playlist$/,
  /^(?:211\.249\.12\.147|210\.95\.69\.140):1935\/live\/video\d+\.stream\/playlist$/,
  /^210\.179\.218\.51:1935\/live\/\d+\.stream\/playlist$/,
  /^61\.40\.94\.13:1935\/cctv\/L\d+\.stream\/playlist$/,
];

export const previewPicks = [
  'd0ccdda492fd7aef2fa6737ca681ad6fce846232', // 청계광장
  '4f3764cb662bda224eaa67aed8010a6fb2e9ae8a', // 율하역
  '0097ef344db1c11e1c515c2eff96ba5571f56b94', // KT남울산
  'd5f080fa278d6e742d88b941fbb3a2035ba47ec2', // 강남역
];

export function isUticStream(url, provider) {
  if (typeof url !== 'string' || url.length > 256 || !url.endsWith('.m3u8')) return false;
  if (url.startsWith('http://')) return provider==='utic' && legacy.some(p=>p.test(url.slice(7,-5)));
  if (!url.startsWith('https://')) return false;
  const path = url.slice(8,-5);
  return provider === 'utic_ulsan' ? ulsan.test(path) :
    provider === 'utic' && municipal.some(pattern=>pattern.test(path));
}

export const localPreviewHost = () =>
  globalThis.location?.protocol === 'http:' && globalThis.location.hostname === '127.0.0.1';

export function compatibilityPath(url) {
  if (!isUticStream(url,'utic')) return null;
  const match=/^https:\/\/(strm[1-4]\.spatic\.go\.kr|cctv\.fitic\.go\.kr)\/(?:live|cctv)\/([LF\d_]+)\.stream\//.exec(url);
  return match ? '/api/utic-compatible/'+match[1]+'/'+match[2]+'.mp4' : null;
}

// Gyeongju's affected master playlists declare AVC profile 0. Let hls.js
// determine the codec from the media itself instead of guessing a profile.
export function gyeongjuLoader(Base) {
  return class extends Base {
    load(context,config,callbacks) {
      super.load(context,config,{...callbacks,onSuccess(response,...args) {
        if (context.type==='manifest' && typeof response.data==='string') {
          response.data=response.data.replace(/^(#EXT-X-STREAM-INF:[^\r\n]*?),CODECS="avc1\.00001e"(?=,|\r?$)/gm,'$1');
        }
        callbacks.onSuccess(response,...args);
      }});
    }
  };
}
