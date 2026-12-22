// Le « contexte » d'un quartier : ce qui n'est pas un bâtiment, mais qui aide à
// le reconnaître. Les rues (avec leur nom et leur largeur), l'eau (la Seine),
// la végétation (jardins, alignements d'arbres), les ponts, les constructions
// élevées (clochers, cheminées, antennes), les voies ferrées, les terrains de
// sport et les endroits connus. Tout vient de la BD TOPO.
//
// Ces couches débordent un peu du quartier : le plateau les découpe à son
// contour (voir board.js).

import { fetchLayer, toPolygons } from './wfs.js';
import { selectKnownPlaces, selectLawns } from './knownPlaces.js';

// Largeur par défaut (m) quand la BD TOPO ne la donne pas
const DEFAULT_WIDTH = {
  'Route à 2 chaussées': 14,
  'Route à 1 chaussée': 7,
  'Rond-point': 10,
  'Bretelle': 6,
  'Route empierrée': 4,
  'Chemin': 3,
  'Sentier': 2.6,
  'Escalier': 2.8,
};
// Voies sans voitures : dessinées comme des allées claires, pas comme des chaussées
const PATHS = new Set(['Sentier', 'Escalier', 'Chemin', 'Route empierrée']);

/**
 * @param {{ minLng, minLat, maxLng, maxLat }} bbox
 * @param {{ signal?: AbortSignal }} options
 * @returns {Promise<{
 *   roads: object[],
 *   water: Array<{ polygon: number[][][], depth: number }>,
 *   woods: number[][][][],     // bois et bosquets (à colorier)
 *   planted: number[][][][],   // tout ce qui porte des arbres
 *   lawns: number[][][][],     // parcs, squares, jardins
 *   bridges: number[][][][],
 *   towers: Array<{ lng: number, lat: number, top: number, kind: string }>,
 *   rails: number[][][],
 *   pitches: Array<{ polygon: number[][][], kind: string }>,
 *   known: Array<{ name: string, kind: string, rank: number, lng: number, lat: number }>,
 * }>}
 */
export async function loadContext(bbox, { signal } = {}) {
  // Toutes les couches sont demandées en parallèle. Si l'une échoue (service
  // momentanément indisponible), on affiche quand même les autres :
  // Promise.allSettled n'abandonne pas tout à la première erreur, contrairement à Promise.all.
  const layer = (name, properties) => fetchLayer(`BDTOPO_V3:${name}`, bbox, properties, { signal });
  const results = await Promise.allSettled([
    layer('troncon_de_route',
      ['nature', 'nom_voie_ban_gauche', 'nom_voie_ban_droite', 'nom_collaboratif_gauche', 'nom_collaboratif_droite',
        'largeur_de_chaussee', 'position_par_rapport_au_sol', 'etat_de_l_objet']),
    layer('surface_hydrographique', ['nature', 'position_par_rapport_au_sol']),
    layer('zone_de_vegetation', ['nature']),
    layer('construction_surfacique', ['nature']),
    layer('construction_ponctuelle', ['nature']),
    layer('zone_d_activite_ou_d_interet', ['nature', 'nature_detaillee', 'toponyme', 'importance', 'etat_de_l_objet']),
    layer('equipement_de_transport', ['nature', 'nature_detaillee', 'toponyme']),
    layer('troncon_de_voie_ferree', ['nature', 'position_par_rapport_au_sol']),
    layer('terrain_de_sport', ['nature', 'nature_detaillee']),
  ]);
  if (signal?.aborted) throw new DOMException('Chargement annulé', 'AbortError');
  const [roads, water, vegetation, surfaces, points, areas, stations, rails, pitches] = results.map((r) => {
    if (r.status === 'rejected') console.warn('Couche de contexte indisponible :', r.reason);
    return r.value ?? [];
  });

  return {
    roads: roads.map(toRoad).filter(Boolean),
    // La Seine et les canaux coulent environ 5 m sous les quais ; un bassin
    // de jardin n'a qu'un rebord. Le canal Saint-Martin passe sous la place de
    // la Bastille : l'eau souterraine ne se voit pas.
    water: water.filter((f) => !underground(f)).flatMap((f) => toPolygons(f.geometry).map((polygon) => ({
      polygon,
      depth: f.properties.nature.startsWith('Réservoir') ? 0.6 : 5,
    }))),
    // Dans la BD TOPO, une « haie » est en ville une rangée d'arbres sur un
    // trottoir : on y plante des arbres, sans colorier le trottoir en vert.
    woods: vegetation.filter((f) => f.properties.nature !== 'Haie').flatMap((f) => toPolygons(f.geometry)),
    planted: vegetation.flatMap((f) => toPolygons(f.geometry)),
    lawns: selectLawns(areas),
    bridges: surfaces
      .filter((f) => f.properties.nature === 'Pont')
      .flatMap((f) => toPolygons(f.geometry)),
    // Points dont la 3e coordonnée est l'altitude du sommet (en m au-dessus du
    // niveau de la mer, et non au-dessus du sol).
    towers: points
      .filter((f) => f.geometry?.type === 'Point' && f.geometry.coordinates[2] > -100)
      .map((f) => {
        const [lng, lat, top] = f.geometry.coordinates;
        return { lng, lat, top, kind: f.properties.nature };
      }),
    rails: rails
      .filter((f) => f.geometry?.type === 'LineString' && !underground(f) && f.properties.nature !== 'Métro')
      .map((f) => f.geometry.coordinates),
    pitches: pitches.flatMap((f) => toPolygons(f.geometry).map((polygon) => ({
      polygon,
      kind: `${f.properties.nature} ${f.properties.nature_detaillee ?? ''}`,
    }))),
    known: selectKnownPlaces(areas, stations),
  };
}

/** Position par rapport au sol : négative = tunnel ou canal couvert. */
const underground = (feature) => Number(feature.properties.position_par_rapport_au_sol) < 0;

function toRoad(feature) {
  const g = feature.geometry;
  if (g?.type !== 'LineString' || g.coordinates.length < 2) return null;
  const p = feature.properties;
  if (underground(feature) || p.etat_de_l_objet === 'En projet') return null; // on ne montre que la surface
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
    isPath: PATHS.has(p.nature),
    onBridge: Number(p.position_par_rapport_au_sol) > 0,
  };
}
