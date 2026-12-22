// Boîte à outils de modelage : de quoi construire un monument avec quelques
// formes simples, comme des cubes de bois.
//
// Chaque monument est décrit dans son propre repère, comme si l'on se tenait
// devant sa façade principale :
//
//        y (vers le haut)
//        |
//        |____ x (vers la droite)
//       /
//      z (vers nous, devant la façade)
//
// Les mesures sont en mètres. modeler() se charge de tourner et de déplacer le
// tout à sa place dans Paris. Les formes sont ajoutées à la même liste de
// triangles que les bâtiments : un monument ne coûte aucun ordre de dessin de
// plus au GPU.

import { Color, ShapeUtils, Vector2 } from 'three';
import { pushEdge, pushVertex } from '../wireframe.js';
import { FACADE } from '../buildingStyle.js';
import { LINES } from '../palette.js';

const TAU = Math.PI * 2;

/**
 * @param {object} out     la tuile à compléter (createTile, dans wireframe.js)
 * @param {{ x: number, z: number, angle: number }} place  position (m) et rotation (radians)
 */
export function modeler(out, { x: x0, z: z0, angle }) {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const world = (p) => [x0 + p[0] * cos + p[2] * sin, p[1], z0 - p[0] * sin + p[2] * cos];
  let color = new Color(0xffffff);
  let line = LINES.landmark;

  const m = {
    /** Choisit la couleur des formes suivantes. */
    paint(hex) {
      color = new Color(hex);
      return m;
    },
    /** Choisit la couleur des arêtes suivantes. */
    ink(hex) {
      line = new Color(hex);
      return m;
    },

    // --- Les briques de base ----------------------------------------------------

    /** Triangle. a, b, c tournent dans le sens inverse des aiguilles d'une montre, vus de l'extérieur. */
    tri(a, b, c) {
      for (const p of [a, b, c]) {
        const w = world(p);
        pushVertex(out, w[0], w[1], w[2], color);
      }
      return m;
    },
    /** Quadrilatère (même règle). `front` : motif de façade, { kind, bays, floor }. */
    quad(a, b, c, d, front = null) {
      if (!front) return m.tri(a, b, c).tri(a, c, d);
      // a et b sont en bas, c et d en haut : on numérote les travées de a vers b.
      const height = c[1] - b[1];
      const code = front.kind * 1000 + Math.min(999, height);
      const corners = [[a, 0, 0], [b, front.bays, 0], [c, front.bays, height], [d, 0, height]];
      for (const i of [0, 1, 2, 0, 2, 3]) {
        const [p, u, v] = corners[i];
        const w = world(p);
        pushVertex(out, w[0], w[1], w[2], color, u, v, front.floor ?? 4, code);
      }
      return m;
    },
    /** Trait. */
    edge(a, b) {
      const p = world(a), q = world(b);
      pushEdge(out, line, ...p, ...q);
      return m;
    },

    // --- Volumes droits -----------------------------------------------------------

    /**
     * Boîte posée à la hauteur y, centrée en (x, z).
     * w = largeur (x), h = hauteur, d = profondeur (z).
     */
    box(x, y, z, w, h, d, { front = null, side = front, edges = true, top = true } = {}) {
      const [l, r, b, f] = [x - w / 2, x + w / 2, z - d / 2, z + d / 2];
      const Y = y + h;
      const bays = (pattern, length) => pattern && { ...pattern, bays: Math.max(1, Math.round(length / (pattern.width ?? 4))) };
      m.quad([l, y, f], [r, y, f], [r, Y, f], [l, Y, f], bays(front, w));
      m.quad([r, y, b], [l, y, b], [l, Y, b], [r, Y, b], bays(front, w));
      m.quad([r, y, f], [r, y, b], [r, Y, b], [r, Y, f], bays(side, d));
      m.quad([l, y, b], [l, y, f], [l, Y, f], [l, Y, b], bays(side, d));
      if (top) m.quad([l, Y, f], [r, Y, f], [r, Y, b], [l, Y, b]);
      if (edges) {
        const c = [[l, f], [r, f], [r, b], [l, b]];
        c.forEach(([cx, cz], i) => {
          const [nx, nz] = c[(i + 1) % 4];
          m.edge([cx, Y, cz], [nx, Y, nz]).edge([cx, y, cz], [cx, Y, cz]);
          if (y > 0.5) m.edge([cx, y, cz], [nx, y, nz]);
        });
      }
      return m;
    },

    /** Tronc de pyramide : une boîte dont le haut (w2 × d2) est plus petit que le bas. */
    taper(x, y, z, w, d, h, w2, d2, { edges = true } = {}) {
      const at = (sx, sz, top) => [x + (sx * (top ? w2 : w)) / 2, top ? y + h : y, z + (sz * (top ? d2 : d)) / 2];
      const c = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
      c.forEach(([sx, sz], i) => {
        const [tx, tz] = c[(i + 1) % 4];
        m.quad(at(sx, sz, 0), at(tx, tz, 0), at(tx, tz, 1), at(sx, sz, 1));
        if (edges) m.edge(at(sx, sz, 0), at(sx, sz, 1)).edge(at(sx, sz, 1), at(tx, tz, 1));
      });
      return m.quad(...c.map(([sx, sz]) => at(sx, sz, 1)));
    },

    /** Pyramide à base rectangulaire. */
    pyramid(x, y, z, w, d, h, options) {
      return m.taper(x, y, z, w, d, h, 0.01, 0.01, options);
    },

    /**
     * Toit à deux pentes. axis : direction du faîtage ('x' ou 'z').
     * Les deux triangles des pignons prennent la couleur `gable`.
     */
    gable(x, y, z, w, d, h, { axis = 'z', gable = null } = {}) {
      const [l, r, b, f] = [x - w / 2, x + w / 2, z - d / 2, z + d / 2];
      const Y = y + h;
      const keep = color;
      if (axis === 'z') {
        const A = [x, Y, f], B = [x, Y, b];
        m.quad([r, y, f], [r, y, b], B, A).quad([l, y, b], [l, y, f], A, B).edge(A, B);
        if (gable) m.paint(gable);
        m.tri([l, y, f], [r, y, f], A).tri([r, y, b], [l, y, b], B);
        for (const [e, apex] of [[f, A], [b, B]]) m.edge([l, y, e], apex).edge([r, y, e], apex);
      } else {
        const A = [l, Y, z], B = [r, Y, z];
        m.quad([l, y, f], [r, y, f], B, A).quad([r, y, b], [l, y, b], A, B).edge(A, B);
        if (gable) m.paint(gable);
        m.tri([r, y, f], [r, y, b], B).tri([l, y, b], [l, y, f], A);
        for (const [e, apex] of [[l, A], [r, B]]) m.edge([e, y, f], apex).edge([e, y, b], apex);
      }
      color = keep;
      return m;
    },

    /**
     * Prisme : un contour au sol [[x, z], …] monté de y0 à y1.
     * front : motif de façade sur tous les côtés.
     */
    prism(points, y0, y1, { front = null, top = true, edges = true } = {}) {
      const ring = clockwise(points);
      ring.forEach(([ax, az], i) => {
        const [bx, bz] = ring[(i + 1) % ring.length];
        const length = Math.hypot(bx - ax, bz - az);
        const pattern = front && length > 2 && { ...front, bays: Math.max(1, Math.round(length / (front.width ?? 4))) };
        m.quad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], pattern || null);
        if (edges) {
          m.edge([ax, y1, az], [bx, y1, bz]);
          if (sharp(ring, i)) m.edge([ax, y0, az], [ax, y1, az]);
        }
      });
      if (top) m.cap(ring, y1);
      return m;
    },

    /** Surface horizontale, tournée vers le ciel. */
    cap(points, y) {
      const contour = points.map(([x, z]) => new Vector2(x, z));
      for (const [i, j, k] of ShapeUtils.triangulateShape(contour, [])) {
        const [a, b, c] = [points[i], points[j], points[k]];
        const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) > 0;
        const [p, q, r] = up ? [a, b, c] : [a, c, b];
        m.tri([p[0], y, p[1]], [q[0], y, q[1]], [r[0], y, r[1]]);
      }
      return m;
    },

    // --- Volumes ronds ----------------------------------------------------------------

    /**
     * Forme de révolution : un profil [[rayon, hauteur], …], de bas en haut,
     * qu'on fait tourner autour d'un axe vertical, comme sur un tour de potier.
     * rings : numéros des points du profil où tracer un cercle.
     */
    lathe(x, z, profile, { sides = 16, turn = 0, rings = [], ribs = 0 } = {}) {
      const at = ([r, y], k) => {
        const a = turn + (k / sides) * TAU;
        return [x + Math.sin(a) * r, y, z + Math.cos(a) * r];
      };
      for (let i = 0; i < profile.length - 1; i++) {
        const lo = profile[i], hi = profile[i + 1];
        for (let k = 0; k < sides; k++) {
          const a = at(lo, k), b = at(lo, k + 1), c = at(hi, k + 1), d = at(hi, k);
          if (hi[0] < 0.02) m.tri(a, b, c);
          else if (lo[0] < 0.02) m.tri(a, c, d);
          else m.quad(a, b, c, d);
          if (ribs > 0 && k % Math.max(1, Math.round(sides / ribs)) === 0) m.edge(a, d);
        }
      }
      for (const i of rings) for (let k = 0; k < sides; k++) m.edge(at(profile[i], k), at(profile[i], k + 1));
      return m;
    },

    /** Cylindre (ou cône tronqué, avec r2). */
    cylinder(x, y, z, r, h, { r2 = r, sides = 16, ring = true, turn = 0 } = {}) {
      return m.lathe(x, z, [[r, y], [r2, y + h], [0, y + h]], { sides, turn, rings: ring ? [1] : [] });
    },

    /** Cône ou flèche. */
    cone(x, y, z, r, h, { sides = 8, turn = Math.PI / 8, ribs = sides / 2 } = {}) {
      return m.lathe(x, z, [[r, y], [0, y + h]], { sides, turn, ribs });
    },

    /** Coupole : une demi-ellipse de rayon r et de hauteur h. */
    dome(x, y, z, r, h, { sides = 20, steps = 6, ribs = 0, open = 0 } = {}) {
      const profile = [];
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * (Math.PI / 2);
        profile.push([Math.max(open, Math.cos(a) * r), y + Math.sin(a) * h]);
      }
      return m.lathe(x, z, profile, { sides, ribs, rings: [0] });
    },

    // --- Arches, colonnes, statues ----------------------------------------------------

    /**
     * Mur épais percé d'arches qui descendent jusqu'au sol.
     *
     * @param {number} w,h,d   largeur, hauteur et épaisseur du mur
     * @param {Array<{ at: number, width: number, height: number, flat?: boolean }>} arches
     *   at : milieu de l'arche, depuis le centre du mur ; height : jusqu'au sommet de l'arc
     * @param {{ axis?: 'x' | 'z' }} options  axis 'x' : le mur est de face (il s'étend selon x) ;
     *   'z' : il est de profil
     */
    archWall(x, y, z, w, h, d, arches, { axis = 'x', edges = true, steps = 8 } = {}) {
      // Le contour du mur vu de face : le bas, avec une encoche par arche, puis
      // le côté droit, le haut et le côté gauche.
      const outline = [[-w / 2, 0]];
      for (const a of [...arches].sort((p, q) => p.at - q.at)) {
        const r = a.width / 2;
        const spring = a.flat ? a.height : Math.max(0, a.height - r); // naissance de l'arc
        outline.push([a.at - r, 0]);
        if (a.flat) outline.push([a.at - r, spring], [a.at + r, spring]);
        else {
          for (let k = 0; k <= steps; k++) {
            const t = Math.PI - (k / steps) * Math.PI;
            outline.push([a.at + Math.cos(t) * r, spring + Math.sin(t) * (a.height - spring)]);
          }
        }
        outline.push([a.at + r, 0]);
      }
      outline.push([w / 2, 0], [w / 2, h], [-w / 2, h]);
      const point = axis === 'x'
        ? ([u, v], side) => [x + u, y + v, z + (side * d) / 2]
        : ([u, v], side) => [x + (side * d) / 2, y + v, z - u];
      extrude(outline, point, edges);
      return m;
    },

    /**
     * Ouverture plaquée sur un mur (porte, fenêtre, ouïe de clocher) : une
     * simple forme colorée, posée 20 cm devant. De loin, elle a l'air creusée.
     *
     * @param {'z+' | 'z-' | 'x+' | 'x-'} side  de quel côté regarde le mur
     * @param {'round' | 'pointed' | 'flat'} top  forme du haut
     */
    opening(x, y, z, w, h, side = 'z+', top = 'round') {
      const r = w / 2;
      const spring = top === 'flat' ? h : Math.max(0, h - (top === 'pointed' ? w * 0.85 : r));
      const shape = [[-r, 0], [r, 0], [r, spring]];
      if (top === 'round') for (let k = 1; k < 6; k++) shape.push([Math.cos((k / 6) * Math.PI) * r, spring + Math.sin((k / 6) * Math.PI) * (h - spring)]);
      if (top === 'pointed') shape.push([r * 0.72, spring + (h - spring) * 0.55], [0, h], [-r * 0.72, spring + (h - spring) * 0.55]);
      shape.push([-r, spring]);
      return panel(shape, wall(side, x, y, z));
    },

    /** Disque plaqué sur un mur : rosace, horloge. */
    disc(x, y, z, r, side = 'z+', sides = 20) {
      const shape = Array.from({ length: sides }, (_, k) => [Math.cos((k / sides) * TAU) * r, Math.sin((k / sides) * TAU) * r]);
      return panel(shape, wall(side, x, y, z));
    },

    /** Fronton : un mur en forme de triangle bas, d'épaisseur d. */
    pediment(x, y, z, w, h, d, { axis = 'x' } = {}) {
      const outline = [[-w / 2, 0], [w / 2, 0], [0, h]];
      const point = axis === 'x'
        ? ([u, v], side) => [x + u, y + v, z + (side * d) / 2]
        : ([u, v], side) => [x + (side * d) / 2, y + v, z - u];
      extrude(outline, point, true);
      return m;
    },

    /** Rangée de n colonnes, de (x1, z1) à (x2, z2). */
    columns(x1, z1, x2, z2, n, y, h, r, { sides = 7 } = {}) {
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0.5 : i / (n - 1);
        m.lathe(x1 + (x2 - x1) * t, z1 + (z2 - z1) * t, [[r, y], [r * 0.86, y + h]], { sides });
      }
      return m;
    },

    /** Silhouette de statue, de hauteur h. */
    statue(x, y, z, h, { sides = 8 } = {}) {
      const p = [[0.15, 0], [0.12, 0.3], [0.13, 0.55], [0.155, 0.7], [0.06, 0.79], [0.075, 0.87], [0.05, 0.95], [0, 1]];
      return m.lathe(x, z, p.map(([r, v]) => [r * h, y + v * h]), { sides });
    },

    /** Poutre fine de a à b, de section carrée (côté w). Sert aux charpentes métalliques. */
    beam(a, b, w) {
      const d = normalize(sub(b, a));
      const side = normalize(cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
      const up = cross(side, d);
      const corner = (p, s, t) => [0, 1, 2].map((i) => p[i] + (side[i] * s + up[i] * t) * (w / 2));
      const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      c.forEach(([s, t], i) => {
        const [s2, t2] = c[(i + 1) % 4];
        m.quad(corner(a, s2, t2), corner(a, s, t), corner(b, s, t), corner(b, s2, t2));
      });
      return m;
    },
  };

  /** Du plan d'un mur (u vers la droite, v vers le haut) à l'espace. */
  function wall(side, x, y, z, gap = 0.2) {
    switch (side) {
      case 'z-': return ([u, v]) => [x - u, y + v, z - gap];
      case 'x+': return ([u, v]) => [x + gap, y + v, z - u];
      case 'x-': return ([u, v]) => [x - gap, y + v, z + u];
      default: return ([u, v]) => [x + u, y + v, z + gap];
    }
  }

  /** Forme plate et convexe, découpée en éventail. */
  function panel(shape, point) {
    for (let i = 1; i < shape.length - 1; i++) m.tri(point(shape[0]), point(shape[i]), point(shape[i + 1]));
    return m;
  }

  /** Donne de l'épaisseur à un contour plat : une face devant, une derrière, et les tranches. */
  function extrude(outline, point, edges) {
    const contour = outline.map(([u, v]) => new Vector2(u, v));
    for (const [i, j, k] of ShapeUtils.triangulateShape(contour, [])) {
      const [a, b, c] = [outline[i], outline[j], outline[k]];
      const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
      const [p, q, r] = ccw ? [a, b, c] : [a, c, b];
      m.tri(point(p, 1), point(q, 1), point(r, 1));
      m.tri(point(p, -1), point(r, -1), point(q, -1));
    }
    outline.forEach((a, i) => {
      const b = outline[(i + 1) % outline.length];
      if (a[1] === 0 && b[1] === 0) return; // posé au sol : invisible
      m.quad(point(a, 1), point(a, -1), point(b, -1), point(b, 1));
      if (edges) m.edge(point(a, 1), point(b, 1)).edge(point(a, -1), point(b, -1));
    });
  }

  return m;
}

