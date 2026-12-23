const root = 'https://firestore.googleapis.com/v1/projects/horizon-4be45/databases/(default)/documents/';
import {streamUrl} from './media.mjs';
import {isUticStream, localPreviewHost, previewId} from './utic.mjs';
const publicFlags = {shareDisabled:false,active:true,enabled:true,disabled:false,isPublic:true};
const visibility = Object.keys(publicFlags);
const fields = ['title','titleEn','type','provider','status','webPlaybackAllowed',...visibility];
const domesticFields = [...fields,'source','webPlaybackUrl'];
const youtubeFields = [...fields,'channel','videoId','url','providerCameraId'];
const credits = new Map([
  ['utic', ['경찰청 도시교통정보센터','UTIC']],
  ['utic_ulsan', ['울산교통관리센터 · UTIC','Ulsan Traffic Management Center · UTIC']],
  ['jeju_police', ['제주자치경찰단','Jeju Municipal Police']],
  ['knps', ['국립공원공단','Korea National Park Service']],
  ['jeju_dokdo', ['제주·독도','Jeju · Dokdo']],
  ['its', ['국토교통부 국가교통정보센터','National Transport Information Center']],
]);
const providerPattern = /^provider_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const translations = new Map([
  ['[남해선] 남해수암교','Namhae Suam Bridge'],
  ['[국도 6호선] 횡성 추동1교','Chudong 1 Bridge, Hoengseong'],
  ['도쿄 시부야','Shibuya, Tokyo'],
  ['서울 (도시 기준)','Seoul (approximate location)'],
  ['타이베이 비산암 (도시 기준)','Bishan Temple, Taipei (approximate location)'],
]);

export const picks = ['global_youtube_vk5BHoDxXf0','global_youtube_dfVK7ld38Ys','global_youtube_uvwfYzwY8tg'];
export const roadPicks = ['000082ebcc6a734ff5248de032b7c3c785c12d0e','00049aadfbc0c6212a1a31809f6f8a942d47157f'];

function domestic(id) {
  return /^(?!global_youtube_|provider_)[a-zA-Z0-9_-]{1,150}$/.test(id);
}

export function valid(id) {
  return typeof id === 'string' && (domestic(id) || /^global_youtube_[a-zA-Z0-9_-]{11}$/.test(id) || providerPattern.test(id));
}

function visible(row) {
  return row && visibility.every(key => !row[key] || row[key].booleanValue === publicFlags[key]);
}

export function domesticInfo(id, en, row) {
  if (!visible(row)) return null;
  const field = key => row[key]?.stringValue?.trim();
  const source = field('source')?.toLowerCase();
  const provider = field('provider')?.toLowerCase() || source;
  const credit = credits.get(provider?.startsWith('its_') ? 'its' : provider);
  const title = (en && field('titleEn')) || field('title');
  const status = row.status ? field('status')?.toLowerCase() : '';
  if (!credit || !title || source === 'yeoubi' || !['','ok','active'].includes(status)) return null;
  return {id,title,channel:credit[en ? 1 : 0],domestic:true,embed:false};
}

async function officialCamera(id, en, request) {
  const path = 'webcams_v2/' + id;
  // Do not retrieve app playback references for cameras without web permission.
  let row = await read(path, domesticFields, request);
  let info = domesticInfo(id,en,row);
  if (info && /^[a-f0-9]{40}$/.test(id) && !row.webPlaybackUrl &&
      ['its_ex','its_its'].includes(row.provider?.stringValue) && row.title?.stringValue?.trim() &&
      ['ok','active'].includes(row.status?.stringValue) &&
      (!row.webPlaybackAllowed || row.webPlaybackAllowed.booleanValue === true)) {
    const title=en ? translations.get(info.title) || info.title : info.title;
    return {...info,title,its:true,hls:true,embed:true,
      station:row.title.stringValue,provider:row.provider.stringValue};
  }
  // No query string or storage flag can enable this on the public site.
  const provider = row?.provider?.stringValue;
  if (info && localPreviewHost() && previewId(id,provider) && !row.webPlaybackAllowed && !row.webPlaybackUrl) {
    const response = await request('/api/utic-preview/'+id, {
      cache:'no-store', credentials:'omit', redirect:'error', signal:AbortSignal.timeout(7000),
    });
    if (!response.ok) return info;
    const body = await response.json();
    if (body.id !== id || body.provider !== provider || body.title !== row.title?.stringValue ||
        !isUticStream(body.url,provider)) return info;
    return {...info,original:body.url,hls:true,embed:true,previewProvider:provider};
  }
  if (!info || row.webPlaybackAllowed?.booleanValue !== true) return info;
  if (!row.webPlaybackUrl) {
    row = await read(path,[...domesticFields,'url','m3u8'],request);
    info = domesticInfo(id,en,row);
    if (!info || row.webPlaybackAllowed?.booleanValue !== true) return info;
  }
  // Session-based app references require a separate public web source.
  let raw = row.webPlaybackUrl ? row.webPlaybackUrl.stringValue :
    (row.url ?? row.m3u8)?.stringValue;
  if (!row.webPlaybackUrl && row.type?.stringValue !== 'hls' && !row.m3u8) return info;
  // Seoul catalog rows pair the exact playlist with a UTIC app viewer.
  // Never navigate to the viewer or forward its query parameters.
  if (!row.webPlaybackUrl && row.provider?.stringValue === 'utic') {
    const pair = /^(https:\/\/strm[1-4]\.spatic\.go\.kr\/live\/[0-9]{1,6}\.stream\/playlist\.m3u8)\s+https:\/\/www\.utic\.go\.kr\/jsp\/map\/cctvStream\.jsp\?\S+$/.exec(raw);
    if (pair) raw = pair[1];
  }
  const original = streamUrl(raw);
  if (!original || original !== raw || !/\.m3u8$/i.test(original)) return info;
  return {...info,original,hls:true,embed:true};
}

