// Le bâtiment de chaque lieu, coloré sur le plateau.
//
// Pour la mémoire, « mon lieu, c'est cet immeuble-là » se retient mieux qu'un
// point. On cherche donc le bâtiment qui contient chaque lieu, et on peint son
// toit et ses arêtes de la couleur d'accent : de loin, on repère d'un coup
// d'œil où sont ses lieux sur le plateau.
//
// Un lieu posé dans la rue ou sur une place n'a pas de bâtiment : on dessine
// alors un anneau au sol, comme le socle d'un pion.

import {
  BufferGeometry, DoubleSide, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Mesh,
  MeshBasicMaterial, RingGeometry, ShapeUtils,
} from 'three';
import { projectRing } from './wireframe.js';
import { toLocal } from './projection.js';
import { pointInRing } from '../utils/geo.js';

const COLORS = {
  roof: 0x069e2d,   // le vert le plus vif de la palette : un toit bien visible
  edges: 0x03440c,  // le plus foncé, pour le contour
};

const ROOF_LIFT = 0.4; // m au-dessus du toit, pour ne pas se confondre avec lui

// Rectangle englobant de chaque bâtiment, calculé une seule fois. Tester un
// rectangle est très rapide : on ne fait le test précis (pointInRing) que
// pour les rares bâtiments dont le rectangle contient le lieu.
const boxes = new WeakMap();
function boxOf(building) {
  let box = boxes.get(building);
  if (!box) {
    box = { minLng: Infinity, maxLng: -Infinity, minLat: Infinity, maxLat: -Infinity };
    for (const polygon of building.polygons) {
      for (const [lng, lat] of polygon[0]) {
        box.minLng = Math.min(box.minLng, lng); box.maxLng = Math.max(box.maxLng, lng);
        box.minLat = Math.min(box.minLat, lat); box.maxLat = Math.max(box.maxLat, lat);
      }
    }
    boxes.set(building, box);
  }
  return box;
}

/** Le bâtiment qui contient ce point, ou null. */
export function findBuildingAt(buildings, lng, lat) {
  for (const building of buildings) {
    const b = boxOf(building);
    if (lng < b.minLng || lng > b.maxLng || lat < b.minLat || lat > b.maxLat) continue;
    if (building.polygons.some((polygon) => pointInRing([lng, lat], polygon[0]))) return building;
  }
  return null;
}

/**
 * @param {Array<{ lng: number, lat: number }>} places  lieux posés sur ce plateau
 * @param {object[]} buildings  bâtiments du quartier (buildingsLoader.js)
 * @returns {Group}
 */
export function buildPlaceHighlights(places, buildings) {
  const roofs = [];
  const edges = [];
  const group = new Group();
  const done = new Set(); // deux lieux dans le même bâtiment : on ne le peint qu'une fois

  for (const place of places) {
    const building = findBuildingAt(buildings, place.lng, place.lat);
    if (!building) {
      group.add(groundRing(place));
      continue;
    }
    if (done.has(building)) continue;
    done.add(building);
    const y = building.height + ROOF_LIFT;

    for (const polygon of building.polygons) {
      const [outer, ...holes] = polygon.map(projectRing);
      if (outer.length < 3) continue;
      // Toit : le polygone découpé en triangles (cours intérieures comprises)
      const points = [...outer, ...holes.flat()];
      for (const tri of ShapeUtils.triangulateShape(outer, holes)) {
        for (const i of tri) roofs.push(points[i].x, y, points[i].y);
      }
      // Arêtes : le contour du toit et les angles verticaux
      for (const ring of [outer, ...holes]) {
        ring.forEach((p, i) => {
          const q = ring[(i + 1) % ring.length];
          edges.push(p.x, y, p.y, q.x, y, q.y);
          edges.push(p.x, 0, p.y, p.x, y, p.y);
        });
      }
    }
  }

  if (roofs.length > 0) {
    const roof = new Mesh(geometry(roofs), new MeshBasicMaterial({ color: COLORS.roof, side: DoubleSide }));
    group.add(roof, new LineSegments(geometry(edges), new LineBasicMaterial({ color: COLORS.edges })));
  }
  return group;
}

/** Anneau au sol pour un lieu hors des bâtiments. */
function groundRing(place) {
  const { x, z } = toLocal(place.lng, place.lat);
  const mesh = new Mesh(
    new RingGeometry(9, 14, 40).rotateX(-Math.PI / 2).translate(x, 0.6, z),
    new MeshBasicMaterial({ color: COLORS.roof, side: DoubleSide }),
  );
  return mesh;
}

function geometry(positions) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  return g;
}
