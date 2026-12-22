// Les arbres du plateau : de petits arbres de maquette, une boule sur un tronc.
//
// Tous les arbres partagent la même forme. Plutôt que de la copier 6000 fois,
// on utilise un InstancedMesh : la forme est envoyée une seule fois au GPU, avec
// une liste « position, taille, couleur » par arbre. Un seul ordre de dessin
// suffit alors pour des centaines d'arbres.

import {
  BufferGeometry, CylinderGeometry, Float32BufferAttribute, IcosahedronGeometry, InstancedMesh, Matrix4,
  MeshLambertMaterial, Quaternion, Vector3,
} from 'three';
import { TREES, TRUNK } from './palette.js';
import { pointInRing } from '../utils/geo.js';
import { toLocal } from './projection.js';
import { tileKey } from './wireframe.js';
import { hash } from './buildingsLoader.js';

const SPACING = 8.5;     // m entre deux arbres
const MAX_TREES = 6500;  // plafond : sur un très grand parc, on les espace davantage
const TILE = 400;        // m : les arbres sont rangés par tuiles, comme les bâtiments

/**
 * @param {number[][][][]} zones  polygones plantés d'arbres, en [lng, lat]
 * @param {(x: number, z: number) => boolean} inside  ce point est-il sur le plateau ?
 * @param {(x: number, z: number) => object | null} buildingAt  quel bâtiment y a-t-il là ?
 * @returns {InstancedMesh[]}  un par tuile
 */
export function buildTrees(zones, inside, buildingAt) {
  const spots = plant(zones, inside, buildingAt);
  const tiles = new Map();
  for (const spot of spots) {
    const key = tileKey(spot.x, spot.z, TILE);
    if (!tiles.has(key)) tiles.set(key, []);
    tiles.get(key).push(spot);
  }

  const geometry = treeGeometry();
  const material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const matrix = new Matrix4(), position = new Vector3(), turn = new Quaternion(), size = new Vector3();
  const up = new Vector3(0, 1, 0);

  return [...tiles.values()].map((list) => {
    const mesh = new InstancedMesh(geometry, material, list.length);
    list.forEach(({ x, z }, i) => {
      const r = hash(x, z), s = hash(z, x);
      const height = 7.5 + r * 5;
      position.set(x, 0, z);
      turn.setFromAxisAngle(up, s * Math.PI * 2);
      size.set(height * (0.9 + s * 0.35), height, height * (0.9 + s * 0.35));
      mesh.setMatrixAt(i, matrix.compose(position, turn, size));
      mesh.setColorAt(i, TREES[Math.floor(s * 997) % TREES.length]);
    });
    mesh.computeBoundingSphere(); // pour savoir si la tuile est à l'écran, et à quelle distance
    mesh.castShadow = true;
    return mesh;
  });
}

/** Où planter ? On sème sur une grille un peu irrégulière, en gardant l'écart voulu entre les arbres. */
function plant(zones, inside, buildingAt) {
  const prepared = zones.map((polygon) => {
    const rings = polygon.map((ring) => ring.map(([lng, lat]) => {
      const { x, z } = toLocal(lng, lat);
      return [x, z];
    }));
    const xs = rings[0].map((p) => p[0]), zs = rings[0].map((p) => p[1]);
    const box = { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
    return { rings, box, area: areaOf(rings[0]) };
  });
  const total = prepared.reduce((sum, zone) => sum + zone.area, 0);
  const spacing = Math.max(SPACING, Math.sqrt(total / MAX_TREES));

  const spots = [];
  // Grille de voisinage : une case ne contient que quelques arbres, il suffit
  // de regarder les 9 cases autour pour savoir si un autre est trop près.
  const taken = new Map();
  const cell = (x, z) => Math.floor(x / spacing) * 100_000 + Math.floor(z / spacing);
  const tooClose = (x, z) => {
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (const p of taken.get(cell(x + i * spacing, z + j * spacing)) ?? []) {
          if ((p.x - x) ** 2 + (p.z - z) ** 2 < spacing * spacing * 0.72) return true;
        }
      }
    }
    return false;
  };

  for (const { rings, box, area } of prepared) {
    const [outer, ...holes] = rings;
    // Une haie est une bande étroite, où une grille large ne tomberait sur
    // rien : on y cherche des places bien plus finement.
    const step = area < 1500 ? spacing / 3 : spacing * 0.8;
    for (let gx = Math.floor(box.minX / step); gx <= box.maxX / step; gx++) {
      for (let gz = Math.floor(box.minZ / step); gz <= box.maxZ / step; gz++) {
        const x = (gx + hash(gx, gz) * 0.8) * step;
        const z = (gz + hash(gz + 7, gx) * 0.8) * step;
        // Les questions les plus rapides d'abord : elles écartent déjà presque tout.
        if (!inside(x, z) || tooClose(x, z)) continue;
        if (!pointInRing([x, z], outer) || holes.some((hole) => pointInRing([x, z], hole))) continue;
        if (buildingAt(x, z)) continue;
        const spot = { x, z };
        spots.push(spot);
        const key = cell(x, z);
        if (taken.has(key)) taken.get(key).push(spot);
        else taken.set(key, [spot]);
      }
    }
  }
  return spots;
}

function areaOf(ring) {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return Math.abs(area / 2);
}

/** Un arbre de hauteur 1 : un tronc à quatre côtés et une boule à facettes. */
function treeGeometry() {
  const crown = new IcosahedronGeometry(0.33, 0).scale(1, 1.02, 1).translate(0, 0.66, 0);
  const trunk = new CylinderGeometry(0.028, 0.036, 0.4, 4, 1, true).translate(0, 0.2, 0).toNonIndexed();
  const positions = [];
  const colors = [];
  for (const [part, color] of [[crown, { r: 1, g: 1, b: 1 }], [trunk, TRUNK]]) {
    const p = part.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      positions.push(p.getX(i), p.getY(i), p.getZ(i));
      // Le bas de la boule est un peu plus sombre : l'arbre prend du volume.
      const shade = part === crown ? 0.82 + 0.22 * ((p.getY(i) - 0.33) / 0.66) : 1;
      colors.push(color.r * shade, color.g * shade, color.b * shade);
    }
    part.dispose();
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return geometry;
}
