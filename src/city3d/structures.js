// Les structures qui ne sont pas des bâtiments ordinaires, mais qui font la
// silhouette d'un quartier :
//   - les quais : la Seine coule environ 5 m sous la ville ;
//   - les ponts : un tablier avec ses parapets, au-dessus de l'eau ;
//   - les flèches et clochers des églises, les cheminées, les antennes.
//
// Une astuce pour les quais : l'eau reste dessinée à plat, au niveau du sol
// (une surface unie, dont on ne perçoit pas la hauteur). On ajoute seulement
// les murs des quais, de 0 à -5 m, visibles d'un seul côté : celui qui regarde
// l'eau. Depuis la rive d'en face, on voit le mur descendre vers l'eau. Depuis
// le haut du quai, le mur est vu de dos : il est invisible. L'œil y croit,
// pour presque rien à dessiner.

import { Color, FrontSide, Mesh, MeshBasicMaterial, ShapeUtils } from 'three';
import { pointInRing } from '../utils/geo.js';
import { toLocal, toLngLat } from './projection.js';
import { faceGeometry, FACADE, projectRing, toGeometry } from './wireframe.js';

const COLORS = {
  stone: new Color(0xd8d1c2),       // pierre des quais et des ponts
  stoneDark: new Color(0xb9b1a0),
  deck: new Color(0xfaf9f6),        // dessus des ponts, comme les chaussées
  bridgeLine: new Color(0x6d6658),
  spire: new Color(0xe9d3c4),
  spireLine: new Color(0x9a3f1c),   // même brique que les monuments
  mast: new Color(0x6b6f76),
};

const PARAPET = 1;     // m au-dessus de la chaussée
const DECK_DEPTH = 1.5; // m, épaisseur du tablier sous la chaussée
const MIN_SPIRE = 3;   // m : en dessous, le « clocher » ne dépasse pas vraiment du toit

/**
 * @param {object} context  (contextLoader.js)
 * @param {Array<{ height: number, groundAltitude: number | null, polygons: number[][][][] }>} buildings
 * @param {(x: number, z: number) => boolean} inside  ce point est-il sur le plateau ?
 * @returns {{ tile: { edges, floors, faces }, quays: Mesh }}
 */
export function buildStructures(context, buildings, inside) {
  const out = { edges: [], edgeColors: [], faces: [], faceColors: [], facade: [] };

  for (const polygon of context.bridges) {
    // On ne garde que les ponts entièrement sur le plateau : un tablier
    // dépasserait du bord comme un plongeoir.
    const onBoard = polygon[0].every(([lng, lat]) => {
      const p = toLocal(lng, lat);
      return inside(p.x, p.z);
    });
    if (onBoard) addBridge(polygon, context.water, out);
  }
  for (const tower of context.towers) addTower(tower, buildings, out);

  return {
    tile: {
      edges: toGeometry(out.edges, out.edgeColors),
      floors: toGeometry([]),
      faces: faceGeometry(out.faces, out.faceColors, out.facade),
    },
    quays: quayWalls(context.water, inside),
  };
}

// --- Quais ------------------------------------------------------------------------

function quayWalls(water, inside) {
  const positions = [];
  const colors = [];
  for (const { polygon, depth } of water) {
    polygon.forEach((ringLngLat, r) => {
      const ring = projectRing(ringLngLat);
      if (ring.length < 3) return;
      // Le mur doit être visible depuis l'eau. Pour le contour extérieur, l'eau
      // est à l'intérieur ; pour un trou (une île), elle est à l'extérieur.
      const waterInside = (signedArea(ring) > 0) !== (r > 0);
      for (let i = 0; i < ring.length; i++) {
        let a = ring[i];
        let b = ring[(i + 1) % ring.length];
        // three.js n'affiche une face que du côté où ses sommets tournent dans
        // le sens inverse des aiguilles d'une montre (side: FrontSide). On
        // ordonne donc a et b pour que ce côté soit celui de l'eau.
        if (!inside((a.x + b.x) / 2, (a.y + b.y) / 2)) continue; // hors du plateau
        if (!waterInside) [a, b] = [b, a];
        positions.push(
          a.x, -depth, a.y, b.x, -depth, b.y, b.x, 0, b.y,
          a.x, -depth, a.y, b.x, 0, b.y, a.x, 0, a.y,
        );
        const lo = COLORS.stoneDark, hi = COLORS.stone;
        for (const c of [lo, lo, hi, lo, hi, hi]) colors.push(c.r, c.g, c.b);
      }
    });
  }
  const geometry = toGeometry(positions, colors);
  return new Mesh(geometry, new MeshBasicMaterial({ vertexColors: true, side: FrontSide }));
}

// --- Ponts ----------------------------------------------------------------------------

