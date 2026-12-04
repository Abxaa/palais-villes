// Fabrique public/data/ja-dict.json, le petit dictionnaire japonais de l'appli,
// à partir de JMdict (projet EDRDG, licence CC BY-SA 4.0), dans sa version JSON
// « jmdict-simplified » : https://github.com/scriptin/jmdict-simplified/releases
//
// Utilisation (à refaire seulement pour mettre à jour le dictionnaire) :
//   1. télécharger et dézipper jmdict-eng-….json.zip et jmdict-fre-….json.zip ;
//   2. node scripts/build-ja-dict.mjs chemin/jmdict-eng.json chemin/jmdict-fre.json
//
// JMdict complet pèse 118 Mo : bien trop pour une page web. On ne garde ici que
// ce dont la saisie a besoin, une ligne par couple (lecture, écriture) :
//   [lecture en hiragana, écriture (kanji ou kana), sens court, rang]
// Rang : 0 = mot courant, 1 = moins courant mais traduit en français, 2 = rare.
// Les lignes sont triées par lecture : on y cherche par dichotomie.

import { readFileSync, writeFileSync } from 'node:fs';

const [engPath, frePath, mode] = process.argv.slice(2);
if (!engPath || !frePath) {
  console.error('Usage : node scripts/build-ja-dict.mjs jmdict-eng.json jmdict-fre.json [--all]');
  process.exit(1);
}
const keepAll = mode === '--all';

const eng = JSON.parse(readFileSync(engPath, 'utf8'));
const fre = JSON.parse(readFileSync(frePath, 'utf8'));
const french = new Map(fre.words.map((w) => [w.id, w]));

// Formes à ne pas proposer : rares, irrégulières, désuètes ou « pour la recherche seulement »
const SKIP_KANJI = new Set(['rK', 'iK', 'oK', 'sK', 'ateji']);
const SKIP_KANA = new Set(['sk', 'ok', 'ik', 'rk']);
const MAX_GLOSS = 42;

/** カタカナ → ひらがな : les lectures sont rangées en hiragana. */
const toHiragana = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

function gloss(word) {
  const sense = word.sense.find((s) => s.gloss.length > 0);
  if (!sense) return '';
  let text = '';
  for (const g of sense.gloss) {
    const next = text ? `${text}, ${g.text}` : g.text;
    if (text && next.length > MAX_GLOSS) break;
    text = next;
  }
  return text.length > MAX_GLOSS ? `${text.slice(0, MAX_GLOSS - 1)}…` : text;
}

const rows = [];
const seen = new Set();
for (const word of eng.words) {
  const fr = french.get(word.id);
  const common = [...word.kanji, ...word.kana].some((f) => f.common);
  const rank = common ? 0 : fr ? 1 : 2;
  if (rank === 2 && !keepAll) continue;

  const meaning = (fr && gloss(fr)) || gloss(word);
  const kanji = word.kanji.filter((k) => !k.tags.some((t) => SKIP_KANJI.has(t)));
  // « uk » : mot habituellement écrit en kana seuls (on le propose aussi en kana)
  const usuallyKana = word.sense[0]?.misc.includes('uk');

  for (const kana of word.kana) {
    if (kana.tags.some((t) => SKIP_KANA.has(t))) continue;
    const reading = toHiragana(kana.text);
    const forms = kanji
      .filter((k) => kana.appliesToKanji.includes('*') || kana.appliesToKanji.includes(k.text))
      .map((k) => k.text);
    if (forms.length === 0 || usuallyKana || kana.text !== reading) forms.push(kana.text);
    for (const written of forms) {
      const key = `${reading}\t${written}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push([reading, written, meaning, rank]);
    }
  }
}

rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[3] - b[3]));
const out = JSON.stringify({ source: 'JMdict (EDRDG), CC BY-SA 4.0', date: eng.dictDate, rows });
writeFileSync(new URL('../public/data/ja-dict.json', import.meta.url), out);
console.log(`${rows.length} lignes, ${(out.length / 1e6).toFixed(1)} Mo`);
