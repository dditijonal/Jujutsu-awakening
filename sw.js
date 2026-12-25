/*
 * JUJUTSU: AWAKENING — Service Worker (PWA 오프라인 캐시)
 * 같은 출처의 앱 파일은 캐시 우선, CDN(Three.js / MediaPipe)은 런타임 캐시 우선으로 보관합니다.
 * 코드를 수정한 뒤 배포할 때는 CACHE_VERSION 숫자를 올려 주세요.
 */
const CACHE_VERSION = 'ja-v2.0.0';
const RUNTIME_CACHE = 'ja-runtime-v2.0.0';

const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.json',
  './js/main.js',
  './js/vendor/three.js',
  './js/config/characters.js',
  './js/engine/renderer.js',
  './js/engine/raycast.js',
  './js/engine/combat.js',
  './js/engine/world.js',
  './js/engine/destruction.js',
  './js/engine/player.js',
  './js/engine/handTracking.js',
  './js/engine/techniques.js',
  './js/engine/boss.js',
  './js/engine/audio.js',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
      .catch((err) => console.warn('[SW] precache 일부 실패:', err))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k !== CACHE_VERSION && k !== RUNTIME_CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  const isSameOrigin = url.origin === self.location.origin;

  // 페이지 이동 요청은 index.html로 폴백
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('./index.html'))
    );
    return;
  }

  if (isSameOrigin) {
    // 앱 파일: 캐시 우선 → 없으면 네트워크 후 캐시 저장
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((c) => c.put(req, copy));
          }
          return res;
        });
      })
    );
  } else {
    // CDN(Three.js, MediaPipe WASM/모델): 런타임 캐시 우선 (stale-while-revalidate)
    event.respondWith(
      caches.match(req).then((cached) => {
        const network = fetch(req).then((res) => {
          if (res && (res.ok || res.type === 'opaque')) {
            const copy = res.clone();
            caches.open(RUNTIME_CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }).catch(() => cached);
        return cached || network;
      })
    );
  }
});
