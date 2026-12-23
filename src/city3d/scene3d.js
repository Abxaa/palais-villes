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
//   - niveau de détail : les cheminées, les arbres et les noms de rues ne
//     sont dessinés que près de la caméra (de loin, ils ne se lisent pas) ;
//   - ombres calculées une seule fois par quartier ;
//   - résolution adaptative (quality.js).

import {
  Color, DirectionalLight, DoubleSide, Fog, Group, HemisphereLight, LineSegments, Mesh, MeshLambertMaterial, PCFShadowMap,
  PerspectiveCamera, Plane, Raycaster, Scene, ShadowMaterial, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { disposeLabels, orientLabel } from './ground.js';
import { createQuality } from './quality.js';
import { createEdgeMaterial, createFacadeMaterial } from './facadeMaterial.js';

// Distances (m) au-delà desquelles on ne dessine plus certains détails
const DETAIL = {
  chimneys: 900,
  trees: 2200,
  labels: 1300,
};

// Deux niveaux de qualité (voir setQuality) :
//   normal : pour un ordinateur à puce graphique intégrée ;
//   high   : ombres plus fines, image plus nette, détails visibles de plus
//            loin. Par défaut sur téléphone, où la puce graphique est faite
//            pour ça et l'écran très dense.
const QUALITY = {
  normal: { shadowSize: 2048, maxRatio: 1.5, detail: 1 },
  high: { shadowSize: 4096, maxRatio: 2, detail: 1.8 },
};

// Le soleil : au sud-ouest, à 44° au-dessus de l'horizon. Les ombres
// s'allongent vers le nord-est et restent plus courtes que les immeubles :
// les rues ne sont pas noyées dans le noir.
const SUN_ELEVATION = (44 * Math.PI) / 180;
const SUN_DIRECTION = new Vector3(-0.62 * Math.cos(SUN_ELEVATION), Math.sin(SUN_ELEVATION), 0.78 * Math.cos(SUN_ELEVATION))
  .normalize();
// Lumière du soleil (chaude) et lumière du ciel (bleutée d'en haut, plus
// chaude d'en bas, renvoyée par le sol). Leur somme donne une surface blanche
// en plein soleil ; le ciel seul, une surface à l'ombre.
const SUNLIGHT = { color: 0xfff0d8, intensity: 1.75 };
const SKYLIGHT = { sky: 0xeaf1fa, ground: 0xe6d9c4, intensity: 2.05 };

// Inclinaison maximale de la caméra : 0 = vue de dessus, 90° = au ras du sol.
// À 65°, on voit le plateau de biais sans jamais se retrouver dans les rues.
const MAX_TILT = (65 * Math.PI) / 180;
// Place à garder au-dessus d'un toit pour y afficher la carte du lieu et son mât (px)
const CARD_ROOM = 222;
// Vue d'ensemble (frameBoard) : son inclinaison, et la place laissée autour du
// plateau, en part de l'écran
const OVERVIEW_TILT = (46 * Math.PI) / 180;
const MARGIN = { side: 0.03, top: 0.04, bottom: 0.07 };

const BACKGROUND = 0xf1ebdf; // la pièce autour de la table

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
  // quartier (autoUpdate = false). Ensuite, chaque image se contente de la lire :
  // presque gratuit.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const sun = new DirectionalLight(SUNLIGHT.color, SUNLIGHT.intensity);
  sun.castShadow = true;
  sun.shadow.radius = 1.6; // bord de l'ombre adouci
  let shadowOverlay = null; // le dessus du plateau, qui reçoit les ombres
  let level = QUALITY.normal;

  // Rendu à la demande : tout ce qui change l'image appelle invalidate().
  let needsRender = true;
  const invalidate = () => {
    needsRender = true;
  };

  const scene = new Scene();
  scene.background = new Color(BACKGROUND);
  // Le brouillard fond la table dans le fond de la pièce. Ses distances sont
  // réglées selon la taille du plateau.
  scene.fog = new Fog(BACKGROUND, 2000, 8000);
  scene.add(sun, sun.target, new HemisphereLight(SKYLIGHT.sky, SKYLIGHT.ground, SKYLIGHT.intensity));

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
  // vertexColors : la couleur vient de chaque sommet (voir wireframe.js).
  const edgeMaterial = createEdgeMaterial();
  // Murs et toits, avec les fenêtres peintes par le GPU (facadeMaterial.js)
  const faceMaterial = createFacadeMaterial();
  const chimneyMaterial = new MeshLambertMaterial({ vertexColors: true, flatShading: true });

  let city = null;   // Group contenant le plateau affiché
  let labels = [];   // noms de rues, réorientés à chaque image
  let tiles = [];    // { faces, edges, details, center, radius } : une entrée par tuile de 400 m
  let trees = [];    // tuiles d'arbres { object, center, radius }
  let wireframe = false;
  let bounds = null; // rectangle du plateau { minX, maxX, minZ, maxZ }
  let outline = [];  // son contour [{ x, z }]
  let topInset = 0;  // px : hauteur cachée par la barre d'outils
  let framed = false; // vue d'ensemble, à laquelle on n'a pas encore touché

  /**
   * @param {Array<{ key: string, faces, edges, details }>} tileGeometries  bâtiments, ponts, monuments (finishTile, wireframe.js)
   * @param {{ group: Group, top: Mesh, bounds: object, size: number }} board  le plateau (board.js)
   * @param {{ group: Group, labels: Mesh[] }} ground  sol du quartier (ground.js)
   * @param {import('three').InstancedMesh[]} treeTiles  arbres (trees.js)
   */
  function setCity(tileGeometries, board, ground, treeTiles) {
    clearCity();
    city = new Group();

    for (const { key, faces, edges, details } of tileGeometries) {
      const tile = {
        key,
        faces: new Mesh(faces, faceMaterial),
        edges: new LineSegments(edges, edgeMaterial.material),
        details: details && new Mesh(details, chimneyMaterial),
      };
      tile.faces.castShadow = true;
      tile.faces.receiveShadow = true;
      city.add(tile.faces, tile.edges);
      if (tile.details) {
        tile.details.receiveShadow = true;
        city.add(tile.details);
      }
      // Sphère englobante de la tuile : sert au tri par distance (niveau de détail)
      faces.computeBoundingSphere();
      tiles.push({ ...tile, center: faces.boundingSphere.center, radius: faces.boundingSphere.radius });
    }

    city.add(board.group, ground.group);

    // Ombres portées au sol : un calque transparent, de la forme du plateau, posé
    // juste au-dessus du sol. Il n'affiche que l'ombre (ShadowMaterial) et
    // assombrit donc aussi bien les rues que les jardins ou l'eau.
    shadowOverlay = new Mesh(board.top.geometry.clone(), new ShadowMaterial({
      color: 0x35415c, opacity: 0.34, depthWrite: false,
      side: DoubleSide, // triangles parfois tournés vers le bas (voir board.js)
    }));
    shadowOverlay.position.y = 0.05;
    shadowOverlay.receiveShadow = true;
    shadowOverlay.renderOrder = -0.5; // après les chaussées, avant les noms de rues
    city.add(shadowOverlay);
    placeSun(board.bounds);

    labels = ground.labels;
    trees = treeTiles.map((object) => {
      city.add(object);
      object.receiveShadow = true;
      return { object, center: object.boundingSphere.center, radius: object.boundingSphere.radius };
    });
    scene.add(city);

    bounds = board.bounds;
    outline = board.outline;
    const { size } = board;
    // On peut s'approcher jusqu'à voir les rues de près, et reculer jusqu'à
    // voir le plateau entier sur la table.
    controls.minDistance = Math.max(120, size * 0.08);
    controls.maxDistance = size * 2.6;
    applyWireframe();
    frameBoard();
    renderer.shadowMap.needsUpdate = true; // nouvelle ville, nouvelles ombres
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
    // Une surface éclairée ne doit pas se faire de l'ombre à elle-même : on
    // décale la comparaison d'un peu plus d'un pixel d'ombre.
    const pixel = (2 * r) / shadowSize();
    sun.shadow.bias = -(0.35 + pixel * 1.1) / (cam.far - cam.near);
  }

  const shadowSize = () => Math.min(level.shadowSize, renderer.capabilities.maxTextureSize);

  /** Change la finesse de la carte des ombres (une image carrée, de `size` pixels de côté). */
  function resizeShadows() {
    const size = shadowSize();
    if (sun.shadow.mapSize.x === size) return;
    sun.shadow.mapSize.set(size, size);
    sun.shadow.map?.dispose(); // recréée à la bonne taille au prochain rendu
    sun.shadow.map = null;
    if (bounds) placeSun(bounds);
    renderer.shadowMap.needsUpdate = true;
  }

  /**
   * @param {'normal' | 'high'} name
   */
  function setQuality(name) {
    level = QUALITY[name] ?? QUALITY.normal;
    quality.setMaxRatio(level.maxRatio);
    resizeShadows();
    redraw();
  }

  /**
   * Vue d'ensemble : le plateau entier, vu du sud en plongée, aussi grand que
   * possible à l'écran.
   */
  function frameBoard() {
    if (!bounds) return;
    animation = null;
    framed = true;
    const cx = (bounds.minX + bounds.maxX) / 2, cz = (bounds.minZ + bounds.maxZ) / 2;
    const back = new Vector3(0, Math.cos(OVERVIEW_TILT), Math.sin(OVERVIEW_TILT)); // du plateau vers la caméra
    const target = new Vector3(cx, 0, cz);
    const place = (distance) => {
      camera.position.copy(target).addScaledVector(back, distance);
      camera.lookAt(target);
      camera.updateMatrixWorld();
    };
    // La zone libre, en coordonnées d'écran (de -1 à 1, le haut est à 1)
    const free = {
      right: 1 - 2 * MARGIN.side,
      top: 1 - 2 * (MARGIN.top + Math.min(0.4, topInset / (container.clientHeight || 1))),
      bottom: -1 + 2 * MARGIN.bottom,
    };
    // On projette le contour à l'écran et on corrige la distance et le centre,
    // jusqu'à ce qu'il remplisse la zone libre. Quelques passes suffisent.
    let distance = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) * 1.4;
    const p = new Vector3();
    for (let pass = 0; pass < 6; pass++) {
      place(distance);
      let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
      for (const { x, z } of outline) {
        p.set(x, 0, z).project(camera);
        left = Math.min(left, p.x); right = Math.max(right, p.x);
        bottom = Math.min(bottom, p.y); top = Math.max(top, p.y);
      }
      distance *= Math.max((right - left) / (2 * free.right), (top - bottom) / (free.top - free.bottom));
      const reach = distance * Math.tan((camera.fov * Math.PI) / 360); // m entre le centre et le haut de l'écran
      target.x += ((left + right) / 2) * reach * camera.aspect;
      target.z -= (((top + bottom) / 2 - (free.top + free.bottom) / 2) * reach) / Math.cos(OVERVIEW_TILT);
    }
    controls.maxDistance = Math.max(controls.maxDistance, distance * 1.25);
    scene.fog.near = distance * 1.5;
    scene.fog.far = distance * 4.5;
    place(distance);
    controls.target.copy(target);
    controls.update();
    invalidate();
  }

  /** Revient à la vue d'ensemble, en douceur. */
  function overview() {
    if (!bounds || framed) return;
    const fromTarget = controls.target.clone(), fromPos = camera.position.clone();
    frameBoard(); // donne le point de vue d'arrivée
    animation = {
      start: performance.now(), duration: 900,
      fromTarget, fromPos, toTarget: controls.target.clone(), toPos: camera.position.clone(),
    };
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
    for (const { object } of trees) {
      object.material.dispose();
      object.dispose(); // la liste des positions, propre aux InstancedMesh
    }
    disposeLabels(labels);
    labels = [];
    tiles = [];
    trees = [];
    shadowOverlay = null;
    painted = [];
    city = null;
  }

  // Calques posés par-dessus le plateau, chacun sous un nom : le parcours
  // (« route », routePath.js), les anneaux des lieux hors des bâtiments
  // (« rings », placeBuildings.js), les repères de l'entraînement
  // (« training »)… Ils changent avec les lieux, pas avec le quartier : on les
  // garde à part. Remplacer un calque libère l'ancien.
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

  // --- Repeindre des bâtiments ----------------------------------------------------
  //
  // Le bâtiment d'un lieu change de couleur. On ne lui ajoute rien : on
  // modifie directement les couleurs de ses sommets dans la géométrie de la
  // tuile, en gardant une copie des anciennes pour pouvoir les remettre.
  let painted = []; // { colors, from, saved }

  /**
   * @param {Array<{ tile: string, ranges: Array<{ from: number, roofFrom: number, to: number }> }>} parts
   * @param {{ roof: Color, wall: Color }} paint
   */
  function repaint(parts, paint) {
    for (const { colors, from, saved } of painted) {
      colors.array.set(saved, from);
      colors.needsUpdate = true; // la copie du GPU est à refaire
    }
    painted = [];
    for (const part of parts) {
      for (const { tile: key = part.tile, from, roofFrom, to } of part.ranges) {
        const colors = tiles.find((tile) => tile.key === key)?.faces.geometry.getAttribute('color');
        if (!colors) continue;
        const { array } = colors;
        painted.push({ colors, from: from * 3, saved: array.slice(from * 3, to * 3) });
        for (let i = from; i < to; i++) {
          // Une maquette n'a pas de toit à part (roofFrom = from) : on la teinte
          // tout entière, mais moins fort, pour qu'elle reste reconnaissable.
          const whole = roofFrom === from;
          const c = whole || i >= roofFrom ? paint.roof : paint.wall;
          const k = whole ? 0.42 : i >= roofFrom ? 0.86 : 0.45;
          array[i * 3] += (c.r - array[i * 3]) * k;
          array[i * 3 + 1] += (c.g - array[i * 3 + 1]) * k;
          array[i * 3 + 2] += (c.b - array[i * 3 + 2]) * k;
        }
        colors.needsUpdate = true;
      }
    }
    invalidate();
  }

  /** Vue filaire : on ne garde que les arêtes des bâtiments. */
  function setWireframe(on) {
    wireframe = on;
    applyWireframe();
    invalidate();
  }

  function applyWireframe() {
    if (shadowOverlay) shadowOverlay.visible = !wireframe; // pas de volumes, pas d'ombres
    edgeMaterial.setBold(wireframe);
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
      tile.faces.visible = !wireframe;
      if (tile.details) tile.details.visible = !wireframe && d < DETAIL.chimneys * k;
    }
    for (const tree of trees) {
      tree.object.visible = cam.distanceTo(tree.center) - tree.radius < DETAIL.trees * k;
    }
    for (const label of labels) {
      label.visible = streetNames && cam.distanceTo(label.position) < DETAIL.labels * k;
    }
  }

  /** Les noms de rues, peints sur la chaussée. */
  let streetNames = true;
  function setStreetNames(on) {
    if (on === streetNames) return;
    streetNames = on;
    invalidate();
  }

  // --- Clic sur le plateau -----------------------------------------------------------
  //
  // Quel endroit touche-t-on ? On lance un rayon depuis la caméra, à travers le
  // pixel cliqué, et on cherche où il rencontre un bâtiment (pickSurface), ou à
  // défaut le sol, c'est-à-dire le plan horizontal y = 0 (pickGround).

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

  /**
   * Le point visé, bâtiments compris : si l'on touche un toit ou une façade, on
   * obtient un point de cet immeuble, et non le sol caché derrière lui.
   */
  function pickSurface(event) {
    const ground = pickGround(event); // règle aussi le raycaster sur le pixel touché
    if (wireframe) return ground;     // vue filaire : on voit le sol à travers les murs
    const hit = raycaster.intersectObjects(tiles.map((tile) => tile.faces), false)[0];
    if (!hit) return ground;
    // Un mètre plus loin dans la direction du regard : sur une façade, le point
    // serait sinon juste à la limite de l'immeuble.
    const { x, z } = raycaster.ray.direction;
    const length = Math.hypot(x, z) || 1;
    return { x: hit.point.x + x / length, z: hit.point.z + z / length };
  }

  // --- Vols de caméra animés -------------------------------------------------
  //
  // On fait glisser à la fois la cible (le point regardé) et la caméra.
  // L'animation est une interpolation (« lerp ») entre un départ et une
  // arrivée, avec une courbe d'accélération douce (easing).

  let animation = null;

  /**
   * Vole vers un point de vue sur un lieu.
   *
   * On ne vise pas exactement le lieu. Sa carte s'affiche au-dessus du toit, et
   * la barre d'outils cache le haut de la vue : si la place manque, on regarde
   * un peu plus loin que le lieu, et il arrive plus bas à l'écran.
   *
   * @param {{ x: number, z: number, top?: number }} place  top : hauteur du toit (m)
   * @param {Vector3} offset  position de la caméra par rapport au lieu, au sol
   */
  function flyTo({ x, z, top = 0 }, offset) {
    framed = false;
    // Un très haut bâtiment (la tour Montparnasse) se regarde de plus loin.
    const back = offset.clone().multiplyScalar(Math.max(1, (top * 2.4) / offset.y));
    const D = back.length();
    const cos = back.y / D, sin = Math.sqrt(1 - cos * cos); // inclinaison de la caméra
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    const height = container.clientHeight || 1;

    // Où le toit se voit-il à l'écran, si l'on vise le lieu ? (en pixels depuis le haut)
    const roof = (height / 2) * (1 - (top * sin) / (tan * (D - top * cos)));
    const wanted = Math.min(topInset + CARD_ROOM, 0.72 * height);
    let further = 0; // de combien de mètres viser au-delà du lieu
    if (roof < wanted) {
      const y = tan * (1 - (2 * wanted) / height);
      further = (top * sin - y * (D - top * cos)) / (cos - y * sin);
    }
    const target = new Vector3(-back.x, 0, -back.z).setLength(further);
    target.x += x;
    target.z += z;
    const position = target.clone().add(back);

    animation = {
      start: performance.now(),
      duration: Math.min(2000, Math.max(800, 500 + camera.position.distanceTo(position) * 1.5)),
      fromTarget: controls.target.clone(),
      toTarget: target,
      fromPos: camera.position.clone(),
      toPos: position,
    };
  }

  /** Ce lieu est-il bien visible à l'écran, avec la place d'afficher sa carte ? */
  function isInView({ x, z, top = 0 }) {
    const p = new Vector3(x, top, z).project(camera);
    return p.z < 1 && Math.abs(p.x) < 0.9 && p.y > -0.95 && p.y < 0.8;
  }

  /** Va regarder un lieu en gardant l'angle de vue actuel. */
  const FOCUS_DISTANCE = 450; // m, distance caméra ↔ point visé à l'arrivée
  function focusOn(place) {
    const offset = camera.position.clone().sub(controls.target);
    offset.setLength(Math.min(offset.length(), FOCUS_DISTANCE));
    flyTo(place, offset);
  }

  // Si l'utilisateur touche à la vue pendant l'animation, il reprend la main.
  controls.addEventListener('start', () => {
    animation = null;
    framed = false;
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
    framed = false;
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
    if (framed) frameBoard(); // on garde le plateau bien cadré
    redraw();
  }).observe(container);

  /** Hauteur cachée par la barre d'outils, en haut : la vue d'ensemble en tient compte. */
  function setTopInset(px) {
    if (px === topInset) return;
    topInset = px;
    if (framed) frameBoard();
  }

  /** Dessine une image, là, tout de suite. */
  function draw() {
    needsRender = false;
    updateDetails();
    orientLabels();
    updateNeedle();
    for (const fn of frameCallbacks) fn();
    renderer.render(scene, camera);
  }
  /**
   * La taille ou la résolution vient de changer, ce qui efface l'image. On
   * redessine sans attendre le prochain tour de boucle : l'écran clignoterait.
   */
  function redraw() {
    if (running) draw();
    invalidate();
  }

  // La boucle ne tourne que lorsque la vue 3D est affichée : inutile de faire
  // chauffer le GPU pour un onglet caché.
  let running = false;
  function start() {
    running = true;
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
      if (quality.tick(now, needsRender)) needsRender = true;
      if (needsRender) draw();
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
    running = false;
    renderer.setAnimationLoop(null);
  }

  return {
    scene, camera, domElement: renderer.domElement,
    // Netteté maximale des textures vues de biais (au plus 8 : au-delà, rien ne se voit)
    maxAnisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
    setCity, repaint, rotateBy, setQuality, setLayer, setWireframe, setTopInset, getTopInset: () => topInset, setStreetNames, isInView, focusOn, flyTo, frameBoard, overview, pickSurface, onFrame, start, stop, invalidate,
  };
}
