const CACHE = 'cuadrante-v4';
const FICHEROS = ['./', 'index.html', 'app.js', 'parser.js', 'calculos.js', 'foto.js', 'camara.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FICHEROS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Red primero (para recibir actualizaciones), caché si no hay conexión.
// Android: "Compartir" un PDF con la app (Web Share Target). Se guarda y se abre la app para importarlo.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.pathname.endsWith('/compartir')) {
    e.respondWith((async () => {
      const form = await e.request.formData();
      const files = form.getAll('pdf');
      const c = await caches.open('cuadrante-compartido');
      await Promise.all(files.map((f, i) => c.put(`./compartido/${i}`, new Response(f))));
      return Response.redirect('./?compartido=' + files.length, 303);
    })());
    return;
  }
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request).then((r) => {
      const copia = r.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copia));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
