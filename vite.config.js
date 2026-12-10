// Configuration de Vite.
//
// 1. base : sur GitHub Pages, le site est servi dans un sous-dossier
//    (https://<compte>.github.io/palais-villes/). Vite doit le savoir pour
//    écrire les bons chemins vers les fichiers. En développement : la racine.
//
// 2. Le service worker (hors ligne) : un petit plugin maison lit le modèle
//    src/sw/sw.js, y écrit la liste de tous les fichiers produits par le build
//    et le dépose à la racine du site sous le nom sw.js.

import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig } from 'vite';

/** Tous les fichiers d'un dossier, sous-dossiers compris. */
function listFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
}

function serviceWorker() {
  return {
    name: 'palais-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = [
        ...Object.keys(bundle),     // code et styles produits par Vite
        ...listFiles('public'),     // dictionnaire, quartiers, icônes, manifeste
      ].filter((f) => !f.endsWith('.map') && f !== 'index.html');
      const source = readFileSync('src/sw/sw.js', 'utf8')
        // On remplace le code (« = __PRECACHE__; »), pas les mentions en commentaire.
        .replace('= __PRECACHE__;', `= ${JSON.stringify(files, null, 2)};`)
        .replace("'__VERSION__'", `'${Date.now().toString(36)}'`);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig(({ command, isPreview }) => ({
  // « npm run dev » : racine. « npm run build » et « npm run preview » : sous-dossier.
  base: command === 'serve' && !isPreview ? '/' : '/palais-villes/',
  plugins: [serviceWorker()],
}));
