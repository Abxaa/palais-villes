// Les lieux du palais dans la scène 3D : un mât planté au sol, surmonté d'un
// panneau qui montre l'image et le titre.
//
// Cette couche suit le même principe que les marqueurs de la carte 2D :
// render(state) compare avec ce qui est déjà affiché (diff), puis crée, met à
// jour ou supprime les panneaux. Les deux vues lisent le même store : elles
// montrent donc toujours les mêmes lieux.
//
// Structure d'un lieu dans la scène :
//
//   anchor (Group)        posé au sol, à la position du lieu
//   ├─ pole (Line)        mât vertical, de longueur 1, étiré en hauteur
//   └─ board (Group)      tourné vers la caméra, mis à l'échelle
//      ├─ frame (Mesh)    cadre, un peu plus grand et légèrement en retrait
//      └─ card (Mesh)     la carte (texture issue de placeCard.js)

import {
  BufferGeometry, CanvasTexture, Group, Line, LineBasicMaterial, Mesh,
  MeshBasicMaterial, PlaneGeometry, Raycaster, SRGBColorSpace, Vector2, Vector3,
} from 'three';
import { toLocal } from './projection.js';
import { drawPlaceCard } from './placeCard.js';

const PANEL_HEIGHT = 6;  // m, hauteur réelle du panneau
const BASE_HEIGHT = 4;   // m, hauteur du bas du panneau au-dessus du sol
const FRAME = 0.25;      // m, épaisseur du cadre
// Mise à l'échelle selon la distance : en dessous de REFERENCE_DISTANCE, le
// panneau garde sa taille réelle. Au-delà, il grandit proportionnellement et
// garde donc à peu près la même taille à l'écran. Il s'élève aussi au-dessus
// des toits. MAX_SCALE évite des panneaux démesurés : sur le plateau, ils
// restent des « pions », à l'échelle du quartier.
const REFERENCE_DISTANCE = 50;
const MAX_SCALE = 14;

const COLORS = { frame: 0x2b2f36, selected: 0xb4532a, pole: 0xb4532a };

// Le mât est le même segment (0,0,0) → (0,1,0) pour tous les lieux :
// une seule géométrie partagée, étirée par scale.y.
const poleGeometry = new BufferGeometry().setFromPoints([new Vector3(0, 0, 0), new Vector3(0, 1, 0)]);
const poleMaterial = new LineBasicMaterial({ color: COLORS.pole, fog: false });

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

  function createEntry(place) {
    const anchor = new Group();
    const pole = new Line(poleGeometry, poleMaterial);
    const board = new Group();

    // fog: false, pour que les panneaux lointains restent lisibles malgré le brouillard.
    const card = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ color: 0xffffff, fog: false }));
    const frame = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ color: COLORS.frame, fog: false }));
    frame.position.z = -0.1; // juste derrière la carte
    // userData : un espace libre de three.js pour nos propres informations. On
    // y range l'id du lieu, pour le retrouver quand on clique sur le panneau.
    card.userData.placeId = place.id;
    frame.userData.placeId = place.id;

    board.add(frame, card);
    anchor.add(pole, board);
    root.add(anchor);

    const entry = { anchor, pole, board, card, frame, place: null, number: 0, revealed: false, version: 0, removed: false };
    setPanelSize(entry, 16 / 9); // provisoire, en attendant la carte
    return entry;
  }

  /** Taille du panneau selon les proportions de la carte (largeur / hauteur). */
  function setPanelSize(entry, aspect) {
    const h = PANEL_HEIGHT;
    const w = h * aspect;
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

  /**
   * Le panneau sélectionné est dessiné par-dessus tout le reste. Ainsi, l'étape
   * en cours du parcours reste visible même cachée derrière un immeuble.
   *  - depthTest: false : on ignore la profondeur, rien ne peut le masquer ;
   *  - renderOrder : il est dessiné après la ville. Le cadre passe avant la
   *    carte (10 puis 11), sinon il la recouvrirait.
   */
  function setSelected(entry, selected) {
    entry.frame.material.color.setHex(selected ? COLORS.selected : COLORS.frame);
    entry.frame.material.depthTest = !selected;
    entry.card.material.depthTest = !selected;
    entry.frame.renderOrder = selected ? 10 : 0;
    entry.card.renderOrder = selected ? 11 : 0;
  }

  function disposeEntry(entry) {
    entry.removed = true;
    root.remove(entry.anchor);
    entry.card.geometry.dispose();
    entry.card.material.map?.dispose();
    entry.card.material.dispose();
    entry.frame.geometry.dispose();
    entry.frame.material.dispose();
  }

  function render({ places, selectedId }) {
    const seen = new Set();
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
        const { x, z } = toLocal(place.lng, place.lat);
        entry.anchor.position.set(x, 0, z);
        // On ne redessine la carte que si ce qu'elle affiche a changé. La
        // position, elle, ne la touche pas.
        const changed = !old || old.title !== place.title || old.street !== place.street ||
          old.image !== place.image || entry.number !== number ||
          (revealed !== entry.revealed && place.notes.trim() !== '') ||
          (revealed && old.notes !== place.notes);
        entry.place = place;
        entry.number = number;
        entry.revealed = revealed;
        if (changed) updateCard(entry, place, number, revealed);
      }
      setSelected(entry, place.id === selectedId);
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

  /** Change le filtre « ce lieu est-il sur le plateau ? » (nouveau quartier affiché). */
  function setBoardFilter(fn) {
    isOnBoard = fn;
    for (const entry of entries.values()) entry.anchor.visible = isOnBoard(entry.place);
    scene3d.invalidate();
  }

  // À chaque image : orienter les panneaux vers la caméra et ajuster leur taille.
  scene3d.onFrame(() => {
    for (const { anchor, pole, board } of entries.values()) {
      const distance = camera.position.distanceTo(anchor.position);
      const s = Math.min(MAX_SCALE, Math.max(1, distance / REFERENCE_DISTANCE));

      // Le panneau prend l'orientation de la caméra : il est toujours vu de
      // face, comme une carte à jouer que l'on tendrait vers le joueur. Vu d'en
      // haut, un panneau resté vertical serait écrasé et illisible.
      board.quaternion.copy(camera.quaternion);
      board.scale.setScalar(s);
      board.position.y = BASE_HEIGHT * s;
      pole.scale.y = BASE_HEIGHT * s;
    }
  });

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
    const targets = [...entries.values()].filter((e) => e.anchor.visible).flatMap((e) => [e.card, e.frame]);
    return raycaster.intersectObjects(targets, false)[0]?.object.userData.placeId ?? null;
  }

  // On distingue un clic d'un glisser, qui sert à déplacer la vue : le
  // pointeur doit avoir peu bougé entre l'appui et le relâchement.
  let down = null;
  domElement.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY };
  });
  domElement.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
    // id vaut null pour un clic dans le vide : on désélectionne, comme sur la carte 2D.
    handlers.onPlaceClick(placeAt(e), e);
  });
  // Curseur « main » au survol d'un panneau (seulement si aucun bouton n'est enfoncé)
  domElement.addEventListener('pointermove', (e) => {
    if (e.buttons !== 0) return;
    domElement.style.cursor = placeAt(e) ? 'pointer' : '';
  });

  return { render, setBoardFilter };
}
