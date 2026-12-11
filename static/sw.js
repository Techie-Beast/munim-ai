const CACHE_NAME = "billeez-shell-v10";
const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/styles.css",
  "/manifest.json",
  "/icon.svg",
  "/js/main.js",
  "/js/state.js",
  "/js/print.js",
  "/js/scan.js",
  "/js/offline_db.js",
  "/js/sync.js",
  "/js/views/dashboard.js",
  "/js/views/sales.js",
  "/js/views/sales_vouchers.js",
  "/js/views/purchases.js",
  "/js/views/purchase_vouchers.js",
  "/js/views/expenses.js",
  "/js/views/inventory.js",
  "/js/views/parties.js",
  "/js/views/reports.js",
  "/js/views/cash_bank.js",
  "/js/views/automated_bills.js",
  "/js/views/pos.js",
  "/js/views/settings.js",
  "/js/views/client.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match("/index.html")))
  );
});
