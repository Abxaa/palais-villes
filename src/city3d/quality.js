// Résolution adaptative : si l'affichage rame, on dessine moins de pixels.
//
// Sur un ordinateur portable sans carte graphique dédiée (puce graphique
// intégrée au processeur, comme Intel Iris Xe), le facteur limitant est
// souvent le nombre de pixels à colorier à chaque image. Un écran Full HD
// avec une mise à l'échelle Windows de 125 % fait dessiner 1,56 fois plus de
// pixels qu'à 100 %.
//
// Principe : on mesure le temps entre deux images consécutives. Au-dessus
// de ~21 ms (moins de 48 images/s), on baisse la résolution de rendu (le
// « pixel ratio »). Si tout va bien pendant un moment, on la remonte. Le
// navigateur agrandit ensuite l'image à la taille de la fenêtre : elle est un
// peu plus floue, mais fluide.
//
// À l'arrêt, on redessine une image à pleine résolution : la vue se déplace
// en légèrement flou si besoin, mais dès qu'elle s'immobilise, tout (et
// surtout le texte des panneaux) redevient net. Une seule image coûte peu.
//
// Pour afficher le compteur d'images par seconde, ouvrir l'appli avec ?fps à
// la fin de l'adresse : http://localhost:5173/?fps

const SLOW_FRAME = 21;  // ms : au-delà, l'image est trop lente
const FAST_FRAME = 18;  // ms : en deçà, on a de la marge
const WINDOW = 30;      // images par mesure (une demi-seconde à 60 images/s)
const MIN_RATIO = 0.6;
const REST_DELAY = 250; // ms sans nouvelle image : la vue est arrêtée

/**
 * @param {import('three').WebGLRenderer} renderer
 * @param {HTMLElement} container  pour le compteur d'images par seconde
 */
export function createQuality(renderer, container) {
  // Écran haute densité : on plafonne à 1,5 en qualité normale (2 en haute
  // qualité, voir setMaxRatio). Au-delà, le gain est peu visible.
  let maxRatio = Math.min(window.devicePixelRatio, 1.5);
  let ratio = maxRatio;
  renderer.setPixelRatio(ratio);

  let previous = null; // instant de l'image précédente, si elle a été dessinée
  let samples = [];
  let goodWindows = 0;
  let goodNeeded = 4; // mesures bonnes d'affilée exigées avant de remonter
  let lastRender = 0;
  let sharp = false; // la vue est arrêtée, affichée à pleine résolution

  const meter = new URLSearchParams(location.search).has('fps') ? createMeter(container) : null;

  function setRatio(value) {
    ratio = value;
    renderer.setPixelRatio(ratio);
  }

  return {
    /** Plafond de résolution (haute qualité : plus net). */
    setMaxRatio(value) {
      maxRatio = Math.min(window.devicePixelRatio, value);
      goodNeeded = 4;
      setRatio(maxRatio); // on repart du plus net ; si ça rame, tick() redescendra
      sharp = false;
    },

    /**
     * À appeler à chaque tour de boucle, juste avant de dessiner : changer la
     * résolution efface l'image. Si l'on ne redessinait pas dans le même tour,
     * l'écran clignoterait à chaque départ et à chaque arrêt de la vue.
     *
     * @param {number} now
     * @param {boolean} rendering  va-t-on dessiner une image à ce tour ?
     * @returns {boolean}  true si la résolution a changé (il faut dessiner)
     */
    tick(now, rendering) {
      // On ne mesure que des images dessinées à la suite. Quand rien ne bouge,
      // on ne dessine rien (rendu à la demande) : l'intervalle ne voudrait rien dire.
      if (!rendering) {
        previous = null;
        // Vue arrêtée et résolution réduite : une image nette, à pleine résolution.
        if (!sharp && ratio < maxRatio && now - lastRender > REST_DELAY) {
          renderer.setPixelRatio(maxRatio);
          sharp = true;
          return true;
        }
        return false;
      }
      lastRender = now;
      if (sharp) {
        // La vue bouge de nouveau : retour à la résolution adaptée à la fluidité.
        sharp = false;
        renderer.setPixelRatio(ratio);
        previous = null;
        return true;
      }
      if (previous === null) {
        previous = now;
        return false;
      }
      samples.push(now - previous);
      previous = now;
      if (samples.length < WINDOW) return false;

      const average = samples.reduce((a, b) => a + b, 0) / samples.length;
      samples = [];
      meter?.show(1000 / average, ratio);

      if (average > SLOW_FRAME && ratio > MIN_RATIO) {
        setRatio(Math.max(MIN_RATIO, ratio * 0.85));
        goodWindows = 0;
        // Si l'on vient de remonter et que ça rame de nouveau, on attendra
        // plus longtemps avant de réessayer. On évite ainsi de faire le yoyo.
        goodNeeded = Math.min(goodNeeded * 2, 64);
        return true;
      }
      if (average < FAST_FRAME && ratio < maxRatio) {
        if (++goodWindows >= goodNeeded) {
          setRatio(Math.min(maxRatio, ratio * 1.1));
          goodWindows = 0;
          return true;
        }
      } else {
        goodWindows = 0;
      }
      return false;
    },
  };
}

function createMeter(container) {
  const el = document.createElement('div');
  el.className = 'fps-meter';
  el.textContent = 'img/s : bougez la vue pour mesurer';
  container.append(el);
  return {
    show(fps, ratio) {
      el.textContent = `${Math.round(fps)} img/s · résolution ×${ratio.toFixed(2)}`;
    },
  };
}
