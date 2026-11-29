// Le sol du quartier : chaussées, Seine, espaces verts, arbres et noms de rues.
//
// Tout est posé à plat à y = 0, à la même hauteur que le pied des bâtiments.
// Pour éviter le scintillement entre couches superposées (« z-fighting »), on
// ne compte pas sur la profondeur : les couches du sol n'écrivent pas dans le
// tampon de profondeur (depthWrite: false) et sont dessinées dans un ordre
// imposé (renderOrder) : dessus du plateau, puis végétation, puis eau, puis
// chaussées. Les bâtiments, dessinés ensuite, passent naturellement par-dessus.
//
// Ces couches débordent du quartier (une rue continue au-delà de la limite).
// Elles ne sont dessinées que là où le dessus du plateau a marqué le pochoir
// (stencil, voir board.js) : elles s'arrêtent donc net au bord du plateau.
// Les arbres et les noms de rues, eux, sont simplement filtrés : on ne garde
// que ceux qui sont dans le quartier.
//
// Comme pour les bâtiments, chaque couche est une seule géométrie fusionnée.

import {
  BufferGeometry, CanvasTexture, DoubleSide, EqualStencilFunc, Float32BufferAttribute, Group, LineBasicMaterial,
  LineSegments, Mesh, MeshBasicMaterial, PlaneGeometry, ShapeUtils, SRGBColorSpace, Vector3,
} from 'three';
import { STENCIL_REF } from './board.js';
import { pointInRing } from '../utils/geo.js';
import { toLocal } from './projection.js';
import { projectRing, tileKey } from './wireframe.js';

export const GROUND_COLORS = {
  road: 0xfaf9f6,       // chaussées, plus claires : on lit le plan des rues
  water: 0xb4cfe0,
  vegetation: 0xd3e2c0,
  tree: 0x5f8a4e,
  label: '#6b6f76',
};

// Tuiles du sol, plus grandes que celles des bâtiments : il y a moins à y dessiner.
const GROUND_TILE = 800; // m
const TREE_SPACING = 11; // m entre deux arbres dans un bois ou un jardin
const MAX_TREES = 6000;  // plafond, pour rester fluide sur les grands parcs
const LABEL_SPACING = 160; // m : pas deux fois le même nom de rue à moins de cette distance
const LABEL_MIN_GAP = 35;  // m : deux noms différents ne se chevauchent pas
const MAX_LABELS = 250;    // chaque nom coûte un draw call : on garde les plus utiles
const UNLABELED = new Set(['Escalier', 'Sentier', 'Chemin']); // allées de parc, escaliers

/**
 * @param {{ roads: object[], water: number[][][][], vegetation: number[][][][] }} context  (contextLoader.js)
 * @param {(x: number, z: number) => boolean} inside  ce point est-il dans le quartier ?
 * @returns {{ group: Group, labels: Mesh[], trees: LineSegments[], surfaces: Mesh[] }}
 *   trees et surfaces sont découpés en tuiles : scene3d.js masque les tuiles lointaines.
 */
export function buildGround(context, inside) {
  const group = new Group();
  group.name = 'ground';

  // L'eau tient en quelques polygones : une seule géométrie. Les chaussées et
  // la végétation, bien plus nombreuses, sont rangées par tuiles.
  const water = flatMeshes(context.water.map((w) => w.polygon), GROUND_COLORS.water, -2, () => 'all');
  const vegetation = flatMeshes(context.vegetation, GROUND_COLORS.vegetation, -3,
    (polygon) => tileKey(...xz(polygon[0][0]), GROUND_TILE));
  const roads = roadMeshes(context.roads);
  const surfaces = [...vegetation, ...roads];
  const treeTiles = trees(context.vegetation, inside);
  group.add(...water, ...surfaces, ...treeTiles);

  const labels = streetLabels(context.roads, inside);
  group.add(...labels);
  return { group, labels, trees: treeTiles, surfaces };
}

function layerMaterial(color) {
  return new MeshBasicMaterial({ color, depthWrite: false, side: DoubleSide, ...STENCIL_TEST });
}

// Test du pochoir : ne dessiner que sur les pixels du dessus du plateau.
// (Dans three.js, stencilWrite: true active le test du pochoir.)
const STENCIL_TEST = { stencilWrite: true, stencilRef: STENCIL_REF, stencilFunc: EqualStencilFunc };

/** [lng, lat] → [x, z] en mètres */
function xz([lng, lat]) {
  const { x, z } = toLocal(lng, lat);
  return [x, z];
}