/** Motifs de façade prêts à l'emploi pour box() et prism(). */
export const PATTERNS = {
  palace: { kind: FACADE.plain, width: 5, floor: 6 },
  windows: { kind: FACADE.plain, width: 3.4, floor: 3.6 },
  gothic: { kind: FACADE.church, width: 6 },
  glass: { kind: FACADE.tower, width: 3, floor: 4 },
};

// --- Petits calculs ------------------------------------------------------------------

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = (v) => {
  const l = Math.hypot(...v) || 1;
  return v.map((c) => c / l);
};

/** Contour [[x, z], …] dans le sens qui tourne les faces vers l'extérieur. */
function clockwise(points) {
  let area = 0;
  points.forEach(([ax, az], i) => {
    const [bx, bz] = points[(i + 1) % points.length];
    area += ax * bz - bx * az;
  });
  return area < 0 ? points : [...points].reverse();
}

/** Vrai coin (plus de 25°) au sommet i ? */
function sharp(ring, i) {
  const p = ring[(i - 1 + ring.length) % ring.length], q = ring[i], r = ring[(i + 1) % ring.length];
  const ux = q[0] - p[0], uz = q[1] - p[1], vx = r[0] - q[0], vz = r[1] - q[1];
  const l = Math.hypot(ux, uz) * Math.hypot(vx, vz);
  return l > 0 && (ux * vx + uz * vz) / l < 0.906;
}

/** Points d'un cercle ou d'un arc de cercle, pour prism(). */
export function arc(cx, cz, r, from, to, steps) {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / steps;
    return [cx + Math.cos(a) * r, cz + Math.sin(a) * r];
  });
}
