// Arcs, colonnes, tours isolées, statues : tout ce qui se dresse au milieu
// d'une place. Repère : la face principale est tournée vers +z.

const STONE = 0xfaf0dc;
const STONE_DARK = 0xe6d8bd;
const DARK = 0x6a6660;
const GOLD = 0xe3b44c;
const BRONZE = 0x7d9c8b;       // bronze verdi
const VERDIGRIS = 0x9accb6;    // cuivre de la statue de la Liberté
const SLATE = 0x7d8a98;
const WHITE = 0xffffff;

/** Arc de triomphe de l'Étoile : 45 m de large, 22 m d'épaisseur, 50 m de haut. */
export function arcDeTriomphe(m) {
  const pier = 15.1; // largeur d'un pilier
  m.paint(STONE);
  // Les deux piliers, percés chacun d'un passage de côté
  for (const s of [-1, 1]) {
    m.archWall(s * (7.3 + pier / 2), 0, 0, 22, 23, pier, [{ at: 0, width: 8.4, height: 18.7 }], { axis: 'z' });
  }
  // La partie haute, creusée par la grande voûte
  upperArch(m, { w: 45, d: 22, y: 23, h: 21, r: 7.3 });
  // Corniches et attique
  m.paint(STONE_DARK).box(0, 21.6, 11.2, 45.4, 1.3, 0.8, { edges: false }).box(0, 21.6, -11.2, 45.4, 1.3, 0.8, { edges: false });
  m.box(0, 38, 0, 47.4, 2.2, 24.4);
  m.paint(STONE).box(0, 40.2, 0, 44.4, 7.4, 21.4);
  m.paint(STONE_DARK).box(0, 47.6, 0, 46, 1.8, 23);
  // Boucliers de l'attique
  m.paint(STONE_DARK);
  for (let k = -4; k <= 4; k++) for (const [z, side] of [[10.7, 'z+'], [-10.7, 'z-']]) m.disc(k * 4.7, 43.9, z, 1.6, side, 10);
  // Les quatre grands groupes sculptés, dont « La Marseillaise »
  for (const x of [-14.9, 14.9]) {
    for (const z of [11.6, -11.6]) {
      m.paint(STONE_DARK).box(x, 0, z, 9, 6.4, 2, { edges: false });
      m.paint(STONE).box(x, 6.4, z, 6.4, 8.6, 1.5, { edges: false }).statue(x, 13.5, z, 5.4);
    }
  }
}

/** Le haut d'un arc : un mur creusé par en dessous d'un demi-cercle de rayon r. */
function upperArch(m, { w, d, y, h, r }) {
  const steps = 12;
  const at = (k) => {
    const a = Math.PI - (k / steps) * Math.PI;
    return [Math.cos(a) * r, y + Math.sin(a) * r];
  };
  for (const s of [1, -1]) {
    const z = (s * d) / 2;
    const tri = (a, b, c) => (s > 0 ? m.tri(a, b, c) : m.tri(a, c, b));
    for (let k = 0; k < steps; k++) {
      const [ax, ay] = at(k), [bx, by] = at(k + 1);
      tri([ax, ay, z], [bx, by, z], [bx, y + h, z]);
      tri([ax, ay, z], [bx, y + h, z], [ax, y + h, z]);
      m.edge([ax, ay, z], [bx, by, z]);
    }
    for (const t of [-1, 1]) {
      const [a, b] = t < 0 ? [-w / 2, -r] : [r, w / 2];
      tri([a, y, z], [b, y, z], [b, y + h, z]);
      tri([a, y, z], [b, y + h, z], [a, y + h, z]);
    }
  }
  // L'intérieur de la voûte, les deux bouts et le dessus
  for (let k = 0; k < steps; k++) {
    const [ax, ay] = at(k), [bx, by] = at(k + 1);
    m.quad([ax, ay, d / 2], [ax, ay, -d / 2], [bx, by, -d / 2], [bx, by, d / 2]);
  }
  m.quad([w / 2, y, d / 2], [w / 2, y, -d / 2], [w / 2, y + h, -d / 2], [w / 2, y + h, d / 2]);
  m.quad([-w / 2, y, -d / 2], [-w / 2, y, d / 2], [-w / 2, y + h, d / 2], [-w / 2, y + h, -d / 2]);
  m.quad([-w / 2, y + h, d / 2], [w / 2, y + h, d / 2], [w / 2, y + h, -d / 2], [-w / 2, y + h, -d / 2]);
}

