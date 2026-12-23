// Entraînement « liste de mots » : mémoriser des mots tirés au hasard dans un
// quartier vide, avec la méthode des lieux.
//
// Déroulement :
//   1. Réglages (panneau de gauche) : nombre de mots, temps limite ou non,
//      secteur. Le plateau du secteur s'ouvre, vide : vos lieux sont masqués.
//   2. 'memorize' : la liste s'affiche, dans l'ordre. Vous la « déposez » en
//      pensée dans le quartier. Fin quand vous cliquez « J'ai terminé » ou
//      quand le temps est écoulé.
//   3. 'recall' : la liste est cachée. Vous la récitez de mémoire, puis vous
//      dévoilez chaque mot d'un clic et vous jugez vous-même : ✓ ou ✗.
//   4. 'done' : le score et le temps passé à mémoriser.
//
// L'itinéraire (itinerary/) donne une étape à chaque mot. Il est visible sur le
// plateau, ou masqué quand on le connaît par cœur : dans ce cas, une étape
// n'apparaît que si l'on touche son mot. On peut aussi jouer sans itinéraire.
//
// Ce module gère les réglages, la partie et son encart. main.js s'occupe du
// reste : ouvrir le plateau du secteur et masquer les lieux.

import { loadQuarters, fillQuarterSelect } from '../city3d/quarters.js';
import * as itineraries from '../itinerary/itineraries.js';

const SETTINGS_KEY = 'palais.wordGame';

/**
 * @param {{
 *   setup: HTMLElement,  // la section des réglages (panneau de gauche)
 *   box: HTMLElement,    // l'encart de la partie (sur le plateau)
 *   board: { showSteps: Function, goToStep: Function },  // étapes sur le plateau (cityView.js)
 *   onStart: (quarter: { code: number, name: string }, options: { wait: boolean }) => Promise<boolean>,
 *     // ouvre le plateau ; wait : attendre qu'il soit affiché. false : échec
 *   onEditRoute: (quarter: object, options: { count: number, start: (() => void) | null }) => void,
 *   onExit: () => void,
 * }} options
 */
