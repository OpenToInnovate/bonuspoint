import { defineConfig } from 'vite';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { searchShopLogos } from './worker/logo-search.mjs';
import { searchStoreLocations } from './worker/store-locations.mjs';

function devLogoSearchApi() {
  return {
    name: 'bp-dev-logo-search',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/logo-search', async (req, res, next) => {
        if (req.method !== 'GET') {
          res.statusCode = 405;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        try {
          const u = new URL(req.url || '/', 'http://localhost');
          const q = (u.searchParams.get('q') || '').trim();
          const region = (u.searchParams.get('region') || 'GB').toUpperCase();
          const result = await searchShopLogos(q, { region });
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(result));
        } catch (err) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ query: '', options: [], error: String(err?.message || 'Logo search failed') }));
        }
      });

      server.middlewares.use('/api/store-locations', async (req, res, next) => {
        if (req.method !== 'GET') {
          res.statusCode = 405;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        try {
          const u = new URL(req.url || '/', 'http://localhost');
          const q = (u.searchParams.get('q') || '').trim();
          const region = (u.searchParams.get('region') || 'GB').toUpperCase();
          const area = (u.searchParams.get('area') || '').trim();
          const latRaw = u.searchParams.get('lat');
          const lngRaw = u.searchParams.get('lng');
          const lat = latRaw !== null && latRaw !== '' ? Number(latRaw) : undefined;
          const lng = lngRaw !== null && lngRaw !== '' ? Number(lngRaw) : undefined;
          const result = await searchStoreLocations(q, { lat, lng, region, area });
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(result));
        } catch (err) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ query: '', brand: '', locations: [], error: String(err?.message || 'Store location lookup failed') }));
        }
      });
    },
  };
}

/**
 * Injects the built hashed asset list into dist/sw.js (self.__BP_ASSETS) and
 * rewrites the cache name to a content-derived version, so every deploy
 * precaches all assets and stale caches are dropped on activate.
 */
function swPrecache() {
  return {
    name: 'bp-sw-precache',
    apply: 'build',
    closeBundle() {
      const root = fileURLToPath(new URL('.', import.meta.url));
      const assets = readdirSync(`${root}dist/assets`)
        .filter((f) => /\.(js|css|wasm)$/.test(f))
        .sort()
        .map((f) => `./assets/${f}`);
      const version = createHash('sha256').update(assets.join('|')).digest('hex').slice(0, 8);
      const path = `${root}dist/sw.js`;
      let sw = readFileSync(path, 'utf8');
      sw = sw.replaceAll('__BP_CACHE__', `bonuspoint-${version}`).replace('self.__BP_ASSETS || []', JSON.stringify(assets));
      writeFileSync(path, sw);
      console.log(`[sw-precache] cache bonuspoint-${version}, ${assets.length} assets`);
    },
  };
}

export default defineConfig({
  plugins: [swPrecache(), devLogoSearchApi()],
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version || '0.2.1') },
});
