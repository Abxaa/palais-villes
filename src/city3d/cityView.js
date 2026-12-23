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
import { buildCityGeometry, createTile, finishTile, tileKey } from './wireframe.js';
import { buildTrees } from './trees.js';
import { addModels, chooseModels } from './monuments/index.js';
import { createScene3D } from './scene3d.js';
import { createPanelLayer } from './panels.js';
import { createBuildingFinder, createInsideTest } from './lookup.js';
import { findPlaceBuildings, PLACE_PAINT } from './placeBuildings.js';
import { createLabelLayer } from './labels.js';
import { createStreets } from './streets.js';
import { createRoutePath } from './routePath.js';
import { createTraining } from './training.js';
import { createPlanner } from '../itinerary/planner.js';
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
  const wireframeBox = root.querySelector('#wireframe');
  const status = root.querySelector('#status3d');
  const retryBtn = root.querySelector('#retry3d');
  const help = root.querySelector('#help3d');
  const highQualityBox = root.querySelector('#high-quality');
  const namesBox = root.querySelector('#show-names');
  const routeBox = root.querySelector('#show-route');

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
  // Cases « Noms » et « Parcours » : cochées au départ, choix retenu.
  function rememberBox(box, key, apply) {
    box.checked = localStorage.getItem(key) !== 'off';
    box.addEventListener('change', () => {
      localStorage.setItem(key, box.checked ? 'on' : 'off');
      apply(box.checked);
    });
  }

  let addMode = false;
  let currentQuarter = null; // quartier affiché (ou en cours de chargement)

  const panels = createPanelLayer(scene3d, {
    onPlaceClick(id, event) {
      if (guide) {
        // Étapes d'un itinéraire : celui qui les affiche décide quoi faire du clic.
        if (guide.aiming) id = null; // on vise un endroit, même derrière une carte
        const point = id === null ? scene3d.pickSurface(event) : null;
        const onBoard = point && shown?.inside(point.x, point.z);
        guide.onTap?.(id, onBoard ? toLngLat(point.x, point.z) : null);
        return;
      }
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
      // Sur un toit, c'est dans cet immeuble, et non au sol derrière lui.
      const point = scene3d.pickSurface(event);
      if (!point || !currentQuarter) return;
      const { lng, lat } = toLngLat(point.x, point.z);
      if (pointInRing([lng, lat], currentQuarter.ring)) handlers.onBoardAdd({ lng, lat });
    },
  });

  const names = createLabelLayer(scene3d, panels.getRects);
  // Pendant « Où est… ? », tous les noms sont cachés : ils donneraient les réponses.
  let namesHidden = false;
  const applyNames = () => {
    names.setVisible(namesBox.checked && !namesHidden);
    scene3d.setStreetNames(!namesHidden);
  };
  rememberBox(namesBox, 'palais-names', applyNames);
  applyNames();

  // La barre d'outils recouvre le haut du plateau : ni les panneaux, ni les noms,
  // ni la vue d'ensemble ne doivent passer dessous. Sa taille change avec la fenêtre.
  const toolbar = root.querySelector('.toolbar3d');
  new ResizeObserver(() => {
    const { offsetLeft: left, offsetTop: top, offsetWidth: width, offsetHeight: height } = toolbar;
    panels.setToolbar({ left, right: left + width, top: 0, bottom: top + height });
    scene3d.setTopInset(top + height);
  }).observe(toolbar);

  // --- Les lieux sur le plateau : bâtiments colorés et parcours -----------------------
  //
  // On les recalcule quand un lieu est ajouté, déplacé, réordonné ou supprimé,
  // ou quand on change de quartier. Pas à chaque frappe dans un titre : les
  // « clés » ne contiennent que ce qui change le dessin.
  let shown = null;         // plateau affiché : { parts, inside, outline, buildingAt, roofAt, roads, known, streets, planner }
  let places = [];
  let highlightKey = null;
  let routeKey = null;
  let placesHidden = false; // plateau vide (entraînement « liste de mots »)
  let state = { places: [], selectedId: null }; // dernier état reçu du store
  let guide = null;         // étapes d'itinéraire affichées à la place de vos lieux (voir showSteps)

  const route = createRoutePath(scene3d);
  let routeStep = null;     // pendant la lecture du parcours : id du lieu de l'étape en cours
  rememberBox(routeBox, 'palais-route', () => refreshBoard());

  /** Le lieu est-il visible sur le plateau ? (pendant l'entraînement : seulement s'il est dévoilé) */
  function isShown(place) {
    if (guide) return !guide.shownIds || guide.shownIds.has(place.id);
    if (placesHidden) return false;
    if (!currentQuarter || !pointInRing([place.lng, place.lat], currentQuarter.ring)) return false;
    return !training.isActive() || training.revealedIds().has(place.id);
  }

  function refreshBoard() {
    if (!shown || !currentQuarter) return;
    // number : le rang du lieu dans le parcours entier, tous quartiers confondus
    const onBoard = (guide?.steps ?? places).map((place, i) => ({ ...place, number: i + 1 })).filter(isShown);

    const key = `${currentQuarter.code}|${guide?.selectedId}|${onBoard.map((p) => `${p.id}:${p.lng}:${p.lat}`).sort().join(',')}`;
    if (key !== highlightKey) {
      highlightKey = key;
      const { parts, rings } = findPlaceBuildings(onBoard, shown.buildingAt, shown.parts);
      // Une étape doit se reconnaître : on garde ses vraies couleurs, sauf à celle qu'on regarde.
      const painted = guide
        ? findPlaceBuildings(onBoard.filter((p) => p.id === guide.selectedId), shown.buildingAt, shown.parts).parts
        : parts;
      scene3d.repaint(painted, PLACE_PAINT);
      scene3d.setLayer('rings', rings);
    }

    // Le tracé donnerait les réponses de l'entraînement : on le cache alors.
    const withRoute = guide ? !guide.shownIds : routeBox.checked && !training.isActive() && !placesHidden;
    const newRouteKey = withRoute && `${currentQuarter.code}|${onBoard.map((p) => `${p.number}:${p.id}:${p.lng}:${p.lat}`).join(',')}`;
    if (newRouteKey !== routeKey) {
      routeKey = newRouteKey;
      route.show(withRoute ? onBoard : [], streetsOnBoard());
      route.play(routeStep);
    }
  }

  /** Étape en cours du parcours (id du lieu), ou null quand la lecture s'arrête. */
  function setRouteStep(id) {
    if (id === routeStep) return;
    routeStep = id;
    panels.setPawn(id !== null);
    route.play(id);
  }

  /** Le réseau des rues n'est construit que si l'on en a besoin. */
  const streetsOnBoard = () => (shown.streets ??= createStreets(shown.roads, shown.inside));

  function renderPlaces(next) {
    state = next;
    places = next.places;
    draw();
  }

  function draw() {
    panels.render(guide ? { places: guide.steps, selectedId: guide.selectedId } : state);
    refreshBoard();
  }

  // --- Étapes d'un itinéraire (entraînement « liste de mots ») -------------------------
  //
  // Elles s'affichent comme vos lieux : mêmes cartes, même tracé par les rues.
  // Pendant ce temps, vos lieux à vous sont masqués.

  /**
   * @param {{
   *   steps: Array<{ id: string, name: string, lng: number, lat: number }>,
   *   selectedId?: string | null,
   *   shownIds?: Set<string> | null,  // null : toutes les étapes, avec le tracé
   *   words?: Map<string, string>,    // mot à montrer sur la carte de l'étape sélectionnée
   *   aiming?: boolean,               // on attend un point du plateau : toucher une carte vise ce qui est derrière
   *   hideNames?: boolean,            // cache les noms des lieux et des rues
   *   onTap?: (id: string | null, lngLat: { lng: number, lat: number } | null) => void,
   * } | null} next  null : on revient à vos lieux
   */
  function showSteps(next) {
    if (next) {
      training.stop();
      setAddMode(false);
    }
    guide = next && {
      ...next,
      selectedId: next.selectedId ?? null,
      steps: next.steps.map((step) => ({
        id: step.id, lng: step.lng, lat: step.lat, title: step.name, notes: next.words?.get(step.id) ?? '',
        street: null, image: null, isStep: true,
      })),
    };
    select.disabled = guide !== null; // les étapes sont celles de ce quartier
    if (!guide?.selectedId) setRouteStep(null); // plus d'étape ouverte : le pion s'en va
    if (namesHidden !== Boolean(guide?.hideNames)) {
      namesHidden = !namesHidden;
      applyNames();
    }
    names.setMuted(new Set(guide?.steps.filter(isShown).map((step) => step.title.replace(/^Métro /, ''))));
    draw();
    panels.setBoardFilter(isShown);
  }

  /** Va voir une étape. walk : le pion y marche depuis la précédente. */
  function goToStep(id, { walk = false } = {}) {
    const i = guide?.steps.findIndex((step) => step.id === id) ?? -1;
    setRouteStep(walk && i > 0 ? id : null);
    if (i !== -1) focusPlace(guide.steps[i], { route: true, from: guide.steps[i - 1] ?? null });
  }

  /** Celui qui propose des étapes et les nomme, pour le quartier affiché. */
  function planner() {
    if (!shown) return null;
    shown.planner ??= createPlanner({ ...shown, toLocal, streets: streetsOnBoard() });
    return shown.planner;
  }

  /** Complète un itinéraire jusqu'à `count` étapes. Renvoie { name, lng, lat }, ou l'étape d'origine si elle existait. */
  function proposeSteps(count, steps = []) {
    const known = steps.map((step) => ({ ...toLocal(step.lng, step.lat), name: step.name }));
    return (planner()?.propose(count, known) ?? known).map(({ name, x, z }, i) => steps[i] ?? { name, ...toLngLat(x, z) });
  }

  function nameAt({ lng, lat }) {
    const { x, z } = toLocal(lng, lat);
    return planner()?.nameAt(x, z) ?? 'Étape';
  }

  // Pour « Où est… ? » (game/placeQuiz.js)
  const local = (place) => ({ name: place.name, ...toLocal(place.lng, place.lat) });
  const quiz = {
    placesToFind: (steps) => (planner()?.placesToFind(steps.map(local)) ?? [])
      .map(({ name, x, z }, i) => ({ id: `lieu-${i}`, name, ...toLngLat(x, z) })),
    distanceTo: (place, point) => planner().distanceTo(local(place), local(point)),
    tolerance: () => planner().tolerance,
    /** Montre le vrai lieu et votre réponse. null : efface ces repères. */
    mark: (item) => scene3d.setLayer('training', item && trainingMarks({ place: item.place, guess: item.guess && local(item.guess) })),
    /** Le vrai lieu est hors de l'écran : on y va, et on renvoie true. Sinon, la vue ne bouge pas. */
    bringIntoView(place) {
      const { x, z } = local(place);
      const away = !scene3d.isInView({ x, z, top: shown.roofAt(x, z) });
      if (away) focusPlace(place);
      return away;
    },
  };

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

  /** Le plateau suit l'entraînement : lieux visibles, bâtiments colorés, parcours. */
  function updateBoard() {
    panels.setBoardFilter(isShown);
    refreshBoard();
  }

  trainBtn.addEventListener('click', () => {
    if (training.isActive() || placesHidden || guide) return;
    if (!currentQuarter || !shown) return;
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
    const point = scene3d.pickSurface(event);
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
  wireframeBox.addEventListener('change', () => scene3d.setWireframe(wireframeBox.checked));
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

      const outline = quarter.ring.map(([lng, lat]) => toLocal(lng, lat));
      // « Ce point (en mètres) est-il dans le quartier ? » : sert à découper les
      // arbres, les noms de rues et les quais au bord du plateau.
      const inside = createInsideTest(outline);
      const buildingAt = createBuildingFinder(buildings);
      const board = buildBoard(outline);
      const ground = buildGround(context, inside);

      // Tout ce qui a du volume est rangé dans les mêmes tuiles : d'abord les
      // bâtiments ordinaires, puis les ponts et clochers, puis les monuments.
      const { models, ordinary } = chooseModels(buildings, inside);
      const { tiles, parts } = buildCityGeometry(ordinary);
      const tileAt = (x, z) => {
        const key = tileKey(x, z);
        if (!tiles.has(key)) tiles.set(key, createTile());
        return tiles.get(key);
      };
      const { quays } = buildStructures(context, buildings, inside, tileAt);
      ground.group.add(quays);
      addModels(models, tileAt, parts, buildingAt);

      const trees = buildTrees(context.planted, inside, buildingAt);
      scene3d.setCity([...tiles].map(([key, tile]) => ({ key, ...finishTile(tile) })), board, ground, trees);

      // Hauteur du toit à cet endroit : pour y planter le mât d'un lieu, ou y accrocher un nom
      const roofAt = (x, z) => parts.get(buildingAt(x, z))?.top ?? 0;
      const known = namesOn(context.known, models, inside, roofAt);
      shown = { parts, inside, outline, buildingAt, roofAt, roads: context.roads, known, streets: null, planner: null };
      highlightKey = null;
      routeKey = null;
      panels.setHeights(roofAt);
      panels.setBoardFilter(isShown);
      names.setPlaces(known);
      refreshBoard();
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
    // Une étape est toujours sur le plateau affiché, même tout au bord.
    const quarter = guide ? null : findQuarterAt(quarters, place.lng, place.lat);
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
    const top = shown?.roofAt(x, z) ?? 0;
    if (!route) {
      scene3d.focusOn({ x, z, top });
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
    scene3d.flyTo({ x, z, top }, new Vector3(-dx * ROUTE_DISTANCE, ROUTE_HEIGHT, -dz * ROUTE_DISTANCE));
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
    if (guide) {
      // Des étapes sont affichées : on reste sur leur quartier.
    } else if (code !== null) {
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
    setRouteStep,
    /** Attend la fin du chargement en cours. Vaut true si le plateau est bien affiché. */
    ready: async () => (await currentLoad) === true && shown !== null,
    frameBoard: () => scene3d.frameBoard(),
    overview: () => {
      setRouteStep(null);
      focusToken++; // un vol vers une étape encore en attente n'a plus lieu d'être
      scene3d.overview();
    },
    showSteps,
    goToStep,
    proposeSteps,
    nameAt,
    quiz,
  };
}

/**
 * Les noms à afficher : ceux des maquettes d'abord, puis les endroits connus de
 * la BD TOPO, du plus au moins important.
 */
function namesOn(known, models, inside, roofAt) {
  const monuments = models.filter((m) => m.name).map((m) => ({ name: m.name, kind: 'landmark', rank: 1, x: m.x, y: m.top, z: m.z }));
  const others = [];
  for (const place of known) {
    const { x, z } = toLocal(place.lng, place.lat);
    if (!inside(x, z)) continue;
    // La cathédrale porte déjà son nom : pas besoin de celui de la BD TOPO en double.
    const twin = place.kind !== 'metro' && models.some((m) => m.name && Math.hypot(m.x - x, m.z - z) < (m.replaces ? Math.max(28, m.replaces[0] / 2) : 28));
    if (twin && place.kind !== 'square' && place.kind !== 'park') continue;
    others.push({ name: place.name, kind: place.kind, rank: place.rank, x, y: roofAt(x, z) + 1, z, ring: place.ring });
  }
  return [...monuments, ...others];
}
