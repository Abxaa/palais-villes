// La tour Eiffel : quatre piliers en treillis qui se courbent et se rejoignent.
//
// Les vraies dimensions : 330 m de haut, 125 m de côté à la base, des étages à
// 57, 116 et 276 m. Le treillis est fait de poutres un peu plus épaisses que
// les vraies, pour rester visible de loin.

const IRON = 0xb48f63;
const IRON_LIGHT = 0xc9a77b;

// Le profil de la tour : à chaque hauteur, la demi-largeur extérieure (half) et
// la largeur d'un pilier (leg). Entre deux lignes, on interpole.
const PROFILE = [
  { y: 0, half: 62, leg: 25 }, { y: 20, half: 50, leg: 21 }, { y: 40, half: 40, leg: 17.5 }, { y: 57, half: 33.5, leg: 15 },
  { y: 85, half: 25.5, leg: 12.5 }, { y: 116, half: 18.6, leg: 10.4 }, { y: 150, half: 13.6, leg: 9 }, { y: 190, half: 9.9, leg: 9.9 },
  { y: 230, half: 7.2, leg: 7.2 }, { y: 276, half: 5, leg: 5 },
];

function profileAt(y) {
  const i = Math.max(1, PROFILE.findIndex((p) => p.y >= y));
  const a = PROFILE[i - 1], b = PROFILE[i];
  const t = (y - a.y) / (b.y - a.y);
  return { half: a.half + (b.half - a.half) * t, leg: a.leg + (b.leg - a.leg) * t };
}

export function tourEiffel(m) {
  m.ink(0x7a5c3a);

  // Socles en maçonnerie
  m.paint(0xe6dac2);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) m.box(sx * 49.5, 0, sz * 49.5, 28, 3, 28);

  // Les quatre piliers, panneau par panneau, jusqu'à ce qu'ils se touchent
  const lower = [3, 16, 30, 43, 55, 62, 76, 90, 103, 114];
  for (let i = 0; i < lower.length - 1; i++) {
    if (lower[i] === 55) continue; // épaisseur du premier étage
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) legPanel(m, sx, sz, lower[i], lower[i + 1]);
  }
  // Au-dessus du deuxième étage : un seul fût
  const upper = [120, 136, 152, 168, 184, 200, 216, 232, 248, 262, 274];
  for (let i = 0; i < upper.length - 1; i++) shaftPanel(m, upper[i], upper[i + 1]);

  // Les grandes arches décoratives, entre les piliers
  for (let side = 0; side < 4; side++) arch(m, side);

  // Étages
  m.paint(IRON_LIGHT);
  ringFloor(m, 54.5, 36, 19, 5.5);
  ringFloor(m, 60, 34, 21, 2);
  m.box(0, 113, 0, 42, 4, 42).box(0, 117, 0, 36, 3, 36);
  m.box(0, 273, 0, 15, 3.5, 15).box(0, 276.5, 0, 11, 5, 11);
  m.paint(IRON).cylinder(0, 281.5, 0, 4.2, 6, { r2: 3.4, sides: 8 }).dome(0, 287.5, 0, 3.4, 5, { sides: 8, steps: 3 });
  m.cylinder(0, 292, 0, 1.2, 22, { r2: 0.7, sides: 6 }).cylinder(0, 314, 0, 0.6, 16, { r2: 0.25, sides: 5 });
}

/** Un panneau d'un pilier : quatre montants, et une croix sur chaque face. */
function legPanel(m, sx, sz, y0, y1) {
  const a = corners(sx, sz, y0), b = corners(sx, sz, y1);
  const thick = y0 < 57 ? 2.3 : 1.7;
  for (let k = 0; k < 4; k++) {
    const n = (k + 1) % 4;
    m.paint(IRON).beam(a[k], b[k], thick);
    m.paint(IRON_LIGHT).beam(a[k], b[n], thick * 0.5).beam(a[n], b[k], thick * 0.5);
    m.paint(IRON).beam(b[k], b[n], thick * 0.55);
  }
}

/** Les quatre coins d'un pilier à la hauteur y. */
function corners(sx, sz, y) {
  const { half, leg } = profileAt(y);
  return [[half, half], [half - leg, half], [half - leg, half - leg], [half, half - leg]].map(([x, z]) => [sx * x, y, sz * z]);
}

function shaftPanel(m, y0, y1) {
  const at = (y) => {
    const { half } = profileAt(y);
    return [[half, half], [-half, half], [-half, -half], [half, -half]].map(([x, z]) => [x, y, z]);
  };
  const a = at(y0), b = at(y1);
  const thick = 1.9 - (y0 - 120) / 220;
  for (let k = 0; k < 4; k++) {
    const n = (k + 1) % 4;
    m.paint(IRON).beam(a[k], b[k], thick);
    m.paint(IRON_LIGHT).beam(a[k], b[n], thick * 0.6).beam(a[n], b[k], thick * 0.6);
    m.paint(IRON).beam(b[k], b[n], thick * 0.6);
  }
}

/** Grande arche sous le premier étage, sur l'une des quatre faces. */
function arch(m, side) {
  const turn = ([x, y, z]) => [[x, y, z], [z, y, -x], [-x, y, -z], [-z, y, x]][side];
  const point = (t, radius) => {
    const angle = Math.PI * t;
    const y = 8 + Math.sin(angle) * (radius + 4);
    // L'arche suit l'inclinaison de la façade.
    return turn([-Math.cos(angle) * radius, y, profileAt(Math.min(57, y)).half - 1]);
  };
  const steps = 14;
  m.paint(IRON);
  for (let k = 0; k < steps; k++) {
    const t0 = k / steps, t1 = (k + 1) / steps;
    m.beam(point(t0, 37), point(t1, 37), 1.3).beam(point(t0, 41), point(t1, 41), 1.1);
    m.beam(point(t0, 37), point(t1, 41), 0.7).beam(point(t1, 37), point(t1, 41), 0.7);
  }
}

/** Un étage : une plateforme carrée, vide au milieu. */
function ringFloor(m, y, outer, inner, h) {
  const w = outer - inner;
  const middle = (outer + inner) / 2;
  m.box(0, y, middle, 2 * outer, h, w).box(0, y, -middle, 2 * outer, h, w);
  m.box(middle, y, 0, w, h, 2 * inner).box(-middle, y, 0, w, h, 2 * inner);
}
