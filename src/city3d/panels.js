// Les lieux du palais dans la scène 3D : un mât planté sur l'immeuble (ou au
// sol), surmonté d'un panneau qui montre l'image et le titre.
//
// Cette couche suit le même principe que les marqueurs de la carte 2D :
// render(state) compare avec ce qui est déjà affiché (diff), puis crée, met à
// jour ou supprime les panneaux. Les deux vues lisent le même store : elles
// montrent donc toujours les mêmes lieux.
//
// Structure d'un lieu dans la scène :
//
//   anchor (Group)        posé sur le toit ou au sol, à la position du lieu
//   ├─ pole (Line)        mât, étiré jusqu'au panneau
//   ├─ board (Group)      tourné vers la caméra, mis à l'échelle
//   │  ├─ frame (Mesh)    cadre, un peu plus grand et légèrement en retrait
//   │  └─ card (Mesh)     la carte (texture issue de placeCard.js)
//   └─ pin (Mesh)         pastille numérotée, quand il n'y a pas la place pour la carte
//
// Pour que les panneaux ne se recouvrent pas, on les range à chaque image,
// comme des étiquettes sur un plan (voir layout) : on place d'abord les plus
// proches, on relève ceux qui en gêneraient un autre, et s'il n'y a vraiment
// pas la place, le panneau se réduit à sa pastille.

import {
  BufferGeometry, CanvasTexture, Group, Line, LineBasicMaterial, Mesh,
  MeshBasicMaterial, PlaneGeometry, Raycaster, SRGBColorSpace, Vector2, Vector3,
} from 'three';
import { toLocal } from './projection.js';
import { drawPlaceCard } from './placeCard.js';

const FRAME = 0.018;           // épaisseur du cadre, en part de la largeur de la carte

// Tailles à l'écran, en pixels : un panneau garde la même taille de près comme de loin
const CARD = 108;              // largeur d'une carte simple (un peu moins sur un petit écran)
const CARD_SELECTED = 200;     // largeur de la carte complète, celle du lieu sélectionné
const CARD_READABLE = 64;      // plus étroite, une carte est illisible : on montre sa pastille
const TALLEST = 0.34;          // une carte ne dépasse pas cette part de la hauteur de l'écran
const SHRINK_FROM = 1000;      // m : au-delà, les cartes rapetissent avec la distance
const PIN_SIZE = 25;
const POLE = 26;               // longueur du mât
const POLE_PAWN = 58;          // … quand le pion du parcours est au pied du mât
const POLE_STEP = 22;          // de combien on relève un panneau qui en gêne un autre
const POLE_STEPS = 6;
const GAP = 4;                 // espace minimal entre deux panneaux
const EDGE = 6;                // … et entre la carte sélectionnée et le bord de l'écran

const FINGER = 22;             // un doigt vise mal une petite pastille : on l'accepte jusqu'à cette distance
const SLOP = { mouse: 5, touch: 10 }; // de combien le pointeur peut bouger pendant un clic

const COLORS = { frame: 0x2b2f36, selected: 0x04773b, pole: 0x04773b };

// Le mât est le même segment (0,0,0) → (0,1,0) pour tous les lieux :
// une seule géométrie partagée, étirée par scale.y.
const poleGeometry = new BufferGeometry().setFromPoints([new Vector3(0, 0, 0), new Vector3(0, 1, 0)]);
const pinGeometry = new PlaneGeometry(1, 1);
const Y = new Vector3(0, 1, 0);

// Les panneaux se dessinent par-dessus la ville : ce sont des pions, on doit
// toujours les voir. depthTest: false (rien ne les cache) et transparent: true
// (three.js dessine les objets transparents en dernier).
const ON_TOP = { fog: false, depthTest: false, depthWrite: false, transparent: true };

/**
 * @param {{ scene, camera, domElement: HTMLElement, onFrame: (fn) => void, invalidate: () => void }} scene3d
 * @param {{
 *   onPlaceClick: (id: string | null, event: PointerEvent) => void,   // null = clic dans le vide
 * }} handlers
 */
