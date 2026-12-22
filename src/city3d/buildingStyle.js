// À quoi ressemble un bâtiment ? À partir de ce que dit la BD TOPO (époque,
// matériaux, hauteur, nature), on choisit la couleur des murs, le motif des
// fenêtres et la forme du toit.
//
// Quatre époques, que l'on distingue d'un coup d'œil dans une rue de Paris :
//   - avant 1840       : façades étroites et enduites, volets, toits de tuiles ;
//   - 1840 à 1914      : l'immeuble haussmannien, pierre, balcons, zinc ;
//   - 1915 à 1945      : beaucoup de brique (les immeubles des « maréchaux ») ;
//   - depuis 1946      : béton, verre et toits-terrasses.
//
// Quand la BD TOPO ne connaît ni l'époque ni les matériaux, on parie sur le
// plus courant à cette hauteur. Le « hasard » (building.seed) est toujours le
// même pour un bâtiment donné : le quartier ne change pas d'aspect d'une
// visite à l'autre.

import { ROOFS, WALLS } from './palette.js';

/** Motifs de façade peints par le GPU (voir facadeMaterial.js, qui suit cette numérotation). */
export const FACADE = {
  none: 0,      // mur aveugle, toit
  parisian: 1,  // boutiques au rez-de-chaussée, hautes fenêtres, balcons filants
  old: 2,       // boutiques, hautes fenêtres à volets
  plain: 3,     // fenêtres simples
  church: 4,    // hautes baies étroites
  tower: 5,     // façade vitrée d'immeuble moderne
  dormers: 6,   // lucarnes, sur la partie raide du toit
};

const pick = (list, seed) => list[Math.floor(seed * 9973) % list.length];

/**
 * @param {import('./buildingsLoader.js').Building} b
 * @returns {{
 *   wall: import('three').Color,
 *   facade: number,
 *   roof: { shape: 'mansard' | 'hip' | 'flat' | 'cone', color: import('three').Color,
 *           back?: number, rise?: number, slope?: number },
 * }}
 *   back : recul maximal du toit (m) ; rise : hauteur du brisis (m) ; slope : pente d'un toit en croupe
 */
export function styleOf(b) {
  const { height: h, seed } = b;

  if (b.nature === 'Eglise' || b.nature === 'Chapelle') {
    return {
      wall: pick(WALLS.church, seed),
      facade: FACADE.church,
      // Toits d'ardoise très pentus
      roof: { shape: 'hip', color: pick(ROOFS.church, seed), back: 7, slope: 1.15 },
    };
  }
  if (b.nature === 'Tour, donjon') {
    return { wall: pick(WALLS.church, seed), facade: FACADE.none, roof: { shape: 'cone', color: pick(ROOFS.slate, seed), slope: 2.2 } };
  }
  if (b.nature === 'Monument') { // mémorial, socle…
    return { wall: pick(WALLS.church, seed), facade: FACADE.none, roof: { shape: 'flat', color: pick(WALLS.church, seed) } };
  }
  if (b.nature === 'Tour sombre') { // Montparnasse (voir monuments/index.js)
    return { wall: WALLS.darkGlass[0], facade: FACADE.tower, roof: { shape: 'flat', color: WALLS.darkGlass[1] } };
  }
  if (b.nature === 'Serre') {
    return { wall: pick(WALLS.glass, seed), facade: FACADE.tower, roof: { shape: 'hip', color: pick(WALLS.glass, seed), back: 5, slope: 0.6 } };
  }
  // Kiosques, abris, hangars
  if (b.light || h < 3.6 || (b.area < 25 && h < 8)) {
    return { wall: pick(WALLS.shed, seed), facade: FACADE.none, roof: { shape: 'flat', color: pick(ROOFS.metal, seed) } };
  }
  const modern = isModern(b);
  const offices = b.usage === 'Commercial et services';
  // Tours, bureaux et grands équipements modernes : une façade de verre
  if (h > 60 || (modern && offices && (h > 16 || b.area > 4000))) {
    return { wall: pick(WALLS.glass, seed), facade: FACADE.tower, roof: { shape: 'flat', color: pick(ROOFS.gravel, seed) } };
  }
  if (h > 34) {
    return { wall: pick(WALLS.concrete, seed), facade: FACADE.plain, roof: { shape: 'flat', color: pick(ROOFS.gravel, seed) } };
  }

  const industrial = b.nature.startsWith('Industriel');
  const facade = industrial || modern || h < 8 ? FACADE.plain : b.year && b.year < 1840 ? FACADE.old : h > 11 ? FACADE.parisian : FACADE.plain;
  return { wall: pick(WALLS[wallOf(b, modern, industrial)], seed), facade, roof: roofOf(b, modern, industrial) };
}

/** Bâtiment d'après-guerre ? Au-delà d'une dizaine d'étages, c'est certain. */
const isModern = (b) => (b.year ? b.year > 1945 : b.floors > 11);

function wallOf({ wall, year, seed }, modern, industrial) {
  if (wall) return wall;
  if (industrial) return 'concrete';
  if (modern) return seed < 0.5 ? 'concrete' : 'plaster';
  if (year > 1914) return seed < 0.5 ? 'brick' : 'plaster';
  if (year && year < 1840) return seed < 0.75 ? 'plaster' : 'stone';
  return seed < 0.85 ? 'stone' : 'plaster';
}

function roofOf(b, modern, industrial) {
  const { height: h, seed } = b;
  // Matériau connu, sinon le plus probable : zinc pour les immeubles de
  // hauteur parisienne, terrasse pour les immeubles modernes.
  let material = b.roof;
  if (!material) {
    if (modern) material = 'gravel';
    else if (industrial) material = 'metal';
    else if (h < 7) material = seed < 0.55 ? 'gravel' : 'zinc';
    else material = seed < 0.12 ? 'gravel' : seed < 0.22 ? 'slate' : 'zinc';
  }
  const color = pick(ROOFS[material], seed);

  if (material === 'gravel') return { shape: 'flat', color };
  if (material === 'metal') return { shape: 'hip', color, back: 9, slope: 0.16 };
  if (material === 'tile') return { shape: 'hip', color, back: 6, slope: 0.62 };
  // Un petit bâtiment sur cour n'a qu'un toit de zinc à faible pente.
  if (h < 9.5) return { shape: 'hip', color, back: 5, slope: 0.3 };
  // Palais, grands magasins, ministères : des combles à leur mesure
  if (b.area > 2500 && h > 17) return { shape: 'mansard', color, back: 2.6, rise: 4.8 };
  // Combles à la Mansart. L'IGN donne parfois la hauteur réelle du toit.
  const rise = b.roofRise > 2 ? Math.min(b.roofRise, 7) * 0.72 : 2.7 + seed * 0.7;
  return { shape: 'mansard', color, back: 1.5, rise };
}
