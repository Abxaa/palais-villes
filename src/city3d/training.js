// Mode entraînement : retrouver de mémoire où l'on avait posé ses lieux.
//
// Sur le plateau d'un quartier, les lieux disparaissent. Pour chaque mot (dans
// l'ordre du parcours, ou mélangés), on clique là où l'on pense l'avoir posé.
// Le vrai lieu apparaît alors, avec sa traduction, la distance à votre clic et
// un trait entre les deux. C'est vous qui jugez : « Je l'avais » ou « Raté ».
// À la fin : le score, et la possibilité de recommencer seulement les ratés.
//
// Ce module ne gère que la partie (les questions, le score) et son encart à
// l'écran. cityView.js s'occupe du reste : masquer les lieux, récupérer le
// clic sur le plateau, dessiner les repères.
//
// Étapes d'une question (phase) :
//   'guess'  : on attend votre clic sur le plateau
//   'reveal' : le vrai lieu est montré, on attend votre jugement
//   'done'   : partie finie, score affiché

/**
 * @param {HTMLElement} box  l'encart de l'entraînement
 * @param {{
 *   onReveal: (item: object) => void,  // montrer le vrai lieu (et votre clic, s'il y en a un)
 *   onNext: () => void,                // question suivante : effacer les repères
 *   onExit: () => void,                // partie quittée
 * }} handlers
 */
export function createTraining(box, handlers) {
  let items = [];       // { place, guess: {x, z} | null, distance: number | null, result: 'ok' | 'miss' | null }
  let index = 0;
  let phase = null;     // null = pas d'entraînement en cours
  let askJapanese = false;
  let quarterName = '';
  let allPlaces = [];   // tous les lieux de la partie, pour « Tout recommencer »

  const isActive = () => phase !== null;
  const current = () => items[index] ?? null;

  /** Ids des lieux déjà dévoilés : seuls ceux-là restent visibles sur le plateau. */
  function revealedIds() {
    const ids = new Set();
    items.forEach((item, i) => {
      if (i < index || (i === index && phase === 'reveal') || phase === 'done') ids.add(item.place.id);
    });
    return ids;
  }

  /** Écran de départ : choix de l'ordre et de la question. */
  function prepare(places, name) {
    quarterName = name;
    allPlaces = places;
    phase = 'setup';
    items = places.map((place) => ({ place, guess: null, distance: null, result: null }));
    render();
  }

  function start({ shuffle, japanese, all = false }) {
    askJapanese = japanese;
    if (all) items = allPlaces.map((place) => ({ place }));
    if (shuffle) {
      // Mélange de Fisher-Yates : chaque ordre a la même chance de sortir.
      for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [items[i], items[j]] = [items[j], items[i]];
      }
    }
    for (const item of items) Object.assign(item, { guess: null, distance: null, result: null });
    index = 0;
    phase = 'guess';
    handlers.onNext();
    render();
  }

  /** Votre clic sur le plateau (en mètres), ou null pour « Je ne sais plus ». */
  function guess(point, distance) {
    if (phase !== 'guess') return;
    const item = current();
    item.guess = point;
    item.distance = distance;
    phase = 'reveal';
    handlers.onReveal(item);
    render();
  }

  function judge(result) {
    if (phase !== 'reveal') return;
    current().result = result;
    index += 1;
    phase = index < items.length ? 'guess' : 'done';
    handlers.onNext();
    render();
  }

  function retryMissed() {
    items = items.filter((item) => item.result !== 'ok');
    start({ shuffle: false, japanese: askJapanese });
  }

  function stop() {
    if (!isActive()) return;
    phase = null;
    items = [];
    box.hidden = true;
    handlers.onExit();
  }

  // --- L'encart ------------------------------------------------------------------
  //
  // On reconstruit son contenu à chaque étape. Tout le texte passe par
  // textContent : un titre de lieu ne peut pas injecter de HTML.

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(label, onClick, className = 'btn btn-small') {
    const b = el('button', className, label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
  const japaneseOf = (place) => place.notes.trim().split('\n')[0] || '(pas de traduction)';
  const question = (place) => (askJapanese ? japaneseOf(place) : place.title || '(sans titre)');

  function render() {
    box.hidden = phase === null;
    if (phase === null) return;
    const head = el('div', 'training-head');
    head.append(el('strong', '', `Entraînement · ${quarterName}`), button('Quitter', stop, 'btn btn-small btn-quiet'));
    const body = el('div', 'training-body');

    if (phase === 'setup') {
      body.append(el('p', '', `${items.length} lieu(x) à retrouver. Ils vont disparaître du plateau : cliquez là où vous pensez les avoir posés.`));
      const shuffle = el('label', 'check');
      const shuffleBox = el('input');
      shuffleBox.type = 'checkbox';
      shuffle.append(shuffleBox, ' Mélanger l’ordre (sinon : ordre du parcours)');
      const ja = el('label', 'check');
      const jaBox = el('input');
      jaBox.type = 'checkbox';
      ja.append(jaBox, ' Me donner le mot en japonais plutôt qu’en français');
      body.append(shuffle, ja,
        button('Commencer', () => start({ shuffle: shuffleBox.checked, japanese: jaBox.checked }), 'btn btn-primary btn-small'));
    } else if (phase === 'guess' || phase === 'reveal') {
      const item = current();
      body.append(el('p', 'training-step', `Mot ${index + 1} / ${items.length}`));
      body.append(el('p', askJapanese ? 'training-word training-ja' : 'training-word', question(item.place)));
      if (phase === 'guess') {
        body.append(el('p', 'hint', 'Cliquez sur le plateau là où vous l’aviez posé.'));
        body.append(button('Je ne sais plus', () => guess(null, null)));
      } else {
        // La réponse : l'autre langue, et la distance à votre clic
        const answer = askJapanese ? item.place.title || '(sans titre)' : japaneseOf(item.place);
        body.append(el('p', askJapanese ? 'training-answer' : 'training-answer training-ja', answer));
        body.append(el('p', 'hint', item.distance === null
          ? 'Voici où il était.'
          : `Votre clic (en bleu) est à ${Math.round(item.distance)} m du lieu (en vert).`));
        const row = el('div', 'row');
        row.append(
          button('✓ Je l’avais', () => judge('ok'), 'btn btn-small training-ok'),
          button('✗ Raté', () => judge('miss'), 'btn btn-small training-miss'),
        );
        body.append(row);
      }
    } else {
      const ok = items.filter((item) => item.result === 'ok').length;
      body.append(el('p', 'training-score', `${ok} / ${items.length} retrouvé(s)`));
      const missed = items.filter((item) => item.result !== 'ok');
      if (missed.length > 0) {
        body.append(el('p', 'hint', `À revoir : ${missed.map((item) => item.place.title || '(sans titre)').join(', ')}`));
      }
      const row = el('div', 'row');
      if (missed.length > 0) row.append(button('Recommencer les ratés', retryMissed, 'btn btn-primary btn-small'));
      row.append(button('Tout recommencer', () => start({ shuffle: false, japanese: askJapanese, all: true })));
      row.append(button('Terminer', stop));
      body.append(row);
    }
    box.replaceChildren(head, body);
  }

  return {
    isActive,
    isGuessing: () => phase === 'guess',
    current,
    revealedIds,
    prepare,
    guess,
    stop,
  };
}
