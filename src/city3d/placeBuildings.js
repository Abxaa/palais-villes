// Le bâtiment de chaque lieu, mis en couleur sur le plateau.
//
// Pour la mémoire, « mon lieu, c'est cet immeuble-là » se retient mieux qu'un
// point. On cherche donc le bâtiment qui contient chaque lieu, et on repeint
// son toit et ses murs en vert : de loin, on repère d'un coup d'œil où sont ses
// lieux sur le plateau.
//
// Un lieu posé dans la rue ou sur une place n'a pas de bâtiment : on dessine
// alors un anneau au sol, comme le socle d'un pion.

import { Color, DoubleSide, Group, Mesh, MeshBasicMaterial, RingGeometry } from 'three';
import { toLocal } from './projection.js';

const GREEN = 0x069e2d; // le vert le plus vif de la palette de l'appli

/** Couleurs du bâtiment d'un lieu (voir repaint, dans scene3d.js). */
export const PLACE_PAINT = { roof: new Color(GREEN), wall: new Color(0xa9e0b4) };

/**
 * @param {Array<{ lng: number, lat: number }>} places  lieux posés sur ce plateau
 * @param {(x: number, z: number) => object | null} buildingAt  (lookup.js)
 * @param {Map<object, object>} parts  où est chaque bâtiment dans la géométrie (wireframe.js)
 * @returns {{ parts: object[], rings: Group }}  parts : à repeindre ; rings : les anneaux au sol
 */
export function findPlaceBuildings(places, buildingAt, parts) {
  const found = new Set(); // deux lieux dans le même bâtiment : on ne le peint qu'une fois
  const rings = new Group();
  for (const place of places) {
    const { x, z } = toLocal(place.lng, place.lat);
    const part = parts.get(buildingAt(x, z));
    if (part) found.add(part);
    else rings.add(groundRing(x, z));
  }
  return { parts: [...found], rings };
}

/** Anneau au sol pour un lieu hors des bâtiments. */
function groundRing(x, z) {
  return new Mesh(
    new RingGeometry(7, 11, 40).rotateX(-Math.PI / 2).translate(x, 0.6, z),
    new MeshBasicMaterial({ color: GREEN, side: DoubleSide }),
  );
}
