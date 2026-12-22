// Fabrication de la géométrie 3D des bâtiments.
//
// Pour chaque morceau de ville (« tuile »), on produit :
//   - `faces`   : les murs et les toits. Chaque sommet porte une couleur et un
//                 attribut « facade », qui permet au GPU de peindre les fenêtres
//                 sans ajouter un seul sommet (voir facadeMaterial.js) ;
//   - `edges`   : les arêtes, un trait fin qui sépare les immeubles ;
//   - `details` : les cheminées, dessinées seulement de près.
//
// Pourquoi fusionner les bâtiments ? Chaque objet three.js coûte un « draw
// call », un ordre envoyé au GPU. 5000 bâtiments séparés, c'est 5000 ordres par
// image et l'affichage rame.
//
// Pourquoi alors des tuiles de 400 m, plutôt qu'une seule géométrie pour tout
// le quartier ? Pour que three.js puisse sauter ce qui est hors de l'écran
// (« frustum culling » : il ne dessine pas un objet situé hors du champ de la
// caméra), et pour pouvoir masquer les détails des tuiles lointaines. C'est un
// compromis : quelques dizaines d'ordres, mais beaucoup moins de travail par ordre.

import { BufferGeometry, Float32BufferAttribute, ShapeUtils, Vector2 } from 'three';
import { toLocal } from './projection.js';
import { DETAILS, LINES, MANSARD_DARKER, WALLS } from './palette.js';
import { FACADE, styleOf } from './buildingStyle.js';
import { contains, createNeighbourIndex } from './neighbours.js';
import { largestInset, ringArea, simplifyRing } from './roofs.js';

// On ne trace une arête verticale qu'aux vrais coins (virage de plus de 20°).
// Sur un bâtiment courbe, décrit par des dizaines de petits segments, on évite
// ainsi une forêt de traits verticaux.
const COS_CORNER = Math.cos((20 * Math.PI) / 180);

// Côté d'une tuile (m). Plus petites : on saute plus de choses hors champ, mais
// chaque tuile coûte un draw call. 400 m est un bon compromis pour Paris.
const TILE_SIZE = 400;

/** Clé de la tuile (de côté `size`) qui contient le point (x, z). */
export const tileKey = (x, z, size = TILE_SIZE) => `${Math.floor(x / size)},${Math.floor(z / size)}`;

const FLOOR_HEIGHT = 3.1;   // m, hauteur d'étage courante
const SHOP_HEIGHT = 4.2;    // m, rez-de-chaussée d'un immeuble avec boutiques
const BAY_WIDTH = 2.9;      // m, largeur d'une travée (une fenêtre)
const CHURCH_BAY = 6;       // m, sur une église : de hautes baies espacées
const MIN_WINDOW_WALL = 1.7; // m : pas de fenêtre sur un mur plus étroit
const ANNEX = 6.5;          // m : au-dessus d'une annexe basse, le mur garde ses fenêtres
const TOWER = 34;           // m : au-delà, c'est une tour
const FOOT_DARKENING = 0.86; // le pied des murs est un peu plus sombre
const SECOND_BACK = 7;      // m, recul maximal du haut des combles (« terrasson »)
const SECOND_SLOPE = 0.24;  // et sa pente

/** Un morceau de ville en construction : de simples listes de nombres. */
export function createTile() {
  return {
    faces: [], faceColors: [], facade: [],
    edges: [], edgeColors: [],
    details: [], detailColors: [],
  };
}

/**
 * @param {import('./buildingsLoader.js').Building[]} buildings
 * @returns {{ tiles: Map<string, ReturnType<createTile>>, parts: Map<object, object> }}
 *   parts : pour chaque bâtiment, où il se trouve dans la géométrie. Sert à le
 *   repeindre quand on y pose un lieu (placeBuildings.js).
 */
