// Empreintes au sol des bâtiments, pour répondre vite à une seule question :
// « le point (x, z) est-il à l'intérieur d'un bâtiment ? ».
// Elle sert à la marche, pour ne pas traverser les murs et pour atterrir dehors.
//
// Pour aller vite, deux filtres avant le test précis du polygone :
//   1. une grille de cases de 50 m : chaque case connaît les bâtiments qui la
//      touchent. On ne regarde donc que la dizaine de bâtiments de la case du
//      point, au lieu des milliers du quartier (c'est un « index spatial ») ;
//   2. le rectangle englobant de chaque bâtiment : quatre comparaisons.

import { toLocal } from './projection.js';
import { pointInRing } from '../utils/geo.js';

/**
 * @param {Array<{ polygons: number[][][][] }>} buildings  (lng/lat, voir buildingsLoader.js)
 * @returns {{ contains: (x: number, z: number) => boolean, indexAt: (x: number, z: number) => number }}
 */
const CELL = 50; // m

export function buildFootprints(buildings) {
  const items = [];
  const grid = new Map(); // « colonne,rangée » → numéros des bâtiments qui touchent la case
  const cellKey = (cx, cz) => `${cx},${cz}`;
  for (const building of buildings) {
    for (const polygon of building.polygons) {
      // Contour extérieur et trous (cours intérieures), tous en mètres [x, z]
      const rings = polygon.map((ring) => ring.map(([lng, lat]) => {
        const { x, z } = toLocal(lng, lat);
        return [x, z];
      }));
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [x, z] of rings[0]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      const index = items.push({ minX, maxX, minZ, maxZ, rings }) - 1;
      for (let cx = Math.floor(minX / CELL); cx <= Math.floor(maxX / CELL); cx++) {
        for (let cz = Math.floor(minZ / CELL); cz <= Math.floor(maxZ / CELL); cz++) {
          const key = cellKey(cx, cz);
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(index);
        }
      }
    }
  }

  /** Numéro de l'empreinte qui contient le point, ou -1 s'il est dehors. */
  function indexAt(x, z) {
    const candidates = grid.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!candidates) return -1;
    for (const i of candidates) {
      const item = items[i];
      if (x < item.minX || x > item.maxX || z < item.minZ || z > item.maxZ) continue;
      // Règle « pair-impair » : dans le contour mais aussi dans un trou, on est
      // dans une cour, donc dehors. Il suffit de compter les anneaux qui contiennent le point.
      let inside = false;
      for (const ring of item.rings) if (pointInRing([x, z], ring)) inside = !inside;
      if (inside) return i;
    }
    return -1;
  }

  return { indexAt, contains: (x, z) => indexAt(x, z) !== -1 };
}
