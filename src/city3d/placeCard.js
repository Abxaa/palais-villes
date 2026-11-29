// Dessine la « carte » d'un lieu dans un <canvas> : l'image en haut, une bande
// avec le numéro et le titre en bas. Ce canvas devient ensuite la texture du
// panneau 3D.
//
// Pourquoi passer par un canvas 2D ? WebGL ne sait pas écrire du texte. La
// méthode la plus simple consiste à dessiner le texte avec l'API Canvas 2D
// (fillText), puis à envoyer le résultat au GPU comme une image.

const W = 512;              // largeur de la carte en pixels
const BAR = 88;             // hauteur de la bande de titre
const NO_IMAGE_H = 256;     // hauteur de la zone colorée quand il n'y a pas d'image
const MIN_IMAGE_H = 160;    // une image très large est recadrée…
const MAX_IMAGE_H = 768;    // …une très haute aussi
const COLORS = { accent: '#b4532a', bar: '#ffffff', text: '#1f2328' };
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

// Décoder une image coûte cher. On garde le résultat pour chaque Blob, afin de
// ne pas le redécoder à chaque frappe dans le titre. Avec une WeakMap, l'entrée
// disparaît d'elle-même quand le Blob n'est plus utilisé nulle part.
const bitmaps = new WeakMap();
function getBitmap(blob) {
  let promise = bitmaps.get(blob);
  if (!promise) {
    promise = createImageBitmap(blob);
    bitmaps.set(blob, promise);
  }
  return promise;
}

/**
 * @param {{ title: string, image: { blob: Blob } | null }} place
 * @param {number} number  numéro affiché (position dans la liste)
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function drawPlaceCard(place, number) {
  const bitmap = place.image ? await getBitmap(place.image.blob) : null;
  const imageH = bitmap
    ? clamp(Math.round((W * bitmap.height) / bitmap.width), MIN_IMAGE_H, MAX_IMAGE_H)
    : NO_IMAGE_H;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = imageH + BAR;
  const ctx = canvas.getContext('2d');

  if (bitmap) {
    drawCover(ctx, bitmap, W, imageH);
  } else {
    ctx.fillStyle = COLORS.accent;
    ctx.fillRect(0, 0, W, imageH);
    ctx.fillStyle = '#fff';
    ctx.font = `700 120px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(number), W / 2, imageH / 2);
  }

  // Bande de titre : pastille numérotée et titre
  const barY = imageH;
  ctx.fillStyle = COLORS.bar;
  ctx.fillRect(0, barY, W, BAR);

  ctx.fillStyle = COLORS.accent;
  ctx.beginPath();
  ctx.arc(BAR / 2, barY + BAR / 2, 28, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = `700 28px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(number), BAR / 2, barY + BAR / 2 + 1);

  ctx.fillStyle = COLORS.text;
  ctx.font = `600 32px ${FONT}`;
  ctx.textAlign = 'left';
  const maxWidth = W - BAR - 20;
  ctx.fillText(fitText(ctx, place.title || '(sans titre)', maxWidth), BAR + 4, barY + BAR / 2 + 1);

  return canvas;
}

/** Dessine l'image en la recadrant au centre pour remplir w × h (comme CSS « object-fit: cover »). */
function drawCover(ctx, img, w, h) {
  let sw = img.width;
  let sh = (sw * h) / w;
  if (sh > img.height) {
    sh = img.height;
    sw = (sh * w) / h;
  }
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, w, h);
}

/** Coupe le texte et ajoute « … » s'il dépasse la largeur disponible. */
function fitText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  while (text.length > 0 && ctx.measureText(text + '…').width > maxWidth) text = text.slice(0, -1);
  return text + '…';
}

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}