/** Les autres arcs (Carrousel, portes Saint-Denis et Saint-Martin), à partir de leur taille. */
export function smallArch(m, { w, d, h }) {
  const side = { width: w * 0.16, height: h * 0.42 };
  const three = w / d > 2.2; // assez large pour trois passages
  const arches = [{ at: 0, width: w * (three ? 0.3 : 0.36), height: h * 0.64 }];
  if (three) arches.push({ at: -w * 0.33, ...side }, { at: w * 0.33, ...side });
  m.paint(STONE).archWall(0, 0, 0, w, h * 0.76, d, arches);
  m.paint(STONE_DARK).box(0, h * 0.76, 0, w * 1.05, h * 0.05, d * 1.12);
  m.paint(STONE).box(0, h * 0.81, 0, w * 0.96, h * 0.19, d * 0.94);
  if (three && h < 22) m.paint(BRONZE).box(0, h, 0, w * 0.26, h * 0.12, d * 0.5, { edges: false }).statue(0, h * 1.1, 0, h * 0.24);
}

export function obelisque(m) {
  m.paint(STONE_DARK).box(0, 0, 0, 6.4, 1.2, 6.4).paint(0xe9cdb4).box(0, 1.2, 0, 4.4, 1.2, 4.4).box(0, 2.4, 0, 3.4, 6.2, 3.4);
  m.paint(0xeccfae).taper(0, 8.6, 0, 2.7, 2.7, 21, 1.75, 1.75);
  m.paint(GOLD).pyramid(0, 29.6, 0, 1.8, 1.8, 3.6);
  // Quelques hiéroglyphes, suggérés par des traits
  m.ink(0xb08a63);
  for (let y = 11; y < 28; y += 1.7) for (const [x, z] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
    const r = 1.34 - ((y - 8.6) / 21) * 0.47 + 0.05;
    m.edge([x * r - z * 0.4, y, z * r - x * 0.4], [x * r + z * 0.4, y, z * r + x * 0.4]);
  }
}

/** Fontaines de la Concorde : trois vasques superposées, vertes et dorées. */
export function fontaineConcorde(m) {
  m.paint(STONE_DARK).cylinder(0, 0, 0, 8.6, 0.9, { sides: 24 });
  m.paint(0x9fd0e2).cylinder(0, 0.6, 0, 7.9, 0.5, { sides: 24, ring: false });
  m.paint(0x5d7f74).lathe(0, 0, [[2.2, 1], [1.2, 2.4], [1.1, 3.4], [4, 4.3], [4.1, 4.7], [0, 4.7]], { sides: 18, rings: [4] });
  m.lathe(0, 0, [[1, 4.6], [0.7, 6.6], [2.3, 7.3], [2.4, 7.7], [0, 7.7]], { sides: 14, rings: [3] });
  m.paint(GOLD).cylinder(0, 7.7, 0, 0.6, 1.3, { sides: 8 });
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    m.paint(k % 2 ? GOLD : 0x5d7f74).statue(Math.sin(a) * 3, 0.8, Math.cos(a) * 3, 3);
  }
}

/** Colonne Vendôme : le bronze de 1200 canons enroulé en spirale, et l'Empereur au sommet. */
export function colonneVendome(m) {
  m.paint(STONE_DARK).box(0, 0, 0, 8, 1, 8).paint(BRONZE).box(0, 1, 0, 6, 6.4, 6).box(0, 7.4, 0, 6.8, 0.8, 6.8);
  shaft(m, 8.2, 29.6, 1.95, 12);
  m.paint(BRONZE).box(0, 37.8, 0, 4.8, 0.9, 4.8).cylinder(0, 38.7, 0, 1.3, 2.2, { sides: 10 }).statue(0, 40.9, 0, 4.6);
}

