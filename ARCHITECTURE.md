# Palais des villes : architecture

Application web pour construire des palais mentaux (méthode des lieux) sur de vraies villes,
en commençant par Paris.

## Choix techniques

| Besoin | Choix | Pourquoi |
|---|---|---|
| Outil de dev / bundler | **Vite** | Serveur de dev instantané, imports `npm` dans le navigateur, build simple. |
| Langage | **JavaScript (modules ES)**, sans framework | L'appli tient surtout dans deux canvas (carte et 3D). Un framework UI ajouterait des concepts sans grand bénéfice. |
| Carte 2D | **MapLibre GL JS** + style **OpenFreeMap** | Libre, gratuit, sans clé d'API. |
| 3D | **three.js** | Standard de fait pour WebGL. |
| Bâtiments et sol | **BD TOPO (IGN)** via le WFS de la Géoplateforme (OSM/Overpass possible plus tard pour d'autres villes) | La BD TOPO a des hauteurs fiables sur Paris, et aussi les rues (avec nom officiel et largeur), l'eau et la végétation. OSM est universel, mais ses hauteurs sont incomplètes. Le sol est supposé plat (le dénivelé est ignoré). |
| Style de la 3D | Maquette colorée : façades et toits selon l'époque, monuments modelés à la main, arbres, soleil et ombres | On se souvient mieux d'un endroit que l'on reconnaît. Tout est calculé au chargement, sauf les fenêtres, peintes pixel par pixel par le GPU : des milliers de fenêtres sans aucun sommet en plus. |
| Fluidité (puce graphique intégrée) | Rendu à la demande, tuiles de 400 m avec niveau de détail, ombres calculées une seule fois, caméra qui reste au-dessus du plateau, résolution adaptative | On ne dessine que si l'image change, et seulement ce qui est proche. Si ça rame encore, on dessine moins de pixels. `?fps` dans l'adresse affiche un compteur. |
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
  ui/sidebar.js         panneau : onglets, liste des lieux, formulaire (étape 1)
  utils/image.js        redimensionnement des images          (étape 1)
  utils/geo.js          point dans polygone, rectangle englobant (étape 2)
  city3d/               chargé à la demande (import dynamique)
    cityView.js         chef d'orchestre du plateau : barre d'outils, chargement, assemblage (étape 2)
    quarters.js         liste des quartiers                    (étape 2)
    projection.js       lng/lat → mètres locaux (origine : Notre-Dame) (étape 2)
    lookup.js           « qu'y a-t-il à cet endroit ? » : grille pour répondre vite

    — les données —
    wfs.js              accès générique au WFS IGN (pagination, nouvel essai si l'IGN est débordé)
    buildingsLoader.js  bâtiments d'un quartier : hauteur, époque, matériaux, nature (étape 2)
    contextLoader.js    tout le reste : rues, eau, végétation, ponts, rails, stades, lieux connus
    knownPlaces.js      quels endroits connus nommer, du plus au moins important

    — la maquette —
    palette.js          toutes les couleurs de la ville
    buildingStyle.js    époque et matériaux → couleur des murs, motif des fenêtres, forme du toit
    wireframe.js        géométrie des bâtiments : murs, toits, cheminées, arêtes (étape 2)
    roofs.js            forme des toits : faire reculer un contour vers l'intérieur
    neighbours.js       quels immeubles se touchent (murs mitoyens)
    facadeMaterial.js   fenêtres, balcons, vitrines et lucarnes peints par le GPU (shader)
    monuments/          maquettes des monuments : index.js (la liste), kit.js (la boîte à outils)
    structures.js       murs des quais, ponts et leurs arches, clochers des églises ordinaires
    ground.js           sol : chaussées, allées, Seine, pelouses, rails, noms de rues
    trees.js            arbres (une seule forme, dessinée des milliers de fois : InstancedMesh)
    board.js            le plateau : dessus (pochoir qui découpe le sol au contour), socle, table, ombre

    — la scène et ce qu'on pose dessus —
    scene3d.js          caméra, soleil et ombres, rendu à la demande, niveau de détail, vols de caméra (étape 2)
    quality.js          résolution adaptative, compteur ?fps
    labels.js           noms des endroits connus, en HTML par-dessus le canvas
    panels.js           lieux du palais : cartes et pastilles, clic → sélection (étape 3)
    placeCard.js        dessin d'une carte (simple ou complète) dans une texture (étape 3)
    placeBuildings.js   bâtiment de chaque lieu repeint en vert (anneau au sol si hors bâtiment)
    streets.js          chemin à pied d'un lieu à l'autre par les vraies rues (algorithme A*)
    routePath.js        tracé du parcours sur le plateau, et pion pendant la lecture
    training.js         mode entraînement : questions, score, encart (cityView.js masque les lieux et lit les clics)
  route/routePlayer.js  lecture du parcours, étape par étape   (étape 4)

  game/setup.js             réglages de l'entraînement (onglet « Entraînement »)
  game/wordGame.js          exercice « liste de mots » : mémoriser, vérifier, score
  game/placeQuiz.js         exercice « Où est… ? » : retrouver un lieu sur le plateau
  game/progress.js          parties finies et listes gardées ; records, étoiles, étapes fragiles
  game/progressView.js      ce qu'en montre le panneau
  game/words.js             les mots
  itinerary/planner.js      propose les étapes d'un quartier et les range en un chemin court
  itinerary/itineraries.js  un itinéraire par quartier, gardé dans IndexedDB
  itinerary/editor.js       écran de réglage : parcourir, ajouter, déplacer, renommer, supprimer
  ui/gameMode.js            pendant une partie : écran allumé, geste « retour » du téléphone
  ui/dom.js                 raccourcis el() et button()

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

### Le style « maquette »

La BD TOPO donne pour chaque bâtiment un contour, une hauteur et, souvent, une date et des matériaux.
`buildingStyle.js` en déduit son allure. La façade suit surtout l'époque :

| Époque | Façade |
|---|---|
| avant 1840 | enduit clair, fenêtres étroites à volets |
| 1840–1914 (haussmannien) | pierre, balcons filants, boutiques au rez-de-chaussée |
| 1915–1945 | brique ou enduit |
| depuis 1946 | béton ou enduit ; verre pour les tours et les bureaux |

Le toit suit le matériau : zinc et ardoise donnent des combles à la Mansart avec lucarnes, la tuile un toit
à quatre pans, le gravier une terrasse. Quand l'IGN ne dit rien, on parie sur le plus courant ; un bâtiment
sans date prend l'époque du voisin avec qui il partage le plus de mur.

- **Toits** (`roofs.js`) : le contour du bâtiment recule vers l'intérieur en montant. Les murs mitoyens ne
  reculent pas : les toits d'une même rue forment une ligne continue. Si la forme est trop découpée, on
  réessaie avec un contour simplifié ; en dernier recours, le toit reste plat (quelques cas sur cent,
  surtout de petites annexes sur cour).
- **Fenêtres** (`facadeMaterial.js`) : chaque mur porte quatre nombres (`facade` : travée, hauteur, hauteur
  d'étage, motif). Le GPU en déduit si un pixel tombe sur une vitre, un balcon ou une vitrine.
- **Lumière** : un soleil au sud-ouest et un ciel bleuté. Les ombres portées sont toujours là.
- Pour changer l'ambiance, tout se passe dans `palette.js`.

### Monuments

La BD TOPO ne connaît d'un monument que son contour : la tour Eiffel y est un empilement de boîtes.
Vingt-cinq monuments ont donc leur maquette, posée à la bonne place et dans le bon sens (`monuments/index.js`).

Pour en ajouter un :

1. écrire une fonction qui le modèle avec la boîte à outils (`kit.js` : `box`, `prism`, `dome`, `columns`…),
   en mètres, façade tournée vers +z ;
2. l'ajouter à la liste `MONUMENTS` avec sa position, l'orientation de sa façade (`facing`, en degrés depuis le
   nord) et la zone où il remplace les bâtiments de l'IGN (`replaces`, largeur × profondeur).

La liste `FIXES`, juste en dessous, corrige quelques erreurs de l'IGN (l'esplanade de la bibliothèque
François-Mitterrand, par exemple, est donnée à 90 m de haut).

### Noms des lieux (case « Noms »)

Monuments, églises, musées, théâtres, jardins, places, stations de métro… `knownPlaces.js` les choisit et les
classe par importance. À chaque image, `labels.js` les prend dans l'ordre et n'affiche un nom que s'il ne
recouvre ni un autre nom, ni un de vos panneaux : en s'approchant, de plus en plus de noms apparaissent.

### Vos lieux et le parcours (case « Parcours »)

- **Cartes** (`panels.js`, `placeCard.js`) : le numéro et le mot, toujours à la même taille à l'écran et par-dessus
  les immeubles. Une carte qui en gênerait une autre se relève sur son mât ; s'il n'y a pas la place, elle se
  réduit à une pastille numérotée, qui s'ouvre au survol. Le lieu sélectionné montre sa carte complète.
- **Bâtiment du lieu** : son toit et ses murs sont repeints en vert, directement dans la géométrie
  (`repaint`, dans `scene3d.js`).
- **Tracé** (`streets.js`, `routePath.js`) : un ruban suit les vraies rues d'un lieu au suivant, avec des chevrons
  dans le sens de la marche. Il reste visible en transparence derrière les immeubles. En tirets, le parcours
  passe par un autre quartier entre les deux.
- Pendant « Rejouer le parcours », l'étape en cours est orange et un pion marche jusqu'au lieu.
- Le tracé est caché pendant l'entraînement : il donnerait les réponses.

## Adresse automatique des lieux

Quand on pose ou déplace un lieu, `utils/geocode.js` interroge le géocodeur inverse de la Géoplateforme IGN
(`data.geopf.fr/geocodage/reverse`, gratuit, sans clé). Seules les coordonnées sont envoyées. On obtient
l'adresse la plus proche (Base Adresse Nationale) et le lieu nommé le plus proche (BD TOPO). `main.js` écrit
ce bloc dans la section « Endroit » (`place.location`). La rue (`place.street`) s'affiche sur le panneau 3D.

## Apprentissage du japonais

Chaque lieu porte un mot : **Titre** = le mot en français, **Notes** = sa traduction japonaise.
Sur le plateau, la carte affiche le numéro et le mot français. Quand on clique sur le lieu (sélection),
elle s'agrandit : l'image, la rue et, dans une bande sombre, la traduction.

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

## Le panneau

Deux onglets (`ui/sidebar.js`) : « Entraînement », ouvert au départ, et « Mes lieux ». Le dernier onglet choisi est
retenu dans le navigateur. Toucher un lieu, sur la carte ou sur le plateau, ouvre « Mes lieux ».

Le bouton ◀ / ▶ (en haut à gauche ; sur téléphone, la poignée) plie le panneau : la carte ou le plateau passent en
pleine largeur. Le choix est retenu dans le navigateur (localStorage).

Sur la **carte 2D**, un quartier est d'autant plus vert qu'il est bien su (un cran dès qu'on s'y entraîne, puis un par
étoile). Celui de l'entraînement a un contour épais. Toucher un quartier propose « S'entraîner ici ».

## Application sur téléphone (PWA) et hors ligne

- `public/manifest.webmanifest` + `public/icons/` : nom, icône (torii vert) et
  couleurs utilisés quand on « installe » l'appli sur l'écran d'accueil.
- `src/sw/sw.js` : le service worker (modèle). Au build, le plugin de
  `vite.config.js` y écrit la liste des fichiers de l'appli et le dépose dans
  `dist/sw.js`. Il est enregistré dans `src/main.js` (version publiée seulement).
  - fichiers de l'appli, dictionnaire, quartiers : copiés dès la 1re visite ;
  - fond de carte : les zones déjà vues restent disponibles hors ligne ;
  - données des plateaux (IGN) : les quartiers déjà ouverts en ligne
    s'ouvrent hors ligne. Si les demandes faites à l'IGN changent (autres
    attributs, autres couches), augmenter le numéro de `DATA` dans `sw.js` : les
    anciennes réponses sont effacées, et chaque quartier est à rouvrir une fois
    en ligne ;
  - adresses automatiques : nécessitent une connexion.
- `.github/workflows/deploy.yml` : à chaque `git push` sur `main`, GitHub
  construit l'appli et la publie sur GitHub Pages
  (`https://<compte>.github.io/palais-villes/`).
- `vite.config.js` : `base` vaut `/palais-villes/` pour le build et le preview,
  `/` pour `npm run dev`.

## Itinéraires d'entraînement

La méthode des lieux demande un chemin toujours identique. Chaque quartier a donc son itinéraire : une liste
d'étapes `{ id, name, lng, lat }`, dans l'ordre, séparée de vos lieux. Le mot n° 7 va à l'étape n° 7.

- **Proposition** (`planner.js`) : on prend les endroits du plus au moins connu, assez loin les uns des autres,
  puis des rues s'il en manque. Trois étapes sur dix au plus sont des ponts : ils se ressemblent. On cherche ensuite le chemin à pied le plus court qui les relie (premier essai
  « toujours au plus proche », puis améliorations successives). Aucun hasard : la proposition est toujours la même.
- **Prolonger ne change jamais les étapes déjà là** : les nouvelles s'ajoutent à la fin. 10 mots utilisent les
  10 premières étapes, 20 mots les 20 premières.
- **Affichage** (`showSteps`, dans `cityView.js`) : les étapes prennent la place de vos lieux et passent par les
  mêmes cartes et le même tracé. Seul le bâtiment de l'étape regardée est peint en vert.
- **Toucher un toit** (`pickSurface`, dans `scene3d.js`) donne un point de cet immeuble, et non le sol derrière lui.
- **Étape fragile** : elle a perdu son mot au moins deux fois, et une fois sur deux ou plus, sur ses six derniers
  essais. L'écran de réglage la signale. Déplacer une étape en fait une nouvelle, qui repart de zéro (nouvel id).
- **Sauvegarde** : IndexedDB, magasin `meta`, clé `itineraries`. Ils sont aussi dans l'export JSON.

Pendant la partie, le réglage « Itinéraire » choisit : étapes visibles, masquées (une étape n'apparaît que si l'on
touche son mot) ou sans itinéraire (plateau vide).

## Entraînement « liste de mots »

`game/setup.js` tient les réglages, `game/wordGame.js` la partie (encart `#word-game` sur le plateau) :

1. **Mémoriser** : ◀ ▶ avancent d'un mot au suivant ; sur le plateau, le pion marche jusqu'à son étape. Encart réduit,
   ces boutons restent, et le plateau prend tout l'écran.
2. **Vérifier** : on dévoile chaque mot et on se juge. Le plateau montre tout le quartier, puis **ne bouge plus** : aller
   voir l'étape du mot dévoilé serait une distraction, et un indice pour les suivants. Les boutons du moment sont dans
   le pied de l'encart, toujours au même endroit.
3. **Score** : toucher un mot montre son étape ; toucher ✓ ou ✗ corrige une erreur de jugement. « Garder pour demain »
   met la liste de côté (voir plus bas).

- La partie en cours est copiée dans `localStorage` (`palais.wordGame.current`) à chaque changement : si le téléphone
  ferme l'appli, l'onglet « Entraînement » propose de la reprendre (pendant 12 h).
- `game/words.js` : ~2250 objets concrets en français, généré par `python scripts/build-words.py` à partir de
  `scripts/mots.txt` (une catégorie par ligne « # », mots séparés par des virgules). Chargé au premier lancement
  seulement. Les mots des listes gardées ne ressortent pas dans une nouvelle liste.
- Plateau vide : `cityView.setPlacesHidden(true)` masque tous vos lieux.

## Exercice « Où est… ? »

`game/placeQuiz.js` : un nom est donné, on touche l'endroit sur le plateau. Dix questions, choisies parmi les étapes de
l'itinéraire et les quarante endroits les plus connus du quartier : d'abord ceux ratés la dernière fois, puis des
nouveaux, puis ceux déjà sus.

- Les noms des lieux et des rues sont cachés (`hideNames`), et toucher une carte vise ce qui est derrière (`aiming`).
- La distance (`distanceTo`, dans `planner.js`) vaut 0 sur l'endroit même : un jardin compte sur toute sa surface, une
  rue sur toute sa longueur, un immeuble tout entier. Jusqu'à 70 m environ, la réponse est juste.
- La vue ne bouge que si le vrai lieu est hors de l'écran.

## Progrès et rappels

`game/progress.js` ne garde que deux listes, `games` (les parties finies) et `lists` (les listes à réciter plus tard) ;
tout le reste se recalcule. IndexedDB, magasin `meta`, clé `training` ; aussi dans l'export JSON.

- **Rappels espacés** : une liste gardée revient après 1, 3, 7, 14 puis 30 jours. À partir de 80 % de mots retrouvés,
  on passe au rappel suivant ; en dessous, on repart de demain. La journée commence à 4 h du matin.
- **Étoiles d'un secteur**, avec 90 % des mots et au moins 10 mots : étapes visibles, étapes masquées, liste récitée un
  autre jour.
- Refaire la même liste aussitôt (« Même liste ») ne compte ni pour les records, ni pour les étoiles, ni pour les étapes.

## Sur téléphone, pendant une partie

`ui/gameMode.js` garde l'écran allumé (Wake Lock) et retient le geste « retour » : il quitte la partie, après
confirmation, au lieu de fermer l'appli. Pour cela, on ajoute une entrée à l'historique du navigateur au début.

Sur le plateau (`panels.js`), un doigt a droit à un peu d'imprécision : 10 px de tremblement, et 22 px autour d'une
pastille. Un geste à deux doigts n'est jamais un clic.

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

- ombres plus fines (carte des ombres de 4096 pixels de côté au lieu de 2048) ;
- résolution plafonnée à ×2 au lieu de ×1,5 (la résolution adaptative redescend si ça rame) ;
- cheminées, arbres et noms de rues visibles 1,8 fois plus loin.

Changer la taille ou la résolution du canvas efface son image : on redessine toujours dans le même tour de boucle
(`redraw`, dans `scene3d.js`), sinon l'écran clignote.

Les ombres sont calculées une seule fois par quartier (`shadowMap.autoUpdate = false`) : à chaque
image, on ne fait que les lire. C'est pour cela qu'elles restent allumées en qualité normale.

La case « Filaire » n'affiche que les arêtes des bâtiments.
