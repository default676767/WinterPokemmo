const SHINYBOARD_BASE = 'https://shinyboard.net/api/v1';
const TEAM_TAG = 'IM';
const CACHE_TTL_SECONDS = 300; // 5 minutes

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/api/shinyboard/summary') {
      return handleCachedEndpoint(
        env,
        `sb:summary:${TEAM_TAG}`,
        `${SHINYBOARD_BASE}/manage/teams/${TEAM_TAG}/summary`
      );
    }

    if (request.method === 'GET' && url.pathname === '/api/shinyboard/shinies') {
      const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1);
      const perPage = Math.min(200, Math.max(1, Number.parseInt(url.searchParams.get('per_page') || '50', 10) || 50));
      const updatedSince = url.searchParams.get('updated_since');

      const upstreamUrl = new URL(`${SHINYBOARD_BASE}/manage/teams/${TEAM_TAG}/shinies`);
      upstreamUrl.searchParams.set('page', String(page));
      upstreamUrl.searchParams.set('per_page', String(perPage));
      if (updatedSince) {
        upstreamUrl.searchParams.set('updated_since', updatedSince);
      }

      return handleCachedEndpoint(
        env,
        `sb:shinies:${TEAM_TAG}:p${page}:pp${perPage}:${updatedSince || 'all'}`,
        upstreamUrl.toString()
      );
    }

    if (request.method === 'GET' && url.pathname === '/api/shinyboard/members') {
      const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1);
      const perPage = Math.min(200, Math.max(1, Number.parseInt(url.searchParams.get('per_page') || '50', 10) || 50));

      const upstreamUrl = new URL(`${SHINYBOARD_BASE}/manage/teams/${TEAM_TAG}/members`);
      upstreamUrl.searchParams.set('page', String(page));
      upstreamUrl.searchParams.set('per_page', String(perPage));

      return handleCachedEndpoint(
        env,
        `sb:members:${TEAM_TAG}:p${page}:pp${perPage}`,
        upstreamUrl.toString()
      );
    }

    if (url.pathname === '/api/data') {
      if (request.method === 'GET') {
        const stored = await env.WINTER_KV.get('WINTER_DATA_JSON', { type: 'json' });
        if (stored) {
          return Response.json(stored);
        }

        // Seed initial data from /data.js on first load
        const assetRes = await env.ASSETS.fetch(new Request(new URL('/data.js', request.url)));
        const jsText = await assetRes.text();
        const loader = new Function(`${jsText}; return window.WINTER_DATA;`);
        const initialData = loader() || { showcases: [], themes: [], categories: [] };

        await env.WINTER_KV.put('WINTER_DATA_JSON', JSON.stringify(initialData));
        return Response.json(initialData);
      }

      if (request.method === 'POST') {
        if (env.ADMIN_SECRET) {
          const auth = request.headers.get('X-Admin-Key') || '';
          if (auth !== env.ADMIN_SECRET) {
            return new Response('Unauthorized', { status: 401 });
          }
        }

        const payload = await request.json();
        if (!payload || !Array.isArray(payload.showcases)) {
          return new Response('Invalid data payload', { status: 400 });
        }

        await env.WINTER_KV.put('WINTER_DATA_JSON', JSON.stringify(payload));
        return Response.json({ ok: true });
      }

      return new Response('Method Not Allowed', { status: 405 });
    }

    return env.ASSETS.fetch(request);
  }
};

async function handleCachedEndpoint(env, cacheKey, upstreamUrl) {
  const apiKey = (env.SHINYBOARD_API_KEY || '').trim();
  if (!apiKey) {
    return jsonResponse({ error: 'Missing SHINYBOARD_API_KEY secret' }, 500);
  }

  if (env.WINTER_KV) {
    const cached = await env.WINTER_KV.get(cacheKey, { type: 'json' });
    if (cached && cached.expiresAt > Date.now()) {
      return jsonResponse({ ...cached.payload, _cached: true }, 200);
    }
  }

  const res = await fetch(upstreamUrl, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
    },
  });

  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }

  if (!res.ok) {
    return jsonResponse(
      { error: 'ShinyBoard upstream error', status: res.status, details: data },
      res.status
    );
  }

  if (env.WINTER_KV) {
    await env.WINTER_KV.put(
      cacheKey,
      JSON.stringify({
        expiresAt: Date.now() + CACHE_TTL_SECONDS * 1000,
        payload: data,
      }),
      { expirationTtl: CACHE_TTL_SECONDS + 60 }
    );
  }

  return jsonResponse({ ...data, _cached: false }, 200);
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=60',
    },
  });
}