export function createWordGame({ setup, box, board, onStart, onEditRoute, onExit }) {
  const countSelect = setup.querySelector('#wg-count');
  const timeSelect = setup.querySelector('#wg-time');
  const quarterSelect = setup.querySelector('#wg-quarter');
  const routeSelect = setup.querySelector('#wg-route');
  const routeInfo = setup.querySelector('#wg-route-info');
  const routeBtn = setup.querySelector('#wg-route-edit');
  const startBtn = setup.querySelector('#wg-start');

  let quarters = [];
  let words = [];        // la liste à retenir, dans l'ordre
  let results = [];      // pour chaque mot : null (caché), 'shown', 'ok' ou 'miss'
  let route = 'none';    // 'shown' | 'hidden' | 'none' : les étapes sur le plateau
  let steps = [];        // une étape par mot (il peut en manquer)
  let current = null;    // rang du mot dont on regarde l'étape
  let phase = null;      // null | 'loading' | 'memorize' | 'recall' | 'done'
  let quarter = null;
  let timeLimit = 0;     // en secondes ; 0 = sans limite
  let startedAt = 0;
  let memorizeTime = 0;  // secondes passées à mémoriser
  let timer = null;
  let timedOut = false;
  let minimized = false; // encart réduit, pour mieux voir le plateau
  let bank = null;       // les ~2000 mots, chargés au premier lancement

  // --- Réglages -----------------------------------------------------------------

  restoreSettings();
  loadQuarters().then((list) => {
    quarters = list;
    fillQuarterSelect(quarterSelect, quarters);
    restoreSettings(); // le secteur choisi la dernière fois
    renderRouteInfo();
  }).catch(() => {
    quarterSelect.replaceChildren(new Option('Quartiers indisponibles', ''));
  });

  function restoreSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
      if (saved.count) countSelect.value = String(saved.count);
      if (saved.time !== undefined) timeSelect.value = String(saved.time);
      if (saved.route) routeSelect.value = saved.route;
      if (saved.quarter && quarters.some((q) => q.code === saved.quarter)) quarterSelect.value = String(saved.quarter);
    } catch { /* réglages illisibles : on garde ceux par défaut */ }
  }
  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        count: Number(countSelect.value),
        time: Number(timeSelect.value),
        quarter: Number(quarterSelect.value),
        route: routeSelect.value,
      }));
    } catch { /* stockage indisponible : tant pis */ }
  }

  const chosenQuarter = () => quarters.find((q) => q.code === Number(quarterSelect.value));

  /** « 20 étapes » ou « Pas encore d'itinéraire », selon le secteur choisi. */
  function renderRouteInfo() {
    const chosen = chosenQuarter();
    const n = chosen ? itineraries.get(chosen.code).length : 0;
    routeInfo.textContent = n > 0 ? `${n} étape${n > 1 ? 's' : ''} enregistrée${n > 1 ? 's' : ''}` : 'Pas encore d’itinéraire ici';
    routeBtn.textContent = n > 0 ? 'Modifier' : 'Préparer';
    routeBtn.disabled = !chosen;
    routeInfo.parentElement.hidden = routeSelect.value === 'none';
  }
  quarterSelect.addEventListener('change', renderRouteInfo);
  routeSelect.addEventListener('change', renderRouteInfo);
  itineraries.subscribe(renderRouteInfo);
  renderRouteInfo();

  routeBtn.addEventListener('click', () => {
    const chosen = chosenQuarter();
    if (!chosen) return;
    saveSettings();
    onEditRoute(chosen, { count: Number(countSelect.value), start: null });
  });

  startBtn.addEventListener('click', () => {
    const chosen = chosenQuarter();
    if (!chosen) return;
    if (phase !== null) {
      if (!confirm('Abandonner la partie en cours et en commencer une nouvelle ?')) return;
      stop();
    }
    saveSettings();
    const count = Number(countSelect.value);
    // Une étape par mot : s'il en manque, on passe d'abord par l'itinéraire.
    if (routeSelect.value !== 'none' && itineraries.get(chosen.code).length < count) {
      onEditRoute(chosen, { count, start: () => start(chosen) });
    } else {
      start(chosen);
    }
  });

  async function start(chosen) {
    startBtn.disabled = true;
    try {
      bank ??= (await import('./words.js')).default;
    } catch (err) {
      console.error(err);
      alert('La liste de mots n’a pas pu être chargée.');
      return;
    } finally {
      startBtn.disabled = false;
    }
    quarter = chosen;
    timeLimit = Number(timeSelect.value) * 60;
    route = routeSelect.value;
    words = pickRandom(bank, Number(countSelect.value));
    steps = route === 'none' ? [] : itineraries.get(quarter.code).slice(0, words.length);
    const game = words; // pour reconnaître cette partie après l'attente
    phase = 'loading';
    minimized = false;
    render();
    const ok = await onStart(quarter, { wait: route !== 'none' });
    if (phase !== 'loading' || words !== game) return; // partie quittée pendant le chargement
    if (ok) memorize();
    else stop(); // le plateau affiche lui-même le message d'erreur
  }

  /** n mots différents, tirés au hasard (mélange de Fisher-Yates, arrêté à n). */
  function pickRandom(list, n) {
    const copy = list.slice();
    const count = Math.min(n, copy.length);
    for (let i = 0; i < count; i++) {
      const j = i + Math.floor(Math.random() * (copy.length - i));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.slice(0, count);
  }

  // --- La partie ----------------------------------------------------------------

  function memorize() {
    phase = 'memorize';
    current = null;
    results = words.map(() => null);
    timedOut = false;
    minimized = false;
    startedAt = Date.now();
    clearInterval(timer);
    timer = setInterval(tick, 250);
    showRoute();
    render();
  }

  // --- Les étapes sur le plateau -----------------------------------------------------

  /** Affiche les étapes, selon le réglage et l'avancement de la partie. */
  function showRoute() {
    if (route === 'none') return;
    const seen = (i) => phase === 'memorize' || results[i] !== null; // ce mot est-il connu du joueur ?
    const shownIds = new Set(steps.filter((_, i) => i === current || (phase !== 'memorize' && seen(i))).map((step) => step.id));
    board.showSteps({
      steps,
      selectedId: steps[current]?.id ?? null,
      shownIds: route === 'hidden' ? shownIds : null,
      words: new Map(steps.map((step, i) => [step.id, seen(i) ? words[i] : ''])),
      onTap(id) {
        const i = steps.findIndex((step) => step.id === id);
        current = i === -1 ? null : i;
        showRoute();
        render();
        box.querySelector('.is-current')?.scrollIntoView({ block: 'nearest' });
      },
    });
  }

  /** Va voir l'étape du mot n° i. */
  function visit(i) {
    if (!steps[i]) return;
    current = i;
    showRoute();
    render();
    board.goToStep(steps[i].id);
  }

  /** Chaque quart de seconde : on met à jour le chrono, et on arrête si le temps est écoulé. */
  function tick() {
    const elapsed = (Date.now() - startedAt) / 1000;
    if (timeLimit > 0 && elapsed >= timeLimit) {
      timedOut = true;
      recall();
      return;
    }
    const clock = box.querySelector('.wg-clock');
    if (clock) clock.textContent = clockText();
  }

  function clockText() {
    const elapsed = (Date.now() - startedAt) / 1000;
    return timeLimit > 0 ? `⏳ ${formatTime(Math.ceil(timeLimit - elapsed))}` : `⏱ ${formatTime(Math.floor(elapsed))}`;
  }

  function recall() {
    clearInterval(timer);
    timer = null;
    memorizeTime = Math.min((Date.now() - startedAt) / 1000, timeLimit || Infinity);
    phase = 'recall';
    current = null;
    minimized = false;
    showRoute();
    // Tout le chemin d'un coup d'œil : ensuite, la vue ne bouge plus que si vous la bougez.
    if (steps.length > 0) board.overview();
    render();
  }

  /** Dévoile un mot. Le plateau ne va pas voir son étape : ce serait une distraction, et un indice pour la suite. */
  function reveal(i) {
    if (results[i] === null) results[i] = 'shown';
    current = null;
    showRoute();
    render();
  }
  function judge(i, result) {
    results[i] = result;
    if (results.every((r) => r === 'ok' || r === 'miss')) phase = 'done';
    showRoute();
    render();
  }

  function stop() {
    if (phase === null) return;
    clearInterval(timer);
    timer = null;
    phase = null;
    box.hidden = true;
    onExit();
  }

  // --- L'encart -----------------------------------------------------------------
  //
  // On le reconstruit à chaque étape. Le texte passe par textContent.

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

  function render() {
    box.hidden = phase === null;
    if (phase === null) return;

    const head = el('div', 'training-head');
    const titles = { loading: quarter.name, memorize: `Mémorisez · ${quarter.name}` };
    const title = el('strong', '', titles[phase] ?? `Vérification · ${quarter.name}`);
    const tools = el('div', 'wg-tools');
    if (phase === 'memorize') tools.append(el('span', 'wg-clock', clockText()));
    tools.append(
      // Réduire l'encart : il ne reste que sa barre de titre, et tout le plateau est visible.
      button(minimized ? 'Afficher' : 'Réduire', () => { minimized = !minimized; render(); }, 'btn btn-small btn-quiet'),
      button('Quitter', () => {
        if (phase === 'done' || phase === 'loading' || confirm('Quitter cette partie ?')) stop();
      }, 'btn btn-small btn-quiet'),
    );
    head.append(title, tools);
    box.classList.toggle('is-minimized', minimized);
    if (minimized) {
      box.replaceChildren(head);
      return;
    }

    const body = el('div', 'training-body');
    if (phase === 'loading') {
      body.append(el('p', 'hint', 'Chargement du quartier…'));
    } else if (phase === 'memorize') {
      const how = steps.length > 0 ? 'Déposez chacun à son étape. Touchez un mot pour voir où.' : 'Déposez-les un par un dans le quartier, en suivant votre chemin.';
      body.append(el('p', 'hint', `${words.length} mots, dans l’ordre. ${how}`));
      const list = el('ol', 'wg-list');
      if (words.length > 12 && steps.length === 0) list.classList.add('wg-columns');
      words.forEach((word, i) => {
        const item = el('li', i === current ? 'is-current' : '');
        if (steps[i]) item.append(stepButton(i, word));
        else item.textContent = word;
        list.append(item);
      });
      body.append(list, button('J’ai terminé ✓', recall, 'btn btn-primary btn-small'));
    } else {
      const ok = results.filter((r) => r === 'ok').length;
      const miss = results.filter((r) => r === 'miss').length;
      if (phase === 'done') {
        body.append(el('p', 'training-score', `${ok} / ${words.length} retrouvé(s)`));
      } else {
        if (timedOut) body.append(el('p', 'wg-timeout', 'Temps écoulé !'));
        body.append(el('p', 'hint', 'Récitez la liste de mémoire, dans l’ordre. Puis touchez chaque mot pour le dévoiler, et jugez-vous.'));
        body.append(el('p', 'training-step', `✓ ${ok} · ✗ ${miss} · ${words.length - ok - miss} à vérifier`));
      }
      body.append(el('p', 'training-step', `Temps de mémorisation : ${formatTime(Math.round(memorizeTime))}`));

      const list = el('ol', 'wg-recall');
      words.forEach((word, i) => {
        const item = el('li', results[i] ? `is-${results[i]}` : '');
        item.classList.toggle('is-current', i === current);
        if (results[i] === null) {
          const hidden = button(`${i + 1}. • • •`, () => reveal(i), 'wg-hidden');
          // Étapes visibles : leur nom sert d'indice. Masquées : à vous de le retrouver.
          if (steps[i] && route === 'shown') hidden.append(el('small', '', steps[i].name));
          item.append(hidden);
        } else {
          // La partie finie, toucher un mot montre son étape sur le plateau. Pas avant.
          item.append(steps[i] ? stepButton(i, `${i + 1}. ${word}`, phase === 'done') : el('span', 'wg-word', `${i + 1}. ${word}`));
          if (phase !== 'done') {
            const row = el('span', 'wg-judge');
            row.append(
              button('✓', () => judge(i, 'ok'), `btn btn-small training-ok${results[i] === 'ok' ? ' is-on' : ''}`),
              button('✗', () => judge(i, 'miss'), `btn btn-small training-miss${results[i] === 'miss' ? ' is-on' : ''}`),
            );
            item.append(row);
          } else {
            item.append(el('span', 'wg-mark', results[i] === 'ok' ? '✓' : '✗'));
          }
        }
        list.append(item);
      });
      body.append(list);

      const row = el('div', 'row');
      if (phase === 'recall' && results.some((r) => r === null)) {
        row.append(button('Tout dévoiler', () => { results = results.map((r) => r ?? 'shown'); showRoute(); render(); }));
      }
      if (phase === 'done') {
        row.append(
          button('Nouvelle liste', () => { words = pickRandom(bank, words.length); memorize(); }, 'btn btn-primary btn-small'),
          button('Même liste', memorize),
          button('Terminer', stop),
        );
      }
      if (row.childElementCount) body.append(row);
    }
    // On garde la position de défilement : dévoiler le 30e mot ne doit pas
    // ramener la liste tout en haut.
    const scroll = box.querySelector('.training-body')?.scrollTop ?? 0;
    box.replaceChildren(head, body);
    if (phase === previousPhase) body.scrollTop = scroll;
    previousPhase = phase;
  }
  let previousPhase = null;

  /** Un mot et le nom de son étape. canVisit : le toucher montre l'étape sur le plateau. */
  function stepButton(i, text, canVisit = true) {
    const b = canVisit ? button('', () => visit(i), 'wg-step') : el('div', 'wg-step is-still');
    b.append(el('span', '', text));
    // Itinéraire masqué : pendant la mémorisation, le nom n'apparaît que sur demande.
    if (route === 'shown' || phase !== 'memorize' || i === current) b.append(el('small', '', steps[i].name));
    return b;
  }

  return {
    isActive: () => phase !== null,
    stop,
  };
}

/** 125 → « 2:05 » */
function formatTime(seconds) {
  const s = Math.max(0, seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
