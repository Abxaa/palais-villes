// Déplacement à la première personne : la souris oriente le regard, le clavier
// fait avancer.
//
// La souris : PointerLockControls (fourni par three.js) utilise l'API
// « Pointer Lock » du navigateur. Le curseur disparaît et chaque mouvement de
// souris fait tourner la tête, sans limite de bord d'écran, comme dans un jeu.
// Le navigateur exige un clic de l'utilisateur pour l'activer. La touche
// Échap le désactive toujours ; c'est une sécurité imposée par le navigateur.
//
// Le clavier : on retient les touches enfoncées dans un Set. À chaque image,
// on avance d'une distance égale à vitesse × durée écoulée. Le déplacement
// reste ainsi identique sur un écran à 60 ou à 144 images par seconde.

import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';

export const EYE_HEIGHT = 1.7; // m
const WALK_SPEED = 6;          // m/s : on parcourt une ville, pas un couloir
const RUN_SPEED = 25;          // m/s avec Maj
const BODY_RADIUS = 0.4;       // m : on s'arrête à cette distance des murs

// On teste `event.code`, qui désigne la position physique de la touche, et non
// `event.key`, qui désigne la lettre produite. « KeyW » est donc la touche en
// haut à gauche : Z sur un clavier AZERTY, W sur un QWERTY. ZQSD et WASD
// fonctionnent ainsi tous les deux, sans rien configurer.
const FORWARD = ['KeyW', 'ArrowUp'];
const BACKWARD = ['KeyS', 'ArrowDown'];
const LEFT = ['KeyA', 'ArrowLeft'];
const RIGHT = ['KeyD', 'ArrowRight'];
const MOVE_KEYS = new Set([...FORWARD, ...BACKWARD, ...LEFT, ...RIGHT]);

/**
 * @param {import('three').PerspectiveCamera} camera
 * @param {HTMLElement} domElement
 * @param {{
 *   onLockChange: (locked: boolean) => void,
 *   isBlocked: (x: number, z: number) => boolean,  // ce point est-il dans un bâtiment ?
 * }} handlers
 */
export function createWalkControls(camera, domElement, handlers) {
  let active = false;
  const keys = new Set(); // codes des touches actuellement enfoncées
  const pressed = (codes) => codes.some((c) => keys.has(c));

  const controls = new PointerLockControls(camera, domElement);
  controls.addEventListener('lock', () => handlers.onLockChange(true));
  controls.addEventListener('unlock', () => {
    keys.clear();
    handlers.onLockChange(false);
  });

  window.addEventListener('keydown', (e) => {
    if (!active || !controls.isLocked) return;
    keys.add(e.code);
    // Empêche les flèches de faire défiler la page
    if (MOVE_KEYS.has(e.code)) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  // Si la fenêtre perd le focus, on ne reçoit jamais le « keyup » : on oublie tout.
  window.addEventListener('blur', () => keys.clear());

  /** @param {number} dt  secondes écoulées depuis l'image précédente */
  function update(dt) {
    if (!active) return;
    let forward = (pressed(FORWARD) ? 1 : 0) - (pressed(BACKWARD) ? 1 : 0);
    let right = (pressed(RIGHT) ? 1 : 0) - (pressed(LEFT) ? 1 : 0);
    // En diagonale, sans normalisation, on irait √2 fois plus vite.
    const length = Math.hypot(forward, right);
    if (length > 0) {
      forward /= length;
      right /= length;
    }
    if (forward === 0 && right === 0) return;
    const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? RUN_SPEED : WALK_SPEED;

    // On calcule le pas, puis on le vérifie (détection de collision).
    const oldX = camera.position.x;
    const oldZ = camera.position.z;
    // moveForward avance dans la direction du regard, mais à plat : regarder
    // vers le ciel ne fait pas décoller.
    controls.moveForward(forward * speed * dt);
    controls.moveRight(right * speed * dt);
    const newX = camera.position.x;
    const newZ = camera.position.z;
    camera.position.y = EYE_HEIGHT;

    // Si l'on est déjà dans un bâtiment (nouveau quartier chargé sous nos
    // pieds), on laisse passer pour pouvoir en sortir.
    if (bodyBlocked(oldX, oldZ) || !bodyBlocked(newX, newZ)) return;
    // Sinon, on « glisse » le long du mur. On garde seulement la composante du
    // pas qui ne nous fait pas entrer dans le bâtiment, et on s'arrête si les deux bloquent.
    if (!bodyBlocked(newX, oldZ)) camera.position.set(newX, EYE_HEIGHT, oldZ);
    else if (!bodyBlocked(oldX, newZ)) camera.position.set(oldX, EYE_HEIGHT, newZ);
    else camera.position.set(oldX, EYE_HEIGHT, oldZ);
  }

  /** Le corps (un petit carré autour du point) touche-t-il un bâtiment ? */
  function bodyBlocked(x, z) {
    const r = BODY_RADIUS;
    return (
      handlers.isBlocked(x, z) ||
      handlers.isBlocked(x + r, z) || handlers.isBlocked(x - r, z) ||
      handlers.isBlocked(x, z + r) || handlers.isBlocked(x, z - r)
    );
  }

  return {
    update,
    get isLocked() {
      return controls.isLocked;
    },
    setActive(on) {
      active = on;
      if (!on) controls.unlock();
    },
    lock() {
      // On appelle l'API du navigateur directement (PointerLockControls écoute
      // ses événements), pour pouvoir intercepter un refus. Chrome refuse par
      // exemple une nouvelle capture moins d'une seconde après Échap. Il
      // suffit alors de recliquer.
      try {
        domElement.requestPointerLock()?.catch?.((err) => console.warn('Capture de la souris refusée :', err.message));
      } catch (err) {
        console.warn('Capture de la souris refusée :', err.message);
      }
    },
  };
}
