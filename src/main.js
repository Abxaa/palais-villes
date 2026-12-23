// Point d'entrée : on crée les vues et on les relie au store.
//
//   geste utilisateur → callback de la vue → action du store → emit()
//   → render() de toutes les vues
//
// Les données circulent toujours dans le même sens : le store est modifié, puis
// les vues se redessinent. Aucune vue ne modifie directement une autre vue.

import './styles.css';
import * as store from './state/store.js';
import { createMapView } from './map/mapView.js';
import { createSidebar } from './ui/sidebar.js';
import { createRoutePlayer } from './route/routePlayer.js';
import { prepareImage } from './utils/image.js';
import * as db from './storage/db.js';
import { createAutosave } from './storage/autosave.js';
import { exportPalace, parsePalaceFile, ImportError } from './storage/exportImport.js';
import { describeLocation } from './utils/geocode.js';
import { loadQuarters, findQuarterAt } from './city3d/quarters.js';
import { createTrainingSetup } from './game/setup.js';
import { createWordGame } from './game/wordGame.js';
import { createPlaceQuiz } from './game/placeQuiz.js';
import { createProgressView } from './game/progressView.js';
import * as progress from './game/progress.js';
import * as itineraries from './itinerary/itineraries.js';
import { createItineraryEditor } from './itinerary/editor.js';
import { createGameMode } from './ui/gameMode.js';

