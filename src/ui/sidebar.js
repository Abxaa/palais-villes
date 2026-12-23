// Panneau latéral. Deux onglets :
//   - « Entraînement » : ses réglages et vos progrès (game/setup.js, game/progressView.js) ;
//   - « Mes lieux » : bouton d'ajout, éditeur du lieu sélectionné, liste des lieux.
// Comme la carte, c'est une vue « bête » : render(state) + callbacks.

import { attachKanaInput } from './kanaInput.js';

const TAB_KEY = 'palais.sideTab';

/**
 * @param {HTMLElement} root
 * @param {{
 *   onAddToggle: () => void,
 *   onSelect: (id: string) => void,
 *   onChange: (id: string, patch: object) => void,
 *   onImageFile: (id: string, file: File) => void,
 *   onRemoveImage: (id: string) => void,
 *   onDelete: (id: string) => void,
 *   onClose: () => void,
 *   onMove: (id: string, delta: number) => void,
 *   onRoutePlay: () => void,
 *   onRoutePrev: () => void,
 *   onRouteNext: () => void,
 *   onRouteStop: () => void,
 *   onExport: () => void,
 *   onDeleteAll: () => void,
 *   onImportFile: (file: File) => void,
 * }} handlers
 */
export function createSidebar(root, handlers) {
  const $ = (sel) => root.querySelector(sel);
  const addBtn = $('#add-place-btn');
  const addHint = $('#add-hint');
  const list = $('#place-list');
  const editor = $('#place-editor');
  const titleInput = $('#editor-title');
  const notesInput = $('#editor-notes');
  const locationInput = $('#editor-location');
  const imagePreview = $('#editor-image');
  const fileInput = $('#editor-file');
  const removeImageBtn = $('#editor-remove-image');
  const coords = $('#editor-coords');

  // --- Les onglets ------------------------------------------------------------------

  const tabs = root.querySelectorAll('[data-side-tab]');
  /** @param {'train' | 'places'} name */
  function showTab(name, { remember = true } = {}) {
    for (const tab of tabs) {
      const on = tab.dataset.sideTab === name;
      tab.setAttribute('aria-selected', String(on));
      $(`#side-${tab.dataset.sideTab}`).hidden = !on;
    }
    if (!remember) return;
    try { localStorage.setItem(TAB_KEY, name); } catch { /* stockage indisponible : tant pis */ }
  }
  for (const tab of tabs) tab.addEventListener('click', () => showTab(tab.dataset.sideTab));
  try {
    showTab(localStorage.getItem(TAB_KEY) === 'places' ? 'places' : 'train', { remember: false });
  } catch { /* l'onglet de départ est déjà « Entraînement » */ }

  /** Pastille de l'onglet « Entraînement » : nombre de listes à réciter aujourd'hui. */
  const dueBadge = $('#due-badge');
  function setDue(n) {
    dueBadge.hidden = n === 0;
    dueBadge.textContent = String(n);
    dueBadge.title = `${n} liste${n > 1 ? 's' : ''} à réciter`;
  }

  /** id du lieu affiché dans l'éditeur */
  let currentId = null;

  addBtn.addEventListener('click', handlers.onAddToggle);

  // « Délégation d'événements » : un seul écouteur sur la liste au lieu d'un par
  // élément. On retrouve l'élément cliqué grâce à closest() et à data-id.
  list.addEventListener('click', (e) => {
    const item = e.target.closest('[data-id]');
    if (!item) return;
    // Bouton ▲ ou ▼ : on réordonne. Ailleurs sur la ligne : on sélectionne.
    const move = e.target.closest('[data-move]');
    if (move) handlers.onMove(item.dataset.id, Number(move.dataset.move));
    else handlers.onSelect(item.dataset.id);
  });

  const routePlayBtn = $('#route-play');
  const routePlayer = $('#route-player');
  const routeStep = $('#route-step');
  const routePrev = $('#route-prev');
  const routeNext = $('#route-next');
  const routeKeys = $('#route-keys');
  routePlayBtn.addEventListener('click', handlers.onRoutePlay);
  routePrev.addEventListener('click', handlers.onRoutePrev);
  routeNext.addEventListener('click', handlers.onRouteNext);
  $('#route-stop').addEventListener('click', handlers.onRouteStop);

  const exportBtn = $('#export-btn');
  const importInput = $('#import-file');
  const saveStatus = $('#save-status');
  exportBtn.addEventListener('click', handlers.onExport);
  const deleteAllBtn = $('#delete-all-btn');
  deleteAllBtn.addEventListener('click', handlers.onDeleteAll);
  importInput.addEventListener('change', () => {
    const file = importInput.files[0];
    if (file) handlers.onImportFile(file);
    importInput.value = ''; // permet de réimporter le même fichier
  });

  // Enregistrement à chaque frappe : pas de bouton « Sauvegarder » à oublier.
  titleInput.addEventListener('input', () => handlers.onChange(currentId, { title: titleInput.value }));
  const saveNotes = () => handlers.onChange(currentId, { notes: notesInput.value });
  // Le clavier japonais d'abord : il convertit le texte avant qu'on ne l'enregistre.
  const kana = attachKanaInput({
    textarea: notesInput,
    toggle: $('#kana-toggle'),
    readingBox: $('#kana-reading'),
    list: $('#kana-candidates'),
    onValue: saveNotes,
  });
  notesInput.addEventListener('input', saveNotes);
  locationInput.addEventListener('input', () => handlers.onChange(currentId, { location: locationInput.value }));

  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (file) handlers.onImageFile(currentId, file);
    fileInput.value = ''; // permet de re-choisir le même fichier plus tard
  });
  removeImageBtn.addEventListener('click', () => handlers.onRemoveImage(currentId));
  $('#editor-delete').addEventListener('click', () => handlers.onDelete(currentId));
  $('#editor-close').addEventListener('click', handlers.onClose);

  function renderList(places, selectedId) {
    if (places.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'place-list__empty';
      empty.textContent = 'Aucun lieu pour l’instant.';
      list.replaceChildren(empty);
      return;
    }
    // On construit les éléments avec createElement et textContent plutôt
    // qu'avec innerHTML : un titre contenant du HTML s'affiche alors tel quel,
    // sans être interprété comme du code.
    list.replaceChildren(
      ...places.map((place, index) => {
        const li = document.createElement('li');
        li.className = 'place-item' + (place.id === selectedId ? ' is-selected' : '');
        li.dataset.id = place.id;

        const thumb = document.createElement('div');
        thumb.className = 'place-item__thumb';
        if (place.image) thumb.style.backgroundImage = `url("${place.image.url}")`;
        else thumb.textContent = String(index + 1);

        const title = document.createElement('span');
        title.className = 'place-item__title';
        title.textContent = place.title || '(sans titre)';

        const order = document.createElement('span');
        order.className = 'place-item__order';
        order.append(
          moveButton('▲', -1, 'Plus tôt dans le parcours', index === 0),
          moveButton('▼', +1, 'Plus tard dans le parcours', index === places.length - 1),
        );

        li.append(thumb, title, order);
        return li;
      }),
    );
  }

  function moveButton(label, delta, title, disabled) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'move-btn';
    btn.textContent = label;
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.dataset.move = String(delta);
    btn.disabled = disabled;
    return btn;
  }

  /** Barre de lecture du parcours. */
  function renderRoute({ active, index, total }) {
    routePlayBtn.hidden = active;
    routePlayBtn.disabled = total === 0;
    routePlayer.hidden = !active;
    routeKeys.hidden = !active;
    if (active) {
      routeStep.textContent = `Étape ${index + 1} / ${total}`;
      routePrev.disabled = index <= 0;
      routeNext.disabled = index >= total - 1;
    }
  }

  function renderEditor(place) {
    editor.hidden = !place;
    if (!place) {
      currentId = null;
      return;
    }
    // On ne remplit les champs texte que quand on change de lieu. Les réécrire
    // à chaque frappe ferait sauter le curseur en fin de champ.
    if (place.id !== currentId) {
      currentId = place.id;
      titleInput.value = place.title;
      notesInput.value = place.notes;
      locationInput.value = place.location ?? '';
      kana.close();
    } else if ((place.location ?? '') !== locationInput.value && document.activeElement !== locationInput) {
      // L'adresse est arrivée (ou a changé après un déplacement) sans passer
      // par ce champ : on l'affiche, sauf si vous êtes en train d'y écrire.
      locationInput.value = place.location ?? '';
    }
    imagePreview.hidden = !place.image;
    if (place.image) imagePreview.src = place.image.url;
    else imagePreview.removeAttribute('src');
    removeImageBtn.hidden = !place.image;
    coords.textContent = `${place.lat.toFixed(5)}° N, ${place.lng.toFixed(5)}° E`;
  }

  const SAVE_MESSAGES = {
    loading: 'Chargement…',
    pending: 'Modifications en attente…',
    saving: 'Enregistrement…',
    saved: '✓ Enregistré dans ce navigateur',
    error: '⚠ Échec de l’enregistrement. Exportez vos lieux par précaution.',
    unavailable: '⚠ Stockage indisponible : vos lieux seront perdus à la fermeture de la page. Pensez à exporter.',
  };

  /** @param {keyof SAVE_MESSAGES} status */
  function setSaveStatus(status) {
    saveStatus.textContent = SAVE_MESSAGES[status];
    saveStatus.classList.toggle('is-error', status === 'error' || status === 'unavailable');
  }

  let hasTraining = false; // il y a aussi des itinéraires ou des progrès à exporter
  let placeCount = 0;
  const renderExport = () => { exportBtn.disabled = placeCount === 0 && !hasTraining; };
  function setHasTraining(yes) {
    hasTraining = yes;
    renderExport();
  }

  function render({ places, selectedId }) {
    placeCount = places.length;
    renderExport();
    deleteAllBtn.disabled = places.length === 0;
    renderList(places, selectedId);
    renderEditor(places.find((p) => p.id === selectedId) ?? null);
  }

  function setAddMode(on) {
    addBtn.textContent = on ? 'Annuler' : '+ Ajouter un lieu';
    addBtn.classList.toggle('is-active', on);
    addHint.hidden = !on;
  }

  function focusTitle() {
    titleInput.focus();
    titleInput.select();
  }

  return { render, renderRoute, setAddMode, setSaveStatus, setHasTraining, focusTitle, showTab, setDue };
}
