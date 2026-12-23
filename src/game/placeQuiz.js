// Exercice « Où est… ? » : apprendre à situer les lieux d'un quartier.
//
// L'appli donne un nom ; vous touchez le plateau là où vous pensez qu'il se
// trouve. Elle montre alors le vrai lieu et mesure la distance. Les noms écrits
// sur le plateau sont cachés pendant ce temps : ils donneraient les réponses.
//
// Les questions s'adaptent à vous : les lieux ratés la dernière fois reviennent
// d'abord, puis viennent des nouveaux, du plus au moins connu.
//
// Déroulement (phase) : 'loading' → ('ask' → 'answer') × 10 → 'done'.

import * as itineraries from '../itinerary/itineraries.js';
import * as progress from './progress.js';
import { button, el } from '../ui/dom.js';

const QUESTIONS = 10;

/**
 * @param {{
 *   box: HTMLElement,
 *   board: { showSteps: Function, mark: Function, placesToFind: Function, distanceTo: Function, tolerance: Function,
 *            nameAt: Function, bringIntoView: Function, overview: Function },  // le plateau (cityView.js)
 *   onStart: (quarter: { code: number, name: string }) => Promise<boolean>,  // ouvre le plateau ; false : échec
 *   onExit: () => void,
 * }} options
 */
