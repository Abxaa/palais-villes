// Déplacement à la première personne : le clavier fait avancer, la souris
// (glisser) oriente le regard, comme dans Street View.
//
// Pourquoi pas la « capture » de la souris (Pointer Lock), comme dans un jeu ?
// Elle impose un clic d'activation, cache le curseur, et Échap la relâche sans
// prévenir : il fallait un message pour expliquer tout cela. En faisant
// glisser, la marche est active tout de suite, et le curseur reste libre pour
// cliquer sur un panneau.
//
// Le regard est décrit par deux angles : le lacet (yaw, tourner la tête à
// gauche ou à droite) et le tangage (pitch, lever ou baisser les yeux). On les
// applique à la caméra dans l'ordre « YXZ » : d'abord le lacet autour de la
// verticale, puis le tangage. C'est l'ordre qui évite que l'horizon penche.
//
// Le clavier : on retient les touches enfoncées dans un Set. À chaque image,
// on avance d'une distance égale à vitesse × durée écoulée. Le déplacement
// reste ainsi identique sur un écran à 60 ou à 144 images par seconde.

import { Euler } from 'three';

export const EYE_HEIGHT = 1.7; // m
const RUN_SPEED = 25;          // m/s : on court par défaut, on parcourt une ville
const WALK_SPEED = 6;          // m/s avec Maj, pour s'approcher finement d'un panneau
const BODY_RADIUS = 0.4;       // m : on s'arrête à cette distance des murs
// Sensibilité du regard. 0,0018 rad/px : traverser la vue de gauche à droite
// (~1000 px) fait tourner d'environ 100°, assez pour rester précis.
const LOOK_SPEED = 0.0018;     // radians par pixel glissé
const TURN_SPEED = 1.2;        // radians par seconde, pour tourner au clavier
const MAX_PITCH = (80 * Math.PI) / 180;

// On teste `event.code`, qui désigne la position physique de la touche, et non
// `event.key`, qui désigne la lettre produite. « KeyW » est donc la touche en
// haut à gauche : Z sur un clavier AZERTY, W sur un QWERTY. ZQSD et WASD
// fonctionnent ainsi tous les deux, sans rien configurer.
const FORWARD = ['KeyW', 'ArrowUp'];
const BACKWARD = ['KeyS', 'ArrowDown'];
const LEFT = ['KeyA'];            // Q en AZERTY : pas de côté
const RIGHT = ['KeyD'];
const TURN_LEFT = ['ArrowLeft'];  // les flèches gauche/droite font tourner
const TURN_RIGHT = ['ArrowRight'];
const MOVE_KEYS = new Set([...FORWARD, ...BACKWARD, ...LEFT, ...RIGHT, ...TURN_LEFT, ...TURN_RIGHT]);

/**
 * @param {import('three').PerspectiveCamera} camera
 * @param {HTMLElement} domElement
 * @param {{ isBlocked: (x: number, z: number) => boolean }} handlers  ce point est-il dans un bâtiment ?
 */
export function createWalkControls(camera, domElement, handlers) {
  let active = false;
  const keys = new Set(); // codes des touches actuellement enfoncées
  const pressed = (codes) => codes.some((c) => keys.has(c));
  const euler = new Euler(0, 0, 0, 'YXZ');
  let looked = false; // le regard a-t-il changé depuis la dernière image ?

  window.addEventListener('keydown', (e) => {
    if (!active) return;
    // On ne vole pas les touches d'un champ de saisie (titre, notes…)
    if (e.target.closest?.('input, textarea, select')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return; // raccourcis du navigateur
    keys.add(e.code);
    // Empêche les flèches de faire défiler la page
    if (MOVE_KEYS.has(e.code)) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  // Si la fenêtre perd le focus, on ne reçoit jamais le « keyup » : on oublie tout.
  window.addEventListener('blur', () => keys.clear());

  // --- Regarder en glissant --------------------------------------------------
  let drag = null;
  domElement.addEventListener('pointerdown', (e) => {
    if (!active || e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY };
    // La « capture du pointeur » (rien à voir avec Pointer Lock) garantit de
    // recevoir le relâchement même si la souris sort de la vue.
    domElement.setPointerCapture(e.pointerId);
    domElement.style.cursor = 'grabbing';
  });
  domElement.addEventListener('pointermove', (e) => {
    if (!active || !drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag = { x: e.clientX, y: e.clientY };
    // On « attrape » la vue : glisser vers la droite fait tourner la tête vers
    // la gauche, comme lorsqu'on fait défiler une photo panoramique.
    look(dx * LOOK_SPEED, dy * LOOK_SPEED);
  });
  const endDrag = () => {
    drag = null;
    domElement.style.cursor = '';
  };
  domElement.addEventListener('pointerup', endDrag);
  domElement.addEventListener('pointercancel', endDrag);

  function look(dYaw, dPitch) {
    euler.setFromQuaternion(camera.quaternion);
    euler.y += dYaw;
    euler.x = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, euler.x + dPitch));
    euler.z = 0;
    camera.quaternion.setFromEuler(euler);
    looked = true;
  }

  /**
   * @param {number} dt  secondes écoulées depuis l'image précédente
   * @returns {boolean}  true si la caméra a bougé (il faut redessiner)
   */
  function update(dt) {
    if (!active) return false;
    const turn = (pressed(TURN_LEFT) ? 1 : 0) - (pressed(TURN_RIGHT) ? 1 : 0);
    if (turn) look(turn * TURN_SPEED * dt, 0);

    let forward = (pressed(FORWARD) ? 1 : 0) - (pressed(BACKWARD) ? 1 : 0);
    let right = (pressed(RIGHT) ? 1 : 0) - (pressed(LEFT) ? 1 : 0);
    // En diagonale, sans normalisation, on irait √2 fois plus vite.
    const length = Math.hypot(forward, right);
    const changed = looked;
    looked = false;
    if (length === 0) return changed;
    forward /= length;
    right /= length;
    const step = (keys.has('ShiftLeft') || keys.has('ShiftRight') ? WALK_SPEED : RUN_SPEED) * dt;

    // On avance dans la direction du regard, mais à plat : regarder vers le
    // ciel ne fait pas décoller. Avec le seul lacet (yaw), « devant » vaut
    // (-sin yaw, -cos yaw) et « à droite » (cos yaw, -sin yaw).
    euler.setFromQuaternion(camera.quaternion);
    const yaw = euler.y;
    const oldX = camera.position.x;
    const oldZ = camera.position.z;
    const newX = oldX + (-Math.sin(yaw) * forward + Math.cos(yaw) * right) * step;
    const newZ = oldZ + (-Math.cos(yaw) * forward - Math.sin(yaw) * right) * step;

    // On calcule le pas, puis on le vérifie (détection de collision).
    // Si l'on est déjà dans un bâtiment (nouveau quartier chargé sous nos
    // pieds), on laisse passer pour pouvoir en sortir.
    if (bodyBlocked(oldX, oldZ) || !bodyBlocked(newX, newZ)) camera.position.set(newX, EYE_HEIGHT, newZ);
    // Sinon, on « glisse » le long du mur. On garde seulement la composante du
    // pas qui ne nous fait pas entrer dans le bâtiment, et on s'arrête si les deux bloquent.
    else if (!bodyBlocked(newX, oldZ)) camera.position.set(newX, EYE_HEIGHT, oldZ);
    else if (!bodyBlocked(oldX, newZ)) camera.position.set(oldX, EYE_HEIGHT, newZ);
    return true;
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
    setActive(on) {
      active = on;
      keys.clear();
      endDrag();
    },
  };
}
