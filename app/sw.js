// Offline: app en kaartgegevens uit de cache als er geen bereik is. Eerst netwerk (kort), anders cache.
const V = 'pm-v20', TILES = 'pm-tiles-v1';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'lib.js', 'route.js', 'data/montafon.json', 'data/relief.png', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-512.png',
  'vendor/leaflet.css', 'vendor/leaflet.js', 'vendor/mqtt.min.js', 'vendor/qrcode.js', 'vendor/images/layers.png', 'vendor/images/layers-2x.png'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(V).then(c => Promise.allSettled(SHELL.map(u => c.add(u))))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== TILES && k !== 'pm-cfg' && k !== 'pm-foto').map(k => caches.delete(k)))).then(() => self.clients.claim())));
const timeout = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms));
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.hostname.includes('spotify')) return;
  if (/tile\.(opentopomap|openstreetmap)\.org$/.test(url.hostname)) {
    e.respondWith(caches.open(TILES).then(async c => (await c.match(req)) || fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; })));
    return;
  }
  e.respondWith(caches.open(V).then(async c => {
    try { const r = await Promise.race([fetch(req), timeout(3500)]); if (r.ok) c.put(req, r.clone()); return r; }
    catch { return (await c.match(req, { ignoreSearch: url.origin === location.origin })) || Response.error(); }
  }));
});
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: 'window' }).then(cs => cs[0] ? cs[0].focus() : self.clients.openWindow('./'))); });
// Melding bij een alarm terwijl de app dicht is: de server maakt de telefoon wakker, de tekst halen we hier op.
self.addEventListener('push', e => e.waitUntil((async () => {
  let n = { title: '🔔 Alarm van de groep', body: 'Tik om te kijken' };
  try {
    const cfg = await (await caches.open('pm-cfg')).match('push').then(r => r.json());
    const a = await fetch(cfg.url + '/last/' + cfg.topic + (cfg.id ? '?id=' + cfg.id : ''), { cache: 'no-store' }).then(r => r.json());
    if (a.title) n = a;
  } catch { }
  const chat = String(n.id || '').startsWith('m-'); // een bericht is geen alarm: eigen melding, korter trillen
  await self.registration.showNotification(n.title, { body: n.body, tag: chat ? 'bericht' : n.id === 'test' ? 'test' : 'alarm', renotify: true, icon: 'icon-512.png', badge: 'icon-180.png', vibrate: chat ? [200] : [400, 150, 400, 150, 800] });
})()));
