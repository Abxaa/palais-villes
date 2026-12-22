// Le réseau des rues : pour aller à pied d'un lieu à l'autre.
//
// Les rues de la BD TOPO forment un « graphe » : des carrefours (les nœuds)
// reliés par des tronçons de rue (les arêtes), chacun avec sa longueur. Trouver
// le chemin le plus court entre deux lieux est alors un problème classique,
// résolu ici par l'algorithme A* (« A étoile ») :
//   - on part du point de départ et on explore de carrefour en carrefour ;
//   - on explore toujours en premier le carrefour le plus prometteur, celui
//     dont « distance déjà parcourue + distance à vol d'oiseau jusqu'à
//     l'arrivée » est la plus petite ;
//   - dès qu'on atteint l'arrivée, le chemin trouvé est le plus court.

import { toLocal } from './projection.js';

// On ne marche ni sur le périphérique, ni sur ses bretelles.
const NOT_WALKABLE = new Set(['Type autoroutier', 'Bretelle']);
const CELL = 60; // m, côté des cases de la grille qui sert à trouver la rue la plus proche

/**
 * @param {Array<{ coords: number[][], kind: string }>} roads  (contextLoader.js)
 * @param {(x: number, z: number) => boolean} inside  ce point est-il sur le plateau ?
 */
