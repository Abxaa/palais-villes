// Les itinéraires d'entraînement : un par quartier.
//
// Un itinéraire est une liste d'étapes { id, name, lng, lat }, dans l'ordre du
// chemin. Il ne change que si vous le modifiez : c'est tout l'intérêt. On y
// repasse à chaque partie, jusqu'à le connaître par cœur.
//
// Comme le store des lieux, ce module garde les données et prévient ses
// abonnés ; il ne sait rien de l'affichage.

import { loadItineraries, saveItineraries } from '../storage/db.js';

/** @type {Map<number, object[]>} code du quartier → étapes */
const routes = new Map();
const listeners = new Set();

const toObject = () => Object.fromEntries(routes);
const emit = () => listeners.forEach((fn) => fn());

export const get = (code) => routes.get(code) ?? [];
export const all = toObject;

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Relit les itinéraires enregistrés dans ce navigateur. */
export async function load() {
  put(await loadItineraries());
  emit();
}

/** Enregistre l'itinéraire d'un quartier. */
export async function set(code, steps) {
  if (steps.length > 0) routes.set(code, steps);
  else routes.delete(code);
  emit();
  await saveItineraries(toObject());
}

/** Itinéraires d'un fichier importé : ils remplacent ceux des mêmes quartiers. */
export async function merge(itineraries) {
  if (Object.keys(itineraries).length === 0) return;
  put(itineraries);
  emit();
  await saveItineraries(toObject());
}

function put(itineraries) {
  for (const [code, steps] of Object.entries(itineraries)) routes.set(Number(code), steps);
}
