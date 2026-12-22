// Les grandes églises de Paris, et les deux « temples » qui leur ressemblent
// (Panthéon, Madeleine). Repère : la façade principale est tournée vers +z.

import { PATTERNS } from './kit.js';

const STONE = 0xfaf0dc;
const STONE_DARK = 0xe6d8bd;
const LEAD = 0x8d9aa7;       // toits de plomb et d'ardoise
const LEAD_DARK = 0x76838f;
const DARK = 0x6a6660;       // portes et ouvertures
const GLASS = 0x6f86a8;      // vitraux
const GOLD = 0xe3b44c;
const WHITE = 0xffffff;
const GREEN_BRONZE = 0x7fa593;

export function notreDame(m) {
  // --- Façade et tours
  m.paint(STONE).box(0, 0, 58.5, 49, 45, 17.5);
  for (const x of [-16.6, 16.6]) {
    m.paint(STONE).box(x, 45, 58.5, 15.8, 24, 16.5);
    m.paint(STONE_DARK).box(x, 68.6, 58.5, 17, 1.4, 17.6);
    m.paint(DARK);
    for (const d of [-3.4, 3.4]) {
      m.opening(x + d, 47.5, 66.8, 3.4, 17, 'z+', 'pointed').opening(x + d, 47.5, 50.2, 3.4, 17, 'z-', 'pointed');
      m.opening(x + 7.9, 47.5, 58.5 + d, 3.4, 17, 'x+', 'pointed').opening(x - 7.9, 47.5, 58.5 + d, 3.4, 17, 'x-', 'pointed');
    }
  }
  // Galerie des rois et grande galerie : deux bandeaux
  m.paint(STONE_DARK).box(0, 19, 58.5, 50.4, 3.4, 18.7).box(0, 42, 58.5, 50.4, 3.2, 18.7);
  // Contreforts
  for (const x of [-24, -8.4, 8.4, 24]) m.paint(STONE).box(x, 0, 67.6, 2.6, 42, 2.4);
  // Portails, rosace et baies
  m.paint(DARK);
  for (const x of [-16.2, 0, 16.2]) m.opening(x, 0, 67.3, 8.6, 14.5, 'z+', 'pointed');
  m.paint(STONE_DARK).disc(0, 32, 67.4, 6).paint(GLASS).disc(0, 32, 67.6, 5.1);
  for (const x of [-16.2, 16.2]) m.opening(x - 2.3, 25, 67.3, 3.6, 13, 'z+', 'pointed').opening(x + 2.3, 25, 67.3, 3.6, 13, 'z+', 'pointed');

  // --- Bas-côtés, tribunes et vaisseau central : trois étages, du plus large au plus étroit
  church(m, { front: 49.8, back: -47, half: 21, y0: 0, y1: 12, color: STONE, front3d: PATTERNS.gothic });
  church(m, { front: 49.8, back: -47, half: 13.5, y0: 12, y1: 21, color: STONE });
  church(m, { front: 49.8, back: -47, half: 7.2, y0: 21, y1: 33, color: STONE, front3d: PATTERNS.gothic });
  m.paint(LEAD).gable(0, 33, 1.4, 15.6, 96.8, 10.5);
  // Chevet : la fin du toit s'arrondit en demi-cône
  roundEnd(m, -47, 7.8, 33, 10.5);

  // --- Transept
  m.paint(STONE).box(0, 0, -2.8, 52, 33, 14, { side: null });
  m.paint(LEAD).gable(0, 33, -2.8, 52, 14.6, 10.5, { axis: 'x', gable: STONE });
  for (const [x, side] of [[26, 'x+'], [-26, 'x-']]) {
    m.paint(DARK).opening(x, 0, -2.8, 6, 11, side, 'pointed');
    m.paint(STONE_DARK).disc(x, 23, -2.8, 6.4, side).paint(GLASS).disc(x * 1.005, 23, -2.8, 5.6, side);
  }

  // --- Arcs-boutants
  m.paint(STONE_DARK);
  for (const z of [42, 34, 26, 18, 10, -15, -23, -31, -39]) {
    for (const s of [-1, 1]) {
      m.box(s * 20.6, 12, z, 1.8, 11, 2, { edges: false });
      m.beam([s * 20.6, 21.5, z], [s * 7.4, 29.5, z], 1.1);
    }
  }
  for (let k = 1; k < 6; k++) {
    const a = Math.PI + (k / 6) * Math.PI; // éventail d'arcs-boutants autour du chevet
    const [c, s] = [Math.cos(a), Math.sin(a)];
    m.beam([c * 20.6, 12, -47 + s * 20.6], [c * 20.6, 22, -47 + s * 20.6], 1.8);
    m.beam([c * 20.6, 21.5, -47 + s * 20.6], [c * 7.4, 29.5, -47 + s * 7.4], 1.1);
  }

  // --- La flèche de Viollet-le-Duc, reconstruite à l'identique
  m.paint(LEAD_DARK).cylinder(0, 40, -2.8, 3.6, 13, { sides: 8, turn: Math.PI / 8 });
  m.cone(0, 53, -2.8, 3.9, 43).paint(GOLD).cylinder(0, 95, -2.8, 0.5, 1.8, { sides: 5 });
}

