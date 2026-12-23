// Proposer un itinéraire : une suite d'étapes toujours les mêmes, toujours dans
// le même ordre, où déposer ses mots.
//
// Une bonne étape se reconnaît d'un coup d'œil et ne se confond pas avec la
// voisine. On procède donc en deux temps :
//   1. choisir : on prend les endroits du plus au moins connu (monuments, ponts,
//      églises, jardins…, puis de simples rues), en refusant ceux qui sont trop
//      près d'une étape déjà choisie ;
//   2. ordonner : on cherche le chemin à pied le plus court qui passe une fois
//      par chaque étape. C'est le célèbre « problème du voyageur de commerce ».
//
// La même demande donne toujours la même proposition : aucun hasard ici.

const MIN_GAP = 38;        // m : deux étapes plus proches que cela se confondraient
const NEAR_LANDMARKS = 55; // m : écart minimal entre deux repères connus

// Préférences entre endroits de même importance : une station de métro ou un
// lycée se ressemblent tous, un monument non.
const SHIFT = { landmark: -3, metro: 1.4, train: 0.5, school: 0.6, hospital: 0.4, civic: 0.2 };
const BRIDGE_RANK = 3;
const STREET_RANK = 7;

/**
 * @param {{
 *   known: Array<{ name: string, kind: string, rank: number, x: number, z: number }>,
 *   roads: Array<{ name: string, coords: number[][], onBridge: boolean, isPath: boolean }>,
 *   toLocal: (lng: number, lat: number) => { x: number, z: number },
 *   inside: (x: number, z: number) => boolean,
 *   buildingAt: (x: number, z: number) => object | null,
 *   streets: { walk: Function },   // (city3d/streets.js)
 *   outline: Array<{ x: number, z: number }>,  // contour du plateau
 * }} board
 */
export function createPlanner({ known, roads, toLocal, inside, buildingAt, streets, outline }) {
  const area = areaOf(outline); // m²
  const named = known.map((p) => ({
    name: p.kind === 'metro' ? `Métro ${p.name}` : p.name, // « Cité » tout seul ne dirait rien
    x: p.x, z: p.z, rank: p.rank + (SHIFT[p.kind] ?? 0),
  }));
  const ways = namedWays(roads, toLocal, inside);
  const byRank = (a, b) => a.rank - b.rank;
  const landmarks = [...named, ...ways.filter((w) => w.bridge)].sort(byRank);
  const plainStreets = ways.filter((w) => !w.bridge).sort(byRank);

  /**
   * Prolonge un itinéraire jusqu'à `count` étapes (ou en propose un, si `steps`
   * est vide). Les étapes déjà là ne bougent pas : elles sont apprises.
   *
   * @param {number} count
   * @param {Array<{ name: string, x: number, z: number }>} steps
   * @returns {Array<{ name: string, x: number, z: number }>}  toutes les étapes ; il peut en manquer si le quartier est petit
   */
  function propose(count, steps = []) {
    const missing = count - steps.length;
    if (missing <= 0) return steps;
    const added = pick(missing, steps);
    return [...steps, ...order(added, steps.at(-1) ?? null)];
  }

  /** Les `count` endroits les plus connus, assez loin les uns des autres. */
  function pick(count, steps) {
    const ideal = Math.sqrt(area / (count + steps.length)) * 0.8; // écart qui couvrirait tout le quartier
    // Les vrais repères d'abord, quitte à les rapprocher un peu : une façade
    // connue se retient mieux qu'un bout de rue. Les rues complètent.
    const chosen = spread(landmarks, count, steps, ideal, NEAR_LANDMARKS);
    const filler = spread(plainStreets, count - chosen.length, [...steps, ...chosen], ideal, MIN_GAP);
    return [...chosen, ...filler].map(({ name, x, z }) => ({ name, x, z }));
  }

  /**
   * Choisit dans une liste triée. On exige d'abord de grands écarts entre les
   * étapes ; s'il en manque, on recommence en étant un peu moins exigeant.
   */
  function spread(candidates, count, taken, gap, minGap) {
    let best = [];
    for (gap = Math.max(gap, minGap); ; gap = Math.max(gap * 0.85, minGap)) {
      const chosen = [];
      for (const c of candidates) {
        if (chosen.length === count) break;
        const clash = (s) => s.name === c.name || Math.hypot(s.x - c.x, s.z - c.z) < gap;
        if (!taken.some(clash) && !chosen.some(clash)) chosen.push(c);
      }
      if (chosen.length > best.length) best = chosen;
      if (best.length === count || gap === minGap) return best;
    }
  }

  /**
   * Range les étapes dans l'ordre d'une promenade. `start` : la dernière étape
   * déjà apprise, d'où l'on repart ; null : on choisit le meilleur départ.
   */
  function order(stops, start) {
    if (stops.length < 2) return stops;
    const points = start ? [start, ...stops] : stops;
    const meters = points.map(() => []);
    for (let i = 0; i < points.length; i++) {
      for (let j = 0; j < i; j++) meters[i][j] = meters[j][i] = lengthOf(streets.walk(points[i], points[j]));
    }

    let best = null;
    // Point de départ libre : on les essaie tous.
    for (let first = 0; first < (start ? 1 : points.length); first++) {
      const path = improve(nearestFirst(first, meters), meters);
      const total = pathLength(path, meters);
      if (!best || total < best.total - 0.01) best = { path, total };
    }
    let path = best.path.map((i) => points[i]);
    if (start) return path.slice(1);
    // Un chemin se lit dans les deux sens : on part du bout le plus à l'ouest.
    if (path[0].x > path.at(-1).x) path = path.reverse();
    return path;
  }

  /**
   * Un nom pour un point touché à la main : l'endroit connu juste à côté, sinon
   * la rue la plus proche.
   */
  function nameAt(x, z) {
    const building = buildingAt(x, z);
    if (building?.monument?.name) return building.monument.name; // l'une des maquettes
    let best = null;
    for (const p of named) {
      const d = Math.hypot(p.x - x, p.z - z);
      const same = building !== null && buildingAt(p.x, p.z) === building;
      if ((same || d < 25) && (!best || d < best.d)) best = { d, name: p.name };
    }
    if (best) return best.name;
    for (const way of ways) {
      for (const p of way.points) {
        const d = Math.hypot(p.x - x, p.z - z);
        if (!best || d < best.d) best = { d, name: way.name };
      }
    }
    return best && best.d < 90 ? best.name : 'Étape';
  }

  return { propose, nameAt };
}

