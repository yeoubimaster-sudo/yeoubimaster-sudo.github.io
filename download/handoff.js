// Older builds share a fragment. A camera link never enters the store flow.
(() => {
  function handoff() {
    const hash = location.hash;
    if (!/^#camera(?:=|$)/.test(hash)) return;
    const match = /^#camera=([A-Za-z0-9_-]{1,150})$/.exec(hash);
    const url = new URL('/live/', location.origin);
    url.searchParams.set('camera', match ? match[1] : '');
    const lang = new URLSearchParams(location.search).get('lang');
    if (lang === 'ko' || lang === 'en') url.searchParams.set('lang', lang);
    location.replace(url.href);
  }
  window.addEventListener('hashchange', handoff);
  window.addEventListener('pageshow', event => { if (event.persisted) handoff(); });
  handoff();
})();