function addBridge(polygonLngLat, water, out) {
  const rings = polygonLngLat.map(projectRing).filter((r) => r.length >= 3);
  if (rings.length === 0) return;
  const [contour, ...holes] = rings;

  // Tablier : surface au niveau de la chaussée. Contrairement au sol, il cache
  // ce qui est dessous (les murs des quais vus à travers le pont).
  const triangles = ShapeUtils.triangulateShape(contour, holes);
  const points = [contour, ...holes].flat();
  for (const tri of triangles) {
    for (const i of tri) pushFace(out, points[i].x, 0, points[i].y, COLORS.deck);
  }

  // Flancs et parapets, seulement côté eau. Les extrémités du pont touchent la
  // chaussée : un mur y barrerait la route.
  const outward = signedArea(contour) > 0 ? 1 : -1;
  for (let i = 0; i < contour.length; i++) {
    const a = contour[i];
    const b = contour[(i + 1) % contour.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.5) continue;
    // Point à 1,5 m à l'extérieur du milieu du côté : est-il au-dessus de l'eau ?
    const nx = ((b.y - a.y) / len) * outward;
    const nz = (-(b.x - a.x) / len) * outward;
    const probe = [(a.x + b.x) / 2 + nx * 1.5, (a.y + b.y) / 2 + nz * 1.5];
    if (!overWater(probe, water)) continue;

    const y0 = -DECK_DEPTH, y1 = PARAPET;
    const quad = [[a, y0], [b, y0], [b, y1], [a, y0], [b, y1], [a, y1]];
    for (const [p, y] of quad) pushFace(out, p.x, y, p.y, y > 0 ? COLORS.stone : COLORS.stoneDark);
    pushEdge(out, COLORS.bridgeLine, a.x, y1, a.y, b.x, y1, b.y); // dessus du parapet
    pushEdge(out, COLORS.bridgeLine, a.x, y0, a.y, b.x, y0, b.y); // dessous du tablier
  }
}

/** Le point [x, z] est-il dans l'eau ? (règle pair-impair : les îles sont des trous) */
function overWater([x, z], water) {
  // Les polygones d'eau sont en lng/lat : on convertit le point.
  const { lng, lat } = toLngLat(x, z);
  for (const { polygon } of water) {
    let inside = false;
    for (const ring of polygon) {
      if (pointInRing([lng, lat], ring)) inside = !inside;
    }
    if (inside) return true;
  }
  return false;
}

// --- Flèches, clochers, cheminées, antennes -----------------------------------------

function addTower(tower, buildings, out) {
  // Sur quel bâtiment est-il posé ? On en tire l'altitude du sol (pour
  // convertir l'altitude du sommet en hauteur) et la hauteur du toit (base).
  const building = buildings.find((b) =>
    b.polygons.some((polygon) => pointInRing([tower.lng, tower.lat], polygon[0])));
  if (!building || building.groundAltitude === null) return; // hors du quartier affiché
  const top = tower.top - building.groundAltitude;
  const base = building.height;
  if (top - base < MIN_SPIRE || top > 400) return;

  const { x, z } = toLocal(tower.lng, tower.lat);
  const rise = top - base;
  switch (tower.kind) {
    case 'Clocher':
    case 'Minaret':
    case 'Croix':
      addSpire(out, x, z, base, top, Math.min(6, Math.max(1, rise * 0.1)));
      break;
    case 'Cheminée':
      addPrism(out, x, z, base, top, 1.2);
      break;
    default: // antenne, autre construction élevée : un simple mât
      pushEdge(out, COLORS.mast, x, base, z, x, top, z);
  }
}

/** Flèche : pyramide à base octogonale. */
function addSpire(out, x, z, base, top, r) {
  const ring = octagon(x, z, r);
  for (let k = 0; k < 8; k++) {
    const p = ring[k], q = ring[(k + 1) % 8];
    pushFace(out, p.x, base, p.z, COLORS.spire);
    pushFace(out, q.x, base, q.z, COLORS.spire);
    pushFace(out, x, top, z, COLORS.spire);
    pushEdge(out, COLORS.spireLine, p.x, base, p.z, q.x, base, q.z);
    if (k % 2 === 0) pushEdge(out, COLORS.spireLine, p.x, base, p.z, x, top, z); // une arête sur deux, plus léger
  }
}

/** Cheminée : prisme octogonal. */
function addPrism(out, x, z, base, top, r) {
  const ring = octagon(x, z, r);
  for (let k = 0; k < 8; k++) {
    const p = ring[k], q = ring[(k + 1) % 8];
    for (const [pt, y] of [[p, base], [q, base], [q, top], [p, base], [q, top], [p, top]]) {
      pushFace(out, pt.x, y, pt.z, COLORS.stone);
    }
    pushEdge(out, COLORS.mast, p.x, top, p.z, q.x, top, q.z);
    if (k % 2 === 0) pushEdge(out, COLORS.mast, p.x, base, p.z, p.x, top, p.z);
  }
}

function octagon(x, z, r) {
  return Array.from({ length: 8 }, (_, k) => ({
    x: x + Math.cos((k * Math.PI) / 4) * r,
    z: z + Math.sin((k * Math.PI) / 4) * r,
  }));
}

// --- Utilitaires ---------------------------------------------------------------------

function pushFace(out, x, y, z, color) {
  out.faces.push(x, y, z);
  out.faceColors.push(color.r, color.g, color.b);
  out.facade.push(0, 0, FACADE.none);
}

function pushEdge(out, color, x1, y1, z1, x2, y2, z2) {
  out.edges.push(x1, y1, z1, x2, y2, z2);
  out.edgeColors.push(color.r, color.g, color.b, color.r, color.g, color.b);
}

function signedArea(ring) {
  let area = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2;
}

