// Service worker : ce qui permet à l'appli de s'ouvrir sans connexion.
//
// Un service worker est un petit programme que le navigateur garde de côté
// et qui s'intercale entre l'appli et Internet : chaque requête passe par lui
// (événement « fetch »), et il peut répondre avec une copie gardée en cache.
//
// Ce fichier est un modèle : au moment du build, vite.config.js remplace
// __PRECACHE__ par la liste de tous les fichiers de l'appli (avec leurs noms
// « hachés », qui changent à chaque version) et __VERSION__ par un numéro
// unique. Il est servi à la racine du site sous le nom sw.js.
//
// Stratégies :
//   - fichiers de l'appli (code, styles, dictionnaire, quartiers) : copiés à
//     l'installation, puis servis depuis le cache (« cache d'abord ») ;
//   - page d'accueil : réseau d'abord (pour recevoir les mises à jour), cache
//     si l'on est hors ligne ;
//   - fond de carte (OpenFreeMap) : cache, puis mise à jour en arrière-plan.
//     Hors ligne, on voit les zones déjà consultées ;
//   - données IGN des plateaux : réseau d'abord, cache hors ligne. Les
//     quartiers déjà ouverts en ligne s'ouvrent ensuite sans connexion ;
//   - adresses (géocodage) : réseau seulement.

const VERSION = '__VERSION__';
const PRECACHE = `palais-app-${VERSION}`;
const TILES = 'palais-tiles';
// Le numéro change quand les demandes faites à l'IGN changent (wfs.js) : les
// anciennes réponses ne servent plus à rien, on les efface (voir « activate »).
const DATA = 'palais-data-2';
const MAX_TILES = 4000; // au-delà, on oublie les plus anciennes

/** @type {string[]} chemins relatifs au service worker */
const FILES = __PRECACHE__;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(PRECACHE)
      .then((cache) => cache.addAll(['./', ...FILES]))
      // La nouvelle version prend la main tout de suite, sans attendre que
      // tous les onglets de l'ancienne soient fermés.
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  // On efface les caches des versions précédentes de l'appli.
  const outdated = (k) => (k.startsWith('palais-app-') && k !== PRECACHE) || (k.startsWith('palais-data') && k !== DATA);
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter(outdated).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (request.mode === 'navigate') {
    // no-cache : on redemande toujours la page au serveur (GitHub Pages autorise
    // sinon le navigateur à resservir une copie vieille de 10 minutes).
    event.respondWith(networkFirst(request, PRECACHE, './', { cache: 'no-cache' }));
  } else if (url.origin === self.location.origin) {
    event.respondWith(cacheFirst(request, PRECACHE));
  } else if (url.hostname === 'tiles.openfreemap.org') {
    event.respondWith(staleWhileRevalidate(event, request, TILES));
  } else if (url.hostname === 'data.geopf.fr' && url.pathname.startsWith('/wfs')) {
    event.respondWith(networkFirst(request, DATA));
  }
  // Le reste (géocodage…) passe directement par le réseau.
});

// Une réponse peut porter l'en-tête « Vary », qui la réserve à des demandes
// semblables à la première. Nos fichiers sont les mêmes pour tout le monde : on
// l'ignore, sinon une copie bien présente pourrait ne pas être retrouvée.
const ANY = { ignoreVary: true };

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request, { ...ANY, ignoreSearch: true });
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) (await caches.open(cacheName)).put(request, response.clone());
  return response;
}

async function networkFirst(request, cacheName, fallbackUrl, options) {
  try {
    const response = await fetch(request, options);
    if (response.ok) (await caches.open(cacheName)).put(fallbackUrl ?? request, response.clone());
    return response;
  } catch (err) {
    const cached = await caches.match(fallbackUrl ?? request, ANY);
    if (cached) return cached;
    throw err;
  }
}

async function staleWhileRevalidate(event, request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, ANY);
  const update = fetch(request)
    .then(async (response) => {
      if (response.ok) {
        await cache.put(request, response.clone());
        trim(cache);
      }
      return response;
    })
    .catch(() => cached); // hors ligne : on garde la copie
  if (cached) {
    event.waitUntil(update); // la mise à jour continue en arrière-plan
    return cached;
  }
  return update;
}

let trimming = false;
async function trim(cache) {
  if (trimming) return;
  trimming = true;
  try {
    const keys = await cache.keys(); // dans l'ordre d'ajout : les plus anciennes d'abord
    for (const key of keys.slice(0, Math.max(0, keys.length - MAX_TILES))) await cache.delete(key);
  } finally {
    trimming = false;
  }
}
