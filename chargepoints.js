// Cloudflare Pages Function — proxies Open Charge Map so the API key never
// reaches the browser. File-based routing puts this at /api/chargepoints.
//
// Bindings required (Workers & Pages → your project → Settings):
//   OCM_API_KEY  secret       your Open Charge Map key
//   OCM_CACHE    KV namespace optional but recommended
//
// GET /api/chargepoints?lat=55.95&lng=-3.19&distance=3

const CACHE_TTL = 3600; // seconds

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const lat = Number(url.searchParams.get('lat'));
  const lng = Number(url.searchParams.get('lng'));
  const distance = Math.min(Number(url.searchParams.get('distance')) || 3, 25);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return json({ error: 'lat and lng are required' }, 400);
  }
  if (lat < 49 || lat > 61 || lng < -11 || lng > 2) {
    return json({ error: 'coordinates outside the UK and Ireland' }, 400);
  }
  if (!env.OCM_API_KEY) {
    return json({ error: 'OCM_API_KEY not configured' }, 500);
  }

  // round to ~100m so nearby lookups share a cache entry
  const cacheKey = `ocm:${lat.toFixed(3)},${lng.toFixed(3)},${distance}`;

  if (env.OCM_CACHE) {
    try {
      const hit = await env.OCM_CACHE.get(cacheKey, { type: 'json' });
      if (hit) return json(hit, 200, 'HIT');
    } catch {
      // cache miss on error — carry on and fetch fresh
    }
  }

  const params = new URLSearchParams({
    output: 'json',
    latitude: String(lat),
    longitude: String(lng),
    distance: String(distance),
    distanceunit: 'Miles',
    maxresults: '100',
    compact: 'true',
    verbose: 'false'
  });

  let rows;
  try {
    const res = await fetch(`https://api.openchargemap.io/v3/poi/?${params}`, {
      headers: {
        'X-API-Key': env.OCM_API_KEY,
        'User-Agent': 'OpenBay/1.0 (+https://openbay.co.uk)'
      }
    });
    if (res.status === 401 || res.status === 403) {
      return json({ error: 'Open Charge Map rejected the key' }, 502);
    }
    if (!res.ok) {
      return json({ error: `Open Charge Map returned ${res.status}` }, 502);
    }
    rows = await res.json();
  } catch {
    return json({ error: 'Could not reach Open Charge Map' }, 504);
  }

  if (!Array.isArray(rows)) {
    return json({ error: 'Unexpected response shape' }, 502);
  }

  const sites = rows
    .map((poi) => {
      const conns = poi.Connections || [];
      return {
        title: poi.AddressInfo?.Title || 'Unnamed site',
        dist:
          typeof poi.AddressInfo?.Distance === 'number'
            ? poi.AddressInfo.Distance
            : null,
        maxKw: conns.reduce((m, c) => Math.max(m, c.PowerKW || 0), 0),
        sockets: conns.length
      };
    })
    .sort((a, b) => (a.dist ?? 99) - (b.dist ?? 99));

  const data = {
    total: sites.length,
    rapid: sites.filter((s) => s.maxKw >= 50).length,
    ultra: sites.filter((s) => s.maxKw >= 150).length,
    nearest: sites.length && sites[0].dist != null ? sites[0].dist : null,
    sites: sites.slice(0, 10),
    attribution: 'Open Charge Map'
  };

  if (env.OCM_CACHE) {
    // don't block the response on the cache write
    try {
      await env.OCM_CACHE.put(cacheKey, JSON.stringify(data), {
        expirationTtl: CACHE_TTL
      });
    } catch {
      // caching is best effort
    }
  }

  return json(data, 200, 'MISS');
}

function json(body, status = 200, cache = '') {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': `public, max-age=${CACHE_TTL}`,
      ...(cache ? { 'X-OpenBay-Cache': cache } : {})
    }
  });
}
