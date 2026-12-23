// Les endroits connus d'un quartier : quels noms afficher sur le plateau ?
//
// La BD TOPO recense tout, de la tour Eiffel à l'agence pour l'emploi. Pour
// retenir où l'on a posé ses mots, on ne veut que des repères : monuments,
// églises, musées, théâtres, jardins, places, stations de métro… On les classe
// du plus au moins important ; labels.js affiche les premiers, tant qu'il
// reste de la place à l'écran.

import { pointInRing } from '../utils/geo.js';
import { toPolygons } from './wfs.js';

// Pour chaque catégorie de la BD TOPO : l'icône, l'importance minimale demandée
// (l'IGN note de 1, majeur, à 6, local) et un décalage dans le classement.
const RULES = {
  'Culte chrétien': { kind: 'church', max: 5 },
  'Culte israélite': { kind: 'worship', max: 5 },
  'Culte musulman': { kind: 'worship', max: 5 },
  'Culte divers': { kind: 'worship', max: 5 },
  'Musée': { kind: 'museum', max: 6 },
  'Monument': { kind: 'monument', max: 6 },
  'Vestige archéologique': { kind: 'monument', max: 6 },
  'Tombeau': { kind: 'monument', max: 5 },
  'Salle de spectacle ou conférence': { kind: 'theatre', max: 5, shift: 0.3 },
  'Centre de documentation': { kind: 'library', max: 4 },
  'Université': { kind: 'school', max: 4, shift: 0.5 },
  'Enseignement supérieur': { kind: 'school', max: 4, shift: 0.5 },
  'Lycée': { kind: 'school', max: 5, shift: 1 },
  'Hôpital': { kind: 'hospital', max: 5, shift: 0.5 },
  'Mairie': { kind: 'civic', max: 5 },
  'Palais de justice': { kind: 'civic', max: 3 },
  'Préfecture': { kind: 'civic', max: 3, shift: 1 },
  'Marché': { kind: 'market', max: 6 },
  'Divers commercial': { kind: 'market', max: 6 },
  'Parc zoologique': { kind: 'park', max: 6 },
  'Stade': { kind: 'sport', max: 5, shift: 0.5 },
  'Science': { kind: 'school', max: 4 },
};
const GREEN = new Set(['Parc', 'Square', 'Jardin public', 'Jardin botanique']);
// Un square ou une place « d'importance locale » (6) n'est retenu que s'il est assez grand.
const MIN_LOCAL_AREA = 1800; // m²

