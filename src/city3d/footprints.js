// Empreintes au sol des bâtiments, pour répondre vite à une seule question :
// « le point (x, z) est-il à l'intérieur d'un bâtiment ? ».
// Elle sert à la marche, pour ne pas traverser les murs et pour atterrir dehors.
//
// Pour aller vite, chaque bâtiment garde son rectangle englobant. On ne fait le
// test précis du polygone que si le point tombe dans ce rectangle, ce qui
// élimine presque tous les bâtiments en quatre comparaisons.

import { toLocal } from './projection.js';
import { pointInRing } from '../utils/geo.js';

/**
 * @param {Array<{ polygons: number[][][][] }>} buildings  (lng/lat, voir buildingsLoader.js)
 * @returns {{ contains: (x: number, z: number) => boolean, indexAt: (x: number, z: number) => number }}
 */
export function buildFootprints(buildings) {
  const items = [];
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
      items.push({ minX, maxX, minZ, maxZ, rings });
    }
  }

  /** Numéro de l'empreinte qui contient le point, ou -1 s'il est dehors. */
  function indexAt(x, z) {
    for (let i = 0; i < items.length; i++) {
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
