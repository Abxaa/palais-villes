// Le parcours, tracé sur le plateau : un ruban qui suit les rues d'un lieu au
// suivant, avec des chevrons qui indiquent le sens de la marche.
//
//   - trait plein : du lieu n au lieu n + 1 ;
//   - tirets : entre les deux, le parcours passe par un autre quartier ;
//   - derrière un immeuble, le ruban reste visible, en transparence ;
//   - pendant « Rejouer le parcours », l'étape en cours ressort et un petit
//     pion avance le long du chemin.
//
// Le ruban garde à peu près la même largeur à l'écran, de près comme de loin :
// c'est le GPU qui l'élargit (vertex shader), pas nous.

import {
  BufferGeometry, Color, ConeGeometry, DoubleSide, Float32BufferAttribute, GreaterDepth, Group, LessEqualDepth, Mesh,
  MeshBasicMaterial, ShaderMaterial, SphereGeometry,
} from 'three';
import { toLocal } from './projection.js';

const COLOR = 0x04773b;       // le vert de l'appli
const ACTIVE = 0xe8590c;      // l'étape en cours, pendant la lecture
const LIFT = 0.4;             // m au-dessus du sol
const CORNER = 7;             // m : les virages sont arrondis sur cette longueur

const VERTEX = /* glsl */ `
attribute vec2 normal2;  // direction perpendiculaire au chemin, à plat
attribute float side;    // -1 : bord gauche, +1 : bord droit
attribute float along;   // distance depuis le départ de l'étape (m)
attribute float leg;     // numéro de l'étape
attribute float dashed;
varying float vSide, vAlong, vLeg, vDashed, vHalf;
void main() {
  vec3 p = position;
  // Demi-largeur : proportionnelle à la distance, donc constante à l'écran
  float d = distance(cameraPosition, p);
  vHalf = clamp(d * 0.0044, 1.9, 9.0);
  p.xz += normal2 * side * vHalf;
  vSide = side; vAlong = along; vLeg = leg; vDashed = dashed;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 color;
uniform vec3 activeColor;
uniform float currentLeg; // étape en cours, -1 : aucune
uniform float opacity;
varying float vSide, vAlong, vLeg, vDashed, vHalf;
void main() {
  float e = abs(vSide);
  float w = fwidth(vSide);
  // Les motifs s'espacent par paliers (× 2) quand le ruban s'élargit.
  float step_ = 5.0 * exp2(floor(log2(vHalf) + 0.5));
  if (vDashed > 0.5 && fract(vAlong / step_) > 0.55) discard;

  bool playing = currentLeg > -0.5;
  bool current = playing && abs(vLeg - currentLeg) < 0.5;
  vec3 c = current ? activeColor : color;
  // Chevrons blancs : des V qui pointent vers le lieu suivant
  float v = fract(vAlong / step_ + e * 0.16);
  float chevron = smoothstep(0.40, 0.46, v) * (1.0 - smoothstep(0.58, 0.64, v)) * (1.0 - smoothstep(0.50, 0.60, e));
  c = mix(c, vec3(1.0), chevron * 0.95);
  // Liseré blanc : le ruban se détache de la chaussée comme des jardins
  c = mix(c, vec3(1.0), smoothstep(0.72 - w, 0.72 + w, e));
  float a = opacity * (playing && !current ? 0.42 : 1.0);
  gl_FragColor = vec4(c, a);
  #include <colorspace_fragment>
}`;

/**
 * @param {{ setLayer: (name: string, group: Group | null) => void, onFrame: Function, invalidate: () => void, camera: object }} scene3d
 */
