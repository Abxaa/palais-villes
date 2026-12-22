// Lecteur de parcours : avance d'un lieu à l'autre, dans l'ordre de la liste.
//
// Il ne sait ni afficher ni déplacer une caméra. Il garde seulement « où en
// est-on » et prévient main.js à chaque étape (onStep), qui sélectionne le lieu
// et y emmène la vue active. Ce découpage permet de rejouer le parcours aussi
// bien sur la carte 2D que dans la 3D.
//
// On retient l'id du lieu courant plutôt que son numéro d'étape. Si l'on
// réordonne la liste pendant la lecture, on reste sur le même lieu. Si on le
// supprime, la lecture s'arrête.

/**
 * @param {{
 *   onStep: (place: object, previous: object | null) => void,
 *   onChange: (state: { active: boolean, id: string | null, index: number, total: number }) => void,
 * }} handlers
 */
export function createRoutePlayer({ onStep, onChange }) {
  let places = [];
  let currentId = null; // null = lecture arrêtée

  const indexOf = (id) => places.findIndex((p) => p.id === id);
  const getState = () => ({ active: currentId !== null, id: currentId, index: indexOf(currentId), total: places.length });

  function goTo(index) {
    if (index < 0 || index >= places.length) return;
    currentId = places[index].id;
    // L'étape précédente dans l'ordre du parcours, qu'on avance ou qu'on recule :
    // chaque lieu est ainsi toujours vu sous le même angle.
    onStep(places[index], places[index - 1] ?? null);
    onChange(getState());
  }

  return {
    /** À appeler à chaque changement du store. */
    sync(newPlaces) {
      places = newPlaces;
      if (currentId !== null && indexOf(currentId) === -1) currentId = null;
      onChange(getState());
    },
    start: () => goTo(0),
    next: () => goTo(indexOf(currentId) + 1),
    prev: () => goTo(indexOf(currentId) - 1),
    /** Saute directement à l'étape d'un lieu (clic dans la liste pendant la lecture). */
    goToPlace: (id) => goTo(indexOf(id)),
    stop() {
      currentId = null;
      onChange(getState());
    },
    isActive: () => currentId !== null,
  };
}
