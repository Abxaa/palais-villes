// Vue 3D complète : barre d'outils (quartier, mode marche…), chargement des
// bâtiments, scène et panneaux des lieux.
//
// Les lieux sont affichés par panels.js à partir du store, comme sur la carte
// 2D (renderPlaces).
//
// Contrairement aux lieux, les bâtiments ne passent pas par le store : ce sont
// des données de fond, comme les tuiles de la carte 2D, que MapLibre télécharge
// aussi de son côté. Ils ne font pas partie de votre palais et ne seront pas
// exportés.

import { Vector3 } from 'three';
import { loadQuarters, findQuarterAt } from './quarters.js';
import { loadQuarterBuildings } from './buildingsLoader.js';
import { loadContext } from './contextLoader.js';
import { expandBBox } from './wfs.js';
import { buildGround } from './ground.js';
import { buildWalkMask } from './walkMask.js';
import { buildStructures } from './structures.js';
import { buildCityGeometry } from './wireframe.js';
import { buildFootprints } from './footprints.js';
import { createScene3D } from './scene3d.js';
import { createPanelLayer } from './panels.js';
import { ORIGIN, toLocal } from './projection.js';

const fmt = (n) => n.toLocaleString('fr-FR');
const arrLabel = (n) => (n === 1 ? '1er arrondissement' : `${n}e arrondissement`);

// On charge le sol (rues, eau, végétation) un peu au-delà du quartier, pour
// voir les rues voisines.
const CONTEXT_MARGIN = 150; // m

// Point de vue d'une étape du parcours : en retrait et en hauteur, dans
// l'axe d'arrivée depuis l'étape précédente. On voit ainsi le lieu « droit
// devant », comme si l'on venait de marcher depuis le précédent.
const ROUTE_DISTANCE = 55; // m en arrière du lieu
const ROUTE_HEIGHT = 30;   // m, au-dessus de la plupart des toits parisiens
const PANEL_CENTER = 7;    // m, hauteur du milieu d'un panneau (voir panels.js)

const HELP = {
  orbit: 'Glisser : se déplacer · Clic droit : pivoter · Molette : zoom',
  walk: 'Z Q S D ou ↑ ↓ : avancer · ← → : tourner · Glisser : regarder · Maj : marcher lentement · Échap : survoler',
};

/**
 * @param {HTMLElement} root
 * @param {{ onPlaceClick: (id: string | null) => void }} handlers
 */
