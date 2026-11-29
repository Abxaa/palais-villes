// Passage des coordonnées géographiques (degrés) à des mètres pour la 3D.
//
// three.js travaille dans un repère cartésien : x, y, z en unités arbitraires.
// On choisit 1 unité = 1 mètre, avec :
//   x = vers l'est, y = vers le haut, z = vers le sud (donc -z = nord).
// C'est la convention habituelle de three.js : y vers le haut et une caméra
// qui regarde par défaut vers -z, ici vers le nord.
//
// Pourquoi une origine locale ? Le GPU calcule en nombres flottants 32 bits,
// soit environ 7 chiffres significatifs. Avec des coordonnées de plusieurs
// millions de mètres (Web Mercator par exemple), on perdrait le décimètre et
// les lignes se mettraient à trembler. Autour d'une origine au centre de Paris,
// les valeurs restent sous 10 000 m : on garde une précision au millimètre.
//
// La formule est une projection « équirectangulaire locale » : un degré de
// latitude vaut toujours ~111 km, un degré de longitude vaut 111 km × cos(latitude).
// Comme cos(latitude) est fixé à celui de l'origine, l'erreur reste autour de
// 0,1 % aux bords de Paris. Surtout, lieux et bâtiments passent par la même
// formule : ils restent parfaitement alignés entre eux.

const EARTH_RADIUS = 6378137; // mètres (ellipsoïde WGS84)
const DEG = Math.PI / 180;

/** Point zéro des routes de France, sur le parvis de Notre-Dame. */
export const ORIGIN = { lng: 2.3488, lat: 48.85341 };

const METERS_PER_DEG_LAT = EARTH_RADIUS * DEG;
const METERS_PER_DEG_LNG = METERS_PER_DEG_LAT * Math.cos(ORIGIN.lat * DEG);

/** Degrés → mètres locaux { x, z }. */
export function toLocal(lng, lat) {
  return {
    x: (lng - ORIGIN.lng) * METERS_PER_DEG_LNG,
    z: -(lat - ORIGIN.lat) * METERS_PER_DEG_LAT,
  };
}

/** Mètres locaux → degrés. Servira aux étapes 3 et 4. */
export function toLngLat(x, z) {
  return {
    lng: ORIGIN.lng + x / METERS_PER_DEG_LNG,
    lat: ORIGIN.lat - z / METERS_PER_DEG_LAT,
  };
}
