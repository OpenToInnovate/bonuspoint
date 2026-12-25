/**
 * Server-side store branch lookup via OpenStreetMap Photon (primary) and
 * Nominatim (fallback). Zero API keys, returns compact branch pins ready to
 * cache in client IndexedDB for offline nearby matching.
 */

const USER_AGENT = 'BonusPoint/1.0 (+https://bonuspoint.korg-e-test.workers.dev)';

const COUNTRY_CODES = {
  GB: 'gb',
  US: 'us',
  JP: 'jp',
  CA: 'ca',
  EU: 'de,fr,nl,es,it,at,be,pl',
};

const REGION_COUNTRY_SET = {
  GB: new Set(['gb']),
  US: new Set(['us']),
  JP: new Set(['jp']),
  CA: new Set(['ca']),
  EU: new Set(['de', 'fr', 'nl', 'es', 'it', 'at', 'be', 'pl', 'ie', 'pt', 'se', 'dk', 'fi', 'cz', 'ch']),
};

const SKIP_OSM_KEYS = new Set([
  'highway', 'railway', 'boundary', 'waterway', 'natural', 'place', 'landuse', 'aeroway',
]);

const LOYALTY_SUFFIX_RE = /\b(clubcard|advantage|rewards?|nectar|more|plus|perks|membership|circle|card|points|vip|club|one|go\+?|family|bonus\s*card|motoring\s*club|extracare|balance\s*rewards|sparks|mperks|stubs|treats|pro|majica|triangle|be\s*well|loyalty|voucher|gift)\b/gi;

