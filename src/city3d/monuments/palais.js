// Palais, musées et grands équipements. Repère : la façade principale est
// tournée vers +z.

import { PATTERNS } from './kit.js';

const STONE = 0xfaf0dc;
const STONE_DARK = 0xe6d8bd;
const SLATE = 0x7d8a98;
const ZINC = 0xa3b0bd;
const COPPER = 0x9cc9b4;     // cuivre verdi
const DARK = 0x6a6660;
const GOLD = 0xe3b44c;
const GLASS = 0xc3dfe8;
const GLASS_LINE = 0x7fa0ae;
const WHITE = 0xffffff;

export function operaGarnier(m) {
  // --- Façade : arcades, puis la loggia et ses colonnes jumelées
  m.paint(STONE).box(0, 0, 55, 68, 29, 23);
  m.paint(DARK);
  for (let k = -3; k <= 3; k++) m.opening(k * 8.4, 0.4, 66.5, 5, 9, 'z+');
  m.paint(STONE_DARK).box(0, 10.6, 56, 69.4, 1.8, 24);
  m.paint(0x8d6f63);
  for (let k = -3; k <= 3; k++) m.opening(k * 8.4, 13, 66.5, 5.2, 9.6, 'z+', 'flat');
  m.paint(STONE);
  for (let k = -4; k <= 3; k++) m.columns(k * 8.4 + 3.3, 68, k * 8.4 + 5.1, 68, 2, 12.4, 11, 0.6);
  m.paint(STONE_DARK).box(0, 23.4, 57, 70, 5.6, 25.4).paint(GOLD).box(0, 26.6, 69.9, 58, 0.9, 0.4, { edges: false });
  // Avant-corps aux deux bouts, avec leurs groupes dorés
  for (const x of [-29.5, 29.5]) {
    m.paint(STONE).box(x, 0, 67, 11, 28.5, 5);
    m.paint(DARK).opening(x, 0.4, 69.5, 4.6, 9, 'z+');
    m.paint(GOLD).statue(x, 32, 64, 8.5).statue(x - 2.6, 32, 64.5, 6).statue(x + 2.6, 32, 64.5, 6);
    m.paint(STONE_DARK).box(x, 28.5, 64.5, 10, 3.5, 8);
  }
  // --- Corps du bâtiment
  m.paint(STONE).box(0, 0, 0, 60, 25, 88, { front: PATTERNS.palace }).paint(ZINC).box(0, 25, 12, 58, 1, 64, { edges: false });
  m.paint(STONE).box(0, 0, -55, 52, 22, 22, { front: PATTERNS.palace }).paint(ZINC).taper(0, 22, -55, 52, 22, 5, 44, 14);
  // Pavillons ronds, sur les côtés
  for (const x of [-37, 37]) {
    m.paint(STONE).box(x, 0, 4, 18, 18, 20).cylinder(x * 1.14, 0, 4, 9.5, 20, { sides: 16 });
    m.paint(COPPER).dome(x * 1.14, 20, 4, 9.8, 8, { sides: 16, steps: 5, ribs: 8 });
  }
  // --- La coupole de la salle, en cuivre vert, et sa couronne dorée
  m.paint(STONE).cylinder(0, 26, -3.5, 18.5, 8, { sides: 28 });
  m.paint(STONE_DARK).cylinder(0, 33, -3.5, 19.4, 1.6, { sides: 28 });
  m.paint(COPPER).ink(0x6d9c86).dome(0, 34.6, -3.5, 18, 11, { sides: 28, steps: 6, ribs: 14, open: 3 });
  m.ink(0x6b5a44).paint(GOLD).cylinder(0, 45.2, -3.5, 3.2, 2.6, { sides: 12 }).dome(0, 47.8, -3.5, 2.8, 2.6, { sides: 12, steps: 3 });
  // --- La cage de scène et son grand pignon, surmonté d'Apollon
  m.paint(STONE).box(0, 0, -34, 54, 43, 30);
  m.paint(ZINC).gable(0, 43, -34, 56, 32, 14, { gable: STONE });
  m.paint(COPPER).box(0, 56.4, -34, 2, 1.2, 32, { edges: false });
  m.paint(GOLD).statue(0, 57, -18.6, 8);
  for (const x of [-26, 26]) m.paint(GOLD).statue(x, 44, -18.6, 5);
}

