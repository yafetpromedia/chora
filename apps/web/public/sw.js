/* Chora install service worker.
   Network only: it exists so phones can offer "Install" / Add to Home Screen.
   Pages stay live; nothing is served from an old cache. */
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", () => {
  /* A fetch handler is required for "Install" / Add to Home Screen.
     Leave the request to the browser so pages stay live. */
});
