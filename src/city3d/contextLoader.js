// Le « contexte » d'un quartier : ce qui n'est pas un bâtiment, mais qui aide à
// le reconnaître. Les rues (avec leur nom et leur largeur), l'eau (la Seine)
// la végétation (jardins, alignements d'arbres), les ponts et les
// constructions élevées (clochers, cheminées, antennes). Tout vient de la BD TOPO.
//
// On charge un rectangle un peu plus grand que le quartier : on voit ainsi les
// rues voisines, et le terrain ne s'arrête pas net à la limite.

import { fetchLayer, toPolygons } from './wfs.js';

// Largeur par défaut (m) quand la BD TOPO ne la donne pas
const DEFAULT_WIDTH = {
  'Route à 2 chaussées': 14,
  'Route à 1 chaussée': 7,
  'Rond-point': 10,
  'Bretelle': 6,
  'Route empierrée': 4,
  'Chemin': 3,
  'Sentier': 2,
  'Escalier': 2.5,
};

/**
 * @param {{ minLng, minLat, maxLng, maxLat }} bbox
 * @param {{ signal?: AbortSignal }} options
 * @returns {Promise<{
 *   roads: object[], water: Array<{ polygon: number[][][], depth: number }>, vegetation: number[][][][],
 *   bridges: number[][][][], towers: Array<{ lng: number, lat: number, top: number, kind: string }>,
 * }>}
 */
export async function loadContext(bbox, { signal } = {}) {
  // Les trois couches sont demandées en parallèle. Si l'une échoue (service
  // momentanément indisponible), on affiche quand même les autres :
  // Promise.allSettled n'abandonne pas tout à la première erreur, contrairement à Promise.all.
  const [roads, water, vegetation, bridges, towers] = await Promise.allSettled([
    fetchLayer('BDTOPO_V3:troncon_de_route', bbox,
      ['nature', 'nom_voie_ban_gauche', 'nom_voie_ban_droite', 'nom_collaboratif_gauche', 'nom_collaboratif_droite',
        'largeur_de_chaussee', 'position_par_rapport_au_sol'],
      { signal }),
    fetchLayer('BDTOPO_V3:surface_hydrographique', bbox, ['nature'], { signal }),
    fetchLayer('BDTOPO_V3:zone_de_vegetation', bbox, ['nature'], { signal }),
    fetchLayer('BDTOPO_V3:construction_surfacique', bbox, ['nature'], { signal }),
    fetchLayer('BDTOPO_V3:construction_ponctuelle', bbox, ['nature'], { signal }),
  ]);
  if (signal?.aborted) throw new DOMException('Chargement annulé', 'AbortError');
  for (const r of [roads, water, vegetation, bridges, towers]) {
    if (r.status === 'rejected') console.warn('Couche de contexte indisponible :', r.reason);
  }

  return {
    roads: (roads.value ?? []).map(toRoad).filter(Boolean),
    // La Seine et les canaux coulent environ 5 m sous les quais ; un bassin
    // de jardin n'a qu'un rebord.
    water: (water.value ?? []).flatMap((f) => toPolygons(f.geometry).map((polygon) => ({
      polygon,
      depth: f.properties.nature === 'Réservoir-bassin' ? 0.6 : 5,
    }))),
    vegetation: (vegetation.value ?? []).flatMap((f) => toPolygons(f.geometry)),
    bridges: (bridges.value ?? [])
      .filter((f) => f.properties.nature === 'Pont')
      .flatMap((f) => toPolygons(f.geometry)),
    // Points dont la 3e coordonnée est l'altitude du sommet (en m au-dessus du
    // niveau de la mer, et non au-dessus du sol).
    towers: (towers.value ?? [])
      .filter((f) => f.geometry?.type === 'Point' && f.geometry.coordinates[2] > -100)
      .map((f) => {
        const [lng, lat, top] = f.geometry.coordinates;
        return { lng, lat, top, kind: f.properties.nature };
      }),
  };
}

function toRoad(feature) {
  const g = feature.geometry;
  if (g?.type !== 'LineString' || g.coordinates.length < 2) return null;
  const p = feature.properties;
  // Position par rapport au sol : négative = tunnel. On ne montre que la surface.
  if (Number(p.position_par_rapport_au_sol) < 0) return null;
  return {
    // [lng, lat, altitude] ; l'altitude vaut -1000 quand elle est inconnue
    coords: g.coordinates,
    width: p.largeur_de_chaussee > 0 ? p.largeur_de_chaussee : DEFAULT_WIDTH[p.nature] ?? 5,
    // Nom officiel de la Base Adresse Nationale (« Carrefour de l'Odéon »), avec
    // accents et apostrophes. À défaut, le nom abrégé en majuscules de la BD TOPO
    // (« CARREFOUR DE L ODEON »), que ground.js remet en forme.
    name: p.nom_voie_ban_gauche || p.nom_voie_ban_droite || '',
    rawName: p.nom_collaboratif_gauche || p.nom_collaboratif_droite || '',
    kind: p.nature,
  };
}