/** Vaisseau d'église : un long volume terminé par un demi-cercle (l'abside), côté -z. */
function church(m, { front, back, half, y0, y1, color, front3d = null }) {
  const points = [[-half, front], [half, front], [half, back]];
  const steps = 8;
  for (let k = 1; k < steps; k++) {
    const a = (k / steps) * Math.PI;
    points.push([Math.cos(a) * half, back - Math.sin(a) * half]);
  }
  points.push([-half, back]);
  m.paint(color).prism(points, y0, y1, { front: front3d });
}

/** Demi-cône au bout d'un toit. */
function roundEnd(m, z, r, y, h) {
  const steps = 8;
  for (let k = 0; k < steps; k++) {
    const a = (k / steps) * Math.PI, b = ((k + 1) / steps) * Math.PI;
    m.tri([Math.cos(b) * r, y, z - Math.sin(b) * r], [Math.cos(a) * r, y, z - Math.sin(a) * r], [0, y + h, z]);
  }
}

export function sacreCoeur(m) {
  const stone = WHITE;
  // Corps de l'église, en croix, avec une abside au nord
  m.paint(0xfbf7ee).box(0, 0, 8, 38, 21, 56, { front: PATTERNS.gothic });
  m.box(0, 0, 12, 50, 19, 25, { front: PATTERNS.gothic });
  m.cylinder(0, 0, -20, 20, 18, { sides: 20 }).paint(0xe9e6df).cone(0, 18, -20, 20, 7, { sides: 20, ribs: 10 });
  m.paint(0xe4e2dc).gable(0, 21, 8, 36, 54, 5);

  // Porche à trois arches, et les deux statues équestres
  m.paint(stone).archWall(0, 0, 38, 34, 13, 8, [-10.5, 0, 10.5].map((at) => ({ at, width: 7, height: 10.5 })));
  m.paint(DARK).opening(0, 0, 34, 7, 10, 'z+').opening(-10.5, 0, 34, 7, 10, 'z+').opening(10.5, 0, 34, 7, 10, 'z+');
  m.paint(GREEN_BRONZE);
  for (const x of [-13, 13]) m.statue(x, 13, 40.5, 6.5).box(x, 13, 40.5, 1.8, 2.8, 5, { edges: false });
  // Pignon central et sa niche
  m.paint(stone).box(0, 13, 34.5, 16, 13, 4).gable(0, 26, 34.5, 16, 4, 6, { gable: stone });
  m.paint(STONE_DARK).opening(0, 15, 36.6, 6, 11, 'z+').paint(stone).statue(0, 15.5, 37, 6.5);
  for (const x of [-15, 15]) m.paint(stone).cylinder(x, 13, 35.5, 2.2, 7, { sides: 8 }).cone(x, 20, 35.5, 2.4, 5);

  // Quatre petites coupoles autour de la grande
  for (const x of [-13.5, 13.5]) for (const z of [-1.5, 25.5]) ovalDome(m, x, 20, z, 5.2, 10, 13);
  // Grande coupole
  m.paint(stone).cylinder(0, 20, 12, 12, 7, { sides: 24 });
  ovalDome(m, 0, 27, 12, 10, 19, 27, 24);

  // Campanile, à l'arrière
  m.paint(stone).box(-3.6, 0, -48, 12, 56, 12);
  m.paint(DARK);
  for (const [dx, dz, side] of [[0, 6, 'z+'], [0, -6, 'z-'], [6, 0, 'x+'], [-6, 0, 'x-']]) {
    m.opening(-3.6 + dx, 38, -48 + dz, 5.5, 14, side);
  }
  m.paint(STONE_DARK).box(-3.6, 55, -48, 13.4, 1.4, 13.4);
  ovalDome(m, -3.6, 56, -48, 5, 8, 15);
}