export function pageLink(id, en) {
  const params = new URLSearchParams({lang: en ? 'en' : 'ko'});
  if (valid(id)) params.set('camera', id);
  return '/live/?' + params.toString();
}

export async function read(path, mask, request) {
  const url = new URL(root + path);
  for (const key of mask) url.searchParams.append('mask.fieldPaths', key);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await request(url, {signal:controller.signal, cache:'no-store', credentials:'omit', referrerPolicy:'no-referrer'});
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Catalog unavailable');
    return (await response.json()).fields;
  } finally {
    clearTimeout(timer);
  }
}

export async function active(request = fetch) {
  const doc = await read('config/active', ['activeCollection'], request);
  return doc?.activeCollection?.stringValue === 'webcams_v2';
}

// This is a public projection. No private health reports or YouTube keys in a browser.
export async function loadReview(request = fetch) {
  const doc = await read('config/youtube_web_review', ['schema','entries'], request);
  if (doc === null) return null;
  if (doc?.schema?.integerValue !== '1' || !doc.entries?.arrayValue) throw new Error('Invalid review');
  const entries = new Map();
  for (const item of doc.entries.arrayValue.values ?? []) {
    const row = item.mapValue?.fields;
    const video = row?.video?.stringValue;
    if (!/^[\w-]{11}$/.test(video || '') || entries.has(video)) throw new Error('Invalid review ID');
    entries.set(video,{channel:row.channel?.stringValue,verifiedAt:Number(row.verifiedAt?.integerValue)});
  }
  return {schema:1,entries};
}

// Reviewed public broadcasts only. Explicit catalog decisions always win.
export function reviewedChannel(review,video,now=Date.now()) {
  if (review?.schema === 1) {
    if (!(review.entries instanceof Map)) return null;
    const row = review.entries.get(video);
    if (!Number.isSafeInteger(row?.verifiedAt) || now < row.verifiedAt ||
        now - row.verifiedAt >= 86400000 || typeof row.channel !== 'string') return null;
    return row.channel.trim() || null;
  }
  // The original static review is only used by local previews before provisioning.
  const age = now - Date.parse(review?.checkedAt);
  if (!(age >= 0 && age < 28 * 86400000)) return null;
  const channels = review?.channels;
  const channel = channels && Object.hasOwn(channels,video) && channels[video];
  return typeof channel === 'string' ? channel.trim() || null : null;
}

export async function camera(id, en, request = fetch, review = null) {
  if (!valid(id)) return null;
  if (domestic(id)) return officialCamera(id,en,request);
  if (providerPattern.test(id)) {
    const uuid = id.slice(9);
    const data = await read('provider_cameras/'+uuid, ['schemaVersion','id','provider','providerName','title',
      'url','type','status','webPlaybackAllowed','version','liveStatusVersion',...visibility], request);
    const field = key => data?.[key]?.stringValue;
    const version=data?.version?.integerValue;
    if (data?.schemaVersion?.integerValue !== '1' || !/^[1-9]\d*$/.test(version ?? '') || field('id') !== uuid ||
        field('provider') !== 'community_camera' || field('status') !== 'active' ||
        data.webPlaybackAllowed?.booleanValue !== true || !visible(data)) return null;
    const title = field('title')?.trim(), channel = field('providerName')?.trim();
    const original = streamUrl(field('url'));
    if (!title || !channel || !original || original !== field('url')) return null;
    const hls = /\.m3u8$/i.test(original);
    if (field('type') !== (hls ? 'hls' : 'youtube')) return null;
    if (data.liveStatusVersion && data.liveStatusVersion.integerValue !== '1') return null;
    return {id,title,channel,original,hls,embed:true,version,watchStatus:!!data.liveStatusVersion,
      video:hls ? null : new URL(original).searchParams.get('v')};
  }
  const row = await read('webcams_v2/' + id, youtubeFields, request);
  if (!visible(row)) return null;
  const value = key => row?.[key]?.stringValue;
  if (value('status') === 'provider_managed') {
    const target = 'provider_'+value('providerCameraId');
    if (!providerPattern.test(target)) return null;
    const item = await camera(target,en,request);
    return item?.video && 'global_youtube_'+item.video === id ? item : null;
  }
  const video = value('videoId');
  if (id !== 'global_youtube_' + video || value('provider') !== 'youtube' ||
      value('type') !== 'youtube' || !['ok','active'].includes(value('status'))) return null;
  const original = 'https://www.youtube.com/watch?v=' + video;
  if (value('url') !== original) return null;
  const title = value('title')?.trim();
  const automatic = review?.schema === 1;
  const reviewed = automatic || row.webPlaybackAllowed === undefined ? reviewedChannel(review,video) : null;
  const channel = value('channel')?.trim() || reviewed;
  if (!title || !channel) return null;
  if (automatic && (reviewed !== channel ||
      (row.webPlaybackAllowed && row.webPlaybackAllowed.booleanValue !== true))) return null;
  return {
    id, video, channel, original,
    title: en ? value('titleEn')?.trim() || translations.get(title) || title.replace(/ \(city center\)$/i,' (approximate location)') : title,
    embed: row.webPlaybackAllowed?.booleanValue === true || reviewed === channel,
  };
}
