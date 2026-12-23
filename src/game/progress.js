// Vos progrès : les parties finies, et les listes gardées pour un autre jour.
//
// Une seule source de vérité : la liste des parties. Records, étoiles, étapes
// fragiles et lieux connus se recalculent à partir d'elle, on ne les enregistre
// jamais à part.
//
// Comme les itinéraires, ces données restent dans ce navigateur (IndexedDB) et
// partent dans l'export JSON. Ce module ne sait rien de l'affichage.

import { loadTraining, saveTraining } from '../storage/db.js';

const MAX_GAMES = 500;       // au-delà, on oublie les plus anciennes
const DAY_STARTS_AT = 4;     // h : à 2 h du matin, on est encore « hier soir »
const DAY = 86_400_000;      // ms

// Une liste gardée revient après 1 jour, puis 3, 7… On oublie vite au début, de
// plus en plus lentement ensuite : réciter juste avant d'oublier fixe le mieux.
export const REMINDERS = [1, 3, 7, 14, 30];
const PASSED = 0.8;          // part des mots à retrouver pour espacer le rappel suivant

const MASTERED = 0.9;        // part des mots à retrouver pour une étoile…
const MASTERED_WORDS = 10;   // … avec au moins ce nombre de mots
const RECENT = 6;            // une étape ou un lieu se juge sur ses derniers essais

/**
 * @typedef {{
 *   id: string,
 *   at: number,          // fin de la partie (ms)
 *   kind: 'new' | 'again' | 'later' | 'places',
 *     // nouvelle liste, même liste refaite aussitôt, liste gardée récitée un autre jour, « Où est… ? »
 *   quarter: number,     // code du quartier
 *   marks: string,       // un caractère par question : '1' retrouvé, '0' raté
 *   keys: string[],      // dans le même ordre : id de l'étape, ou nom du lieu demandé
 *   route: 'shown' | 'hidden' | 'none',
 *   seconds: number,     // temps passé à mémoriser
 * }} Game
 *
 * @typedef {{
 *   id: string, quarter: number, words: string[], route: string,
 *   steps: Array<{ id: string, name: string, lng: number, lat: number }>,
 *     // les étapes telles qu'elles étaient : modifier l'itinéraire ensuite ne mélange pas la liste
 *   learnedAt: number,   // ms
 *   stage: number,       // rang du prochain rappel dans REMINDERS
 *   due: number,         // jour de ce rappel (voir dayOf)
 * }} List
 */

/** @type {{ games: Game[], lists: List[] }} */
let data = { games: [], lists: [] };
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn());

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const all = () => data;
export const isEmpty = () => data.games.length === 0 && data.lists.length === 0;

// --- Enregistrer -------------------------------------------------------------------

let loading = Promise.resolve();

/** Relit les progrès enregistrés dans ce navigateur. */
export function load() {
  loading = loadTraining().then((raw) => {
    data = union(sanitize(raw), data);
    emit();
  });
  return loading;
}

/** Progrès d'un fichier importé : ils s'ajoutent aux vôtres. */
export async function merge(raw) {
  data = union(sanitize(raw), data);
  emit();
  await save();
}

async function save() {
  await loading; // jamais avant d'avoir relu : on effacerait l'historique
  await saveTraining(data);
}

/** Une partie ne doit pas s'arrêter parce que l'enregistrement échoue. */
function change(next) {
  data = next;
  emit();
  save().catch((err) => console.error('Progrès non enregistrés', err));
}

/** Tout ce qui est dans `a` et `b`, sans doublon. En cas de conflit, `b` l'emporte. */
function union(a, b) {
  const byId = (list) => new Map(list.map((item) => [item.id, item]));
  return {
    games: [...new Map([...byId(a.games), ...byId(b.games)]).values()].sort((x, y) => x.at - y.at).slice(-MAX_GAMES),
    lists: [...new Map([...byId(a.lists), ...byId(b.lists)]).values()].sort((x, y) => x.learnedAt - y.learnedAt),
  };
}