export function buildCityGeometry(buildings) {
  const tiles = new Map();
  const parts = new Map();

  // 1. Les emprises au sol, en mètres, toutes parcourues dans le même sens.
  const footprints = [];
  for (const building of buildings) {
    for (const polygon of building.polygons) {
      const rings = orientedRings(polygon);
      if (rings) footprints.push({ building, rings, height: building.height, index: footprints.length });
    }
  }

  // 2. Qui touche qui ?
  const index = createNeighbourIndex(footprints);

  // 3. Les murs et les toits.
  for (const footprint of footprints) {
    const { building } = footprint;
    const { x, z } = toLocal(building.anchor[0], building.anchor[1]);
    const key = tileKey(x, z); // un bâtiment va entier dans la tuile qui contient son centre
    if (!tiles.has(key)) tiles.set(key, createTile());
    const out = tiles.get(key);
    const from = out.faces.length / 3;
    const roofFrom = addBuilding(footprint, index, out);
    const part = parts.get(building) ?? { tile: key, ranges: [], top: building.height };
    part.ranges.push({ from, roofFrom, to: out.faces.length / 3 });
    part.top = Math.max(part.top, footprint.top);
    parts.set(building, part);
  }
  return { tiles, parts };
}

/** Listes de nombres → géométries three.js. */
export function finishTile(out) {
  return {
    faces: faceGeometry(out.faces, out.faceColors, out.facade),
    edges: toGeometry(out.edges, out.edgeColors),
    details: out.details.length > 0 ? toGeometry(out.details, out.detailColors) : null,
  };
}

/** @returns {number} le numéro du premier sommet du toit (les murs sont avant) */
function addBuilding(footprint, index, out) {
  const { building } = footprint;
  const h = building.height;

  // On coupe les murs aux coins des voisins, puis on regarde ce qu'il y a derrière.
  const rings = footprint.rings.map((ring) => index.splitRing(ring, footprint));
  const behind = rings.map((ring) => ring.map((a, i) => index.behind(a, ring[(i + 1) % ring.length], footprint)));
  const style = styleOf(building.year ? building : { ...building, year: yearNextDoor(rings, behind) });

  rings.forEach((ring, r) => {
    ring.forEach((a, i) => {
      addWall(a, ring[(i + 1) % ring.length], behind[r][i], building, style, out);
      const previous = (i - 1 + ring.length) % ring.length;
      // Arête verticale aux vrais coins, sauf si le mur est caché des deux côtés
      if (isCorner(ring[previous], a, ring[(i + 1) % ring.length])) {
        const hidden = Math.min(behind[r][i]?.height ?? 0, behind[r][previous]?.height ?? 0);
        if (hidden < h - 1) pushEdge(out, lineColor(building), a.x, hidden, a.y, a.x, h, a.y);
      }
    });
  });

  const roofFrom = out.faces.length / 3;
  footprint.top = h + addRoof(rings, behind, footprint, style, out);
  return roofFrom;
}

/** Époque inconnue ? On suppose celle du voisin avec qui on partage le plus de mur. */
function yearNextDoor(rings, behind) {
  const shared = new Map(); // année → mètres de mur commun
  rings.forEach((ring, r) => ring.forEach((a, i) => {
    const year = behind[r][i]?.building.year;
    if (!year) return;
    const b = ring[(i + 1) % ring.length];
    shared.set(year, (shared.get(year) ?? 0) + Math.hypot(b.x - a.x, b.y - a.y));
  }));
  let best = null;
  for (const [year, length] of shared) if (length > (shared.get(best) ?? 0)) best = year;
  return best;
}

// --- Murs ---------------------------------------------------------------------