/** Coupole allongée du Sacré-Cœur : un tambour percé de baies, un œuf de pierre, un lanternon. */
function ovalDome(m, x, y, z, r, drum, h, sides = 16) {
  m.paint(WHITE).cylinder(x, y, z, r, drum, { sides });
  m.paint(0x8c8a86);
  for (let k = 0; k < sides; k += 2) {
    const a = ((k + 0.5) / sides) * Math.PI * 2;
    const w = Math.min(0.9, r * 0.17);
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const at = (u, v) => [x + s * r * 1.012 + c * u, y + v, z + c * r * 1.012 - s * u];
    m.quad(at(-w, drum * 0.24), at(w, drum * 0.24), at(w, drum * 0.86), at(-w, drum * 0.86));
  }
  m.paint(STONE_DARK).cylinder(x, y + drum - 0.8, z, r * 1.08, 0.9, { sides });
  // Profil de l'œuf : d'abord presque droit, puis de plus en plus fermé
  const profile = [[1, 0], [0.99, 0.18], [0.93, 0.38], [0.8, 0.58], [0.6, 0.76], [0.34, 0.91], [0.16, 0.97]];
  m.paint(WHITE).lathe(x, z, profile.map(([a, b]) => [a * r, y + drum + b * h]), { sides, ribs: sides / 2 });
  m.cylinder(x, y + drum + h * 0.95, z, r * 0.17, h * 0.16, { sides: 8 }).cone(x, y + drum + h * 1.11, z, r * 0.2, h * 0.16);
}

export function sainteChapelle(m) {
  const half = 8.2;
  const points = [[-half, 18], [half, 18], [half, -13], [half * 0.72, -18], [0, -20.5], [-half * 0.72, -18], [-half, -13]];
  m.paint(STONE).prism(points, 0, 29);
  // Les célèbres vitraux : de hautes baies bleutées entre des contreforts très fins
  for (const z of [13.5, 6, -1.5, -9]) {
    for (const [x, side, out] of [[half, 'x+', 1], [-half, 'x-', -1]]) {
      m.paint(0x6278b8).opening(x, 11, z, 5, 16.5, side, 'pointed');
      m.paint(DARK).opening(x, 2, z, 3.4, 6, side, 'pointed');
      m.paint(STONE_DARK).box(x + out * 0.9, 0, z + 3.75, 1.9, 31, 1.5);
    }
  }
  // Façade : porche, grande rosace, deux clochetons
  m.paint(DARK).opening(0, 0, 18, 6, 9, 'z+', 'pointed').opening(0, 11.5, 18, 6, 7, 'z+', 'pointed');
  m.paint(STONE_DARK).disc(0, 24, 18, 4.7).paint(0x8a6fb0).disc(0, 24, 18.2, 4);
  for (const x of [-half, half]) m.paint(STONE).box(x, 0, 17.6, 2.6, 33, 2.6).paint(LEAD_DARK).cone(x, 33, 17.6, 1.7, 8);
  m.paint(LEAD).gable(0, 29, 2.5, 17.6, 31.5, 12.5, { gable: STONE });
  for (const [a, b] of [[[half, -13], [half * 0.72, -18]], [[half * 0.72, -18], [0, -20.5]], [[0, -20.5], [-half * 0.72, -18]], [[-half * 0.72, -18], [-half, -13]]]) {
    m.tri([b[0], 29, b[1]], [a[0], 29, a[1]], [0, 41.5, -13]);
  }
  // La flèche, très fine
  m.paint(LEAD_DARK).cylinder(0, 39, 1, 1.9, 8, { sides: 8 }).cone(0, 47, 1, 2.1, 28).paint(GOLD).cylinder(0, 74, 1, 0.4, 2, { sides: 5 });
}

