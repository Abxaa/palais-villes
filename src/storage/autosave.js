// Enregistrement automatique : s'abonne au store, comme une vue, et recopie
// les changements dans IndexedDB.
//
// Deux idées :
//   1. Ne réécrire que ce qui a changé. Grâce aux mises à jour immuables du
//      store, « ce lieu a changé » veut dire « ce n'est plus le même objet que
//      celui qu'on a enregistré » : le même diff que pour les marqueurs.
//   2. Regrouper (« debounce »). Pendant qu'on tape un titre, le store change
//      à chaque lettre. On attend une courte pause (500 ms) avant d'écrire,
//      ce qui fait une écriture au lieu de vingt.

/** Lieu du store → enregistrement à stocker (sans l'URL temporaire de l'image). */
export function toRecord(place) {
  const { image, ...rest } = place;
  return { ...rest, image: image ? { blob: image.blob, width: image.width, height: image.height } : null };
}

/**
 * @param {{
 *   save: (changes: { put: object[], remove: string[], order: string[] | null }) => Promise<void>,
 *   onStatus: (status: 'pending' | 'saving' | 'saved' | 'error') => void,
 *   onFirstSave?: () => void,
 *   delay?: number,
 * }} options
 */
export function createAutosave({ save, onStatus, onFirstSave, delay = 500 }) {
  let saved = new Map(); // id → objet lieu tel qu'il a été enregistré
  let savedOrder = '';   // ids joints par des virgules
  let latest = null;     // derniers lieux reçus, pas encore enregistrés
  let timer = null;
  let queue = Promise.resolve(); // les enregistrements passent un par un, dans l'ordre
  let firstSaveDone = false;

  const orderKey = (places) => places.map((p) => p.id).join(',');

  function isDirty(places) {
    if (places.length !== saved.size || orderKey(places) !== savedOrder) return true;
    return places.some((p) => saved.get(p.id) !== p);
  }

  /** Point de départ : ces lieux sont déjà en base. */
  function init(places) {
    saved = new Map(places.map((p) => [p.id, p]));
    savedOrder = orderKey(places);
  }

  /** À brancher sur store.subscribe. */
  function onChange(state) {
    if (!isDirty(state.places)) return; // simple changement de sélection, par exemple
    latest = state.places;
    onStatus('pending');
    clearTimeout(timer);
    timer = setTimeout(flush, delay);
  }

  function flush() {
    clearTimeout(timer);
    timer = null;
    if (!latest) return queue;
    const places = latest;
    latest = null;

    const ids = new Set(places.map((p) => p.id));
    const put = places.filter((p) => saved.get(p.id) !== p).map(toRecord);
    const remove = [...saved.keys()].filter((id) => !ids.has(id));
    const order = orderKey(places) !== savedOrder ? places.map((p) => p.id) : null;

    // On enchaîne derrière l'enregistrement précédent, pour qu'une écriture
    // lente ne soit jamais doublée par une plus récente.
    queue = queue.then(async () => {
      onStatus('saving');
      try {
        await save({ put, remove, order });
        init(places);
        onStatus(latest ? 'pending' : 'saved');
        if (!firstSaveDone && places.length > 0) {
          firstSaveDone = true;
          onFirstSave?.();
        }
      } catch (err) {
        console.error('Échec de l’enregistrement', err);
        // `saved` n'a pas bougé : le prochain changement réessaiera tout ce qui manque.
        onStatus('error');
      }
    });
    return queue;
  }

  // Si l'on quitte la page ou change d'onglet, on enregistre tout de suite
  // au lieu d'attendre la fin du délai.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  window.addEventListener('pagehide', flush);

  return { init, onChange, flush, hasPendingChanges: () => latest !== null };
}