function addWall(a, b, neighbour, building, style, out) {
  const h = building.height;
  const y0 = neighbour ? neighbour.height : 0;
  if (y0 >= h - 0.3) return; // entièrement caché par le voisin

  const length = Math.hypot(b.x - a.x, b.y - a.y);
  // Au-dessus d'un voisin plus bas, c'est un pignon : un mur aveugle. Sauf pour
  // une tour, qui a des fenêtres sur ses quatre côtés.
  const blind = neighbour !== null && y0 > ANNEX && h < TOWER;
  let kind = style.facade;
  if (blind || length < MIN_WINDOW_WALL) kind = FACADE.none;

  const color = blind ? blindWall(building) : style.wall;
  const foot = y0 === 0 ? color.clone().multiplyScalar(FOOT_DARKENING) : color;

  const bays = Math.max(1, Math.round(length / (kind === FACADE.church ? CHURCH_BAY : BAY_WIDTH)));
  const ground = kind === FACADE.parisian || kind === FACADE.old ? SHOP_HEIGHT : FLOOR_HEIGHT;
  const floors = Math.max(1, Math.round((h - ground) / FLOOR_HEIGHT));
  const floorHeight = Math.max(0.5, (h - ground) / floors);
  const code = facadeCode(kind, h);

  // Un mur est un rectangle, donc deux triangles. L'ordre des sommets compte :
  // three.js ne dessine que la face dont les sommets tournent dans le sens
  // inverse des aiguilles d'une montre. Ici, celle qui regarde dehors.
  pushVertex(out, b.x, y0, b.y, foot, bays, y0, floorHeight, code);
  pushVertex(out, a.x, y0, a.y, foot, 0, y0, floorHeight, code);
  pushVertex(out, a.x, h, a.y, color, 0, h, floorHeight, code);
  pushVertex(out, b.x, y0, b.y, foot, bays, y0, floorHeight, code);
  pushVertex(out, a.x, h, a.y, color, 0, h, floorHeight, code);
  pushVertex(out, b.x, h, b.y, color, bays, h, floorHeight, code);

  pushEdge(out, lineColor(building), a.x, h, a.y, b.x, h, b.y); // corniche
}

/** Enduit clair des murs aveugles. */
const blindWall = (building) => WALLS.plaster[Math.floor(building.seed * 97) % WALLS.plaster.length];

/**
 * Le motif de façade et la hauteur du mur, rangés dans un seul nombre
 * (motif × 1000 + hauteur) : c'est une valeur de moins à envoyer au GPU.
 */
const facadeCode = (kind, h) => kind * 1000 + h;

// --- Toits --------------------------------------------------------------------

/** Dessine le toit et renvoie sa hauteur au-dessus des murs. */
function addRoof(rings, behind, footprint, style, out) {
  const { building } = footprint;
  const { roof } = style;
  const h = building.height;

  if (roof.shape === 'cone') return addCone(rings[0], h, roof, out);

  if (roof.shape !== 'flat') {
    // Sur un mur mitoyen, le toit ne recule pas : il continue chez le voisin
    // ou, si celui-ci est plus bas, se termine par un pignon vertical.
    const joined = behind.map((list) => list.map((n) => n !== null && n.height > ANNEX));
    // Un grand bâtiment très découpé peut mettre l'algorithme en échec : on
    // réessaie alors avec un contour de plus en plus simple.
    for (const tolerance of building.area > 60 ? [0, 1, 2.4] : [0]) {
      const base = tolerance === 0 ? { rings, joined } : simplified(rings, joined, tolerance);
      const rise = base && addPitchedRoof(base.rings, base.joined, footprint, style, out);
      if (!rise) continue;
      // Le contour simplifié ne suit plus exactement les murs : une surface au
      // niveau de la corniche bouche les trous.
      if (tolerance > 0) addCap(rings, h, roof.color, out);
      if (roof.shape === 'mansard') addChimneys(rings, behind, footprint, h + roof.rise, out);
      return rise;
    }
  }

  // Toit plat : terrasse, ou forme trop compliquée pour y poser un comble.
  addCap(rings, h, roof.color, out);
  if (roof.shape === 'flat' && building.area > 140 && h > 9) addRooftopBox(rings, h, building, out);
  return 0;
}

