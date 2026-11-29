// Fabrication de la géométrie 3D des bâtiments.
//
// On produit deux géométries pour tout le quartier :
//   - `edges` : les arêtes, c'est-à-dire ce qu'on voit ;
//   - `faces` : les murs et les toits, peints de la couleur du fond. On ne les
//     voit donc pas, mais ils cachent les arêtes situées derrière eux (technique
//     dite des « lignes cachées »). Sans elles, on verrait toutes les arêtes à
//     travers les bâtiments, ce qui devient vite illisible.
//
// Pourquoi tout fusionner en une seule géométrie ? Chaque objet three.js coûte
// un « draw call », un ordre envoyé au GPU. 5000 bâtiments séparés, c'est 5000
// ordres par image et l'affichage rame. Une seule géométrie, c'est un seul ordre.
//
// On construit les sommets à la main plutôt qu'avec ExtrudeGeometry et
// EdgesGeometry. C'est plus rapide, et on choisit précisément les arêtes à garder.

import { BufferGeometry, Float32BufferAttribute, ShapeUtils, Vector2 } from 'three';
import { toLocal } from './projection.js';

// On ne trace une arête verticale qu'aux vrais coins (virage de plus de 20°).
// Sur un bâtiment courbe, décrit par des dizaines de petits segments, on évite
// ainsi une forêt de traits verticaux.
const COS_CORNER = Math.cos((20 * Math.PI) / 180);

/**
 * @param {Array<{ height: number, polygons: number[][][][] }>} buildings
 * @returns {{ edges: BufferGeometry, faces: BufferGeometry }}
 */
export function buildCityGeometry(buildings) {
  const edges = []; // suite de segments : x1,y1,z1, x2,y2,z2, …
  const faces = []; // suite de triangles : 3 sommets × 3 coordonnées
  for (const building of buildings) {
    for (const polygon of building.polygons) addPolygon(polygon, building.height, edges, faces);
  }
  return { edges: toGeometry(edges), faces: toGeometry(faces) };
}

function addPolygon(polygon, h, edges, faces) {
  const rings = polygon.map(projectRing);
  if (rings[0].length < 3) return; // contour extérieur dégénéré
  const [contour, ...holesRaw] = rings;
  const holes = holesRaw.filter((r) => r.length >= 3);

  for (const ring of [contour, ...holes]) addRing(ring, h, edges, faces);

  // Toit : on découpe le polygone (trous compris) en triangles. three.js
  // fournit l'algorithme (earcut) via ShapeUtils.
  const triangles = ShapeUtils.triangulateShape(contour, holes);
  const points = [contour, ...holes].flat();
  for (const tri of triangles) {
    for (const i of tri) faces.push(points[i].x, h, points[i].y);
  }
}

/** Un contour : arêtes au sol et au toit, arêtes verticales aux coins, murs. */
function addRing(ring, h, edges, faces) {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const prev = ring[(i - 1 + n) % n];
    const a = ring[i];
    const b = ring[(i + 1) % n];

    edges.push(a.x, 0, a.y, b.x, 0, b.y); // au sol
    edges.push(a.x, h, a.y, b.x, h, b.y); // au toit
    if (isCorner(prev, a, b)) edges.push(a.x, 0, a.y, a.x, h, a.y); // verticale

    // Mur entre a et b : un rectangle, donc deux triangles.
    faces.push(a.x, 0, a.y, b.x, 0, b.y, b.x, h, b.y);
    faces.push(a.x, 0, a.y, b.x, h, b.y, a.x, h, a.y);
  }
}

/**
 * [lng, lat][] → Vector2[] en mètres.
 * Attention : on range la coordonnée 3D `z` dans le champ `y` du Vector2,
 * parce que ShapeUtils travaille dans un plan 2D (x, y).
 * On supprime aussi le point de fermeture et les points en double.
 */
function projectRing(ring) {
  const out = [];
  for (const [lng, lat] of ring) {
    const { x, z } = toLocal(lng, lat);
    const p = new Vector2(x, z);
    if (out.length === 0 || out[out.length - 1].distanceToSquared(p) > 1e-6) out.push(p);
  }
  if (out.length > 1 && out[0].distanceToSquared(out[out.length - 1]) < 1e-6) out.pop();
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

function toGeometry(values) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(values, 3));
  return geometry;
}
