// Chargement des bâtiments d'un quartier depuis la BD TOPO de l'IGN.

import { pointInRing } from '../utils/geo.js';
import { fetchLayer, toPolygons } from './wfs.js';

const FLOOR_HEIGHT = 3;    // m, quand seul le nombre d'étages est connu
const DEFAULT_HEIGHT = 10; // m, quand on ne sait rien
const MIN_HEIGHT = 2.5;

// Natures BD TOPO mises en valeur dans la 3D : on reconnaît un quartier à ses
// églises et à ses monuments.
const LANDMARKS = new Set(['Eglise', 'Chapelle', 'Monument', 'Tour, donjon', 'Arc de triomphe', 'Château']);

/**
 * Charge les bâtiments d'un quartier.
 *
 * 1. On demande tous les bâtiments du rectangle englobant le quartier, page par page.
 * 2. On ne garde que ceux dont le centre tombe dans le polygone du quartier.
 *    Un bâtiment à cheval sur une limite n'appartient ainsi qu'à un seul quartier.
 *
 * @param {{ ring: Array<[number, number]>, bbox: object }} quarter
 * @param {{ signal?: AbortSignal, onProgress?: (loaded: number, total: number) => void }} options
 * @returns {Promise<Array<{
 *   height: number, floors: number | null, groundAltitude: number | null,
 *   landmark: boolean, polygons: number[][][][], anchor: [number, number],
 * }>>}
 */
export async function loadQuarterBuildings(quarter, { signal, onProgress } = {}) {
  const features = await fetchLayer(
    'BDTOPO_V3:batiment',
    quarter.bbox,
    ['hauteur', 'nombre_d_etages', 'nature', 'altitude_minimale_sol'],
    { signal, onProgress },
  );
  return features.map(toBuilding).filter((b) => b && pointInRing(b.anchor, quarter.ring));
}

/** Feature GeoJSON → bâtiment (ou null si inexploitable). */
function toBuilding(feature) {
  // Un bâtiment peut être formé de plusieurs polygones (MultiPolygon). Chaque
  // polygone = [contour extérieur, trou 1, trou 2…], les trous étant par exemple
  // des cours intérieures. Les coordonnées sont [lng, lat, altitude du toit].
  const polygons = toPolygons(feature.geometry);
  const outer = polygons[0]?.[0];
  if (!outer || outer.length < 4) return null;

  const p = feature.properties;
  return {
    height: estimateHeight(p),
    floors: p.nombre_d_etages > 0 ? p.nombre_d_etages : null,
    // Altitude du sol au pied du bâtiment (m, NGF). La BD TOPO met -1000 quand elle est inconnue.
    groundAltitude: p.altitude_minimale_sol > -100 ? p.altitude_minimale_sol : null,
    landmark: LANDMARKS.has(p.nature),
    polygons,
    anchor: centroid(outer),
  };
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
