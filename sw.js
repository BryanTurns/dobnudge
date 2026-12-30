// Saves the whole app on the device, so it opens without a connection.
// The build fills in FILES (path, hash) and VERSION: see scripts/offline-plugin.mjs.
const FILES = [["apple-touch-icon.png","sha256-fX2YCAzrvdFoPr9A9dY42u1pYIXe+pLdZnRW19u3ZGs="],["assets/camera-BBaH8ipa.js","sha256-iVhnsHGlXGhNh09vuVTC7Q4kTLkZrOpCBBSt6s4Lz1M="],["assets/camera-C8Gt9MhQ.css","sha256-fx2lv6BnQhJFZTWk5J/UeGzK8cMnIJ92UTjwqi5xsXY="],["assets/credits-Cf8dpaaA.js","sha256-sWUJ3n6eDPosnH130C63Mb98r4K0n5r3I/qys0WMVeM="],["assets/geometry-Bu222w7D.js","sha256-FBh6p7LUnKusgTZChoMNgsPozVmYoVcQwzUb1AZKynI="],["assets/index-Clr1_5H3.js","sha256-ba5HC8scHgUqeBO0VPJ0M+a6h1pwJXiekl3zeR0t+Aw="],["assets/index-DmidKmkS.css","sha256-yNkFtR2k6J08m1Hf0XvCtAM8dTL3jkY+gsA+wfE5H1E="],["assets/register-BSSxNNxq.js","sha256-ig21L539936+cH4B90qdItRlqemIbLQiWVwU+iWdISM="],["assets/sky-BcbdMFpp.js","sha256-MXdyJknsi7z+tTcMeaL7qGX5n8nKWeRFlMz9ltzHhM4="],["assets/sky-CtM6ako1.css","sha256-EDhu/6+Li0P/bnMZcv0ltXMXUg/KUdwlX+XqAIhf2hM="],["assets/sky-DgKuZjAN.js","sha256-YwkdpKgCF4f1bdEOuNS1GIqbJ93lfBpKVojyWWqX83s="],["assets/sky-data-CMXXBwS6.js","sha256-V4cKKWB2whprTvlh7QaVkJ7G8NVspS6yYQKMKdyVg1w="],["assets/solve-worker-CrMiNs4g.js","sha256-dkHsexACWP1vVtNeNC8OwnUAPOYjsySVnFq4v0VJfz8="],["assets/stars-DoH_S2BB.js","sha256-gGp/RPakK4A+xA9iv7G5E0RuJfpjYJnsmpsdGkX5N7k="],["assets/worker-Dqo9yP1d.js","sha256-nBFDA15oshiYWqRCWa3hX3HQUUlTfT9SOg17wxqOw8I="],["camera.html","sha256-0w2JhjahsQq1QIBUbNStoEeEfkQQPFVmXBS/WxHUvD4="],["icon-192.png","sha256-MCZbXkQevqTI4KhemFqs9vzi6rShPnItCKxBla9Fw24="],["icon-512.png","sha256-WC8hIBD4SKs/4P0Im1ZK7c9VBEZFY3qydFAUmojJMF4="],["index.html","sha256-w9n+avknZ/wKBg1FZ8nSrsLDWjHkca3uGIyVKM1Dicc="],["manifest.json","sha256-ygRf1vAUC5MEXldpnu9+S/rQX0v1gXuULK0nmoPbP3k="],["sky.html","sha256-f7lrrF34zhvffW2mLbTwlMwB5j/VEeZHjQzVIlz1FME="]];
const PREFIX = "dobnudge-";
const CACHE = PREFIX + "2575f108058b";
const url = (path) => new URL(path, self.registration.scope).href;

// The integrity check stops a stale copy from the host or a cache being saved
// as part of a newer version.
const request = ([path, integrity]) => new Request(url(path), { cache: "no-cache", integrity });

async function saveMissing() {
  const cache = await caches.open(CACHE);
  const saved = new Set((await cache.keys()).map((r) => r.url));
  await cache.addAll(FILES.filter(([path]) => !saved.has(url(path))).map(request));
}

self.addEventListener("install", (event) => event.waitUntil(saveMissing().then(() => self.skipWaiting())));

// The version before this one stays, because an open page may still load its scripts.
self.addEventListener("activate", (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((names) => names.filter((name) => name.startsWith(PREFIX) && name !== CACHE).slice(0, -1))
      .then((old) => Promise.all(old.map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  ),
);

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  event.respondWith(respond(request));
});

async function respond(request) {
  const { href } = new URL(request.url);
  const clean = href.split(/[?#]/)[0];
  const wanted = clean === self.registration.scope ? url("index.html") : clean;
  const current = await (await caches.open(CACHE)).match(wanted);
  // Script names contain a hash, so a match in the older version is the right file.
  return current ?? (await caches.match(wanted)) ?? fetch(request);
}

// The start page asks whether everything is saved. This also repairs a partial copy.
self.addEventListener("message", (event) => {
  if (event.data !== "check") return;
  event.waitUntil(
    saveMissing().then(
      () => event.ports[0].postMessage(true),
      () => event.ports[0].postMessage(false),
    ),
  );
});
