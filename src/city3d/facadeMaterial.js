// Matériau des murs et des toits, avec des fenêtres peintes par le GPU.
//
// Dessiner chaque fenêtre en géométrie ajouterait des millions de sommets.
// À la place, on calcule la couleur pixel par pixel dans un « shader » (petit
// programme exécuté par la carte graphique pour chaque pixel affiché) : on
// regarde où le pixel tombe dans sa travée et dans son étage, et on l'assombrit
// s'il est dans le rectangle d'une fenêtre. Ce calcul ne coûte que quelques
// opérations par pixel, quel que soit le nombre de fenêtres.
//
// On part du MeshBasicMaterial de three.js (couleurs par sommet, brouillard)
// et on y insère notre code avec onBeforeCompile, qui permet de modifier le
// programme du matériau juste avant sa compilation.

import { DoubleSide, MeshBasicMaterial } from 'three';

const VERTEX_HEAD = /* glsl */ `
attribute vec3 facade;  // (travée, étage, motif), voir wireframe.js
varying vec3 vFacade;
`;

const FRAGMENT_HEAD = /* glsl */ `
varying vec3 vFacade;

// 1 à l'intérieur de l'intervalle [a, b], 0 à l'extérieur, avec un bord adouci
// sur la largeur d'un pixel (w), pour éviter les marches d'escalier.
float band(float x, float a, float b, float w) {
  return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x));
}
`;

// Exécuté pour chaque pixel, juste après l'application de la couleur du sommet
const FRAGMENT_WINDOWS = /* glsl */ `
if (vFacade.z > 0.5) {
  vec2 cell = fract(vFacade.xy);  // position dans la travée et dans l'étage (0 à 1)
  // fwidth : de combien la coordonnée change d'un pixel à l'autre. On s'en
  // sert pour adoucir les bords, et pour effacer les fenêtres quand elles
  // deviennent plus petites que quelques pixels (sinon elles scintillent).
  vec2 w = fwidth(vFacade.xy);
  float detail = 1.0 - smoothstep(0.12, 0.3, max(w.x, w.y));
  float win;
  if (vFacade.z > 1.5) {
    // Église ou monument : une haute baie étroite par travée
    win = band(cell.x, 0.38, 0.62, w.x) * band(vFacade.y, 0.12, 0.78, w.y);
  } else if (vFacade.y < 1.0) {
    // Rez-de-chaussée : larges vitrines de boutiques
    win = band(cell.x, 0.12, 0.88, w.x) * band(cell.y, 0.08, 0.78, w.y);
  } else {
    // Étages : fenêtres plus hautes que larges, comme dans un immeuble parisien
    win = band(cell.x, 0.3, 0.7, w.x) * band(cell.y, 0.22, 0.84, w.y);
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.66, 0.70, 0.76), win * detail);
}
`;

export function createFacadeMaterial() {
  const material = new MeshBasicMaterial({
    vertexColors: true,
    side: DoubleSide,
    // Les faces et leurs propres arêtes sont exactement à la même profondeur,
    // ce qui produit un scintillement (« z-fighting »). On recule légèrement
    // les faces pour que les arêtes gagnent toujours.
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = VERTEX_HEAD + shader.vertexShader.replace(
      '#include <color_vertex>',
      '#include <color_vertex>\n  vFacade = facade;',
    );
    shader.fragmentShader = FRAGMENT_HEAD + shader.fragmentShader.replace(
      '#include <color_fragment>',
      '#include <color_fragment>\n' + FRAGMENT_WINDOWS,
    );
  };
  return material;
}
