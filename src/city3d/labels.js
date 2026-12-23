// Les noms des endroits connus, posés sur le plateau comme sur un plan de ville.
//
// Contrairement aux noms de rues (peints sur le sol), ce sont de simples
// éléments HTML placés par-dessus le canvas : le texte reste parfaitement net
// et garde la même taille, de près comme de loin.
//
// Un quartier compte jusqu'à une centaine d'endroits connus. À chaque image, on
// les prend du plus au moins important et on n'affiche un nom que s'il ne
// recouvre ni un nom déjà posé, ni un de vos panneaux. En s'approchant, la
// place se libère et les noms plus modestes apparaissent.

import { Vector3 } from 'three';

// Petites icônes dessinées dans un carré de 16 × 16
const ICONS = {
  landmark: 'M8 1.8 9.9 6l4.5.5-3.4 3 1 4.5L8 11.7 4 14l1-4.5-3.4-3L6.1 6z',
  church: 'M7 2h2v3h3v2H9v7H7V7H4V5h3z',
  worship: 'M8 2.2 9.6 6l4 .3-3.1 2.6 1 3.9L8 10.7l-3.5 2.1 1-3.9L2.4 6.3l4-.3z',
  museum: 'M8 2 14 5.5V7H2V5.5zM3 8h2v4H3zm4 0h2v4H7zm4 0h2v4h-2zM2 12.5h12V14H2z',
  monument: 'M7 2h2l.7 7H6.3zM5 10h6v1.5H5zM4 12h8v2H4z',
  civic: 'M8 1.8 9 4v1h4.5v2h-11V5H7V4zM3.5 8H6v4H3.5zm3.7 0h1.6v4H7.2zM10 8h2.5v4H10zM2 12.5h12V14H2z',
  theatre: 'M3 3h10v5.2A5 5 0 0 1 8 13.4a5 5 0 0 1-5-5.2zm2.2 2.4v1.4h2V5.4zm3.6 0v1.4h2V5.4zM5.4 8.6a2.7 2.7 0 0 0 5.2 0z',
  library: 'M2 3.5c2.2-.7 4.2-.6 6 .6 1.8-1.2 3.8-1.3 6-.6v8.7c-2.2-.6-4.2-.5-6 .7-1.8-1.2-3.8-1.3-6-.7z',
  school: 'M8 3 15 6.3 8 9.6 1 6.3zM4 8.7l4 1.9 4-1.9v2.5c-1.1 1-2.5 1.5-4 1.5s-2.9-.5-4-1.5z',
  hospital: 'M6.5 3h3v3.5H13v3H9.5V13h-3V9.5H3v-3h3.5z',
  market: 'M3 3h10l1 3.5c0 .9-.7 1.5-1.5 1.5S11 7.4 11 6.5C11 7.4 10.3 8 9.5 8S8 7.4 8 6.5C8 7.4 7.3 8 6.5 8S5 7.4 5 6.5C5 7.4 4.3 8 3.5 8S2 7.4 2 6.5zM3 9h10v4H3z',
  park: 'M8 2c2.3 0 4 1.7 4 3.7 1 .5 1.5 1.3 1.5 2.3 0 1.5-1.2 2.5-2.7 2.5H9V14H7v-3.5H5.2c-1.5 0-2.7-1-2.7-2.5 0-1 .5-1.8 1.5-2.3C4 3.7 5.7 2 8 2z',
  square: 'M3 3h10v10H3zm2 2v6h6V5z',
  sport: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zm0 3 2.3 1.7-.9 2.7H6.6l-.9-2.7z',
  metro: 'M3 12.5 5 3.5h1.6L8 8l1.4-4.5H11l2 9h-1.9l-1.2-5.6L8.6 11H7.4L6.1 6.9 4.9 12.5z',
  train: 'M4 2.5h8v8L10.5 12l1.5 1.5h-2L8.8 12H7.2L6 13.5H4L5.5 12 4 10.5zm1.5 1.7v3h5v-3zm.3 4.5v1.3h1.3V8.7zm3.1 0v1.3h1.3V8.7z',
};

const GAP = 6;             // px entre deux noms
const EDGE = 4;            // px entre un nom et le bord de l'écran…
const BOTTOM = 28;         // … sauf en bas, où se trouvent l'aide et la source des données
const AREA_PER_LABEL = 30_000; // px² d'écran par nom, au plus : au-delà, on ne voit plus la ville
const MIN_LABELS = 7, MAX_LABELS = 42;