/** Toit en pente. Renvoie sa hauteur, ou 0 si la forme du bâtiment ne le permet pas. */
function addPitchedRoof(rings, joined, { building }, { roof }, out) {
  const h = building.height;
  const gable = blindWall(building);
  const distances = (d) => joined.map((list) => list.map((j) => (j ? 0 : d)));

  if (roof.shape === 'hip') {
    const slope = largestInset(rings, distances(roof.back), 4);
    if (!slope) return 0;
    const rise = roof.back * slope.scale * roof.slope;
    addSlopes(rings, joined, slope, h, h + rise, roof.color, null, gable, building, out);
    addCap(slope.tops, h + rise, roof.color, out);
    return rise;
  }

  const lower = largestInset(rings, distances(roof.back));
  if (!lower) return 0;
  // Sur une aile très étroite, le comble est aussi moins haut.
  const rise = roof.rise * (lower.scale < 0.5 ? 0.6 : 1);
  const dark = roof.color.clone().multiplyScalar(MANSARD_DARKER);
  addSlopes(rings, joined, lower, h, h + rise, dark, FACADE.dormers, gable, building, out);

  // Deuxième pente, plus douce, jusqu'au faîtage. Chaque côté du nouveau
  // contour garde le recul du côté d'où il vient.
  const next = nextRings(rings, lower.inset, joined);
  const upper = next && largestInset(next.rings, next.joined.map((list) => list.map((j) => (j ? 0 : SECOND_BACK))), 4);
  if (upper) {
    const more = SECOND_BACK * upper.scale * SECOND_SLOPE;
    addSlopes(next.rings, next.joined, upper, h + rise, h + rise + more, roof.color, null, gable, building, out);
    addCap(upper.tops, h + rise + more, roof.color, out);
    return rise + more;
  }
  addCap(lower.tops, h + rise, roof.color, out);
  return rise;
}

/** Contours simplifiés (voir simplifyRing), ou null s'il n'en reste rien. */
function simplified(rings, joined, tolerance) {
  const out = { rings: [], joined: [] };
  for (let r = 0; r < rings.length; r++) {
    // Une courette de quelques mètres disparaît sous le toit simplifié.
    if (r > 0 && Math.abs(ringArea(rings[r])) < tolerance * 14) continue;
    const simple = simplifyRing(rings[r], joined[r], tolerance);
    if (!simple) {
      if (r === 0) return null;
      continue;
    }
    out.rings.push(simple.ring);
    out.joined.push(simple.joined);
  }
  return out;
}

/** Les pentes entre deux contours successifs (et les pignons, sur les murs mitoyens). */
function addSlopes(rings, joined, { inset }, y0, y1, slopeColor, slopePattern, gableColor, building, out) {
  const line = lineColor(building);
  rings.forEach((ring, r) => {
    const { start, end } = inset[r];
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      const c = end[i], d = start[i];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      // Un côté mitoyen monte tout droit : c'est un pignon. Mais s'il a disparu
      // en route (un petit décrochement), la surface est couchée : c'est du toit.
      const away = (p) => Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / length;
      const gable = joined[r][i] && away(c) < 0.05 && away(d) < 0.05;
      const color = gable ? gableColor : slopeColor;
      const code = slopePattern && !joined[r][i] && length > 2.4 ? facadeCode(slopePattern, 1) : 0;
      const bays = Math.max(1, Math.round(length / BAY_WIDTH));
      // Coordonnées de façade : u = numéro de lucarne, v = 0 en bas de la pente, 1 en haut
      pushVertex(out, b.x, y0, b.y, color, bays, 0, 1, code);
      pushVertex(out, a.x, y0, a.y, color, 0, 0, 1, code);
      pushVertex(out, d.x, y1, d.y, color, 0, 1, 1, code);
      if ((c.x - d.x) ** 2 + (c.y - d.y) ** 2 > 1e-4) {
        pushVertex(out, b.x, y0, b.y, color, bays, 0, 1, code);
        pushVertex(out, d.x, y1, d.y, color, 0, 1, 1, code);
        pushVertex(out, c.x, y1, c.y, color, bays, 1, 1, code);
        pushEdge(out, line, d.x, y1, d.y, c.x, y1, c.y);
      }
      // Marche entre un côté mitoyen et un côté libre : un petit triangle ferme le trou.
      const e = start[(i + 1) % ring.length];
      if ((c.x - e.x) ** 2 + (c.y - e.y) ** 2 > 1e-4) {
        for (const [p, y] of [[b, y0], [c, y1], [e, y1], [b, y0], [e, y1], [c, y1]]) pushVertex(out, p.x, y, p.y, color);
      }
    });
  });
}

