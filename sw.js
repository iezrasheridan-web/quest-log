// Offline support: the app's own files come from the cache at once and are refreshed in the background,
// so a new version shows up on the next start. Google sign-in and Sheets calls always go to the network.
const CACHE = 'quest-log-20261210145519';
const FILES = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "privacy.html",
  "icons/icon-180.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "src/renderer/app.mjs",
  "src/renderer/platform-web.mjs",
  "src/renderer/web.mjs",
  "src/renderer/styles.css",
  "src/core/quest.mjs",
  "src/core/sheets.mjs",
  "src/core/sync.mjs",
  "assets/pixel/i_book.png",
  "assets/pixel/i_crown.png",
  "assets/pixel/i_ember.png",
  "assets/pixel/i_embers.png",
  "assets/pixel/i_fire.png",
  "assets/pixel/i_lock.png",
  "assets/pixel/i_potion.png",
  "assets/pixel/i_robe.png",
  "assets/pixel/i_scroll.png",
  "assets/pixel/i_staff.png",
  "assets/pixel/i_sword.png",
  "assets/pixel/map.png",
  "assets/pixel/sites.png",
  "assets/pixel/soldier.png",
  "assets/pixel/soldier_dim.png",
  "assets/pixel/wizard.png",
  "assets/pixel/wizard_sheet.png",
  "assets/pixel/wizard_small.png"
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  const mine = url.origin === location.origin, fonts = /^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (e.request.method !== 'GET' || (!mine && !fonts)) return;
  // The settings file (Google client ID) comes from the network when online, so a change takes effect at once.
  if (mine && url.pathname.endsWith('/web-config.json')) {
    e.respondWith(caches.open(CACHE).then(cache => fetch(e.request, { cache: 'no-cache' })
      .then(res => { if (res.ok) cache.put(e.request, res.clone()); return res; })
      .catch(() => cache.match(e.request))));
    return;
  }
  e.respondWith(caches.open(CACHE).then(async cache => {
    const hit = await cache.match(e.request, { ignoreSearch: mine });
    // no-cache: check with GitHub for a newer copy instead of trusting the browser's 10-minute cache.
    const fresh = fetch(e.request, mine ? { cache: 'no-cache' } : {}).then(res => { if (res.ok) cache.put(e.request, res.clone()); return res; });
    if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
    return fresh;
  }));
});