/**
 * @param {{ camera, domElement: HTMLElement, onFrame: Function, invalidate: () => void }} scene3d
 * @param {() => Array<{ left, right, top, bottom }>} getObstacles  rectangles à éviter (les panneaux)
 */
export function createLabelLayer(scene3d, getObstacles) {
  const layer = document.createElement('div');
  layer.className = 'known-places';
  layer.setAttribute('aria-hidden', 'true'); // décor : les noms utiles sont déjà dans « Endroit »
  // Juste après le canvas : sous la barre d'outils et la boussole
  scene3d.domElement.after(layer);

  let labels = []; // { el, position, width, height, shown }
  let visible = true;
  let muted = new Set(); // noms déjà écrits sur une carte : inutile de les répéter

  /**
   * @param {Array<{ name: string, kind: string, x: number, y: number, z: number }>} places
   *   du plus au moins important ; y : hauteur à laquelle accrocher le nom
   */
  function setPlaces(places) {
    labels = places.map(({ name, kind, x, y, z }) => {
      const el = document.createElement('div');
      el.className = `known-place known-place--${kind}`;
      const icon = document.createElement('span');
      icon.className = 'known-place__icon';
      icon.innerHTML = `<svg viewBox="0 0 16 16"><path d="${ICONS[kind] ?? ICONS.monument}"/></svg>`;
      const text = document.createElement('span');
      // Un élément par mot : un nom long passe à la ligne entre deux mots, mais
      // jamais au milieu de « Saint-Germain ».
      name.split(' ').forEach((word, i) => {
        const span = document.createElement('span');
        span.textContent = word; // textContent : jamais de HTML venant des données
        text.append(i === 0 ? '' : ' ', span);
      });
      el.append(icon, text);
      return { name, el, position: new Vector3(x, y, z), width: 0, height: 0, shown: false };
    });
    layer.replaceChildren(...labels.map((label) => label.el));
    if (visible) measure();
    scene3d.invalidate();
  }

  // Toutes les tailles sont mesurées d'un coup, une seule fois : mesurer un
  // élément à chaque image obligerait le navigateur à refaire sa mise en page.
  function measure() {
    for (const label of labels) {
      label.width = label.el.offsetWidth;
      label.height = label.el.offsetHeight;
    }
  }

  function setVisible(on) {
    visible = on;
    layer.hidden = !on;
    if (on) measure(); // un élément caché n'a pas de taille
    scene3d.invalidate();
  }

  /** @param {Set<string>} names  noms à ne pas afficher */
  function setMuted(names) {
    muted = names;
    scene3d.invalidate();
  }

  const point = new Vector3();
  scene3d.onFrame(() => {
    if (!visible || labels.length === 0) return;
    const width = scene3d.domElement.clientWidth, height = scene3d.domElement.clientHeight;
    const limit = Math.min(MAX_LABELS, Math.max(MIN_LABELS, Math.round((width * height) / AREA_PER_LABEL)));
    const taken = getObstacles().map((r) => ({ ...r }));
    let count = 0;
    for (const label of labels) {
      let show = false;
      if (count < limit && !muted.has(label.name)) {
        point.copy(label.position).project(scene3d.camera);
        const x = ((point.x + 1) / 2) * width, y = ((1 - point.y) / 2) * height;
        // Tout au bord de l'écran, on décale le nom pour qu'il reste entier.
        const left = Math.max(EDGE, Math.min(width - label.width - EDGE, x - label.width / 2));
        const box = { left, right: left + label.width, top: y - label.height - 4, bottom: y - 4 };
        show = point.z < 1 && x > 0 && x < width && box.top > EDGE && box.bottom < height - BOTTOM &&
          !taken.some((r) => box.left < r.right + GAP && box.right > r.left - GAP && box.top < r.bottom + GAP && box.bottom > r.top - GAP);
        if (show) {
          taken.push(box);
          count++;
          // translate() est géré par la carte graphique : déplacer un nom ne coûte presque rien.
          label.el.style.transform = `translate(${Math.round(box.left)}px, ${Math.round(box.top)}px)`;
        }
      }
      if (show !== label.shown) {
        label.shown = show;
        label.el.classList.toggle('is-shown', show);
      }
    }
  });

  return { setPlaces, setVisible, setMuted };
}
