// Export et import du palais sous forme d'un fichier JSON autonome.
//
// JSON ne connaît que le texte, les nombres, les listes et les objets : pas de
// fichiers binaires. On convertit donc chaque image en « data URL » base64
// (data:image/webp;base64,…), un texte qui contient toute l'image. Le fichier
// grossit d'environ 33 %, mais il se suffit à lui-même : on peut l'envoyer, le
// sauvegarder ou l'ouvrir sur un autre ordinateur.
//
// À l'import, le fichier vient de l'extérieur : on ne lui fait pas confiance.
// On vérifie chaque champ, on ignore les champs inconnus, et chaque image doit
// vraiment pouvoir être décodée comme une image.

export const FORMAT = 'palais-villes';
export const VERSION = 1;

const MAX_FILE_SIZE = 200 * 1024 * 1024; // 200 Mo
const MAX_TITLE = 500;
const MAX_NOTES = 50_000;

/** Erreur destinée à l'utilisateur (message en français, sans détail technique). */
export class ImportError extends Error {}

// --- Export --------------------------------------------------------------------

/**
 * @param {object[]} places  lieux du store, dans l'ordre du parcours
 * @param {Object<string, object[]>} itineraries  étapes d'entraînement, par quartier
 * @param {{ games: object[], lists: object[] }} training  progrès (game/progress.js)
 */
export async function exportPalace(places, itineraries, training) {
  const data = {
    format: FORMAT,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    city: 'Paris',
    places: await Promise.all(
      places.map(async (p) => ({
        id: p.id,
        lng: p.lng,
        lat: p.lat,
        title: p.title,
        notes: p.notes,
        location: p.location ?? '',
        street: p.street ?? null,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        image: p.image
          ? { width: p.image.width, height: p.image.height, dataUrl: await blobToDataUrl(p.image.blob) }
          : null,
      })),
    ),
    itineraries,
    training,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const date = new Date().toISOString().slice(0, 10); // AAAA-MM-JJ
  downloadBlob(blob, `palais-paris-${date}.json`);
}

/** Blob → « data:image/…;base64,… », via FileReader. */
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * Déclenche le téléchargement d'un Blob. On crée un lien <a download>
 * invisible, on le « clique », puis on libère l'URL temporaire.
 */
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  // On laisse au navigateur le temps de démarrer le téléchargement.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// --- Import --------------------------------------------------------------------

/**
 * Lit et valide un fichier exporté.
 * @param {File} file
 * @returns {Promise<{ places: object[], itineraries: Object<string, object[]>, training: object | null }>}
 *   places : prêts pour store.replaceAll ; training : à vérifier par progress.merge
 * @throws {ImportError}
 */
export async function parsePalaceFile(file) {
  if (file.size > MAX_FILE_SIZE) throw new ImportError('Fichier trop volumineux (200 Mo au maximum).');

  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new ImportError('Ce fichier n’est pas un JSON valide.');
  }
  if (data?.format !== FORMAT || !Array.isArray(data.places)) {
    throw new ImportError('Ce fichier n’est pas un export de Palais des villes.');
  }
  if (!Number.isInteger(data.version) || data.version > VERSION) {
    throw new ImportError('Ce fichier vient d’une version plus récente de l’appli.');
  }

  const seenIds = new Set();
  const records = [];
  for (const [i, raw] of data.places.entries()) {
    const where = `Lieu n° ${i + 1}`;
    if (typeof raw !== 'object' || raw === null) throw new ImportError(`${where} : format invalide.`);

    const { lng, lat } = raw;
    if (!isNumberIn(lng, -180, 180) || !isNumberIn(lat, -90, 90)) {
      throw new ImportError(`${where} : coordonnées invalides.`);
    }
    // Un id manquant ou en double reçoit un nouvel identifiant.
    const id = typeof raw.id === 'string' && raw.id && !seenIds.has(raw.id) ? raw.id : crypto.randomUUID();
    seenIds.add(id);

    const now = Date.now();
    records.push({
      id,
      lng,
      lat,
      title: typeof raw.title === 'string' ? raw.title.slice(0, MAX_TITLE) : '',
      notes: typeof raw.notes === 'string' ? raw.notes.slice(0, MAX_NOTES) : '',
      // Ajoutés plus tard : absents des anciens fichiers, d'où les valeurs par défaut
      location: typeof raw.location === 'string' ? raw.location.slice(0, MAX_NOTES) : '',
      street: typeof raw.street === 'string' ? raw.street.slice(0, MAX_TITLE) : null,
      image: raw.image ? await parseImage(raw.image, where) : null,
      createdAt: isNumberIn(raw.createdAt, 0, Infinity) ? raw.createdAt : now,
      updatedAt: isNumberIn(raw.updatedAt, 0, Infinity) ? raw.updatedAt : now,
    });
  }
  return { places: records, itineraries: parseItineraries(data.itineraries), training: data.training ?? null };
}

/** Itinéraires d'entraînement : absents des anciens fichiers. */
function parseItineraries(raw) {
  const itineraries = {};
  if (typeof raw !== 'object' || raw === null) return itineraries;
  // Les progrès parlent des étapes par leur id : on le garde, s'il est valable et unique.
  const seen = new Set();
  const idOf = (id) => {
    const own = typeof id === 'string' && /^[\w-]{1,64}$/.test(id) && !seen.has(id) ? id : crypto.randomUUID();
    seen.add(own);
    return own;
  };
  for (const [code, steps] of Object.entries(raw)) {
    if (!/^\d{1,3}$/.test(code) || !Array.isArray(steps)) continue;
    const valid = steps.filter((s) => isNumberIn(s?.lng, -180, 180) && isNumberIn(s?.lat, -90, 90));
    if (valid.length === 0) continue;
    itineraries[code] = valid.map(({ id, lng, lat, name }) => ({
      id: idOf(id), lng, lat, name: typeof name === 'string' ? name.slice(0, MAX_TITLE) : 'Étape',
    }));
  }
  return itineraries;
}

async function parseImage(raw, where) {
  const dataUrl = raw?.dataUrl;
  if (typeof dataUrl !== 'string' || !/^data:image\/[a-z0-9.+-]+;base64,/i.test(dataUrl)) {
    throw new ImportError(`${where} : image invalide.`);
  }
  try {
    // fetch sait lire une data URL et la retransformer en Blob : c'est le
    // chemin inverse de blobToDataUrl.
    const blob = await (await fetch(dataUrl)).blob();
    // On décode pour de vrai : ça prouve que c'est une image, et ça donne ses
    // dimensions réelles (on ne se fie pas à celles écrites dans le fichier).
    const bitmap = await createImageBitmap(blob);
    const image = { blob, width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return image;
  } catch {
    throw new ImportError(`${where} : image illisible.`);
  }
}

function isNumberIn(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}
