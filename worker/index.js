import { searchShopLogos } from './logo-search.mjs';
import { searchStoreLocations } from './store-locations.mjs';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/logo-search') {
      if (request.method !== 'GET') {
        return Response.json({ error: 'Method not allowed' }, { status: 405 });
      }
      const q = (url.searchParams.get('q') || '').trim();
      const region = (url.searchParams.get('region') || 'GB').toUpperCase();
      try {
        const result = await searchShopLogos(q, { region });
        return Response.json(result, {
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': result.options.length ? 'public, max-age=3600' : 'no-store',
          },
        });
      } catch (err) {
        console.error(JSON.stringify({ event: 'logo_search_error', message: String(err?.message || err) }));
        return Response.json({ query: q, options: [], error: 'Logo search failed' }, { status: 502 });
      }
    }

    if (url.pathname === '/api/store-locations') {
      if (request.method !== 'GET') {
        return Response.json({ error: 'Method not allowed' }, { status: 405 });
      }
      const q = (url.searchParams.get('q') || '').trim();
      const region = (url.searchParams.get('region') || 'GB').toUpperCase();
      const area = (url.searchParams.get('area') || '').trim();
      const latRaw = url.searchParams.get('lat');
      const lngRaw = url.searchParams.get('lng');
      let lat = latRaw !== null && latRaw !== '' ? Number(latRaw) : undefined;
      let lng = lngRaw !== null && lngRaw !== '' ? Number(lngRaw) : undefined;
      if (!area && (!Number.isFinite(lat) || !Number.isFinite(lng))) {
        const cfLat = Number(request.cf?.latitude);
        const cfLng = Number(request.cf?.longitude);
        if (Number.isFinite(cfLat) && Number.isFinite(cfLng)) {
          lat = cfLat;
          lng = cfLng;
        }
      }
      try {
        const result = await searchStoreLocations(q, { lat, lng, region, area });
        return Response.json(result, {
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': result.locations.length ? 'public, max-age=1800' : 'no-store',
          },
        });
      } catch (err) {
        console.error(JSON.stringify({ event: 'store_locations_error', message: String(err?.message || err) }));
        return Response.json({ query: q, brand: '', locations: [], error: 'Store location lookup failed' }, { status: 502 });
      }
    }

    if (url.pathname.startsWith('/api/')) {
      return Response.json({ error: 'Not found' }, { status: 404 });
    }

    return env.ASSETS.fetch(request);
  },
};
