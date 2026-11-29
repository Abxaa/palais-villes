// Petites fonctions de géométrie sur des coordonnées [lng, lat].

/**
 * Le point est-il dans le polygone ? Algorithme du « lancer de rayon » :
 * on trace une demi-droite horizontale depuis le point et on compte combien
 * de fois elle traverse le contour. Un nombre impair veut dire « dedans ».
 *
 * @param {[number, number]} point
 * @param {Array<[number, number]>} ring  contour fermé
 */
export function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const crosses = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

/** Rectangle englobant d'un contour. */
export function ringBBox(ring) {
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  for (const [lng, lat] of ring) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return { minLng, minLat, maxLng, maxLat };
}
