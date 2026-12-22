// Les monuments : où ils sont, dans quel sens ils sont tournés, et quelle
// maquette dessiner à leur place.
//
// La BD TOPO ne connaît d'un monument que son contour au sol et une hauteur :
// la tour Eiffel y est un empilement de quatre boîtes. Pour les plus célèbres,
// on remplace donc ces boîtes par une petite maquette, posée exactement sur
// l'emprise réelle (positions et angles mesurés sur les données de l'IGN).
//
// Pour ajouter un monument :
//   1. écrire sa maquette avec la boîte à outils (kit.js), façade vers +z ;
//   2. l'ajouter à la liste ci-dessous.

import { pointInRing } from '../../utils/geo.js';
import { toLocal } from '../projection.js';
import { tileKey } from '../wireframe.js';
import { modeler } from './kit.js';
import { tourEiffel } from './tourEiffel.js';
import { invalides, madeleine, notreDame, pantheon, sacreCoeur, sainteChapelle, saintSulpice } from './eglises.js';
import { centrePompidou, grandPalais, hotelDeVille, museeOrsay, operaGarnier, pyramideDuLouvre } from './palais.js';
import {
  arcDeTriomphe, colonneDeJuillet, colonneVendome, fontaineConcorde, geode, horlogeGareDeLyon, moulin, moulinRouge, obelisque,
  republique, smallArch, statue, statueDeLaLiberte, templeDeLaSibylle, tourSaintJacques,
} from './colonnes.js';

/**
 * lng, lat  : le centre de la maquette
 * facing    : vers où regarde la façade, en degrés (0 = nord, 90 = est, 180 = sud)
 * replaces  : largeur et profondeur (m) de la zone où les bâtiments de l'IGN
 *             sont remplacés. Absent : la maquette s'ajoute à ce qui existe.
 * top       : hauteur du sommet (m), où accrocher le nom
 * perch     : hauteur (m) à laquelle planter le panneau d'un lieu posé ici
 */
