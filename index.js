// Open Bay — Worker entry point.
//
// Handles /api/* itself and hands everything else to the static assets
// binding, which serves the files in ./public.
//
// Bindings (see wrangler.toml):
//   ASSETS       static assets    automatic
//   OCM_API_KEY  secret           your Open Charge Map key
//   OCM_CACHE    KV namespace     optional but recommended

import { handleChargepoints } from './chargepoints.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/api/chargepoints') {
      if (request.method !== 'GET') {
        return json({ error: 'Method not allowed' }, 405);
      }
      return handleChargepoints(url, env, ctx);
    }

    if (url.pathname.startsWith('/api/')) {
      return json({ error: 'Not found' }, 404);
    }

    // everything else — index.html, assets, 404s — is served from ./public
    return env.ASSETS.fetch(request);
  }
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}