export function centrePompidou(m) {
  const w = 160, h = 42, d = 46;
  m.ink(0x9aa3ab);
  // Le bâtiment de verre, à l'intérieur de sa charpente
  m.paint(0xd3dfe6).box(0, 0, 0, w - 4, h, d, { front: PATTERNS.glass });
  m.paint(0xe9ebec).box(0, h, 0, w - 4, 0.8, d);

  // La charpente blanche, sur les deux grandes façades
  m.paint(WHITE);
  for (const z of [d / 2 + 5, -d / 2 - 5]) {
    for (let k = 0; k <= 13; k++) {
      const x = -w / 2 + (k * w) / 13;
      m.beam([x, 0, z], [x, h + 1, z], 0.8);
      if (k < 13) {
        for (let f = 1; f <= 6; f++) {
          m.beam([x, f * 7, z], [x + w / 13, f * 7, z], 0.45);
          if ((k + f) % 2 === 0) m.beam([x, f * 7 - 7, z], [x + w / 13, f * 7, z], 0.22);
          else m.beam([x + w / 13, f * 7 - 7, z], [x, f * 7, z], 0.22);
        }
      }
    }
  }
  // Côté place : la « chenille », le tube des escaliers mécaniques, qui monte en zigzag
  const z = d / 2 + 9;
  const steps = [[-66, 7], [-56, 7], [-36, 14], [-26, 14], [-6, 21], [4, 21], [24, 28], [34, 28], [54, 35.5], [72, 35.5]];
  for (let i = 0; i < steps.length - 1; i++) {
    const a = [...steps[i], z], b = [...steps[i + 1], z];
    m.paint(0xdf4b41).beam([a[0], a[1] - 1.1, z], [b[0], b[1] - 1.1, z], 2.7);
    m.paint(0xdcebf0).beam([a[0], a[1] + 0.7, z], [b[0], b[1] + 0.7, z], 3);
  }
  m.paint(0xdf4b41).beam([-66, 0, z], [-66, 7, z], 2.6);

  // Côté rue : les tuyaux de couleur. Bleu pour l'air, vert pour l'eau,
  // jaune pour l'électricité, rouge pour les ascenseurs.
  const pipes = [0x3f7fc1, 0x3f7fc1, 0x4ba36a, 0x3f7fc1, 0xf0bd3c, 0x3f7fc1, 0x4ba36a, 0x3f7fc1, 0xf0bd3c, 0x3f7fc1, 0x4ba36a, 0x3f7fc1];
  pipes.forEach((color, k) => {
    const x = -w / 2 + 14 + k * 11.6;
    const r = color === 0x3f7fc1 ? 1.9 : 1.1;
    m.paint(color).cylinder(x, 0, -d / 2 - 8, r, h - (k % 3) * 5, { sides: 8 });
    if (color === 0x3f7fc1) m.cylinder(x + 4.4, 5, -d / 2 - 8, 1.3, h - 9, { sides: 8 });
  });
  for (const x of [-48, 22]) m.paint(0xd84238).box(x, 0, -d / 2 - 8, 6, h + 5, 5);
  // Sur le toit : gaines et tours de refroidissement
  for (const x of [-60, -30, 0, 32, 62]) m.paint(x % 60 === 0 ? 0x3f7fc1 : 0xf4f5f5).box(x, h + 0.8, -10, 12, 4.4, 12);
  m.paint(0xf4f5f5);
  for (const x of [-46, 14, 48]) m.cylinder(x, h + 0.8, 8, 2.6, 5, { sides: 10 });
}

export function pyramideDuLouvre(m) {
  glassPyramid(m, 0, 0, 35.4, 21.6, 8);
  for (const [x, z] of [[0, 47], [-46, 0], [0, -46]]) glassPyramid(m, x, z, 9, 6, 3);
}

