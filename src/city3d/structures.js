// Les structures qui ne sont pas des bâtiments ordinaires, mais qui font la
// silhouette d'un quartier :
//   - les quais : la Seine coule environ 5 m sous la ville ;
//   - les ponts : leurs arches et leurs parapets, au-dessus de l'eau ;
//   - les flèches et clochers des églises, les cheminées, les antennes.
//
// Une astuce pour les quais : l'eau reste dessinée à plat, au niveau du sol
// (une surface unie, dont on ne perçoit pas la hauteur). On ajoute seulement
// les murs des quais, de 0 à -5 m, visibles d'un seul côté : celui qui regarde
// l'eau. Depuis la rive d'en face, on voit le mur descendre vers l'eau. Depuis
// le haut du quai, le mur est vu de dos : il est invisible. L'œil y croit,
// pour presque rien à dessiner. Les arches des ponts profitent du même effet.

import { FrontSide, Mesh, MeshBasicMaterial } from 'three';
import { pointInRing } from '../utils/geo.js';
import { toLocal, toLngLat } from './projection.js';
import { ROOFS, STONEWORK } from './palette.js';
import { projectRing, toGeometry } from './wireframe.js';
import { ringArea } from './roofs.js';
import { modeler } from './monuments/kit.js';

const PARAPET = 1;        // m au-dessus de la chaussée
const DECK_DEPTH = 1.4;   // m, épaisseur du tablier sous la chaussée, au sommet d'une arche
const WATER_DEPTH = 5;    // m entre la chaussée et l'eau
const ARCH_SPAN = 22;     // m, portée d'une arche
const PIECE = 2;          // m : les flancs d'un pont sont découpés en morceaux de cette longueur
const SIDEWALK = 2.4;     // m, trottoir de chaque côté (comme dans ground.js)
const QUAY_PIECE = 8;     // m, longueur maximale d'un morceau de quai
const MIN_SPIRE = 3;      // m : en dessous, le « clocher » ne dépasse pas vraiment du toit

/**
 * @param {object} context  (contextLoader.js)
 * @param {import('./buildingsLoader.js').Building[]} buildings
 * @param {(x: number, z: number) => boolean} inside  ce point est-il sur le plateau ?
 * @param {(x: number, z: number) => object} tileAt   la tuile (createTile) où dessiner à cet endroit
 * @returns {{ quays: Mesh }}
 */
export function buildStructures(context, buildings, inside, tileAt) {
  addBridges(context, inside, tileAt);
  for (const tower of context.towers) addTower(tower, buildings, tileAt);
  return { quays: quayWalls(context.water, inside) };
}

/** Un repère droit (sans rotation), pour poser une forme en coordonnées du plateau. */
const at = (tileAt, x, z) => modeler(tileAt(x, z), { x: 0, z: 0, angle: 0 });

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
      const waterInside = (ringArea(ring) > 0) !== (r > 0);
      for (let i = 0; i < ring.length; i++) {
        let a = ring[i];
        let b = ring[(i + 1) % ring.length];
        // three.js n'affiche une face que du côté où ses sommets tournent dans
        // le sens inverse des aiguilles d'une montre (side: FrontSide). On
        // ordonne donc a et b pour que ce côté soit celui de l'eau.
        if (!waterInside) [a, b] = [b, a];
        // Un long quai peut sortir du plateau en cours de route : on le
        // découpe, et on ne garde que les morceaux qui sont dessus.
        const pieces = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / QUAY_PIECE));
        for (let k = 0; k < pieces; k++) {
          const t0 = k / pieces, t1 = (k + 1) / pieces;
          const ax = a.x + (b.x - a.x) * t0, az = a.y + (b.y - a.y) * t0;
          const bx = a.x + (b.x - a.x) * t1, bz = a.y + (b.y - a.y) * t1;
          if (!inside((ax + bx) / 2, (az + bz) / 2)) continue;
          positions.push(
            ax, -depth, az, bx, -depth, bz, bx, 0, bz,
            ax, -depth, az, bx, 0, bz, ax, 0, az,
          );
          const lo = STONEWORK.quayDark, hi = STONEWORK.quay;
          for (const c of [lo, lo, hi, lo, hi, hi]) colors.push(c.r, c.g, c.b);
        }
      }
    });
  }
  const geometry = toGeometry(positions, colors);
  return new Mesh(geometry, new MeshBasicMaterial({ vertexColors: true, side: FrontSide }));
}

// --- Ponts ----------------------------------------------------------------------------
//
// Le dessus du pont (tablier) est une couche du sol, dessinée dans ground.js.
// Ici, on ne monte que ses flancs : des arches côté eau, surmontées d'un
// parapet. La BD TOPO décrit les grands ponts par une surface, les autres
// seulement par la rue qui passe dessus.

