// The build supplies public files only. Never intercept API, OAuth or write requests.
const { build, shell, assets } = /* manifest */ null;
const prefix = 'finch-shell-';
const cacheName = prefix + build;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(assets.map(path => new Request(path, { credentials: 'omit' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

async function openFinch(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const response = await fetch(request, { signal: controller.signal });
    if (response.status !== 429 && response.status < 500) return response;
  } catch {
    // The host is waking up, unreachable or offline.
  } finally {
    clearTimeout(timer);
  }
  return new Response(shell, { headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  } });
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && url.pathname === '/' && !url.search) {
    event.respondWith(openFinch(request));
  } else if (assets.includes(url.pathname + url.search)) {
    event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(request)) ?? fetch(request)));
  }
});
