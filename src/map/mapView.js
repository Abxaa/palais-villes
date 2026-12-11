// Vue carte 2D : MapLibre GL JS avec les tuiles vectorielles d'OpenFreeMap.
//
// Ce module ne connaît pas le store : il reçoit l'état à afficher (render) et
// signale les gestes de l'utilisateur par des callbacks. C'est main.js qui relie
// les deux. Une vue « bête » comme celle-ci est plus simple à comprendre et à tester.

import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre décode les tuiles dans un « Web Worker », un script exécuté en
// parallèle pour ne pas bloquer l'interface. Par défaut, il cherche ce fichier
// à côté de son propre code. Mais Vite regroupe la bibliothèque ailleurs, et le
// worker devient introuvable (« Worker failed to load »). Le suffixe `?url`
// demande à Vite de livrer le fichier tel quel et de nous donner son adresse,
// que l'on transmet à MapLibre.
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

maplibregl.setWorkerUrl(maplibreWorkerUrl);

// « positron » est un style clair et sobre : les marqueurs ressortent bien.
// Autres styles OpenFreeMap : 'liberty', 'bright'.
const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
const PARIS = { center: [2.3488, 48.8534], zoom: 13 }; // [longitude, latitude]

/**
 * @param {HTMLElement} container
 * @param {{
 *   onMapClick: (lngLat: {lng: number, lat: number}) => void,
 *   onMarkerClick: (id: string) => void,
 *   onMarkerMoved: (id: string, lngLat: {lng: number, lat: number}) => void,
 *   onQuarterOpen: (code: number) => void,   // « Ouvrir le plateau » d'un quartier
 * }} handlers
 */