function areaOf(outline) {
  let twice = 0;
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length];
    twice += p.x * q.z - q.x * p.z;
  });
  return Math.abs(twice / 2);
}

/** Une étape par rue et par pont : au milieu de sa partie visible sur le plateau. */
function namedWays(roads, toLocal, inside) {
  const byName = new Map(); // nom → points de la rue, un tous les 8 m environ
  for (const road of roads) {
    if (!road.name || (road.isPath && !road.onBridge)) continue;
    const points = road.coords.map(([lng, lat]) => toLocal(lng, lat));
    if (!byName.has(road.name)) byName.set(road.name, { points: [], bridge: false });
    const way = byName.get(road.name);
    if (road.onBridge && /pont|passerelle|viaduc/i.test(road.name)) way.bridge = true;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.z - a.z) / 8));
      for (let k = 0; k < n; k++) {
        const x = a.x + ((b.x - a.x) * (k + 0.5)) / n, z = a.z + ((b.z - a.z) * (k + 0.5)) / n;
        if (inside(x, z)) way.points.push({ x, z });
      }
    }
  }
  const ways = [];
  for (const [name, { points, bridge }] of byName) {
    if (points.length < 3) continue; // à peine un bout de rue au bord du plateau
    const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
    const cz = points.reduce((s, p) => s + p.z, 0) / points.length;
    const middle = points.reduce((m, p) => (Math.hypot(p.x - cx, p.z - cz) < Math.hypot(m.x - cx, m.z - cz) ? p : m));
    // Une longue rue passe avant une ruelle.
    const rank = bridge ? BRIDGE_RANK : STREET_RANK - Math.min(1, points.length / 100);
    ways.push({ name, ...middle, rank, bridge, points });
  }
  return ways;
}

// --- Le plus court chemin qui passe par toutes les étapes ---------------------------

const lengthOf = (points) => {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  return total;
};

const pathLength = (path, meters) => path.slice(1).reduce((sum, to, i) => sum + meters[path[i]][to], 0);

/** Premier essai : aller toujours à l'étape la plus proche. */
function nearestFirst(first, meters) {
  const left = new Set(meters.keys());
  const path = [first];
  left.delete(first);
  while (left.size > 0) {
    const here = path.at(-1);
    let next = null;
    for (const i of left) if (next === null || meters[here][i] < meters[here][next]) next = i;
    path.push(next);
    left.delete(next);
  }
  return path;
}

/**
 * Améliorations successives, tant qu'on y gagne :
 *   - retourner un morceau du chemin (« 2-opt »), ce qui supprime les croisements ;
 *   - déplacer une étape ailleurs dans le chemin.
 * Le départ (path[0]) ne change pas.
 */
function improve(path, meters) {
  let total = pathLength(path, meters);
  for (let better = true; better;) {
    better = false;
    const attempt = (candidate) => {
      const length = pathLength(candidate, meters);
      if (length >= total - 0.01) return;
      path = candidate;
      total = length;
      better = true;
    };
    for (let i = 1; i < path.length - 1; i++) {
      for (let j = i + 1; j < path.length; j++) {
        attempt([...path.slice(0, i), ...path.slice(i, j + 1).reverse(), ...path.slice(j + 1)]);
      }
    }
    for (let i = 1; i < path.length; i++) {
      for (let j = 1; j < path.length; j++) {
        if (i === j) continue;
        const rest = path.filter((_, k) => k !== i);
        attempt([...rest.slice(0, j), path[i], ...rest.slice(j)]);
      }
    }
  }
  return path;
}
