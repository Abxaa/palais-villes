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
 * }} handlers
 */
export function createMapView(container, handlers) {
  const map = new maplibregl.Map({
    container,
    style: STYLE_URL,
    center: PARIS.center,
    zoom: PARIS.zoom,
  });
  map.addControl(new maplibregl.NavigationControl(), 'top-right');
  map.addControl(new maplibregl.ScaleControl(), 'bottom-left');

  map.on('click', (e) => {
    // Les marqueurs sont des éléments HTML posés au-dessus de la carte : un clic
    // sur l'un d'eux remonte aussi jusqu'à la carte. On l'ignore ici, puisque
    // le marqueur gère déjà son propre clic.
    if (e.originalEvent.target.closest('.place-marker')) return;
    handlers.onMapClick({ lng: e.lngLat.lng, lat: e.lngLat.lat });
  });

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

  return { map, render, setAddMode, flyTo, fitPlaces, getCenter };
}
