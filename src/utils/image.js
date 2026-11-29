// Réduit une image importée avant de la stocker.
//
// Pourquoi ? Une photo de téléphone fait souvent 4000 px et plusieurs Mo.
// À l'écran on n'affiche qu'une vignette, et à l'étape 3 l'image deviendra une
// texture WebGL : 1024 px suffisent largement, ça économise mémoire et stockage.

const MAX_SIZE = 1024;

/**
 * @param {File} file  le fichier choisi par l'utilisateur
 * @returns {Promise<{ blob: Blob, width: number, height: number }>}
 */
export async function prepareImage(file) {
  // createImageBitmap décode l'image (JPEG, PNG, WebP…) et applique l'orientation
  // EXIF, ce qui évite les photos de téléphone affichées de travers.
  const bitmap = await createImageBitmap(file);

  const scale = Math.min(1, MAX_SIZE / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);

  // On redessine l'image dans un <canvas> à la nouvelle taille, puis on l'exporte.
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  // WebP : léger et garde la transparence. Un navigateur qui ne sait pas
  // l'encoder renvoie du PNG à la place, ce qui reste correct.
  const blob = await new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Impossible d'encoder l'image"))),
      'image/webp',
      0.85,
    ),
  );

  return { blob, width, height };
}
