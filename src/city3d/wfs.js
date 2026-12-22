// Accès générique au service WFS de la Géoplateforme IGN (BD TOPO).
//
// Le WFS (Web Feature Service) répond à des requêtes du type « les objets de
// la couche X dans tel rectangle », en GeoJSON. Le service est public, sans
// clé, et autorise les appels depuis n'importe quel site (en-tête CORS « * »).
// Licence des données : Licence Ouverte Etalab 2.0, avec mention « IGN – BD TOPO ».

const WFS_URL = 'https://data.geopf.fr/wfs/ows';
const PAGE_SIZE = 5000; // maximum accepté par le serveur pour une requête

function pageUrl(layer, bbox, properties, startIndex) {
  const params = new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: layer,
    OUTPUTFORMAT: 'application/json',
    SRSNAME: 'EPSG:4326', // coordonnées GPS (degrés)
    // Seulement les attributs utiles : la réponse est bien plus légère.
    PROPERTYNAME: ['cleabs', ...properties, 'geometrie'].join(','),
    // La pagination exige un ordre stable, sinon une page pourrait répéter ou
    // sauter des objets. On trie sur l'identifiant (cleabs).
    SORTBY: 'cleabs',
    COUNT: String(PAGE_SIZE),
    STARTINDEX: String(startIndex),
    // Piège classique : en WFS 2.0 et EPSG:4326, le rectangle s'écrit dans
    // l'ordre latitude, longitude, alors que GeoJSON range les coordonnées en
    // longitude, latitude.
    BBOX: `${bbox.minLat},${bbox.minLng},${bbox.maxLat},${bbox.maxLng},urn:ogc:def:crs:EPSG::4326`,
  });
  return `${WFS_URL}?${params}`;
}

// Ouvrir un plateau envoie une dizaine de requêtes d'un coup. Si l'IGN répond
// « trop de requêtes » (429) ou « momentanément indisponible » (503), on
// attend un peu et on redemande, de moins en moins vite.
const RETRY_DELAYS = [800, 2000, 4500]; // ms

async function fetchPage(url, signal) {
  for (let attempt = 0; ; attempt++) {
    let res = null;
    try {
      res = await fetch(url, { signal });
    } catch (err) {
      // Requête annulée, ou pas de connexion : inutile d'insister. Une coupure
      // passagère, en revanche, mérite un second essai.
      if (err.name === 'AbortError' || !navigator.onLine || attempt > 0) throw err;
    }
    if (res?.ok) return res.json();
    const busy = res === null || res.status === 429 || res.status === 503;
    if (!busy || attempt >= RETRY_DELAYS.length) throw new Error(`WFS IGN : HTTP ${res?.status}`);
    // Le décalage au hasard évite que toutes les requêtes reviennent au même instant.
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS[attempt] * (0.8 + Math.random() * 0.5)));
    signal?.throwIfAborted(); // quartier changé entre-temps : inutile d'insister
  }
}

/**
 * Tous les objets d'une couche dans un rectangle, page par page.
 *
 * @param {string} layer        ex. 'BDTOPO_V3:batiment'
 * @param {{ minLng, minLat, maxLng, maxLat }} bbox
 * @param {string[]} properties attributs à récupérer (en plus de la géométrie)
 * @param {{ signal?: AbortSignal, onProgress?: (loaded: number, total: number) => void }} options
 * @returns {Promise<object[]>} features GeoJSON
 */
export async function fetchLayer(layer, bbox, properties, { signal, onProgress } = {}) {
  // La première page indique aussi le nombre total (numberMatched).
  const first = await fetchPage(pageUrl(layer, bbox, properties, 0), signal);
  const total = first.numberMatched;
  let loaded = first.features.length;
  onProgress?.(loaded, total);

  // On lance les pages suivantes en parallèle : c'est plus rapide qu'une par une.
  const starts = [];
  for (let s = PAGE_SIZE; s < total; s += PAGE_SIZE) starts.push(s);
  const rest = await Promise.all(
    starts.map((s) =>
      fetchPage(pageUrl(layer, bbox, properties, s), signal).then((page) => {
        loaded += page.features.length;
        onProgress?.(loaded, total);
        return page;
      }),
    ),
  );
  return [first, ...rest].flatMap((page) => page.features);
}

/** Polygon ou MultiPolygon → liste de polygones ([contour, trou1, …]). */
export function toPolygons(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  return [];
}

/** Agrandit un rectangle (en degrés) d'environ `meters` de chaque côté. */
export function expandBBox(bbox, meters) {
  const dLat = meters / 111_320;
  const dLng = meters / (111_320 * Math.cos(((bbox.minLat + bbox.maxLat) / 2) * (Math.PI / 180)));
  return {
    minLng: bbox.minLng - dLng,
    maxLng: bbox.maxLng + dLng,
    minLat: bbox.minLat - dLat,
    maxLat: bbox.maxLat + dLat,
  };
}