export function createPanelLayer(scene3d, handlers) {
  const { scene, camera, domElement } = scene3d;
  const root = new Group();
  root.name = 'places';
  scene.add(root);

  /** id → entrée (voir createEntry) */
  const entries = new Map();
  // Seuls les lieux du quartier affiché sont posés sur le plateau.
  let isOnBoard = () => true;
  // Hauteur du toit au point (x, z), où planter le mât (voir cityView.js)
  let heightAt = () => 0;
  let selected = null; // id du lieu sélectionné
  let hovered = null;  // id du lieu survolé à la souris
  let rects = [];      // rectangles occupés à l'écran : les panneaux posés, et la barre d'outils
  let toolbar = null;  // rectangle de la barre d'outils (voir cityView.js)
  let withPawn = false; // un pion marche vers le lieu sélectionné (routePath.js)

  const poleMaterial = new LineBasicMaterial({ color: COLORS.pole, ...ON_TOP });

  function createEntry(place) {
    const anchor = new Group();
    const pole = new Line(poleGeometry, poleMaterial);
    const board = new Group();
    const card = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ color: 0xffffff, ...ON_TOP }));
    const frame = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ color: COLORS.frame, ...ON_TOP }));
    const pin = new Mesh(pinGeometry, new MeshBasicMaterial({ ...ON_TOP }));
    // userData : un espace libre de three.js pour nos propres informations. On
    // y range l'id du lieu, pour le retrouver quand on clique sur le panneau.
    for (const mesh of [card, frame, pin]) mesh.userData.placeId = place.id;

    board.add(frame, card);
    anchor.add(pole, board, pin);
    root.add(anchor);

    const entry = {
      anchor, pole, board, card, frame, pin, place: null, number: 0, revealed: false, version: 0, removed: false,
      aspect: 16 / 9,
      // État affiché et état visé : le premier rejoint le second en douceur.
      open: 0, lift: POLE, targetOpen: 1, targetLift: POLE, shift: 0,
    };
    setPanelSize(entry, 16 / 9); // provisoire, en attendant la carte
    return entry;
  }

  /** Forme du panneau selon les proportions de la carte (largeur / hauteur). Sa largeur vaut 1. */
  function setPanelSize(entry, aspect) {
    const w = 1;
    const h = w / aspect;
    entry.aspect = aspect;
    // On remonte les plans de h/2 : leur bas se trouve alors à l'origine du
    // groupe board, c'est-à-dire en haut du mât.
    entry.card.geometry.dispose();
    entry.card.geometry = new PlaneGeometry(w, h).translate(0, h / 2, 0);
    entry.frame.geometry.dispose();
    entry.frame.geometry = new PlaneGeometry(w + 2 * FRAME, h + 2 * FRAME).translate(0, h / 2, 0);
  }

  /** Redessine la carte du lieu. C'est asynchrone, à cause du décodage de l'image. */
  async function updateCard(entry, place, number, revealed) {
    // Numéro de version : si le lieu change encore pendant le dessin (frappe
    // rapide dans le titre), seul le dernier résultat est appliqué.
    const version = ++entry.version;
    let canvas;
    try {
      canvas = await drawPlaceCard(place, number, { revealed });
    } catch (err) {
      console.error(err);
      return;
    }
    if (entry.removed || version !== entry.version) return;

    const texture = new CanvasTexture(canvas);
    // Les couleurs d'une image sont encodées en sRGB. Il faut le dire à
    // three.js, sinon elles apparaissent délavées.
    texture.colorSpace = SRGBColorSpace;
    // Filtrage anisotrope : le texte reste net même vu un peu de biais.
    texture.anisotropy = scene3d.maxAnisotropy;

    const material = entry.card.material;
    material.map?.dispose(); // libère l'ancienne texture côté GPU
    material.map = texture;
    material.needsUpdate = true; // passer de « pas de texture » à « une texture » recompile le shader
    setPanelSize(entry, canvas.width / canvas.height);
    scene3d.invalidate(); // la vue 3D ne redessine que sur demande
  }

  function disposeEntry(entry) {
    entry.removed = true;
    root.remove(entry.anchor);
    entry.card.geometry.dispose();
    entry.card.material.map?.dispose();
    entry.card.material.dispose();
    entry.frame.geometry.dispose();
    entry.frame.material.dispose();
    entry.pin.material.dispose(); // sa texture est partagée : on la garde
  }

  function render({ places, selectedId }) {
    const seen = new Set();
    selected = selectedId;
    places.forEach((place, index) => {
      seen.add(place.id);
      let entry = entries.get(place.id);
      if (!entry) {
        entry = createEntry(place);
        entries.set(place.id, entry);
      }
      const number = index + 1;
      const old = entry.place;
      // Le lieu sélectionné (cliqué) dévoile sa traduction japonaise (les notes).
      const revealed = place.id === selectedId;
      if (old !== place || entry.number !== number || entry.revealed !== revealed) {
        // On ne redessine la carte que si ce qu'elle affiche a changé. La
        // position, elle, ne la touche pas.
        const changed = !old || old.title !== place.title || old.image !== place.image ||
          entry.number !== number || entry.revealed !== revealed ||
          (revealed && (old.street !== place.street || old.notes !== place.notes));
        if (entry.number !== number) {
          entry.pin.material.map = pinTexture(number);
          entry.pin.material.needsUpdate = true;
        }
        entry.place = place;
        entry.number = number;
        entry.revealed = revealed;
        if (!old || old.lng !== place.lng || old.lat !== place.lat) plant(entry);
        if (changed) updateCard(entry, place, number, revealed);
      }
      entry.frame.material.color.setHex(revealed ? COLORS.selected : COLORS.frame);
      entry.anchor.visible = isOnBoard(place);
    });

    for (const [id, entry] of entries) {
      if (!seen.has(id)) {
        disposeEntry(entry);
        entries.delete(id);
      }
    }
    scene3d.invalidate();
  }

  /** Pose le pied du mât : au sol, ou sur le toit de l'immeuble. */
  function plant(entry) {
    const { x, z } = toLocal(entry.place.lng, entry.place.lat);
    entry.anchor.position.set(x, heightAt(x, z), z);
  }

  /** Change le filtre « ce lieu est-il sur le plateau ? » (nouveau quartier affiché). */
  function setBoardFilter(fn) {
    isOnBoard = fn;
    for (const entry of entries.values()) entry.anchor.visible = isOnBoard(entry.place);
    scene3d.invalidate();
  }

  /** Change la fonction (x, z) → hauteur du toit (nouveau quartier affiché). */
  function setHeights(fn) {
    heightAt = fn;
    for (const entry of entries.values()) plant(entry);
    scene3d.invalidate();
  }

  /** Rectangle { left, right, top, bottom } où ne rien afficher : la barre d'outils. */
  function setToolbar(rect) {
    toolbar = rect;
    scene3d.invalidate();
  }

  /** Lecture du parcours : le panneau sélectionné se lève pour laisser voir le pion. */
  function setPawn(on) {
    withPawn = on;
    scene3d.invalidate();
  }

  // --- Ranger les panneaux à l'écran -------------------------------------------------

  const cameraUp = new Vector3();
  const cameraRight = new Vector3();
  const point = new Vector3();
  let lastFrame = 0;

  scene3d.onFrame(() => {
    const now = performance.now();
    // Le rendu est à la demande : après une pause, on ne rattrape pas le temps perdu.
    const elapsed = Math.min(50, now - lastFrame);
    lastFrame = now;
    layout();
    const settled = animate(1 - Math.exp(-elapsed / 80));
    if (!settled) scene3d.invalidate(); // encore en mouvement : on redemande une image
  });

  function layout() {
    const width = domElement.clientWidth, height = domElement.clientHeight;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    const cardWidth = Math.min(CARD, Math.max(CARD * 0.8, width * 0.11));
    rects = toolbar ? [toolbar] : [];

    // 1. Où est chaque lieu à l'écran, et à quelle profondeur ?
    const visible = [];
    for (const entry of entries.values()) {
      if (!entry.anchor.visible) continue;
      point.copy(entry.anchor.position).applyMatrix4(camera.matrixWorldInverse);
      entry.depth = -point.z;
      if (entry.depth < 1) continue; // derrière la caméra
      point.applyMatrix4(camera.projectionMatrix);
      entry.sx = ((point.x + 1) / 2) * width;
      entry.sy = ((1 - point.y) / 2) * height;
      // Combien de mètres représente un pixel, à cette profondeur ?
      entry.perPixel = (2 * entry.depth * tan) / height;
      // 2 : lieu sélectionné ; 1 : lieu survolé. Ces deux-là s'affichent toujours.
      entry.first = entry.place.id === selected ? 2 : entry.place.id === hovered ? 1 : 0;
      const wanted = entry.first === 2 ? CARD_SELECTED
        : entry.first === 1 ? cardWidth
          : cardWidth * Math.min(1, SHRINK_FROM / entry.depth);
      entry.pixels = Math.min(wanted, TALLEST * height * entry.aspect); // largeur à l'écran
      visible.push(entry);
    }

    // 2. On les range un par un : le lieu sélectionné, puis du plus proche au plus lointain.
    visible.sort((a, b) => b.first - a.first || a.depth - b.depth);
    for (const entry of visible) {
      const w = entry.pixels, h = w / entry.aspect;
      let lift = null;
      if (entry.first || w >= CARD_READABLE) {
        // Une carte déjà ouverte tolère un petit contact, une carte fermée
        // exige un peu plus de place : sinon elle clignoterait à la limite.
        const margin = entry.open > 0.5 ? -GAP : GAP;
        if (entry.first) {
          // Ces deux cartes s'affichent toujours. Si la barre d'outils gêne, on
          // raccourcit le mât ; s'il n'y a vraiment pas la place au-dessus du
          // lieu, la carte passe en dessous (mât négatif).
          const room = entry.sy - h - scene3d.getTopInset() - 8;
          const below = entry.targetLift < 0; // déjà en dessous : on n'en remonte pas pour un pixel
          lift = room >= (below ? 30 : 8) ? Math.min(withPawn && entry.first === 2 ? POLE_PAWN : POLE, room) : -h - 10;
        } else {
          lift = findRoom(entry, w, h, margin, POLE_STEPS);
        }
      }
      entry.targetOpen = lift === null ? 0 : 1;
      if (lift === null) lift = findRoom(entry, PIN_SIZE, PIN_SIZE, 0, 3, 8, 16) ?? 8;
      entry.targetLift = lift;
      const [bw, bh] = entry.targetOpen ? [w, h] : [PIN_SIZE, PIN_SIZE];
      // Près du bord de l'écran, la carte sélectionnée se décale sur son mât pour rester entière.
      const slack = w / 2 - 14; // le mât reste sous la carte
      const wish = Math.max(EDGE - (entry.sx - w / 2), 0) - Math.max(entry.sx + w / 2 - (width - EDGE), 0);
      entry.shift = entry.first === 2 ? Math.max(-slack, Math.min(slack, wish)) : 0;
      const middle = entry.sx + entry.shift;
      rects.push({ left: middle - bw / 2, right: middle + bw / 2, top: entry.sy - lift - bh, bottom: entry.sy - lift });
    }

    // 3. Ordre de dessin : les plus proches par-dessus, le lieu sélectionné tout en haut
    visible.forEach((entry, i) => {
      const order = 40 + (visible.length - i) * 3;
      entry.pole.renderOrder = order;
      entry.frame.renderOrder = order + 1;
      entry.card.renderOrder = order + 2;
      entry.pin.renderOrder = order + 2;
    });
  }

  /** De combien relever ce rectangle pour qu'il ne touche aucun de ceux déjà posés ? null : pas de place. */
  function findRoom(entry, w, h, margin, steps, pole = POLE, step = POLE_STEP) {
    for (let k = 0; k <= steps; k++) {
      const lift = pole + k * step;
      const left = entry.sx - w / 2 - margin, right = entry.sx + w / 2 + margin;
      const bottom = entry.sy - lift + margin, top = entry.sy - lift - h - margin;
      if (!rects.some((r) => left < r.right && right > r.left && top < r.bottom && bottom > r.top)) return lift;
    }
    return null;
  }

  /** Fait un pas (de 0 à 1) vers la position visée. Renvoie true quand tout est en place. */
  function animate(step) {
    let settled = true;
    cameraUp.setFromMatrixColumn(camera.matrixWorld, 1);    // le haut de l'écran
    cameraRight.setFromMatrixColumn(camera.matrixWorld, 0); // sa droite
    for (const entry of entries.values()) {
      if (!entry.anchor.visible || !(entry.depth >= 1)) continue;
      for (const [value, target, tolerance] of [['open', 'targetOpen', 0.01], ['lift', 'targetLift', 0.5]]) {
        const gap = entry[target] - entry[value];
        if (Math.abs(gap) < tolerance) entry[value] = entry[target];
        else {
          entry[value] += gap * step;
          settled = false;
        }
      }
      const { board, pin, pole, perPixel, open } = entry;
      const lift = entry.lift * perPixel;
      // Le panneau prend l'orientation de la caméra : il est toujours vu de
      // face, comme une carte à jouer que l'on tendrait vers le joueur.
      board.quaternion.copy(camera.quaternion);
      board.position.copy(cameraUp).multiplyScalar(lift).addScaledVector(cameraRight, entry.shift * perPixel);
      board.scale.setScalar(Math.max(1e-4, entry.pixels * perPixel * open));
      board.visible = open > 0.02;
      pin.quaternion.copy(camera.quaternion);
      pin.position.copy(cameraUp).multiplyScalar(lift + (PIN_SIZE / 2) * perPixel);
      pin.scale.setScalar(PIN_SIZE * perPixel * (1 - open));
      pin.visible = open < 0.98;
      pole.quaternion.setFromUnitVectors(Y, cameraUp);
      pole.scale.y = lift;
    }
    return settled;
  }

  // --- Clic sur un panneau → sélection du lieu ------------------------------
  //
  // Le « raycasting » : on lance un rayon depuis la caméra, à travers le pixel
  // cliqué, et on regarde quels objets il traverse.

  const raycaster = new Raycaster();
  const pointer = new Vector2();

  function placeAt(event) {
    const rect = domElement.getBoundingClientRect();
    // Coordonnées « normalisées » de -1 à +1, attendues par setFromCamera
    pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, camera);
    const targets = [...entries.values()].filter((e) => e.anchor.visible)
      .flatMap((e) => (e.targetOpen ? [e.card, e.frame] : [e.pin]));
    const hits = raycaster.intersectObjects(targets, false);
    // Les panneaux sont dessinés par ordre (renderOrder), pas par profondeur :
    // celui qu'on a cliqué est celui qui est dessiné en dernier.
    hits.sort((a, b) => b.object.renderOrder - a.object.renderOrder);
    const hit = hits[0]?.object.userData.placeId ?? null;
    return hit === null && event.pointerType === 'touch' ? pinNear(event.clientX - rect.left, event.clientY - rect.top) : hit;
  }

  /** La pastille la plus proche du doigt, à moins de FINGER pixels. */
  function pinNear(x, y) {
    let best = null;
    for (const entry of entries.values()) {
      if (!entry.anchor.visible || entry.targetOpen || !(entry.depth >= 1)) continue;
      const d = Math.hypot(entry.sx - x, entry.sy - entry.targetLift - PIN_SIZE / 2 - y);
      if (d < FINGER && (!best || d < best.d)) best = { d, id: entry.place.id };
    }
    return best?.id ?? null;
  }

  // On distingue un clic d'un glisser, qui sert à déplacer la vue : le
  // pointeur doit avoir peu bougé entre l'appui et le relâchement. Et avec
  // deux doigts, on zoome ou on pivote : ce n'est jamais un clic.
  let down = null;
  const pressed = new Set(); // doigts posés sur le plateau
  domElement.addEventListener('pointerdown', (e) => {
    if (e.isPrimary) pressed.clear(); // premier doigt d'un nouveau geste
    pressed.add(e.pointerId);
    down = pressed.size === 1 ? { x: e.clientX, y: e.clientY } : null;
  });
  domElement.addEventListener('pointercancel', (e) => {
    pressed.delete(e.pointerId);
    down = null;
  });
  domElement.addEventListener('pointerup', (e) => {
    pressed.delete(e.pointerId);
    const slop = e.pointerType === 'touch' ? SLOP.touch : SLOP.mouse;
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > slop) return;
    down = null;
    // id vaut null pour un clic dans le vide : on désélectionne, comme sur la carte 2D.
    handlers.onPlaceClick(placeAt(e), e);
  });
  // Au survol d'un panneau : curseur « main », et une pastille s'ouvre pour
  // montrer sa carte (seulement si aucun bouton n'est enfoncé).
  domElement.addEventListener('pointermove', (e) => {
    if (e.buttons !== 0 || e.pointerType === 'touch') return;
    const id = placeAt(e);
    domElement.style.cursor = id ? 'pointer' : '';
    if (id !== hovered) {
      hovered = id;
      scene3d.invalidate();
    }
  });

  return { render, setBoardFilter, setHeights, setToolbar, setPawn, getRects: () => rects };
}

// --- Pastilles numérotées -----------------------------------------------------------

const pins = new Map(); // numéro → texture, partagée par tous les plateaux

function pinTexture(number) {
  let texture = pins.get(number);
  if (texture) return texture;
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const disc = (r, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, r, 0, Math.PI * 2);
    ctx.fill();
  };
  disc(46, '#ffffff');
  disc(39, '#04773b');
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${number < 10 ? 50 : number < 100 ? 42 : 32}px system-ui, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(number), size / 2, size / 2 + 3);
  texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  pins.set(number, texture);
  return texture;
}
