// « Peut-on marcher ici ? », pour ce qui n'est pas un bâtiment : on ne marche
// pas sur la Seine, sauf sur les ponts, qui sont des routes.
//
// Tester à chaque pas si un point est dans le polygone de la Seine, qui a des
// milliers de sommets, coûterait cher. On « pixellise » donc une fois pour
// toutes l'eau et les routes dans une grille, comme une image en noir et blanc
// de 2 m par pixel. Ensuite, chaque question coûte une simple lecture de case.

import { toLocal } from './projection.js';

const CELL = 2; // m, côté d'une case
const WATER = 1;
const ROAD = 2;

/**
 * @param {{ roads: object[], water: Array<{ polygon: number[][][] }> }} context  (contextLoader.js)
 * @param {{ minLng, minLat, maxLng, maxLat }} bbox  zone couverte
 * @returns {{ blocked: (x: number, z: number) => boolean }}
 */
export function buildWalkMask(context, bbox) {
  const nw = toLocal(bbox.minLng, bbox.maxLat);
  const se = toLocal(bbox.maxLng, bbox.minLat);
  const x0 = nw.x, z0 = nw.z;
  const cols = Math.ceil((se.x - x0) / CELL);
  const rows = Math.ceil((se.z - z0) / CELL);
  const grid = new Uint8Array(cols * rows); // une case = un octet : 0, WATER ou ROAD

  for (const { polygon } of context.water) fillPolygon(polygon, WATER);
  for (const road of context.roads) {
    const pts = road.coords.map(([lng, lat]) => toLocal(lng, lat));
    for (let i = 0; i < pts.length - 1; i++) fillSegment(pts[i], pts[i + 1], road.width / 2 + 1);
  }

  /**
   * Remplissage par balayage (« scanline ») : pour chaque rangée de cases, on
   * calcule où elle croise les bords du polygone, puis on remplit entre les
   * croisements deux à deux (règle pair-impair, qui gère aussi les îles).
   */
  function fillPolygon(polygon, value) {
    const rings = polygon.map((ring) => ring.map(([lng, lat]) => toLocal(lng, lat)));
    for (let row = 0; row < rows; row++) {
      const z = z0 + (row + 0.5) * CELL;
      const crossings = [];
      for (const ring of rings) {
        for (let i = 0, n = ring.length; i < n - 1; i++) {
          const a = ring[i], b = ring[i + 1];
          if ((a.z > z) !== (b.z > z)) crossings.push(a.x + ((z - a.z) / (b.z - a.z)) * (b.x - a.x));
        }
      }
      crossings.sort((p, q) => p - q);
      for (let k = 0; k + 1 < crossings.length; k += 2) {
        const c1 = Math.max(0, Math.ceil((crossings[k] - x0) / CELL - 0.5));
        const c2 = Math.min(cols - 1, Math.floor((crossings[k + 1] - x0) / CELL - 0.5));
        for (let c = c1; c <= c2; c++) grid[row * cols + c] = value;
      }
    }
  }

  /** Marque les cases à moins de `r` mètres du segment [a, b]. */
  function fillSegment(a, b, r) {
    const cMin = Math.max(0, Math.floor((Math.min(a.x, b.x) - r - x0) / CELL));
    const cMax = Math.min(cols - 1, Math.floor((Math.max(a.x, b.x) + r - x0) / CELL));
    const rMin = Math.max(0, Math.floor((Math.min(a.z, b.z) - r - z0) / CELL));
    const rMax = Math.min(rows - 1, Math.floor((Math.max(a.z, b.z) + r - z0) / CELL));
    const dx = b.x - a.x, dz = b.z - a.z;
    const len2 = dx * dx + dz * dz || 1;
    for (let row = rMin; row <= rMax; row++) {
      const z = z0 + (row + 0.5) * CELL;
      for (let c = cMin; c <= cMax; c++) {
        const x = x0 + (c + 0.5) * CELL;
        // Distance du centre de la case au segment (projection bornée)
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2));
        if (Math.hypot(x - (a.x + t * dx), z - (a.z + t * dz)) <= r) grid[row * cols + c] = ROAD;
      }
    }
  }

  return {
    blocked(x, z) {
      const c = Math.floor((x - x0) / CELL);
      const row = Math.floor((z - z0) / CELL);
      if (c < 0 || row < 0 || c >= cols || row >= rows) return false;
      return grid[row * cols + c] === WATER;
    },
  };
}
