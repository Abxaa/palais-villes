# Palais des villes : architecture

Application web pour construire des palais mentaux (méthode des lieux) sur de vraies villes,
en commençant par Paris.

## Choix techniques

| Besoin | Choix | Pourquoi |
|---|---|---|
| Outil de dev / bundler | **Vite** | Serveur de dev instantané, imports `npm` dans le navigateur, build simple. |
| Langage | **JavaScript (modules ES)**, sans framework | L'appli tient surtout dans deux canvas (carte et 3D). Un framework UI ajouterait des concepts sans grand bénéfice. |
| Carte 2D | **MapLibre GL JS** + style **OpenFreeMap** | Libre, gratuit, sans clé d'API. |
| 3D | **three.js** | Standard de fait pour WebGL. `EdgesGeometry` donne directement les arêtes des bâtiments. |
| Bâtiments et sol | **BD TOPO (IGN)** via le WFS de la Géoplateforme (OSM/Overpass possible plus tard pour d'autres villes) | La BD TOPO a des hauteurs fiables sur Paris, et aussi les rues (avec nom officiel et largeur), l'eau et la végétation. OSM est universel, mais ses hauteurs sont incomplètes. Le sol est supposé plat (le dénivelé est ignoré). |
| Lisibilité de la 3D | Ombrage précalculé par sommet, lignes d'étage, fenêtres en shader, sol coloré, arbres, noms de rues, quais, ponts, flèches | Tout est calculé au chargement, sauf les fenêtres, calculées pixel par pixel par le GPU : des milliers de fenêtres sans aucun sommet en plus. |
| Fluidité (puce graphique intégrée) | Rendu à la demande, tuiles de 400/800 m avec niveau de détail, caméra qui reste au-dessus du plateau, résolution adaptative | On ne dessine que si l'image change, et seulement ce qui est proche. Si ça rame encore, on dessine moins de pixels. `?fps` dans l'adresse affiche un compteur. |
| Stockage | **IndexedDB** | Stocke des `Blob` (images) et beaucoup de données. `localStorage` est limité à ~5 Mo et ne prend que du texte. |

## Principe central : une seule source de vérité

```
            ┌──────────────┐
  actions → │    store     │ ← lieux, parcours, sélection
            └──────┬───────┘
          notifie  │  (pattern « observateur »)
        ┌──────────┼───────────┐
        ▼          ▼           ▼
   carte 2D     vue 3D      panneau UI
```

Les vues ne se parlent jamais directement. Elles lisent le store et lui envoient des actions.
C'est ce qui rend la fonctionnalité 3 (« les mêmes lieux dans les deux vues ») presque gratuite.

Les lieux sont stockés en **longitude/latitude (WGS84)**. La vue 3D les convertira en mètres locaux
autour d'une origine propre à chaque quartier.

## Structure des fichiers

```
index.html
public/data/quartiers-paris.geojson   80 quartiers (Ville de Paris, ODbL)
src/
  main.js               colle les modules entre eux, bascule 2D/3D
  styles.css
  state/store.js        données et abonnements               (étape 1)
  map/mapView.js        carte MapLibre et marqueurs           (étape 1)
  ui/sidebar.js         liste des lieux et formulaire         (étape 1)
  utils/image.js        redimensionnement des images          (étape 1)
  utils/geo.js          point dans polygone, rectangle englobant (étape 2)
  city3d/               chargé à la demande (import dynamique)
    cityView.js         plateau 3D : barre d'outils, chargement, ajout de lieux par clic (étape 2)
    quarters.js         liste des quartiers                    (étape 2)
    projection.js       lng/lat → mètres locaux (origine : Notre-Dame) (étape 2)
    wfs.js              accès générique au WFS IGN (pagination, rectangle)
    buildingsLoader.js  bâtiments d'un quartier (hauteur, étages, monuments) (étape 2)
    contextLoader.js    rues, eau, végétation, ponts, clochers autour du quartier
    wireframe.js        arêtes, lignes d'étage, faces ombrées (+ coordonnées de façade) (étape 2)
    facadeMaterial.js   fenêtres, vitrines et baies d'église peintes par le GPU (shader)
    structures.js       murs des quais, ponts (tablier, parapets), flèches, cheminées
    ground.js           sol : chaussées, Seine, verdure, arbres, noms de rues
    board.js            le plateau : dessus (pochoir/stencil qui découpe le sol au contour), socle, table, ombre
    scene3d.js          scène, caméra limitée au plateau, clic sur le sol, rendu à la demande, niveau de détail (étape 2)
    quality.js          résolution adaptative, compteur ?fps
    panels.js           lieux en panneaux 3D, clic → sélection (étape 3)
    placeBuildings.js   bâtiment de chaque lieu coloré sur le plateau (anneau au sol si hors bâtiment)
    training.js         mode entraînement : questions, score, encart (cityView.js masque les lieux et lit les clics)
    placeCard.js        image + titre dessinés en texture     (étape 3)
  route/routePlayer.js  lecture du parcours, étape par étape   (étape 4)

Le parcours est l'ordre de la liste des lieux (réordonnable avec ▲▼).
  storage/db.js         IndexedDB : magasins « places » et « meta » (ordre)  (étape 5)
  storage/autosave.js   abonné au store, n'écrit que les changements, regroupés (500 ms) (étape 5)
  storage/exportImport.js  fichier JSON autonome (images en data URL base64), import validé (étape 5)
```

## Modèle de données d'un lieu

```js
{
  id: "uuid",
  lng: 2.35, lat: 48.85,
  title: "Notre-Dame",
  notes: "…",
  image: { blob, width, height, url } | null,  // url = objectURL, recréée au chargement, jamais exportée
  createdAt, updatedAt
}
```

## Le plateau 3D

La vue 3D présente **un quartier à la fois**, comme une tuile de jeu de plateau posée sur une table.
On l'ouvre en cliquant sur un quartier de la carte 2D (bulle « Ouvrir le plateau »), ou depuis la liste.

- **Découpe au contour.** Rues, eau et verdure débordent du quartier. Plutôt que de couper des milliers
  de polygones, le dessus du plateau marque ses pixels dans le *stencil buffer* (un pochoir) et les
  couches du sol ne sont dessinées que là. Arbres, noms de rues, quais et ponts sont filtrés par un test
  « point dans le quartier ».
- **Caméra.** Inclinaison limitée à 65°, distance bornée, et le point regardé reste au-dessus du plateau :
  on tourne autour de la table sans jamais descendre dans les rues. La marche (ZQSD) a été retirée ;
  elle reste disponible dans l'historique git (commit `cf71517`).
- **Ajouter un lieu.** En mode ajout, un clic lance un rayon depuis la caméra jusqu'au plan du sol (y = 0) ;
  le point touché, s'il est dans le quartier, devient le nouveau lieu.
- Seuls les lieux du quartier affiché sont posés sur le plateau ; le parcours ouvre le plateau de chaque étape.

## Adresse automatique des lieux

Quand on pose ou déplace un lieu, `utils/geocode.js` interroge le géocodeur inverse de la Géoplateforme IGN
(`data.geopf.fr/geocodage/reverse`, gratuit, sans clé). Seules les coordonnées sont envoyées. On obtient
l'adresse la plus proche (Base Adresse Nationale) et le lieu nommé le plus proche (BD TOPO). `main.js` écrit
ce bloc dans la section « Endroit » (`place.location`). La rue (`place.street`) s'affiche sur le panneau 3D.

## Apprentissage du japonais

Chaque lieu porte un mot : **Titre** = le mot en français, **Notes** = sa traduction japonaise.
Sur le plateau, le panneau affiche le mot français en grand. Quand on clique sur le lieu (sélection),
le panneau se « retourne » à moitié : une bande sombre dévoile la traduction.

Saisie du japonais sans clavier japonais installé :

    src/ja/romaji.js         romaji → kana (table de syllabes ; MAJUSCULES → katakana)
    src/ja/dictionary.js     recherche des mots par lecture (dichotomie dans une liste triée)
    src/ui/kanaInput.js      conversion pendant la frappe, liste de mots, ↑ ↓ Entrée Échap
    scripts/build-ja-dict.mjs  fabrique public/data/ja-dict.json à partir de JMdict

Le dictionnaire vient de **JMdict** (EDRDG, licence CC BY-SA 4.0), version JSON « jmdict-simplified ».
On n'en garde que les mots courants et ceux qui ont une traduction française (≈ 34 000 lignes, 1,4 Mo,
chargé à la première utilisation). Le sens affiché est en français quand il existe, sinon en anglais.

