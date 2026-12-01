// オフライン対応のサービスワーカー。
// 自分のファイル：ネット優先（3秒で諦めて手元のキャッシュ）→ 更新がすぐ届き、圏外でも開ける。
// 補正エンジン（OpenCV）：一度取れたらキャッシュ優先（約9MBあるので毎回は取りに行かない）。
importScripts('./version.js');
const SHELL_CACHE = 'magshelf-shell-' + self.APP_VERSION;
const LIB_CACHE = 'magshelf-lib-v1';
const SHELL = [
  './', './index.html', './version.js', './manifest.webmanifest', './css/app.css',
  './icons/icon.svg', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png',
  './js/app.js', './js/features.js',
  './js/core/registry.js', './js/core/ui.js', './js/core/db.js', './js/core/images.js', './js/core/settings.js', './js/core/update.js',
  './js/scan/geometry.js', './js/scan/detect.js', './js/scan/warp.js', './js/scan/enhance.js', './js/scan/pipeline.js', './js/scan/ingest.js',
  './js/export/pdf.js', './js/export/zip.js', './js/export/exporters.js', './js/export/backup.js',
  './js/views/shelf.js', './js/views/magazine.js', './js/views/viewer.js', './js/views/camera.js',
  './js/views/editor.js', './js/views/crop.js', './js/views/clips.js', './js/views/settings.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL_CACHE);
    // 1つ失敗しても全体を止めない
    await Promise.all(SHELL.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k.startsWith('magshelf-shell-') && k !== SHELL_CACHE) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

function isLib(url) {
  return /opencv(\.min)?\.js$/.test(url.pathname);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (isLib(url)) {
    e.respondWith((async () => {
      const c = await caches.open(LIB_CACHE);
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') c.put(req, res.clone()).catch(() => {});
      return res;
    })());
    return;
  }
  if (url.origin !== self.location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(SHELL_CACHE);
    try {
      const res = await Promise.race([
        // navigate の Request は init 付きで作り直せないので URL 文字列で取りに行く
        fetch(req.url, { cache: 'no-cache' }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000)),
      ]);
      if (res.ok) c.put(req, res.clone()).catch(() => {});
      return res;
    } catch (err) {
      const hit = await c.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') {
        const idx = await c.match('./index.html');
        if (idx) return idx;
      }
      throw err;
    }
  })());
});