export function createRoutePath(scene3d) {
  const shared = { currentLeg: { value: -1 }, color: { value: new Color(COLOR) }, activeColor: { value: new Color(ACTIVE) } };
  let legs = [];       // { to: id du lieu d'arrivée, points: [{ x, z }], total }
  let travel = null;   // le pion en marche : { leg, start, duration }
  let pawn = null;

  /**
   * Trace le chemin.
   * @param {Array<{ id: string, lng: number, lat: number, number: number }>} places
   *   les lieux de ce plateau, dans l'ordre ; number : leur rang dans le parcours entier
   * @param {{ walk: Function } | null} streets  (streets.js)
   */
  function show(places, streets) {
    legs = [];
    travel = null;
    if (places.length < 2 || !streets) {
      pawn = null;
      scene3d.setLayer('route', null);
      return;
    }
    const out = { position: [], normal2: [], side: [], along: [], leg: [], dashed: [], index: [] };
    for (let i = 1; i < places.length; i++) {
      const a = toLocal(places[i - 1].lng, places[i - 1].lat), b = toLocal(places[i].lng, places[i].lat);
      const points = rounded(streets.walk(a, b));
      const total = addRibbon(out, points, i - 1, places[i].number - places[i - 1].number > 1);
      legs.push({ to: places[i].id, points, total });
    }
    const geometry = new BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal2', 2], ['side', 1], ['along', 1], ['leg', 1], ['dashed', 1]]) {
      geometry.setAttribute(name, new Float32BufferAttribute(out[name], size));
    }
    geometry.setIndex(out.index);

    const group = new Group();
    // Deux passes : la partie visible, puis, en transparence, ce que cachent les immeubles.
    const behind = new Mesh(geometry, ribbonMaterial(0.34, GreaterDepth));
    const front = new Mesh(geometry, ribbonMaterial(1, LessEqualDepth));
    behind.renderOrder = 5;
    front.renderOrder = 6;
    pawn = createPawn();
    group.add(behind, front, pawn);
    scene3d.setLayer('route', group);
  }

  function ribbonMaterial(opacity, depthFunc) {
    return new ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false, depthFunc, side: DoubleSide,
      uniforms: { ...shared, opacity: { value: opacity } }, // `shared` : les mêmes valeurs pour les deux passes
    });
  }

  /**
   * Met en valeur l'étape qui mène au lieu `placeId` et fait avancer le pion.
   * null : lecture arrêtée.
   */
  function play(placeId) {
    const leg = placeId === null ? -1 : legs.findIndex((l) => l.to === placeId);
    // Au premier lieu, aucune étape n'y mène : on garde le tracé entier, normal.
    shared.currentLeg.value = leg;
    travel = leg === -1 ? null : { leg, start: performance.now() + 250, duration: Math.min(2600, 900 + legs[leg].total * 3) };
    if (pawn) pawn.visible = travel !== null;
    scene3d.invalidate();
  }

  scene3d.onFrame(() => {
    if (!travel || !pawn) return;
    const { points, total } = legs[travel.leg];
    const t = Math.max(0, Math.min(1, (performance.now() - travel.start) / travel.duration));
    const eased = t * t * (3 - 2 * t);
    const p = pointAt(points, total * eased);
    pawn.position.set(p.x, LIFT, p.z);
    pawn.scale.setScalar(Math.min(8, Math.max(1, scene3d.camera.position.distanceTo(pawn.position) / 130)));
    if (t < 1) scene3d.invalidate(); // tant qu'il marche, on redessine
  });

  return { show, play };
}

/** Un pion de jeu de société : un cône et une tête ronde. */
function createPawn() {
  const group = new Group();
  const material = new MeshBasicMaterial({ color: ACTIVE, depthTest: false, transparent: true });
  const outline = new MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true });
  const add = (geometry, y, grow, paint, order) => {
    const mesh = new Mesh(geometry, paint);
    mesh.position.y = y;
    mesh.scale.setScalar(grow);
    mesh.renderOrder = order;
    group.add(mesh);
  };
  // Une silhouette blanche un peu plus grande, puis le pion : un simple liseré
  add(new ConeGeometry(1.7, 4.6, 16).translate(0, 0, 0), 2.3, 1.22, outline, 28);
  add(new SphereGeometry(1.35, 16, 10), 5, 1.26, outline, 28);
  add(new ConeGeometry(1.7, 4.6, 16), 2.3, 1, material, 29);
  add(new SphereGeometry(1.35, 16, 10), 5, 1, material, 29);
  group.visible = false;
  return group;
}

/** Arrondit les virages : chaque coin est remplacé par deux points, un peu avant et un peu après. */
function rounded(points) {
  // Sans doublons, sinon la direction du chemin y serait indéfinie
  let line = points.filter((p, i) => i === 0 || Math.hypot(p.x - points[i - 1].x, p.z - points[i - 1].z) > 0.3);
  for (let pass = 0; pass < 3; pass++) {
    const next = [line[0]];
    for (let i = 1; i < line.length - 1; i++) {
      const [a, b, c] = [line[i - 1], line[i], line[i + 1]];
      for (const other of [a, c]) {
        const d = Math.hypot(other.x - b.x, other.z - b.z);
        const t = Math.min(0.3, CORNER / 2 ** pass / d);
        next.push({ x: b.x + (other.x - b.x) * t, z: b.z + (other.z - b.z) * t });
      }
    }
    next.push(line[line.length - 1]);
    line = next;
  }
  return line;
}

/** Ajoute un ruban le long des points. Renvoie sa longueur. */
function addRibbon(out, points, leg, dashed) {
  let along = 0;
  const first = out.side.length;
  points.forEach((p, i) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
    if (i > 0) along += Math.hypot(p.x - points[i - 1].x, p.z - points[i - 1].z);
    const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const nx = -(b.z - a.z) / length, nz = (b.x - a.x) / length;
    for (const side of [-1, 1]) {
      out.position.push(p.x, LIFT, p.z);
      out.normal2.push(nx, nz);
      out.side.push(side);
      out.along.push(along);
      out.leg.push(leg);
      out.dashed.push(dashed ? 1 : 0);
    }
    if (i > 0) {
      const k = first + i * 2;
      out.index.push(k - 2, k - 1, k, k, k - 1, k + 1);
    }
  });
  return along;
}

/** Le point situé à la distance s du départ. */
function pointAt(points, s) {
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
    if (s <= d) {
      const t = d > 0 ? s / d : 0;
      return { x: points[i - 1].x + (points[i].x - points[i - 1].x) * t, z: points[i - 1].z + (points[i].z - points[i - 1].z) * t };
    }
    s -= d;
  }
  return points[points.length - 1];
}
