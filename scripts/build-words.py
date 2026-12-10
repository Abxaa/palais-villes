# Fabrique src/game/words.js à partir de scripts/mots.txt.
#
# mots.txt : une catégorie par ligne commençant par « # », puis les mots
# séparés par des virgules. Les doublons sont retirés.
# Usage : python scripts/build-words.py
import json, unicodedata

words, seen = [], set()
for line in open('scripts/mots.txt', encoding='utf-8'):
    line = line.strip()
    if not line or line.startswith('#'):
        continue
    for w in (w.strip() for w in line.split(',')):
        key = unicodedata.normalize('NFC', w.lower())
        if w and key not in seen:
            seen.add(key)
            words.append(w)

lines = []
for i in range(0, len(words), 8):
    lines.append('  ' + ', '.join(json.dumps(w, ensure_ascii=False) for w in words[i:i + 8]) + ',')
with open('src/game/words.js', 'w', encoding='utf-8', newline='\n') as f:
    f.write('// Banque de mots pour l\'entraînement « liste de mots » : des objets concrets,\n')
    f.write('// faciles à se représenter. Fichier généré par scripts/build-words.py à partir\n')
    f.write('// de scripts/mots.txt : modifiez plutôt mots.txt, puis relancez le script.\n\n')
    f.write('export default [\n' + '\n'.join(lines) + '\n];\n')
print(len(words), 'mots')