/** Range des tableaux de sommets par clé de tuile, puis en fait des Mesh (un par tuile). */
function tiledMeshes(byKey, color, order) {
  const material = layerMaterial(color); // un seul matériau partagé par les tuiles
  return [...byKey.values()].map((positions) => {
    const mesh = new Mesh(geometry(positions), material);
    mesh.renderOrder = order;
    return mesh;
  });
}

function bucket(byKey, key) {
  if (!byKey.has(key)) byKey.set(key, []);
  return byKey.get(key);
}

/** Polygones (lng/lat) → surfaces planes triangulées, regroupées selon keyOf(polygone). */
function flatMeshes(polygons, color, order, keyOf) {
  const byKey = new Map();
  for (const polygon of polygons) {
    const [contour, ...holes] = polygon.map(projectRing).filter((r) => r.length >= 3);
    if (!contour) continue;
    const positions = bucket(byKey, keyOf(polygon));
    const triangles = ShapeUtils.triangulateShape(contour, holes);
    const points = [contour, ...holes].flat();
    for (const tri of triangles) for (const i of tri) positions.push(points[i].x, 0, points[i].y);
  }
  return tiledMeshes(byKey, color, order);
}

/**
 * Chaussées : chaque tronçon de route devient un ruban de la largeur de la
 * chaussée. Aux sommets, on ajoute un petit disque (un octogone) : sans lui,
 * on verrait une encoche à chaque virage, là où deux rectangles se rejoignent.
 */
function roadMeshes(roads) {
  const byKey = new Map();
  for (const road of roads) {
    const pts = road.coords.map(([lng, lat]) => toLocal(lng, lat));
    // Un tronçon (d'un carrefour au suivant) est court : sa tuile est celle de son début.
    const positions = bucket(byKey, tileKey(pts[0].x, pts[0].z, GROUND_TILE));
    const half = road.width / 2;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      if (len < 0.01) continue;
      // Vecteur perpendiculaire au segment, de longueur « demi-largeur »
      const px = (-(b.z - a.z) / len) * half;
      const pz = ((b.x - a.x) / len) * half;
      positions.push(
        a.x + px, 0, a.z + pz, b.x + px, 0, b.z + pz, b.x - px, 0, b.z - pz,
        a.x + px, 0, a.z + pz, b.x - px, 0, b.z - pz, a.x - px, 0, a.z - pz,
      );
    }
    // Disques aux extrémités (carrefours) et aux vrais virages seulement : sur
    // une ligne presque droite, l'encoche serait invisible.
    for (let i = 0; i < pts.length; i++) {
      if (i === 0 || i === pts.length - 1 || turns(pts[i - 1], pts[i], pts[i + 1])) addDisc(positions, pts[i], half);
    }
  }
  return tiledMeshes(byKey, GROUND_COLORS.road, -1);
}

const COS_TURN = Math.cos((12 * Math.PI) / 180);
function turns(a, b, c) {
  const ux = b.x - a.x, uz = b.z - a.z, vx = c.x - b.x, vz = c.z - b.z;
  const l = Math.hypot(ux, uz) * Math.hypot(vx, vz);
  return l > 0 && (ux * vx + uz * vz) / l < COS_TURN;
}

function addDisc(positions, c, r) {
  const N = 8;
  for (let k = 0; k < N; k++) {
    const a1 = (k / N) * Math.PI * 2;
    const a2 = ((k + 1) / N) * Math.PI * 2;
    positions.push(c.x, 0, c.z, c.x + Math.cos(a2) * r, 0, c.z + Math.sin(a2) * r, c.x + Math.cos(a1) * r, 0, c.z + Math.sin(a1) * r);
  }
}

/**
 * Arbres dans les zones de végétation, en filaire comme le reste : un tronc
 * et un houppier fait de deux cercles verticaux croisés. On les place sur une
 * grille légèrement décalée au hasard, pour éviter un effet « verger ».
 */
