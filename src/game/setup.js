// Les réglages de l'entraînement, dans l'onglet « Entraînement » du panneau :
// l'exercice, le secteur, le nombre de mots, le temps et l'itinéraire. Ils sont
// retenus dans le navigateur. Lancer la partie, c'est l'affaire de main.js.

import { fillQuarterSelect, loadQuarters } from '../city3d/quarters.js';
import * as itineraries from '../itinerary/itineraries.js';
import * as progress from './progress.js';

const SETTINGS_KEY = 'palais.wordGame';

const ABOUT = {
  words: 'Des mots tirés au hasard, à déposer sur un chemin dans la ville, puis à réciter.',
  places: 'Un nom de lieu : à vous de toucher l’endroit sur le plateau. 10 questions.',
};

/**
 * @param {HTMLElement} root
 * @param {{
 *   onStartWords: (quarter: object, options: { count: number, timeLimit: number, route: string }) => void,
 *   onStartPlaces: (quarter: object) => void,
 *   onEditRoute: (quarter: object, count: number) => void,
 *   onQuarter: (quarter: object, options: { show: boolean }) => void,  // secteur choisi ; show : le montrer sur la carte
 * }} handlers
 */
export function createTrainingSetup(root, handlers) {
  const $ = (sel) => root.querySelector(sel);
  const countSelect = $('#wg-count');
  const timeSelect = $('#wg-time');
  const quarterSelect = $('#wg-quarter');
  const routeSelect = $('#wg-route');
  const routeRow = $('.wg-route-row');
  const routeInfo = $('#wg-route-info');
  const routeBtn = $('#wg-route-edit');
  const note = $('#wg-note');
  const exerciseBtns = root.querySelectorAll('[data-exercise]');

  let quarters = [];
  let exercise = 'words'; // 'words' : liste de mots ; 'places' : « Où est… ? »

  // --- Retenir les réglages ---------------------------------------------------------

  function restore() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
      if (saved.count) countSelect.value = String(saved.count);
      if (saved.time !== undefined) timeSelect.value = String(saved.time);
      if (saved.route) routeSelect.value = saved.route;
      if (saved.exercise in ABOUT) exercise = saved.exercise;
      return saved.quarter;
    } catch {
      return undefined; // réglages illisibles : on garde ceux par défaut
    }
  }
  function remember() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        exercise,
        count: Number(countSelect.value),
        time: Number(timeSelect.value),
        quarter: Number(quarterSelect.value),
        route: routeSelect.value,
      }));
    } catch { /* stockage indisponible : tant pis */ }
  }

  const lastQuarter = restore();
  loadQuarters().then((list) => {
    quarters = list;
    fillQuarters();
    if (quarters.some((q) => q.code === lastQuarter)) quarterSelect.value = String(lastQuarter);
    render();
    handlers.onQuarter(chosen(), { show: false });
  }).catch(() => {
    quarterSelect.replaceChildren(new Option('Quartiers indisponibles', ''));
  });

  // --- Le secteur ---------------------------------------------------------------------

  const chosen = () => quarters.find((q) => q.code === Number(quarterSelect.value));

  /** Les 80 quartiers. Ceux où l'on s'est déjà entraîné passent en tête, avec leurs étoiles. */
  function fillQuarters() {
    if (quarters.length === 0) return;
    const before = quarterSelect.value;
    fillQuarterSelect(quarterSelect, quarters);
    const used = usedQuarters();
    if (used.length > 0) {
      const group = document.createElement('optgroup');
      group.label = 'Vos secteurs';
      group.append(...used.map((q) => new Option(`${q.name} ${progress.starText(progress.starsOf(q.code))}`, String(q.code))));
      quarterSelect.prepend(group);
    }
    if (before) quarterSelect.value = before;
  }

  /** Du plus récent au plus ancien. */
  function usedQuarters() {
    const last = new Map(Object.keys(itineraries.all()).map((code) => [Number(code), 0]));
    for (const g of progress.all().games) last.set(g.quarter, g.at);
    return [...last].sort((a, b) => b[1] - a[1]).map(([code]) => quarters.find((q) => q.code === code)).filter(Boolean);
  }

  /** Choisit un secteur depuis ailleurs : la carte, ou le tableau des progrès. */
  function choose(code, { show = false } = {}) {
    quarterSelect.value = String(code);
    remember();
    render();
    if (chosen()) handlers.onQuarter(chosen(), { show });
  }
  quarterSelect.addEventListener('change', () => choose(quarterSelect.value, { show: true }));

  // --- L'affichage --------------------------------------------------------------------

  function render() {
    const words = exercise === 'words';
    for (const b of exerciseBtns) b.setAttribute('aria-checked', String(b.dataset.exercise === exercise));
    for (const node of root.querySelectorAll('[data-for="words"]')) node.hidden = !words;
    $('#wg-about').textContent = ABOUT[exercise];

    const quarter = chosen();
    routeBtn.disabled = !quarter;
    if (words) {
      const steps = quarter ? itineraries.get(quarter.code) : [];
      const tries = progress.triesOf('steps');
      const weak = steps.filter((step) => progress.isWeak(tries.get(step.id))).length;
      routeInfo.textContent = steps.length === 0 ? 'Pas encore d’itinéraire ici'
        : `${plural(steps.length, 'étape')} enregistrée${steps.length > 1 ? 's' : ''}${weak > 0 ? `, dont ${plural(weak, 'fragile')}` : ''}`;
      routeBtn.textContent = steps.length > 0 ? 'Modifier' : 'Préparer';
      routeRow.hidden = routeSelect.value === 'none';
    }
    note.textContent = quarter ? (words ? wordsNote(quarter) : placesNote(quarter)) : '';
    note.hidden = note.textContent === '';
  }

  /** Deux listes sur le même chemin se mélangent : on prévient avant. */
  function wordsNote(quarter) {
    const list = routeSelect.value === 'none' ? null : progress.listIn(quarter.code);
    if (!list) return '';
    const when = list.due <= progress.today() ? 'aujourd’hui' : progress.describeDay(list.due);
    return `⚠ Une liste gardée occupe déjà ce chemin (à réciter ${when}). Prenez plutôt un autre secteur, pour ne pas mélanger.`;
  }
  function placesNote(quarter) {
    const known = [...progress.triesOf('places', quarter.code).values()].filter((marks) => marks.endsWith('1')).length;
    return known > 0 ? `${plural(known, 'lieu', 'lieux')} déjà retrouvé${known > 1 ? 's' : ''} ici.` : '';
  }

  itineraries.subscribe(() => { fillQuarters(); render(); });
  progress.subscribe(() => { fillQuarters(); render(); });
  routeSelect.addEventListener('change', () => { remember(); render(); });
  for (const b of exerciseBtns) {
    b.addEventListener('click', () => {
      exercise = b.dataset.exercise;
      remember();
      render();
    });
  }
  render();

  // --- Lancer -------------------------------------------------------------------------

  routeBtn.addEventListener('click', () => {
    remember();
    if (chosen()) handlers.onEditRoute(chosen(), Number(countSelect.value));
  });
  $('#wg-start').addEventListener('click', () => {
    const quarter = chosen();
    if (!quarter) return;
    remember();
    if (exercise === 'places') handlers.onStartPlaces(quarter);
    else handlers.onStartWords(quarter, { count: Number(countSelect.value), timeLimit: Number(timeSelect.value) * 60, route: routeSelect.value });
  });

  return { choose };
}

const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
