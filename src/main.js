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
  store.addPlace(lngLat);
  setAddMode(false);
  sidebar.focusTitle();
}

const mapView = createMapView(document.getElementById('map'), {
  onMapClick(lngLat) {
    if (addMode) addPlaceAt(lngLat);
    else store.selectPlace(null); // un clic dans le vide désélectionne
  },
  // « Ouvrir le plateau » dans la bulle d'un quartier
  onQuarterOpen: (code) => setView('3d', { quarterCode: code }),
  onMarkerClick: (id) => store.selectPlace(id),
  onMarkerMoved(id, lngLat) {
    store.updatePlace(id, lngLat);
    store.selectPlace(id);
  },
});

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
  onChange: (state) => sidebar.renderRoute(state),
});

const sidebar = createSidebar(document.getElementById('sidebar'), {
  onAddToggle() {
    // Le lieu se pose sur la vue affichée : la carte 2D ou le plateau 3D.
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
  async onExport() {
    try {
      await exportPalace(store.getState().places);
    } catch (err) {
      console.error(err);
      alert('L’export a échoué.');
    }
  },
  async onImportFile(file) {
    let records;
    try {
      records = await parsePalaceFile(file);
    } catch (err) {
      if (!(err instanceof ImportError)) console.error(err);
      alert(`Import impossible : ${err instanceof ImportError ? err.message : 'erreur inattendue.'}`);
      return;
    }
    const current = store.getState().places.length;
    if (current > 0) {
      const ok = confirm(
        `Remplacer vos ${current} lieu(x) par les ${records.length} lieu(x) du fichier ?\n\n` +
          'Les lieux actuels seront effacés. Exportez-les d’abord si vous voulez les garder.',
      );
      if (!ok) return;
    }
    store.replaceAll(records); // l'autosave enregistre le nouveau contenu, le parcours s'arrête de lui-même
    mapView.fitPlaces(store.getState().places);
  },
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
          onPlaceClick: (id) => store.selectPlace(id),
          onBoardAdd: addPlaceAt,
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
    cityView?.hide();
  }
}

// --- Clavier ------------------------------------------------------------------

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (addMode) setAddMode(false);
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
} catch (err) {
  console.error('Stockage local indisponible', err);
  sidebar.setSaveStatus('unavailable');
}
