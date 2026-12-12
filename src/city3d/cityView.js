// Vue « plateau » : un quartier présenté comme une tuile de jeu de plateau,
// avec la barre d'outils (choix du quartier…), le chargement des données, la
// scène et les panneaux des lieux.
//
// Les lieux sont affichés par panels.js à partir du store, comme sur la carte
// 2D (renderPlaces).
//
// Contrairement aux lieux, les bâtiments ne passent pas par le store : ce sont
// des données de fond, comme les tuiles de la carte 2D, que MapLibre télécharge
// aussi de son côté. Ils ne font pas partie de votre palais et ne seront pas
// exportés.

import { Vector3 } from 'three';
import { loadQuarters, findQuarterAt, fillQuarterSelect, arrLabel } from './quarters.js';
import { loadQuarterBuildings } from './buildingsLoader.js';
import { loadContext } from './contextLoader.js';
import { buildBoard } from './board.js';
import { buildGround } from './ground.js';
import { buildStructures } from './structures.js';
import { buildCityGeometry } from './wireframe.js';
import { createScene3D } from './scene3d.js';
import { createPanelLayer } from './panels.js';
import { buildPlaceHighlights } from './placeBuildings.js';
import { createTraining } from './training.js';
import {
  BufferGeometry, DoubleSide, Group, Line, LineBasicMaterial, Mesh, MeshBasicMaterial, RingGeometry,
} from 'three';
import { ORIGIN, toLocal, toLngLat } from './projection.js';
import { pointInRing } from '../utils/geo.js';

const fmt = (n) => n.toLocaleString('fr-FR');

// Point de vue d'une étape du parcours : en retrait et en hauteur, dans
// l'axe d'arrivée depuis l'étape précédente, comme penché sur la table.
const ROUTE_DISTANCE = 260; // m en arrière du lieu
const ROUTE_HEIGHT = 260;   // m au-dessus du plateau

const HELP = {
  view: 'Glisser : se déplacer · Clic droit ou Ctrl + glisser : pivoter · Molette : zoom',
  add: 'Cliquez sur le plateau pour y poser le lieu · Échap : annuler',
};

/**
 * @param {HTMLElement} root
 * @param {{
 *   onPlaceClick: (id: string | null) => void,
 *   onBoardAdd: (lngLat: { lng: number, lat: number }) => void,
 *   onTrainingChange: (active: boolean) => void,
 * }} handlers
 */
