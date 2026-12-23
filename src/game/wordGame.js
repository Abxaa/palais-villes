// Entraînement « liste de mots » : mémoriser des mots tirés au hasard dans un
// quartier, avec la méthode des lieux.
//
// Déroulement (phase) :
//   'loading'  : le plateau du secteur s'ouvre ; vos lieux à vous y sont masqués.
//   'memorize' : la liste s'affiche, dans l'ordre. Vous la « déposez » en pensée
//                sur le chemin, en avançant d'étape en étape avec ◀ ▶. Fin quand
//                vous touchez « J'ai terminé » ou quand le temps est écoulé.
//   'recall'   : la liste est cachée. Vous la récitez de mémoire, puis vous
//                dévoilez chaque mot et vous jugez vous-même : ✓ ou ✗. Pendant ce
//                temps, le plateau ne bouge pas tout seul.
//   'done'     : le score. On peut garder la liste pour la réciter un autre jour ;
//                ce jour-là, la partie commence directement à 'recall'.
//
// L'itinéraire (itinerary/) donne une étape à chaque mot. Il est visible sur le
// plateau, ou masqué quand on le connaît par cœur : dans ce cas, une étape
// n'apparaît que si l'on touche son mot. On peut aussi jouer sans itinéraire.
//
// Ce module gère la partie et son encart. Les réglages sont dans setup.js, les
// résultats dans progress.js ; main.js ouvre le plateau et masque les lieux.

import * as progress from './progress.js';
import { button, el } from '../ui/dom.js';

const SAVED_KEY = 'palais.wordGame.current';
const SAVED_FOR = 12 * 3_600_000; // ms : après cela, reprendre une partie interrompue n'a plus de sens
const SAVE_EVERY = 5000;          // ms, pendant que le chrono tourne

// Ce qui fait gagner chaque étoile d'un quartier (voir progress.starsOf)
const GOALS = ['90 % des mots avec les étapes visibles', '90 % des mots avec les étapes masquées', '90 % des mots un autre jour'];

// La technique en quelques phrases, une à la fois, pendant que le plateau se charge.
const TIPS = [
  'Exagérez : un objet géant, en feu ou qui chante se retient mieux qu’un objet simplement posé là.',
  'Faites agir l’objet sur le lieu : il casse la vitre, bloque la porte, tombe du toit.',
  'Une seule image par étape, toujours au même endroit précis.',
  'Avant de toucher « J’ai terminé », refaites tout le chemin dans votre tête.',
  'Ajoutez un bruit, une odeur ou une émotion à chaque image.',
  'Une étape perd souvent son mot ? Remplacez-la par un endroit plus marquant.',
  'Changez de secteur d’une liste à l’autre : les anciennes images ont le temps de s’effacer.',
];

/**
 * @param {{
 *   box: HTMLElement,    // l'encart de la partie (sur le plateau)
 *   board: { showSteps: Function, goToStep: Function, overview: Function },  // le plateau (cityView.js)
 *   onStart: (quarter: { code: number, name: string }, options: { wait: boolean }) => Promise<boolean>,
 *     // ouvre le plateau ; wait : attendre qu'il soit affiché. false : échec
 *   onExit: () => void,
 * }} options
 */