## Mode entraînement

Bouton « 🎯 S'entraîner » du plateau : les lieux du quartier affiché disparaissent. Pour chaque mot (ordre
du parcours ou mélangé, question en français ou en japonais), on clique là où on pense l'avoir posé. Le vrai
lieu réapparaît (anneau vert) avec votre clic (anneau bleu), la distance et la traduction. On se note
soi-même (« Je l'avais » / « Raté ») ; à la fin : score et « Recommencer les ratés ». Le panneau de gauche
est replié pendant la partie, car la liste et la section Endroit donneraient les réponses.

## Panneau de gauche repliable

Le bouton ◀ / ▶ (en haut à gauche) plie le panneau : la carte ou le plateau passent en pleine largeur.
Le choix est retenu dans le navigateur (localStorage).

## Application sur téléphone (PWA) et hors ligne

- `public/manifest.webmanifest` + `public/icons/` : nom, icône (torii vert) et
  couleurs utilisés quand on « installe » l'appli sur l'écran d'accueil.
- `src/sw/sw.js` : le service worker (modèle). Au build, le plugin de
  `vite.config.js` y écrit la liste des fichiers de l'appli et le dépose dans
  `dist/sw.js`. Il est enregistré dans `src/main.js` (version publiée seulement).
  - fichiers de l'appli, dictionnaire, quartiers : copiés dès la 1re visite ;
  - fond de carte : les zones déjà vues restent disponibles hors ligne ;
  - données des plateaux (IGN) : les quartiers déjà ouverts en ligne
    s'ouvrent hors ligne ;
  - adresses automatiques : nécessitent une connexion.
- `.github/workflows/deploy.yml` : à chaque `git push` sur `main`, GitHub
  construit l'appli et la publie sur GitHub Pages
  (`https://<compte>.github.io/palais-villes/`).
- `vite.config.js` : `base` vaut `/palais-villes/` pour le build et le preview,
  `/` pour `npm run dev`.

## Entraînement « liste de mots »

- `src/game/wordGame.js` : réglages (panneau de gauche : nombre de mots,
  temps limite, secteur) et partie (encart `#word-game` sur le plateau).
  Étapes : mémoriser → vérifier (dévoiler chaque mot, ✓ / ✗) → score.
- `src/game/words.js` : ~2250 objets concrets en français, généré par
  `python scripts/build-words.py` à partir de `scripts/mots.txt` (une catégorie
  par ligne « # », mots séparés par des virgules). Chargé seulement au premier
  lancement d'une partie.
- Plateau vide : `cityView.setPlacesHidden(true)` masque tous les lieux.
- `quarters.js` exporte `fillQuarterSelect` (listes de quartiers groupées par
  arrondissement), utilisé par le plateau et par les réglages du jeu.

## Tourner la vue

- Carte 2D : boutons ↺ ↻ (45° par appui) sous le zoom ; la boussole remet le nord en haut.
- Plateau 3D (`scene3d.js`) : boutons ↺ · nord · ↻ en bas à droite (l'aiguille rouge
  montre le nord), rotation à deux doigts qui tournent l'un autour de l'autre (seuil de 7°
  pour ne pas tourner en zoomant), clic droit ou Ctrl + glisser à la souris.

## Mises à jour de l'appli installée

Rien à désinstaller : à l'ouverture, et à chaque retour au premier plan, le navigateur
cherche un nouveau `sw.js`. S'il en trouve un, la nouvelle version s'installe et un bandeau
« Nouvelle version disponible — Recharger » apparaît (`main.js`).

## Qualité du plateau 3D

Case « Haute qualité » de la barre du plateau (cochée d'office sur écran tactile,
choix retenu dans localStorage `palais-quality`). Réglages dans `QUALITY` (scene3d.js) :

- **Ombres portées** des bâtiments sur le sol : un `DirectionalLight` (soleil au sud-ouest,
  38° de hauteur, comme l'ombrage des murs) et un calque `ShadowMaterial` de la forme du
  plateau. La carte des ombres n'est calculée qu'au chargement du quartier
  (`shadowMap.autoUpdate = false`) : à chaque image, on ne fait que la lire.
- Résolution plafonnée à ×2 au lieu de ×1,5 (la résolution adaptative redescend si ça rame).
- Lignes d'étage, arbres et noms de rues visibles 1,8 fois plus loin.
