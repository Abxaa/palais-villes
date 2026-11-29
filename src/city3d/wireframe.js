// Fabrication de la géométrie 3D des bâtiments.
//
// On produit trois géométries pour tout le quartier :
//   - `edges`  : les arêtes, le trait principal du dessin ;
//   - `floors` : de fines lignes horizontales à chaque étage. Elles donnent
//                l'échelle (on compte les étages) et le rythme des façades ;
//   - `faces`  : les murs et les toits. Ils cachent les arêtes situées derrière
//                eux (technique dite des « lignes cachées »). Leur teinte varie
//                selon leur orientation, comme sous un soleil venant du
//                sud-ouest : c'est ce qui donne du relief aux volumes.
//                Les fenêtres y sont peintes par le GPU (voir facadeMaterial.js),
//                grâce à un attribut « facade » qui situe chaque point du mur
//                en travées (horizontalement) et en étages (verticalement).
//
// L'ombrage est calculé une fois pour toutes ici, et stocké dans une couleur
// par sommet (« vertex colors »). Le GPU n'a aucun calcul d'éclairage à faire
// à chaque image : l'effet de relief est gratuit.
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

import { BufferGeometry, Color, Float32BufferAttribute, ShapeUtils, Vector2 } from 'three';
import { toLocal } from './projection.js';

// On ne trace une arête verticale qu'aux vrais coins (virage de plus de 20°).
// Sur un bâtiment courbe, décrit par des dizaines de petits segments, on évite
// ainsi une forêt de traits verticaux.
const COS_CORNER = Math.cos((20 * Math.PI) / 180);

// Côté d'une tuile (m). Plus petites : on saute plus de choses hors champ, mais
// chaque tuile coûte un draw call. 400 m est un bon compromis pour Paris.
export const TILE_SIZE = 400;

/** Clé de la tuile (de côté `size`) qui contient le point (x, z). */
export const tileKey = (x, z, size = TILE_SIZE) => `${Math.floor(x / size)},${Math.floor(z / size)}`;

const FLOOR_HEIGHT = 3;     // m, hauteur d'étage quand on ne la connaît pas
const BAY_WIDTH = 3.2;      // m, largeur d'une travée (une fenêtre) sur un immeuble
const LANDMARK_BAY = 6;     // m, sur une église : de hautes baies espacées

// Troisième composante de l'attribut « facade » : quel motif de fenêtres
export const FACADE = { none: 0, building: 1, landmark: 2 };
const MIN_FLOOR_WALL = 4;   // m : pas de lignes d'étage sur les murs plus courts
const MAX_FLOOR_LINES = 40; // une tour de 200 m n'a pas besoin de 66 lignes

// Direction du soleil, à plat (x = est, z = sud) : il vient du sud-ouest.
const SUN = new Vector2(-0.6, 0.8).normalize();

const COLORS = {
  line: new Color(0x2b2f36),
  landmarkLine: new Color(0x9a3f1c),   // églises et monuments : trait couleur brique
  wallLit: new Color(0xf6f4ef),        // mur face au soleil
  wallShade: new Color(0xcfcbc2),      // mur à l'ombre
  roof: new Color(0xfcfbf8),
  landmarkTint: new Color(0xf3ddcf),   // les monuments sont légèrement rosés
};
const GROUND_DARKENING = 0.86; // le pied des murs est un peu plus sombre (impression d'ombre portée)

/**
 * @param {Array<{ height: number, floors: number | null, landmark: boolean, polygons: number[][][][], anchor: [number, number] }>} buildings
 * @returns {Array<{ edges: BufferGeometry, floors: BufferGeometry, faces: BufferGeometry }>}  une entrée par tuile
 */
export function buildCityGeometry(buildings) {
  const tiles = new Map();
  for (const building of buildings) {
    // Un bâtiment va entier dans la tuile qui contient son centre.
    const { x, z } = toLocal(building.anchor[0], building.anchor[1]);
    const key = tileKey(x, z);
    let out = tiles.get(key);
    if (!out) {
      out = { edges: [], edgeColors: [], floors: [], faces: [], faceColors: [], facade: [] };
      tiles.set(key, out);
    }
    // Hauteur d'un étage : connue si la BD TOPO donne à la fois hauteur et étages.
    const floorHeight = building.floors ? building.height / building.floors : FLOOR_HEIGHT;
    for (const polygon of building.polygons) addPolygon(polygon, building, floorHeight, out);
  }
  return [...tiles.values()].map((out) => ({
    edges: toGeometry(out.edges, out.edgeColors),
    floors: toGeometry(out.floors),
    faces: faceGeometry(out.faces, out.faceColors, out.facade),
  }));
}