// --- Hors ligne ----------------------------------------------------------------------
//
// Le service worker (src/sw/sw.js) garde une copie de l'appli pour qu'elle
// s'ouvre sans connexion. Seulement dans la version publiée : en
// développement, il servirait d'anciennes copies des fichiers modifiés.
//
// Mises à jour : à chaque ouverture (et quand on revient sur l'appli), le
// navigateur vérifie s'il existe un nouveau sw.js. Si oui, il l'installe, et
// la nouvelle version remplace l'ancienne. La page déjà ouverte tourne encore
// avec l'ancien code : un bandeau propose alors de recharger.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const hadController = Boolean(navigator.serviceWorker.controller); // faux à la toute 1re visite
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`)
    .then((registration) => {
      // Une appli installée reste souvent ouverte en arrière-plan pendant des
      // jours : on vérifie aussi à chaque retour au premier plan.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') registration.update().catch(() => {});
      });
    })
    .catch((err) => {
      console.warn('Mode hors ligne indisponible :', err);
    });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) showUpdateBanner();
  });
}

function showUpdateBanner() {
  if (document.querySelector('.update-banner')) return;
  const banner = document.createElement('div');
  banner.className = 'update-banner';
  banner.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = 'Nouvelle version disponible.';
  const reload = document.createElement('button');
  reload.type = 'button';
  reload.className = 'btn btn-primary btn-small';
  reload.textContent = 'Recharger';
  reload.addEventListener('click', () => location.reload());
  const later = document.createElement('button');
  later.type = 'button';
  later.className = 'btn btn-small';
  later.textContent = 'Plus tard';
  later.addEventListener('click', () => banner.remove());
  banner.append(text, reload, later);
  document.body.append(banner);
}

// « Mode ajout » : un état d'interface temporaire, pas une donnée du palais.
// Il reste donc ici plutôt que dans le store.
let addMode = false;

function setAddMode(on) {
  addMode = on;
  mapView.setAddMode(on);
  cityView?.setAddMode(on); // on peut aussi poser un lieu sur le plateau 3D
  sidebar.setAddMode(on);
}

/** Un lieu vient d'être posé (sur la carte ou sur le plateau). */
function addPlaceAt(lngLat) {
  const place = store.addPlace(lngLat);
  setAddMode(false);
  sidebar.showTab('places', { remember: false });
  sidebar.focusTitle();
  locatePlace(place.id);
}

// --- « Où est ce lieu ? » ---------------------------------------------------------
//
// Dès qu'un lieu est posé (ou déplacé), on demande son adresse et le lieu
// connu le plus proche, et on les écrit dans la section « Endroit »
// (place.location) :
//
//   📍 4 Rue du Cardinal Guibert, 75018 Paris
//   Près de : Basilique du Sacré-Cœur
//   Quartier : Clignancourt (18e)
//
// Les notes, elles, sont réservées à la traduction japonaise.

/** Une demande en cours par lieu : un déplacement annule la précédente. */
const locating = new Map();

async function locatePlace(id) {
  const place = store.getState().places.find((p) => p.id === id);
  if (!place) return;
  locating.get(id)?.abort();
  const controller = new AbortController();
  locating.set(id, controller);
  const { signal } = controller;

  try {
    const [info, quarters] = await Promise.all([
      describeLocation(place.lng, place.lat, { signal }),
      loadQuarters().catch(() => []), // sans la liste des quartiers, on se passe de cette ligne
    ]);
    if (signal.aborted) return;

    const quarter = findQuarterAt(quarters, place.lng, place.lat);
    const lines = [];
    if (info.address) lines.push(`📍 ${info.address}`);
    if (info.near) lines.push(`Près de : ${info.near}`);
    if (quarter) {
      const arr = quarter.arrondissement === 1 ? '1er' : `${quarter.arrondissement}e`;
      lines.push(`Quartier : ${quarter.name} (${arr})`);
    }
    const location = lines.join('\n');

    // Rien trouvé (hors de France…) : on garde l'endroit déjà connu.
    if (!location) return;
    store.updatePlace(id, { location, street: info.street });
  } catch (err) {
    // Hors ligne, service indisponible… : l'endroit reste simplement tel quel.
    if (err.name !== 'AbortError') console.warn('Adresse introuvable :', err);
  } finally {
    if (locating.get(id) === controller) locating.delete(id);
  }
}

const mapView = createMapView(document.getElementById('map'), {
  onMapClick(lngLat) {
    if (addMode) addPlaceAt(lngLat);
    else store.selectPlace(null); // un clic dans le vide désélectionne
  },
  // « Ouvrir le plateau » dans la bulle d'un quartier
  onQuarterOpen: (code) => setView('3d', { quarterCode: code }),
  // « S'entraîner ici »
  onQuarterTrain(code) {
    setup.choose(code);
    sidebar.showTab('train');
    setSidebarCollapsed(false);
  },
  onMarkerClick: openPlace,
  onMarkerMoved(id, lngLat) {
    store.updatePlace(id, lngLat);
    store.selectPlace(id);
    locatePlace(id); // nouvelle adresse
  },
});

/** Ouvre la fiche d'un lieu touché sur la carte ou sur le plateau. */
function openPlace(id) {
  store.selectPlace(id);
  if (id !== null) sidebar.showTab('places', { remember: false });
}

/** Montre un lieu dans la vue active (la carte 2D suit toujours). */
function showPlace(place, { route = false, from = null } = {}) {
  mapView.flyTo(place);
  if (currentView === '3d') cityView?.focusPlace(place, { route, from });
}

// --- Parcours ------------------------------------------------------------------

const player = createRoutePlayer({
  onStep(place, previous) {
    store.selectPlace(place.id); // l'éditeur affiche alors les notes de l'étape
    showPlace(place, { route: true, from: previous });
  },
  onChange(state) {
    sidebar.renderRoute(state);
    // Le plateau met en valeur l'étape en cours sur le tracé du parcours.
    cityView?.setRouteStep(state.active ? state.id : null);
  },
});

const sidebar = createSidebar(document.getElementById('sidebar'), {
  onAddToggle() {
    // Le lieu se pose sur la vue affichée : la carte 2D ou le plateau 3D.
    if (cityView?.isTraining()) cityView.stopTraining();
    setAddMode(!addMode);
  },
  onSelect(id) {
    // Pendant la lecture, cliquer un lieu de la liste saute à cette étape.
    if (player.isActive()) {
      player.goToPlace(id);
      return;
    }
    store.selectPlace(id);
    const place = store.getState().places.find((p) => p.id === id);
    if (place) showPlace(place);
  },
  onChange: (id, patch) => store.updatePlace(id, patch),
  async onImageFile(id, file) {
    try {
      store.setPlaceImage(id, await prepareImage(file));
    } catch (err) {
      console.error(err);
      alert('Cette image n’a pas pu être lue. Essayez un fichier JPEG, PNG ou WebP.');
    }
  },
  onRemoveImage: (id) => store.setPlaceImage(id, null),
  onDelete(id) {
    if (confirm('Supprimer ce lieu ?')) store.removePlace(id);
  },
  onClose: () => store.selectPlace(null),
  onMove: (id, delta) => store.movePlace(id, delta),
  onRoutePlay() {
    if (addMode) setAddMode(false);
    player.start();
  },
  onRoutePrev: () => player.prev(),
  onRouteNext: () => player.next(),
  onRouteStop: () => player.stop(),
  onDeleteAll() {
    const n = store.getState().places.length;
    const ok = confirm(
      `Supprimer les ${n} lieu(x) ?\n\nCette action est définitive. ` +
        'Exportez-les d’abord (bouton « Exporter ») si vous voulez pouvoir les récupérer.',
    );
    if (!ok) return;
    player.stop();
    store.removeAll();
  },
  async onExport() {
    try {
      await exportPalace(store.getState().places, itineraries.all(), progress.all());
    } catch (err) {
      console.error(err);
      alert('L’export a échoué.');
    }
  },
  async onImportFile(file) {
    let records, routes, training;
    try {
      ({ places: records, itineraries: routes, training } = await parsePalaceFile(file));
    } catch (err) {
      if (!(err instanceof ImportError)) console.error(err);
      alert(`Import impossible : ${err instanceof ImportError ? err.message : 'erreur inattendue.'}`);
      return;
    }
    const current = store.getState().places.length;
    const replaced = Object.keys(routes).filter((code) => itineraries.get(Number(code)).length > 0).length;
    if (replaced > 0 && !confirm(`Le fichier contient un itinéraire pour ${replaced} quartier(s) où vous en avez déjà un. Les remplacer ?`)) return;
    if (records.length > 0 && current > 0) {
      const ok = confirm(
        `Remplacer vos ${current} lieu(x) par les ${records.length} lieu(x) du fichier ?\n\n` +
          'Les lieux actuels seront effacés. Exportez-les d’abord si vous voulez les garder.',
      );
      if (!ok) return;
    }
    try {
      await itineraries.merge(routes);
      if (training) await progress.merge(training);
    } catch (err) {
      console.error(err);
      alert('Les itinéraires et les progrès n’ont pas pu être enregistrés dans ce navigateur.');
    }
    if (records.length === 0) return; // un fichier sans lieux ne doit pas effacer les vôtres
    store.replaceAll(records); // l'autosave enregistre le nouveau contenu, le parcours s'arrête de lui-même
    mapView.fitPlaces(store.getState().places);
  },
});

// --- Panneau de gauche repliable ------------------------------------------------
//
// Plié, le panneau disparaît (display: none) et la vue prend toute la largeur.
// Le plateau 3D suit tout seul (il surveille sa taille avec un ResizeObserver) ;
// on prévient MapLibre pour la carte 2D. Le choix est retenu dans ce navigateur.

const appEl = document.getElementById('app');
const sidebarToggle = document.getElementById('sidebar-toggle');
// Sur téléphone, le panneau est en bas de l'écran : on le replie avec une
// poignée en haut du panneau. Repliée, il ne reste que cette poignée.
const sheetHandle = document.getElementById('sheet-handle');
const sheetLabel = document.getElementById('sheet-label');
const SIDEBAR_KEY = 'palais.sidebarCollapsed';

/** remember : retenir ce choix (pas quand c'est l'entraînement qui plie le panneau) */
function setSidebarCollapsed(collapsed, { remember = true } = {}) {
  appEl.classList.toggle('sidebar-collapsed', collapsed);
  sidebarToggle.textContent = collapsed ? '▶' : '◀';
  sidebarToggle.title = collapsed ? 'Afficher le panneau' : 'Masquer le panneau (plein écran)';
  sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
  renderSheetLabel();
  sheetHandle.setAttribute('aria-expanded', String(!collapsed));
  mapView.resize();
  if (!remember) return;
  try {
    localStorage.setItem(SIDEBAR_KEY, collapsed ? '1' : '0');
  } catch { /* stockage indisponible : tant pis, ce n'est qu'un confort */ }
}
/** Panneau replié : la poignée rappelle s'il y a des listes à réciter. */
function renderSheetLabel() {
  const due = progress.dueLists().length;
  sheetLabel.textContent = !appEl.classList.contains('sidebar-collapsed') ? '▾ Réduire'
    : `▴ Palais des villes${due > 0 ? ` · ${due} liste${due > 1 ? 's' : ''} à réciter` : ''}`;
}
const toggleSidebar = () => setSidebarCollapsed(!appEl.classList.contains('sidebar-collapsed'));
sidebarToggle.addEventListener('click', toggleSidebar);
sheetHandle.addEventListener('click', toggleSidebar);
try {
  setSidebarCollapsed(localStorage.getItem(SIDEBAR_KEY) === '1');
} catch {
  setSidebarCollapsed(false);
}

// --- Entraînement ------------------------------------------------------------------
//
// Pendant l'entraînement, le panneau de gauche est replié : la liste des lieux
// et leur « Endroit » donneraient les réponses. On le rouvre ensuite s'il
// était ouvert avant.

let sidebarWasCollapsed = false;

/**
 * Mode « partie en cours » : le panneau est replié et, sur téléphone, tout ce
 * qui n'est pas le plateau ou l'encart de la partie disparaît (classe
 * in-game, voir styles.css).
 */
function setGameLayout(active) {
  gameMode.set(active);
  if (active) {
    sidebarWasCollapsed = appEl.classList.contains('sidebar-collapsed');
    appEl.classList.add('in-game');
    setSidebarCollapsed(true, { remember: false });
  } else {
    appEl.classList.remove('in-game');
    setSidebarCollapsed(sidebarWasCollapsed, { remember: false });
  }
}

function onTrainingChange(active) {
  if (active) {
    if (addMode) setAddMode(false);
    player.stop();
  }
  setGameLayout(active);
}

// L'écran reste allumé, et le geste « retour » du téléphone quitte la partie, pas l'appli.
const gameMode = createGameMode({ onBack: leaveBoard });

/** Quitte ce qui occupe le plateau. Vaut false si l'on préfère rester. */
function leaveBoard() {
  if (itineraryEditor.isActive()) itineraryEditor.escape(); // peut seulement annuler un ajout en cours
  else if (placeQuiz.isActive()) placeQuiz.stop();
  else if (cityView?.isTraining()) cityView.stopTraining();
  else if (wordGame.isActive()) return wordGame.leave();
  return !itineraryEditor.isActive();
}

// --- Entraînement dans un quartier ---------------------------------------------------
//
// Deux exercices : « liste de mots » (game/wordGame.js) et « Où est… ? »
// (game/placeQuiz.js). Le plateau du secteur choisi s'ouvre, vide (vos lieux sont
// masqués), et le panneau de gauche se replie pour laisser toute la place au
// quartier. Les étapes de l'itinéraire peuvent y être affichées.

/** Ouvre un quartier en plein écran. Vaut true quand le plateau est affiché. */
async function openBoard(quarter, { wait = true } = {}) {
  if (addMode) setAddMode(false);
  player.stop();
  store.selectPlace(null);
  cityView?.stopTraining();
  setGameLayout(true);
  await setView('3d', { quarterCode: quarter.code });
  return !wait || (await cityView?.ready()) === true;
}

// Les étapes passent par la vue 3D, qui n'est chargée qu'à la première ouverture.
const stepBoard = {
  showSteps: (options) => cityView?.showSteps(options),
  goToStep: (id, options) => cityView?.goToStep(id, options),
  proposeSteps: (count, steps) => cityView?.proposeSteps(count, steps) ?? steps,
  nameAt: (lngLat) => cityView?.nameAt(lngLat) ?? 'Étape',
  frameBoard: () => cityView?.frameBoard(),
  overview: () => cityView?.overview(),
  // Pour « Où est… ? »
  placesToFind: (steps) => cityView?.quiz.placesToFind(steps) ?? [],
  distanceTo: (place, point) => cityView.quiz.distanceTo(place, point),
  tolerance: () => cityView.quiz.tolerance(),
  mark: (item) => cityView?.quiz.mark(item),
  bringIntoView: (place) => cityView?.quiz.bringIntoView(place),
};
function clearSteps() {
  cityView?.setRouteStep(null);
  cityView?.showSteps(null);
}

const itineraryEditor = createItineraryEditor({
  box: document.getElementById('itinerary'),
  board: stepBoard,
  onOpen: (quarter) => openBoard(quarter),
  onClose() {
    clearSteps();
    setGameLayout(false);
  },
});

/** Fin d'une partie : le plateau et vos lieux reviennent. */
function closeBoard() {
  clearSteps();
  cityView?.setPlacesHidden(false);
  setGameLayout(false);
  progressView.render(); // la partie n'est plus « interrompue »
}

const wordGame = createWordGame({
  box: document.getElementById('word-game'),
  board: stepBoard,
  async onStart(quarter, options) {
    const ok = await openBoard(quarter, options);
    if (wordGame.isActive()) cityView?.setPlacesHidden(true);
    return ok;
  },
  onExit: closeBoard,
});

const placeQuiz = createPlaceQuiz({
  box: document.getElementById('place-quiz'),
  board: stepBoard,
  onStart: openBoard,
  onExit: closeBoard,
});

/** Lance un exercice, après avoir quitté celui qui serait en cours. */
function launch(run) {
  if (leaveBoard()) run();
}

const setup = createTrainingSetup(document.getElementById('word-game-setup'), {
  onStartWords: (quarter, { count, timeLimit, route }) => launch(() => {
    const steps = () => (route === 'none' ? [] : itineraries.get(quarter.code));
    const start = () => wordGame.start({ quarter, count, timeLimit, route, steps: steps() });
    // Une étape par mot : s'il en manque, on passe d'abord par l'itinéraire.
    if (route !== 'none' && steps().length < count) itineraryEditor.open(quarter, { count, start });
    else start();
  }),
  onStartPlaces: (quarter) => launch(() => placeQuiz.start(quarter)),
  onEditRoute: (quarter, count) => launch(() => itineraryEditor.open(quarter, { count })),
  onQuarter(quarter, { show }) {
    mapView.setTraining({ chosen: quarter.code });
    if (show) mapView.showQuarter(quarter); // où est-il dans Paris ?
  },
});

const progressView = createProgressView({
  todo: document.getElementById('wg-todo'),
  section: document.getElementById('wg-progress'),
  getSaved: () => (wordGame.isActive() ? null : wordGame.saved()),
  onResume: () => launch(wordGame.resume),
  onDropSaved: wordGame.dropSaved,
  onRecite: (list, quarter) => launch(() => wordGame.recite(list, quarter)),
  onPick(code) {
    setup.choose(code, { show: true });
    document.getElementById('word-game-setup').scrollIntoView({ block: 'start', behavior: 'smooth' });
  },
});

/** Les progrès se voient aussi sur la carte, sur l'onglet et sur la poignée du panneau. */
function showProgress() {
  const levels = new Map(Object.keys(itineraries.all()).map((code) => [Number(code), 1]));
  for (const code of new Set(progress.all().games.map((g) => g.quarter))) {
    levels.set(code, 1 + progress.starsOf(code).filter(Boolean).length);
  }
  mapView.setTraining({ levels });
  sidebar.setDue(progress.dueLists().length);
  sidebar.setHasTraining(levels.size > 0 || !progress.isEmpty());
  renderSheetLabel();
}
progress.subscribe(showProgress);
itineraries.subscribe(showProgress);
// Une appli restée ouverte la nuit : de nouvelles listes sont peut-être à réciter.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  showProgress();
  progressView.render();
});

// --- Bascule entre carte 2D et plateau 3D -------------------------------------
//
// La vue 3D (avec three.js, environ 700 Ko) n'est chargée qu'au premier
// passage sur l'onglet 3D, grâce à import(). Vite en fait un fichier séparé
// (« code splitting ») : la carte 2D s'ouvre ainsi plus vite.

let currentView = 'map';
let cityViewPromise = null;
let cityView = null; // renseignée une fois la vue 3D chargée
const tabs = document.querySelectorAll('.view-tabs [data-view]');
const mapEl = document.getElementById('map');
const view3dEl = document.getElementById('view3d');

tabs.forEach((tab) => tab.addEventListener('click', () => setView(tab.dataset.view)));

/**
 * @param {'map' | '3d'} view
 * @param {{ quarterCode?: number }} options  quartier à ouvrir en plateau
 */
async function setView(view, { quarterCode = null } = {}) {
  if (view === currentView && quarterCode === null) return;
  if (addMode) setAddMode(false); // le mode ajout ne survit pas à un changement de vue
  currentView = view;
  tabs.forEach((tab) => tab.setAttribute('aria-selected', String(tab.dataset.view === view)));
  // On masque avec visibility (et non display: none) : la vue cachée garde sa
  // taille, et MapLibre n'a pas à se redimensionner au retour.
  mapEl.classList.toggle('is-hidden', view !== 'map');
  view3dEl.classList.toggle('is-hidden', view !== '3d');

  if (view === '3d') {
    try {
      cityViewPromise ??= import('./city3d/cityView.js')
        .then((m) => m.createCityView(view3dEl, {
          onPlaceClick: openPlace,
          onBoardAdd: addPlaceAt,
          onTrainingChange,
        }))
        .then((created) => {
          // La vue 3D devient un abonné du store, exactement comme la carte 2D.
          created.renderPlaces(store.getState());
          store.subscribe((state) => created.renderPlaces(state));
          cityView = created;
          return created;
        });
      await cityViewPromise;
      // L'utilisateur a pu revenir sur la carte pendant le chargement.
      if (currentView !== '3d') return;
      cityView.show(mapView.getCenter(), quarterCode);
      // Parcours en cours : on se place directement sur l'étape actuelle.
      if (player.isActive()) {
        cityView.setRouteStep(store.getState().selectedId);
        const { places, selectedId } = store.getState();
        const index = places.findIndex((p) => p.id === selectedId);
        if (index !== -1) cityView.focusPlace(places[index], { route: true, from: places[index - 1] ?? null });
      }
    } catch (err) {
      console.error(err);
      cityViewPromise = null; // nouvelle tentative au prochain clic sur l'onglet
      document.getElementById('status3d').textContent = 'Impossible d’initialiser la vue 3D.';
    }
  } else {
    itineraryEditor.close();
    cityView?.hide();
  }
}

// --- Clavier ------------------------------------------------------------------

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (itineraryEditor.isActive() || placeQuiz.isActive() || cityView?.isTraining()) leaveBoard();
    else if (addMode) setAddMode(false);
    else if (player.isActive()) player.stop();
    return;
  }
  // Raccourcis du parcours, sauf pendant la saisie d'un texte.
  if (!player.isActive()) return;
  if (e.target.closest('input, textarea, select')) return;
  // Espace sur un bouton déjà sélectionné l'« appuie » : on laisse faire le navigateur.
  if (e.key === ' ' && e.target.closest('button')) return;

  if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
    e.preventDefault();
    player.next();
  } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
    e.preventDefault();
    player.prev();
  }
});

// --- Abonnements ------------------------------------------------------------------

// Chaque changement du store redessine les vues. La vue 3D, chargée plus tard,
// s'abonne de la même façon dans setView().
store.subscribe((state) => {
  mapView.render(state);
  sidebar.render(state);
  player.sync(state.places);
});

// Premier affichage
const initial = store.getState();
mapView.render(initial);
sidebar.render(initial);
player.sync(initial.places);

// --- Sauvegarde locale ------------------------------------------------------------
//
// 1. On relit les lieux enregistrés dans IndexedDB et on les met dans le store.
// 2. On branche l'enregistrement automatique, qui suit ensuite chaque changement.
// L'appli reste utilisable pendant la lecture : la carte s'affiche sans attendre.

const autosave = createAutosave({
  save: db.saveChanges,
  onStatus: (status) => sidebar.setSaveStatus(status),
  // Dès qu'il y a quelque chose à protéger, on demande un stockage « persistant ».
  onFirstSave: () => db.requestPersistence(),
});

sidebar.setSaveStatus('loading');
try {
  const records = await db.loadPlaces();
  const loaded = store.loadPlaces(records);
  // Ces lieux sont déjà en base. Ceux créés pendant la lecture, eux, seront
  // détectés comme nouveaux et enregistrés.
  autosave.init(loaded);
  store.subscribe(autosave.onChange);
  autosave.onChange(store.getState());
  if (!autosave.hasPendingChanges()) sidebar.setSaveStatus('saved');
  if (loaded.length > 0) mapView.fitPlaces(loaded);
  await Promise.all([itineraries.load(), progress.load()]);
  // Itinéraires et progrès méritent aussi un stockage « persistant ».
  const protect = () => db.requestPersistence();
  itineraries.subscribe(protect);
  progress.subscribe(protect);
  if (Object.keys(itineraries.all()).length > 0 || !progress.isEmpty()) protect();
} catch (err) {
  console.error('Stockage local indisponible', err);
  sidebar.setSaveStatus('unavailable');
}
