// La scène three.js : rendu, caméra, contrôles et affichage du plateau.
//
// Les quatre ingrédients de toute scène three.js :
//   renderer : dessine dans un <canvas> avec WebGL
//   scene    : l'arbre des objets à afficher
//   camera   : le point de vue (perspective, comme un œil)
//   boucle   : on redessine l'image, jusqu'à ~60 fois par seconde
//
// La caméra tourne autour du plateau comme on se penche sur une table de jeu :
// on peut se déplacer, pivoter et zoomer, mais sans jamais descendre au niveau
// des rues ni s'éloigner du plateau (voir constrainCamera).
//
// Pour rester fluide sur un ordinateur modeste :
//   - rendu à la demande : on ne redessine que si quelque chose a bougé ;
//   - niveau de détail : les lignes d'étage, les arbres et les noms de rues
//     ne sont dessinés que près de la caméra (de loin, ils ne se lisent pas) ;
//   - résolution adaptative (quality.js).

import {
  Color, DirectionalLight, DoubleSide, Fog, Group, LineBasicMaterial, LineSegments, Mesh, PCFShadowMap, PerspectiveCamera, Plane,
  Raycaster, Scene, ShadowMaterial, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { disposeLabels, orientLabel } from './ground.js';
import { createQuality } from './quality.js';
import { createFacadeMaterial } from './facadeMaterial.js';

// Distances (m) au-delà desquelles on ne dessine plus certains détails
const DETAIL = {
  floors: 700,
  trees: 1600,
  labels: 1300,
};

// Deux niveaux de qualité (voir setQuality) :
//   normal : pour un ordinateur à puce graphique intégrée ;
//   high   : ombres portées des bâtiments, image plus nette, détails visibles
//            de plus loin. Par défaut sur téléphone, où la puce graphique est
//            faite pour ça et l'écran très dense.
const QUALITY = {
  normal: { shadows: false, maxRatio: 1.5, detail: 1 },
  high: { shadows: true, maxRatio: 2, detail: 1.8 },
};

// Le soleil, comme pour l'ombrage des murs (wireframe.js) : au sud-ouest,
// à 38° au-dessus de l'horizon. Les ombres s'allongent vers le nord-est.
const SUN_ELEVATION = (38 * Math.PI) / 180;
const SUN_DIRECTION = new Vector3(-0.6 * Math.cos(SUN_ELEVATION), Math.sin(SUN_ELEVATION), 0.8 * Math.cos(SUN_ELEVATION))
  .normalize();

// Inclinaison maximale de la caméra : 0 = vue de dessus, 90° = au ras du sol.
// À 65°, on voit le plateau de biais sans jamais se retrouver dans les rues.
const MAX_TILT = (65 * Math.PI) / 180;

const COLORS = {
  background: 0xf3efe8, // la pièce autour de la table
  floors: 0xb3b6bb,     // lignes d'étage, plus discrètes que les arêtes
};

/**
 * @param {HTMLElement} container
 */
export function createScene3D(container) {
  // stencil: true : on a besoin du « pochoir » pour découper le sol au bord du plateau (board.js).
  const renderer = new WebGLRenderer({ antialias: true, stencil: true, powerPreference: 'high-performance' });
  container.append(renderer.domElement);
  const quality = createQuality(renderer, container);

  // Ombres : le soleil ne bouge pas, les bâtiments non plus. La carte des
  // ombres (une image vue depuis le soleil) n'est donc calculée qu'une fois par
  // quartier (autoUpdate = false). Ensuite, chaque image se contente de la lire
  // sur le sol : presque gratuit.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const sun = new DirectionalLight(0xffffff, 1);
  sun.castShadow = false;
  sun.shadow.radius = 2; // bord de l'ombre adouci
  sun.shadow.bias = -0.0005;
  // Les bâtiments sont en MeshBasicMaterial : la lumière ne change pas leurs
  // couleurs (l'ombrage est déjà peint dans les sommets). Elle ne sert qu'aux ombres.
  let shadowOverlay = null; // le dessus du plateau, qui reçoit les ombres
  let level = QUALITY.normal;

  // Rendu à la demande : tout ce qui change l'image appelle invalidate().
  let needsRender = true;
  const invalidate = () => {
    needsRender = true;
  };

  const scene = new Scene();
  scene.background = new Color(COLORS.background);
  // Le brouillard fond la table dans le fond de la pièce. Ses distances sont
  // réglées selon la taille du plateau.
  scene.fog = new Fog(COLORS.background, 2000, 8000);

  // Champ de vision 45° : moins de déformation sur les bords, plus « maquette ».
  const camera = new PerspectiveCamera(45, 1, 5, 50000);

  // MapControls : glisser = se déplacer, clic droit (ou Ctrl + glisser) = pivoter,
  // molette = zoom. Au doigt : un doigt = se déplacer, deux doigts = zoomer et
  // pivoter (voir aussi « Tourner le plateau » plus bas).
  const controls = new MapControls(camera, renderer.domElement);
  controls.enableDamping = true;   // mouvement amorti, plus doux
  // L'amortissement fait « glisser » la vue après le relâchement du bouton.
  // Par défaut (0,05), elle glisse longtemps et paraît savonneuse ; à 0,25,
  // elle s'arrête presque aussitôt, tout en restant douce.
  controls.dampingFactor = 0.25;
  controls.rotateSpeed = 0.5;      // pivoter (clic droit) : deux fois moins sensible
  controls.zoomSpeed = 0.6;        // molette : des crans plus petits
  controls.maxPolarAngle = MAX_TILT;
  controls.addEventListener('change', invalidate);

  // Les matériaux sont partagés par tous les quartiers : on les crée une fois.
  // vertexColors : la couleur vient de chaque sommet (voir wireframe.js), ce
  // qui permet l'ombrage des murs et le trait brique des monuments.
  const lineMaterial = new LineBasicMaterial({ vertexColors: true });
  const floorMaterial = new LineBasicMaterial({ color: COLORS.floors });
  // Murs et toits, avec les fenêtres peintes par le GPU (facadeMaterial.js)
  const faceMaterial = createFacadeMaterial();

  let city = null;   // Group contenant le plateau affiché
  let labels = [];   // noms de rues, réorientés à chaque image
  let tiles = [];    // { faces, floors, edges, center, radius } : une entrée par tuile de 400 m
  let trees = [];    // tuiles d'arbres { object, center, radius }
  let hiddenLines = true;
  let bounds = null; // rectangle du plateau { minX, maxX, minZ, maxZ }

  /**
   * @param {Array<{ edges, floors, faces }>} tileGeometries  bâtiments et structures (wireframe.js, structures.js)
   * @param {{ group: Group, bounds: object, size: number }} board  le plateau (board.js)
   * @param {{ group: Group, labels: Mesh[], trees: LineSegments[] }} ground  sol du quartier (ground.js)
   */
  function setCity(tileGeometries, board, ground) {
    clearCity();
    city = new Group();

    for (const { edges, floors, faces } of tileGeometries) {
      const facesMesh = new Mesh(faces, faceMaterial);
      const floorLines = new LineSegments(floors, floorMaterial);
      const edgeLines = new LineSegments(edges, lineMaterial);
      city.add(facesMesh, floorLines, edgeLines);
      // Sphère englobante de la tuile : sert au tri par distance (niveau de détail)
      edges.computeBoundingSphere();
      const { center, radius } = edges.boundingSphere;
      tiles.push({ faces: facesMesh, floors: floorLines, edges: edgeLines, center, radius });
    }

    city.add(board.group, ground.group);

    // Ombres portées : un calque transparent, de la forme du plateau, posé
    // juste au-dessus du sol. Il n'affiche que l'ombre (ShadowMaterial) et
    // assombrit donc aussi bien les rues que les jardins ou l'eau.
    shadowOverlay = new Mesh(board.top.geometry.clone(), new ShadowMaterial({
      color: 0x1e2a3c, opacity: 0.22, depthWrite: false,
      side: DoubleSide, // triangles parfois tournés vers le bas (voir board.js)
    }));
    shadowOverlay.position.y = 0.05;
    shadowOverlay.receiveShadow = true;
    shadowOverlay.renderOrder = -0.5; // après les chaussées, avant les noms de rues
    city.add(shadowOverlay);
    placeSun(board.bounds);
    labels = ground.labels;
    trees = ground.trees.map((object) => {
      object.geometry.computeBoundingSphere();
      const { center, radius } = object.geometry.boundingSphere;
      return { object, center, radius };
    });
    scene.add(city);

    bounds = board.bounds;
    const { size } = board;
    // On peut s'approcher jusqu'à voir les rues de près, et reculer jusqu'à
    // voir le plateau entier sur la table.
    applyQuality();
    controls.minDistance = Math.max(120, size * 0.08);
    controls.maxDistance = size * 2.2;
    scene.fog.near = size * 2;
    scene.fog.far = size * 6;
    frameBoard();
    invalidate();
  }

  /** Le soleil et sa « caméra d'ombre » couvrent tout le plateau. */
  function placeSun(b) {
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    // Demi-diagonale, plus une marge pour les ombres des tours au bord du plateau
    const r = Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ) / 2 + 150;
    sun.target.position.set(cx, 0, cz);
    sun.position.copy(SUN_DIRECTION).multiplyScalar(2 * r).add(sun.target.position);
    const cam = sun.shadow.camera;
    cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r;
    cam.near = 1; cam.far = 4 * r;
    cam.updateProjectionMatrix();
    // Environ un pixel d'ombre pour 50 cm de terrain, sans dépasser ce que la puce accepte
    const wanted = 2 ** Math.ceil(Math.log2((2 * r) / 0.5));
    const size = Math.min(4096, renderer.capabilities.maxTextureSize, Math.max(1024, wanted));
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size);
      sun.shadow.map?.dispose(); // recréée à la bonne taille au prochain rendu
      sun.shadow.map = null;
    }
    if (!sun.parent) scene.add(sun, sun.target);
  }

  /**
   * @param {'normal' | 'high'} name
   */
  function setQuality(name) {
    level = QUALITY[name] ?? QUALITY.normal;
    quality.setMaxRatio(level.maxRatio);
    applyQuality();
  }

  function applyQuality() {
    sun.castShadow = level.shadows;
    for (const tile of tiles) tile.faces.castShadow = level.shadows;
    if (shadowOverlay) shadowOverlay.visible = level.shadows && hiddenLines;
    renderer.shadowMap.needsUpdate = true; // on recalcule la carte des ombres
    invalidate();
  }

  /** Vue d'ensemble du plateau, depuis le sud, légèrement en plongée. */
  function frameBoard() {
    if (!bounds) return;
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cz = (bounds.minZ + bounds.maxZ) / 2;
    const size = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
    animation = null;
    controls.target.set(cx, 0, cz);
    camera.position.set(cx, size * 0.95, cz + size * 0.85);
    controls.update();
  }

  /**
   * On ne s'éloigne pas du plateau : le point regardé (la cible des contrôles)
   * reste au-dessus du plateau. S'il en sort, on ramène la cible et la caméra
   * du même déplacement, pour ne pas changer l'angle de vue.
   */
  function constrainCamera() {
    if (!bounds) return;
    const t = controls.target;
    const x = Math.min(bounds.maxX, Math.max(bounds.minX, t.x));
    const z = Math.min(bounds.maxZ, Math.max(bounds.minZ, t.z));
    if (x !== t.x || z !== t.z) {
      camera.position.x += x - t.x;
      camera.position.z += z - t.z;
      t.x = x;
      t.z = z;
    }
  }

  function clearCity() {
    if (!city) return;
    scene.remove(city);
    // three.js ne libère pas tout seul la mémoire du GPU : il faut appeler
    // dispose() sur chaque géométrie et chaque matériau devenus inutiles.
    // (Les matériaux des bâtiments sont partagés : on ne les libère pas.)
    for (const name of ['ground', 'board']) {
      city.getObjectByName(name)?.traverse((obj) => {
        if (labels.includes(obj)) return; // libérés par disposeLabels
        obj.material?.map?.dispose();
        obj.material?.dispose();
      });
    }
    city.traverse((obj) => obj.geometry?.dispose());
    disposeLabels(labels);
    labels = [];
    tiles = [];
    trees = [];
    shadowOverlay = null;
    city = null;
  }

  // Calques posés par-dessus le plateau, chacun sous un nom : les bâtiments
  // des lieux (« highlights », placeBuildings.js), les repères de
  // l'entraînement (« training »)… Ils changent avec les lieux, pas avec le
  // quartier : on les garde à part. Remplacer un calque libère l'ancien.
  const layers = new Map();
  function setLayer(name, group) {
    const old = layers.get(name);
    if (old) {
      scene.remove(old);
      old.traverse((obj) => {
        obj.geometry?.dispose();
        obj.material?.dispose();
      });
      layers.delete(name);
    }
    if (group) {
      layers.set(name, group);
      scene.add(group);
    }
    invalidate();
  }
  const setHighlights = (group) => setLayer('highlights', group);

  function setHiddenLines(on) {
    hiddenLines = on;
    if (shadowOverlay) shadowOverlay.visible = level.shadows && on;
    renderer.shadowMap.needsUpdate = true;
    // Sans faces, les lignes d'étage de tous les bâtiments se superposeraient
    // en un fouillis illisible : updateDetails les masque avec elles.
    invalidate();
  }

  // --- Niveau de détail ----------------------------------------------------------
  //
  // Avant chaque image, on décide quoi dessiner selon la distance de la caméra
  // à chaque tuile (distance au bord de sa sphère englobante).
  function updateDetails() {
    const cam = camera.position;
    const k = level.detail;
    for (const tile of tiles) {
      const d = cam.distanceTo(tile.center) - tile.radius;
      tile.faces.visible = hiddenLines;
      tile.floors.visible = hiddenLines && d < DETAIL.floors * k;
    }
    for (const tree of trees) {
      tree.object.visible = cam.distanceTo(tree.center) - tree.radius < DETAIL.trees * k;
    }
    for (const label of labels) {
      label.visible = cam.distanceTo(label.position) < DETAIL.labels * k;
    }
  }

  // --- Clic sur le plateau -----------------------------------------------------------
  //
  // Pour poser un lieu, on cherche où le rayon partant de la caméra, à travers
  // le pixel cliqué, rencontre le sol (le plan horizontal y = 0).

  const groundPlane = new Plane(new Vector3(0, 1, 0), 0);
  const raycaster = new Raycaster();
  /** @returns {{ x: number, z: number } | null} */
  function pickGround(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    const pointer = new Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.ray.intersectPlane(groundPlane, new Vector3());
    return hit ? { x: hit.x, z: hit.z } : null;
  }

  // --- Vols de caméra animés -------------------------------------------------
  //
  // On fait glisser à la fois la cible (le point regardé) et la caméra.
  // L'animation est une interpolation (« lerp ») entre un départ et une
  // arrivée, avec une courbe d'accélération douce (easing).

  let animation = null;

  /** Vole vers une position de caméra qui regarde `target`. */
  function flyTo(target, position) {
    const distance = camera.position.distanceTo(position);
    animation = {
      start: performance.now(),
      duration: Math.min(2000, Math.max(800, 500 + distance * 1.5)),
      fromTarget: controls.target.clone(),
      toTarget: target.clone(),
      fromPos: camera.position.clone(),
      toPos: position.clone(),
    };
  }

  /** Va regarder le point (x, z) en gardant l'angle de vue actuel. */
  const FOCUS_DISTANCE = 450; // m, distance caméra ↔ point visé à l'arrivée
  function focusOn(x, z) {
    const target = new Vector3(x, 0, z);
    const offset = camera.position.clone().sub(controls.target);
    offset.setLength(Math.min(offset.length(), FOCUS_DISTANCE));
    flyTo(target, target.clone().add(offset));
  }

  // Si l'utilisateur touche à la vue pendant l'animation, il reprend la main.
  controls.addEventListener('start', () => {
    animation = null;
  });

  // --- Tourner le plateau -------------------------------------------------------
  //
  // Angle de la caméra autour du point regardé, vu de dessus : 0 quand on
  // regarde vers le nord (caméra au sud), positif quand le plateau a tourné
  // dans le sens des aiguilles d'une montre.
  const UP = new Vector3(0, 1, 0);
  function heading() {
    const offset = camera.position.clone().sub(controls.target);
    return Math.atan2(offset.x, offset.z);
  }

  /** Tourne la vue (sens des aiguilles d'une montre si angle > 0), immédiatement. */
  function turn(angle) {
    const offset = camera.position.clone().sub(controls.target).applyAxisAngle(UP, angle);
    camera.position.copy(controls.target).add(offset);
    animation = null;
    invalidate();
  }

  /** Même chose, en douceur (boutons ↺ ↻ et « nord »). */
  function rotateBy(angle) {
    if (Math.abs(angle) < 1e-3) return;
    animation = {
      start: performance.now(),
      duration: 350 + Math.abs(angle) * 300,
      orbit: angle,
      fromOffset: camera.position.clone().sub(controls.target),
    };
    invalidate();
  }

  // Au doigt, MapControls fait pivoter quand on fait glisser deux doigts
  // ensemble (vers le haut ou le bas : incliner ; sur le côté : tourner).
  // Le geste naturel sur un téléphone, faire tourner deux doigts l'un autour
  // de l'autre, n'existe pas : on l'ajoute ici. Petit seuil (7°) pour qu'un
  // simple zoom à deux doigts ne fasse pas tourner la vue par accident.
  const touches = new Map(); // pointerId → { x, y }
  let twist = null;          // { angle, total, active }
  const TWIST_THRESHOLD = (7 * Math.PI) / 180;
  const touchAngle = () => {
    const [a, b] = [...touches.values()];
    return Math.atan2(b.y - a.y, b.x - a.x);
  };
  const el = renderer.domElement;
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    twist = touches.size === 2 ? { angle: touchAngle(), total: 0, active: false } : null;
  });
  el.addEventListener('pointermove', (e) => {
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!twist || touches.size !== 2) return;
    const angle = touchAngle();
    // Écart ramené entre -180° et 180° (passage de -179° à 179°, par exemple)
    let delta = angle - twist.angle;
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    twist.angle = angle;
    if (!twist.active) {
      twist.total += delta;
      if (Math.abs(twist.total) < TWIST_THRESHOLD) return;
      twist.active = true;
      delta = twist.total;
    }
    turn(delta);
  });
  const release = (e) => {
    touches.delete(e.pointerId);
    twist = null;
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);

  // Boutons ↺ N ↻, en bas à droite. L'aiguille de la boussole montre le nord.
  const turnBox = document.createElement('div');
  turnBox.className = 'turn-controls';
  const makeButton = (label, title, onClick) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.innerHTML = label;
    b.addEventListener('click', onClick);
    turnBox.append(b);
    return b;
  };
  const STEP = Math.PI / 4; // 45° par clic
  makeButton('↺', 'Tourner à gauche', () => rotateBy(-STEP));
  const north = makeButton('<span class="turn-needle">▲</span>', 'Remettre le nord en haut', () => {
    rotateBy(-heading());
  });
  makeButton('↻', 'Tourner à droite', () => rotateBy(STEP));
  container.append(turnBox);
  const needle = north.firstElementChild;
  let lastHeading = null;
  function updateNeedle() {
    const h = heading();
    if (h === lastHeading) return;
    lastHeading = h;
    needle.style.transform = `rotate(${h}rad)`;
  }

  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

  function stepAnimation(now) {
    if (!animation) return;
    const t = Math.min(1, (now - animation.start) / animation.duration);
    const e = easeInOut(t);
    if (animation.orbit) {
      // Rotation : la caméra tourne autour du point regardé, sans s'en rapprocher.
      camera.position.copy(controls.target).add(animation.fromOffset.clone().applyAxisAngle(UP, animation.orbit * e));
    } else {
      controls.target.lerpVectors(animation.fromTarget, animation.toTarget, e);
      camera.position.lerpVectors(animation.fromPos, animation.toPos, e);
    }
    if (t === 1) animation = null;
  }

  // --- Boucle de rendu ---------------------------------------------------------

  // Fonctions appelées à chaque image, par exemple pour orienter les panneaux.
  const frameCallbacks = new Set();
  function onFrame(fn) {
    frameCallbacks.add(fn);
  }

  // Adapter le rendu à la taille du conteneur (fenêtre redimensionnée…).
  new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = container;
    if (w === 0 || h === 0) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    invalidate();
  }).observe(container);

  // La boucle ne tourne que lorsque la vue 3D est affichée : inutile de faire
  // chauffer le GPU pour un onglet caché.
  function start() {
    needsRender = true;
    renderer.setAnimationLoop((now) => {
      if (animation) {
        stepAnimation(now);
        needsRender = true;
      }
      // Nécessaire à l'amortissement (damping). Renvoie true si la caméra a bougé.
      if (controls.update()) needsRender = true;
      constrainCamera();

      // Rien n'a changé : on ne redessine pas. Le GPU se repose, le portable
      // chauffe moins et garde sa pleine vitesse pour quand on bouge.
      const rendered = needsRender;
      if (needsRender) {
        needsRender = false;
        updateDetails();
        orientLabels();
        updateNeedle();
        for (const fn of frameCallbacks) fn();
        renderer.render(scene, camera);
      }
      if (quality.tick(now, rendered)) needsRender = true;
    });
  }

  // Les noms de rues se retournent pour toujours se lire de gauche à droite.
  const cameraRight = new Vector3();
  function orientLabels() {
    if (labels.length === 0) return;
    cameraRight.setFromMatrixColumn(camera.matrixWorld, 0); // 1re colonne = axe « droite »
    for (const label of labels) if (label.visible) orientLabel(label, cameraRight);
  }

  function stop() {
    renderer.setAnimationLoop(null);
  }

  return {
    scene, camera, domElement: renderer.domElement,
    // Netteté maximale des textures vues de biais (au plus 8 : au-delà, rien ne se voit)
    maxAnisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
    setCity, setHighlights, rotateBy, setQuality, setLayer, setHiddenLines, focusOn, flyTo, frameBoard, pickGround, onFrame, start, stop, invalidate,
  };
}
