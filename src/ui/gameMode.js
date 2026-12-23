// Deux précautions de téléphone, le temps d'une partie :
//   - l'écran ne s'éteint pas pendant que l'on mémorise sans rien toucher ;
//   - le geste « retour » demande confirmation au lieu de fermer l'appli. Il part
//     facilement tout seul, quand on fait glisser le plateau depuis le bord.

/**
 * @param {{ onBack: () => boolean }} options  onBack : quitter ce qui est ouvert ; vaut false si l'on préfère rester
 */
export function createGameMode({ onBack }) {
  let active = false;

  // --- L'écran ----------------------------------------------------------------------

  let lock = null;
  async function keepScreenOn() {
    if (!active || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
    try {
      const next = await navigator.wakeLock.request('screen');
      if (active) lock = next;
      else next.release(); // partie quittée entre-temps
    } catch { /* refusé (batterie faible, par exemple) : tant pis */ }
  }
  // Le système lève ce verrou dès que l'on quitte l'appli : on le redemande au retour.
  document.addEventListener('visibilitychange', keepScreenOn);

  // --- Le bouton « retour » ------------------------------------------------------------
  //
  // On ajoute une entrée à l'historique du navigateur au début de la partie :
  // « retour » la retire, ce que l'on apprend par l'événement popstate, et la
  // page reste ouverte.

  let entry = false;    // notre entrée est-elle dans l'historique ?
  let removing = false; // nous venons de demander à la retirer
  let leaving = null;
  function addEntry() {
    clearTimeout(leaving);
    if (entry || removing) return; // removing : on attend qu'elle soit partie pour en remettre une
    history.pushState({ game: true }, '');
    entry = true;
  }
  addEventListener('popstate', () => {
    if (removing) { // ce retour vient de nous, pas de vous
      removing = false;
      if (active) addEntry();
      return;
    }
    if (!entry) return;
    entry = false;
    clearTimeout(leaving);
    if (active && !onBack()) addEntry();
  });

  /** À appeler au début et à la fin d'une partie. */
  function set(on) {
    if (on === active) return;
    active = on;
    if (on) {
      addEntry();
      keepScreenOn();
      return;
    }
    lock?.release();
    lock = null;
    // Petit délai : de l'itinéraire à la partie, le plateau se ferme et se rouvre aussitôt.
    clearTimeout(leaving);
    leaving = setTimeout(() => {
      if (!entry) return;
      entry = false;
      removing = true;
      history.back(); // la suite dans popstate, un instant plus tard
    }, 400);
  }

  return { set };
}
