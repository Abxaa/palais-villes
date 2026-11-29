// La scène three.js : rendu, caméra, contrôles et affichage d'un quartier.
//
// Les quatre ingrédients de toute scène three.js :
//   renderer : dessine dans un <canvas> avec WebGL
//   scene    : l'arbre des objets à afficher
//   camera   : le point de vue (perspective, comme un œil)
//   boucle   : on redessine à chaque image (~60 fois par seconde)
//
// Deux modes de navigation, qui pilotent la même caméra :
//   'orbit' : survol façon carte (MapControls)
//   'walk'  : marche à la première personne (walkControls.js)

import {
  BufferGeometry, Color, DoubleSide, Fog, Group, Line, LineBasicMaterial, LineSegments, Mesh,
  MeshBasicMaterial, PerspectiveCamera, Scene, Vector3, WebGLRenderer,
} from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { createWalkControls, EYE_HEIGHT } from './walkControls.js';

const LANDING_DISTANCE = 15; // m : distance d'atterrissage préférée autour du lieu
const LOOK_HEIGHT = 4;       // m : point visé à l'atterrissage (bas du panneau)
const LANDING_CLEARANCE = 1.5; // m : distance minimale aux murs à l'atterrissage

const COLORS = {
  background: 0xf7f6f3, // même teinte que le panneau latéral
  lines: 0x2b2f36,
  outline: 0xb4532a,    // limite du quartier, couleur d'accent de l'appli
};

/**
 * @param {HTMLElement} container
 * @param {{ onWalkLockChange?: (locked: boolean) => void }} handlers
 */