/** Le contour obtenu après un premier recul, prêt pour un second. */
function nextRings(rings, inset, joined) {
  const next = { rings: [], joined: [] };
  for (let r = 0; r < rings.length; r++) {
    const { start, end } = inset[r];
    const ring = [];
    const flags = [];
    for (let i = 0; i < start.length; i++) {
      const a = start[i], b = end[i];
      if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 > 1e-3) {
        ring.push(a);
        flags.push(joined[r][i]);
      }
      // Une marche ajoute un petit côté : il ne recule pas.
      const c = start[(i + 1) % start.length];
      if ((b.x - c.x) ** 2 + (b.y - c.y) ** 2 > 1e-3) {
        ring.push(b);
        flags.push(true);
      }
    }
    if (ring.length < 3) return null;
    next.rings.push(ring);
    next.joined.push(flags);
  }
  return next;
}

/** Une surface horizontale : le polygone (cours comprises) découpé en triangles. */
function addCap(rings, y, color, out) {
  // three.js fournit l'algorithme de découpe (« earcut ») dans ShapeUtils.
  const points = rings.flat();
  const vectors = rings.map((ring) => ring.map((p) => new Vector2(p.x, p.y)));
  for (const [i, j, k] of ShapeUtils.triangulateShape(vectors[0], vectors.slice(1))) {
    const a = points[i], b = points[j], c = points[k];
    // On veut toutes les faces tournées vers le ciel.
    const up = (b.y - a.y) * (c.x - a.x) - (b.x - a.x) * (c.y - a.y) > 0;
    for (const p of up ? [a, b, c] : [a, c, b]) pushVertex(out, p.x, y, p.y, color);
  }
}

/** Toit conique ou pyramidal : tous les côtés montent vers le centre (tours, donjons). */
function addCone(ring, h, roof, out) {
  const n = ring.length;
  const cx = ring.reduce((s, p) => s + p.x, 0) / n;
  const cy = ring.reduce((s, p) => s + p.y, 0) / n;
  const radius = Math.sqrt(Math.abs(ringArea(ring)) / Math.PI);
  const rise = Math.min(14, radius * roof.slope);
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % n];
    for (const [p, y] of [[b, h], [a, h], [{ x: cx, y: cy }, h + rise]]) pushVertex(out, p.x, y, p.y, roof.color);
  });
  return rise;
}

// --- Détails : cheminées, édicules ---------------------------------------------

/**
 * Souches de cheminées : à Paris, elles s'alignent au-dessus des murs
 * mitoyens, avec leurs rangées de pots en terre cuite.
 */
function addChimneys(rings, behind, footprint, roofTop, out) {
  const { seed } = footprint.building;
  rings[0].forEach((a, i) => {
    const neighbour = behind[0][i];
    // Le mur est commun à deux immeubles : un seul des deux porte la cheminée.
    if (!neighbour || neighbour.index < footprint.index || neighbour.height < 9) return;
    const b = rings[0][(i + 1) % rings[0].length];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 5) return;
    const ux = (b.x - a.x) / length, uy = (b.y - a.y) / length;
    const top = Math.max(roofTop, neighbour.height + 3) + 1.7;
    const spots = length > 13 ? [0.32, 0.7] : [0.42 + 0.2 * seed];
    spots.forEach((t, k) => {
      const size = Math.min(3.4, length * 0.3) * (0.75 + 0.25 * ((seed * (7 + k)) % 1));
      const x = a.x + ux * length * t, y = a.y + uy * length * t;
      addBox(out, x, y, ux, uy, size, 0.75, roofTop - 1.5, top, DETAILS.chimney);
      addBox(out, x, y, ux, uy, size * 0.86, 0.34, top, top + 0.65, DETAILS.chimneyPots);
    });
  });
}

/** Local technique (ascenseur, ventilation) sur un toit-terrasse. */
function addRooftopBox(rings, h, building, out) {
  const c = rings[0].reduce((s, p) => ({ x: s.x + p.x / rings[0].length, y: s.y + p.y / rings[0].length }), { x: 0, y: 0 });
  if (!contains(rings, c.x, c.y)) return;
  const a = rings[0][0], b = rings[0][1];
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const size = Math.min(7, Math.sqrt(building.area) * 0.24);
  addBox(out, c.x, c.y, (b.x - a.x) / length, (b.y - a.y) / length, size, size * 0.7, h, h + 2.6, DETAILS.rooftopBox);
}