export const MONUMENTS = [
  { name: 'Tour Eiffel', lng: 2.294509, lat: 48.858257, facing: 134.6, replaces: [130, 130], top: 332, perch: 122, build: tourEiffel },
  { name: 'Notre-Dame de Paris', lng: 2.34994, lat: 48.853004, facing: 294.3, replaces: [54, 138], top: 98, perch: 46, build: notreDame },
  { name: 'Sainte-Chapelle', lng: 2.345039, lat: 48.855383, facing: 303, replaces: [20, 46], top: 77, perch: 43, build: sainteChapelle },
  { name: 'Sacré-Cœur', lng: 2.343023, lat: 48.88675, facing: 175.6, replaces: [54, 126], top: 86, perch: 84, build: sacreCoeur },
  { name: 'Panthéon', lng: 2.346069, lat: 48.846202, facing: 288, replaces: [86, 116], top: 90, perch: 76, build: pantheon },
  { name: 'Dôme des Invalides', lng: 2.312543, lat: 48.855055, facing: 184.4, replaces: [58, 72], top: 108, perch: 88, build: invalides },
  { name: 'La Madeleine', lng: 2.32446, lat: 48.870037, facing: 206, replaces: [48, 108], top: 34, perch: 33, build: madeleine },
  // Seule la façade et ses deux tours : la nef vient des données.
  { name: 'Saint-Sulpice', lng: 2.334155, lat: 48.850945, facing: 262.7, replaces: [60, 16], top: 72, perch: 42, build: saintSulpice },
  { name: 'Arc de Triomphe', lng: 2.295042, lat: 48.873772, facing: 116, replaces: [48, 26], top: 51, perch: 50, build: arcDeTriomphe },
  { name: 'Arc du Carrousel', lng: 2.332911, lat: 48.861731, facing: 296, replaces: [26, 12], top: 21, perch: 18, build: (m) => smallArch(m, { w: 20, d: 7.6, h: 15 }) },
  { name: 'Pyramide du Louvre', lng: 2.335857, lat: 48.86101, facing: 21.2, replaces: [110, 110], maxHeight: 6, top: 23, perch: 22, build: pyramideDuLouvre },
  { name: 'Opéra Garnier', lng: 2.331737, lat: 48.871968, facing: 164.4, replaces: [104, 136], top: 66, perch: 52, build: operaGarnier },
  { name: 'Centre Pompidou', lng: 2.352438, lat: 48.860528, facing: 290.1, replaces: [170, 78], top: 50, perch: 46, build: centrePompidou },
  { name: 'Hôtel de Ville', lng: 2.352531, lat: 48.856426, facing: 290, top: 59, perch: 42, build: hotelDeVille },
  { name: "Musée d'Orsay", lng: 2.32659, lat: 48.859919, facing: 24.6, replaces: [176, 80], top: 40, perch: 34, build: museeOrsay },
  { name: 'Grand Palais', lng: 2.312546, lat: 48.866144, facing: 91.7, replaces: [38, 38], minHeight: 40, top: 62, perch: 54, build: grandPalais },
  { name: 'Tour Saint-Jacques', lng: 2.34893, lat: 48.857998, facing: 201, replaces: [16, 16], top: 58, perch: 54, build: tourSaintJacques },
  { name: 'Obélisque de la Concorde', lng: 2.321131, lat: 48.865476, facing: 116, replaces: [8, 8], top: 34, perch: 34, build: obelisque },
  { name: null, lng: 2.3215, lat: 48.865998, facing: 116, replaces: [14, 14], top: 9, perch: 9, build: fontaineConcorde },
  { name: null, lng: 2.320752, lat: 48.86496, facing: 116, replaces: [14, 14], top: 9, perch: 9, build: fontaineConcorde },
  { name: 'Colonne Vendôme', lng: 2.329462, lat: 48.867499, facing: 206, top: 46, perch: 46, build: colonneVendome },
  { name: 'Colonne de Juillet', lng: 2.369124, lat: 48.853166, facing: 250, top: 53, perch: 53, build: colonneDeJuillet },
  { name: 'Monument à la République', lng: 2.363826, lat: 48.867505, facing: 225, replaces: [16, 16], top: 26, perch: 26, build: republique },
  { name: 'Statue de la Liberté', lng: 2.279704, lat: 48.850028, facing: 222, replaces: [8, 8], top: 29, perch: 29, build: statueDeLaLiberte },
  { name: 'Horloge de la gare de Lyon', lng: 2.372922, lat: 48.844691, facing: 311, replaces: [13, 13], top: 69, perch: 66, build: horlogeGareDeLyon },
  { name: 'Moulin Rouge', lng: 2.332278, lat: 48.884147, facing: 200, replaces: [9, 9], top: 29, perch: 24, build: moulinRouge },
  { name: 'La Géode', lng: 2.388683, lat: 48.894571, facing: 163, replaces: [40, 40], top: 34, perch: 33, build: geode },
  { name: 'Temple de la Sibylle', lng: 2.383096, lat: 48.881074, facing: 180, replaces: [12, 12], top: 42, perch: 41, build: templeDeLaSibylle },
];

// Quelques données de l'IGN à corriger. `at` : un point dans le bâtiment.
const FIXES = [
  // L'esplanade de la bibliothèque François-Mitterrand est donnée à 90 m de
  // haut, comme les quatre tours en forme de livres ouverts qui la bordent.
  { at: [2.374976, 48.833655], minArea: 20_000, change: { height: 10.5, year: 1996 } },
  // Sous ses ailes, le Moulin-Rouge est un bâtiment bas.
  { at: [2.332721, 48.884442], minArea: 2000, change: { height: 11 } },
  // Époques inconnues de l'IGN
  { at: [2.37, 48.8522], minArea: 4000, change: { year: 1989 } },   // Opéra Bastille
  { at: [2.370867, 48.852327], minArea: 1500, change: { year: 1989 } },
  // La tour Montparnasse : une façade de verre sombre
  { at: [2.321983, 48.842111], minArea: 1000, change: { nature: 'Tour sombre' } },
];

const EDGE = 8; // m : un monument à cette distance du bord est encore sur le plateau
const CORNERS = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [0.7, -0.7], [-0.7, 0.7], [-0.7, -0.7]];

/** Une statue sans nom : presque toujours moins de 45 m² au sol, et pas de hauteur mesurée. */
const isStatue = (b) => b.nature === 'Monument' && b.area < 45 && b.height < 8;

