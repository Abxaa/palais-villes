// Dessine la « carte » d'un lieu dans un <canvas>. Ce canvas devient ensuite
// la texture du panneau 3D.
//
// Une carte existe en trois versions :
//   - simple : le numéro et le mot, en gros (et l'image, s'il y en a une).
//     C'est celle qu'on voit sur le plateau, petite : seul l'essentiel y tient ;
//   - étape d'itinéraire (entraînement) : le numéro et l'endroit, puis, quand
//     elle est sélectionnée, le mot qu'on y dépose ;
//   - complète : l'image ou le mot, une bande avec le numéro, le titre et la
//     rue, puis la traduction. C'est celle du lieu sélectionné, plus grande.
//
// Pourquoi passer par un canvas 2D ? WebGL ne sait pas écrire du texte. La
// méthode la plus simple consiste à dessiner le texte avec l'API Canvas 2D
// (fillText), puis à envoyer le résultat au GPU comme une image.

const W = 512;              // largeur de la carte, en unités de dessin
// Le canvas réel est SCALE fois plus grand (1024 px de large) : tout est
// dessiné avec ctx.scale(SCALE), donc les mesures ci-dessous ne changent pas,
// mais la texture est deux fois plus fine. De près, le texte reste net.
const SCALE = 2;
// Carte simple
const TAG = 176;            // hauteur de la carte sans image
const TAG_BAR = 124;        // hauteur de la bande sous l'image
const TAG_IMAGE_H = 330;    // hauteur maximale de l'image : au-delà, elle est recadrée
// Carte complète
const BAR = 88;             // hauteur de la bande de titre
const NO_IMAGE_H = 200;     // hauteur de la zone colorée (avec le mot en grand) quand il n'y a pas d'image
const MIN_IMAGE_H = 160;    // une image très large est recadrée…
const MAX_IMAGE_H = 640;    // …une très haute aussi
// Couleurs de la palette verte (voir styles.css) ; back : bande de la traduction
const COLORS = { accent: '#04773b', bar: '#ffffff', text: '#1f2328', muted: '#6b7280', back: '#03440c' };
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
// Polices japonaises de Windows (Yu Gothic, Meiryo), puis de macOS et Linux
const FONT_JA = '"Yu Gothic UI", "Yu Gothic", Meiryo, "Hiragino Sans", "Noto Sans JP", sans-serif';
const JA_LINE = 62;       // hauteur d'une ligne de japonais
const JA_PADDING = 14;
const JA_MAX_LINES = 3;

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
 * @param {{ title: string, notes: string, street?: string | null, image: { blob: Blob } | null, isStep?: boolean }} place
 *   isStep : c'est une étape d'itinéraire ; notes contient alors le mot à y déposer
 * @param {number} number  numéro affiché (position dans la liste)
 * @param {{ revealed?: boolean }} options  revealed : la carte complète, avec la traduction (les notes)
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function drawPlaceCard(place, number, { revealed = false } = {}) {
  const bitmap = place.image ? await getBitmap(place.image.blob) : null;
  if (place.isStep) return drawSimple(place, number, null, revealed ? place.notes : '');
  return revealed ? drawFull(place, number, bitmap) : drawSimple(place, number, bitmap);
}

function createCard(height) {
  const canvas = document.createElement('canvas');
  canvas.width = W * SCALE;
  canvas.height = height * SCALE;
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);
  return { canvas, ctx };
}

/** Hauteur de l'image, si on lui donne toute la largeur de la carte. */
const imageHeight = (bitmap, max) => clamp(Math.round((W * bitmap.height) / bitmap.width), MIN_IMAGE_H, max);

/** Carte simple : le numéro et le mot, lisibles de loin. below : texte d'une bande sombre, dessous. */
function drawSimple(place, number, bitmap, below = '') {
  const imageH = bitmap ? imageHeight(bitmap, TAG_IMAGE_H) : 0;
  const barH = bitmap ? TAG_BAR : TAG;
  const { canvas, ctx } = createCard(imageH + barH + (below ? TAG : 0));
  if (bitmap) drawCover(ctx, bitmap, W, imageH);

  // Avec une image, la bande est blanche ; sans image, elle est toute la carte, verte.
  ctx.fillStyle = bitmap ? COLORS.bar : COLORS.accent;
  ctx.fillRect(0, imageH, W, barH);
  drawNumber(ctx, number, barH / 2, imageH + barH / 2, barH * 0.36, bitmap ? COLORS.accent : '#ffffff', bitmap ? '#ffffff' : COLORS.accent);
  ctx.fillStyle = bitmap ? COLORS.text : '#ffffff';
  drawWord(ctx, place.title || '(sans titre)', barH - 4, imageH, W - barH - 14, barH, 88);
  if (below) {
    ctx.fillStyle = COLORS.back;
    ctx.fillRect(0, imageH + barH, W, TAG);
    ctx.fillStyle = '#ffffff';
    drawWord(ctx, below, 20, imageH + barH, W - 40, TAG, 92);
  }
  return canvas;
}

