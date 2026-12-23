// Stockage local dans IndexedDB, la base de données intégrée au navigateur.
//
// Pourquoi IndexedDB plutôt que localStorage ?
//   - localStorage ne stocke que du texte, et environ 5 Mo au total. Une seule
//     photo l'épuiserait vite, sans compter le surcoût du base64.
//   - IndexedDB stocke des objets JavaScript, y compris des Blob (nos images,
//     telles quelles), et peut occuper une bonne part du disque.
//
// L'API d'IndexedDB est ancienne et repose sur des événements (onsuccess,
// onerror…). On l'enveloppe dans des promesses pour pouvoir utiliser async/await.
//
// Organisation de la base « palais-villes » :
//   magasin « places » : un enregistrement par lieu, clé = id
//   magasin « meta »   : « order » = liste des id, c'est-à-dire l'ordre du parcours
//                        « itineraries » = { code du quartier: étapes } (entraînement)
//                        « training » = { games, lists } : les progrès (game/progress.js)
//
// Les données restent dans CE navigateur, sur CET ordinateur. Elles sont
// effacées si l'on vide les données du site. L'export JSON sert de sauvegarde.

const DB_NAME = 'palais-villes';
// À augmenter si un jour la structure change. onupgradeneeded s'exécutera
// alors pour migrer les données.
const DB_VERSION = 1;

/** Transforme une requête IndexedDB (à événements) en promesse. */
function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Une transaction est terminée quand toutes ses écritures sont faites
 * (« complete »). Si l'une échoue, aucune n'est appliquée : c'est le principe
 * « tout ou rien » des transactions.
 */
function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transaction IndexedDB annulée'));
  });
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB n’est pas disponible dans ce navigateur'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    // Appelé à la création de la base, ou quand DB_VERSION augmente :
    // c'est le seul moment où l'on peut créer des magasins.
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('places')) db.createObjectStore('places', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => {
      const db = req.result;
      // Si un autre onglet ouvre une version plus récente, on lui laisse la place.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Base bloquée par un autre onglet. Fermez les autres onglets de l’appli.'));
  });
}

let dbPromise = null;
function getDb() {
  dbPromise ??= openDb().catch((err) => {
    dbPromise = null; // nouvelle tentative possible
    throw err;
  });
  return dbPromise;
}

/**
 * Lit tous les lieux enregistrés, dans l'ordre du parcours.
 * @returns {Promise<object[]>} enregistrements { id, lng, lat, title, notes, image: { blob, width, height } | null, … }
 */
export async function loadPlaces() {
  const db = await getDb();
  const tx = db.transaction(['places', 'meta'], 'readonly');
  const [records, order] = await Promise.all([
    request(tx.objectStore('places').getAll()),
    request(tx.objectStore('meta').get('order')),
  ]);
  // On range selon l'ordre enregistré. Un lieu absent de la liste (cas
  // anormal) passe à la fin, par date de création.
  const rank = new Map((order ?? []).map((id, i) => [id, i]));
  return records.sort(
    (a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || a.createdAt - b.createdAt,
  );
}

/**
 * Applique un lot de changements en une seule transaction.
 * @param {{ put?: object[], remove?: string[], order?: string[] | null }} changes
 */
export async function saveChanges({ put = [], remove = [], order = null }) {
  const db = await getDb();
  const tx = db.transaction(['places', 'meta'], 'readwrite');
  const store = tx.objectStore('places');
  for (const record of put) store.put(record);
  for (const id of remove) store.delete(id);
  if (order) tx.objectStore('meta').put(order, 'order');
  await transactionDone(tx);
}

async function readMeta(key) {
  const db = await getDb();
  return (await request(db.transaction('meta', 'readonly').objectStore('meta').get(key))) ?? {};
}
async function writeMeta(key, value) {
  const db = await getDb();
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put(value, key);
  await transactionDone(tx);
}

/** Les itinéraires d'entraînement : { code du quartier: [{ id, name, lng, lat }] }. */
export const loadItineraries = () => readMeta('itineraries');
export const saveItineraries = (itineraries) => writeMeta('itineraries', itineraries);

/** Les progrès : { games, lists }. */
export const loadTraining = () => readMeta('training');
export const saveTraining = (training) => writeMeta('training', training);

/**
 * Demande au navigateur de ne pas effacer nos données s'il manque de place.
 * Sans cela, le stockage est « au mieux » et peut être vidé en cas de disque
 * plein. Chrome décide seul ; Firefox peut afficher une question à l'utilisateur.
 */
export async function requestPersistence() {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
