// « Qu'y a-t-il à cet endroit ? », en un instant.
//
// Construire un plateau pose cette question des milliers de fois : ce point
// est-il sur le plateau ? y a-t-il un immeuble ici ? (il le faut par exemple
// pour planter chaque arbre). Parcourir à chaque fois tout le contour du
// quartier, ou ses 3000 immeubles, prendrait près d'une seconde. On range donc
// tout à l'avance dans une grille : pour répondre, il suffit de regarder dans
// la case où tombe le point.

import { toLocal } from './projection.js';
import { pointInRing } from '../utils/geo.js';

const CELL = 40; // m, côté d'une case
const cellOf = (v) => Math.floor(v / CELL);
const cellKey = (cx, cz) => cx * 100_000 + cz;

/**
 * « Ce point est-il à l'intérieur du contour ? »
 *
 * Une case que le contour ne traverse pas est entièrement dedans, ou
 * entièrement dehors : on ne fait alors le calcul qu'une fois pour la case.
 *
 * @param {Array<{ x: number, z: number }>} outline  en mètres
 * @returns {(x: number, z: number) => boolean}
 */
export function createInsideTest(outline) {
  const ring = outline.map((p) => [p.x, p.z]);
  // Cases proches du contour : on avance le long de chaque côté par pas de
  // 10 m, et on marque la case où l'on se trouve ainsi que ses voisines.
  const border = new Set();
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length];
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 10) || 1;
    for (let k = 0; k <= steps; k++) {
      const cx = cellOf(a.x + ((b.x - a.x) * k) / steps), cz = cellOf(a.z + ((b.z - a.z) * k) / steps);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) border.add(cellKey(cx + i, cz + j));
    }
  });
  const known = new Map(); // case → dedans ou dehors
  return (x, z) => {
    const key = cellKey(cellOf(x), cellOf(z));
    if (border.has(key)) return pointInRing([x, z], ring);
    if (!known.has(key)) known.set(key, pointInRing([x, z], ring));
    return known.get(key);
  };
}

/**
 * « Quel bâtiment y a-t-il ici ? » (cours intérieures comprises)
 *
 * @param {object[]} buildings  (buildingsLoader.js)
 * @returns {(x: number, z: number) => object | null}
 */
export function createBuildingFinder(buildings) {
  const cells = new Map(); // case → bâtiments dont le rectangle touche la case
  for (const building of buildings) {
    for (const polygon of building.polygons) {
      const ring = polygon[0].map(([lng, lat]) => {
        const { x, z } = toLocal(lng, lat);
        return [x, z];
      });
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [x, z] of ring) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      }
      for (let cx = cellOf(minX); cx <= cellOf(maxX); cx++) {
        for (let cz = cellOf(minZ); cz <= cellOf(maxZ); cz++) {
          const key = cellKey(cx, cz);
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push({ building, ring });
        }
      }
    }
  }
  return (x, z) => {
    const here = cells.get(cellKey(cellOf(x), cellOf(z)));
    return here?.find(({ ring }) => pointInRing([x, z], ring))?.building ?? null;
  };
}