/** Colonne de Juillet, place de la Bastille : 52 m, le Génie de la Liberté tout en or. */
export function colonneDeJuillet(m) {
  m.paint(WHITE).cylinder(0, 0, 0, 11, 2.6, { sides: 24 }).cylinder(0, 2.6, 0, 8.4, 2.2, { sides: 24 });
  m.paint(BRONZE).box(0, 4.8, 0, 6.6, 7.4, 6.6).box(0, 12.2, 0, 7.4, 0.9, 7.4);
  shaft(m, 13, 27, 1.9, 5);
  m.paint(BRONZE).lathe(0, 0, [[1.8, 40], [2.7, 42.2], [2.7, 43], [0, 43]], { sides: 12, rings: [2] }).cylinder(0, 43, 0, 1.4, 3.2, { sides: 10 });
  // Le Génie, un pied en l'air, ailes déployées
  m.paint(GOLD).statue(0, 46.2, 0, 5.6);
  for (const s of [-1, 1]) {
    m.tri([0, 49, 0], [s * 3.2, 52.4, -0.6], [s * 0.6, 51, 0]).tri([0, 49, 0], [s * 0.6, 51, 0], [s * 3.2, 52.4, -0.6]);
  }
}

/** Fût de colonne, avec des anneaux qui suggèrent la frise en spirale. */
function shaft(m, y, h, r, rings) {
  m.paint(BRONZE).ink(0x5d7a6b).cylinder(0, y, 0, r, h, { r2: r * 0.88, sides: 14 });
  const sides = 14;
  for (let k = 0; k < rings * sides; k++) {
    const p = (i) => {
      const t = i / (rings * sides);
      const a = (i / sides) * Math.PI * 2;
      const radius = r * (1 - 0.12 * t) + 0.06;
      return [Math.sin(a) * radius, y + t * h, Math.cos(a) * radius];
    };
    m.edge(p(k), p(k + 1));
  }
  m.ink(0x6b5a44);
}

/** Monument à la République : Marianne et son rameau d'olivier. */
export function republique(m) {
  m.paint(STONE_DARK).cylinder(0, 0, 0, 9, 0.8, { sides: 24 }).cylinder(0, 0.8, 0, 7, 0.8, { sides: 24 });
  m.paint(STONE).cylinder(0, 1.6, 0, 5, 5.4, { sides: 16 }).cylinder(0, 7, 0, 3.4, 7.6, { sides: 16 });
  m.paint(STONE_DARK).cylinder(0, 14.6, 0, 3.9, 0.9, { sides: 16 });
  // Liberté, Égalité, Fraternité, et le lion de bronze devant l'urne
  m.paint(STONE);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + Math.PI / 3;
    m.statue(Math.sin(a) * 4.4, 6, Math.cos(a) * 4.4, 5.6);
  }
  m.paint(0x6c8375).box(0, 1.6, 6.4, 2, 2.4, 3.6, { edges: false });
  m.statue(0, 15.5, 0, 9.5).beam([0.6, 21.5, 0], [2.4, 25.6, 0.6], 0.55);
  m.paint(0x8fae7c).cone(2.5, 25.4, 0.6, 0.6, 1.6, { sides: 5 });
}

/** Statue de la Liberté de l'île aux Cygnes. Un peu agrandie : elle ne fait « que » 11,50 m. */
export function statueDeLaLiberte(m) {
  m.paint(STONE).box(0, 0, 0, 7.4, 2, 7.4).taper(0, 2, 0, 5.6, 5.6, 8, 4.4, 4.4).paint(STONE_DARK).box(0, 10, 0, 5.4, 0.8, 5.4);
  m.paint(VERDIGRIS).lathe(0, 0, [[2.1, 10.8], [1.8, 14], [1.6, 18], [1.75, 20.4], [0.7, 21.6], [0.85, 22.6], [0.8, 23.6], [0, 24.2]], { sides: 10 });
  for (let k = -3; k <= 3; k++) { // la couronne à sept rayons
    const a = (k / 3) * 1.1;
    m.beam([Math.sin(a) * 0.7, 23.5, 0], [Math.sin(a) * 2, 23.6 + Math.cos(a) * 1.8, 0], 0.22);
  }
  m.beam([-1.2, 20.2, 0], [-2.3, 26, 0.2], 0.9).paint(GOLD).cone(-2.35, 26, 0.2, 0.75, 1.9, { sides: 6 });
  m.paint(VERDIGRIS).beam([1.2, 18.4, 0.8], [1.9, 20.2, 1.4], 1);
}