function trees(vegetation, inside) {
  const tiles = new Map(); // arbres rangés par tuile, comme les bâtiments
  let count = 0;
  for (const polygon of vegetation) {
    const rings = polygon.map((ring) => ring.map(([lng, lat]) => {
      const { x, z } = toLocal(lng, lat);
      return [x, z];
    }));
    const [outer, ...holes] = rings;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of outer) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
    // Pour une haie (bande étroite), la grille ne tomberait sur aucun point :
    // on garde alors au moins un arbre au centre.
    for (let x = minX + TREE_SPACING / 2; x < maxX; x += TREE_SPACING) {
      for (let z = minZ + TREE_SPACING / 2; z < maxZ; z += TREE_SPACING) {
        if (count >= MAX_TREES) break;
        const jx = x + (hash(x, z) - 0.5) * TREE_SPACING * 0.6;
        const jz = z + (hash(z, x) - 0.5) * TREE_SPACING * 0.6;
        if (!inside(jx, jz)) continue; // hors du plateau
        if (!pointInRing([jx, jz], outer) || holes.some((h) => pointInRing([jx, jz], h))) continue;
        const key = tileKey(jx, jz, GROUND_TILE);
        if (!tiles.has(key)) tiles.set(key, []);
        addTree(tiles.get(key), jx, jz, 7 + hash(jx, jz) * 7);
        count++;
      }
    }
  }
  const material = new LineBasicMaterial({ color: GROUND_COLORS.tree });
  return [...tiles.values()].map((positions) => new LineSegments(geometry(positions), material));
}

function addTree(positions, x, z, h) {
  const trunk = h * 0.4;
  const r = h * 0.3;
  const cy = trunk + r;
  positions.push(x, 0, z, x, trunk, z);
  const N = 8;
  for (const [ux, uz] of [[1, 0], [0, 1]]) {
    for (let k = 0; k < N; k++) {
      const a1 = (k / N) * Math.PI * 2;
      const a2 = ((k + 1) / N) * Math.PI * 2;
      positions.push(
        x + Math.cos(a1) * r * ux, cy + Math.sin(a1) * r, z + Math.cos(a1) * r * uz,
        x + Math.cos(a2) * r * ux, cy + Math.sin(a2) * r, z + Math.cos(a2) * r * uz,
      );
    }
  }
}

/** Pseudo-hasard stable (le même à chaque chargement) entre 0 et 1. */
function hash(a, b) {
  const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

// --- Noms de rues -------------------------------------------------------------
//
// Les noms sont écrits à plat sur la chaussée, dans l'axe de la rue. On
// dessine le texte dans un canvas, qui sert de texture (comme les panneaux
// des lieux). La BD TOPO abrège les noms (« BD SAINT-GERMAIN ») : on les
// développe pour les rendre lisibles (« Boulevard Saint-Germain »).

const ABBREVIATIONS = {
  R: 'Rue', BD: 'Boulevard', AV: 'Avenue', PL: 'Place', QU: 'Quai', QUAI: 'Quai', IMP: 'Impasse',
  PAS: 'Passage', SQ: 'Square', ALL: 'Allée', CHEM: 'Chemin', CHE: 'Chemin', CRS: 'Cours', CITE: 'Cité',
  VLA: 'Villa', PRT: 'Port', PROM: 'Promenade', CAR: 'Carrefour', RPT: 'Rond-point', SENT: 'Sentier',
  GAL: 'Galerie', ESP: 'Esplanade', PONT: 'Pont', PTE: 'Porte', RLE: 'Ruelle', HAM: 'Hameau',
  PARV: 'Parvis', JARD: 'Jardin', SQUA: 'Square', PRV: 'Parvis', FG: 'Faubourg', ST: 'Saint', STE: 'Sainte',
  GD: 'Grand', GDE: 'Grande', PT: 'Petit', PTS: 'Petits', PTES: 'Petites',
};
const SMALL_WORDS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'aux', 'au', 'et', 'en', 'sur', 'sous']);