export function createStreets(roads, inside) {
  const nodes = [];         // carrefours : { x, z, links: [{ street, to }] }
  const byPosition = new Map();
  const streets = [];       // tronçons : { points, lengths, total, a, b }
  const grid = new Map();   // case → morceaux de rue { street, i }

  const nodeAt = (p) => {
    // Deux tronçons se rejoignent si leurs bouts sont au même endroit (à 20 cm près).
    const key = `${Math.round(p.x * 5)},${Math.round(p.z * 5)}`;
    if (!byPosition.has(key)) {
      byPosition.set(key, nodes.length);
      nodes.push({ x: p.x, z: p.z, links: [] });
    }
    return byPosition.get(key);
  };

  for (const road of roads) {
    if (NOT_WALKABLE.has(road.kind)) continue;
    const points = road.coords.map(([lng, lat]) => toLocal(lng, lat));
    // Une rue qui sort du plateau y laisserait un chemin suspendu dans le vide.
    if (!points.every((p) => nearBoard(p, inside))) continue;
    const lengths = [0]; // distance cumulée depuis le début du tronçon
    for (let i = 1; i < points.length; i++) {
      lengths.push(lengths[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
    }
    const street = { points, lengths, total: lengths[lengths.length - 1], a: nodeAt(points[0]), b: nodeAt(points[points.length - 1]) };
    if (street.total < 0.1) continue;
    streets.push(street);
    nodes[street.a].links.push({ street, to: street.b });
    nodes[street.b].links.push({ street, to: street.a });
    for (let i = 0; i < points.length - 1; i++) {
      const [p, q] = [points[i], points[i + 1]];
      for (let cx = Math.floor(Math.min(p.x, q.x) / CELL); cx <= Math.floor(Math.max(p.x, q.x) / CELL); cx++) {
        for (let cz = Math.floor(Math.min(p.z, q.z) / CELL); cz <= Math.floor(Math.max(p.z, q.z) / CELL); cz++) {
          const key = `${cx},${cz}`;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push({ street, i });
        }
      }
    }
  }

  /** Le point de rue le plus proche : { street, s (distance depuis le début du tronçon), x, z } ou null. */
  function nearest(x, z) {
    let best = null;
    // On élargit la recherche case par case, et on s'arrête un cran après avoir trouvé.
    for (let ring = 0; ring <= 6; ring++) {
      for (let cx = -ring; cx <= ring; cx++) {
        for (let cz = -ring; cz <= ring; cz++) {
          if (Math.max(Math.abs(cx), Math.abs(cz)) !== ring) continue;
          for (const { street, i } of grid.get(`${Math.floor(x / CELL) + cx},${Math.floor(z / CELL) + cz}`) ?? []) {
            const p = street.points[i], q = street.points[i + 1];
            const dx = q.x - p.x, dz = q.z - p.z;
            const l2 = dx * dx + dz * dz || 1;
            const t = Math.max(0, Math.min(1, ((x - p.x) * dx + (z - p.z) * dz) / l2));
            const px = p.x + dx * t, pz = p.z + dz * t;
            const d = Math.hypot(px - x, pz - z);
            if (!best || d < best.d) best = { d, street, x: px, z: pz, s: street.lengths[i] + Math.sqrt(l2) * t };
          }
        }
      }
      if (best && best.d < ring * CELL) break;
    }
    return best;
  }

  /**
   * Le chemin à pied de `from` à `to` : une suite de points { x, z }. S'il n'y a
   * pas de rue qui relie les deux, c'est la ligne droite.
   */
  function walk(from, to) {
    const a = nearest(from.x, from.z), b = nearest(to.x, to.z);
    const middle = a && b ? shortest(a, b) : null;
    if (!middle) return [from, to];
    return [from, ...middle, to];
  }

  function shortest(a, b) {
    if (a.street === b.street) return piece(a.street, a.s, b.s);

    const far = (node) => Math.hypot(nodes[node].x - b.x, nodes[node].z - b.z);
    const best = new Map(); // nœud → { cost, previous, street, from }
    const queue = createQueue();
    const reach = (node, cost, step) => {
      if ((best.get(node)?.cost ?? Infinity) <= cost) return;
      best.set(node, { cost, ...step });
      queue.push(node, cost + far(node));
    };
    // Depuis le milieu d'une rue, on peut partir vers l'un ou l'autre bout.
    reach(a.street.a, a.s, { previous: null });
    reach(a.street.b, a.street.total - a.s, { previous: null });

    // L'arrivée est au milieu d'une rue : on y entre par l'un de ses deux bouts.
    let goal = null; // { cost, node }
    const done = new Set();
    for (let node = queue.pop(); node !== null; node = queue.pop()) {
      if (done.has(node)) continue;
      done.add(node);
      const { cost } = best.get(node);
      if (goal && cost + far(node) >= goal.cost) break; // rien de mieux à espérer
      for (const [end, rest] of [[b.street.a, b.s], [b.street.b, b.street.total - b.s]]) {
        if (node === end && (!goal || cost + rest < goal.cost)) goal = { cost: cost + rest, node };
      }
      for (const { street, to } of nodes[node].links) reach(to, cost + street.total, { previous: node, street });
    }
    if (!goal) return null;

    // On remonte le fil, de l'arrivée au départ.
    const parts = [piece(b.street, goal.node === b.street.a ? 0 : b.street.total, b.s)];
    let node = goal.node;
    for (let step = best.get(node); step.previous !== null; step = best.get(node)) {
      const forward = step.street.a === step.previous;
      parts.unshift(piece(step.street, forward ? 0 : step.street.total, forward ? step.street.total : 0));
      node = step.previous;
    }
    parts.unshift(piece(a.street, a.s, node === a.street.a ? 0 : a.street.total));
    return parts.flat();
  }

  return { walk };
}

/** Le morceau d'une rue entre deux distances (dans un sens ou dans l'autre). */
function piece({ points, lengths }, from, to) {
  const at = (s) => {
    let i = 0;
    while (i < points.length - 2 && lengths[i + 1] < s) i++;
    const span = lengths[i + 1] - lengths[i] || 1;
    const t = Math.max(0, Math.min(1, (s - lengths[i]) / span));
    return { x: points[i].x + (points[i + 1].x - points[i].x) * t, z: points[i].z + (points[i + 1].z - points[i].z) * t };
  };
  const [lo, hi] = from < to ? [from, to] : [to, from];
  const inner = points.filter((_, i) => lengths[i] > lo + 0.01 && lengths[i] < hi - 0.01);
  return from < to ? [at(from), ...inner, at(to)] : [at(from), ...inner.reverse(), at(to)];
}

/** Sur le plateau, ou juste au bord : la limite d'un quartier passe souvent au milieu d'une rue. */
function nearBoard({ x, z }, inside) {
  return inside(x, z) || inside(x + 6, z) || inside(x - 6, z) || inside(x, z + 6) || inside(x, z - 6);
}

/**
 * File de priorité (« tas binaire ») : on y met des nœuds avec un score, elle
 * rend toujours celui du plus petit score. Bien plus rapide que de chercher le
 * minimum dans toute la liste à chaque tour.
 */
function createQueue() {
  const heap = []; // [score, nœud] ; le parent de i est en (i - 1) / 2
  return {
    push(node, score) {
      heap.push([score, node]);
      let i = heap.length - 1;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (heap[parent][0] <= heap[i][0]) break;
        [heap[parent], heap[i]] = [heap[i], heap[parent]];
        i = parent;
      }
    },
    pop() {
      if (heap.length === 0) return null;
      const [, node] = heap[0];
      const last = heap.pop();
      if (heap.length > 0) {
        heap[0] = last;
        for (let i = 0; ;) {
          const left = 2 * i + 1, right = left + 1;
          let small = i;
          if (left < heap.length && heap[left][0] < heap[small][0]) small = left;
          if (right < heap.length && heap[right][0] < heap[small][0]) small = right;
          if (small === i) break;
          [heap[small], heap[i]] = [heap[i], heap[small]];
          i = small;
        }
      }
      return node;
    },
  };
}