/**
 * Choisit les maquettes à dresser sur ce plateau, et les bâtiments qu'elles
 * remplacent (on leur ajoute `building.monument`).
 *
 * @param {import('../buildingsLoader.js').Building[]} buildings
 * @param {(x: number, z: number) => boolean} inside
 * @returns {{ models: object[], ordinary: object[] }}  ordinary : les bâtiments à dessiner normalement
 */
export function chooseModels(buildings, inside) {
  for (const { at, minArea, change } of FIXES) {
    const target = buildings.find((b) => b.area > minArea && b.polygons.some((p) => pointInRing(at, p[0])));
    if (target) Object.assign(target, change);
  }

  const models = [];
  for (const monument of MONUMENTS) {
    const { x, z } = toLocal(monument.lng, monument.lat);
    // L'Arc de Triomphe est au point de rencontre de quatre quartiers : on le
    // montre sur les quatre plateaux, même s'il dépasse un peu du bord.
    const onBoard = inside(x, z) || CORNERS.some(([dx, dz]) => inside(x + dx * EDGE, z + dz * EDGE));
    // facing est compté depuis le nord ; dans la 3D, la façade part de +z (le sud).
    if (onBoard) models.push({ ...monument, x, z, angle: ((180 - monument.facing) * Math.PI) / 180, replaced: [] });
  }

  for (const building of buildings) {
    building.monument = null; // le même quartier peut être affiché plusieurs fois
    const p = toLocal(building.anchor[0], building.anchor[1]);
    for (const model of models) {
      if (!model.replaces || !covers(model, p, building)) continue;
      building.monument = model;
      model.replaced.push(building);
      break;
    }
    if (building.monument) continue;
    if (isStatue(building)) {
      const size = Math.min(4, Math.max(1.6, Math.sqrt(building.area)));
      addModel(building, p, (m) => statue(m, { size }), 6, 0);
    } else if (building.nature === 'Moulin à vent') {
      addModel(building, p, moulin, 17, 215);
    }
  }
  return { models, ordinary: buildings.filter((b) => !b.monument) };

  function addModel(building, { x, z }, build, height, facing) {
    const model = { name: null, x, z, angle: ((180 - facing) * Math.PI) / 180, top: height, perch: height, build, replaced: [building] };
    building.monument = model;
    models.push(model);
  }
}

/** Le bâtiment a-t-il son centre dans la zone que la maquette remplace ? */
function covers({ x, z, angle, replaces: [w, d], minHeight = 0, maxHeight = Infinity }, p, building) {
  if (building.height < minHeight || building.height > maxHeight) return false;
  const dx = p.x - x, dz = p.z - z;
  if (Math.abs(dx) > 100 || Math.abs(dz) > 100) return false;
  // On ramène le point dans le repère de la maquette (rotation inverse).
  const u = dx * Math.cos(angle) - dz * Math.sin(angle);
  const v = dx * Math.sin(angle) + dz * Math.cos(angle);
  return Math.abs(u) < w / 2 && Math.abs(v) < d / 2;
}

/**
 * Ajoute les maquettes à la géométrie de la ville.
 *
 * @param {object[]} models   (chooseModels)
 * @param {(x: number, z: number) => object} tileAt
 * @param {Map<object, object>} parts  où est chaque bâtiment dans la géométrie (voir buildCityGeometry)
 * @param {(x: number, z: number) => object | null} buildingAt  le bâtiment qui contient ce point
 */
export function addModels(models, tileAt, parts, buildingAt) {
  for (const model of models) {
    const out = tileAt(model.x, model.z);
    const from = out.faces.length / 3;
    model.build(modeler(out, model));
    const range = { tile: tileKey(model.x, model.z), from, roofFrom: from, to: out.faces.length / 3 };
    if (model.replaced.length > 0) {
      const part = { tile: range.tile, ranges: [range], top: model.perch };
      for (const building of model.replaced) parts.set(building, part);
    } else {
      // Une maquette posée sur un bâtiment ordinaire (le campanile de l'Hôtel
      // de Ville) change de couleur avec lui.
      parts.get(buildingAt(model.x, model.z))?.ranges.push(range);
    }
  }
}
