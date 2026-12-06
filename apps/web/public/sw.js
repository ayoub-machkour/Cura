/*
 * Cura cabinet : l'application s'ouvre même sans internet (coupure, poste redémarré).
 * Ne garde QUE la page et ses fichiers ; jamais l'API (/api) : aucune donnée patient dans ce cache.
 * Le programme du jour hors ligne est gardé à part par l'application (effacé à la déconnexion).
 */
const CACHE = 'cura-shell-v1';
const PAGE = '/index.html';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

const store = (key, res) => {
  if (res.ok && res.type === 'basic') {
    const copy = res.clone();
    void caches.open(CACHE).then((c) => c.put(key, copy));
  }
  return res;
};

/** Nouvelle version déployée : la page est remplacée et les fichiers de l'ancienne version retirés. */
async function keepPage(res) {
  const html = await res.clone().text();
  const cache = await caches.open(CACHE);
  const previous = await cache.match(PAGE);
  if (previous && (await previous.text()) === html) return;
  const used = new Set(html.match(/\/assets\/[^"'\s)]+/g) || []);
  for (const key of await cache.keys()) {
    const path = new URL(key.url).pathname;
    if (path.startsWith('/assets/') && !used.has(path)) await cache.delete(key);
  }
  await cache.put(PAGE, res);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (/^\/(api|health|docs)(\/|$)/.test(url.pathname)) return;

  // Pages : le réseau d'abord (toujours la dernière version), la copie seulement sans connexion.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && res.type === 'basic') event.waitUntil(keepPage(res.clone()));
          return res;
        })
        .catch(() => caches.match(PAGE).then((hit) => hit || Response.error())),
    );
    return;
  }
  // Fichiers à empreinte (/assets/…) : ne changent jamais, servis depuis le poste s'ils y sont.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => store(req, res))));
    return;
  }
  // Autres fichiers (icône, thème) : le réseau d'abord, la copie sans connexion.
  event.respondWith(
    fetch(req)
      .then((res) => store(req, res))
      .catch(() => caches.match(req).then((hit) => hit || Response.error())),
  );
});
