// Qui touche qui ? À Paris, les immeubles sont collés les uns aux autres : près
// de la moitié des murs sont mitoyens. Le savoir change tout :
//   - un mur caché par le voisin n'est pas dessiné (un quart du total) ;
//   - un mur qui dépasse au-dessus d'un voisin plus bas est un pignon aveugle :
//     pas de fenêtres dessus ;
//   - les toits de deux voisins se rejoignent, au lieu de former deux bosses.
//
// Chercher les voisins en comparant chaque bâtiment à tous les autres ferait
// des millions de tests. On range donc tout dans une grille : pour savoir ce
// qu'il y a en un point, on ne regarde que sa case.

const CELL = 24;          // m, côté d'une case de la grille des bâtiments
const CORNER_CELL = 12;   // m, côté d'une case de la grille des coins
const PROBE = 0.5;        // m : on regarde ce qu'il y a à cette distance derrière le mur
const SNAP = 0.35;        // m : un coin voisin à moins de cette distance est « sur » le mur
const MIN_PIECE = 0.8;    // m : on ne découpe pas de morceau de mur plus court

// Une case (i, j) → un seul nombre, plus rapide à chercher qu'un texte « i,j ».
const cellKey = (x, y, size) => Math.floor(x / size) * 100_000 + Math.floor(y / size);

/**
 * @param {Array<{ rings: Array<Array<{x: number, y: number}>>, height: number }>} footprints
 *   emprises au sol : anneaux [contour, cours…], l'intérieur à gauche (voir roofs.js)
 */
export function createNeighbourIndex(footprints) {
  const cells = new Map();   // case → emprises qui la touchent
  const corners = new Map(); // case → coins { x, y, footprint }
  const put = (map, key, value) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };

  for (const footprint of footprints) {
    const box = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
    for (const p of footprint.rings[0]) {
      box.minX = Math.min(box.minX, p.x); box.maxX = Math.max(box.maxX, p.x);
      box.minY = Math.min(box.minY, p.y); box.maxY = Math.max(box.maxY, p.y);
    }
    footprint.box = box;
    for (let x = Math.floor(box.minX / CELL); x <= Math.floor(box.maxX / CELL); x++) {
      for (let y = Math.floor(box.minY / CELL); y <= Math.floor(box.maxY / CELL); y++) {
        put(cells, x * 100_000 + y, footprint);
      }
    }
    for (const ring of footprint.rings) {
      for (const p of ring) put(corners, cellKey(p.x, p.y, CORNER_CELL), { x: p.x, y: p.y, footprint });
    }
  }

  /** Le plus haut des autres bâtiments qui couvrent ce point, ou null. */
  function at(x, y, self) {
    let best = null;
    for (const f of cells.get(cellKey(x, y, CELL)) ?? []) {
      if (f === self || (best && f.height <= best.height)) continue;
      const b = f.box;
      if (x < b.minX || x > b.maxX || y < b.minY || y > b.maxY) continue;
      if (contains(f.rings, x, y)) best = f;
    }
    return best;
  }

  /**
   * Découpe les côtés d'un anneau aux coins des voisins. Un long mur peut
   * être mitoyen d'un bout et libre de l'autre : il faut le couper en deux.
   */
  function splitRing(ring, self) {
    const out = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      out.push(a);
      const dx = b.x - a.x, dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      if (length < 2 * MIN_PIECE) continue;
      const cuts = [];
      const x0 = Math.floor((Math.min(a.x, b.x) - SNAP) / CORNER_CELL), x1 = Math.floor((Math.max(a.x, b.x) + SNAP) / CORNER_CELL);
      const y0 = Math.floor((Math.min(a.y, b.y) - SNAP) / CORNER_CELL), y1 = Math.floor((Math.max(a.y, b.y) + SNAP) / CORNER_CELL);
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) {
          for (const c of corners.get(cx * 100_000 + cy) ?? []) {
            if (c.footprint === self) continue;
            const along = ((c.x - a.x) * dx + (c.y - a.y) * dy) / length;
            if (along < MIN_PIECE || along > length - MIN_PIECE) continue;
            const away = Math.abs((c.x - a.x) * dy - (c.y - a.y) * dx) / length;
            if (away < SNAP) cuts.push(along);
          }
        }
      }
      cuts.sort((s, t) => s - t);
      let last = 0;
      for (const along of cuts) {
        if (along - last < MIN_PIECE) continue;
        out.push({ x: a.x + (dx * along) / length, y: a.y + (dy * along) / length });
        last = along;
      }
    }
    return out;
  }

  /** Le voisin collé derrière le mur qui va de a à b (l'intérieur est à gauche), ou null. */
  function behind(a, b, self) {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 1e-6) return null;
    // La droite du mur, c'est l'extérieur.
    const nx = (b.y - a.y) / length, ny = -(b.x - a.x) / length;
    return at((a.x + b.x) / 2 + nx * PROBE, (a.y + b.y) / 2 + ny * PROBE, self);
  }

  return { at, splitRing, behind };
}

/** Le point est-il dans le bâtiment ? (dans le contour, mais pas dans une cour) */
export function contains(rings, x, y) {
  if (!inRing(rings[0], x, y)) return false;
  for (let i = 1; i < rings.length; i++) if (inRing(rings[i], x, y)) return false;
  return true;
}

function inRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
