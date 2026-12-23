// Écran « itinéraire » : voir, ajuster et parcourir les étapes d'un quartier.
//
// À la première ouverture, l'appli propose des étapes (planner.js). Ensuite,
// tout se fait en touchant : une étape de la liste ou du plateau pour l'ouvrir,
// puis ses boutons pour la renommer, la déplacer, changer son rang ou la
// supprimer. Chaque changement est enregistré aussitôt.
//
// Ce module ne connaît ni three.js ni le plateau : il passe par `board`, dont
// les fonctions viennent de cityView.js.

import * as itineraries from './itineraries.js';
import * as progress from '../game/progress.js';
import { button, el } from '../ui/dom.js';

const MORE = 10; // nombre d'étapes ajoutées par « + 10 étapes »

/**
 * @param {{
 *   box: HTMLElement,
 *   board: { showSteps: Function, goToStep: Function, proposeSteps: Function, nameAt: Function, frameBoard: Function },
 *   onOpen: (quarter: { code: number, name: string }) => Promise<boolean>,  // ouvre le plateau ; false : échec
 *   onClose: () => void,
 * }} options
 */
export function createItineraryEditor({ box, board, onOpen, onClose }) {
  let quarter = null;    // null : écran fermé
  let steps = [];
  let current = null;    // id de l'étape ouverte
  let mode = null;       // null | 'add' | 'move' : on attend un toucher sur le plateau
  let renaming = false;
  let loading = false;
  let minimized = false;
  let message = '';      // phrase d'aide en haut de la liste
  let onStart = null;    // suite prévue : lancer la partie

  const indexOfCurrent = () => steps.findIndex((step) => step.id === current);

  /**
   * @param {{ code: number, name: string }} next  le quartier
   * @param {{ count: number, start?: (() => void) | null }} options
   *   count : nombre d'étapes voulues, si l'on en a moins ; start : partie à lancer ensuite
   */
  async function open(next, { count, start = null }) {
    quarter = next;
    onStart = start;
    steps = itineraries.get(quarter.code);
    current = null;
    mode = null;
    renaming = false;
    minimized = false;
    loading = true;
    render();
    const ok = await onOpen(quarter);
    if (quarter !== next) return; // fermé, ou autre quartier demandé entre-temps
    if (!ok) {
      close();
      return;
    }
    loading = false;

    const before = steps.length;
    if (before === 0 || (start && before < count)) await extendTo(count);
    if (quarter !== next) return;
    const added = steps.length - before;
    if (start && added === 0 && before > 0) {
      begin(); // rien à ajouter dans ce quartier : on ne bloque pas la partie
      return;
    }
    if (steps.length === 0) message = 'Aucun repère trouvé ici. Ajoutez vos étapes une par une.';
    else if (before === 0) message = `Voici ${steps.length} étapes, dans l’ordre du chemin. Touchez-en une pour la voir ou la changer.`;
    else if (added > 0) message = `${added} étape(s) ajoutée(s) à la fin, pour vos ${count} mots. Les autres n’ont pas bougé.`;
    else message = 'Touchez une étape pour la voir ou la changer.';
    refresh();
  }

  function close() {
    if (!quarter) return;
    quarter = null;
    box.hidden = true;
    onClose();
  }

  function begin() {
    const start = onStart;
    close();
    start?.();
  }

  // --- Modifier l'itinéraire -----------------------------------------------------

  /** Garde les nouvelles étapes et redessine. */
  function commit(next) {
    steps = next;
    itineraries.set(quarter.code, steps).catch((err) => {
      console.error(err);
      alert('L’itinéraire n’a pas pu être enregistré dans ce navigateur.');
    });
    refresh();
  }

  async function extendTo(count) {
    const all = board.proposeSteps(count, steps);
    if (all.length > steps.length) commit(all.map((step) => ({ id: crypto.randomUUID(), ...step })));
  }

  function addMore() {
    const before = steps.length;
    extendTo(before + MORE);
    const added = steps.length - before;
    message = added > 0 ? `${added} étape(s) ajoutée(s) à la fin.` : 'Plus aucun repère à proposer ici. Vous pouvez en ajouter à la main.';
    refresh();
  }

  function startOver() {
    const count = Math.max(MORE, steps.length);
    if (steps.length > 0 && !confirm(`Remplacer vos ${steps.length} étapes par une nouvelle proposition ?\n\nVos changements seront perdus.`)) return;
    steps = [];
    current = null;
    extendTo(count);
    message = `Nouvelle proposition : ${steps.length} étapes.`;
    refresh();
    board.frameBoard();
  }

  function shift(delta) {
    const i = indexOfCurrent(), j = i + delta;
    if (i === -1 || j < 0 || j >= steps.length) return;
    const next = [...steps];
    [next[i], next[j]] = [next[j], next[i]];
    commit(next);
  }

  function remove() {
    const i = indexOfCurrent();
    if (i === -1) return;
    const next = steps.filter((step) => step.id !== current);
    current = null;
    message = `« ${steps[i].name} » supprimée.`;
    commit(next);
  }

  function rename(name) {
    renaming = false;
    const clean = name.trim();
    if (clean) commit(steps.map((step) => (step.id === current ? { ...step, name: clean } : step)));
    else refresh();
  }

  /** Un toucher sur le plateau : une étape (id), ou un point (lngLat). */
  function onTap(id, lngLat) {
    if (mode === null) {
      if (id) select(id, false);
      else if (current) select(null);
      return;
    }
    if (!lngLat) return; // hors du plateau : on attend un autre toucher
    const place = { ...lngLat, name: board.nameAt(lngLat) };
    if (mode === 'move') {
      mode = null;
      // Un autre endroit est une autre étape : elle repart de zéro, avec un nouvel id.
      const moved = { id: crypto.randomUUID(), ...place };
      const next = steps.map((step) => (step.id === current ? moved : step));
      current = moved.id;
      commit(next);
      return;
    }
    // Ajout : après l'étape ouverte, ou à la fin.
    mode = null;
    const at = current ? indexOfCurrent() + 1 : steps.length;
    const step = { id: crypto.randomUUID(), ...place };
    current = step.id;
    message = '';
    commit([...steps.slice(0, at), step, ...steps.slice(at)]);
  }

  function select(id, fly = true, walk = false) {
    current = id;
    renaming = false;
    mode = null;
    refresh();
    if (id && fly) board.goToStep(id, { walk });
  }

  /** Avancer ou reculer sur le chemin, comme en promenade. */
  function walkBy(delta) {
    const i = indexOfCurrent();
    const next = steps[i === -1 ? (delta > 0 ? 0 : steps.length - 1) : i + delta];
    if (next) select(next.id, true, delta > 0);
  }

  function setMode(next) {
    mode = next;
    message = '';
    refresh();
  }

  // --- L'encart --------------------------------------------------------------------

  function refresh() {
    if (!quarter || loading) return;
    board.showSteps({ steps, selectedId: current, aiming: mode !== null, onTap });
    render();
  }

  function render() {
    box.hidden = !quarter;
    if (!quarter) return;
    box.classList.toggle('is-minimized', minimized);

    const head = el('div', 'training-head');
    const tools = el('div', 'wg-tools');
    if (!loading) {
      tools.append(button(minimized ? 'Afficher' : 'Réduire', () => { minimized = !minimized; render(); }, 'btn btn-small btn-quiet'));
    }
    tools.append(button(loading ? 'Annuler' : 'Terminé', close, 'btn btn-small btn-quiet'));
    head.append(el('strong', '', `Itinéraire · ${quarter.name}`), tools);
    if (minimized) {
      box.replaceChildren(head);
      return;
    }
    if (loading) {
      box.replaceChildren(head, el('p', 'hint', 'Chargement du quartier…'));
      return;
    }

    const parts = [head];
    if (mode) {
      const text = mode === 'move' ? 'Touchez le nouvel endroit sur le plateau.' : 'Touchez l’endroit de la nouvelle étape sur le plateau.';
      const row = el('div', 'it-pick');
      row.append(el('span', '', text), button('Annuler', () => setMode(null)));
      parts.push(row);
    } else if (steps.length > 0) {
      const i = indexOfCurrent();
      const nav = el('div', 'it-nav');
      const back = button('◀', () => walkBy(-1), 'btn btn-small', 'Étape précédente');
      const forth = button('▶', () => walkBy(1), 'btn btn-small', 'Étape suivante');
      back.disabled = i <= 0;
      forth.disabled = i === steps.length - 1;
      nav.append(back, el('span', '', i === -1 ? `Parcourir les ${steps.length} étapes` : `Étape ${i + 1} / ${steps.length}`), forth);
      parts.push(nav);
    }

    const body = el('div', 'training-body');
    if (message && !current) body.append(el('p', 'hint', message));
    const list = el('ol', 'it-list');
    const tries = progress.triesOf('steps');
    steps.forEach((step, i) => list.append(row(step, i, tries)));
    body.append(list);
    parts.push(body);

    const foot = el('div', 'row it-foot');
    foot.append(
      button('+ Étape', () => setMode('add'), 'btn btn-small', current ? 'Ajouter une étape après celle-ci' : 'Ajouter une étape à la fin'),
      button(`+ ${MORE}`, addMore, 'btn btn-small', `Proposer ${MORE} étapes de plus, à la fin`),
      button('↺ Refaire', startOver, 'btn btn-small', 'Remplacer par une nouvelle proposition'),
    );
    if (onStart) {
      const start = button('🧠 Commencer', begin, 'btn btn-small btn-primary');
      start.disabled = steps.length === 0;
      foot.append(start);
    }
    parts.push(foot);

    const scroll = box.querySelector('.training-body')?.scrollTop ?? 0;
    box.replaceChildren(...parts);
    body.scrollTop = scroll;
    list.querySelector('.is-current')?.scrollIntoView({ block: 'nearest' });
    const input = list.querySelector('input');
    input?.focus();
    input?.select();
  }

  function row(step, i, tries) {
    const open = step.id === current;
    const li = el('li', open ? 'is-current' : '');
    if (open && renaming) {
      const input = el('input');
      input.type = 'text';
      input.value = step.name;
      input.setAttribute('aria-label', 'Nom de l’étape');
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') rename(input.value);
        if (e.key === 'Escape') { renaming = false; render(); }
        e.stopPropagation(); // Échap et les flèches ne doivent pas commander le reste de l'appli
      });
      const line = el('div', 'it-rename');
      line.append(input, button('OK', () => rename(input.value), 'btn btn-small btn-primary'));
      li.append(line);
      return li;
    }
    const name = button('', () => select(open ? null : step.id), 'it-name');
    name.append(el('b', '', String(i + 1)), el('span', '', step.name));
    // Une étape qui perd souvent son mot mérite d'être changée.
    const marks = tries.get(step.id);
    const weak = progress.isWeak(marks);
    if (weak) name.append(el('small', 'it-weak', 'fragile'));
    li.append(name);
    if (open && weak) {
      li.append(el('p', 'hint it-advice', `Mot perdu ${marks.length - progress.okIn(marks)} fois sur ${marks.length}. Déplacez cette étape vers un endroit plus marquant, ou remplacez-la.`));
    }
    if (open) {
      const tools = el('div', 'it-tools');
      const up = button('▲', () => shift(-1), 'btn btn-small', 'Passer avant');
      const down = button('▼', () => shift(1), 'btn btn-small', 'Passer après');
      up.disabled = i === 0;
      down.disabled = i === steps.length - 1;
      tools.append(
        button('Renommer', () => { renaming = true; render(); }),
        button('Déplacer', () => setMode('move')),
        up, down,
        button('Supprimer', remove, 'btn btn-small btn-danger'),
      );
      li.append(tools);
    }
    return li;
  }

  return {
    open,
    close,
    isActive: () => quarter !== null,
    /** Échap : on renonce à l'action en cours, sinon on ferme. */
    escape() {
      if (mode) setMode(null);
      else close();
    },
  };
}
