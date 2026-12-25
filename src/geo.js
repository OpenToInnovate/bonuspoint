/**
 * Opt-in, 100% on-device store location matching (Haversine distance).
 * Coordinates stay inside local IndexedDB — never sent to any server or map API.
 */

const EARTH_RADIUS_M = 6_371_000;
const toRad = (deg) => (deg * Math.PI) / 180;

/** Distance in meters between two { lat, lng } points. */
export function distanceMeters(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Return active cards with a pinned store within `radiusMeters`, sorted closest first. */
export function findNearbyCards(cards, pos, radiusMeters = 250) {
  if (!pos || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lng)) return [];
  const matches = [];
  for (const card of cards || []) {
    if (card.archived || !Array.isArray(card.locations) || !card.locations.length) continue;
    let best = Infinity;
    let bestLabel = '';
    for (const loc of card.locations) {
      if (!Number.isFinite(loc?.lat) || !Number.isFinite(loc?.lng)) continue;
      const d = distanceMeters(pos, loc);
      if (d < best) { best = d; bestLabel = loc.label || ''; }
    }
    if (best <= radiusMeters) matches.push({ card, distance: Math.round(best), label: bestLabel });
  }
  matches.sort((x, y) => x.distance - y.distance);
  return matches;
}

/** Single foreground geolocation lookup (low battery, no background tracking). */
export function getCurrentPositionOnce(timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Geolocation unavailable'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      (err) => reject(err),
      { enableHighAccuracy: false, maximumAge: 60_000, timeout: timeoutMs }
    );
  });
}

/** Format distance in meters for display ('< 50 m', '320 m', '1.4 km'). */
export function formatDistance(meters) {
  if (!Number.isFinite(meters) || meters < 0) return '';
  if (meters < 50) return '< 50 m';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/** True only if geolocation permission is already granted (never triggers a prompt). */
export async function hasGrantedGeoPermission() {
  try {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return false;
    const status = await navigator.permissions.query({ name: 'geolocation' });
    return status?.state === 'granted';
  } catch {
    return false;
  }
}