/** « BD SAINT-GERMAIN » → « Boulevard Saint-Germain », « R DE L ODEON » → « Rue de l'Odeon » */
export function prettyStreetName(raw) {
  const words = raw.trim().split(/\s+/);
  return words
    .map((word, i) => {
      // « L ODEON », « D ASSAS » : l'apostrophe a disparu dans la BD TOPO
      if ((word === 'L' || word === 'D') && i > 0 && i < words.length - 1) return `${word.toLowerCase()}'`;
      const expanded = ABBREVIATIONS[word];
      if (expanded && (i === 0 || ['ST', 'STE', 'FG', 'GD', 'GDE'].includes(word))) return expanded;
      return word
        .toLowerCase()
        .split(/([-'’])/)
        .map((part) => (SMALL_WORDS.has(part) && i > 0 ? part : part.charAt(0).toUpperCase() + part.slice(1)))
        .join('');
    })
    .join(' ')
    .replace(/' /g, "'");
}

function streetLabels(roads, inside) {
  // 1. Les candidats : un par tronçon nommé assez long.
  const candidates = [];
  for (const road of roads) {
    const name = road.name || (road.rawName && prettyStreetName(road.rawName));
    if (!name || UNLABELED.has(road.kind)) continue;
    const pts = road.coords.map(([lng, lat]) => toLocal(lng, lat));
    let length = 0;
    for (let i = 0; i < pts.length - 1; i++) length += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
    if (length < 25) continue; // trop court pour y écrire
    const { point, angle } = midpoint(pts, length);
    if (!inside(point.x, point.z)) continue; // hors du plateau
    // Priorité : les rues larges et les longs tronçons d'abord
    candidates.push({ name, point, angle, length, width: road.width, priority: road.width * Math.min(length, 200) });
  }
  candidates.sort((a, b) => b.priority - a.priority);

  // 2. On les pose dans l'ordre de priorité, en sautant ceux qui tomberaient
  // trop près d'un nom déjà posé (le même nom : 160 m, un autre : 35 m).
  const placed = [];
  const textures = new Map(); // une texture par nom, partagée par ses étiquettes
  for (const c of candidates) {
    if (placed.length >= MAX_LABELS) break;
    const tooClose = placed.some((p) => {
      const d = Math.hypot(p.point.x - c.point.x, p.point.z - c.point.z);
      return d < (p.name === c.name ? LABEL_SPACING : LABEL_MIN_GAP);
    });
    if (tooClose) continue;
    if (!textures.has(c.name)) textures.set(c.name, textTexture(c.name));
    placed.push(c);
  }
  return placed.map((c) => labelMesh(textures.get(c.name), c.point, c.angle, c));
}

/** Point situé à mi-longueur d'une polyligne, et direction de la rue en ce point. */
function midpoint(pts, length) {
  let remaining = length / 2;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const seg = Math.hypot(b.x - a.x, b.z - a.z);
    if (remaining <= seg || i === pts.length - 2) {
      const t = seg > 0 ? Math.min(1, remaining / seg) : 0;
      return {
        point: { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t },
        angle: Math.atan2(b.z - a.z, b.x - a.x),
      };
    }
    remaining -= seg;
  }
  return { point: pts[0], angle: 0 };
}

const LABEL_FONT_PX = 56;

function textTexture(text) {
  const font = `600 ${LABEL_FONT_PX}px system-ui, "Segoe UI", sans-serif`;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(text).width) + 16;
  canvas.height = Math.round(LABEL_FONT_PX * 1.3);
  ctx.font = font; // changer la taille du canvas réinitialise son contexte
  ctx.fillStyle = GROUND_COLORS.label;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 8, canvas.height / 2);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8; // texte net même vu en biais, depuis la rue
  texture.userData.aspect = canvas.width / canvas.height;
  return texture;
}

const labelMaterials = new Map();

function labelMesh(texture, point, angle, piece) {
  // La hauteur du texte suit la largeur de la rue, dans des limites raisonnables.
  const height = Math.min(9, Math.max(3.5, piece.width * 0.75));
  let width = height * texture.userData.aspect;
  // Sur un tronçon court, on réduit pour ne pas déborder.
  const scale = Math.min(1, (piece.length * 0.9) / width);
  width *= scale;

  let material = labelMaterials.get(texture);
  if (!material) {
    material = new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, ...STENCIL_TEST });
    labelMaterials.set(texture, material);
  }
  const mesh = new Mesh(new PlaneGeometry(width, height * scale), material);
  mesh.rotation.order = 'YXZ';
  mesh.rotation.x = -Math.PI / 2; // couché sur le sol
  mesh.position.set(point.x, 0, point.z);
  mesh.renderOrder = 0; // après les chaussées
  mesh.userData.angle = angle;
  orientLabel(mesh, new Vector3(1, 0, 0));
  return mesh;
}

/**
 * Tourne l'étiquette pour qu'elle se lise de gauche à droite depuis la caméra.
 * Une même rue se lit donc dans les deux sens, selon d'où on la regarde.
 * @param {Vector3} cameraRight  vecteur « droite » de la caméra
 */
export function orientLabel(mesh, cameraRight) {
  const a = mesh.userData.angle;
  // Direction du texte (sur le sol) : (cos a, sin a). Si elle va vers la
  // gauche de la caméra, on la retourne.
  const flip = Math.cos(a) * cameraRight.x + Math.sin(a) * cameraRight.z < 0;
  mesh.rotation.y = -(a + (flip ? Math.PI : 0));
}

/** Libère les textures et matériaux des noms de rues. */
export function disposeLabels(labels) {
  for (const mesh of labels) {
    const material = mesh.material;
    if (labelMaterials.has(material.map)) {
      labelMaterials.delete(material.map);
      material.map.dispose();
      material.dispose();
    }
  }
}

function geometry(positions) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  return g;
}

