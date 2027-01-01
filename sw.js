// Utilisation sans réseau. Les gros fichiers ne sont téléchargés qu'une fois ; changer GROS si l'un d'eux change.
const GROS = 'poomse-moteur-1', PETITS = 'poomse-pages';
const LOURDS = ['moteur.mjs', 'moteur-wasm.js', 'moteur-wasm.wasm', 'modele-pose.task'];
const LEGERS = ['./', 'index.html', 'style.css', 'app.js', 'pose.js', 'manifest.webmanifest', 'icone-180.png'];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(PETITS).then(c => Promise.allSettled(LEGERS.map(f => c.add(new Request(f, { cache: 'reload' }))))));
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const n of await caches.keys()) if (n.startsWith('poomse-') && n !== GROS && n !== PETITS) await caches.delete(n);
  await self.clients.claim();
})()));
self.addEventListener('message', e => {
  if (e.data !== 'garder') return;
  e.waitUntil((async () => {
    const c = await caches.open(GROS);
    for (const f of LOURDS) if (!(await c.match(f))) await c.add(f);
    e.source?.postMessage('pret');
  })().catch(() => {}));
});
self.addEventListener('fetch', e => {
  const { request: q } = e;
  if (q.method !== 'GET' || !q.url.startsWith(self.registration.scope)) return;
  const lourd = LOURDS.includes(q.url.split('/').pop());
  e.respondWith((async () => {
    const c = await caches.open(lourd ? GROS : PETITS);
    const garde = await c.match(q, { ignoreSearch: true });
    if (lourd && garde) return garde;
    const net = fetch(q, q.mode === 'navigate' ? undefined : { cache: 'no-cache' }).then(r => { if (r.status === 200) c.put(q, r.clone()); return r; });
    if (!garde) return net;
    net.catch(() => {});
    return Promise.race([net.catch(() => garde), new Promise(f => setTimeout(() => f(garde), 5000))]);
  })());
});