function addPolygon(polygon, building, floorHeight, out) {
  const rings = polygon.map(projectRing);
  if (rings[0].length < 3) return; // contour extérieur dégénéré
  const [contour, ...holesRaw] = rings;
  const holes = holesRaw.filter((r) => r.length >= 3);
  const h = building.height;

  addRing(contour, false, building, floorHeight, out);
  for (const hole of holes) addRing(hole, true, building, floorHeight, out);

  // Toit : on découpe le polygone (trous compris) en triangles. three.js
  // fournit l'algorithme (earcut) via ShapeUtils.
  const roof = tinted(COLORS.roof, building.landmark);
  const triangles = ShapeUtils.triangulateShape(contour, holes);
  const points = [contour, ...holes].flat();
  for (const tri of triangles) {
    for (const i of tri) {
      out.faces.push(points[i].x, h, points[i].y);
      out.faceColors.push(roof.r, roof.g, roof.b);
      out.facade.push(0, 0, FACADE.none); // pas de fenêtres sur un toit
    }
  }
}

/** Un contour : arêtes au sol et au toit, arêtes verticales aux coins, lignes d'étage, murs. */
function addRing(ring, isHole, building, floorHeight, out) {
  const h = building.height;
  const n = ring.length;
  const line = building.landmark ? COLORS.landmarkLine : COLORS.line;
  // Sens de parcours du contour : il dit de quel côté de chaque mur se trouve
  // l'extérieur. Pour un trou (cour intérieure), l'extérieur est vers la cour.
  const outwardSign = (signedArea(ring) > 0 ? 1 : -1) * (isHole ? -1 : 1);

  const floorCount = Math.min(MAX_FLOOR_LINES, Math.round(h / floorHeight) - 1);

  for (let i = 0; i < n; i++) {
    const prev = ring[(i - 1 + n) % n];
    const a = ring[i];
    const b = ring[(i + 1) % n];

    pushEdge(out, line, a.x, 0, a.y, b.x, 0, b.y); // au sol
    pushEdge(out, line, a.x, h, a.y, b.x, h, b.y); // au toit
    if (isCorner(prev, a, b)) pushEdge(out, line, a.x, 0, a.y, a.x, h, a.y); // verticale

    // Lignes d'étage, seulement sur les murs assez larges pour qu'elles se lisent
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length >= MIN_FLOOR_WALL) {
      for (let f = 1; f <= floorCount; f++) {
        const y = f * floorHeight;
        out.floors.push(a.x, y, a.y, b.x, y, b.y);
      }
    }

    // Teinte du mur selon son orientation. Normale sortante d'un segment
    // (dx, dy) : (dy, -dx) pour un contour tourné dans le sens direct.
    let shade = 0.5;
    if (length > 0) {
      const nx = ((b.y - a.y) / length) * outwardSign;
      const ny = (-(b.x - a.x) / length) * outwardSign;
      shade = (nx * SUN.x + ny * SUN.y + 1) / 2; // de 0 (dos au soleil) à 1 (en plein soleil)
    }
    const top = tinted(COLORS.wallShade.clone().lerp(COLORS.wallLit, shade), building.landmark);
    const bottom = top.clone().multiplyScalar(GROUND_DARKENING);

    // Mur entre a et b : un rectangle, donc deux triangles.
    out.faces.push(a.x, 0, a.y, b.x, 0, b.y, b.x, h, b.y);
    out.faces.push(a.x, 0, a.y, b.x, h, b.y, a.x, h, a.y);

    // Coordonnées « façade » des 4 coins : u en travées (0 à `bays`), v en
    // étages (0 au sol, h / hauteur d'étage au toit). Sur une église, un seul
    // « étage » : la baie occupe toute la hauteur.
    const kind = building.landmark ? FACADE.landmark : FACADE.building;
    const bays = Math.round(length / (building.landmark ? LANDMARK_BAY : BAY_WIDTH));
    const vTop = building.landmark ? 1 : h / floorHeight;
    const k = bays >= 1 ? kind : FACADE.none; // mur trop étroit : pas de fenêtre
    out.facade.push(0, 0, k, bays, 0, k, bays, vTop, k, 0, 0, k, bays, vTop, k, 0, vTop, k);
    for (const c of [bottom, bottom, top, bottom, top, top]) out.faceColors.push(c.r, c.g, c.b);
  }
}

function pushEdge(out, color, x1, y1, z1, x2, y2, z2) {
  out.edges.push(x1, y1, z1, x2, y2, z2);
  out.edgeColors.push(color.r, color.g, color.b, color.r, color.g, color.b);
}

/** Couleur de base, teintée si le bâtiment est un monument. */
function tinted(color, landmark) {
  return landmark ? color.clone().multiply(COLORS.landmarkTint) : color;
}

/** Aire signée (formule du lacet) : son signe donne le sens de parcours. */
function signedArea(ring) {
  let area = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2;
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

/** Géométrie de faces avec l'attribut « facade » (rempli de « pas de fenêtres » s'il est absent). */
export function faceGeometry(positions, colors, facade) {
  const geometry = toGeometry(positions, colors);
  geometry.setAttribute('facade', new Float32BufferAttribute(facade ?? new Array(positions.length).fill(0), 3));
  return geometry;
}

export function toGeometry(positions, colors) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  if (colors) geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return geometry;
}