/** Carte complète : image ou mot, bande de titre, traduction. */
function drawFull(place, number, bitmap) {
  const imageH = bitmap ? imageHeight(bitmap, MAX_IMAGE_H) : NO_IMAGE_H;
  // Traduction : les premières lignes non vides des notes, sous la bande de titre
  const jaLines = place.notes.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, JA_MAX_LINES);
  const jaH = jaLines.length > 0 ? jaLines.length * JA_LINE + 2 * JA_PADDING : 0;
  const { canvas, ctx } = createCard(imageH + BAR + jaH);

  if (bitmap) {
    drawCover(ctx, bitmap, W, imageH);
  } else {
    // Sans image, le mot français s'affiche en grand : c'est lui qu'on révise.
    ctx.fillStyle = COLORS.accent;
    ctx.fillRect(0, 0, W, imageH);
    ctx.fillStyle = '#fff';
    drawWord(ctx, place.title || String(number), 20, 0, W - 40, imageH, 92);
  }

  // Bande de titre : pastille numérotée et titre
  const barY = imageH;
  ctx.fillStyle = COLORS.bar;
  ctx.fillRect(0, barY, W, BAR);
  drawNumber(ctx, number, BAR / 2, barY + BAR / 2, 30, COLORS.accent, '#ffffff');

  ctx.fillStyle = COLORS.text;
  ctx.font = `600 32px ${FONT}`;
  ctx.textAlign = 'left';
  const maxWidth = W - BAR - 20;
  // Avec une rue connue, le titre remonte pour lui laisser une 2e ligne.
  const titleY = place.street ? barY + 30 : barY + BAR / 2 + 1;
  ctx.fillText(fitText(ctx, place.title || '(sans titre)', maxWidth), BAR + 4, titleY);
  if (place.street) {
    ctx.fillStyle = COLORS.muted;
    ctx.font = `400 26px ${FONT}`;
    ctx.fillText(fitText(ctx, place.street, maxWidth), BAR + 4, barY + 64);
  }

  // Le « dos de la carte » : la traduction japonaise, en blanc sur fond sombre
  if (jaH > 0) {
    const y0 = barY + BAR;
    ctx.fillStyle = COLORS.back;
    ctx.fillRect(0, y0, W, jaH);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    jaLines.forEach((line, i) => {
      // Aussi grand que possible : les kanjis ont besoin de place pour être lisibles.
      let size = 54;
      do {
        ctx.font = `500 ${size}px ${FONT_JA}`;
        size -= 2;
      } while (size >= 38 && ctx.measureText(line).width > W - 32);
      ctx.fillText(fitText(ctx, line, W - 32), W / 2, y0 + JA_PADDING + JA_LINE * (i + 0.5));
    });
  }

  return canvas;
}

/** Pastille ronde avec le numéro du lieu dans le parcours. */
function drawNumber(ctx, number, x, y, radius, background, color) {
  ctx.fillStyle = background;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = color;
  const size = radius * (number < 10 ? 1.2 : number < 100 ? 1.02 : 0.78);
  ctx.font = `700 ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(number), x, y + size * 0.05);
}

/**
 * Écrit un mot aussi grand que possible dans un rectangle, centré. Un titre de
 * plusieurs mots passe sur deux ou trois lignes si cela permet de l'écrire plus gros.
 */
function drawWord(ctx, word, x, y, width, height, maxSize) {
  const MIN_SIZE = 34, LINE = 1.1; // LINE : hauteur d'une ligne, en part de la taille du texte
  const words = word.trim().split(/\s+/);
  const part = (from, to) => words.slice(from, to).join(' ');
  const candidates = [[part(0)]]; // toutes les façons de couper le titre, de une à trois lignes
  for (let i = 1; i < words.length; i++) {
    candidates.push([part(0, i), part(i)]);
    for (let j = i + 1; j < words.length; j++) candidates.push([part(0, i), part(i, j), part(j)]);
  }
  // On mesure le texte une fois, à 100 px : sa largeur est proportionnelle à la taille.
  ctx.font = `700 100px ${FONT}`;
  let best = null;
  for (const lines of candidates) {
    const widest = Math.max(...lines.map((line) => ctx.measureText(line).width));
    const size = Math.min(maxSize, (100 * width) / widest, (0.92 * height) / (lines.length * LINE));
    if (!best || size > best.size * 1.08) best = { lines, size };
  }
  const size = Math.max(MIN_SIZE, best.size);
  ctx.font = `700 ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  best.lines.forEach((line, i) => {
    const middle = y + height / 2 + (i - (best.lines.length - 1) / 2) * size * LINE;
    ctx.fillText(fitText(ctx, line, width), x + width / 2, middle + size * 0.04);
  });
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
