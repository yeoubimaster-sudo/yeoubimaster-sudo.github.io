import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../assets/guides/store-links.js', import.meta.url), 'utf8');
const downloadPage = readFileSync(new URL('../download/index.html', import.meta.url), 'utf8');
function environment(pathname, userAgent = '', maxTouchPoints = 0, search = '?email=private@example.invalid&token=secret-fixture', referrer = '') {
  const redirects = [], callbacks = [];
  const status = {};
  const context = {URL, URLSearchParams, navigator: {userAgent, maxTouchPoints}, window: {location: {pathname, search, replace: u => redirects.push(u)}}, document: {referrer, readyState: 'loading', addEventListener: (_, cb) => callbacks.push(cb), getElementById: () => status, querySelectorAll: () => []}};
  vm.createContext(context); vm.runInContext(source, context);
  return {context, redirects, callbacks};
}
test('Android campaign links preserve the production app and encode finite page attribution without visitor query data', () => {
  for (const [path, content] of [['/cctv/', 'cctv_hero'], ['/weather-widget/', 'widget_hero'], ['/iphone-weather-widget/', 'iphone_widget_hero'], ['/android-weather-widget/', 'android_widget_hero'], ['/rain-radar/', 'radar_hero'], ['/traffic-cctv/', 'traffic_hero'], ['/camping-weather/', 'camping_hero'], ['/unknown/private@example.invalid', 'website_hero']]) {
    const {context} = environment(path);
    const u = new URL(context.window.BonunStoreLinks.url('android', 'hero'));
    assert.equal(u.origin, 'https://play.google.com');
    assert.equal(u.searchParams.get('id'), 'com.yeoubi.bonunnalssi2');
    const ref = new URLSearchParams(u.searchParams.get('referrer'));
    assert.equal(ref.get('utm_content'), content);
    assert.equal(ref.get('utm_source'), 'yeoubi.ai.kr');
    assert.equal(ref.get('utm_medium'), 'website');
    assert.ok(!u.href.includes('secret-fixture'));
    assert.ok(!u.href.includes('private'));
  }
});

test('AI and search referrals pass only finite labels, never the private referring path or query', () => {
  for (const [host, name, kind, short] of [
    ['chatgpt.com','chatgpt','ai','cg'], ['chat.openai.com','chatgpt','ai','cg'],
    ['www.perplexity.ai','perplexity','ai','px'], ['gemini.google.com','gemini','ai','gm'],
    ['copilot.microsoft.com','copilot','ai','cp'], ['claude.ai','claude','ai','cl'],
    ['www.google.com','google','se','gg'], ['www.google.co.kr','google','se','gg'],
    ['www.bing.com','bing','se','bg'], ['search.naver.com','naver','se','nv']
  ]) {
    const e = environment('/android-weather-widget/','',0,'?token=secret-fixture', 'https://'+host+'/private-conversation?q=sensitive-question');
    for (const store of ['ios','android']) {
      const u = new URL(e.context.window.BonunStoreLinks.url(store,'bottom'));
      const campaign = u.searchParams.get(store === 'ios' ? 'ct' : 'utm_campaign');
      assert.equal(campaign, 'bn261123_'+kind+'_'+short+'_android_widget');
      assert.ok(campaign.length <= 30);
      assert.ok(!/private|sensitive|secret-fixture/.test(u.href));
      if (store === 'android') {
        const ref = new URLSearchParams(u.searchParams.get('referrer'));
        assert.equal(ref.get('utm_source'),name);
        assert.equal(ref.get('utm_medium'),kind === 'ai' ? 'ai_referral' : 'search_referral');
      }
    }
  }
});

test('empty, malformed, insecure and lookalike referrers remain unattributed', () => {
  for (const referrer of ['', 'not-a-url', 'http://chatgpt.com/', 'https://chatgpt.com.evil.invalid/', 'https://unknown.invalid/?via=chatgpt']) {
    const e = environment('/cctv/','',0,'?via=__proto__&src=private@example.invalid',referrer);
    assert.equal(e.context.window.BonunStoreLinks.campaign,'bn261111_web_cctv');
  }
});

test('source label survives guide to download navigation without browser storage or arbitrary parameters', () => {
  const e = environment('/cctv/','',0,'?token=secret-fixture','https://chatgpt.com/c/private-conversation');
  const anchors=['/download/','/camping-weather/#section-2','/admin/','https://unrelated.example/'].map(href=>({href,dataset:{},getAttribute:k=>k==='href'?href:null,closest:()=>null}));
  e.context.document.querySelectorAll=()=>anchors; e.callbacks[0]();
  assert.equal(anchors[0].href,'/download/?via=chatgpt');
  assert.equal(anchors[1].href,'/camping-weather/?via=chatgpt#section-2');
  assert.equal(anchors[2].href,'/admin/');
  assert.equal(anchors[3].href,'https://unrelated.example/');
  const next=environment('/download/','Android',0,'?via=chatgpt','https://yeoubi.ai.kr/cctv/');
  const ref=new URLSearchParams(new URL(next.context.window.BonunStoreLinks.url('android','download')).searchParams.get('referrer'));
  assert.equal(ref.get('utm_campaign'),'bn261123_ai_cg_download');
  assert.equal(ref.get('utm_content'),'download_download');
});

