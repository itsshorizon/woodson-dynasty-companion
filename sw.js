/* Release: run `node scripts/release.js <version>`. It sets CACHE_NAME here,
 * BUILD_ID in app.js, version.json and every ?v= in index.html together. */
const CACHE_NAME = 'wcc-v1.57.1';
const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './compact.css',
  './simple.css',
  './vendor/chart.umd.js',
  './league.js',
  './usage-engine.js',
  './usage.js',
  './vault-engine.js',
  './select.js',
  './playoff-engine.js',
  './td-engine.js',
  './story-engine.js',
  './update-check.js',
  './flow-engine.js',
  './title-engine.js',
  './plays-engine.js',
  './app.js',
  './title.js',
  './plays.js',
  './plays.css',
  './title-vote.js',
  './title.css',
  './td-luck.js',
  './trade-engine.js',
  './trade-calc.js',
  './research-engine.js',
  './research.js',
  './rows.css',
  './edge.css',
  './edge-gap.js',
  './edge-risers.js',
  './edge-leverage.js',
  './activity-engine.js',
  './social.js',
  './push-engine.js',
  './push.js',
  './simple.js',
  './minigame.js',
  './wrapped-engine.js',
  './wrapped.js',
  './wrapped.css',
  './assets/shield.svg',
  './assets/field/turf.webp',
  './assets/minigame/run.png',
  './assets/minigame/jump.png',
  './assets/minigame/hurt.png',
  './assets/minigame/slide.png',
  './assets/minigame/lineman.png',
  './assets/minigame/diver.png',
  './assets/minigame/football.png',
  './assets/minigame/turf.png',
  './assets/minigame/stadium.jpg',
  './manifest.json',
  './history.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    // cache: 'reload' skips the browser's HTTP cache, so a new install can't
    // store last release's files under this release's name.
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Offline with nothing saved: answer with a plain network error, which the app
// already handles. respondWith(undefined) is its own confusing TypeError.
const orNetworkError = (hit) => hit || Response.error();

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Firebase (chat + reactions) streams live updates; leave it to the network.
  if (url.hostname.endsWith('googleapis.com') || url.hostname === 'www.gstatic.com') return;
  // Play-by-play is only worth anything fresh, so it never takes up space.
  if (url.hostname === 'site.api.espn.com' && url.pathname.endsWith('/summary')) return;
  // Trade values refresh daily, so treat them like API data (network-first).
  const isApi = url.hostname.includes('espn.com') || url.hostname.includes('steinhq.com')
    || (url.origin === self.location.origin && url.pathname.includes('/data/'));

  if (isApi) {
    // Network-first for API: fall back to cache when offline
    event.respondWith(
      fetch(req).then((res) => {
        // Only save good answers, so an outage never replaces the last good copy.
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      }).catch(() => caches.match(req).then(orNetworkError))
    );
    return;
  }

  // App code and pages: network-first (revalidated), cache only when offline.
  // Cache-first here is what kept old code running after a release.
  const isCode = url.origin === self.location.origin
    && (req.mode === 'navigate' || /\.(html|js|css|json)$/.test(url.pathname) || url.pathname.endsWith('/'));
  if (isCode) {
    event.respondWith(
      fetch(req, { cache: 'no-cache' }).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: true }).then(orNetworkError))
    );
    return;
  }

  // Cache-first for everything else (icons, images)
  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req).then((res) => {
      if (res.ok && url.origin === self.location.origin) {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
      }
      return res;
    }))
  );
});

/* ---------------- Push notifications (push.js, functions/) ----------------
 * Payload: { title, body, tag, url }. A notification with the same tag
 * replaces the last one, so live scoring never stacks up on the lock screen. */
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { body: event.data && event.data.text() }; }
  event.waitUntil(self.registration.showNotification(d.title || 'Woodson Clan', {
    body: d.body || '',
    tag: d.tag || undefined,
    renotify: !!d.tag,
    icon: 'icon-shield-192.png',
    badge: 'icon-shield-192.png',
    actions: (d.actions || []).map(({ action, title }) => ({ action, title })),
    data: { url: d.url || './', actions: d.actions || [] },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // A button ("Fix on ESPN") goes straight to its own link.
  const button = (event.notification.data?.actions || []).find((a) => a.action === event.action);
  if (button?.url) { event.waitUntil(self.clients.openWindow(button.url)); return; }
  const url = new URL(event.notification.data?.url || './', self.registration.scope).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = wins.find((w) => w.url.startsWith(self.registration.scope));
    if (open) {
      open.postMessage({ type: 'push-open', url });
      return open.focus();
    }
    return self.clients.openWindow(url);
  })());
});
