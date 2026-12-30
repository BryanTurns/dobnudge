// Saves the whole app on the device, so it opens without a connection.
// The build fills in FILES (path, hash) and VERSION: see scripts/offline-plugin.mjs.
const FILES = __FILES__;
const PREFIX = "dobnudge-";
const CACHE = PREFIX + "__VERSION__";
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
