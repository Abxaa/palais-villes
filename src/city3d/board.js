// Le plateau : le quartier découpé comme une tuile de jeu de plateau, posé sur
// une table.
//
//   ┌───────────────┐  dessus : la surface du quartier (sol, rues, eau…)
//   │   quartier    │
//   ├───────────────┤  socle : bande de pierre, puis terre, plus sombre en bas
//   └───────────────┘
//   ═════════════════  table, avec une ombre douce sous le plateau
//
// Découper les rues, l'eau et la végétation exactement au contour du quartier
// demanderait de calculer l'intersection de milliers de polygones. On utilise
// à la place le « stencil buffer » du GPU, une sorte de pochoir : le dessus du
// plateau, dessiné en premier, marque ses pixels à l'écran. Les couches du sol
// ne sont ensuite dessinées que sur les pixels marqués (voir ground.js).

import {
  AlwaysStencilFunc, NotEqualStencilFunc, BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute, FrontSide, Group,
  Line, LineBasicMaterial, Mesh, MeshBasicMaterial, PlaneGeometry, ReplaceStencilOp, ShapeUtils,
  SRGBColorSpace, Vector2, Vector3,
} from 'three';
import { GROUND } from './palette.js';

export const BOARD_COLORS = {
  table: 0xe7e1d6,
  top: GROUND.pavement,   // trottoirs et places
  stone: new Color(0xd6cdbb),
  earth: new Color(0xa3845f),
  earthDark: new Color(0x6f573e),
  edge: 0x058e3f,         // liseré du dessus, vert de la palette de l'appli
  bottomEdge: 0x5a4632,
};

/** Valeur écrite dans le pochoir par le dessus du plateau. */
export const STENCIL_REF = 1;

/**
 * @param {Array<{ x: number, z: number }>} outline  contour du quartier, en mètres
 * @returns {{ group: Group, top: Mesh, thickness: number, bounds: { minX, maxX, minZ, maxZ }, size: number, outline: Array<{ x: number, z: number }> }}
 */
export function buildBoard(outline) {
  const ring = cleanRing(outline);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of ring) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
  const size = Math.max(maxX - minX, maxZ - minZ);
  // Épaisseur proportionnelle à la taille du quartier, comme une vraie tuile
  const thickness = Math.min(70, Math.max(25, size * 0.035));

  const group = new Group();
  group.name = 'board';
  const top = boardTop(ring);
  // Le trait du bas est dessiné avant le dessus : comme les couches du sol
  // n'écrivent pas de profondeur, on le verrait sinon à travers le plateau.
  const bottomEdge = outlineLine(ring, -thickness, BOARD_COLORS.bottomEdge);
  bottomEdge.renderOrder = -5.5;
  group.add(
    top,
    plinth(ring, thickness),
    outlineLine(ring, 0.3, BOARD_COLORS.edge),
    bottomEdge,
    table(thickness, (minX + maxX) / 2, (minZ + maxZ) / 2, size),
    shadow(ring, thickness, { minX, maxX, minZ, maxZ }),
  );
  // top : sa forme sert aussi aux ombres des bâtiments (scene3d.js)
  return { group, top, thickness, bounds: { minX, maxX, minZ, maxZ }, size, outline: ring };
}

/** Dessus du plateau : il colorie le sol et marque le pochoir. */
function boardTop(ring) {
  const shape = ring.map((p) => new Vector2(p.x, p.z));
  const positions = [];
  for (const tri of ShapeUtils.triangulateShape(shape, [])) {
    for (const i of tri) positions.push(shape[i].x, 0, shape[i].y);
  }
  const mesh = new Mesh(geometry(positions), new MeshBasicMaterial({
    color: BOARD_COLORS.top,
    // Les triangles issus de la triangulation peuvent être tournés vers le bas ;
    // three.js n'affiche par défaut que la face avant. DoubleSide : les deux.
    side: DoubleSide,
    depthWrite: false, // comme les autres couches du sol (voir ground.js)
    // Pochoir : partout où ce dessus est dessiné, on écrit STENCIL_REF.
    stencilWrite: true,
    stencilRef: STENCIL_REF,
    stencilFunc: AlwaysStencilFunc,
    stencilZPass: ReplaceStencilOp,
  }));
  mesh.renderOrder = -5; // avant les couches du sol, qui en dépendent
  return mesh;
}