function addBridges({ bridges, roads, water }, inside, tileAt) {
  const surfaces = bridges.map((polygon) => projectRing(polygon[0])).filter((ring) => ring.length >= 3);
  for (const ring of surfaces) {
    const direct = ringArea(ring) > 0;
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length];
      // L'extérieur du pont doit être à droite de a → b.
      const [a, b] = direct ? [p, q] : [q, p];
      addFlank(a, b, water, inside, tileAt);
    });
  }
  for (const road of roads) {
    if (!road.onBridge) continue;
    const pts = road.coords.map(([lng, lat]) => toLocal(lng, lat));
    const half = road.width / 2 + SIDEWALK;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1) continue;
      const middle = { x: (a.x + b.x) / 2, y: (a.z + b.z) / 2 };
      if (surfaces.some((ring) => pointInRing([middle.x, middle.y], ring.map((p) => [p.x, p.y])))) continue; // déjà fait
      const nx = ((b.z - a.z) / length) * half, ny = (-(b.x - a.x) / length) * half;
      addFlank({ x: a.x + nx, y: a.z + ny }, { x: b.x + nx, y: b.z + ny }, water, inside, tileAt);
      addFlank({ x: b.x - nx, y: b.z - ny }, { x: a.x - nx, y: a.z - ny }, water, inside, tileAt);
    }
  }
}

/** Un flanc de pont, de a à b, l'extérieur à droite. Seulement au-dessus de l'eau. */
function addFlank(a, b, water, inside, tileAt) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length < 1) return;
  const ux = (b.x - a.x) / length, uy = (b.y - a.y) / length;
  const pieces = Math.max(1, Math.round(length / PIECE));
  const arches = length > 14 ? Math.max(1, Math.round(length / ARCH_SPAN)) : 0;
  // Dessous du tablier à la distance s du départ : une suite d'arcs, posés sur des piles
  const under = (s) => {
    if (arches === 0) return -DECK_DEPTH;
    const t = Math.abs((((s / length) * arches) % 1) * 2 - 1); // 0 au milieu d'une arche, 1 sur une pile
    return t > 0.9 ? -WATER_DEPTH : -WATER_DEPTH + (WATER_DEPTH - DECK_DEPTH) * Math.sqrt(1 - (t / 0.9) ** 2);
  };
  for (let k = 0; k < pieces; k++) {
    const s0 = (k / pieces) * length, s1 = ((k + 1) / pieces) * length;
    const middle = (s0 + s1) / 2;
    const x = a.x + ux * middle, z = a.y + uy * middle;
    // Un pas à l'extérieur du flanc : est-on au-dessus de l'eau, et sur le plateau ?
    if (!inside(x, z) || !overWater([x + uy * 1.5, z - ux * 1.5], water)) continue;
    const m = at(tileAt, x, z);
    const p = (s, y, back = 0) => [a.x + ux * s - uy * back, y, a.y + uy * s + ux * back];
    m.paint(STONEWORK.bridge).ink(0x8b7f68);
    // Vu de l'extérieur, a est à droite et b à gauche.
    m.quad(p(s1, under(s1)), p(s0, under(s0)), p(s0, PARAPET), p(s1, PARAPET));       // côté eau
    m.quad(p(s0, 0, 0.5), p(s1, 0, 0.5), p(s1, PARAPET, 0.5), p(s0, PARAPET, 0.5));   // côté chaussée
    m.quad(p(s1, PARAPET), p(s0, PARAPET), p(s0, PARAPET, 0.5), p(s1, PARAPET, 0.5)); // dessus
    m.edge(p(s0, PARAPET), p(s1, PARAPET)).edge(p(s0, under(s0)), p(s1, under(s1)));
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

function addTower(tower, buildings, tileAt) {
  // Sur quel bâtiment est-il posé ? On en tire l'altitude du sol (pour
  // convertir l'altitude du sommet en hauteur) et la hauteur du toit (base).
  const building = buildings.find((b) =>
    b.polygons.some((polygon) => pointInRing([tower.lng, tower.lat], polygon[0])));
  if (!building || building.groundAltitude === null) return; // hors du quartier affiché
  if (building.monument) return; // remplacé par une maquette, qui a déjà ses clochers
  const top = tower.top - building.groundAltitude;
  const base = building.height;
  const rise = top - base;
  if (rise < MIN_SPIRE || top > 400) return;

  const { x, z } = toLocal(tower.lng, tower.lat);
  const m = at(tileAt, x, z);
  switch (tower.kind) {
    case 'Clocher':
    case 'Minaret':
    case 'Croix': {
      const r = Math.min(4.5, Math.max(1.2, rise * 0.11));
      // Un clocher : une base en pierre, puis la flèche d'ardoise
      m.paint(0xeee2cc).cylinder(x, base - 1, z, r * 1.05, rise * 0.3 + 1, { sides: 8, turn: Math.PI / 8 });
      m.paint(ROOFS.church[0]).cone(x, base + rise * 0.3, z, r * 1.15, rise * 0.7);
      break;
    }
    case 'Cheminée':
      m.paint(0xd9c3a8).cylinder(x, base, z, 1.3, rise, { r2: 1, sides: 10 });
      break;
    default: // antenne, autre construction élevée : un simple mât
      m.ink(0x6b6f76).edge([x, base, z], [x, top, z]);
  }
}