export function createScene3D(container, handlers = {}) {
  const renderer = new WebGLRenderer({ antialias: true });
  // Sur un écran haute densité (devicePixelRatio = 2 ou 3), on plafonne à 2 :
  // au-delà, le coût de calcul grimpe pour un gain invisible.
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  container.append(renderer.domElement);

  const scene = new Scene();
  scene.background = new Color(COLORS.background);
  // Le brouillard fond les lignes lointaines dans le fond. En filaire, c'est
  // ce qui donne la sensation de profondeur. Ses distances sont réglées par quartier.
  scene.fog = new Fog(COLORS.background, 500, 3000);

  // Champ de vision 55°, plans de coupe de 1 m à 20 km.
  const camera = new PerspectiveCamera(55, 1, 1, 20000);

  // MapControls : glisser = se déplacer, clic droit = pivoter, molette = zoom.
  const controls = new MapControls(camera, renderer.domElement);
  controls.enableDamping = true;                // mouvement amorti, plus doux
  controls.maxPolarAngle = Math.PI / 2 - 0.05;  // ne jamais passer sous le sol

  // Empreintes des bâtiments du quartier affiché (voir footprints.js)
  let obstacles = null;
  const isBlocked = (x, z) => obstacles?.contains(x, z) ?? false;

  /**
   * Le point est-il dégagé, c'est-à-dire hors des bâtiments avec une marge
   * tout autour ? Ne pas être dans un bâtiment ne suffit pas : un point posé
   * exactement sur un mur est « dehors », mais la caméra aurait alors le mur
   * collé au visage et ne verrait plus rien. On teste donc aussi 8 points sur
   * un cercle de rayon LANDING_CLEARANCE.
   */
  function isClear(x, z) {
    if (isBlocked(x, z)) return false;
    for (let k = 0; k < 8; k++) {
      const angle = (k * Math.PI) / 4;
      if (isBlocked(x + Math.cos(angle) * LANDING_CLEARANCE, z + Math.sin(angle) * LANDING_CLEARANCE)) return false;
    }
    return true;
  }

  const walk = createWalkControls(camera, renderer.domElement, {
    onLockChange: (locked) => handlers.onWalkLockChange?.(locked),
    isBlocked,
  });
  let mode = 'orbit';

  // Les matériaux sont partagés par tous les quartiers : on les crée une fois.
  const lineMaterial = new LineBasicMaterial({ color: COLORS.lines });
  const outlineMaterial = new LineBasicMaterial({ color: COLORS.outline });
  const faceMaterial = new MeshBasicMaterial({
    color: COLORS.background,
    side: DoubleSide,
    // Les faces et leurs propres arêtes sont exactement à la même profondeur,
    // ce qui produit un scintillement (« z-fighting »). On recule légèrement
    // les faces pour que les arêtes gagnent toujours.
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });

  let city = null; // Group contenant le quartier affiché
  let hiddenLines = true;

  /**
   * @param {{ edges: BufferGeometry, faces: BufferGeometry }} geometry
   * @param {Array<{ x: number, z: number }>} outline  contour du quartier, en mètres
   * @param {{ contains: (x: number, z: number) => boolean }} footprints  pour la marche
   * @param {{ frame?: boolean }} options  frame: false pour ne pas recadrer la caméra
   */
  function setCity({ edges, faces }, outline, footprints, { frame = true } = {}) {
    clearCity();
    obstacles = footprints;

    const facesMesh = new Mesh(faces, faceMaterial);
    facesMesh.visible = hiddenLines;
    facesMesh.name = 'faces';

    // Contour du quartier, très légèrement au-dessus du sol pour rester visible.
    const outlineGeometry = new BufferGeometry().setFromPoints(
      outline.map((p) => new Vector3(p.x, 0.3, p.z)),
    );

    city = new Group();
    city.add(facesMesh, new LineSegments(edges, lineMaterial), new Line(outlineGeometry, outlineMaterial));
    scene.add(city);

    outlineGeometry.computeBoundingBox();
    const box = outlineGeometry.boundingBox;
    const size = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
    controls.maxDistance = size * 3;
    scene.fog.near = size * 0.8;
    scene.fog.far = size * 2.5;
    if (frame && mode === 'orbit') {
      // Vue plongeante depuis le sud, centrée sur le quartier
      const center = box.getCenter(new Vector3());
      animation = null;
      controls.target.set(center.x, 0, center.z);
      camera.position.set(center.x, size * 0.55, center.z + size * 0.75);
      controls.update();
    }
  }

  function clearCity() {
    if (!city) return;
    scene.remove(city);
    // three.js ne libère pas tout seul la mémoire du GPU : il faut appeler
    // dispose() sur chaque géométrie devenue inutile.
    city.traverse((obj) => obj.geometry?.dispose());
    city = null;
  }

  function setHiddenLines(on) {
    hiddenLines = on;
    const faces = city?.getObjectByName('faces');
    if (faces) faces.visible = on;
  }

  // --- Changement de mode --------------------------------------------------

  /** Direction du regard, ramenée à l'horizontale. */
  function horizontalForward() {
    const dir = camera.getWorldDirection(new Vector3());
    dir.y = 0;
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1); // regard vertical : on choisit le nord
    return dir.normalize();
  }

  /**
   * Où se poser pour voir le point `target` à hauteur d'homme ?
   *
   * On cherche sur des cercles de plus en plus grands autour de la cible,
   * en commençant par la direction « derrière » (du côté d'où l'on vient). On
   * retient le premier point qui remplit deux conditions :
   *   1. il est dégagé : dehors, avec de la marge autour (isClear) ;
   *   2. la ligne de vue jusqu'à la cible ne traverse aucun autre bâtiment.
   *      On tolère le bâtiment qui porte la cible, puisque les lieux sont
   *      souvent posés sur un immeuble.
   * @returns {{ x: number, z: number } | null}
   */
  function findLandingSpot(target, forward) {
    if (!obstacles) return { x: target.x - forward.x * LANDING_DISTANCE, z: target.z - forward.z * LANDING_DISTANCE };
    const targetIndex = obstacles.indexAt(target.x, target.z);
    const behind = Math.atan2(-forward.z, -forward.x); // angle de la cible vers la caméra
    const STEP = Math.PI / 12; // 15°

    const hasSightline = (x, z) => {
      const length = Math.hypot(target.x - x, target.z - z);
      for (let s = 0; s < length; s += 1) {
        const t = s / length;
        const i = obstacles.indexAt(x + (target.x - x) * t, z + (target.z - z) * t);
        if (i !== -1 && i !== targetIndex) return false;
      }
      return true;
    };

    // Rayons essayés : 15 m (le panneau entier tient dans le champ), puis plus
    // loin. En dernier recours seulement, plus près.
    const radii = [];
    for (let r = LANDING_DISTANCE; r <= 120; r += 2) radii.push(r);
    for (let r = LANDING_DISTANCE - 2; r >= 5; r -= 2) radii.push(r);

    for (const r of radii) {
      // Directions essayées : derrière, puis ±15°, ±30°… jusqu'à faire le tour
      for (let k = 0; k < 24; k++) {
        const angle = behind + (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2) * STEP;
        const x = target.x + Math.cos(angle) * r;
        const z = target.z + Math.sin(angle) * r;
        if (isClear(x, z) && hasSightline(x, z)) return { x, z };
      }
    }
    return null;
  }

  function setMode(newMode) {
    if (newMode === mode) return;
    animation = null;
    const forward = horizontalForward();

    if (newMode === 'walk') {
      // On « atterrit » à hauteur d'yeux, un peu en retrait du point que l'on
      // regardait (souvent un lieu), et tourné vers lui : on voit ainsi son
      // panneau devant soi. Ce point de chute peut tomber dans un bâtiment
      // (les lieux sont souvent posés sur un immeuble, les rues de Paris sont
      // étroites). On essaie alors des points de plus en plus éloignés, toujours
      // dans l'axe de la caméra.
      const target = controls.target.clone().setY(0);
      const land = findLandingSpot(target, forward);

      controls.enabled = false;
      if (land) {
        camera.position.set(land.x, EYE_HEIGHT, land.z);
        camera.lookAt(target.x, LOOK_HEIGHT, target.z); // regard levé vers le panneau
      } else {
        // Aucun point convenable : on se pose sur le point visé, regard droit devant.
        camera.position.set(target.x, EYE_HEIGHT, target.z);
        camera.lookAt(target.x + forward.x, EYE_HEIGHT, target.z + forward.z);
      }
      // De près, les murs passeraient sous le plan de coupe à 1 m : on le rapproche.
      camera.near = 0.1;
      walk.setActive(true);
    } else {
      walk.setActive(false);
      // On « décolle » : la cible est un peu devant nous, la caméra en arrière et en hauteur.
      const target = camera.position.clone().addScaledVector(forward, 30).setY(0);
      controls.target.copy(target);
      camera.position.copy(target).addScaledVector(forward, -160).setY(120);
      camera.near = 1;
      controls.enabled = true;
      controls.update();
    }
    camera.updateProjectionMatrix();
    mode = newMode;
  }

  // --- Vols de caméra animés -------------------------------------------------
  //
  // On fait glisser à la fois la cible (le point regardé) et la caméra.
  // L'animation est une interpolation (« lerp ») entre un départ et une
  // arrivée, avec une courbe d'accélération douce (easing). Pour les longs
  // trajets, la caméra monte en arc au milieu du vol, ce qui permet de voir
  // d'où l'on part et où l'on va.

  let animation = null;

  /** Vole vers une position de caméra qui regarde `target` (vues de survol uniquement). */
  function flyTo(target, position) {
    if (mode !== 'orbit') return;
    const distance = camera.position.distanceTo(position);
    animation = {
      start: performance.now(),
      duration: Math.min(3000, Math.max(900, 600 + distance * 2)),
      fromTarget: controls.target.clone(),
      toTarget: target.clone(),
      fromPos: camera.position.clone(),
      toPos: position.clone(),
      arc: distance > 300 ? distance * 0.2 : 0,
    };
  }

  /** Va regarder le point (x, z) en gardant l'angle de vue actuel. */
  const FOCUS_DISTANCE = 180; // m, distance caméra ↔ point visé à l'arrivée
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

  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

  function stepAnimation(now) {
    if (!animation) return;
    const t = Math.min(1, (now - animation.start) / animation.duration);
    const e = easeInOut(t);
    controls.target.lerpVectors(animation.fromTarget, animation.toTarget, e);
    camera.position.lerpVectors(animation.fromPos, animation.toPos, e);
    camera.position.y += Math.sin(Math.PI * t) * animation.arc; // 0 au départ et à l'arrivée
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
  }).observe(container);

  // La boucle ne tourne que lorsque la vue 3D est affichée : inutile de faire
  // chauffer le GPU pour un onglet caché.
  let last = 0;
  function start() {
    last = performance.now();
    renderer.setAnimationLoop((now) => {
      // dt : secondes écoulées depuis l'image précédente. On le plafonne pour
      // éviter un bond si l'onglet a été en pause.
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (mode === 'walk') {
        walk.update(dt);
      } else {
        stepAnimation(now);
        controls.update(); // nécessaire à l'amortissement (damping)
      }
      for (const fn of frameCallbacks) fn();
      renderer.render(scene, camera);
    });
  }
  function stop() {
    renderer.setAnimationLoop(null);
    setMode('orbit');
  }

  return {
    scene, camera, domElement: renderer.domElement,
    setCity, setHiddenLines, focusOn, flyTo, onFrame, start, stop,
    setMode,
    getMode: () => mode,
    lockPointer: () => walk.lock(),
    isPointerLocked: () => walk.isLocked,
  };
}