// --- Les parties -------------------------------------------------------------------

export const okIn = (marks) => marks.split('1').length - 1;

/** Ajoute une partie finie, ou la remplace si l'on a corrigé une réponse (même id). */
export function saveGame(game) {
  change(union(data, { games: [game], lists: [] }));
}

/** Les parties de mots, de la plus ancienne à la plus récente. */
export const wordGames = () => data.games.filter((g) => g.kind !== 'places');

/**
 * Le meilleur résultat obtenu dans ce quartier avec autant de mots : le plus de
 * mots retrouvés, puis le moins de temps.
 * @param {{ quarter: number, count: number, except?: string }} options  except : partie à ignorer
 * @returns {{ ok: number, seconds: number } | null}
 */
export function bestOf({ quarter, count, except }) {
  let best = null;
  for (const g of data.games) {
    if (g.kind !== 'new' || g.quarter !== quarter || g.marks.length !== count || g.id === except) continue;
    const ok = okIn(g.marks);
    if (!best || ok > best.ok || (ok === best.ok && g.seconds < best.seconds)) best = { ok, seconds: g.seconds };
  }
  return best;
}

/**
 * Les trois étoiles d'un quartier : 90 % des mots retrouvés…
 *   1. avec les étapes sous les yeux ;
 *   2. avec les étapes masquées : le chemin est su par cœur ;
 *   3. un autre jour : la liste a tenu.
 * @returns {[boolean, boolean, boolean]}
 */
export function starsOf(quarter, { except } = {}) {
  const good = data.games.filter((g) => g.quarter === quarter && g.kind !== 'places' && g.id !== except
    && g.marks.length >= MASTERED_WORDS && okIn(g.marks) >= MASTERED * g.marks.length);
  const fresh = good.filter((g) => g.kind === 'new');
  return [fresh.length > 0, fresh.some((g) => g.route === 'hidden'), good.some((g) => g.kind === 'later')];
}
export const starText = (stars) => stars.map((on) => (on ? '★' : '☆')).join('');

/**
 * Ce que chaque étape (ou chaque lieu) a donné ces dernières fois.
 * @param {'steps' | 'places'} what
 * @param {number} [quarter]  seulement ce quartier
 * @returns {Map<string, string>}  id de l'étape, ou nom du lieu → '1101' (le plus récent à la fin)
 */
export function triesOf(what, quarter) {
  const tries = new Map();
  for (const g of data.games) {
    // Refaire la même liste aussitôt est bien plus facile : cela ne dit rien de l'étape.
    if (g.kind === 'again' || (g.kind === 'places') !== (what === 'places')) continue;
    if (quarter !== undefined && g.quarter !== quarter) continue;
    g.keys.forEach((key, i) => tries.set(key, ((tries.get(key) ?? '') + g.marks[i]).slice(-RECENT)));
  }
  return tries;
}

/** Une étape fragile a perdu son mot au moins deux fois, et une fois sur deux ou plus. */
export function isWeak(marks = '') {
  const missed = marks.length - okIn(marks);
  return missed >= 2 && missed * 2 >= marks.length;
}

// --- Les listes gardées ----------------------------------------------------------------

export const lists = () => data.lists;
export const dueLists = () => data.lists.filter((list) => list.due <= today());
/** La liste gardée qui occupe déjà ce chemin, s'il y en a une. */
export const listIn = (quarter) => data.lists.findLast((list) => list.quarter === quarter && list.steps.length > 0) ?? null;

/** Garde une liste : elle sera à réciter demain. */
export function keep({ quarter, words, steps, route }) {
  const list = {
    id: crypto.randomUUID(), quarter, words, route, learnedAt: Date.now(), stage: 0, due: today() + REMINDERS[0],
    steps: steps.map(({ id, name, lng, lat }) => ({ id, name, lng, lat })),
  };
  change(union(data, { games: [], lists: [list] }));
  return list;
}

