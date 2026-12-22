// Chargement des bâtiments d'un quartier depuis la BD TOPO de l'IGN.

import { pointInRing } from '../utils/geo.js';
import { fetchLayer, toPolygons } from './wfs.js';

const FLOOR_HEIGHT = 3;    // m, quand seul le nombre d'étages est connu
const DEFAULT_HEIGHT = 10; // m, quand on ne sait rien d'un bâtiment de taille normale
const MIN_HEIGHT = 2.5;

// Sans hauteur ni étages, c'est presque toujours un kiosque, un abri ou une
// statue : la moitié font moins de 15 m² au sol. On se fie donc à la surface.
const SMALL_AREA = 45;     // m²
const SMALL_HEIGHT = 3.2;  // m
const MEDIUM_AREA = 110;
const MEDIUM_HEIGHT = 6;

// Matériaux des murs et de la toiture : des codes à deux chiffres venus du
// cadastre (« fichiers fonciers »). Le premier chiffre est le matériau
// principal : 30 = zinc, 23 = ardoise et zinc, 00 = inconnu…
const WALL_CODES = { 1: 'stone', 2: 'rubble', 3: 'concrete', 4: 'brick', 5: 'plaster' };
const ROOF_CODES = { 1: 'tile', 2: 'slate', 3: 'zinc', 4: 'gravel' };

/**
 * @typedef {{
 *   height: number,               // du sol à la gouttière, en mètres
 *   floors: number | null,
 *   groundAltitude: number | null,
 *   nature: string, usage: string,
 *   light: boolean,               // construction légère (auvent, abri…)
 *   year: number | null,          // année de construction, connue 6 fois sur 10
 *   wall: string | null, roof: string | null,   // matériaux, null si inconnus
 *   roofRise: number | null,      // hauteur du comble, si l'IGN l'a mesurée
 *   area: number,                 // m² au sol
 *   seed: number,                 // nombre « au hasard » mais fixe, entre 0 et 1
 *   polygons: number[][][][], anchor: [number, number],
 * }} Building
 */

/**
 * Charge les bâtiments d'un quartier.
 *
 * 1. On demande tous les bâtiments du rectangle englobant le quartier, page par page.
 * 2. On ne garde que ceux dont le centre tombe dans le polygone du quartier.
 *    Un bâtiment à cheval sur une limite n'appartient ainsi qu'à un seul quartier.
 *
 * @param {{ ring: Array<[number, number]>, bbox: object }} quarter
 * @param {{ signal?: AbortSignal, onProgress?: (loaded: number, total: number) => void }} options
 * @returns {Promise<Building[]>}
 */
export async function loadQuarterBuildings(quarter, { signal, onProgress } = {}) {
  const features = await fetchLayer(
    'BDTOPO_V3:batiment',
    quarter.bbox,
    ['hauteur', 'nombre_d_etages', 'nature', 'usage_1', 'construction_legere', 'etat_de_l_objet',
      'date_d_apparition', 'materiaux_des_murs', 'materiaux_de_la_toiture',
      'altitude_minimale_sol', 'altitude_minimale_toit', 'altitude_maximale_toit'],
    { signal, onProgress },
  );
  return features.map(toBuilding).filter((b) => b && pointInRing(b.anchor, quarter.ring));
}

/** Feature GeoJSON → bâtiment (ou null si inexploitable). */
function toBuilding(feature) {
  // Un bâtiment peut être formé de plusieurs polygones (MultiPolygon). Chaque
  // polygone = [contour extérieur, trou 1, trou 2…], les trous étant par exemple
  // des cours intérieures. Les coordonnées sont [lng, lat, altitude du toit].
  const polygons = toPolygons(feature.geometry);
  const outer = polygons[0]?.[0];
  if (!outer || outer.length < 4) return null;

  const p = feature.properties;
  if (p.etat_de_l_objet === 'En projet') return null; // pas encore construit
  const area = polygons.reduce((sum, polygon) => sum + areaOf(polygon), 0);
  const anchor = centroid(outer);
  const rise = p.altitude_maximale_toit - p.altitude_minimale_toit;
  return {
    height: estimateHeight(p, area),
    floors: p.nombre_d_etages > 0 ? p.nombre_d_etages : null,
    // Altitude du sol au pied du bâtiment (m, NGF). La BD TOPO met -1000 quand elle est inconnue.
    groundAltitude: p.altitude_minimale_sol > -100 ? p.altitude_minimale_sol : null,
    nature: p.nature ?? '',
    usage: p.usage_1 ?? '',
    light: p.construction_legere === true,
    year: Number.parseInt(p.date_d_apparition, 10) || null, // « 1880-01-01Z » → 1880
    wall: WALL_CODES[(p.materiaux_des_murs ?? '')[0]] ?? null,
    roof: ROOF_CODES[(p.materiaux_de_la_toiture ?? '')[0]] ?? null,
    // À Paris, l'altitude du haut du toit n'est connue que pour un bâtiment sur dix.
    roofRise: p.altitude_maximale_toit > -100 && p.altitude_minimale_toit > -100 && rise > 0 ? rise : null,
    area,
    seed: hash(anchor[0] * 1e4, anchor[1] * 1e4),
    polygons,
    anchor,
  };
}

function estimateHeight({ hauteur, nombre_d_etages, nature }, area) {
  if (hauteur > 0) return Math.max(hauteur, MIN_HEIGHT);
  if (nombre_d_etages > 0) return nombre_d_etages * FLOOR_HEIGHT;
  if (nature === 'Tour, donjon') return 25;
  if (area < SMALL_AREA) return SMALL_HEIGHT;
  return area < MEDIUM_AREA ? MEDIUM_HEIGHT : DEFAULT_HEIGHT;
}

/** Moyenne des sommets : suffisant pour décider à quel quartier appartient un bâtiment. */
function centroid(ring) {
  const n = ring.length - 1; // le dernier point répète le premier
  let lng = 0, lat = 0;
  for (let i = 0; i < n; i++) {
    lng += ring[i][0];
    lat += ring[i][1];
  }
  return [lng / n, lat / n];
}

/** Surface d'un polygone [contour, trous…] en m² (formule du lacet, cours déduites). */
function areaOf(polygon) {
  const latitude = polygon[0][0][1] * (Math.PI / 180);
  const perDegree = 111_320 * 111_320 * Math.cos(latitude);
  const ringArea = (ring) => {
    let sum = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      // On retranche le premier point : avec des nombres proches de zéro, le calcul reste précis.
      const ax = ring[i][0] - ring[0][0], ay = ring[i][1] - ring[0][1];
      const bx = ring[i + 1][0] - ring[0][0], by = ring[i + 1][1] - ring[0][1];
      sum += ax * by - bx * ay;
    }
    return Math.abs(sum / 2) * perDegree;
  };
  const [outer, ...holes] = polygon;
  return holes.reduce((area, hole) => area - ringArea(hole), ringArea(outer));
}

/** Pseudo-hasard stable (le même à chaque chargement) entre 0 et 1. */
export function hash(a, b) {
  const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return s - Math.floor(s);
}
