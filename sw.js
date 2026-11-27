const CACHE_NAME = "fdroid-web-shell-v1";
const SHELL = ["./", "./index.html", "./app.js", "./push.js", "./config.js", "./style.css", "./manifest.webmanifest", "./icons/icon-192.svg", "./icons/icon-512.svg", "./icons/icon-192.png", "./icons/icon-512.png"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(caches.match(request).then(cached => {
    const network = fetch(request).then(response => {
      if (response.ok && (request.destination === "script" || request.destination === "style" || request.mode === "navigate" || request.url.includes("manifest.webmanifest"))) {
        const copy = response.clone(); caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
      }
      return response;
    }).catch(() => cached || caches.match("./index.html"));
    return cached || network;
  }));
});
self.addEventListener("push", event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data?.text() || "Hay una actualización disponible." }; }
  event.waitUntil(self.registration.showNotification(data.title || "F-Droid Web", {
    body: data.body || "Hay una nueva versión disponible.",
    icon: "./icons/icon-192.png",
    badge: "./icons/icon-192.png",
    tag: data.tag || "fdroid-update",
    renotify: false,
    data: { url: data.url || "./", packageId: data.packageId || "" }
  }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "./", self.location.origin).href;
  event.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    for (const client of list) if ("focus" in client) { client.navigate(url); return client.focus(); }
    return clients.openWindow(url);
  }));
});
self.addEventListener("message", event => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});
