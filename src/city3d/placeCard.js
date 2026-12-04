// Dessine la « carte » d'un lieu dans un <canvas> : l'image en haut, une bande
// avec le numéro et le titre en bas. Ce canvas devient ensuite la texture du
// panneau 3D.
//
// Pourquoi passer par un canvas 2D ? WebGL ne sait pas écrire du texte. La
// méthode la plus simple consiste à dessiner le texte avec l'API Canvas 2D
// (fillText), puis à envoyer le résultat au GPU comme une image.

const W = 512;              // largeur de la carte, en unités de dessin
// Le canvas réel est SCALE fois plus grand (1024 px de large) : tout est
// dessiné avec ctx.scale(SCALE), donc les mesures ci-dessous ne changent pas,
// mais la texture est deux fois plus fine. De près, le texte reste net.
const SCALE = 2;
const BAR = 88;             // hauteur de la bande de titre
const NO_IMAGE_H = 200;     // hauteur de la zone colorée (avec le mot en grand) quand il n'y a pas d'image
const MIN_IMAGE_H = 160;    // une image très large est recadrée…
const MAX_IMAGE_H = 768;    // …une très haute aussi
// Couleurs de la palette verte (voir styles.css) ; back : bande de la traduction
const COLORS = { accent: '#04773b', bar: '#ffffff', text: '#1f2328', muted: '#6b7280', back: '#03440c' };
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
// Polices japonaises de Windows (Yu Gothic, Meiryo), puis de macOS et Linux
const FONT_JA = '"Yu Gothic UI", "Yu Gothic", Meiryo, "Hiragino Sans", "Noto Sans JP", sans-serif';
const JA_LINE = 54;       // hauteur d'une ligne de japonais
const JA_PADDING = 18;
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
 * @param {{ title: string, notes: string, street?: string | null, image: { blob: Blob } | null }} place
 * @param {number} number  numéro affiché (position dans la liste)
 * @param {{ revealed?: boolean }} options  revealed : afficher aussi la traduction (les notes)
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function drawPlaceCard(place, number, { revealed = false } = {}) {
  const bitmap = place.image ? await getBitmap(place.image.blob) : null;
  const imageH = bitmap
    ? clamp(Math.round((W * bitmap.height) / bitmap.width), MIN_IMAGE_H, MAX_IMAGE_H)
    : NO_IMAGE_H;

  const canvas = document.createElement('canvas');
  canvas.width = W * SCALE;
  // Traduction : les premières lignes non vides des notes, sous la bande de titre
  const jaLines = revealed
    ? place.notes.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, JA_MAX_LINES)
    : [];
  const jaH = jaLines.length > 0 ? jaLines.length * JA_LINE + 2 * JA_PADDING : 0;
  canvas.height = (imageH + BAR + jaH) * SCALE;
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);

  if (bitmap) {
    drawCover(ctx, bitmap, W, imageH);
  } else {
    // Sans image, le mot français s'affiche en grand : c'est lui qu'on révise.
    ctx.fillStyle = COLORS.accent;
    ctx.fillRect(0, 0, W, imageH);
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const word = place.title || String(number);
    let size = 76; // on réduit la police jusqu'à ce que le mot tienne
    do {
      ctx.font = `700 ${size}px ${FONT}`;
      size -= 4;
    } while (size > 36 && ctx.measureText(word).width > W - 40);
    ctx.fillText(fitText(ctx, word, W - 40), W / 2, imageH / 2);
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
  // Avec une rue connue, le titre remonte pour lui laisser une 2e ligne.
  const titleY = place.street ? barY + 32 : barY + BAR / 2 + 1;
  ctx.fillText(fitText(ctx, place.title || '(sans titre)', maxWidth), BAR + 4, titleY);
  if (place.street) {
    ctx.fillStyle = COLORS.muted;
    ctx.font = `400 22px ${FONT}`;
    ctx.fillText(fitText(ctx, place.street, maxWidth), BAR + 4, barY + 64);
  }

  // Le « dos de la carte » : la traduction japonaise, en blanc sur fond sombre
  if (jaH > 0) {
    const y0 = barY + BAR;
    ctx.fillStyle = COLORS.back;
    ctx.fillRect(0, y0, W, jaH);
    ctx.fillStyle = '#ffffff';
    ctx.font = `500 40px ${FONT_JA}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    jaLines.forEach((line, i) => {
      ctx.fillText(fitText(ctx, line, W - 32), W / 2, y0 + JA_PADDING + JA_LINE * (i + 0.5));
    });
  }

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
