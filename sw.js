// Service worker de Forja: la app funciona sin conexión una vez abierta.
// - Archivos de la app: precacheados al instalar; red primero y caché como respaldo sin conexión.
// - Librerías de importación (PDF.js, Tesseract) y sus datos: se guardan la primera vez que se usan.
// - Open Food Facts: siempre en red (si no hay conexión, la app ofrece alternativas manuales).
const VERSION = 'forja-v1.0.0';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css',
  './js/app.js',
  './js/core/charts.js',
  './js/core/crypto.js',
  './js/core/db.js',
  './js/core/icons.js',
  './js/core/importers.js',
  './js/core/notify.js',
  './js/core/pdfwriter.js',
  './js/core/timer.js',
  './js/core/ui.js',
  './js/core/utils.js',
  './js/core/xlsx.js',
  './js/core/zip.js',
  './js/domain/calc.js',
  './js/domain/constants.js',
  './js/domain/demo.js',
  './js/domain/exercises.js',
  './js/domain/foods.js',
  './js/domain/insights.js',
  './js/domain/nutrition.js',
  './js/domain/off.js',
  './js/domain/parsers.js',
  './js/domain/reports.js',
  './js/domain/shopping.js',
  './js/domain/store.js',
  './js/domain/training.js',
  './js/views/assistant.js',
  './js/views/body.js',
  './js/views/calendar.js',
  './js/views/dashboard.js',
  './js/views/diet.js',
  './js/views/foodpicker.js',
  './js/views/nutrition.js',
  './js/views/routines.js',
  './js/views/settings.js',
  './js/views/shopping.js',
  './js/views/stats.js',
  './js/views/workout.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
];
const RUNTIME = 'forja-runtime-v1';
const RUNTIME_HOSTS = ['cdn.jsdelivr.net', 'tessdata.projectnaptha.com', 'unpkg.com'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION && k !== RUNTIME) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.endsWith('openfoodfacts.org')) return; // red directa

  if (url.origin === location.origin) {
    // Red primero (con tiempo límite) para recibir siempre la última versión; caché si no hay conexión.
    e.respondWith((async () => {
      const cache = await caches.open(VERSION);
      const key = req.mode === 'navigate' ? './index.html' : req;
      try {
        const res = await Promise.race([fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3500))]);
        if (res.ok) cache.put(key, res.clone());
        return res;
      } catch {
        const hit = await cache.match(key, { ignoreSearch: true });
        return hit || new Response('Sin conexión', { status: 503, statusText: 'offline' });
      }
    })());
    return;
  }

  if (RUNTIME_HOSTS.some((h) => url.hostname === h)) {
    e.respondWith((async () => {
      const cache = await caches.open(RUNTIME);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
      return res;
    })());
  }
});

// Al pulsar una notificación se abre (o enfoca) la app
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = e.notification.data?.url || './';
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) { c.focus(); if (target !== './') c.navigate?.(target); return; } }
    return self.clients.openWindow(target);
  })());
});
