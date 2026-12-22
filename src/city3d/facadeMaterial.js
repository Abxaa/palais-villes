// Les matériaux des bâtiments : façades peintes par le GPU, et arêtes.
//
// Dessiner chaque fenêtre en géométrie ajouterait des millions de sommets.
// À la place, on calcule la couleur pixel par pixel dans un « shader » (petit
// programme exécuté par la carte graphique pour chaque pixel affiché) : on
// regarde où le pixel tombe dans sa travée et dans son étage, et on en déduit
// s'il est sur une fenêtre, un balcon, une vitrine… Ce calcul ne coûte que
// quelques opérations par pixel, quel que soit le nombre de fenêtres.
//
// On part du MeshLambertMaterial de three.js (surface mate éclairée par le
// soleil et le ciel) et on y insère notre code avec onBeforeCompile, qui permet
// de modifier le programme du matériau juste avant sa compilation.

import { Color, FrontSide, LineBasicMaterial, MeshLambertMaterial } from 'three';

/** Couleur 0xRRGGBB → texte GLSL. (Color convertit au passage en couleur « linéaire », celle des calculs de lumière.) */
const rgb = (hex) => {
  const c = new Color(hex);
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
};

const VERTEX_HEAD = /* glsl */ `
// u : position en travées (une fenêtre par unité) · y : hauteur sur le mur (m)
// z : hauteur d'un étage (m) · w : motif × 1000 + hauteur totale du mur (voir wireframe.js)
attribute vec4 facade;
varying vec4 vFacade;
`;

const FRAGMENT_HEAD = /* glsl */ `
varying vec4 vFacade;

const vec3 GLASS   = ${rgb(0x71808e)};
const vec3 GLASS_2 = ${rgb(0x8ea3b2)};
const vec3 IRON    = ${rgb(0x4c4f55)};
const vec3 FRAME   = ${rgb(0xf7f0e2)};
const vec3 SHUTTER = ${rgb(0xd3d6d2)};

// 1 à l'intérieur de l'intervalle [a, b], 0 à l'extérieur, avec un bord adouci
// sur la largeur d'un pixel (w), pour éviter les marches d'escalier.
float band(float x, float a, float b, float w) {
  return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x));
}

// Couleur d'une devanture : quelques teintes sourdes, choisies au hasard par boutique
vec3 shopColor(float shop) {
  float h = fract(sin(shop * 12.9898) * 43758.5453);
  if (h < 0.2) return ${rgb(0x8d4a41)};
  if (h < 0.4) return ${rgb(0x4f6b57)};
  if (h < 0.6) return ${rgb(0x4d5f7c)};
  if (h < 0.75) return ${rgb(0xb98f4e)};
  return ${rgb(0x6d625a)};
}

vec3 paintFacade(vec3 wall) {
  float kind = floor(vFacade.w / 1000.0);
  float top = vFacade.w - kind * 1000.0;
  float u = fract(vFacade.x);     // position dans la travée (0 à 1)
  float y = vFacade.y;
  // fwidth : de combien la coordonnée change d'un pixel à l'autre. On s'en
  // sert pour adoucir les bords, et pour remplacer les fenêtres par leur teinte
  // moyenne quand elles ne font plus que quelques pixels (sinon elles scintillent).
  vec2 px = fwidth(vFacade.xy);

  // Les numéros de motif sont ceux de FACADE (buildingStyle.js).
  if (kind > 5.5) {
    // Lucarnes, sur la partie raide du toit
    float detail = 1.0 - smoothstep(0.22, 0.5, px.x);
    float frame = band(u, 0.22, 0.78, px.x) * band(y, 0.08, 0.80, px.y);
    float pane = band(u, 0.33, 0.67, px.x) * band(y, 0.14, 0.68, px.y);
    vec3 c = mix(wall, FRAME * 0.86, frame * detail);
    return mix(c, GLASS * 0.8, pane * detail);
  }

  bool shops = kind < 2.5;                         // boutiques au rez-de-chaussée
  float ground = shops ? 4.2 : 3.1;                // hauteur du rez-de-chaussée
  float v = (y - ground) / vFacade.z;              // étage (0 = premier)
  float w = px.y / vFacade.z;
  float cell = fract(v);
  float detail = 1.0 - smoothstep(0.22, 0.5, max(px.x, w));

  if (kind > 4.5) {
    // Tour, bureaux : bandes de vitres, séparées par de fins montants
    float pane = band(cell, 0.18, 0.92, w) * band(u, 0.05, 0.95, px.x);
    return mix(mix(wall, GLASS_2, 0.55), mix(wall, GLASS_2, pane * 0.85), detail);
  }
  if (kind > 3.5) {
    // Église : une haute baie étroite par travée, entre deux contreforts
    float h = y / top;
    float bay = band(u, 0.36 + 0.10 * smoothstep(0.62, 0.8, h), 0.64 - 0.10 * smoothstep(0.62, 0.8, h), px.x)
      * band(h, 0.16, 0.8, px.y / top);
    float buttress = 1.0 - band(u, 0.06, 0.94, px.x);
    return mix(wall, mix(wall * (1.0 - 0.07 * buttress), GLASS, bay * 0.8), detail);
  }

  vec3 average = mix(wall, GLASS, 0.2); // la façade vue de loin
  vec3 c = wall;

  if (y < ground) {
    if (shops) {
      // Rez-de-chaussée : vitrines sous un bandeau coloré, trois travées par boutique
      float h = y / ground;
      vec3 shop = shopColor(floor(vFacade.x / 3.0) + wall.b * 91.0 + top);
      c = mix(c, shop, band(h, 0.0, 0.84, px.y / ground) * 0.72);
      c = mix(c, GLASS * 0.75, band(u, 0.1, 0.9, px.x) * band(h, 0.08, 0.6, px.y / ground));
    } else {
      c = mix(c, GLASS, band(u, 0.3, 0.7, px.x) * band(y / ground, 0.05, 0.66, px.y / ground));
    }
  } else if (kind < 1.5) {
    // Immeuble haussmannien : hautes fenêtres encadrées de pierre
    float levels = floor((top - ground) / vFacade.z + 0.5);
    float level = floor(v);
    c = mix(c, FRAME, 0.55 * band(u, 0.23, 0.77, px.x) * band(cell, 0.06, 0.88, w));
    c = mix(c, GLASS, band(u, 0.31, 0.69, px.x) * band(cell, 0.08, 0.80, w));
    // Balcons filants au 2e et au dernier étage
    if (levels > 3.5 && (abs(level - 1.0) < 0.5 || abs(level - levels + 1.0) < 0.5)) {
      c = mix(c, IRON, 0.62 * band(cell, 0.03, 0.30, w));
    } else {
      c = mix(c, IRON, 0.5 * band(u, 0.29, 0.71, px.x) * band(cell, 0.08, 0.27, w)); // garde-corps
    }
  } else if (shops) {
    // Vieux Paris : hautes fenêtres étroites, volets clairs ouverts de chaque côté
    c = mix(c, SHUTTER, 0.8 * band(u, 0.16, 0.84, px.x) * band(cell, 0.16, 0.82, w));
    c = mix(c, GLASS, band(u, 0.34, 0.66, px.x) * band(cell, 0.14, 0.82, w));
  } else {
    c = mix(c, GLASS, band(u, 0.25, 0.75, px.x) * band(cell, 0.26, 0.8, w));
  }
  // Corniche : une bande claire en haut du mur, et son ombre juste dessous
  c = mix(c, wall * 0.72, band(y, top - 1.0, top - 0.6, px.y) * 0.8);
  c = mix(c, wall * 1.08, step(top - 0.6, y));
  return mix(average, c, detail);
}
`;

