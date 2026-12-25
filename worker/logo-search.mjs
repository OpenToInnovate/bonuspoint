/**
 * Server-side multi-source shop logo search.
 * Queries Brandfetch, Apple iTunes App Store, and Clearbit/Google Favicons in parallel,
 * fetches verified images, and returns compact base64 data URLs for offline storage.
 */

const COUNTRY_MAP = {
  GB: 'gb',
  US: 'us',
  JP: 'jp',
  CA: 'ca',
  EU: 'de',
};

export function regionToCountry(region) {
  return COUNTRY_MAP[String(region || '').toUpperCase()] || 'gb';
}

const USER_AGENT = 'BonusPoint/1.0 (+https://bonuspoint.korg-e-test.workers.dev)';

export function isAllowedImageUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    if (h === 'cdn.brandfetch.io') return true;
    if (h.endsWith('.mzstatic.com')) return true;
    if (h === 'www.google.com' && u.pathname === '/s2/favicons') return true;
    if (h.endsWith('.gstatic.com')) return true;
    if (h === 'icons.duckduckgo.com') return true;
    return false;
  } catch {
    return false;
  }
}

function uint8ToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

async function fetchJson(fetchImpl, url, browserMode = false) {
  try {
    const headers = browserMode ? { Accept: 'application/json' } : { Accept: 'application/json', 'User-Agent': USER_AGENT };
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(3500),
      headers,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchInlineLogo(fetchImpl, cand, browserMode = false) {
  if (!isAllowedImageUrl(cand.url)) return null;
  try {
    const opts = {
      signal: AbortSignal.timeout(3500),
      redirect: 'follow',
    };
    if (!browserMode) opts.headers = { 'User-Agent': USER_AGENT };
    const res = await fetchImpl(cand.url, opts);
    if (!res.ok) return null;
    const rawType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!rawType.startsWith('image/')) return null;
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.byteLength < 100 || bytes.byteLength > 200_000) return null;
    const b64 = uint8ToBase64(bytes);
    return {
      ...cand,
      b64,
      dataUrl: `data:${rawType};base64,${b64}`,
    };
  } catch {
    return null;
  }
}

const REGION_TLD = {
  GB: 'co.uk',
  US: 'com',
  JP: 'co.jp',
  CA: 'ca',
  EU: 'de',
};

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'clubcard', 'advantage', 'rewards', 'reward', 'nectar',
  'plus', 'perks', 'membership', 'circle', 'card', 'points', 'vip', 'club',
  'loyalty', 'voucher', 'gift', 'shop', 'store', 'uk', 'official',
]);

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf]+/gi, ' ')
    .trim();
}

function queryTokens(rawQuery) {
  const all = normalizeText(rawQuery).split(/\s+/).filter((t) => t.length >= 2);
  const meaningful = all.filter((t) => !STOP_WORDS.has(t));
  return meaningful.length ? meaningful : all;
}

function stemToken(t) {
  return t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t;
}

function tokenMatchesText(tok, normText, compactText) {
  const stem = stemToken(tok);
  return normText.includes(tok) || normText.includes(stem)
    || compactText.includes(tok) || compactText.includes(stem);
}

/** Score a logo candidate's relevance to `rawQuery`; returns 0 if completely unrelated. */
export function scoreLogoCandidate(rawQuery, cand) {
  const tokens = queryTokens(rawQuery);
  if (!tokens.length) return 0;

  const normLabel = normalizeText(cand.label);
  const normSub = normalizeText(cand.sub);
  const normDomain = normalizeText(cand.domain);
  const domainRoot = String(cand.domain || '').toLowerCase().split('.')[0].replace(/[^a-z0-9]/g, '');

  const combined = `${normLabel} ${normSub} ${normDomain}`;
  const compact = combined.replace(/\s+/g, '');
  const compactQuery = tokens.join('');
  const compactLabel = normLabel.replace(/\s+/g, '');

  let hits = 0;
  for (const tok of tokens) {
    if (tokenMatchesText(tok, combined, compact)) hits++;
  }
  if (hits === 0) return 0;

  const exactMatch = compactLabel === compactQuery || domainRoot === compactQuery;
  let score = Math.round((hits / tokens.length) * 40);
  if (exactMatch) {
    score += 45;
  } else if (compactLabel.startsWith(compactQuery) || domainRoot.startsWith(compactQuery)) {
    score += 30;
  } else if (compactLabel.includes(compactQuery) || domainRoot.includes(compactQuery)) {
    score += 20;
  }

  if (cand.source === 'brandfetch') {
    score += 12;
    if (cand.verified) score += 15;
    if (Number.isFinite(cand.qualityScore)) score += Math.round(cand.qualityScore * 15);
    if (cand.qualityScore < 0.35 && !cand.verified) score -= 15;
  } else if (cand.source === 'appstore') {
    score += 14;
  } else if (cand.source === 'web') {
    score += 4;
  }

  return Math.max(1, score);
}

function isExactCandidateMatch(rawQuery, cand) {
  const tokens = queryTokens(rawQuery);
  if (!tokens.length) return false;
  const compactQuery = tokens.join('');
  const compactLabel = normalizeText(cand.label).replace(/\s+/g, '');
  const domainRoot = String(cand.domain || '').toLowerCase().split('.')[0].replace(/[^a-z0-9]/g, '');
  return compactLabel === compactQuery || domainRoot === compactQuery;
}

