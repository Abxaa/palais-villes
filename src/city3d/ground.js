// Le sol du quartier : parcs, Seine, chaussées, allées, voies ferrées et noms de rues.
//
// Tout est posé à plat à y = 0, à la même hauteur que le pied des bâtiments.
// Pour éviter le scintillement entre couches superposées (« z-fighting »), on
// ne compte pas sur la profondeur : les couches du sol n'écrivent pas dans le
// tampon de profondeur (depthWrite: false) et sont dessinées dans un ordre
// imposé (renderOrder, voir ORDER). Les bâtiments, dessinés ensuite, passent
// naturellement par-dessus.
//
// Ces couches débordent du quartier (une rue continue au-delà de la limite).
// Elles ne sont dessinées que là où le dessus du plateau a marqué le pochoir
// (stencil, voir board.js) : elles s'arrêtent donc net au bord du plateau.
// Les noms de rues, eux, sont simplement filtrés : on ne garde que ceux qui
// sont dans le quartier. Les arbres ont leur propre fichier (trees.js).
//
// Comme pour les bâtiments, chaque couche est une seule géométrie fusionnée.

import {
  BufferGeometry, CanvasTexture, DoubleSide, EqualStencilFunc, Float32BufferAttribute, Group, LineBasicMaterial,
  LineSegments, Mesh, MeshBasicMaterial, PlaneGeometry, ShapeUtils, SRGBColorSpace, Vector3,
} from 'three';
import { STENCIL_REF } from './board.js';
import { toLocal } from './projection.js';
import { GROUND } from './palette.js';
import { projectRing, tileKey } from './wireframe.js';

// Ordre de dessin des couches, du dessous vers le dessus. Le dessus du plateau
// est à -5 (board.js), les ombres à -0,5 (scene3d.js).
const ORDER = { lawn: -4.5, wood: -4.4, pitch: -4.3, water: -4, bridge: -3, path: -2.5, road: -2, rail: -1.5, bridgeMask: -0.6, label: 0 };

// Tuiles du sol, plus grandes que celles des bâtiments : il y a moins à y dessiner.
const GROUND_TILE = 800;   // m
const LABEL_SPACING = 160; // m : pas deux fois le même nom de rue à moins de cette distance
const LABEL_MIN_GAP = 35;  // m : deux noms différents ne se chevauchent pas
const MAX_LABELS = 250;    // chaque nom coûte un draw call : on garde les plus utiles
const UNLABELED = new Set(['Escalier', 'Sentier', 'Chemin']); // allées de parc, escaliers
const BRIDGE_SIDEWALK = 2.4; // m, trottoir de chaque côté d'un pont

// Terrains de sport : la couleur dépend du sport (premier mot reconnu)
const PITCHES = [
  [/athlétisme/i, 0xc9785c], [/football|rugby|grand terrain/i, 0x9cc27a], [/tennis|padel/i, 0xc98f63],
  [/basket|handball|volley|multi|city/i, 0x7fa3b8], [/natation/i, 0x7cc0dc], [/./, 0xb9c7a0],
];

/**
 * @param {object} context  (contextLoader.js)
 * @param {(x: number, z: number) => boolean} inside  ce point est-il dans le quartier ?
 * @returns {{ group: Group, labels: Mesh[] }}
 */
export function buildGround(context, inside) {
  const group = new Group();
  group.name = 'ground';
  const byTile = (polygon) => tileKey(...xz(polygon[0][0]), GROUND_TILE);
  const all = () => 'all'; // peu de polygones : une seule géométrie

  group.add(
    ...flatMeshes(context.lawns, layerMaterial(GROUND.lawn), ORDER.lawn, all),
    ...flatMeshes(context.woods, layerMaterial(GROUND.wood), ORDER.wood, byTile),
    ...pitchMeshes(context.pitches),
    ...flatMeshes(context.water.map((w) => w.polygon), waterMaterial(), ORDER.water, all),
    ...ribbonMeshes(context.roads.filter((r) => r.isPath), layerMaterial(GROUND.path), ORDER.path),
    ...ribbonMeshes(context.roads.filter((r) => !r.isPath), layerMaterial(GROUND.road), ORDER.road),
    ...bridgeDecks(context),
  );
  if (context.rails.length > 0) group.add(railLines(context.rails));

  const labels = streetLabels(context.roads, inside);
  for (const label of labels) group.add(label);
  return { group, labels };
}

// Test du pochoir : ne dessiner que sur les pixels du dessus du plateau.
// (Dans three.js, stencilWrite: true active le test du pochoir.)
const STENCIL_TEST = { stencilWrite: true, stencilRef: STENCIL_REF, stencilFunc: EqualStencilFunc };

function layerMaterial(color) {
  return new MeshBasicMaterial({ color, depthWrite: false, side: DoubleSide, ...STENCIL_TEST });
}

/**
 * L'eau : une teinte unie, avec de légères rides peintes par le GPU (comme les
 * fenêtres, voir facadeMaterial.js). Elles s'effacent avec la distance.
 */