test('existing explicit social campaigns retain precedence over referrer labels', () => {
  const e=environment('/download/','',0,'?src=instagram&clip=03&via=chatgpt','https://www.google.com/search?q=private');
  assert.equal(e.context.window.BonunStoreLinks.campaign,'bn261111_ig_03');
});
test('Apple uses the actual console-generated provider and a finite campaign on the official app', () => {
  const {context} = environment('/vamonos/');
  const u = new URL(context.window.BonunStoreLinks.url('ios','hero'));
  assert.equal(u.origin + u.pathname, 'https://apps.apple.com/kr/app/id6762339060');
  assert.equal(u.searchParams.get('pt'), '128776318');
  assert.equal(u.searchParams.get('ct'), 'bn261111_web_vamonos');
  assert.equal(u.searchParams.get('mt'), '8');
});
test('the existing QR URL leaves a readable download choice for mobile visitors and crawlers', () => {
  assert.doesNotMatch(downloadPage, /location\.(replace|assign)|http-equiv=["']refresh/i);
  assert.match(downloadPage, /https:\/\/apps\.apple\.com\/kr\/app\/id6762339060/);
  assert.match(downloadPage, /https:\/\/play\.google\.com\/store\/apps\/details\?id=com\.yeoubi\.bonunnalssi2/);
  for (const [ua, touch] of [['iPhone',0],['Macintosh',5],['Android',0],['Googlebot Smartphone Android',0],['Macintosh',0]]) {
    const e=environment('/download/',ua,touch);
    assert.equal(e.redirects.length,0);
    assert.equal(new URL(e.context.window.BonunStoreLinks.url('android','download')).searchParams.get('id'),'com.yeoubi.bonunnalssi2');
  }
});

test('each of the six creatives retains its channel on both stores', () => {
  for (const [src, short] of Object.entries({instagram:'ig',youtube:'yt',threads:'th',naver:'nv',kakao:'ka'})) {
    for (let i=1;i<=6;i++) {
      const clip=String(i).padStart(2,'0');
      const {context}=environment('/download/','',0,'?src='+src+'&clip='+clip+'&email=private@example.invalid');
      const expected='bn261111_'+short+'_'+clip;
      const android=new URL(context.window.BonunStoreLinks.url('android','qr_redirect'));
      const apple=new URL(context.window.BonunStoreLinks.url('ios','qr_redirect'));
      assert.equal(apple.searchParams.get('ct'),expected);
      assert.equal(android.searchParams.get('utm_campaign'),expected);
      const ref=new URLSearchParams(android.searchParams.get('referrer'));
      assert.equal(ref.get('utm_campaign'),expected);
      assert.equal(ref.get('utm_source'),src);
      assert.equal(ref.get('utm_medium'),'social');
      assert.ok(!apple.href.includes('private'));
      assert.ok(!android.href.includes('private'));
      assert.ok(expected.length<=30);
    }
  }
});
test('invalid channel, clip and placement cannot exfiltrate arbitrary visitor data', () => {
  for (const search of ['?src=private@example.invalid&clip=01','?src=instagram&clip=secret-fixture','?src=__proto__&clip=01']) {
    const {context}=environment('/download/','',0,search);
    const u=new URL(context.window.BonunStoreLinks.url('android','private@example.invalid'));
    const ref=new URLSearchParams(u.searchParams.get('referrer'));
    assert.equal(ref.get('utm_source'),'yeoubi.ai.kr');
    assert.equal(ref.get('utm_content'),'download_link');
    assert.ok(!u.href.includes('private'));
    assert.ok(!u.href.includes('secret-fixture'));
  }
});
test('guide navigation preserves only an allowlisted source and creative', () => {
  const e=environment('/','',0,'?src=instagram&clip=03&token=secret-fixture');
  const anchors=['/vamonos/','/download/','https://unrelated.example/','/admin/'].map(href=>({href,dataset:{},getAttribute:k=>k==='href'?href:null,closest:()=>null}));
  e.context.document.querySelectorAll=()=>anchors;
  e.callbacks[0]();
  assert.equal(anchors[0].href,'/vamonos/?src=instagram&clip=03');
  assert.equal(anchors[1].href,'/download/?src=instagram&clip=03');
  assert.equal(anchors[2].href,'https://unrelated.example/');
  assert.equal(anchors[3].href,'/admin/');
});
