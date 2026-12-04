// Le « store » : l'unique source de vérité des données de l'appli.
//
// Principe (pattern observateur) :
//   - les vues ne modifient jamais les données elles-mêmes : elles appellent les
//     fonctions exportées ici (addPlace, updatePlace…) ;
//   - à chaque changement, le store prévient tous les abonnés (subscribe), qui se
//     redessinent à partir du nouvel état.
// Aujourd'hui l'abonné est la carte 2D ; à l'étape 2, la vue 3D s'abonnera de la
// même manière, sans que la carte ait besoin de la connaître.
//
// Mises à jour « immuables » : on ne modifie jamais un lieu existant ; on le
// remplace par une copie ({ ...ancien, ...modifs }). Une vue peut alors savoir
// si un lieu a changé avec une simple comparaison de références (ancien !== nouveau).
//
// Le store ne sait rien de la sauvegarde. storage/autosave.js s'y abonne comme
// une vue et enregistre les changements dans IndexedDB. Au démarrage, main.js
// recharge les lieux enregistrés avec loadPlaces().

/** @type {Map<string, object>} id → lieu. Une Map garde l'ordre d'insertion. */
const places = new Map();
let selectedId = null;
const listeners = new Set();

export function getState() {
  return { places: [...places.values()], selectedId };
}

/** Abonne `fn` aux changements. Renvoie une fonction de désabonnement. */
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  const state = getState();
  for (const fn of listeners) fn(state);
}

export function addPlace({ lng, lat }) {
  const now = Date.now();
  const place = {
    id: crypto.randomUUID(),
    lng,
    lat,
    title: `Lieu ${places.size + 1}`,
    notes: '',
    location: '',  // adresse et quartier, trouvés automatiquement (voir main.js)
    street: null,  // nom de la rue, affiché sur le panneau 3D
    image: null,
    createdAt: now,
    updatedAt: now,
  };
  places.set(place.id, place);
  selectedId = place.id;
  emit();
  return place;
}

export function updatePlace(id, patch) {
  const old = places.get(id);
  if (!old) return;
  places.set(id, { ...old, ...patch, updatedAt: Date.now() });
  emit();
}

/**
 * Attache une image à un lieu, ou la retire si `image` vaut null.
 *
 * L'image est gardée sous forme de Blob (le fichier binaire). Pour l'afficher,
 * le navigateur a besoin d'une URL : URL.createObjectURL() en fabrique une
 * temporaire (« blob:… ») qui pointe vers ce Blob en mémoire. Elle doit être
 * libérée avec revokeObjectURL() quand on n'en a plus besoin, sinon le Blob
 * reste en mémoire : c'est le rôle de releaseImage().
 *
 * @param {{ blob: Blob, width: number, height: number } | null} image
 */
export function setPlaceImage(id, image) {
  const old = places.get(id);
  if (!old) return;
  releaseImage(old);
  updatePlace(id, {
    image: image ? { ...image, url: URL.createObjectURL(image.blob) } : null,
  });
}

/** Supprime tous les lieux d'un coup. */
export function removeAll() {
  for (const place of places.values()) releaseImage(place);
  places.clear();
  selectedId = null;
  emit();
}

export function removePlace(id) {
  const old = places.get(id);
  if (!old) return;
  releaseImage(old);
  places.delete(id);
  if (selectedId === id) selectedId = null;
  emit();
}

/**
 * Déplace un lieu dans l'ordre du parcours (delta = -1 : plus tôt, +1 : plus tard).
 *
 * L'ordre de la liste est l'ordre du parcours. Une Map garde l'ordre
 * d'insertion, mais on ne peut pas y déplacer une entrée. On reconstruit donc
 * la Map dans le nouvel ordre.
 */
export function movePlace(id, delta) {
  const ids = [...places.keys()];
  const from = ids.indexOf(id);
  const to = from + delta;
  if (from === -1 || to < 0 || to >= ids.length) return;
  ids.splice(from, 1);
  ids.splice(to, 0, id);
  const reordered = ids.map((key) => [key, places.get(key)]);
  places.clear();
  for (const [key, place] of reordered) places.set(key, place);
  emit();
}

export function selectPlace(id) {
  if (selectedId === id) return;
  selectedId = id;
  emit();
}

/**
 * Ajoute des lieux venant de la sauvegarde ou d'un import (format « enregistrement » :
 * l'image est { blob, width, height }, sans URL). On recrée ici les URL d'affichage.
 */
function fromRecord(record) {
  // Avant la section « Endroit », l'adresse était écrite en tête des notes.
  // On l'en retire : les notes ne gardent que ce que vous y avez écrit.
  let notes = record.notes ?? '';
  if (record.location && notes.startsWith(record.location)) {
    notes = notes.slice(record.location.length).replace(/^\s+/, '');
  }
  return {
    ...record,
    notes,
    image: record.image ? { ...record.image, url: URL.createObjectURL(record.image.blob) } : null,
  };
}

/**
 * Chargement au démarrage. Les lieux enregistrés passent avant ceux qu'on
 * aurait pu créer pendant les quelques millisecondes de lecture.
 * @returns {object[]} les lieux créés dans le store
 */
export function loadPlaces(records) {
  const loaded = records.map(fromRecord);
  const existing = [...places.values()];
  places.clear();
  for (const place of [...loaded, ...existing]) places.set(place.id, place);
  emit();
  return loaded;
}

/** Remplace tous les lieux (import d'un fichier). */
export function replaceAll(records) {
  for (const place of places.values()) releaseImage(place);
  places.clear();
  for (const record of records) {
    const place = fromRecord(record);
    places.set(place.id, place);
  }
  selectedId = null;
  emit();
}

function releaseImage(place) {
  if (place.image) URL.revokeObjectURL(place.image.url);
}
