// Les 80 quartiers administratifs de Paris : c'est l'unité de chargement de la 3D.
//
// Source : open data de la Ville de Paris (jeu « quartier_paris », licence ODbL).
// Le fichier est livré avec l'appli dans public/data/. Vite sert le contenu de
// public/ tel quel à la racine du site, sans le transformer.

import { pointInRing, ringBBox } from '../utils/geo.js';

const URL_QUARTERS = `${import.meta.env.BASE_URL}data/quartiers-paris.geojson`;

let promise = null;

/**
 * @returns {Promise<Array<{ code: number, name: string, arrondissement: number,
 *   ring: Array<[number, number]>, bbox: object }>>}
 */
export function loadQuarters() {
  // On garde la promesse : les appels suivants réutilisent le même chargement.
  promise ??= fetch(URL_QUARTERS)
    .then((res) => {
      if (!res.ok) throw new Error(`Quartiers : HTTP ${res.status}`);
      return res.json();
    })
    .then((geojson) =>
      geojson.features.map((f) => {
        const ring = f.geometry.coordinates[0];
        return {
          code: f.properties.code,
          name: f.properties.nom,
          arrondissement: f.properties.arrondissement,
          ring,
          bbox: ringBBox(ring),
        };
      }),
    )
    .catch((err) => {
      promise = null; // on autorise une nouvelle tentative
      throw err;
    });
  return promise;
}

/** Le quartier qui contient ce point, ou null s'il est hors de Paris. */
export function findQuarterAt(quarters, lng, lat) {
  return (
    quarters.find(
      ({ bbox, ring }) =>
        // Test du rectangle d'abord : il est très rapide et élimine presque tout.
        lng >= bbox.minLng && lng <= bbox.maxLng && lat >= bbox.minLat && lat <= bbox.maxLat &&
        pointInRing([lng, lat], ring),
    ) ?? null
  );
}

export const arrLabel = (n) => (n === 1 ? '1er arrondissement' : `${n}e arrondissement`);

/** Remplit une liste déroulante de quartiers, avec un groupe (<optgroup>) par arrondissement. */
export function fillQuarterSelect(select, quarters) {
  const groups = new Map();
  for (const q of quarters) {
    if (!groups.has(q.arrondissement)) {
      const group = document.createElement('optgroup');
      group.label = arrLabel(q.arrondissement);
      groups.set(q.arrondissement, group);
    }
    groups.get(q.arrondissement).append(new Option(q.name, String(q.code)));
  }
  select.replaceChildren(...groups.values());
}