/** Pyramide de verre et son quadrillage de losanges. */
function glassPyramid(m, x, z, side, h, cells) {
  m.paint(GLASS).ink(GLASS_LINE);
  const c = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([sx, sz]) => [x + (sx * side) / 2, 0.2, z + (sz * side) / 2]);
  const top = [x, h, z];
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  c.forEach((a, i) => {
    const b = c[(i + 1) % 4];
    m.tri(a, b, top).edge(a, top).edge(a, b);
    // Deux familles de traits, parallèles aux arêtes de la face
    for (let k = 1; k < cells; k++) {
      const t = k / cells;
      m.edge(mix(a, b, t), mix(a, top, t)).edge(mix(a, b, t), mix(b, top, 1 - t));
    }
  });
}

/** Hôtel de Ville : les données fournissent le corps ; on ajoute campanile et pavillons aux grands toits d'ardoise. */
export function hotelDeVille(m) {
  const front = 40;
  for (const x of [-62, 62]) {
    pavilion(x, front - 7, 17, 17, 30, 15);
    pavilion(x, -front + 8, 17, 17, 30, 15);
  }
  for (const x of [-24, 24]) pavilion(x, front - 5, 13, 14, 31, 16);
  // Corps central : l'horloge et le campanile
  m.paint(STONE).box(0, 0, front - 3, 34, 31, 15, { front: PATTERNS.palace });
  m.paint(SLATE).taper(0, 31, front - 3, 34, 15, 9, 27, 7);
  m.paint(STONE).box(0, 31, front + 3, 9, 10, 4).pediment(0, 41, front + 3, 10, 3.6, 4);
  m.paint(WHITE).disc(0, 36.2, front + 5, 2.7);
  m.paint(STONE).cylinder(0, 40, front - 4, 3.6, 7, { sides: 8 });
  m.paint(SLATE).dome(0, 47, front - 4, 3.7, 3.4, { sides: 8, steps: 3 }).cone(0, 50, front - 4, 1.5, 7);

  function pavilion(x, z, w, d, h, roof) {
    m.paint(STONE).box(x, 0, z, w, h, d, { front: PATTERNS.palace });
    m.paint(STONE_DARK).box(x, h, z, w + 1, 1, d + 1);
    m.paint(SLATE).taper(x, h + 1, z, w, d, roof, w * 0.5, d * 0.32);
    for (const s of [-1, 1]) m.paint(STONE_DARK).box(x + s * w * 0.4, h, z, 1.6, roof + 1, 3);
  }
}

export function museeOrsay(m) {
  // Côté Seine : l'ancienne gare, ses sept arcades et ses deux horloges
  m.paint(STONE).box(0, 0, 27, 168, 21, 17);
  m.paint(GLASS);
  for (let k = -3; k <= 3; k++) m.opening(k * 13.6, 2, 35.5, 9.4, 16, 'z+');
  m.paint(STONE_DARK).box(0, 21, 27, 169, 1.4, 18);
  m.paint(SLATE).taper(0, 22.4, 27, 166, 16, 7, 160, 7);
  for (const x of [-60, 60]) {
    m.paint(STONE).box(x, 0, 28, 21, 29, 19);
    m.paint(GLASS).opening(x, 2, 37.5, 9, 13, 'z+');
    m.paint(STONE_DARK).disc(x, 22.5, 37.5, 5.2).paint(WHITE).disc(x, 22.5, 37.7, 4.3);
    m.paint(DARK).beam([x, 22.5, 38], [x, 25.6, 38], 0.5).beam([x, 22.5, 38], [x + 2.2, 21.4, 38], 0.5);
    m.paint(SLATE).taper(x, 29, 28, 21, 19, 10, 13, 8);
  }
  // La grande nef de verre, voûtée
  vault(m, { z: -4, length: 140, half: 21, y: 18, h: 15, cells: 14 });
  m.paint(STONE).box(0, 0, -4, 140, 18, 45);
  // Côté rue de Lille : l'ancien hôtel
  m.paint(STONE).box(0, 0, -31, 168, 22, 14, { front: PATTERNS.palace });
  m.paint(SLATE).taper(0, 22, -31, 168, 14, 7, 160, 6);
  for (const x of [-77, 77]) m.paint(STONE).box(x, 0, -2, 14, 22, 62, { front: PATTERNS.palace }).paint(SLATE).taper(x, 22, -2, 14, 62, 6, 6, 54);
}

