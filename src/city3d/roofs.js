// La forme des toits : d'un contour au sol à un comble à la parisienne.
//
// Un toit parisien vu en coupe (de la rue à la cour) :
//
//            ____ faîtage ____
//        ___/                 \___        terrasson : pente douce
//       /                         \       brisis : pente raide, avec les lucarnes
//      |                           |
//      |  façade              cour |
//
// Pour le construire, on fait « reculer » le contour du bâtiment vers
// l'intérieur (en anglais : inset), une première fois un peu, puis une seconde
// fois davantage, en montant à chaque fois. Les surfaces entre deux contours
// successifs sont les pentes du toit.
//
// Les murs mitoyens (collés à l'immeuble voisin) ne reculent pas. Le toit s'y
// arrête net, et celui du voisin prend la suite : les toits d'une même rue
// forment alors une ligne continue, comme dans la réalité.
//
// Faire reculer un contour paraît simple, mais des accidents se produisent :
//   - un petit côté peut rétrécir jusqu'à disparaître. On le retire, et ses
//     deux voisins se rejoignent directement ;
//   - deux côtés opposés d'une aile étroite peuvent se croiser. On recommence
//     alors avec un recul plus faible.

const PARALLEL = 0.14; // sinus de l'angle (~8°) en dessous duquel deux côtés sont « dans le même sens »

/**
 * Un anneau : la suite des sommets { x, y } d'un contour (y est ici la
 * coordonnée 3D z). L'intérieur du bâtiment est toujours à gauche quand on
 * parcourt l'anneau. Le côté i va du sommet i au sommet i + 1.
 *
 * @typedef {Array<{ x: number, y: number }>} Ring
 *
 * Résultat d'un recul : pour chaque côté i de chaque anneau, où se retrouvent
 * son début (start) et sa fin (end).
 *
 * @typedef {Array<{ start: Array<{x, y}>, end: Array<{x, y}> }>} Inset
 */

/**
 * Fait reculer tous les anneaux d'un bâtiment.
 *
 * @param {Ring[]} rings           contour extérieur, puis cours intérieures
 * @param {number[][]} distances   recul de chaque côté (0 = mitoyen), en mètres
 * @returns {{ inset: Inset, tops: Ring[] } | null}  null si le recul est impossible
 */
export function insetRings(rings, distances) {
  const inset = [];
  const tops = [];
  for (let r = 0; r < rings.length; r++) {
    const moved = insetRing(rings[r], distances[r]);
    if (!moved) return null;
    inset.push(moved);
    // Le nouveau contour, sans les points confondus
    const top = [];
    for (let i = 0; i < moved.start.length; i++) {
      for (const p of [moved.start[i], moved.end[i]]) {
        const last = top[top.length - 1];
        if (!last || distance2(last, p) > 1e-4) top.push(p);
      }
    }
    while (top.length > 1 && distance2(top[0], top[top.length - 1]) <= 1e-4) top.pop();
    if (top.length < 3) return null;
    // Même sens de rotation qu'au départ, sinon le contour s'est retourné
    if (Math.sign(ringArea(top)) !== Math.sign(ringArea(rings[r]))) return null;
    tops.push(top);
  }
  return selfIntersects(tops) ? null : { inset, tops };
}

/**
 * Le plus grand recul possible, jusqu'à `max` : on essaie, on réduit si ça ne
 * passe pas, puis on affine. À la limite, il ne reste presque rien au milieu :
 * c'est le faîtage.
 *
 * @param {number} steps  nombre d'étapes d'affinage
 */
export function largestInset(rings, distances, steps = 0) {
  const at = (scale) => insetRings(rings, distances.map((list) => list.map((d) => d * scale)));
  let bad = null;
  let good = null;
  let scale = 1;
  for (const s of [1, 0.66, 0.42, 0.25]) {
    const result = at(s);
    if (result) {
      good = result;
      scale = s;
      break;
    }
    bad = s;
  }
  if (!good) return null;
  if (bad !== null) {
    for (let k = 0; k < steps; k++) {
      const middle = (scale + bad) / 2;
      const result = at(middle);
      if (result) {
        good = result;
        scale = middle;
      } else {
        bad = middle;
      }
    }
  }
  return { ...good, scale };
}

/**
 * Un contour simplifié : on efface les petits décrochements (moins de
 * `tolerance` mètres). Le comble d'un grand bâtiment très découpé y gagne une
 * forme plus nette, et surtout possible à construire.
 *
 * C'est l'algorithme de Douglas-Peucker : entre deux sommets gardés, si tous
 * les autres sont presque sur la droite qui les relie, on les oublie. Sinon, on
 * garde le plus éloigné et on recommence de chaque côté.
 *
 * @param {Ring} ring
 * @param {boolean[]} joined   côtés mitoyens
 * @returns {{ ring: Ring, joined: boolean[] } | null}
 */
export function simplifyRing(ring, joined, tolerance) {
  const n = ring.length;
  // Deux points de départ éloignés : le premier sommet et le plus loin de lui
  let far = 0;
  for (let i = 1; i < n; i++) if (distance2(ring[0], ring[i]) > distance2(ring[0], ring[far])) far = i;
  const keep = new Set([0, far]);
  const visit = (from, to) => {
    const a = ring[from % n], b = ring[to % n];
    const length = Math.sqrt(distance2(a, b)) || 1;
    let worst = tolerance, at = -1;
    for (let i = from + 1; i < to; i++) {
      const away = Math.abs(cross(a, b, ring[i % n])) / length;
      if (away > worst) {
        worst = away;
        at = i;
      }
    }
    if (at === -1) return;
    keep.add(at % n);
    visit(from, at);
    visit(at, to);
  };
  visit(0, far);
  visit(far, n);
  const kept = [...keep].sort((a, b) => a - b);
  if (kept.length < 3) return null;
  // Un côté simplifié est mitoyen si la plus grande partie de ce qu'il remplace l'était.
  const flags = kept.map((from, k) => {
    const to = k + 1 < kept.length ? kept[k + 1] : kept[0] + n;
    let shared = 0, total = 0;
    for (let i = from; i < to; i++) {
      const length = Math.sqrt(distance2(ring[i % n], ring[(i + 1) % n]));
      total += length;
      if (joined[i % n]) shared += length;
    }
    return shared > total / 2;
  });
  return { ring: kept.map((i) => ring[i]), joined: flags };
}