export function createMapView(container, handlers) {
  const map = new maplibregl.Map({
    container,
    style: STYLE_URL,
    center: PARIS.center,
    zoom: PARIS.zoom,
  });
  // Zoom + boussole (un clic sur la boussole remet le nord en haut).
  map.addControl(new maplibregl.NavigationControl(), 'top-right');
  // Tourner la carte. Au doigt, on peut aussi faire tourner deux doigts l'un
  // autour de l'autre, mais le geste est délicat sur un petit écran : ces
  // boutons tournent de 45° à chaque appui.
  map.addControl(rotateControl(), 'top-right');
  map.addControl(new maplibregl.ScaleControl(), 'bottom-left');

  let addMode = false;

  map.on('click', (e) => {
    // Les marqueurs sont des éléments HTML posés au-dessus de la carte : un clic
    // sur l'un d'eux remonte aussi jusqu'à la carte. On l'ignore ici, puisque
    // le marqueur gère déjà son propre clic.
    if (e.originalEvent.target.closest('.place-marker, .maplibregl-popup')) return;
    handlers.onMapClick({ lng: e.lngLat.lng, lat: e.lngLat.lat });
    // Hors mode ajout, un clic sur un quartier propose d'ouvrir son plateau.
    if (!addMode) showQuarterPopup(e);
  });

  // --- Les quartiers : survol et bulle « Ouvrir le plateau » -------------------
  //
  // Les 80 quartiers de Paris sont une couche de la carte : MapLibre les
  // dessine lui-même, comme les rues, à partir du fichier GeoJSON.

  map.on('load', () => {
    map.addSource('quartiers', {
      type: 'geojson',
      data: `${import.meta.env.BASE_URL}data/quartiers-paris.geojson`,
      promoteId: 'code', // l'attribut « code » sert d'identifiant (pour le survol)
    });
    map.addLayer({
      id: 'quartiers-fill',
      type: 'fill',
      source: 'quartiers',
      paint: {
        'fill-color': '#069e2d',
        // « feature-state » : un état que l'on change depuis le code (ici, survolé ou non)
        'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.14, 0],
      },
    });
    map.addLayer({
      id: 'quartiers-line',
      type: 'line',
      source: 'quartiers',
      paint: { 'line-color': '#058e3f', 'line-opacity': 0.5, 'line-width': 1.2 },
    });
  });

  let hovered = null;
  const setHover = (code) => {
    if (hovered !== null) map.setFeatureState({ source: 'quartiers', id: hovered }, { hover: false });
    hovered = code;
    if (code !== null) map.setFeatureState({ source: 'quartiers', id: code }, { hover: true });
  };
  map.on('mousemove', 'quartiers-fill', (e) => {
    setHover(e.features[0].id);
    if (!addMode) map.getCanvas().style.cursor = 'pointer';
  });
  map.on('mouseleave', 'quartiers-fill', () => {
    setHover(null);
    if (!addMode) map.getCanvas().style.cursor = '';
  });

  const popup = new maplibregl.Popup({ closeButton: true, maxWidth: '260px' });

  function showQuarterPopup(e) {
    const feature = map.queryRenderedFeatures(e.point, { layers: ['quartiers-fill'] })[0];
    if (!feature) return;
    const { code, nom, arrondissement } = feature.properties;
    // Contenu construit avec textContent : jamais de HTML venant des données.
    const box = document.createElement('div');
    box.className = 'quarter-popup';
    const title = document.createElement('strong');
    title.textContent = nom;
    const sub = document.createElement('span');
    sub.textContent = arrondissement === 1 ? '1er arrondissement' : `${arrondissement}e arrondissement`;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-primary btn-small';
    button.textContent = 'Ouvrir le plateau';
    button.addEventListener('click', () => {
      popup.remove();
      handlers.onQuarterOpen(code);
    });
    box.append(title, sub, button);
    popup.setLngLat(e.lngLat).setDOMContent(box).addTo(map);
  }

  /** id → { marker, el, inner, place } : les marqueurs actuellement sur la carte */
  const markers = new Map();

  function createMarker(place) {
    // Attention : MapLibre positionne `el` en modifiant son style `transform`.
    // On ne met donc aucun transform CSS sur `el` lui-même ; les effets visuels
    // (agrandissement à la sélection…) vont sur l'élément intérieur `inner`.
    const el = document.createElement('div');
    el.className = 'place-marker';
    const inner = document.createElement('div');
    inner.className = 'place-marker__inner';
    el.append(inner);

    el.addEventListener('click', () => handlers.onMarkerClick(place.id));

    const marker = new maplibregl.Marker({ element: el, draggable: true })
      .setLngLat([place.lng, place.lat])
      .addTo(map);

    marker.on('dragend', () => {
      const { lng, lat } = marker.getLngLat();
      handlers.onMarkerMoved(place.id, { lng, lat });
    });

    return { marker, el, inner, place: null };
  }

  /**
   * Met la carte en accord avec l'état. Plutôt que de tout effacer et tout
   * recréer, on compare avec ce qui est déjà affiché (« diff ») :
   * on crée les nouveaux marqueurs, on met à jour ceux qui ont changé et on
   * supprime ceux qui ont disparu.
   */
  function render({ places, selectedId }) {
    const seen = new Set();

    places.forEach((place, index) => {
      seen.add(place.id);
      let entry = markers.get(place.id);
      if (!entry) {
        entry = createMarker(place);
        markers.set(place.id, entry);
      }

      // Grâce aux mises à jour immuables du store, « a changé » veut simplement
      // dire « ce n'est plus le même objet ».
      if (entry.place !== place) {
        entry.marker.setLngLat([place.lng, place.lat]);
        entry.el.title = place.title || '(sans titre)';
        entry.inner.style.backgroundImage = place.image ? `url("${place.image.url}")` : '';
        entry.inner.classList.toggle('has-image', Boolean(place.image));
        entry.place = place;
      }
      // Sans image, le marqueur affiche le numéro du lieu.
      entry.inner.textContent = place.image ? '' : String(index + 1);
      entry.el.classList.toggle('is-selected', place.id === selectedId);
    });

    for (const [id, entry] of markers) {
      if (!seen.has(id)) {
        entry.marker.remove();
        markers.delete(id);
      }
    }
  }

  function setAddMode(on) {
    addMode = on;
    if (on) popup.remove();
    map.getCanvas().style.cursor = on ? 'crosshair' : '';
  }

  function flyTo(place) {
    map.flyTo({ center: [place.lng, place.lat], zoom: Math.max(map.getZoom(), 16) });
  }

  /** Cadre la carte pour montrer tous les lieux (après un import, par exemple). */
  function fitPlaces(places) {
    if (places.length === 0) return;
    if (places.length === 1) {
      flyTo(places[0]);
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const p of places) bounds.extend([p.lng, p.lat]);
    map.fitBounds(bounds, { padding: 80, maxZoom: 17 });
  }

  function getCenter() {
    const { lng, lat } = map.getCenter();
    return { lng, lat };
  }

  /** La carte a changé de taille (panneau plié ou déplié). */
  const resize = () => map.resize();

  return { map, render, setAddMode, flyTo, fitPlaces, getCenter, resize };
}

/** Boutons ↺ ↻ pour tourner la carte, au style des boutons de MapLibre. */
function rotateControl() {
  let box = null;
  return {
    onAdd(map) {
      box = document.createElement('div');
      box.className = 'maplibregl-ctrl maplibregl-ctrl-group map-turn';
      for (const [label, title, step] of [['↺', 'Tourner à gauche', -45], ['↻', 'Tourner à droite', 45]]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.title = title;
        b.setAttribute('aria-label', title);
        b.textContent = label;
        // Le « bearing » est l'angle du nord : l'augmenter fait tourner la carte
        // dans le sens inverse des aiguilles d'une montre, d'où le signe moins.
        b.addEventListener('click', () => map.easeTo({ bearing: map.getBearing() - step, duration: 400 }));
        box.append(b);
      }
      return box;
    },
    onRemove() {
      box.remove();
    },
  };
}
