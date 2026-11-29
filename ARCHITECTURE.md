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
| Bâtiments | **BD TOPO (IGN)** via le WFS de la Géoplateforme (OSM/Overpass possible plus tard pour d'autres villes) | La BD TOPO a des hauteurs fiables sur Paris. OSM est universel, mais ses hauteurs sont incomplètes. Pour l'instant, le sol est supposé plat (le relief est ignoré). |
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
    cityView.js         barre d'outils 3D et orchestration     (étape 2)
    quarters.js         liste des quartiers                    (étape 2)
    projection.js       lng/lat → mètres locaux (origine : Notre-Dame) (étape 2)
    buildingsLoader.js  WFS IGN BD TOPO, paginé, par quartier  (étape 2)
    wireframe.js        arêtes et faces « lignes cachées »     (étape 2)
    scene3d.js          scène, caméra, MapControls, rendu      (étape 2)
    panels.js           lieux en panneaux 3D, clic → sélection (étape 3)
    placeCard.js        image + titre dessinés en texture     (étape 3)
    walkControls.js     marche à la première personne (souris capturée, ZQSD/WASD) (étape 4)
    footprints.js       « ce point est-il dans un bâtiment ? » : collisions, atterrissage (étape 4)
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