function insetRing(ring, distances) {
  const n = ring.length;
  // Direction et normale de chaque côté. La normale, tournée d'un quart de
  // tour vers la gauche, pointe vers l'intérieur du bâtiment.
  const nx = new Array(n), ny = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 1e-6) return null;
    nx[i] = -(b.y - a.y) / length;
    ny[i] = (b.x - a.x) / length;
  }

  // Les côtés encore « vivants ». On en retire un à chaque fois qu'il disparaît.
  const alive = Array.from({ length: n }, (_, i) => i);
  const joints = []; // joints[k] : entre alive[k] et le suivant, [fin de l'un, début de l'autre]
  for (let guard = 0; guard <= n; guard++) {
    if (alive.length < 3) return null;
    joints.length = 0;
    for (let k = 0; k < alive.length; k++) {
      const joint = join(alive[k], alive[(k + 1) % alive.length]);
      if (!joint) return null;
      joints.push(joint);
    }
    // Un côté qui s'est retourné (il va maintenant en sens inverse) a disparu.
    // On retire d'abord le plus retourné.
    let worst = -1;
    let worstLength = 0.02;
    for (let k = 0; k < alive.length; k++) {
      const i = alive[k];
      const from = joints[(k - 1 + alive.length) % alive.length][1];
      const to = joints[k][0];
      // Longueur du côté après recul, comptée dans sa direction d'origine
      const length = (to.x - from.x) * ny[i] - (to.y - from.y) * nx[i];
      if (length < worstLength) {
        worst = k;
        worstLength = length;
      }
    }
    if (worst === -1) break;
    alive.splice(worst, 1);
  }

  // Chaque côté de départ retrouve son début et sa fin. Un côté disparu tient
  // tout entier au point où ses voisins se rejoignent.
  const start = new Array(n), end = new Array(n);
  for (let k = 0; k < alive.length; k++) {
    const i = alive[k];
    const next = alive[(k + 1) % alive.length];
    const [a, b] = joints[k];
    end[i] = a;
    start[next] = b;
    for (let j = (i + 1) % n; j !== next; j = (j + 1) % n) {
      start[j] = a;
      end[j] = b;
    }
  }
  return { start, end };

  /** Où se rejoignent les côtés i et j, après recul ? */
  function join(i, j) {
    const p = ring[(i + 1) % n]; // fin de i
    const q = ring[j];           // début de j (le même point, si aucun côté n'a disparu entre les deux)
    const cross = nx[i] * ny[j] - ny[i] * nx[j];
    const dot = nx[i] * nx[j] + ny[i] * ny[j];
    if (Math.abs(cross) > PARALLEL) {
      // Intersection des deux droites décalées : le point à la distance di de
      // la première et dj de la seconde.
      const di = distances[i] + p.x * nx[i] + p.y * ny[i];
      const dj = distances[j] + q.x * nx[j] + q.y * ny[j];
      const point = { x: (di * ny[j] - dj * ny[i]) / cross, y: (dj * nx[i] - di * nx[j]) / cross };
      // Un angle très aigu enverrait le point beaucoup trop loin.
      const reach = 4 * Math.max(distances[i], distances[j], 0.5) + 1.5 * Math.sqrt(distance2(p, q));
      return Math.min(distance2(point, p), distance2(point, q)) > reach * reach ? null : [point, point];
    }
    if (dot < 0) return null; // demi-tour : une pointe sans épaisseur
    // Deux côtés presque alignés. S'ils ne reculent pas d'autant (l'un est
    // mitoyen, l'autre non), le toit fait une marche : deux points distincts.
    const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
    const project = (k, origin) => {
      const offset = distances[k] + (origin.x - mx) * nx[k] + (origin.y - my) * ny[k];
      return { x: mx + nx[k] * offset, y: my + ny[k] * offset };
    };
    const a = project(i, p);
    const b = project(j, q);
    return distance2(a, b) < 1e-3 ? [a, a] : [a, b];
  }
}

const distance2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/** Aire signée (formule du lacet) : son signe donne le sens de parcours. */
export function ringArea(ring) {
  let area = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2;
}

/** Deux côtés (non voisins) se croisent-ils ? */
function selfIntersects(rings) {
  const segments = [];
  rings.forEach((ring, r) => {
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      segments.push({
        a, b, r, i, n: ring.length,
        minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x),
        minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y),
      });
    });
  });
  // Triés de gauche à droite : on ne compare un côté qu'à ceux qu'il peut toucher.
  segments.sort((s, t) => s.minX - t.minX);
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    for (let j = i + 1; j < segments.length; j++) {
      const t = segments[j];
      if (t.minX > s.maxX) break;
      if (t.minY > s.maxY || t.maxY < s.minY) continue;
      if (s.r === t.r) {
        const gap = Math.abs(s.i - t.i);
        if (gap <= 1 || gap === s.n - 1) continue; // côtés voisins : ils se touchent, c'est normal
      }
      if (cross(s.a, s.b, t.a) * cross(s.a, s.b, t.b) < 0 && cross(t.a, t.b, s.a) * cross(t.a, t.b, s.b) < 0) return true;
    }
  }
  return false;
}

const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