/** Façade de Saint-Sulpice : deux étages de colonnes et deux tours dépareillées. L'église, derrière, vient des données. */
export function saintSulpice(m) {
  m.paint(STONE).box(0, 0, -2, 56, 38, 10);
  for (const [y, h] of [[2, 14], [20, 13]]) {
    m.paint(DARK).box(0, y, 3.2, 40, h, 0.6, { edges: false });
    m.paint(STONE).columns(-19, 5.4, 19, 5.4, 9, y, h, 0.95);
    m.paint(STONE_DARK).box(0, y + h, 4, 57, 2.6, 6.5);
  }
  m.paint(STONE).box(0, 0, 4, 57, 2, 6.5);
  tower(-21.5, 71);
  tower(21.5, 66.5);

  function tower(x, top) {
    m.paint(STONE).box(x, 38, -1, 13, 10, 13);
    m.paint(DARK);
    for (const [dx, dz, side] of [[0, 6.5, 'z+'], [0, -6.5, 'z-'], [6.5, 0, 'x+'], [-6.5, 0, 'x-']]) m.opening(x + dx, 39.5, -1 + dz, 4.6, 7.4, side);
    m.paint(STONE_DARK).box(x, 48, -1, 14, 1.2, 14);
    m.paint(STONE).cylinder(x, 49, -1, 5.6, (top - 49) * 0.55, { sides: 12 });
    m.columns(x - 5.4, 4.4, x + 5.4, 4.4, 2, 49, (top - 49) * 0.5, 0.7).columns(x - 5.4, -6.4, x + 5.4, -6.4, 2, 49, (top - 49) * 0.5, 0.7);
    m.cylinder(x, 49 + (top - 49) * 0.55, -1, 4.5, (top - 49) * 0.4, { sides: 12 });
    m.paint(STONE_DARK).cylinder(x, top - 1.2, -1, 5, 1.2, { sides: 12 });
  }
}

export function pantheon(m) {
  // Croix grecque aux murs aveugles
  const z0 = -6;
  m.paint(STONE).box(0, 0, z0 + 2, 33, 25, 96).box(0, 0, z0, 83, 25, 33);
  m.paint(STONE_DARK).box(0, 24, z0 + 2, 34.6, 2.4, 97.6).box(0, 24, z0, 84.6, 2.4, 34.6);
  m.paint(LEAD).gable(0, 26.4, z0 + 2, 30, 94, 3.6).gable(0, 26.4, z0, 80, 30, 3.6, { axis: 'x' });

  // Portique : « Aux grands hommes, la patrie reconnaissante »
  m.paint(STONE_DARK).box(0, 0, 50, 36, 2, 14);
  m.paint(DARK).box(0, 2, 44.4, 26, 17, 0.6, { edges: false });
  m.paint(STONE).columns(-15.5, 55, 15.5, 55, 6, 2, 19, 1.1, { sides: 9 }).columns(-15.5, 49.5, 15.5, 49.5, 4, 2, 19, 1.1, { sides: 9 });
  m.box(0, 21, 50, 36, 4, 13).pediment(0, 25, 50, 37, 7.4, 13);

  dome(m, { x: 0, z: z0, y: 26, r: 15.4, drum: 20, columns: 24, attic: 7, h: 14, color: LEAD, lantern: 10 });
}

export function invalides(m) {
  const z0 = 3.6;
  m.paint(STONE).box(0, 0, z0, 54, 31, 54, { front: PATTERNS.palace });
  m.paint(STONE_DARK).box(0, 15, z0, 55.4, 1.4, 55.4).box(0, 30, z0, 55.6, 1.8, 55.6);
  // Avant-corps à deux étages de colonnes, sous un fronton
  m.paint(STONE).box(0, 0, 31.4, 25, 32, 3.4);
  m.paint(DARK).opening(0, 0.5, 33.2, 5.5, 11, 'z+').opening(0, 18, 33.2, 5, 9, 'z+');
  m.paint(STONE).columns(-10.5, 35, -4.5, 35, 2, 0, 14.4, 0.95).columns(4.5, 35, 10.5, 35, 2, 0, 14.4, 0.95);
  m.columns(-10.5, 35, -4.5, 35, 2, 16.6, 13, 0.85).columns(4.5, 35, 10.5, 35, 2, 16.6, 13, 0.85);
  m.paint(STONE_DARK).box(0, 14.4, 34, 25, 2.2, 5).paint(STONE).pediment(0, 32, 33, 26, 6, 5);
  // Le Dôme : 107 m, couvert de 550 000 feuilles d'or
  dome(m, { x: 0, z: z0, y: 31.8, r: 15.6, drum: 21, columns: 20, attic: 9, h: 24, color: GOLD, lantern: 20, gilded: true });
}