/** Socle : les flancs du plateau, de y = 0 à y = -épaisseur. */
function plinth(ring, thickness) {
  const positions = [];
  const colors = [];
  // Trois bandes : pierre en haut, terre au milieu, terre sombre en bas
  const levels = [
    [0, BOARD_COLORS.stone],
    [-thickness * 0.18, BOARD_COLORS.stone],
    [-thickness * 0.18, BOARD_COLORS.earth],
    [-thickness, BOARD_COLORS.earthDark],
  ];
  // Les faces ne sont visibles que de l'extérieur (FrontSide) : on parcourt le
  // contour dans le sens qui les tourne vers l'extérieur.
  const ccw = signedArea(ring) > 0;
  for (let i = 0; i < ring.length; i++) {
    let a = ring[i];
    let b = ring[(i + 1) % ring.length];
    if (ccw) [a, b] = [b, a];
    for (let k = 0; k < levels.length; k += 2) {
      const [y1, c1] = levels[k];
      const [y2, c2] = levels[k + 1];
      positions.push(
        a.x, y2, a.z, b.x, y2, b.z, b.x, y1, b.z,
        a.x, y2, a.z, b.x, y1, b.z, a.x, y1, a.z,
      );
      for (const c of [c2, c2, c1, c2, c1, c1]) colors.push(c.r, c.g, c.b);
    }
  }
  const g = geometry(positions);
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return new Mesh(g, new MeshBasicMaterial({ vertexColors: true, side: FrontSide }));
}

function outlineLine(ring, y, color) {
  const points = [...ring, ring[0]].map((p) => new Vector3(p.x, y, p.z));
  return new Line(new BufferGeometry().setFromPoints(points), new LineBasicMaterial({ color }));
}

/** La table : un grand plan sous le plateau, qui se fond au loin dans le brouillard. */
function table(thickness, cx, cz, size) {
  const mesh = new Mesh(
    new PlaneGeometry(size * 12, size * 12).rotateX(-Math.PI / 2).translate(cx, -thickness - 0.5, cz),
    new MeshBasicMaterial({ color: BOARD_COLORS.table }),
  );
  mesh.renderOrder = -7;
  return mesh;
}

/**
 * Ombre douce sous le plateau. On dessine le contour du quartier dans un
 * canvas, flouté (filtre CSS « blur »), et on l'utilise comme texture
 * transparente posée sur la table, légèrement décalée (lumière venant du nord-ouest).
 */
function shadow(ring, thickness, { minX, maxX, minZ, maxZ }) {
  const margin = (maxX - minX + maxZ - minZ) * 0.08;
  const w = maxX - minX + 2 * margin;
  const h = maxZ - minZ + 2 * margin;
  const scale = 512 / Math.max(w, h); // pixels par mètre
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * scale);
  canvas.height = Math.ceil(h * scale);
  const ctx = canvas.getContext('2d');
  ctx.filter = `blur(${Math.round(margin * scale * 0.5)}px)`;
  ctx.fillStyle = 'rgba(60, 45, 30, 0.45)';
  ctx.beginPath();
  ring.forEach((p, i) => {
    const px = (p.x - minX + margin) * scale;
    const pz = (p.z - minZ + margin) * scale;
    if (i === 0) ctx.moveTo(px, pz);
    else ctx.lineTo(px, pz);
  });
  ctx.closePath();
  ctx.fill();

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  // Plan couché : son haut (v = 1) doit correspondre au nord (z = minZ).
  const mesh = new Mesh(
    new PlaneGeometry(w, h).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({
      map: texture, transparent: true, depthWrite: false,
      // Les objets transparents sont dessinés après tous les autres. Le sol du
      // plateau n'écrivant pas de profondeur, l'ombre passerait par-dessus et
      // l'assombrirait. Le pochoir l'en empêche : pas d'ombre là où est le plateau.
      stencilWrite: true, stencilRef: STENCIL_REF, stencilFunc: NotEqualStencilFunc,
    }),
  );
  const offset = thickness * 0.6;
  mesh.position.set(minX - margin + w / 2 + offset, -thickness - 0.4, minZ - margin + h / 2 + offset);
  mesh.renderOrder = -6;
  return mesh;
}

/** Supprime le point de fermeture et les doublons. */
function cleanRing(outline) {
  const out = [];
  for (const p of outline) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(last.x - p.x, last.z - p.z) > 0.01) out.push(p);
  }
  if (out.length > 1 && Math.hypot(out[0].x - out.at(-1).x, out[0].z - out.at(-1).z) < 0.01) out.pop();
  return out;
}

function signedArea(ring) {
  let area = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    area += a.x * b.z - b.x * a.z;
  }
  return area / 2;
}

function geometry(positions) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  return g;
}
