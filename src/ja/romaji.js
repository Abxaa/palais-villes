// Romaji → kana, comme un clavier japonais : « kimochi » → きもち.
//
// On lit le texte de gauche à droite et on cherche à chaque position la plus
// longue syllabe connue (3 lettres, puis 2, puis 1) : « cha » avant « c ».
// Quelques règles s'ajoutent à la table :
//   - consonne doublée (« kitte ») → petit っ : きって ;
//   - « nn » ou « n' » → ん ; « n » suivi d'une consonne → ん (« kanji » → かんじ) ;
//   - « - » → ー, la marque d'allongement (« ra-men » → らーめん) ;
//   - MAJUSCULES → katakana (« PAN » → パン).
// Mode « saisie » : un « n » ou une consonne en fin de texte restent en
// lettres, car la syllabe n'est pas finie (« ki » + « n » pourrait devenir きな).

const TABLE = {
  a: 'あ', i: 'い', u: 'う', e: 'え', o: 'お',
  ka: 'か', ki: 'き', ku: 'く', ke: 'け', ko: 'こ',
  ga: 'が', gi: 'ぎ', gu: 'ぐ', ge: 'げ', go: 'ご',
  sa: 'さ', si: 'し', shi: 'し', su: 'す', se: 'せ', so: 'そ',
  za: 'ざ', zi: 'じ', ji: 'じ', zu: 'ず', ze: 'ぜ', zo: 'ぞ',
  ta: 'た', ti: 'ち', chi: 'ち', tu: 'つ', tsu: 'つ', te: 'て', to: 'と',
  da: 'だ', di: 'ぢ', du: 'づ', de: 'で', do: 'ど',
  na: 'な', ni: 'に', nu: 'ぬ', ne: 'ね', no: 'の',
  ha: 'は', hi: 'ひ', hu: 'ふ', fu: 'ふ', he: 'へ', ho: 'ほ',
  ba: 'ば', bi: 'び', bu: 'ぶ', be: 'べ', bo: 'ぼ',
  pa: 'ぱ', pi: 'ぴ', pu: 'ぷ', pe: 'ぺ', po: 'ぽ',
  ma: 'ま', mi: 'み', mu: 'む', me: 'め', mo: 'も',
  ya: 'や', yu: 'ゆ', yo: 'よ',
  ra: 'ら', ri: 'り', ru: 'る', re: 'れ', ro: 'ろ',
  la: 'ら', li: 'り', lu: 'る', le: 'れ', lo: 'ろ',
  wa: 'わ', wo: 'を', we: 'うぇ', wi: 'うぃ',
  // Syllabes composées (きゃ, しゅ…)
  kya: 'きゃ', kyu: 'きゅ', kyo: 'きょ', gya: 'ぎゃ', gyu: 'ぎゅ', gyo: 'ぎょ',
  sha: 'しゃ', shu: 'しゅ', she: 'しぇ', sho: 'しょ', sya: 'しゃ', syu: 'しゅ', syo: 'しょ',
  ja: 'じゃ', ju: 'じゅ', je: 'じぇ', jo: 'じょ', jya: 'じゃ', jyu: 'じゅ', jyo: 'じょ',
  zya: 'じゃ', zyu: 'じゅ', zyo: 'じょ',
  cha: 'ちゃ', chu: 'ちゅ', che: 'ちぇ', cho: 'ちょ', tya: 'ちゃ', tyu: 'ちゅ', tyo: 'ちょ',
  nya: 'にゃ', nyu: 'にゅ', nyo: 'にょ', hya: 'ひゃ', hyu: 'ひゅ', hyo: 'ひょ',
  bya: 'びゃ', byu: 'びゅ', byo: 'びょ', pya: 'ぴゃ', pyu: 'ぴゅ', pyo: 'ぴょ',
  mya: 'みゃ', myu: 'みゅ', myo: 'みょ', rya: 'りゃ', ryu: 'りゅ', ryo: 'りょ',
  // Sons étrangers, surtout écrits en katakana (ファ, ティ…)
  fa: 'ふぁ', fi: 'ふぃ', fe: 'ふぇ', fo: 'ふぉ', va: 'ゔぁ', vi: 'ゔぃ', vu: 'ゔ', ve: 'ゔぇ', vo: 'ゔぉ',
  thi: 'てぃ', tei: 'てぃ', dhi: 'でぃ', twu: 'とぅ', dwu: 'どぅ', tsa: 'つぁ',
  // Petits kana, avec x ou l devant : « xtsu » → っ
  xa: 'ぁ', xi: 'ぃ', xu: 'ぅ', xe: 'ぇ', xo: 'ぉ', xya: 'ゃ', xyu: 'ゅ', xyo: 'ょ', xtu: 'っ', xtsu: 'っ',
  '-': 'ー', nn: 'ん', "n'": 'ん',
};

const VOWELS = 'aiueo';

/** ひらがな → カタカナ (les deux alphabets sont décalés de 0x60 dans Unicode) */
export const toKatakana = (s) => s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
/** カタカナ → ひらがな */
export const toHiragana = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/**
 * @param {string} text   lettres latines (le reste est recopié tel quel)
 * @param {{ typing?: boolean }} options  typing : garder la fin inachevée en lettres
 */
export function romajiToKana(text, { typing = false } = {}) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const lower = rest.toLowerCase();
    const upper = rest[0] !== rest[0].toLowerCase(); // majuscule → katakana
    const emit = (kana, length) => {
      out += upper ? toKatakana(kana) : kana;
      i += length;
    };

    // Consonne doublée → っ (sauf « nn », qui donne ん)
    const c = lower[0];
    if (c === lower[1] && /[bcdfghjkmpqrstvwxyz]/.test(c)) {
      emit('っ', 1);
      continue;
    }
    // « tch » (« matcha ») : petit っ, comme une consonne doublée
    if (lower.startsWith('tch')) {
      emit('っ', 1);
      continue;
    }
    // « nn » : ん, sauf devant une voyelle (« konnichi » : こん + にち).
    // Pendant la frappe, un « nn » final attend la lettre suivante pour décider.
    if (lower.startsWith('nn')) {
      const next = lower[2];
      if (next === undefined && typing) {
        out += rest;
        break;
      }
      if (next !== undefined && (VOWELS.includes(next) || next === 'y')) {
        emit('ん', 1);
        continue;
      }
    }
    // « n » suivi d'une consonne (autre que y) → ん
    if (c === 'n' && lower[1] && !VOWELS.includes(lower[1]) && lower[1] !== 'y' && lower[1] !== 'n' && lower[1] !== "'") {
      if (/[a-z]/.test(lower[1])) {
        emit('ん', 1);
        continue;
      }
    }
    let matched = false;
    for (const length of [4, 3, 2, 1]) {
      const kana = TABLE[lower.slice(0, length)];
      if (kana !== undefined && lower.length >= length) {
        emit(kana, length);
        matched = true;
        break;
      }
    }
    if (matched) continue;

    // Rien de connu ici. En fin de texte, pendant la frappe, ce sont peut-être
    // les premières lettres d'une syllabe : on les laisse telles quelles.
    if (typing && /^[a-z']+$/i.test(rest) && rest.length <= 3) {
      out += rest;
      break;
    }
    if (c === 'n') {
      emit('ん', 1); // « n » final : ん
      continue;
    }
    out += rest[0];
    i += 1;
  }
  return out;
}