/** Voûte de verre le long de l'axe x. */
function vault(m, { x = 0, z = 0, length, half, y, h, cells, steps = 10 }) {
  m.paint(GLASS).ink(GLASS_LINE);
  const at = (t, u) => [x - length / 2 + length * u, y + Math.sin(t * Math.PI) * h, z + Math.cos(t * Math.PI) * half];
  for (let k = 0; k < steps; k++) {
    const [a, b] = [k / steps, (k + 1) / steps];
    m.quad(at(a, 0), at(a, 1), at(b, 1), at(b, 0));
    for (let c = 0; c <= cells; c++) m.edge(at(a, c / cells), at(b, c / cells));
    if (k % 2 === 0) m.edge(at(a, 0), at(a, 1));
    // Les deux pignons vitrés
    m.tri(at(b, 0), [x - length / 2, y, z], at(a, 0)).tri(at(a, 1), [x + length / 2, y, z], at(b, 1));
  }
  m.ink(0x6b5a44);
}

/** Grand Palais : les données fournissent les murs ; on ajoute la verrière, la coupole et les quadriges. */
export function grandPalais(m) {
  vault(m, { x: 0, z: 0, length: 196, half: 25, y: 25.5, h: 13, cells: 22 });
  // Croisillon vers l'ouest : la même voûte, tournée d'un quart de tour
  m.paint(GLASS).ink(GLASS_LINE);
  const at = (t, u) => [Math.cos(t * Math.PI) * 23, 25.5 + Math.sin(t * Math.PI) * 12.6, -78 + 70 * u];
  for (let k = 0; k < 10; k++) {
    const [a, b] = [k / 10, (k + 1) / 10];
    m.quad(at(a, 1), at(a, 0), at(b, 0), at(b, 1));
    for (let c = 0; c <= 7; c++) m.edge(at(a, c / 7), at(b, c / 7));
    m.tri(at(a, 0), [0, 25.5, -78], at(b, 0));
  }
  // La coupole, à la croisée
  m.paint(0x9fc3b4).cylinder(0, 34, 0, 19, 6, { sides: 28 });
  m.paint(GLASS).dome(0, 40, 0, 18, 12, { sides: 28, steps: 6, ribs: 14, open: 4 });
  m.paint(0x9fc3b4).cylinder(0, 51.6, 0, 4, 4, { sides: 12 }).dome(0, 55.6, 0, 3.8, 3, { sides: 12, steps: 3 });
  m.ink(0x6b5a44).edge([0, 58, 0], [0, 70, 0]);
  // Le drapeau, visible des deux côtés
  for (const [k, color] of [[0, 0x2f4d9e], [1, WHITE], [2, 0xd63a3a]]) {
    const a = [k * 2.4, 64.5, 0], b = [(k + 1) * 2.4, 64.5, 0], c = [(k + 1) * 2.4, 69.5, 0], d = [k * 2.4, 69.5, 0];
    m.paint(color).quad(a, b, c, d).quad(b, a, d, c);
  }
  // Façade principale, avenue Winston-Churchill : portique et colonnade
  m.paint(STONE).box(0, 0, 46, 44, 29, 10);
  m.paint(DARK);
  for (const x of [-11, 0, 11]) m.opening(x, 2, 51, 7.6, 19, 'z+');
  m.paint(STONE).columns(-17.5, 53, 17.5, 53, 4, 2, 19, 1.3, { sides: 9 });
  m.paint(STONE_DARK).box(0, 21, 52, 45, 4, 5);
  for (const s of [-1, 1]) m.paint(STONE).columns(s * 28, 48, s * 100, 48, 17, 4, 15, 0.9);
  // Quadriges de bronze, aux deux angles
  m.paint(0x7fa593);
  for (const x of [-104, 104]) m.box(x, 27, 42, 5, 4, 8, { edges: false }).statue(x, 30, 42, 8);
}