/** Murs et toits : couleur par sommet, éclairage, et fenêtres. */
export function createFacadeMaterial() {
  const material = new MeshLambertMaterial({
    vertexColors: true,
    // Une face plate = une seule teinte. Le GPU retrouve l'orientation de la
    // face tout seul : pas besoin de la calculer ni de la lui envoyer.
    flatShading: true,
    side: FrontSide, // l'intérieur des bâtiments n'est jamais visible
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
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `${FRAGMENT_HEAD}\nvoid main() {`)
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n  if (vFacade.w > 999.0) diffuseColor.rgb = paintFacade(diffuseColor.rgb);',
      );
  };
  return material;
}

// Distance (m) à laquelle les arêtes commencent à s'effacer, puis sont presque invisibles
const EDGE_NEAR = 250;
const EDGE_FAR = 1500;

/**
 * Arêtes : un trait fin et discret. De loin, des milliers de traits se
 * superposeraient en une masse sombre : ils s'effacent avec la distance.
 *
 * setBold(true) : traits pleins, quand on masque les faces (vue filaire).
 */
export function createEdgeMaterial() {
  const bold = { value: 0 };
  const material = new LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.bold = bold;
    shader.vertexShader = `varying float vDistance;\n${shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n  vDistance = -mvPosition.z;',
    )}`;
    shader.fragmentShader = `varying float vDistance;\nuniform float bold;\n${shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
  float faded = mix(0.55, 0.10, smoothstep(${EDGE_NEAR.toFixed(1)}, ${EDGE_FAR.toFixed(1)}, vDistance));
  diffuseColor.a *= mix(faded, 1.0, bold);`,
    )}`;
  };
  return {
    material,
    setBold(on) {
      bold.value = on ? 1 : 0;
    },
  };
}
