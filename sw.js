/* 오프라인에서도 열리도록 앱 파일을 보관한다. 온라인일 때는 항상 최신 파일을 먼저 받는다. */
const CACHE = 'qtnote-v17';
const FILES = [
  './', 'index.html', 'styles.css', 'plan.js', 'theme.js', 'sync.js', 'cloud-sync.js', 'firebase.js', 'groups.js', 'groups-ui.js', 'app.js', 'terms.html', 'privacy.html', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'
];
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('qtnote-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function save(request, response) {
  if (response.ok || response.type === 'opaque') {
    const cache = await caches.open(CACHE);
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // 글꼴과 버전이 고정된 Firebase SDK는 한 번 받으면 보관해 둔 것을 쓴다.
  const isSdk = url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/');
  if (FONT_HOSTS.includes(url.hostname) || isSdk) {
    event.respondWith(caches.match(request).then((hit) => hit || fetch(request).then((res) => save(request, res))));
  } else if (url.origin === location.origin) {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then((res) => save(request, res))
        .catch(() => caches.match(request, { ignoreSearch: true }).then((hit) => hit || Response.error()))
    );
  }
});
