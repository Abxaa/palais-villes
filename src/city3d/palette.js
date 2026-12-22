// Les couleurs de la ville, toutes au même endroit : « Paris coloré, façon maquette ».
//
// Pierre claire, toits de zinc gris-bleu, cheminées en terre cuite, verdure
// douce. Pour changer l'ambiance du plateau, c'est ici que ça se passe : les
// autres fichiers ne font qu'utiliser ces couleurs.
//
// Une couleur s'écrit 0xRRGGBB (rouge, vert, bleu, en hexadécimal), comme en CSS.

import { Color } from 'three';

const colors = (...list) => list.map((hex) => new Color(hex));

export const WALLS = {
  // Plusieurs teintes par matériau : chaque immeuble en prend une, toujours la
  // même (voir « seed » dans buildingsLoader.js). Sans ces petites
  // différences, une rue entière aurait l'air d'un seul bâtiment.
  stone: colors(0xfaf1df, 0xf6e9d0, 0xfcf5e6, 0xf2e3c6, 0xf8eedb, 0xf9edd4, 0xf4e8d3),
  brick: colors(0xe6b79c, 0xdea98d, 0xe9c0a7),
  rubble: colors(0xead3ae, 0xe4caa2),               // meulière
  plaster: colors(0xfbf6ec, 0xf6efe2, 0xfdf9f1, 0xf3ebdf),
  concrete: colors(0xe6e3dc, 0xdedbd4, 0xebe8e2),
  glass: colors(0xb9ccd8, 0xaec3d1, 0xc4d3dc),      // tours modernes
  darkGlass: colors(0x6a6460, 0x7d7772),            // tour Montparnasse
  church: colors(0xf8efdd, 0xf4e9d4),
  shed: colors(0xd8d6cf, 0xcfcdc6),                 // kiosques, hangars, annexes
};

export const ROOFS = {
  zinc: colors(0xa3b0bd, 0x9aa8b6, 0xacb8c3, 0x93a2b1),
  slate: colors(0x7a8796, 0x718091, 0x828e9c),
  tile: colors(0xd29677, 0xcb8d6f, 0xd9a183),
  gravel: colors(0xd3cfc4, 0xcac6bb, 0xdad6cb),     // toits-terrasses
  metal: colors(0xc3cad0, 0xb8c0c7),
  church: colors(0x75828f, 0x6d7b89),
};

// Le bas des combles (« brisis »), très pentu, est plus sombre que le haut
// (« terrasson »), presque plat : c'est ce qui dessine un toit parisien.
export const MANSARD_DARKER = 0.8;

export const DETAILS = {
  chimney: new Color(0xe2d3ba),
  chimneyPots: new Color(0xc8714c),
  rooftopBox: new Color(0xdcd9d1),
};

export const LINES = {
  building: new Color(0x6d5f4d),
  landmark: new Color(0x6b5a44),
  metal: new Color(0x5d646c),
};

export const GROUND = {
  pavement: 0xebe3d3,    // trottoirs et places : le dessus du plateau
  road: 0xcfccc5,        // chaussées
  path: 0xf4eddd,        // allées de parc, escaliers
  lawn: 0xc9dba9,        // parcs, squares et jardins
  wood: 0xb7cf95,        // zones boisées
  water: 0x93c0d8,
  label: '#5d5a54',      // noms de rues
};

export const TREES = colors(0x8fb56a, 0x7fa95e, 0x9cbf74, 0x739f58, 0x86ae67);
export const TRUNK = new Color(0x8a6f52);

export const STONEWORK = {
  quay: new Color(0xdccfb6),
  quayDark: new Color(0xb5a789),
  bridge: new Color(0xe9dec8),
  bridgeDark: new Color(0xc4b698),
};
