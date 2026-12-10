// Un petit « clavier japonais » pour une zone de texte, sans rien installer.
//
// 1. On tape en romaji : les lettres juste avant le curseur deviennent des kana
//    à chaque frappe (« kimo » → きも). En MAJUSCULES : katakana (« PAN » → パン).
// 2. Une liste propose les mots dont la lecture commence par les kana tapés,
//    avec leur sens : 肝 (foie), 気持ち (humeur), 着物 (kimono)…
//    Le japonais a beaucoup d'homophones : le sens aide à choisir le bon.
// 3. On choisit avec ↑ ↓ puis Entrée (ou un clic). Les kana sont remplacés par
//    le mot, suivi si l'on veut de sa lecture : 気持ち（きもち）.
//    Échap ferme la liste et garde les kana tels quels.
//
// Le « mot en cours » est la suite de kana (et de lettres pas encore
// converties) juste avant le curseur. Un mot choisi se termine par un kanji ou
// par « ） » : la saisie suivante repart donc d'un mot neuf.

import { romajiToKana, toKatakana, toHiragana } from '../ja/romaji.js';
import { loadDictionary, lookup } from '../ja/dictionary.js';

const KANA_RUN = /[ぁ-ゖァ-ヺー]*[a-zA-Z'-]*$/;
const LATIN_RUN = /[a-zA-Z'-]+$/;
const STORAGE_KEY = 'palais.kanaInput';

/**
 * @param {{
 *   textarea: HTMLTextAreaElement,
 *   toggle: HTMLButtonElement,       // bouton « あ » : clavier japonais oui / non
 *   readingBox: HTMLInputElement,    // case « ajouter la lecture entre parenthèses »
 *   list: HTMLElement,               // <ul> de la liste de mots
 *   onValue: () => void,             // le texte a changé par programme
 * }} options
 */
export function attachKanaInput({ textarea, toggle, readingBox, list, onValue }) {
  let enabled = true;
  let dictionary = null;   // lignes du dictionnaire, une fois chargées
  let candidates = [];     // mots proposés
  let active = 0;          // mot surligné dans la liste
  let segment = null;      // { start, end, kana } : partie du texte que le mot remplacera
  // Borne après le dernier mot choisi : 気持ち finit par le kana ち, qui ne doit
  // pas être repris dans le mot suivant. { pos, before } : position et texte
  // qui la précède (si ce texte change, la borne ne vaut plus).
  let boundary = null;

  // Préférences gardées dans ce navigateur (simple confort : sans stockage,
  // on retombe sur les valeurs par défaut).
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (typeof saved.enabled === 'boolean') enabled = saved.enabled;
    if (typeof saved.reading === 'boolean') readingBox.checked = saved.reading;
  } catch { /* stockage indisponible */ }
  const savePrefs = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ enabled, reading: readingBox.checked }));
    } catch { /* tant pis */ }
  };

  function setEnabled(on) {
    enabled = on;
    toggle.setAttribute('aria-pressed', String(on));
    toggle.classList.toggle('is-active', on);
    toggle.title = on ? 'Clavier japonais activé (romaji → kana)' : 'Clavier japonais désactivé';
    if (!on) close();
    else ensureDictionary();
    savePrefs();
  }
  toggle.addEventListener('click', () => {
    setEnabled(!enabled);
    textarea.focus();
  });
  readingBox.addEventListener('change', savePrefs);

  function ensureDictionary() {
    if (dictionary) return Promise.resolve(dictionary);
    return loadDictionary().then((rows) => {
      dictionary = rows;
      return rows;
    });
  }

  // --- Frappe --------------------------------------------------------------

  // Ce gestionnaire doit être enregistré AVANT celui qui sauvegarde le texte :
  // les écouteurs d'un même événement sont appelés dans l'ordre d'ajout, et la
  // sauvegarde verra ainsi le texte déjà converti.
  textarea.addEventListener('input', (e) => {
    // Si l'utilisateur a son propre clavier japonais (IME du système), on le laisse faire.
    if (!enabled || e.isComposing) return;
    convertBeforeCaret(true);
    suggest();
  });

  // Sur téléphone (Android), le clavier envoie les lettres « en composition » :
  // isComposing reste vrai jusqu'à la fin du mot. On convertit donc aussi à la
  // fin de la composition. (Avec le clavier japonais du téléphone, le texte
  // arrive déjà en kana ou en kanji : il n'y a rien à convertir.)
  textarea.addEventListener('compositionend', () => {
    if (!enabled) return;
    // Le navigateur termine sa propre mise à jour du texte juste après
    // cet événement : on passe après lui.
    setTimeout(() => {
      if (convertBeforeCaret(true)) onValue();
      suggest();
    }, 0);
  });

  /** Convertit les lettres latines juste avant le curseur. */
  function convertBeforeCaret(typing) {
    const caret = textarea.selectionStart;
    if (caret !== textarea.selectionEnd) return false;
    const before = textarea.value.slice(0, caret);
    const run = before.match(LATIN_RUN)?.[0];
    if (!run) return false;
    const kana = romajiToKana(run, { typing });
    if (kana === run) return false;
    replaceRange(caret - run.length, caret, kana);
    return true;
  }

  function replaceRange(start, end, text) {
    // setRangeText remplace un morceau du texte en gardant l'historique simple.
    textarea.setRangeText(text, start, end, 'end');
  }

  /** Cherche les mots qui correspondent au mot en cours. */
  async function suggest() {
    const caret = textarea.selectionStart;
    const before = textarea.value.slice(0, caret);
    let run = before.match(KANA_RUN)[0];
    if (boundary && caret >= boundary.pos && before.startsWith(boundary.before)) {
      run = run.slice(Math.max(0, run.length - (caret - boundary.pos)));
    }
    if (!run) {
      close();
      return;
    }
    let rows;
    try {
      rows = await ensureDictionary();
    } catch (err) {
      console.error(err);
      showMessage('Dictionnaire indisponible (connexion ?)');
      return;
    }
    // Le texte a pu changer pendant le chargement du dictionnaire
    if (textarea.selectionStart !== caret) return;

    // Lecture complète : un « n » final encore en lettres compte comme ん
    const kana = romajiToKana(run);
    // On essaie le mot entier, puis sa fin de plus en plus courte :
    // « わたしはきも » → aucun mot ne commence par わたしはきも, mais きも, si.
    for (let k = 0; k < kana.length; k++) {
      const found = lookup(rows, kana.slice(k));
      if (found.length > 0) {
        // Position dans le texte de la partie retenue (même longueur en kana
        // qu'en texte, sauf les lettres finales pas encore converties)
        const start = caret - run.length + Math.min(k, run.length);
        segment = { start, end: caret, kana: kana.slice(k) };
        open(withKanaChoices(found, segment.kana));
        return;
      }
    }
    segment = { start: caret - run.length, end: caret, kana };
    open(withKanaChoices([], kana));
  }

  /** Ajoute en fin de liste les kana eux-mêmes, en hiragana et en katakana. */
  function withKanaChoices(found, kana) {
    const hira = toHiragana(kana);
    const kata = toKatakana(hira);
    const extra = [hira, kata]
      .filter((w) => !found.some((f) => f.written === w))
      .map((written) => ({ written, reading: hira, meaning: written === hira ? 'hiragana' : 'katakana', plain: true }));
    return [...found, ...extra];
  }

  // --- Liste de mots ---------------------------------------------------------

  function open(items) {
    candidates = items;
    active = 0;
    list.replaceChildren(...items.map((item, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.dataset.index = String(i);
      const written = document.createElement('span');
      written.className = 'kana-word';
      written.textContent = item.written;
      li.append(written);
      if (!item.plain && item.reading !== item.written) {
        const reading = document.createElement('span');
        reading.className = 'kana-reading';
        reading.textContent = item.reading;
        li.append(reading);
      }
      const meaning = document.createElement('span');
      meaning.className = 'kana-meaning';
      meaning.textContent = item.meaning;
      li.append(meaning);
      return li;
    }));
    list.hidden = items.length === 0;
    highlight();
  }

  function showMessage(text) {
    const li = document.createElement('li');
    li.className = 'kana-message';
    li.textContent = text;
    list.replaceChildren(li);
    list.hidden = false;
    candidates = [];
  }

  function close() {
    list.hidden = true;
    candidates = [];
    segment = null;
  }

  function highlight() {
    for (const li of list.children) {
      const on = Number(li.dataset.index) === active;
      li.classList.toggle('is-active', on);
      li.setAttribute('aria-selected', String(on));
      if (on) li.scrollIntoView({ block: 'nearest' });
    }
  }

  function choose(index) {
    const item = candidates[index];
    if (!item || !segment) return;
    const addReading = readingBox.checked && !item.plain && item.written !== item.reading;
    const text = addReading ? `${item.written}（${item.reading}）` : item.written;
    replaceRange(segment.start, segment.end, text);
    close();
    const pos = textarea.selectionStart;
    boundary = { pos, before: textarea.value.slice(0, pos) };
    onValue();
  }

  // mousedown plutôt que click : on choisit avant que la zone de texte ne
  // perde le focus, et preventDefault() le lui laisse.
  list.addEventListener('mousedown', (e) => {
    const li = e.target.closest('[data-index]');
    if (!li) return;
    e.preventDefault();
    choose(Number(li.dataset.index));
  });

  textarea.addEventListener('keydown', (e) => {
    if (list.hidden || candidates.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); // sinon le curseur bouge dans le texte
      const step = e.key === 'ArrowDown' ? 1 : -1;
      active = (active + step + candidates.length) % candidates.length;
      highlight();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      choose(active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // Échap ne doit pas aussi fermer l'éditeur
      finish();
    }
  });

  /** Termine le mot en cours tel quel : un « n » final devient ん. */
  function finish() {
    close();
    if (enabled && convertBeforeCaret(false)) onValue();
    // Les kana gardés tels quels forment un mot fini : le suivant repart de zéro.
    const pos = textarea.selectionStart;
    boundary = { pos, before: textarea.value.slice(0, pos) };
  }

  textarea.addEventListener('blur', finish);
  // Un clic ailleurs dans le texte : l'ancien mot en cours n'a plus de sens
  textarea.addEventListener('mousedown', close);

  setEnabled(enabled);
  return { close };
}
