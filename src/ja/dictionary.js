// Le dictionnaire japonais : « quels mots se lisent きも… ? »
//
// Le fichier public/data/ja-dict.json est fabriqué par scripts/build-ja-dict.mjs
// à partir de JMdict (EDRDG, licence CC BY-SA 4.0). Il contient environ
// 34 000 lignes [lecture, écriture, sens, rang], triées par lecture.
//
// Il pèse 1,4 Mo : on ne le télécharge qu'à la première utilisation du clavier
// japonais (fetch), puis le navigateur le garde en cache.
//
// Recherche par dichotomie : comme pour chercher un mot dans un dictionnaire
// papier, on ouvre au milieu, puis on garde la moitié qui contient le mot, et
// ainsi de suite. 34 000 lignes → 16 étapes au plus, au lieu de 34 000.

import { toHiragana } from './romaji.js';

let promise = null;

/** @returns {Promise<Array<[string, string, string, number]>>} */
export function loadDictionary() {
  promise ??= fetch(`${import.meta.env.BASE_URL}data/ja-dict.json`)
    .then((res) => {
      if (!res.ok) throw new Error(`Dictionnaire : HTTP ${res.status}`);
      return res.json();
    })
    .then((data) => data.rows)
    .catch((err) => {
      promise = null; // on pourra réessayer
      throw err;
    });
  return promise;
}

/** Première ligne dont la lecture est >= reading. */
function lowerBound(rows, reading) {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid][0] < reading) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const MAX_SCAN = 3000; // lignes examinées au plus pour un début de mot très court

/**
 * Mots dont la lecture commence par `kana`. Les lectures exactes d'abord, puis
 * les mots courants, puis les plus courts.
 * @returns {Array<{ written: string, reading: string, meaning: string }>}
 */
export function lookup(rows, kana, limit = 10) {
  const reading = toHiragana(kana);
  if (!reading) return [];
  const found = [];
  for (let i = lowerBound(rows, reading); i < rows.length && found.length < MAX_SCAN; i++) {
    if (!rows[i][0].startsWith(reading)) break;
    found.push(rows[i]);
  }
  found.sort((a, b) =>
    (a[0] !== reading) - (b[0] !== reading) || a[3] - b[3] || a[0].length - b[0].length);

  const results = [];
  const seen = new Set();
  for (const [r, written, meaning] of found) {
    if (seen.has(written)) continue; // même écriture venue de deux entrées
    seen.add(written);
    results.push({ written, reading: r, meaning });
    if (results.length === limit) break;
  }
  return results;
}