function waterMaterial() {
  const material = layerMaterial(GROUND.water);
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = `varying vec2 vGround;\n${shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n  vGround = position.xz;')}`;
    shader.fragmentShader = `varying vec2 vGround;\n${shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
  float wave = sin(vGround.y * 0.55 + 1.7 * sin(vGround.x * 0.11) + 0.9 * sin(vGround.x * 0.27 + vGround.y * 0.05));
  float near = 1.0 - smoothstep(0.35, 1.2, fwidth(vGround.y) * 0.55);
  diffuseColor.rgb *= 1.0 + near * (0.055 * smoothstep(0.80, 0.98, wave) - 0.02 * smoothstep(-0.4, -1.0, wave));`)}`;
  };
  return material;
}

/** [lng, lat] → [x, z] en mètres */
function xz([lng, lat]) {
  const { x, z } = toLocal(lng, lat);
  return [x, z];
}

/** Range des tableaux de sommets par clé de tuile, puis en fait des Mesh (un par tuile). */
function tiledMeshes(byKey, material, order) {
  return [...byKey.values()].filter((positions) => positions.length > 0).map((positions) => {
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
function flatMeshes(polygons, material, order, keyOf) {
  const byKey = new Map();
  for (const polygon of polygons) {
    const [contour, ...holes] = polygon.map(projectRing).filter((r) => r.length >= 3);
    if (!contour) continue;
    const positions = bucket(byKey, keyOf(polygon));
    const triangles = ShapeUtils.triangulateShape(contour, holes);
    const points = [contour, ...holes].flat();
    for (const tri of triangles) for (const i of tri) positions.push(points[i].x, 0, points[i].y);
  }
  return tiledMeshes(byKey, material, order);
}

function pitchMeshes(pitches) {
  const byColor = new Map();
  for (const { polygon, kind } of pitches) {
    bucket(byColor, PITCHES.find(([pattern]) => pattern.test(kind))[1]).push(polygon);
  }
  return [...byColor].flatMap(([color, polygons]) => flatMeshes(polygons, layerMaterial(color), ORDER.pitch, () => 'all'));
}

/**
 * Chaussées et allées : chaque tronçon devient un ruban de la largeur de la
 * voie. Aux sommets, on ajoute un petit disque (un octogone) : sans lui, on
 * verrait une encoche à chaque virage, là où deux rectangles se rejoignent.
 */
function ribbonMeshes(roads, material, order, extraWidth = 0) {
  const byKey = new Map();
  for (const road of roads) {
    const pts = road.coords.map(([lng, lat]) => toLocal(lng, lat));
    // Un tronçon (d'un carrefour au suivant) est court : sa tuile est celle de son début.
    const positions = bucket(byKey, tileKey(pts[0].x, pts[0].z, GROUND_TILE));
    const half = road.width / 2 + extraWidth;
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
      const end = i === 0 || i === pts.length - 1;
      if (end ? extraWidth === 0 : turns(pts[i - 1], pts[i], pts[i + 1])) addDisc(positions, pts[i], half);
    }
  }
  return tiledMeshes(byKey, material, order);
}

/**
 * Le dessus des ponts, posé sur l'eau et sous les chaussées. Il est dessiné
 * deux fois : d'abord sa couleur, puis un « masque » invisible qui n'écrit que
 * la profondeur. Sans ce masque, on verrait les murs des quais à travers le pont.
 */
function bridgeDecks({ bridges, roads }) {
  const onBridge = roads.filter((r) => r.onBridge);
  const deck = layerMaterial(GROUND.pavement);
  const mask = new MeshBasicMaterial({
    colorWrite: false, side: DoubleSide, ...STENCIL_TEST,
    // Légèrement en retrait, pour ne pas manger le nom du pont écrit à la même hauteur
    polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 8,
  });
  return [[deck, ORDER.bridge], [mask, ORDER.bridgeMask]].flatMap(([material, order]) => [
    ...flatMeshes(bridges, material, order, () => 'all'),
    ...ribbonMeshes(onBridge, material, order, BRIDGE_SIDEWALK),
  ]);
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

/** Voies ferrées : un trait par voie, comme sur un plan. */
function railLines(rails) {
  const positions = [];
  for (const line of rails) {
    for (let i = 0; i < line.length - 1; i++) {
      const [ax, az] = xz(line[i]), [bx, bz] = xz(line[i + 1]);
      positions.push(ax, 0, az, bx, 0, bz);
    }
  }
  const mesh = new LineSegments(geometry(positions), new LineBasicMaterial({ color: 0x8f8a80, depthWrite: false, ...STENCIL_TEST }));
  mesh.renderOrder = ORDER.rail;
  return mesh;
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
  PLE: 'Passerelle', PARV: 'Parvis', JARD: 'Jardin', SQUA: 'Square', PRV: 'Parvis', FG: 'Faubourg', ST: 'Saint', STE: 'Sainte',
  GD: 'Grand', GDE: 'Grande', PT: 'Petit', PTS: 'Petits', PTES: 'Petites',
};
// Ces noms arrivent en majuscules, sans accents. On les remet au moins sur les ponts de Paris.
const ACCENTS = { Archeveche: 'Archevêché', Iena: 'Iéna', Leopold: 'Léopold', Sedar: 'Sédar' };
const ROMAN = /^(I|II|III|IV|VI{0,3}|IX|XI{0,3}|XIV|XVI{0,3})$/; // « Alexandre III », « Henri IV »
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
      if (i > 0 && ROMAN.test(word)) return word;
      return word
        .toLowerCase()
        .split(/([-'’])/)
        .map((part) => (SMALL_WORDS.has(part) && i > 0 ? part : part.charAt(0).toUpperCase() + part.slice(1)))
        .map((part) => ACCENTS[part] ?? part)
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
  ctx.fillStyle = GROUND.label;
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
  mesh.renderOrder = ORDER.label; // après les chaussées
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
