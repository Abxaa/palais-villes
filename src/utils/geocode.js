// « Géocodage inverse » : retrouver l'adresse d'un point (l'inverse du
// géocodage, qui donne la position d'une adresse).
//
// Service : le géocodeur de la Géoplateforme IGN, le même fournisseur que les
// bâtiments. Il est gratuit, sans clé, et accepte les appels depuis une page
// web (CORS). Il s'appuie sur la Base Adresse Nationale (BAN) pour les adresses
// et sur la BD TOPO pour les lieux nommés (monuments, églises, parcs…).
//
// Seules les coordonnées du point sont envoyées, rien d'autre.

const URL_REVERSE = 'https://data.geopf.fr/geocodage/reverse';

// Au-delà, l'adresse ou le lieu nommé est trop loin pour décrire le point
const MAX_ADDRESS_DISTANCE = 80; // m
const MAX_POI_DISTANCE = 120;    // m

/**
 * @returns {Promise<{ address: string | null, street: string | null, near: string | null }>}
 *   address : « 4 Rue du Cardinal Guibert, 75018 Paris »
 *   street  : « Rue du Cardinal Guibert » (ou le nom d'une place, d'un quai…)
 *   near    : lieu nommé le plus proche, par exemple « Basilique du Sacré-Cœur »
 */
export async function describeLocation(lng, lat, { signal } = {}) {
  // Les deux questions partent en même temps. allSettled : si l'une échoue,
  // on garde quand même la réponse de l'autre.
  const [address, poi] = await Promise.allSettled([
    reverse(lng, lat, 'address', 1, signal),
    reverse(lng, lat, 'poi', 8, signal),
  ]);

  const result = { address: null, street: null, near: null };

  const a = address.status === 'fulfilled' ? address.value[0]?.properties : null;
  if (a && a.distance <= MAX_ADDRESS_DISTANCE) {
    result.address = `${a.name}, ${a.postcode} ${a.city}`;
    result.street = a.street ?? a.name;
  }

  if (poi.status === 'fulfilled') {
    // Les réponses arrivent de la plus proche à la plus lointaine. On saute les
    // noms génériques (« Clocher », « Fontaine ») : ils ne disent pas où l'on est.
    const named = poi.value
      .map((f) => f.properties)
      .find((p) => p.distance <= MAX_POI_DISTANCE && !isGeneric(p));
    if (named) result.near = named.toponym;
  }
  return result;
}

async function reverse(lng, lat, index, limit, signal) {
  const params = new URLSearchParams({ lon: lng, lat, index, limit });
  // Sans réponse après 8 s, on abandonne : la note restera simplement vide.
  const timeout = AbortSignal.timeout(8000);
  const res = await fetch(`${URL_REVERSE}?${params}`, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!res.ok) throw new Error(`Géocodage : HTTP ${res.status}`);
  return (await res.json()).features ?? [];
}

/** « Clocher » dont la catégorie est « clocher » : un nom qui n'en est pas un. */
function isGeneric(p) {
  const name = (p.toponym ?? '').toLowerCase();
  return !name || (p.category ?? []).some((c) => c.toLowerCase() === name);
}
