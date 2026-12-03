// 殻（HTML/JS/CSS）だけをキャッシュする。他オリジン（Supabase）は一切触らない。
const CACHE = "cqa-shell-v8";
const SHELL = ["./", "index.html", "app.js", "style.css", "crypto.js", "questions.js", "appeal.js", "stmt.js", "copytext.js", "pending.js", "badge.js", "customq.js", "backend-mock.js", "backend-supabase.js", "config.js", "manifest.webmanifest", "icon-192.png", "icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});
// ネットワーク優先、失敗時（オフライン）にキャッシュ。更新が即反映される。
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req, { cache: "no-cache" })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => (await caches.match(req)) || Response.error()),
  );
});
