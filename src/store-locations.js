/**
 * Client helper for internet store branch lookup via /api/store-locations.
 * Never throws offline; merges fetched branches cleanly into IndexedDB cards.
 */
import { distanceMeters } from './geo.js';
import { searchStoreLocations } from '../worker/store-locations.mjs';

export async function fetchStoreLocations(brandName, { lat, lng, region = 'GB', area = '', signal } = {}) {
  const q = String(brandName || '').trim();
  if (q.length < 2) return { locations: [], offline: false };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { locations: [], offline: true };
  }
  if (typeof fetch !== 'function') {
    return { locations: [], offline: true };
  }

  const params = new URLSearchParams({ q, region });
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    params.set('lat', String(lat));
    params.set('lng', String(lng));
  }
  if (String(area || '').trim()) {
    params.set('area', String(area).trim());
  }

  try {
    const res = await fetch(`./api/store-locations?${params.toString()}`, {
      signal,
      headers: { Accept: 'application/json' },
    });
    if (res.status === 503) return { locations: [], offline: true };
    const ct = res.headers?.get?.('content-type') || '';
    if (res.status === 404 || (res.ok && !ct.includes('json'))) {
      // Static host fallback (e.g. GitHub Pages): query CORS-open Photon directly.
      const direct = await searchStoreLocations(q, { lat, lng, region, area, browserMode: true });
      const locations = (direct?.locations || [])
        .filter((l) => l && Number.isFinite(l.lat) && Number.isFinite(l.lng))
        .map((l) => ({
          label: String(l.label || q).slice(0, 60),
          address: typeof l.address === 'string' ? l.address.slice(0, 120) : '',
          lat: l.lat,
          lng: l.lng,
          ...(Number.isFinite(l.distance) ? { distance: l.distance } : {}),
          auto: true,
        }));
      return { locations, offline: false };
    }
    if (!res.ok) return { locations: [], offline: false };
    const data = await res.json();
    if (data?.offline) return { locations: [], offline: true };
    const locations = Array.isArray(data?.locations)
      ? data.locations
          .filter((l) => l && Number.isFinite(l.lat) && Number.isFinite(l.lng))
          .map((l) => ({
            label: String(l.label || q).slice(0, 60),
            address: typeof l.address === 'string' ? l.address.slice(0, 120) : '',
            lat: l.lat,
            lng: l.lng,
            ...(Number.isFinite(l.distance) ? { distance: l.distance } : {}),
            auto: true,
          }))
      : [];
    return { locations, offline: false };
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return { locations: [], offline: true };
  }
}

/** Merge newly fetched branches (`auto: true`) with existing manual pins, deduplicating within 80m. */
export function mergeStoreLocations(existing = [], fetched = []) {
  const manual = (existing || []).filter((l) => l && !l.auto && Number.isFinite(l.lat) && Number.isFinite(l.lng));
  const merged = manual.map((l) => ({
    lat: l.lat,
    lng: l.lng,
    label: String(l.label || '').slice(0, 60),
    ...(l.address ? { address: String(l.address).slice(0, 120) } : {}),
  }));

  for (const f of fetched || []) {
    if (!f || !Number.isFinite(f.lat) || !Number.isFinite(f.lng)) continue;
    if (merged.some((m) => distanceMeters(m, f) < 80)) continue;
    merged.push({
      lat: f.lat,
      lng: f.lng,
      label: String(f.label || '').slice(0, 60),
      ...(f.address ? { address: String(f.address).slice(0, 120) } : {}),
      auto: true,
    });
    if (merged.length >= 25) break;
  }

  return merged.slice(0, 25);
}