// Les administrations sont presque toutes notées 1 (ministères, directions
// générales…). On ne garde que celles que l'on reconnaît de la rue.
const FAMOUS_OFFICES = /^(Sénat|Assemblée Nationale|Palais de l'Élysée$|Hôtel Matignon|Banque de France|Hôtel des Monnaies|Conseil Constitutionnel|Institut de France|Cour des Comptes)/i;

const STATIONS = {
  'Station de métro': { kind: 'metro', rank: 4.4 },
  'Gare voyageurs uniquement': { kind: 'train', rank: 2.6 },
  'Gare voyageurs et fret': { kind: 'train', rank: 2.6 },
};
const LONG_NAME = 32; // caractères : au-delà, on ne garde que ce qui précède le premier tiret
const SAME_PLACE = 160; // m : une station a souvent un point par ligne, un seul nom suffit

/**
 * @param {object[]} areas     features « zone d'activité ou d'intérêt »
 * @param {object[]} stations  features « équipement de transport »
 * @returns {Array<{ name: string, kind: string, rank: number, lng: number, lat: number, area: number, ring: number[][] }>}
 *   du plus au moins important ; ring : le contour, en [lng, lat]
 */
export function selectKnownPlaces(areas, stations) {
  const places = [];
  for (const f of areas) {
    const p = f.properties;
    if (!p.toponyme || p.etat_de_l_objet === 'En projet') continue;
    const importance = Number(p.importance) || 6;
    const shape = largestPolygon(f);
    if (!shape) continue;

    let kind = null;
    let rank = importance;
    if (p.nature === 'Espace public') {
      kind = isGreen(p) ? 'park' : 'square';
      if (importance === 6 && shape.area < MIN_LOCAL_AREA) continue;
      rank += importance === 6 ? 0.6 - Math.min(0.5, shape.area / 40_000) : 0;
    } else if (FAMOUS_OFFICES.test(p.toponyme.trim())) {
      kind = 'civic';
      rank = 2.5;
    } else {
      const rule = RULES[p.nature];
      if (!rule || importance > rule.max) continue;
      kind = rule.kind;
      rank += rule.shift ?? 0;
    }
    places.push({ name: tidy(p.toponyme), kind, rank, ...inside(shape.polygon), area: shape.area, ring: shape.polygon[0] });
  }
  for (const f of stations) {
    const rule = STATIONS[f.properties.nature];
    const shape = rule && f.properties.toponyme ? largestPolygon(f) : null;
    if (!shape) continue;
    // « Palais Royal (Musée du Louvre) » → « Palais Royal »
    const name = tidy(f.properties.toponyme.replace(/\s*\(.*\)/, ''));
    const metro = f.properties.nature_detaillee === 'Gare RER';
    places.push({ name, kind: metro ? 'metro' : rule.kind, rank: metro ? 4.2 : rule.rank, ...inside(shape.polygon), area: shape.area, ring: shape.polygon[0] });
  }

  places.sort((a, b) => a.rank - b.rank || b.area - a.area);
  // Doublons : même nom, à deux pas
  return places.filter((p, i) => !places.slice(0, i).some((q) => q.name === p.name && meters(p, q) < SAME_PLACE));
}

/** Les parcs, squares et jardins, pour les peindre en vert (ground.js). */
export function selectLawns(areas) {
  return areas
    .filter((f) => f.properties.nature === 'Espace public' && isGreen(f.properties))
    .flatMap((f) => toPolygons(f.geometry));
}

/** Un « square » qui s'appelle « Place… » ou « Cour… » est pavé, pas planté. */
const isGreen = (p) => GREEN.has(p.nature_detaillee) && !/^(Place|Cour|Parvis|Esplanade|Terrasse)\b/i.test(p.toponyme ?? '');

/**
 * Un nom plus court, donc plus lisible :
 *   « le Caveau de la Huchette » → « Le Caveau de la Huchette »
 *   « Lycée Général et Technologique Louis le Grand » → « Lycée Louis le Grand »
 *   « Mairie de Paris - 18e Arrondissement » → « Mairie du 18e »
 *   « Musée Adam Mickiewicz - Boleslas Biegas - Salon Frédéric Chopin » → « Musée Adam Mickiewicz »
 */
function tidy(name) {
  let short = name.trim()
    .replace(/^Lycée (Général et Technologique|Général|Technologique|Professionnel|Polyvalent) (?=\S)/i, 'Lycée ')
    .replace(/^Mairie de Paris - (\d+er?) Arrondissement$/i, 'Mairie du $1');
  if (short.length > LONG_NAME) short = short.split(' - ')[0];
  return short.charAt(0).toUpperCase() + short.slice(1);
}

function largestPolygon(feature) {
  let best = null;
  for (const polygon of toPolygons(feature.geometry)) {
    const area = areaOf(polygon[0]);
    if (!best || area > best.area) best = { polygon, area };
  }
  return best;
}

/** Un point bien à l'intérieur du polygone, où accrocher le nom. */
function inside(polygon) {
  const ring = polygon[0];
  const has = (p) => pointInRing(p, ring) && !polygon.slice(1).some((hole) => pointInRing(p, hole));
  let lng = 0, lat = 0;
  for (const [x, y] of ring) {
    lng += x / ring.length;
    lat += y / ring.length;
  }
  if (has([lng, lat])) return { lng, lat };
  // Forme en L, en anneau… : on prend, parmi quelques points de la zone, le
  // plus proche du centre.
  const lngs = ring.map((p) => p[0]), lats = ring.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...lngs), Math.max(...lngs), Math.min(...lats), Math.max(...lats)];
  let best = null;
  for (let i = 1; i < 12; i++) {
    for (let j = 1; j < 12; j++) {
      const p = [x0 + ((x1 - x0) * i) / 12, y0 + ((y1 - y0) * j) / 12];
      if (!has(p)) continue;
      const d = (p[0] - lng) ** 2 + (p[1] - lat) ** 2;
      if (!best || d < best.d) best = { d, lng: p[0], lat: p[1] };
    }
  }
  return best ? { lng: best.lng, lat: best.lat } : { lng, lat };
}

const M_LAT = 111_320;
const mLng = (lat) => M_LAT * Math.cos((lat * Math.PI) / 180);
const meters = (a, b) => Math.hypot((a.lng - b.lng) * mLng(a.lat), (a.lat - b.lat) * M_LAT);

function areaOf(ring) {
  let area = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const ax = ring[i][0] - ring[0][0], ay = ring[i][1] - ring[0][1];
    const bx = ring[i + 1][0] - ring[0][0], by = ring[i + 1][1] - ring[0][1];
    area += ax * by - bx * ay;
  }
  return Math.abs(area / 2) * M_LAT * mLng(ring[0][1]);
}