export async function createCityView(root, handlers) {
  const select = root.querySelector('#quarter-select');
  const hiddenLinesBox = root.querySelector('#hidden-lines');
  const status = root.querySelector('#status3d');
  const retryBtn = root.querySelector('#retry3d');
  const walkBtn = root.querySelector('#walk-toggle');
  const help = root.querySelector('#help3d');

  const scene3d = createScene3D(root.querySelector('#scene3d'));
  // On clique sur un panneau de la même façon en survol et en marche.
  const panels = createPanelLayer(scene3d, { onPlaceClick: handlers.onPlaceClick });
  const quarters = await loadQuarters();
  fillSelect(select, quarters);
  /** Données déjà téléchargées { buildings, context }, par code de quartier (en mémoire seulement). */
  const cache = new Map();
  let controller = null;     // pour annuler un chargement en cours
  let currentCode = null;    // quartier affiché (ou en cours de chargement)
  let lastCenterCode = null; // quartier qui était au centre de la carte 2D
  let focusToken = 0;        // pour ignorer un déplacement de caméra devenu obsolète

  select.addEventListener('change', () => showQuarter(Number(select.value)));
  hiddenLinesBox.addEventListener('change', () => scene3d.setHiddenLines(hiddenLinesBox.checked));
  retryBtn.addEventListener('click', () => showQuarter(currentCode));
  walkBtn.addEventListener('click', () => {
    setWalking(scene3d.getMode() !== 'walk');
    // Le bouton garde le focus après le clic : on le rend à la page, sinon
    // la touche Espace « rappuierait » dessus.
    walkBtn.blur();
  });

  function setStatus(text, isError = false) {
    status.textContent = text;
    status.classList.toggle('is-error', isError);
    retryBtn.hidden = !isError;
  }

  // --- Marche ----------------------------------------------------------------

  function setWalking(on) {
    scene3d.setMode(on ? 'walk' : 'orbit');
    updateWalkUi();
  }

  function updateWalkUi() {
    const walking = scene3d.getMode() === 'walk';
    walkBtn.textContent = walking ? 'Survoler' : 'Marcher';
    walkBtn.classList.toggle('is-active', walking);
    help.textContent = walking ? HELP.walk : HELP.orbit;
    // L'aide clignote brièvement pour attirer l'œil sur les nouvelles commandes.
    help.classList.remove('is-flash');
    void help.offsetWidth; // force le navigateur à « oublier » l'animation précédente
    help.classList.add('is-flash');
    scene3d.domElement.style.cursor = '';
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
    currentCode = code;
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
        const contextBBox = expandBBox(quarter.bbox, CONTEXT_MARGIN);
        const [buildings, context] = await Promise.all([
          loadQuarterBuildings(quarter, {
            signal,
            onProgress: (n, total) => setStatus(`Chargement de ${quarter.name}… ${fmt(n)} / ${fmt(total)}`),
          }),
          loadContext(contextBBox, { signal }),
        ]);
        data = { buildings, context, contextBBox };
        cache.set(code, data);
      }
      if (signal.aborted) return false;
      const { buildings, context, contextBBox } = data;

      const outline = quarter.ring.map(([lng, lat]) => toLocal(lng, lat));
      const sw = toLocal(quarter.bbox.minLng, quarter.bbox.minLat);
      const ne = toLocal(quarter.bbox.maxLng, quarter.bbox.maxLat);
      const area = {
        x: (sw.x + ne.x) / 2,
        z: (sw.z + ne.z) / 2,
        size: Math.max(Math.abs(ne.x - sw.x), Math.abs(ne.z - sw.z)),
      };
      // Obstacles pour la marche : les bâtiments, et l'eau hors des ponts.
      const footprints = buildFootprints(buildings);
      const mask = buildWalkMask(context, contextBBox);
      const obstacles = {
        contains: (x, z) => footprints.contains(x, z) || mask.blocked(x, z),
        indexAt: footprints.indexAt, // ligne de vue à l'atterrissage : bâtiments seulement
      };
      // Quais, ponts, flèches : une tuile de plus pour la scène, et les murs des
      // quais rangés avec le sol.
      const structures = buildStructures(context, buildings);
      const ground = buildGround(context, area);
      ground.group.add(structures.quays);
      scene3d.setCity([...buildCityGeometry(buildings), structures.tile], outline, obstacles, ground);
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
   * celui qui est affiché, on charge d'abord ce quartier.
   *
   * @param {{ lng: number, lat: number }} place
   * @param {{ route?: boolean, from?: { lng: number, lat: number } | null }} options
   *   route : point de vue « parcours », orienté depuis `from` (l'étape précédente)
   */
  async function focusPlace(place, { route = false, from = null } = {}) {
    const token = ++focusToken;
    setWalking(false); // les vols de caméra se font en survol

    const quarter = findQuarterAt(quarters, place.lng, place.lat);
    if (quarter && quarter.code !== currentCode) {
      const ok = await showQuarter(quarter.code);
      // Échec, autre quartier choisi entre-temps, ou nouvelle demande plus récente
      if (!ok || currentCode !== quarter.code || token !== focusToken) return;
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

    // Direction de marche (vecteur unitaire) depuis l'étape précédente.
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
      new Vector3(x, PANEL_CENTER, z),
      new Vector3(x - dx * ROUTE_DISTANCE, ROUTE_HEIGHT, z - dz * ROUTE_DISTANCE),
    );
  }

  // --- Affichage de la vue ----------------------------------------------------

  /**
   * Affiche la vue. On charge le quartier situé au centre de la carte 2D,
   * mais seulement si la carte a changé de quartier depuis la dernière fois :
   * un quartier choisi à la main dans la liste n'est pas remplacé.
   */
  function show(mapCenter) {
    const atCenter = findQuarterAt(quarters, mapCenter.lng, mapCenter.lat);
    if (atCenter && atCenter.code !== lastCenterCode) {
      lastCenterCode = atCenter.code;
      showQuarter(atCenter.code);
    } else if (currentCode === null) {
      // Carte centrée hors de Paris : on part de Notre-Dame.
      const fallback = findQuarterAt(quarters, ORIGIN.lng, ORIGIN.lat) ?? quarters[0];
      showQuarter(fallback.code);
    }
    scene3d.start();
  }

  function hide() {
    setWalking(false);
    scene3d.stop();
  }

  return {
    show,
    hide,
    focusPlace,
    renderPlaces: panels.render,
    isWalking: () => scene3d.getMode() === 'walk',
    stopWalking: () => setWalking(false),
  };
}

/** Remplit la liste déroulante, avec un groupe (<optgroup>) par arrondissement. */
function fillSelect(select, quarters) {
  const groups = new Map();
  for (const q of quarters) {
    if (!groups.has(q.arrondissement)) {
      const group = document.createElement('optgroup');
      group.label = arrLabel(q.arrondissement);
      groups.set(q.arrondissement, group);
    }
    groups.get(q.arrondissement).append(new Option(q.name, String(q.code)));
  }
  select.replaceChildren(...groups.values());
}
