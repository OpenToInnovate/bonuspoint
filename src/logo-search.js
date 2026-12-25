/**
 * Client helper for shop logo matching:
 *  1. Offline match against bundled catalog vector SVGs (`findCatalogLogoMatch`)
 *  2. Online multi-source logo search via `/api/logo-search` (`fetchLogoSuggestions`)
 */
import { CATALOG } from './catalog.js';
import { hasLogo } from './logos.js';
import { searchShopLogos } from '../worker/logo-search.mjs';

const BRAND_SUFFIX_RE = /\b(clubcard|advantage|rewards?|nectar|more|plus|perks|membership|circle|card|points|vip|club|loyalty|voucher|gift)\b/gi;

function normBrand(s) {
  return String(s || '')
    .replace(/\([^)]*\)/g, ' ')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Match a custom card name against the 103 built-in catalog vector logos (100% offline). */
export function findCatalogLogoMatch(name) {
  const rawNorm = normBrand(name);
  if (rawNorm.length < 2) return null;
  const stripped = rawNorm.replace(BRAND_SUFFIX_RE, ' ').replace(/\s+/g, ' ').trim();

  for (const entry of CATALOG) {
    if (!hasLogo(entry.id)) continue;
    const entryNorm = normBrand(entry.name);
    const entryStripped = entryNorm.replace(BRAND_SUFFIX_RE, ' ').replace(/\s+/g, ' ').trim();
    const idNorm = normBrand(entry.id);
    if (
      rawNorm === entryNorm
      || rawNorm === idNorm
      || (stripped.length >= 2 && (stripped === entryStripped || stripped === idNorm))
    ) {
      return entry;
    }
  }
  return null;
}

export async function fetchLogoSuggestions(query, { region = 'GB', signal } = {}) {
  const q = String(query || '').trim();
  if (q.length < 2) return { options: [], best: null, offline: false };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { options: [], best: null, offline: true };
  }
  if (typeof fetch !== 'function') {
    return { options: [], best: null, offline: true };
  }
  try {
    const res = await fetch(
      `./api/logo-search?q=${encodeURIComponent(q)}&region=${encodeURIComponent(region)}`,
      { signal, headers: { Accept: 'application/json' } }
    );
    if (res.status === 503) return { options: [], best: null, offline: true };
    const ct = res.headers?.get?.('content-type') || '';
    if (res.status === 404 || (res.ok && !ct.includes('json'))) {
      // Static host fallback (e.g. GitHub Pages): query CORS-open Brandfetch + iTunes directly.
      const direct = await searchShopLogos(q, { region, browserMode: true });
      const options = (direct?.options || []).filter((o) => typeof o?.dataUrl === 'string' && o.dataUrl.startsWith('data:image/'));
      const best = options.find((o) => o.confident) || null;
      return { options, best, offline: false };
    }
    if (!res.ok) return { options: [], best: null, offline: false };
    const data = await res.json();
    if (data?.offline) return { options: [], best: null, offline: true };
    const options = Array.isArray(data?.options)
      ? data.options.filter((o) => typeof o?.dataUrl === 'string' && o.dataUrl.startsWith('data:image/'))
      : [];
    const best = options.find((o) => o.confident) || null;
    return { options, best, offline: false };
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return { options: [], best: null, offline: true };
  }
}