/** Strip loyalty-program suffixes so "Tesco Clubcard" queries "Tesco" (while keeping standalone "Nectar"). */
export function normalizeBrandQuery(rawName) {
  let s = String(rawName || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/['’]s\b/gi, '')
    .trim();
  const stripped = s.replace(LOYALTY_SUFFIX_RE, ' ').replace(/\s+/g, ' ').trim();
  if (stripped.length >= 2) return stripped;
  return s.replace(/\s+/g, ' ').trim();
}

function tokensOf(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf]+/gi, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function nameMatchesBrand(featureName, brandTokens) {
  if (!brandTokens.length) return false;
  const nameLower = String(featureName || '').toLowerCase().replace(/['’]/g, '');
  if (!nameLower) return false;
  const featTokens = tokensOf(nameLower);
  return brandTokens.some((bt) => featTokens.includes(bt) || nameLower.includes(bt));
}

function haversineMeters(a, b) {
  const R = 6_371_000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

async function fetchJson(fetchImpl, url, browserMode = false) {
  try {
    const headers = browserMode ? { Accept: 'application/json' } : { Accept: 'application/json', 'User-Agent': USER_AGENT };
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(4500),
      headers,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function formatPhotonFeature(f, brandTokens) {
  const p = f?.properties || {};
  const coords = f?.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (SKIP_OSM_KEYS.has(String(p.osm_key || '').toLowerCase())) return null;

  const name = String(p.name || '').trim();
  if (!nameMatchesBrand(name, brandTokens)) return null;

  const streetLine = [p.housenumber, p.street].filter(Boolean).join(' ').trim();
  const areaPart = String(p.locality || p.district || p.city || '').trim();
  const addrParts = [streetLine, areaPart !== streetLine ? areaPart : '', p.postcode].filter(Boolean);
  const address = addrParts.join(', ').slice(0, 120);
  const shortLoc = p.street || p.locality || p.district || p.city || '';
  const label = shortLoc && !name.toLowerCase().includes(shortLoc.toLowerCase())
    ? `${name} — ${shortLoc}`.slice(0, 60)
    : name.slice(0, 60);

  return { label, address, lat, lng, countrycode: String(p.countrycode || '').toLowerCase() };
}

function formatNominatimItem(item, brandTokens) {
  const lat = Number(item?.lat);
  const lng = Number(item?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const cls = String(item?.class || item?.category || '').toLowerCase();
  if (SKIP_OSM_KEYS.has(cls)) return null;

  const rawDisplay = String(item?.display_name || '');
  const firstSegment = rawDisplay.split(',')[0]?.trim() || '';
  const name = String(item?.name || firstSegment).trim();
  if (!nameMatchesBrand(name, brandTokens)) return null;

  const addr = item?.address || {};
  const street = [addr.house_number, addr.road].filter(Boolean).join(' ').trim();
  const town = addr.suburb || addr.neighbourhood || addr.city || addr.town || addr.village || '';
  const address = [street, town, addr.postcode].filter(Boolean).join(', ').slice(0, 120)
    || rawDisplay.split(',').slice(1, 4).join(', ').trim().slice(0, 120);
  const shortLoc = addr.road || town;
  const label = shortLoc && !name.toLowerCase().includes(shortLoc.toLowerCase())
    ? `${name} — ${shortLoc}`.slice(0, 60)
    : name.slice(0, 60);

  return { label, address, lat, lng };
}

/**
 * Search real store branch locations online via OSM Photon + Nominatim fallback.
 * Returns `{ query, brand, locations: [{ label, address, lat, lng, distance? }] }`.
 */
export async function searchStoreLocations(rawQuery, { lat, lng, region = 'GB', area = '', fetchImpl = fetch, browserMode = false } = {}) {
  const query = String(rawQuery || '').trim().slice(0, 80);
  const brand = normalizeBrandQuery(query);
  if (brand.length < 2) return { query, brand, locations: [] };

  const brandTokens = tokensOf(brand);
  const areaClean = String(area || '').trim().slice(0, 60);
  const searchText = areaClean ? `${brand} ${areaClean}` : brand;
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

  let candidates = [];

  const photonUrl = new URL('https://photon.komoot.io/api/');
  photonUrl.searchParams.set('q', searchText);
  photonUrl.searchParams.set('limit', '15');
  if (hasCoords && !areaClean) {
    photonUrl.searchParams.set('lat', String(lat));
    photonUrl.searchParams.set('lon', String(lng));
  }

  const photonData = await fetchJson(fetchImpl, photonUrl.toString(), browserMode);
  if (Array.isArray(photonData?.features)) {
    const rawPhoton = photonData.features
      .map((f) => formatPhotonFeature(f, brandTokens))
      .filter(Boolean);
    const allowedCc = REGION_COUNTRY_SET[String(region || '').toUpperCase()];
    candidates = (!hasCoords && !areaClean && allowedCc)
      ? rawPhoton.filter((c) => !c.countrycode || allowedCc.has(c.countrycode))
      : rawPhoton;
  }

  if (!candidates.length && !browserMode) {
    const nomUrl = new URL('https://nominatim.openstreetmap.org/search');
    nomUrl.searchParams.set('format', 'json');
    nomUrl.searchParams.set('addressdetails', '1');
    nomUrl.searchParams.set('limit', '15');
    nomUrl.searchParams.set('q', searchText);
    if (hasCoords && !areaClean) {
      const dLat = 0.25;
      const dLng = 0.35;
      nomUrl.searchParams.set('viewbox', `${lng - dLng},${lat + dLat},${lng + dLng},${lat - dLat}`);
      nomUrl.searchParams.set('bounded', '1');
    } else {
      const cc = COUNTRY_CODES[String(region || '').toUpperCase()];
      if (cc) nomUrl.searchParams.set('countrycodes', cc);
    }
    const nomData = await fetchJson(fetchImpl, nomUrl.toString(), false);
    if (Array.isArray(nomData)) {
      candidates = nomData
        .map((item) => formatNominatimItem(item, brandTokens))
        .filter(Boolean);
    }
  }

  // Compute distances, filter far-away noise when using GPS, and deduplicate within 80m.
  const enriched = [];
  for (const c of candidates) {
    const dist = hasCoords ? Math.round(haversineMeters({ lat, lng }, c)) : undefined;
    if (hasCoords && !areaClean && dist > 50_000) continue;
    if (enriched.some((e) => haversineMeters(e, c) < 80)) continue;
    const clean = { label: c.label, address: c.address, lat: c.lat, lng: c.lng };
    enriched.push(dist !== undefined ? { ...clean, distance: dist } : clean);
  }

  if (hasCoords) {
    enriched.sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
  }

  return {
    query,
    brand,
    locations: enriched.slice(0, 12),
  };
}