export async function createCityView(root, handlers) {
  const select = root.querySelector('#quarter-select');
  const hiddenLinesBox = root.querySelector('#hidden-lines');
  const status = root.querySelector('#status3d');
  const retryBtn = root.querySelector('#retry3d');
  const help = root.querySelector('#help3d');
  const highQualityBox = root.querySelector('#high-quality');

  const scene3d = createScene3D(root.querySelector('#scene3d'));

  // Qualité : haute par défaut sur téléphone et tablette (écran tactile), où
  // le plateau est fluide ; normale sur ordinateur. Le choix fait avec la case
  // « Haute qualité » est retenu dans le navigateur.
  const QUALITY_KEY = 'palais-quality';
  const savedQuality = localStorage.getItem(QUALITY_KEY);
  const touchScreen = matchMedia('(pointer: coarse)').matches;
  highQualityBox.checked = savedQuality ? savedQuality === 'high' : touchScreen;
  scene3d.setQuality(highQualityBox.checked ? 'high' : 'normal');
  highQualityBox.addEventListener('change', () => {
    const name = highQualityBox.checked ? 'high' : 'normal';
    localStorage.setItem(QUALITY_KEY, name);
    scene3d.setQuality(name);
  });
  let addMode = false;
  let currentQuarter = null; // quartier affiché (ou en cours de chargement)

  const panels = createPanelLayer(scene3d, {
    onPlaceClick(id, event) {
      if (training.isActive()) {
        // Entraînement : un clic sur le plateau est votre réponse.
        if (training.isGuessing()) answer(event);
        return;
      }
      if (!addMode) {
        handlers.onPlaceClick(id);
        return;
      }
      // Mode ajout : on pose le lieu là où l'on a cliqué, s'il est sur le plateau.
      const point = scene3d.pickGround(event);
      if (!point || !currentQuarter) return;
      const { lng, lat } = toLngLat(point.x, point.z);
      if (pointInRing([lng, lat], currentQuarter.ring)) handlers.onBoardAdd({ lng, lat });
    },
  });

  // --- Bâtiments des lieux ------------------------------------------------------------
  //
  // On les recalcule quand un lieu est ajouté, déplacé ou supprimé, ou quand
  // on change de quartier. Pas à chaque frappe dans un titre : la « clé »
  // ne contient que les positions.
  let shownBuildings = null; // bâtiments du quartier affiché
  let places = [];
  let highlightKey = null;
  let placesHidden = false; // plateau vide (entraînement « liste de mots »)
  /** Le lieu est-il visible sur le plateau ? (pendant l'entraînement : seulement s'il est dévoilé) */
  function isShown(place) {
    if (placesHidden) return false;
    if (!currentQuarter || !pointInRing([place.lng, place.lat], currentQuarter.ring)) return false;
    return !training.isActive() || training.revealedIds().has(place.id);
  }

  function refreshHighlights() {
    if (!shownBuildings || !currentQuarter) return;
    const onBoard = places.filter(isShown);
    const key = `${currentQuarter.code}|${onBoard.map((p) => `${p.id}:${p.lng}:${p.lat}`).join(',')}`;
    if (key === highlightKey) return;
    highlightKey = key;
    scene3d.setHighlights(buildPlaceHighlights(onBoard, shownBuildings));
  }

  function renderPlaces(state) {
    panels.render(state);
    places = state.places;
    refreshHighlights();
  }

  // --- Entraînement --------------------------------------------------------------

  const trainBtn = root.querySelector('#train-btn');
  const training = createTraining(root.querySelector('#training'), {
    onReveal(item) {
      // Le vrai lieu réapparaît, sélectionné : son panneau montre la traduction.
      updateBoard();
      handlers.onPlaceClick(item.place.id);
      scene3d.setLayer('training', trainingMarks(item));
    },
    onNext() {
      scene3d.setLayer('training', null);
      handlers.onPlaceClick(null);
      updateBoard();
    },
    onExit() {
      scene3d.setLayer('training', null);
      scene3d.domElement.style.cursor = '';
      handlers.onPlaceClick(null);
      updateBoard();
      handlers.onTrainingChange(false);
    },
  });

  /** Le plateau suit l'entraînement : lieux visibles et bâtiments colorés. */
  function updateBoard() {
    panels.setBoardFilter(isShown);
    highlightKey = null;
    refreshHighlights();
  }

  trainBtn.addEventListener('click', () => {
    if (training.isActive() || placesHidden) return;
    if (!currentQuarter || !shownBuildings) return;
    const inQuarter = places.filter((p) => pointInRing([p.lng, p.lat], currentQuarter.ring));
    if (inQuarter.length === 0) {
      setStatus(`Aucun lieu posé dans ${currentQuarter.name} : posez-en d'abord, puis entraînez-vous.`);
      return;
    }
    setAddMode(false);
    handlers.onTrainingChange(true);
    handlers.onPlaceClick(null);
    training.prepare(inQuarter, currentQuarter.name);
    updateBoard();
    scene3d.domElement.style.cursor = 'crosshair';
    scene3d.frameBoard(); // vue d'ensemble : on cherche sur tout le plateau
  });

  /** Votre clic pendant l'entraînement : où est-il, et à quelle distance du vrai lieu ? */
  function answer(event) {
    const point = scene3d.pickGround(event);
    if (!point) return;
    const { lng, lat } = toLngLat(point.x, point.z);
    if (!pointInRing([lng, lat], currentQuarter.ring)) return; // clic hors du plateau
    const truth = toLocal(training.current().place.lng, training.current().place.lat);
    training.guess(point, Math.hypot(point.x - truth.x, point.z - truth.z));
  }

  /** Repères : anneau vert au vrai lieu, anneau bleu à votre clic, trait entre les deux. */
  function trainingMarks(item) {
    const group = new Group();
    const truth = toLocal(item.place.lng, item.place.lat);
    const ring = (x, z, color) => {
      const mesh = new Mesh(
        new RingGeometry(18, 30, 48).rotateX(-Math.PI / 2).translate(x, 1, z),
        // depthTest: false : visibles même derrière un immeuble
        new MeshBasicMaterial({ color, side: DoubleSide, depthTest: false }),
      );
      mesh.renderOrder = 20;
      return mesh;
    };
    group.add(ring(truth.x, truth.z, 0x069e2d));
    if (item.guess) {
      group.add(ring(item.guess.x, item.guess.z, 0x2f6fde));
      const line = new Line(
        new BufferGeometry().setFromPoints([new Vector3(item.guess.x, 1, item.guess.z), new Vector3(truth.x, 1, truth.z)]),
        new LineBasicMaterial({ color: 0x2f6fde, depthTest: false }),
      );
      line.renderOrder = 20;
      group.add(line);
    }
    return group;
  }

  const quarters = await loadQuarters();
  fillQuarterSelect(select, quarters);
  /** Données déjà téléchargées { buildings, context }, par code de quartier (en mémoire seulement). */
  const cache = new Map();
  let controller = null;     // pour annuler un chargement en cours
  let lastCenterCode = null; // quartier qui était au centre de la carte 2D
  let focusToken = 0;        // pour ignorer un déplacement de caméra devenu obsolète

  select.addEventListener('change', () => showQuarter(Number(select.value)));
  hiddenLinesBox.addEventListener('change', () => scene3d.setHiddenLines(hiddenLinesBox.checked));
  retryBtn.addEventListener('click', () => showQuarter(currentQuarter?.code));

  function setStatus(text, isError = false) {
    status.textContent = text;
    status.classList.toggle('is-error', isError);
    retryBtn.hidden = !isError;
  }

  function setAddMode(on) {
    addMode = on;
    scene3d.domElement.style.cursor = on ? 'crosshair' : '';
    help.textContent = on ? HELP.add : HELP.view;
    help.classList.toggle('is-flash', on);
  }

  // --- Quartiers ---------------------------------------------------------------

  /**
   * Charge et affiche un quartier. La promesse renvoyée vaut true si
   * l'affichage a réussi. On la garde dans currentLoad, pour que focusPlace
   * puisse attendre la fin d'un chargement déjà lancé.
   */
  let currentLoad = null;
  function showQuarter(code) {
    currentLoad = loadAndShowQuarter(code);
    return currentLoad;
  }

  async function loadAndShowQuarter(code) {
    const quarter = quarters.find((q) => q.code === code);
    if (!quarter) return false;
    training.stop(); // changer de quartier termine l'entraînement
    currentQuarter = quarter;
    select.value = String(code);

    // Si l'utilisateur change de quartier pendant un chargement, on annule
    // l'ancien avec un AbortController. Sinon sa réponse, arrivée plus tard,
    // écraserait l'affichage du nouveau quartier.
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;

    try {
      let data = cache.get(code);
      if (!data) {
        setStatus(`Chargement de ${quarter.name}…`);
        // Bâtiments et sol sont demandés en même temps.
        const [buildings, context] = await Promise.all([
          loadQuarterBuildings(quarter, {
            signal,
            onProgress: (n, total) => setStatus(`Chargement de ${quarter.name}… ${fmt(n)} / ${fmt(total)}`),
          }),
          loadContext(quarter.bbox, { signal }),
        ]);
        data = { buildings, context };
        cache.set(code, data);
      }
      if (signal.aborted) return false;
      const { buildings, context } = data;

      // « Ce point (en mètres) est-il dans le quartier ? » : sert à découper le
      // sol, les arbres, les noms de rues et les quais au bord du plateau.
      const inside = (x, z) => {
        const { lng, lat } = toLngLat(x, z);
        return pointInRing([lng, lat], quarter.ring);
      };
      const outline = quarter.ring.map(([lng, lat]) => toLocal(lng, lat));
      const board = buildBoard(outline);
      const structures = buildStructures(context, buildings, inside);
      const ground = buildGround(context, inside);
      ground.group.add(structures.quays);
      scene3d.setCity([...buildCityGeometry(buildings), structures.tile], board, ground);
      panels.setBoardFilter(isShown);
      shownBuildings = buildings;
      refreshHighlights();
      setStatus(`${quarter.name} (${arrLabel(quarter.arrondissement)}) · ${fmt(buildings.length)} bâtiments`);
      return true;
    } catch (err) {
      if (err.name === 'AbortError') return false; // annulation volontaire, pas une erreur
      console.error(err);
      setStatus(`Échec du chargement de ${quarter.name}. Vérifiez votre connexion.`, true);
      return false;
    }
  }

  // --- Aller voir un lieu -------------------------------------------------------

  /**
   * Amène la caméra sur un lieu. S'il se trouve dans un autre quartier que
   * celui qui est affiché, on ouvre d'abord le plateau de ce quartier.
   *
   * @param {{ lng: number, lat: number }} place
   * @param {{ route?: boolean, from?: { lng: number, lat: number } | null }} options
   *   route : point de vue « parcours », orienté depuis `from` (l'étape précédente)
   */
  async function focusPlace(place, { route = false, from = null } = {}) {
    const token = ++focusToken;
    const quarter = findQuarterAt(quarters, place.lng, place.lat);
    if (quarter && quarter.code !== currentQuarter?.code) {
      const ok = await showQuarter(quarter.code);
      // Échec, autre quartier choisi entre-temps, ou nouvelle demande plus récente
      if (!ok || currentQuarter?.code !== quarter.code || token !== focusToken) return;
    } else if (currentLoad) {
      // Le quartier est peut-être encore en chargement. Sa fin recadrerait la
      // caméra et annulerait notre vol : on attend donc qu'il soit terminé.
      await currentLoad;
      if (token !== focusToken) return;
    }

    const { x, z } = toLocal(place.lng, place.lat);
    if (!route) {
      scene3d.focusOn(x, z);
      return;
    }

    // Direction d'arrivée (vecteur unitaire) depuis l'étape précédente.
    // Pour la première étape, on arrive par défaut depuis le sud (direction -z = nord).
    let dx = 0;
    let dz = -1;
    if (from) {
      const p = toLocal(from.lng, from.lat);
      const length = Math.hypot(x - p.x, z - p.z);
      if (length > 1) {
        dx = (x - p.x) / length;
        dz = (z - p.z) / length;
      }
    }
    scene3d.flyTo(
      new Vector3(x, 0, z),
      new Vector3(x - dx * ROUTE_DISTANCE, ROUTE_HEIGHT, z - dz * ROUTE_DISTANCE),
    );
  }

  // --- Affichage de la vue ----------------------------------------------------

  /**
   * Affiche la vue.
   * - `code` donné (quartier cliqué sur la carte) : on ouvre ce plateau ;
   * - sinon, le quartier au centre de la carte 2D, mais seulement si la carte
   *   a changé de quartier depuis la dernière fois : un quartier choisi à la
   *   main dans la liste n'est pas remplacé.
   */
  function show(mapCenter, code = null) {
    if (code !== null) {
      if (code !== currentQuarter?.code) showQuarter(code);
      else scene3d.frameBoard(); // même plateau : on recadre la vue d'ensemble
    } else {
      const atCenter = findQuarterAt(quarters, mapCenter.lng, mapCenter.lat);
      if (atCenter && atCenter.code !== lastCenterCode) {
        lastCenterCode = atCenter.code;
        showQuarter(atCenter.code);
      } else if (currentQuarter === null) {
        // Carte centrée hors de Paris : on part de Notre-Dame.
        const fallback = findQuarterAt(quarters, ORIGIN.lng, ORIGIN.lat) ?? quarters[0];
        showQuarter(fallback.code);
      }
    }
    scene3d.start();
  }

  function hide() {
    training.stop();
    setAddMode(false);
    scene3d.stop();
  }

  return {
    show,
    hide,
    focusPlace,
    setAddMode,
    stopTraining: () => training.stop(),
    /** Plateau vide : masque tous les lieux (panneaux et bâtiments colorés). */
    setPlacesHidden(hidden) {
      placesHidden = hidden;
      if (hidden) training.stop();
      updateBoard();
    },
    isTraining: () => training.isActive(),
    renderPlaces,
  };
}