export function createWordGame({ box, board, onStart, onExit }) {
  let game = null;       // la partie en cours (voir play), ou null
  let current = null;    // rang du mot que l'on regarde, ou que l'on juge
  let looking = null;    // rang de l'étape ouverte sur le plateau
  let minimized = false; // encart réduit, pour mieux voir le plateau
  let timer = null;
  let savedAt = 0;
  let bank = null;       // les ~2000 mots, chargés au premier lancement
  let tip = Math.floor(Math.random() * TIPS.length);

  // --- Commencer ----------------------------------------------------------------

  /**
   * Une nouvelle liste, tirée au hasard.
   * @param {{ quarter: object, count: number, timeLimit: number, route: string, steps: object[] }} options
   *   timeLimit : en secondes, 0 = sans limite
   */
  async function start({ quarter, count, timeLimit, route, steps }) {
    try {
      bank ??= (await import('./words.js')).default;
    } catch (err) {
      console.error(err);
      alert('La liste de mots n’a pas pu être chargée.');
      return;
    }
    await play({ kind: 'new', quarter, route, timeLimit, words: drawWords(count), steps: steps.slice(0, count) });
  }

  /** Une liste gardée, à réciter sans la revoir. */
  const recite = (list, quarter) => play({
    kind: 'later', quarter, route: list.route, timeLimit: 0, words: list.words, steps: list.steps, list, phase: 'recall',
  });

  /** La partie interrompue par la fermeture de l'appli (voir saved). */
  const resume = () => {
    const last = saved();
    return last && play(last);
  };

  async function play({ phase = 'memorize', quarter, ...rest }) {
    const mine = {
      id: crypto.randomUUID(),
      results: rest.words.map(() => null), // pour chaque mot : null (caché), 'shown', 'ok' ou 'miss'
      elapsed: 0,        // secondes passées à mémoriser
      timedOut: false,
      list: null,        // la liste gardée que l'on récite, telle qu'elle était avant
      kept: null,        // la liste gardée à la fin de cette partie
      ...rest,
      quarter: { code: quarter.code, name: quarter.name },
      phase: 'loading',
    };
    clearInterval(timer);
    game = mine;
    current = looking = null;
    minimized = false;
    tip = (tip + 1) % TIPS.length;
    render();
    const ok = await onStart(mine.quarter, { wait: mine.steps.length > 0 });
    if (game !== mine) return; // partie quittée pendant le chargement
    if (!ok) stop(); // le plateau affiche lui-même le message d'erreur
    else if (phase === 'recall') recall();
    else memorize();
  }

  /** Des mots différents, tirés au hasard, sans ceux des listes gardées. */
  function drawWords(count) {
    const taken = new Set(progress.lists().flatMap((list) => list.words));
    const left = bank.filter((word) => !taken.has(word));
    // Mélange de Fisher-Yates, arrêté dès qu'on a assez de mots.
    const n = Math.min(count, left.length);
    for (let i = 0; i < n; i++) {
      const j = i + Math.floor(Math.random() * (left.length - i));
      [left[i], left[j]] = [left[j], left[i]];
    }
    return left.slice(0, n);
  }

  // --- Reprendre une partie interrompue -----------------------------------------------
  //
  // Sur téléphone, le système ferme volontiers une appli passée en arrière-plan.
  // On garde donc la partie en cours dans le navigateur, jusqu'à son score.

  function save() {
    if (game.phase === 'loading') return; // rien de neuf à garder
    if (game.phase === 'done') {
      dropSaved();
      return;
    }
    savedAt = Date.now();
    try {
      localStorage.setItem(SAVED_KEY, JSON.stringify({ ...game, elapsed: spent(), savedAt }));
    } catch { /* stockage indisponible : tant pis */ }
  }
  document.addEventListener('visibilitychange', () => {
    if (game && document.visibilityState === 'hidden') save();
  });

  /** La partie interrompue à reprendre, s'il y en a une. */
  function saved() {
    try {
      const last = JSON.parse(localStorage.getItem(SAVED_KEY));
      const fresh = last && Date.now() - last.savedAt < SAVED_FOR;
      return fresh && last.words.length > 0 && last.results.length === last.words.length && last.quarter.code ? last : null;
    } catch {
      return null;
    }
  }
  function dropSaved() {
    try { localStorage.removeItem(SAVED_KEY); } catch { /* rien à effacer */ }
  }

  // --- La partie ----------------------------------------------------------------

  /** Secondes passées à mémoriser jusqu'ici. */
  const spent = () => (game.phase === 'memorize' ? (Date.now() - game.startedAt) / 1000 : game.elapsed);

  function memorize() {
    game.phase = 'memorize';
    game.startedAt = Date.now() - game.elapsed * 1000;
    current = looking = null;
    clearInterval(timer);
    timer = setInterval(tick, 250);
    refresh();
  }

  /** Chaque quart de seconde : on met à jour le chrono, et on arrête si le temps est écoulé. */
  function tick() {
    if (game.timeLimit > 0 && spent() >= game.timeLimit) {
      game.timedOut = true;
      recall();
      return;
    }
    const clock = box.querySelector('.wg-clock');
    if (clock) clock.textContent = clockText();
    if (Date.now() - savedAt > SAVE_EVERY) save();
  }
  function clockText() {
    return game.timeLimit > 0 ? `⏳ ${formatTime(Math.ceil(game.timeLimit - spent()))}` : `⏱ ${formatTime(Math.floor(spent()))}`;
  }

  function recall() {
    clearInterval(timer);
    game.elapsed = Math.min(spent(), game.timeLimit || Infinity);
    game.phase = 'recall';
    current = nextHidden();
    looking = null;
    minimized = false;
    // Tout le chemin d'un coup d'œil : ensuite, la vue ne bouge que si vous la bougez.
    if (game.steps.length > 0) board.overview();
    refresh();
  }

  /** Le prochain mot encore caché : après le n° `from`, sinon depuis le début. */
  function nextHidden(from = 0) {
    const after = game.results.indexOf(null, from);
    const i = after === -1 ? game.results.indexOf(null) : after;
    return i === -1 ? null : i;
  }

  /** Dévoile un mot. Le plateau ne va pas voir son étape : ce serait une distraction, et un indice pour la suite. */
  function reveal(i) {
    game.results[i] ??= 'shown';
    current = i;
    refresh();
  }
  function revealAll() {
    game.results = game.results.map((r) => r ?? 'shown');
    current = null;
    refresh();
  }
  function judge(i, result) {
    game.results[i] = result;
    // On passe au mot suivant, sauf si l'on corrigeait une ligne plus haut pendant qu'un autre attend son jugement.
    if (current === i || game.results[current] !== 'shown') current = nextHidden(i);
    finishIfJudged();
    refresh();
  }
  /** Après « Tout dévoiler » : on a marqué les ratés, le reste est juste. */
  function judgeRest() {
    game.results = game.results.map((r) => (r === 'shown' ? 'ok' : r));
    finishIfJudged();
    refresh();
  }

  function finishIfJudged() {
    if (!game.results.every((r) => r === 'ok' || r === 'miss')) return;
    game.phase = 'done';
    game.finishedAt = Date.now();
    current = looking = null;
    record();
  }

  const okCount = () => game.results.filter((r) => r === 'ok').length;

  /** Enregistre le résultat, ou le corrige : la même partie garde le même id. */
  function record() {
    const { id, kind, quarter, route, steps, results, elapsed } = game;
    progress.saveGame({
      id, kind, route, quarter: quarter.code, at: game.finishedAt,
      marks: results.map((r) => (r === 'ok' ? '1' : '0')).join(''),
      keys: steps.map((step) => step.id), seconds: Math.round(elapsed),
    });
    if (kind === 'later') game.kept = progress.recited(game.list, okCount() / results.length);
  }

  /** Partie finie : on s'était trompé en jugeant ce mot. */
  function correct(i) {
    game.results[i] = game.results[i] === 'ok' ? 'miss' : 'ok';
    record();
    refresh();
  }

  function toggleKeep() {
    if (game.kept) {
      progress.forget(game.kept.id);
      game.kept = null;
    } else {
      game.kept = progress.keep({ ...game, quarter: game.quarter.code });
    }
    refresh();
  }

  /** Encore une partie sur le même plateau. */
  function again(kind) {
    const words = kind === 'new' ? drawWords(game.words.length) : game.words;
    game = {
      ...game, id: crypto.randomUUID(), kind, words, results: words.map(() => null),
      elapsed: 0, timedOut: false, list: null, kept: kind === 'new' ? null : game.kept,
    };
    if (game.steps.length > 0) board.overview();
    memorize();
  }

  function stop() {
    if (!game) return;
    clearInterval(timer);
    // Plateau jamais ouvert (pas de connexion…) : une partie à reprendre le reste.
    if (game.phase !== 'loading') dropSaved();
    game = null;
    box.hidden = true;
    onExit();
  }

  /** Quitte la partie, après confirmation si elle n'est pas finie. Vaut false si l'on préfère rester. */
  function leave() {
    if (game?.phase === 'memorize' || game?.phase === 'recall') {
      const text = game.kind === 'later' ? 'Quitter ? La liste restera à réciter.' : 'Quitter cette partie ? La liste sera perdue.';
      if (!confirm(text)) return false;
    }
    stop();
    return true;
  }

  // --- Les étapes sur le plateau -----------------------------------------------------

  /** Le plateau, l'encart et la copie de sauvegarde suivent l'état de la partie. */
  function refresh() {
    showRoute();
    render();
    save();
  }

  /** Affiche les étapes, selon le réglage et l'avancement de la partie. */
  function showRoute() {
    const { steps, words, results, route, phase } = game;
    if (steps.length === 0) return;
    const seen = (i) => phase === 'memorize' || results[i] !== null; // ce mot est-il connu du joueur ?
    const shown = (i) => i === looking || (phase !== 'memorize' && seen(i));
    board.showSteps({
      steps,
      selectedId: steps[looking]?.id ?? null,
      shownIds: route === 'hidden' ? new Set(steps.filter((_, i) => shown(i)).map((step) => step.id)) : null,
      words: new Map(steps.map((step, i) => [step.id, seen(i) ? words[i] : ''])),
      onTap(id) {
        const i = steps.findIndex((step) => step.id === id);
        looking = i === -1 ? null : i;
        // Pendant la vérification, regarder une étape ne change pas le mot que l'on juge.
        if (phase !== 'recall') current = looking;
        refresh();
      },
    });
  }

  /** Va voir l'étape du mot n° i. walk : à pied, depuis la précédente. */
  function visit(i, walk = false) {
    current = i;
    looking = game.steps[i] ? i : null;
    refresh();
    if (game.steps[i]) board.goToStep(game.steps[i].id, { walk });
  }

  // --- L'encart -----------------------------------------------------------------
  //
  // On le reconstruit à chaque changement. Il a trois parties : la barre de titre,
  // le contenu, qui défile, et un pied toujours visible, avec les boutons du moment.
  // Encart réduit : il reste la barre et le pied, le plateau prend toute la place.

  let previousPhase = null;
  function render() {
    box.hidden = game === null;
    if (!game) return;
    const { phase } = game;
    const body = minimized ? null : el('div', 'training-body');
    const foot = phase === 'loading' ? null : el('div', `wg-foot is-${phase}`);
    if (body) ({ loading: fillLoading, memorize: fillMemorize, recall: fillRecall, done: fillDone })[phase](body);
    if (foot) ({ memorize: memorizeButtons, recall: recallButtons, done: doneButtons })[phase](foot);

    // On garde la position de défilement : dévoiler le 30e mot ne doit pas
    // ramener la liste tout en haut.
    const scroll = box.querySelector('.training-body')?.scrollTop ?? 0;
    box.classList.toggle('is-minimized', minimized);
    box.replaceChildren(...[head(), body, foot].filter(Boolean));
    if (body) {
      if (phase === previousPhase) body.scrollTop = scroll;
      body.querySelector('.is-current')?.scrollIntoView({ block: 'nearest' });
    }
    previousPhase = phase;
  }

  function head() {
    const { phase, kind, quarter } = game;
    const titles = { recall: kind === 'later' ? 'Récitation · ' : 'Vérification · ', done: 'Résultat · ' };
    const tools = el('div', 'wg-tools');
    if (phase === 'memorize') tools.append(el('span', 'wg-clock', clockText()));
    tools.append(
      button(minimized ? 'Afficher' : 'Réduire', () => { minimized = !minimized; render(); }, 'btn btn-small btn-quiet'),
      button('Quitter', leave, 'btn btn-small btn-quiet'),
    );
    const bar = el('div', 'training-head');
    bar.append(el('strong', '', `${titles[phase] ?? ''}${quarter.name}`), tools);
    return bar;
  }

  function fillLoading(body) {
    body.append(el('p', 'hint', 'Chargement du quartier…'), el('p', 'wg-tip', `💡 ${TIPS[tip]}`));
  }

  function fillMemorize(body) {
    const { words, steps } = game;
    body.append(el('p', 'hint', steps.length > 0
      ? `${words.length} mots, dans l’ordre. Avancez avec ▶ et déposez chaque mot à son étape.`
      : `${words.length} mots, dans l’ordre. Déposez-les un par un dans le quartier, en suivant votre chemin.`));
    const list = el('ol', 'wg-list');
    if (words.length > 12 && steps.length === 0) list.classList.add('wg-columns');
    words.forEach((word, i) => {
      const item = el('li', i === current ? 'is-current' : '');
      if (steps[i]) item.append(stepLine(i, word));
      else item.textContent = word;
      list.append(item);
    });
    body.append(list);
  }

  function memorizeButtons(foot) {
    if (game.steps.length > 0) {
      const back = button('◀', () => visit(current - 1), 'btn', 'Mot précédent');
      const forth = button('▶', () => (current === null ? visit(0) : visit(current + 1, true)), 'btn', 'Mot suivant');
      back.disabled = !(current > 0);
      forth.disabled = current === game.words.length - 1;
      foot.append(back, el('span', 'wg-rank', current === null ? 'Parcourir' : `${current + 1} / ${game.words.length}`), forth);
    }
    foot.append(button('J’ai terminé ✓', recall, 'btn btn-primary'));
  }

  function fillRecall(body) {
    const { words, steps, results, route, kind, timedOut, list } = game;
    const count = (what) => results.filter((r) => r === what).length;
    const untouched = results.every((r) => r === null);
    if (untouched) {
      if (timedOut) body.append(el('p', 'wg-timeout', 'Temps écoulé !'));
      const since = kind === 'later' ? `${words.length} mots appris ${progress.describeDay(progress.dayOf(list.learnedAt))}. ` : '';
      const hint = el('p', 'hint', `${since}Récitez la liste de mémoire, dans l’ordre. Puis dévoilez chaque mot et jugez-vous. `);
      // Touché « J'ai terminé » par erreur : on peut encore revenir en arrière.
      if (kind !== 'later' && !timedOut) hint.append(button('↩ Revoir la liste', memorize, 'wg-link'));
      body.append(hint);
    } else {
      body.append(el('p', 'training-step', `✓ ${count('ok')} · ✗ ${count('miss')} · ${count(null) + count('shown')} à vérifier`));
    }

    const rows = el('ol', 'wg-recall');
    words.forEach((word, i) => {
      const item = el('li', results[i] ? `is-${results[i]}` : '');
      item.classList.toggle('is-current', i === current);
      if (results[i] === null) {
        const hidden = button(`${i + 1}. • • •`, () => reveal(i), 'wg-hidden');
        // Étapes visibles : leur nom sert d'indice. Masquées : à vous de le retrouver.
        if (steps[i] && route === 'shown') hidden.append(el('small', '', steps[i].name));
        item.append(hidden);
      } else {
        const row = el('span', 'wg-judge');
        row.append(
          button('✓', () => judge(i, 'ok'), `btn btn-small training-ok${results[i] === 'ok' ? ' is-on' : ''}`, 'Je l’avais'),
          button('✗', () => judge(i, 'miss'), `btn btn-small training-miss${results[i] === 'miss' ? ' is-on' : ''}`, 'Raté'),
        );
        item.append(stepLine(i, `${i + 1}. ${word}`, false), row);
      }
      rows.append(item);
    });
    body.append(rows);
  }

  function recallButtons(foot) {
    const { words, steps, results } = game;
    if (current !== null && results[current] === 'shown') {
      // Le mot vient d'être dévoilé : à vous de juger.
      const i = current;
      const answer = el('p', 'wg-answer');
      answer.append(el('b', '', String(i + 1)), el('strong', '', words[i]), el('small', '', steps[i]?.name ?? ''));
      foot.append(answer, button('✗ Raté', () => judge(i, 'miss'), 'btn training-miss'), button('✓ Je l’avais', () => judge(i, 'ok'), 'btn training-ok'));
      return;
    }
    const next = current !== null && results[current] === null ? current : nextHidden();
    if (next !== null) {
      foot.append(button(`Dévoiler le n° ${next + 1}`, () => reveal(next), 'btn btn-primary'), button('Tout dévoiler', revealAll, 'btn'));
      return;
    }
    foot.append(el('p', 'hint', 'Touchez ✗ à côté des mots ratés, puis :'), button('✓ Tout le reste est juste', judgeRest, 'btn btn-primary'));
  }

  function fillDone(body) {
    const { words, results, elapsed, kind, timedOut } = game;
    const ok = okCount(), n = words.length;
    body.append(el('p', 'training-score', `${ok} / ${n} retrouvé${ok > 1 ? 's' : ''}`));
    if (kind !== 'later') {
      const pace = `${formatTime(Math.round(elapsed))} pour mémoriser, soit ${Math.max(1, Math.round(elapsed / n))} s par mot`;
      body.append(el('p', 'training-step', `${pace}${timedOut ? ' (temps écoulé)' : ''}.`));
    }
    for (const line of verdict(ok, n)) body.append(el('p', 'wg-verdict', line));

    const rows = el('ol', 'wg-recall');
    words.forEach((word, i) => {
      const item = el('li', `is-${results[i]}`);
      item.classList.toggle('is-current', i === current);
      const right = results[i] === 'ok';
      item.append(stepLine(i, `${i + 1}. ${word}`), button(right ? '✓' : '✗', () => correct(i), 'wg-mark', right ? 'Juste. Corriger : raté' : 'Raté. Corriger : juste'));
      rows.append(item);
    });
    body.append(rows);
  }

  /** Ce que ce résultat veut dire : record, étoile, prochain rappel. */
  function verdict(ok, n) {
    const { id, kind, quarter, elapsed, kept, steps } = game;
    const lines = [];
    if (kind === 'later') {
      if (!kept) lines.push('Tous les rappels sont passés : cette liste est sue.');
      else if (kept.stage > 0) lines.push(`Elle tient. Prochain rappel ${progress.describeDay(kept.due)}.`);
      else lines.push(`Elle s’efface : revoyez-la maintenant, elle reviendra ${progress.describeDay(kept.due)}.`);
    } else if (kind === 'new') {
      const best = progress.bestOf({ quarter: quarter.code, count: n, except: id });
      if (best && ok > best.ok) lines.push(`🏆 Record battu ! L’ancien : ${best.ok} / ${n}.`);
      else if (best && ok === best.ok && Math.round(elapsed) < best.seconds) lines.push(`🏆 Aussi bien que votre record, et plus vite (${formatTime(best.seconds)} avant).`);
      else if (best) lines.push(`Votre record ici : ${best.ok} / ${n} en ${formatTime(best.seconds)}.`);
    }
    const before = progress.starsOf(quarter.code, { except: id }), stars = progress.starsOf(quarter.code);
    if (stars.some((on, i) => on && !before[i])) {
      const next = stars.indexOf(false);
      lines.push(`${progress.starText(stars)} Nouvelle étoile ! ${next === -1 ? `${quarter.name} est à vous.` : `La suivante : ${GOALS[next]}.`}`);
    }
    if (kind !== 'later' && kept) {
      lines.push(`Gardée : elle reviendra ${progress.describeDay(kept.due)}, puis de plus en plus tard.${steps.length > 0 ? ' D’ici là, changez de secteur, pour ne pas mélanger.' : ''}`);
    } else if (kind === 'new' && ok < n && steps.length > 0) {
      lines.push('Touchez un mot raté pour revoir son étape et lui trouver une image plus forte.');
    }
    return lines;
  }

  function doneButtons(foot) {
    if (game.kind === 'later') {
      foot.append(button('Revoir la liste', () => again('again'), 'btn'));
      if (game.kept) foot.append(button('Ne plus la garder', () => { progress.forget(game.kept.id); stop(); }, 'btn'));
      foot.append(button('Terminer', stop, 'btn btn-primary'));
      return;
    }
    // Une liste gardée occupe le chemin : une nouvelle, au même endroit, la brouillerait.
    const { kept } = game;
    if (!kept) foot.append(button('Nouvelle liste', () => again('new'), 'btn btn-primary'));
    foot.append(
      button('Même liste', () => again('again'), 'btn'),
      button(kept ? `✓ Gardée pour ${progress.describeDay(kept.due)}` : '📅 Garder pour demain', toggleKeep, `btn${kept ? ' is-active' : ''}`),
      button('Terminer', stop, kept ? 'btn btn-primary' : 'btn'),
    );
  }

  /** Un mot et le nom de son étape. canVisit : le toucher montre l'étape sur le plateau. */
  function stepLine(i, text, canVisit = true) {
    const { steps, route, phase } = game;
    const line = steps[i] && canVisit ? button('', () => visit(i), 'wg-step') : el('div', 'wg-step is-still');
    line.append(el('span', '', text));
    // Itinéraire masqué : pendant la mémorisation, le nom n'apparaît que sur demande.
    if (steps[i] && (route === 'shown' || phase !== 'memorize' || i === current)) line.append(el('small', '', steps[i].name));
    return line;
  }

  return { start, recite, resume, saved, dropSaved, stop, leave, isActive: () => game !== null };
}

/** 125 → « 2:05 » */
function formatTime(seconds) {
  const s = Math.max(0, seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