export function createPlaceQuiz({ box, board, onStart, onExit }) {
  /** @type {null | { quarter: object, phase: string, pool: object[], items: object[], index: number, again: boolean, saved: boolean, moved: boolean }} */
  let quiz = null;

  async function start(quarter) {
    const mine = { quarter, phase: 'loading', pool: [], items: [], index: 0, again: false, saved: false, moved: false };
    quiz = mine;
    render();
    const ok = await onStart(quarter);
    if (quiz !== mine) return; // quitté pendant le chargement
    if (!ok) {
      stop(); // le plateau affiche lui-même le message d'erreur
      return;
    }
    quiz.pool = board.placesToFind(itineraries.get(quarter.code));
    ask(choose());
  }

  /** Les prochains lieux à demander. */
  function choose() {
    const tries = progress.triesOf('places', quiz.quarter.code);
    // 0 : raté la dernière fois ; 1 : jamais demandé ; 2 : retrouvé une fois ; 3 : au moins deux fois de suite
    const level = ({ name }) => {
      const marks = tries.get(name);
      if (!marks) return 1;
      if (marks.endsWith('0')) return 0;
      return marks.endsWith('11') ? 3 : 2;
    };
    const next = quiz.pool
      .map((place, rank) => ({ place, order: level(place) * 1000 + rank + Math.random() * 12 }))
      .sort((a, b) => a.order - b.order)
      .slice(0, QUESTIONS)
      .map(({ place }) => place);
    return shuffle(next);
  }

  /** Une série de questions. again : les ratés, reposés tout de suite. */
  function ask(places, again = false) {
    Object.assign(quiz, {
      items: places.map((place) => ({ place, guess: null, distance: null, ok: null })),
      index: 0, again, saved: false, phase: places.length > 0 ? 'ask' : 'empty',
    });
    board.mark(null);
    board.overview();
    refresh();
  }

  /** Votre réponse : un point du plateau, ou null pour « Je ne sais pas ». */
  function answer(point) {
    if (quiz.phase !== 'ask') return;
    const item = quiz.items[quiz.index];
    item.guess = point;
    item.distance = point && board.distanceTo(item.place, point);
    item.ok = point !== null && item.distance <= board.tolerance();
    // Raté : dire ce que l'on a touché apprend un lieu de plus.
    const touched = point && !item.ok ? board.nameAt(point) : null;
    item.touched = touched !== 'Étape' ? touched : null;
    quiz.phase = 'answer';
    refresh();
    board.mark(item);
    quiz.moved = board.bringIntoView(item.place);
  }

  function next() {
    board.mark(null);
    if (quiz.moved) board.overview(); // on était allé voir le vrai lieu : on reprend de la hauteur
    quiz.moved = false;
    quiz.index++;
    if (quiz.index < quiz.items.length) {
      quiz.phase = 'ask';
    } else {
      quiz.phase = 'done';
      record();
      board.overview();
    }
    refresh();
  }

  /** Garde les réponses données. Les ratés reposés aussitôt ne comptent pas : on vient de voir la réponse. */
  function record() {
    const given = quiz.items.filter((item) => item.ok !== null);
    if (quiz.again || quiz.saved || given.length === 0) return;
    quiz.saved = true;
    progress.saveGame({
      id: crypto.randomUUID(), at: Date.now(), kind: 'places', quarter: quiz.quarter.code, route: 'none', seconds: 0,
      marks: given.map((item) => (item.ok ? '1' : '0')).join(''), keys: given.map((item) => item.place.name),
    });
  }

  function stop() {
    if (!quiz) return;
    record();
    quiz = null;
    box.hidden = true;
    board.mark(null);
    onExit();
  }

  // --- Le plateau ---------------------------------------------------------------------

  /** Les lieux déjà retrouvés restent sur le plateau : ils servent de repères pour les suivants. */
  function refresh() {
    const { items, index, phase } = quiz;
    const seen = items.filter((_, i) => i < index || (i === index && phase === 'answer'));
    board.showSteps({
      steps: items.map((item) => item.place),
      selectedId: phase === 'answer' ? items[index].place.id : null,
      shownIds: new Set(seen.map((item) => item.place.id)),
      aiming: true,
      hideNames: true,
      onTap: (id, lngLat) => lngLat && answer(lngLat),
    });
    render();
  }

  // --- L'encart -----------------------------------------------------------------------

  function render() {
    box.hidden = quiz === null;
    if (!quiz) return;
    const { phase, quarter, items, index } = quiz;
    const head = el('div', 'training-head');
    head.append(el('strong', '', `Où est… ? · ${quarter.name}`), button('Quitter', stop, 'btn btn-small btn-quiet'));
    const body = el('div', 'training-body');
    const foot = el('div', 'wg-foot');
    const item = items[index];

    if (phase === 'loading') {
      body.append(el('p', 'hint', 'Chargement du quartier…'));
    } else if (phase === 'empty') {
      body.append(el('p', 'hint', 'Aucun lieu connu dans ce quartier. Choisissez-en un autre.'));
    } else if (phase === 'ask') {
      body.append(el('p', 'training-step', `${index + 1} / ${items.length} · Touchez l’endroit sur le plateau`), el('p', 'training-word', item.place.name));
      foot.append(button('Je ne sais pas', () => answer(null), 'btn'));
    } else if (phase === 'answer') {
      const verdict = el('p', `pq-verdict ${item.ok ? 'is-ok' : 'is-miss'}`, verdictOf(item));
      body.append(el('p', 'training-step', `${index + 1} / ${items.length} · ${item.place.name}`), verdict);
      if (item.touched) body.append(el('p', 'hint', `Vous avez touché : ${item.touched}.`));
      foot.append(button(index + 1 < items.length ? 'Suivant ▶' : 'Voir le score', next, 'btn btn-primary'));
    } else {
      const missed = items.filter((it) => !it.ok);
      const found = items.length - missed.length;
      body.append(el('p', 'training-score', `${found} / ${items.length} retrouvé${found > 1 ? 's' : ''}`));
      if (missed.length > 0) body.append(el('p', 'hint', `À revoir : ${missed.map((it) => it.place.name).join(', ')}.`));
      const tries = progress.triesOf('places', quarter.code);
      const known = quiz.pool.filter((place) => tries.get(place.name)?.endsWith('1')).length;
      body.append(el('p', 'hint', `Dans ce quartier, vous savez situer ${known} lieu${known > 1 ? 'x' : ''} sur ${quiz.pool.length}.`));
      foot.append(button('Continuer', () => ask(choose()), 'btn btn-primary'));
      if (missed.length > 0) foot.append(button('Refaire les ratés', () => ask(shuffle(missed.map((it) => it.place)), true), 'btn'));
      foot.append(button('Terminer', stop, 'btn'));
    }
    box.replaceChildren(head, body, ...(foot.childElementCount ? [foot] : []));
  }

  function verdictOf({ ok, distance }) {
    if (distance === null) return 'Le voici.';
    const meters = Math.round(distance / 5) * 5;
    if (ok) return meters === 0 ? '✓ En plein dessus !' : `✓ Oui, à ${meters} m près.`;
    return `✗ Non : vous étiez à ${meters} m.`;
  }

  return { start, stop, isActive: () => quiz !== null };
}

/** Mélange de Fisher-Yates : chaque ordre a la même chance de sortir. */
function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