/** Tour Saint-Jacques : 54 m de gothique flamboyant, seule rescapée de son église. */
export function tourSaintJacques(m) {
  m.paint(STONE_DARK).box(0, 0, 0, 12.6, 3, 12.6);
  m.paint(STONE).box(0, 3, 0, 9.6, 46, 9.6);
  for (const [x, z, side] of [[0, 4.8, 'z+'], [0, -4.8, 'z-'], [4.8, 0, 'x+'], [-4.8, 0, 'x-']]) {
    m.paint(DARK).opening(x, 3, z, 4, 9, side, 'pointed').opening(x, 17, z, 3.6, 12, side, 'pointed');
    m.opening(x + (z ? -1.7 : 0), 32, z + (x ? -1.7 : 0), 2.3, 14, side, 'pointed').opening(x + (z ? 1.7 : 0), 32, z + (x ? 1.7 : 0), 2.3, 14, side, 'pointed');
  }
  m.paint(STONE_DARK).box(0, 15, 0, 10.6, 1, 10.6).box(0, 30.4, 0, 10.6, 1, 10.6).box(0, 48, 0, 11, 2.6, 11);
  for (const x of [-4.9, 4.9]) {
    for (const z of [-4.9, 4.9]) {
      m.paint(STONE).box(x, 3, z, 2, 47, 2);
      if (x < 0 && z > 0) m.paint(STONE_DARK).statue(x, 50, z, 5); // saint Jacques, dans son angle
      else m.paint(STONE).cone(x, 50, z, 1.2, 4.6, { sides: 6 });
    }
  }
}

/** L'horloge de la gare de Lyon : quatre cadrans et un toit de zinc, 67 m. */
export function horlogeGareDeLyon(m) {
  m.paint(STONE).box(0, 0, 0, 9, 40, 9);
  m.paint(DARK);
  for (const [x, z, side] of [[0, 4.5, 'z+'], [0, -4.5, 'z-'], [4.5, 0, 'x+'], [-4.5, 0, 'x-']]) for (const y of [6, 15, 24, 32]) m.opening(x, y, z, 1.8, 5, side);
  m.paint(STONE_DARK).box(0, 38.6, 0, 11, 1.6, 11);
  m.paint(STONE).box(0, 40, 0, 10, 12, 10);
  for (const [x, z, side] of [[0, 5, 'z+'], [0, -5, 'z-'], [5, 0, 'x+'], [-5, 0, 'x-']]) {
    m.paint(0x3b5a86).disc(x, 46, z, 4.2, side);
    const out = side[1] === '+' ? 0.15 : -0.15;
    m.paint(WHITE).disc(x + (side[0] === 'x' ? out : 0), 46, z + (side[0] === 'z' ? out : 0), 3.5, side);
    const at = (u, v) => (side[0] === 'z' ? [u, 46 + v, z + out * 3.5] : [x + out * 3.5, 46 + v, u]);
    m.paint(DARK).beam(at(0, 0), at(0, 2.8), 0.4).beam(at(0, 0), at(1.7, -0.9), 0.4);
  }
  m.paint(STONE_DARK).box(0, 52, 0, 11.4, 1.4, 11.4);
  // Toit galbé, presque un oignon
  m.paint(SLATE).lathe(0, 0, [[6.8, 53.4], [5.6, 55.6], [4.9, 58], [3.2, 60.6], [1.5, 62.4], [1.3, 64], [0, 68]], { sides: 8, turn: Math.PI / 8, ribs: 8 });
}