/** Une boîte sans fond, orientée selon (ux, uy), dans la couche des détails. */
function addBox(out, x, y, ux, uy, length, width, y0, y1, color) {
  const lx = (ux * length) / 2, ly = (uy * length) / 2;
  const wx = (-uy * width) / 2, wy = (ux * width) / 2;
  // Les quatre coins, dans l'ordre qui tourne les faces vers l'extérieur
  const c = [
    [x - lx - wx, y - ly - wy], [x - lx + wx, y - ly + wy],
    [x + lx + wx, y + ly + wy], [x + lx - wx, y + ly - wy],
  ];
  const push = (p, h) => {
    out.details.push(p[0], h, p[1]);
    out.detailColors.push(color.r, color.g, color.b);
  };
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) % 4];
    push(a, y0); push(b, y0); push(b, y1);
    push(a, y0); push(b, y1); push(a, y1);
  }
  push(c[0], y1); push(c[1], y1); push(c[2], y1);
  push(c[0], y1); push(c[2], y1); push(c[3], y1);
}

// --- Utilitaires -----------------------------------------------------------------

const lineColor = (building) => (building.landmark ? LINES.landmark : LINES.building);

/** Un sommet de face : position, couleur, et (facultatif) ses coordonnées de façade. */
export function pushVertex(out, x, y, z, color, u = 0, v = 0, floorHeight = 0, code = 0) {
  out.faces.push(x, y, z);
  out.faceColors.push(color.r, color.g, color.b);
  out.facade.push(u, v, floorHeight, code);
}

export function pushEdge(out, color, x1, y1, z1, x2, y2, z2) {
  out.edges.push(x1, y1, z1, x2, y2, z2);
  out.edgeColors.push(color.r, color.g, color.b, color.r, color.g, color.b);
}

/**
 * Polygone GeoJSON → anneaux en mètres, l'intérieur du bâtiment à gauche :
 * le contour tourne dans un sens, les cours dans l'autre.
 */
function orientedRings(polygon) {
  const rings = [];
  polygon.forEach((lngLat, i) => {
    const ring = projectRing(lngLat).map((p) => ({ x: p.x, y: p.y }));
    if (ring.length < 3) return;
    const area = ringArea(ring);
    if (i > 0 && Math.abs(area) < 3) return; // courette minuscule : invisible, on la bouche
    if (area > 0 !== (i === 0)) ring.reverse();
    rings.push(ring);
  });
  return rings.length > 0 && Math.abs(ringArea(rings[0])) > 0.5 ? rings : null;
}

/**
 * [lng, lat][] → Vector2[] en mètres.
 * Attention : on range la coordonnée 3D `z` dans le champ `y` du Vector2,
 * parce que ShapeUtils travaille dans un plan 2D (x, y).
 * On supprime aussi le point de fermeture et les points en double.
 */
export function projectRing(ring) {
  const out = [];
  for (const [lng, lat] of ring) {
    const { x, z } = toLocal(lng, lat);
    const p = new Vector2(x, z);
    if (out.length === 0 || out[out.length - 1].distanceToSquared(p) > 1e-4) out.push(p);
  }
  if (out.length > 1 && out[0].distanceToSquared(out[out.length - 1]) < 1e-4) out.pop();
  return out;
}

/** Le contour tourne-t-il franchement au point p ? (produit scalaire des directions) */
function isCorner(prev, p, next) {
  const ux = p.x - prev.x, uy = p.y - prev.y;
  const vx = next.x - p.x, vy = next.y - p.y;
  const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
  if (lu === 0 || lv === 0) return false;
  return (ux * vx + uy * vy) / (lu * lv) < COS_CORNER;
}

/** Géométrie de faces, avec l'attribut « facade » (4 nombres par sommet, voir facadeMaterial.js). */
export function faceGeometry(positions, colors, facade) {
  const geometry = toGeometry(positions, colors);
  geometry.setAttribute('facade', new Float32BufferAttribute(facade, 4));
  return geometry;
}

export function toGeometry(positions, colors) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  if (colors) geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return geometry;
}
