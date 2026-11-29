// Chargement des bâtiments d'un quartier depuis la BD TOPO de l'IGN.
//
// La BD TOPO est diffusée par la Géoplateforme de l'IGN sous la norme WFS
// (Web Feature Service). On lui demande « les objets de la couche X dans tel
// rectangle », et elle répond en GeoJSON. Le service est public, sans clé,
// et autorise les appels depuis n'importe quel site web (en-tête CORS « * »).
// Licence des données : Licence Ouverte Etalab 2.0, avec mention « IGN – BD TOPO ».

import { pointInRing } from '../utils/geo.js';

const WFS_URL = 'https://data.geopf.fr/wfs/ows';
const LAYER = 'BDTOPO_V3:batiment';
const PAGE_SIZE = 5000; // maximum accepté par le serveur pour une requête

const FLOOR_HEIGHT = 3;    // m, quand seul le nombre d'étages est connu
const DEFAULT_HEIGHT = 10; // m, quand on ne sait rien
const MIN_HEIGHT = 2.5;

function pageUrl(bbox, startIndex) {
  const params = new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: LAYER,
    OUTPUTFORMAT: 'application/json',
    SRSNAME: 'EPSG:4326', // coordonnées GPS (degrés)
    // Seulement les attributs utiles : la réponse est bien plus légère.
    PROPERTYNAME: 'cleabs,hauteur,nombre_d_etages,geometrie',
    // La pagination exige un ordre stable, sinon une page pourrait répéter ou
    // sauter des bâtiments. On trie sur l'identifiant (cleabs).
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

async function fetchPage(url, signal) {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`WFS IGN : HTTP ${res.status}`);
  return res.json();
}

/**
 * Charge les bâtiments d'un quartier.
 *
 * 1. On demande tous les bâtiments du rectangle englobant le quartier, page par page.
 * 2. On ne garde que ceux dont le centre tombe dans le polygone du quartier.
 *    Un bâtiment à cheval sur une limite n'appartient ainsi qu'à un seul quartier.
 *
 * @param {{ ring: Array<[number, number]>, bbox: object }} quarter
 * @param {{ signal?: AbortSignal, onProgress?: (loaded: number, total: number) => void }} options
 * @returns {Promise<Array<{ height: number, polygons: number[][][][] }>>}
 */
export async function loadQuarterBuildings(quarter, { signal, onProgress } = {}) {
  // La première page indique aussi le nombre total (numberMatched).
  const first = await fetchPage(pageUrl(quarter.bbox, 0), signal);
  const total = first.numberMatched;
  let loaded = first.features.length;
  onProgress?.(loaded, total);

  // On lance les pages suivantes en parallèle : c'est plus rapide qu'une par une.
  const starts = [];
  for (let s = PAGE_SIZE; s < total; s += PAGE_SIZE) starts.push(s);
  const rest = await Promise.all(
    starts.map((s) =>
      fetchPage(pageUrl(quarter.bbox, s), signal).then((page) => {
        loaded += page.features.length;
        onProgress?.(loaded, total);
        return page;
      }),
    ),
  );

  return [first, ...rest]
    .flatMap((page) => page.features)
    .map(toBuilding)
    .filter((b) => b && pointInRing(b.anchor, quarter.ring));
}

/** Feature GeoJSON → { height, polygons, anchor } (ou null si inexploitable). */
function toBuilding(feature) {
  const geom = feature.geometry;
  if (!geom) return null;
  // Un bâtiment peut être formé de plusieurs polygones (MultiPolygon). Chaque
  // polygone = [contour extérieur, trou 1, trou 2…], les trous étant par exemple
  // des cours intérieures. Les coordonnées sont [lng, lat, altitude] ; on
  // ignore l'altitude, la 3D posant tout sur un sol plat.
  const polygons =
    geom.type === 'MultiPolygon' ? geom.coordinates :
    geom.type === 'Polygon' ? [geom.coordinates] : [];
  const outer = polygons[0]?.[0];
  if (!outer || outer.length < 4) return null;

  return { height: estimateHeight(feature.properties), polygons, anchor: centroid(outer) };
}

function estimateHeight({ hauteur, nombre_d_etages }) {
  if (hauteur > 0) return Math.max(hauteur, MIN_HEIGHT);
  if (nombre_d_etages > 0) return nombre_d_etages * FLOOR_HEIGHT;
  return DEFAULT_HEIGHT;
}

/** Moyenne des sommets : suffisant pour décider à quel quartier appartient un bâtiment. */
function centroid(ring) {
  const n = ring.length - 1; // le dernier point répète le premier
  let lng = 0, lat = 0;
  for (let i = 0; i < n; i++) {
    lng += ring[i][0];
    lat += ring[i][1];
  }
  return [lng / n, lat / n];
}