export function forget(id) {
  change({ ...data, lists: data.lists.filter((list) => list.id !== id) });
}

/**
 * Une liste gardée vient d'être récitée : quand la redemander ? Bien sue, on
 * attend plus longtemps ; mal sue, on repart de demain.
 *
 * @param {List} list   la liste telle qu'elle était avant cette récitation
 * @param {number} score  part des mots retrouvés, de 0 à 1
 * @returns {List | null}  null : tous les rappels sont passés, elle est sue
 */
export function recited(list, score) {
  const stage = score >= PASSED ? list.stage + 1 : 0;
  if (stage >= REMINDERS.length) {
    forget(list.id);
    return null;
  }
  const next = { ...list, stage, due: today() + REMINDERS[stage] };
  change(union(data, { games: [], lists: [next] }));
  return next;
}

// --- Les jours -------------------------------------------------------------------------

/** Le numéro du jour où tombe cet instant, à l'heure locale (0 = 1er janvier 1970). */
export function dayOf(time) {
  const d = new Date(time - DAY_STARTS_AT * 3_600_000);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
}
export const today = () => dayOf(Date.now());

const format = (day, options) => new Date(day * DAY).toLocaleDateString('fr-FR', { timeZone: 'UTC', ...options });

/** « aujourd'hui », « demain », « jeudi », « le 3 janvier », « hier », « il y a 4 jours ». */
export function describeDay(day) {
  const gap = day - today();
  if (gap === 0) return 'aujourd’hui';
  if (gap === 1) return 'demain';
  if (gap === -1) return 'hier';
  if (gap > 1 && gap < 7) return format(day, { weekday: 'long' });
  if (gap < -1 && gap > -8) return `il y a ${-gap} jours`;
  return `le ${format(day, { day: 'numeric', month: 'long' })}`;
}

// --- Vérifier ce qu'on relit -----------------------------------------------------------
//
// Le contenu vient de la base ou d'un fichier importé : on ne garde que ce qui
// a la bonne forme.

function sanitize(raw) {
  const listOf = (value) => (Array.isArray(value) ? value : []);
  const isText = (value, max = 200) => typeof value === 'string' && value.length > 0 && value.length <= max;
  const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
  const texts = (value) => listOf(value).filter((v) => isText(v));

  const games = listOf(raw?.games).filter((g) => isText(g?.id) && isNumber(g.at) && Number.isInteger(g.quarter)
    && ['new', 'again', 'later', 'places'].includes(g.kind) && /^[01]{1,500}$/.test(g.marks))
    .map(({ id, at, kind, quarter, marks, keys, route, seconds }) => ({
      id, at, kind, quarter, marks, keys: texts(keys).slice(0, marks.length),
      route: ['shown', 'hidden'].includes(route) ? route : 'none',
      seconds: isNumber(seconds) ? Math.max(0, seconds) : 0,
    }));

  const lists = listOf(raw?.lists).filter((l) => isText(l?.id) && Number.isInteger(l.quarter) && isNumber(l.learnedAt)
    && Number.isInteger(l.due) && texts(l.words).length > 0)
    .map(({ id, quarter, words, steps, route, learnedAt, stage, due }) => ({
      id, quarter, words: texts(words).slice(0, 500), learnedAt, due,
      steps: listOf(steps).filter((s) => isText(s?.id) && isText(s.name, 500) && isNumber(s.lng) && isNumber(s.lat))
        .map((s) => ({ id: s.id, name: s.name, lng: s.lng, lat: s.lat })),
      route: ['shown', 'hidden'].includes(route) ? route : 'none',
      stage: Number.isInteger(stage) ? Math.min(Math.max(0, stage), REMINDERS.length - 1) : 0,
    }));
  return { games, lists };
}