/** Le moulin rouge du Moulin-Rouge, perché au-dessus du boulevard. */
export function moulinRouge(m) {
  m.paint(0xf3dcc0).box(0, 0, 0, 9, 10, 8);
  m.paint(0xd6382f).box(0, 7.4, 4.2, 16, 2.6, 0.8).cylinder(0, 10, 0, 3.6, 9.5, { r2: 2.7, sides: 10 });
  m.paint(0xb52a24).cone(0, 19.5, 0, 3.3, 3.6, { sides: 10 });
  m.paint(0xf7e6c8).opening(0, 13, 3.2, 1.6, 2.6, 'z+');
  sails(m, 0, 18, 4, 9.4, 0xd6382f, 0xf6e9d8);
}

/** Moulin de la Galette et autres moulins à vent. */
export function moulin(m) {
  m.paint(0xcbb08c).cylinder(0, 0, 0, 3.8, 9, { r2: 3, sides: 8 });
  m.paint(0x9a7f60).box(0, 9, 0, 5.4, 4.6, 6).gable(0, 13.6, 0, 5.8, 6.6, 3);
  sails(m, 0, 11.6, 4.2, 9, 0x8c7355, 0xe9dcc4);
}

/** Quatre ailes en croix, chacune une poutre et une voile à claire-voie. */
function sails(m, x, y, z, length, wood, cloth) {
  for (let k = 0; k < 4; k++) {
    const a = 0.45 + (k * Math.PI) / 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const at = (u, v, dz = 0) => [x + c * u - s * v, y + s * u + c * v, z + dz];
    m.paint(wood).beam(at(0, 0), at(length, 0), 0.5);
    m.paint(cloth);
    const q = [at(1.8, 0.3), at(length, 0.3), at(length, 1.9), at(1.8, 1.9)];
    m.quad(...q).quad(q[1], q[0], q[3], q[2]);
    m.ink(wood);
    for (let u = 1.8; u <= length; u += (length - 1.8) / 6) m.edge(at(u, 0.3, 0.1), at(u, 1.9, 0.1));
  }
  m.ink(0x6b5a44);
}

/** La Géode : une sphère d'acier poli de 36 m. */
export function geode(m) {
  m.paint(0xd9d5cb).cylinder(0, 0, 0, 20, 1.2, { sides: 32 });
  m.paint(0xc9dbe6).ink(0x8ba5b5);
  const profile = [];
  for (let k = 0; k <= 12; k++) {
    const a = -1.0 + (k / 12) * (Math.PI / 2 + 1.0);
    profile.push([Math.cos(a) * 18, 15.2 + Math.sin(a) * 18]);
  }
  m.lathe(0, 0, profile, { sides: 28, rings: [2, 4, 6, 8, 10], ribs: 28 }).ink(0x6b5a44);
}

/** Le temple de la Sibylle, sur son rocher, au milieu du lac des Buttes-Chaumont. */
export function templeDeLaSibylle(m) {
  m.paint(0xcfc6b4).ink(0x9b917d);
  m.lathe(0, 0, [[25, 0], [22.5, 7], [19.5, 12], [19, 18], [14, 24], [11.5, 29], [0, 30]], { sides: 11, turn: 0.3, ribs: 11, rings: [2, 4] });
  m.paint(0xb7cf95).ink(0x6b5a44).cylinder(0, 29.6, 0, 9.5, 0.7, { sides: 11, turn: 0.3 });
  m.paint(STONE).cylinder(0, 30.3, 0, 4.6, 0.8, { sides: 16 });
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    m.lathe(Math.sin(a) * 3.8, Math.cos(a) * 3.8, [[0.42, 31.1], [0.36, 36.6]], { sides: 6 });
  }
  m.paint(STONE_DARK).cylinder(0, 36.6, 0, 4.6, 1.3, { sides: 16 }).paint(STONE).dome(0, 37.9, 0, 4.3, 2.8, { sides: 16, steps: 4 });
}

/** Une statue ordinaire, sur son socle. Paris en compte plus de mille. */
export function statue(m, { size }) {
  m.paint(STONE_DARK).box(0, 0, 0, size, 0.5, size, { edges: false });
  m.paint(STONE).box(0, 0.5, 0, size * 0.7, 2, size * 0.7, { edges: false });
  m.paint(BRONZE).statue(0, 2.5, 0, 3.4);
}
