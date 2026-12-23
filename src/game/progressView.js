// Ce que le panneau montre de vos progrès :
//   - en haut, ce qui vous attend : une partie interrompue, les listes à réciter ;
//   - en bas : les listes gardées pour plus tard, vos dernières listes, vos secteurs.
//
// Rien n'est calculé ici : tout vient de progress.js.

import { loadQuarters } from '../city3d/quarters.js';
import * as progress from './progress.js';
import { button, el } from '../ui/dom.js';

const BARS = 12;      // listes montrées dans le petit graphique
const AVERAGE = 10;   // les moyennes portent sur autant de listes, les plus récentes

/**
 * @param {{
 *   todo: HTMLElement,     // en haut : ce qui vous attend
 *   section: HTMLElement,  // en bas : listes gardées et progrès
 *   getSaved: () => object | null,             // la partie interrompue (wordGame.saved)
 *   onResume: () => void, onDropSaved: () => void,
 *   onRecite: (list: object, quarter: { code: number, name: string }) => void,
 *   onPick: (code: number) => void,            // choisir ce secteur
 * }} options
 */
export function createProgressView({ todo, section, getSaved, onResume, onDropSaved, onRecite, onPick }) {
  let quarters = new Map(); // code → quartier
  let picked = null;        // barre du graphique dont on lit le détail (id de la partie)

  loadQuarters().then((list) => {
    quarters = new Map(list.map((q) => [q.code, q]));
    render();
  }).catch(() => { /* le choix du secteur affiche déjà l'erreur */ });
  progress.subscribe(render);

  const nameOf = (code) => quarters.get(code)?.name ?? '…';
  const wordsOf = (n) => `${n} mot${n > 1 ? 's' : ''}`;

  function render() {
    renderTodo();
    renderSection();
  }

  // --- Ce qui vous attend ---------------------------------------------------------------

  function renderTodo() {
    const cards = [];
    const saved = getSaved();
    if (saved) {
      cards.push(card(`${saved.quarter.name} · ${wordsOf(saved.words.length)}`,
        saved.phase === 'recall' ? 'partie interrompue pendant la vérification' : 'partie interrompue pendant la mémorisation',
        button('Reprendre', onResume, 'btn btn-primary btn-small'),
        button('✕', () => { onDropSaved(); renderTodo(); }, 'btn btn-small btn-quiet', 'Abandonner cette partie')));
    }
    for (const list of progress.dueLists()) {
      if (list.id === saved?.list?.id) continue; // déjà proposée juste au-dessus
      const learned = progress.describeDay(progress.dayOf(list.learnedAt));
      cards.push(card(`${nameOf(list.quarter)} · ${wordsOf(list.words.length)}`, `à réciter, appris ${learned}`,
        button('Réciter', () => quarters.has(list.quarter) && onRecite(list, quarters.get(list.quarter)), 'btn btn-primary btn-small')));
    }
    todo.replaceChildren(...cards);
    todo.hidden = cards.length === 0;
  }

  function card(title, detail, ...actions) {
    const node = el('div', 'todo-card');
    const text = el('div', 'todo-text');
    text.append(el('strong', '', title), el('small', '', detail));
    node.append(text, ...actions);
    return node;
  }

  // --- Listes gardées et progrès -----------------------------------------------------------

  function renderSection() {
    const parts = [];
    const lists = progress.lists();
    if (lists.length > 0) parts.push(keptLists(lists));
    const games = progress.wordGames().filter((g) => g.kind !== 'again');
    const used = [...new Set(progress.all().games.map((g) => g.quarter).reverse())];
    if (used.length > 0) {
      parts.push(el('h2', 'list-title', 'Vos progrès'));
      if (games.length > 0) parts.push(figures(games), chart(games.slice(-BARS)));
      parts.push(sectors(used), el('p', 'hint pg-legend', 'Les étoiles d’un secteur, avec 90 % des mots retrouvés : 1re, étapes visibles ; 2e, étapes masquées ; 3e, liste récitée un autre jour.'));
    }
    section.replaceChildren(...parts);
    section.hidden = parts.length === 0;
  }

  function keptLists(lists) {
    const later = [...lists].sort((a, b) => a.due - b.due);
    const box = el('details', 'kept-lists');
    const count = `${lists.length} liste${lists.length > 1 ? 's' : ''} gardée${lists.length > 1 ? 's' : ''}`;
    box.append(el('summary', '', `📅 ${count} · prochain rappel ${whenOf(later[0])}`));
    const rows = el('ul');
    for (const list of later) {
      const row = el('li');
      row.append(
        el('span', '', `${nameOf(list.quarter)} · ${wordsOf(list.words.length)}`), el('small', '', whenOf(list)),
        button('✕', () => {
          if (confirm(`Ne plus garder cette liste (${nameOf(list.quarter)}, ${wordsOf(list.words.length)}) ?`)) progress.forget(list.id);
        }, 'btn btn-small btn-quiet', 'Ne plus garder cette liste'),
      );
      rows.append(row);
    }
    box.append(rows);
    // L'encart se reconstruit à chaque changement : on le laisse ouvert s'il l'était.
    box.open = section.querySelector('.kept-lists')?.open ?? false;
    return box;
  }
  const whenOf = (list) => progress.describeDay(Math.max(list.due, progress.today()));

  /** Trois chiffres : ils disent si la technique progresse. */
  function figures(games) {
    const last = games.slice(-AVERAGE);
    const timed = last.filter((g) => g.kind === 'new' && g.seconds > 0);
    const sum = (list, value) => list.reduce((total, g) => total + value(g), 0);
    const words = sum(last, (g) => g.marks.length);
    const row = el('div', 'pg-figures');
    const figure = (value, label) => {
      const node = el('div');
      node.append(el('strong', '', value), el('small', '', label));
      row.append(node);
    };
    figure(`${Math.round((100 * sum(last, (g) => progress.okIn(g.marks))) / words)} %`, 'de mots retrouvés');
    if (timed.length > 0) figure(`${Math.max(1, Math.round(sum(timed, (g) => g.seconds) / sum(timed, (g) => g.marks.length)))} s`, 'par mot appris');
    figure(String(games.length), games.length > 1 ? 'listes récitées' : 'liste récitée');
    return row;
  }

  /**
   * Une barre par liste, de la plus ancienne à la plus récente ; hauteur : part
   * des mots retrouvés. Toucher une barre donne son détail, juste en dessous.
   */
  function chart(games) {
    const node = el('div', 'pg-chart');
    const bars = el('div', 'pg-bars');
    bars.append(el('span', 'pg-top', '100 %'));
    const chosen = games.find((g) => g.id === picked) ?? games.at(-1);
    for (const g of games) {
      const share = progress.okIn(g.marks) / g.marks.length;
      const bar = button('', () => { picked = g.id; renderSection(); }, `pg-bar${g === chosen ? ' is-on' : ''}`,
        `${scoreOf(g)}, ${nameOf(g.quarter)}, ${detailOf(g)}`);
      const fill = el('i');
      fill.style.height = `${Math.max(3, 100 * share)}%`;
      bar.append(fill);
      bars.append(bar);
    }
    const readout = el('p', 'pg-readout');
    readout.append(el('strong', '', scoreOf(chosen)), el('span', '', nameOf(chosen.quarter)), el('small', '', detailOf(chosen)));
    node.append(bars, readout);
    return node;
  }
  const scoreOf = (g) => `${progress.okIn(g.marks)} / ${g.marks.length}`;
  function detailOf(g) {
    const day = progress.describeDay(progress.dayOf(g.at));
    if (g.kind === 'later') return `${day} · liste gardée`;
    return g.seconds > 0 ? `${day} · ${Math.max(1, Math.round(g.seconds / g.marks.length))} s par mot` : day;
  }

  /** Vos secteurs, du plus récent au plus ancien : le plus de mots retenus d'un coup, les lieux connus, les étoiles. */
  function sectors(codes) {
    const rows = el('ul', 'pg-sectors');
    for (const code of codes) {
      const best = Math.max(0, ...progress.wordGames().filter((g) => g.quarter === code && g.kind === 'new').map((g) => progress.okIn(g.marks)));
      const places = [...progress.triesOf('places', code).values()].filter((marks) => marks.endsWith('1')).length;
      const facts = [];
      if (best > 0) facts.push(wordsOf(best));
      if (places > 0) facts.push(`${places} lieu${places > 1 ? 'x' : ''}`);
      const row = button('', () => onPick(code), 'pg-sector', `Choisir ${nameOf(code)}`);
      row.append(el('span', '', nameOf(code)), el('small', '', facts.join(' · ')), el('b', '', progress.starText(progress.starsOf(code))));
      const item = el('li');
      item.append(row);
      rows.append(item);
    }
    return rows;
  }

  return { render };
}