export async function searchShopLogos(rawQuery, { region = 'GB', fetchImpl = fetch, browserMode = false } = {}) {
  const q = String(rawQuery || '').trim().slice(0, 80);
  if (q.length < 2) return { query: q, options: [] };

  const tokens = queryTokens(q);
  const cleanSearch = tokens.join(' ') || q;
  const encQ = encodeURIComponent(cleanSearch);
  const country = regionToCountry(region);

  const [bfRes, itunesRes, clearbitRes] = await Promise.allSettled([
    fetchJson(fetchImpl, `https://api.brandfetch.io/v2/search/${encQ}`, browserMode),
    fetchJson(fetchImpl, `https://itunes.apple.com/search?term=${encQ}&entity=software&country=${country}&limit=6`, browserMode),
    browserMode
      ? Promise.resolve(null)
      : fetchJson(fetchImpl, `https://autocomplete.clearbit.com/v1/companies/suggest?query=${encQ}`, false),
  ]);

  const bfRaw = bfRes.status === 'fulfilled' && Array.isArray(bfRes.value) ? bfRes.value : [];
  const brandfetch = bfRaw
    .filter((item) => typeof item?.icon === 'string' && isAllowedImageUrl(item.icon))
    .map((item) => ({
      label: String(item.name || item.domain || q).trim(),
      sub: String(item.domain || '').trim(),
      source: 'brandfetch',
      url: item.icon,
      domain: String(item.domain || '').trim().toLowerCase(),
      verified: Boolean(item.verified),
      qualityScore: Number(item.qualityScore) || 0,
    }))
    .map((cand) => ({ ...cand, score: scoreLogoCandidate(q, cand), exactMatch: isExactCandidateMatch(q, cand) }))
    .filter((cand) => cand.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);

  const bfDomains = new Set(brandfetch.map((b) => b.domain).filter(Boolean));

  const itRaw = itunesRes.status === 'fulfilled' && Array.isArray(itunesRes.value?.results) ? itunesRes.value.results : [];
  const appstore = itRaw
    .filter((item) => typeof item?.artworkUrl100 === 'string' && isAllowedImageUrl(item.artworkUrl100))
    .map((item) => ({
      label: String(item.trackName || q).trim(),
      sub: String(item.artistName || 'App icon').trim(),
      source: 'appstore',
      url: item.artworkUrl100,
      domain: '',
    }))
    .map((cand) => ({ ...cand, score: scoreLogoCandidate(q, cand), exactMatch: isExactCandidateMatch(q, cand) }))
    .filter((cand) => cand.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  const cbRaw = clearbitRes.status === 'fulfilled' && Array.isArray(clearbitRes.value) ? clearbitRes.value : [];
  const cbList = cbRaw
    .filter((item) => item?.domain)
    .slice(0, 5)
    .map((item) => ({ name: item.name || item.domain, domain: String(item.domain).trim().toLowerCase() }));

  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(q)) {
    cbList.unshift({ name: q, domain: q.toLowerCase() });
  }

  const web = [];
  const seenDomains = new Set(bfDomains);
  const ddgFallback = [];
  if (!browserMode) {
    for (const item of cbList) {
      if (!item.domain || seenDomains.has(item.domain)) continue;
      const base = { label: String(item.name || item.domain).trim(), sub: item.domain, source: 'web', domain: item.domain };
      const s = scoreLogoCandidate(q, base);
      if (s <= 0) continue;
      const exactMatch = isExactCandidateMatch(q, base);
      seenDomains.add(item.domain);
      web.push({
        ...base,
        url: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(item.domain)}&sz=128`,
        score: s,
        exactMatch,
      });
      ddgFallback.push({
        ...base,
        url: `https://icons.duckduckgo.com/ip3/${encodeURIComponent(item.domain)}.ico`,
        score: Math.max(1, s - 5),
        exactMatch,
      });
    }

    // Direct domain fallback when upstream brand directories miss a local shop.
    if (brandfetch.length + appstore.length + web.length < 2) {
      const slug = tokens.join('').replace(/[^a-z0-9]/g, '');
      if (slug.length >= 2) {
        const regTld = REGION_TLD[String(region || '').toUpperCase()] || 'co.uk';
        const guesses = [`${slug}.com`, `${slug}.${regTld}`];
        for (const dom of guesses) {
          if (seenDomains.has(dom)) continue;
          seenDomains.add(dom);
          web.push({
            label: q,
            sub: dom,
            source: 'web',
            domain: dom,
            url: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(dom)}&sz=128`,
            score: 35,
          });
        }
      }
    }

    if (brandfetch.length + appstore.length + web.length < 6) {
      web.push(...ddgFallback);
    }
  }

  const allScored = [...brandfetch, ...appstore, ...web].sort((a, b) => b.score - a.score);
  const candidates = [];
  const seenUrls = new Set();
  for (const cand of allScored) {
    if (candidates.length >= 9) break;
    if (seenUrls.has(cand.url)) continue;
    seenUrls.add(cand.url);
    candidates.push(cand);
  }

  const settled = await Promise.all(candidates.map((cand) => fetchInlineLogo(fetchImpl, cand, browserMode)));
  const verified = [];
  const seenB64 = new Set();
  for (const hit of settled) {
    if (!hit) continue;
    if (seenB64.has(hit.b64)) continue;
    seenB64.add(hit.b64);
    verified.push(hit);
    if (verified.length >= 6) break;
  }

  return {
    query: q,
    options: verified.map((v, i) => {
      const confident = v.source === 'brandfetch'
        ? Boolean(v.score >= 65 && (v.verified || v.qualityScore >= 0.45))
        : v.source === 'appstore'
          ? Boolean(v.score >= 70)
          : Boolean(v.exactMatch && v.score >= 70);
      return {
        id: `opt-${i}`,
        label: v.label,
        sub: v.sub,
        source: v.source,
        confident,
        dataUrl: v.dataUrl,
      };
    }),
  };
}