/** Grand dôme classique : tambour à colonnes, étage d'attique, coupole, lanternon. */
function dome(m, { x, z, y, r, drum, columns, attic, h, color, lantern, gilded = false }) {
  m.paint(STONE).cylinder(x, y, z, r * 1.06, 2.4, { sides: 28 });
  m.cylinder(x, y + 2, z, r * 0.8, drum, { sides: 24 });
  m.paint(DARK);
  for (let k = 0; k < columns; k += 2) {
    const a = ((k + 0.5) / columns) * Math.PI * 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const at = (u, v) => [x + s * r * 0.815 + c * u, y + v, z + c * r * 0.815 - s * u];
    m.quad(at(-1, 5), at(1, 5), at(1, drum - 4), at(-1, drum - 4));
  }
  m.paint(STONE);
  for (let k = 0; k < columns; k++) {
    const a = (k / columns) * Math.PI * 2;
    m.lathe(x + Math.sin(a) * r * 0.97, z + Math.cos(a) * r * 0.97, [[0.85, y + 2.4], [0.72, y + drum - 1]], { sides: 6 });
  }
  m.paint(STONE_DARK).cylinder(x, y + drum - 1, z, r * 1.04, 2.6, { sides: 28 });
  const top = y + drum + 1.6;
  m.paint(STONE).cylinder(x, top, z, r * 0.84, attic, { sides: 24 });
  m.paint(STONE_DARK).cylinder(x, top + attic - 0.8, z, r * 0.88, 1.2, { sides: 24 });
  const base = top + attic + 0.4;
  m.paint(color).ink(gilded ? 0xa87b26 : 0x66727e).dome(x, base, z, r * 0.84, h, { sides: 24, steps: 7, ribs: 12, open: r * 0.14 });
  m.ink(0x6b5a44).paint(gilded ? GOLD : STONE).cylinder(x, base + h - 0.6, z, r * 0.17, lantern * 0.42, { sides: 8 });
  m.paint(gilded ? GOLD : LEAD_DARK).cone(x, base + h - 0.6 + lantern * 0.42, z, r * 0.19, lantern * 0.58);
}

export function madeleine(m) {
  temple(m, { w: 43, d: 102, plinth: 4, columns: 19.5, front: 8, sides: 18 });
}

/** Temple antique : un socle, une forêt de colonnes tout autour, un toit à deux frontons. */
export function temple(m, { w, d, plinth, columns, front, sides, r = 1.05 }) {
  m.paint(STONE_DARK).box(0, 0, 0, w + 1, plinth, d + 1);
  // Grand escalier, devant
  for (let k = 0; k < 4; k++) m.box(0, 0, d / 2 + 6.5 - k * 1.8, w * 0.92, ((k + 1) * plinth) / 4, 2, { edges: false });
  m.paint(STONE).box(0, plinth, 0, w - 11, columns, d - 14);
  m.paint(DARK).opening(0, plinth, d / 2 - 7, 5.5, 10.5, 'z+', 'flat');
  m.paint(STONE);
  const x = w / 2 - 1.7, z = d / 2 - 1.7;
  for (const s of [-1, 1]) {
    m.columns(-x, s * z, x, s * z, front, plinth, columns, r, { sides: 8 });
    m.columns(s * x, -z, s * x, z, sides, plinth, columns, r, { sides: 7 });
  }
  const y = plinth + columns;
  m.paint(STONE_DARK).box(0, y, 0, w, 3.4, d);
  m.paint(LEAD).gable(0, y + 3.4, 0, w + 1.4, d + 1, 6.4, { gable: STONE });
}
