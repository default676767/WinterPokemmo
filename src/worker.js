export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Existing website data API.
    if (url.pathname === '/api/data') {
      if (request.method === 'GET') {
        const stored = await env.WINTER_KV.get('WINTER_DATA_JSON', { type: 'json' });
        if (stored) return Response.json(stored);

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
          if (auth !== env.ADMIN_SECRET) return new Response('Unauthorized', { status: 401 });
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

    // ShinyBoard proxy: the API token is read only from a Worker secret.
    if (url.pathname.startsWith('/api/shinyboard/')) {
      const apiKey = String(env.SHINYBOARD_API_KEY || '').trim();
      if (!apiKey) {
        return Response.json({
          error: 'Missing SHINYBOARD_API_KEY secret. Add it in Cloudflare Worker Settings > Variables and Secrets.'
        }, { status: 500 });
      }

      const base = 'https://shinyboard.net/api/v1/manage/teams/IM';
      const ttl = 60;

      async function fetchSb(endpoint) {
        const response = await fetch(`${base}/${endpoint}`, {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: 'application/json'
          }
        });
        if (!response.ok) {
          const detail = await response.text().catch(() => '');
          throw new Error(`ShinyBoard ${endpoint} returned ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`);
        }
        return response.json();
      }

      async function fetchAllPages(endpoint, perPage = 200) {
        const rows = [];
        for (let page = 1; page <= 50; page += 1) {
          const json = await fetchSb(`${endpoint}?page=${page}&per_page=${perPage}`);
          const batch = Array.isArray(json?.data)
            ? json.data
            : Array.isArray(json?.data?.data)
              ? json.data.data
              : Array.isArray(json?.[endpoint])
                ? json[endpoint]
                : Array.isArray(json)
                  ? json
                  : [];
          rows.push(...batch);

          const lastPage = Number(
            json?.meta?.last_page ??
            json?.meta?.pagination?.last_page ??
            json?.last_page ??
            0
          );
          if (!batch.length || (lastPage && page >= lastPage) || (!lastPage && batch.length < perPage)) break;
        }
        return rows;
      }

      async function cached(key, loader) {
        if (env.WINTER_KV) {
          const hit = await env.WINTER_KV.get(key, { type: 'json' });
          if (hit) return hit;
        }
        const value = await loader();
        if (env.WINTER_KV) {
          await env.WINTER_KV.put(key, JSON.stringify(value), { expirationTtl: ttl });
        }
        return value;
      }

      try {
        if (url.pathname === '/api/shinyboard/summary' && request.method === 'GET') {
          const data = await cached('SB_SUMMARY_IM', () => fetchSb('summary'));
          return Response.json(data, { headers: { 'Cache-Control': `public, max-age=${ttl}` } });
        }

        if (url.pathname === '/api/shinyboard/members' && request.method === 'GET') {
          const members = await cached('SB_MEMBERS_IM', () => fetchAllPages('members'));
          return Response.json({ members, count: members.length }, {
            headers: { 'Cache-Control': `public, max-age=${ttl}` }
          });
        }

        if (url.pathname === '/api/shinyboard/shinies' && request.method === 'GET') {
          const shinies = await cached('SB_SHINIES_IM', () => fetchAllPages('shinies'));
          return Response.json({ shinies, count: shinies.length }, {
            headers: { 'Cache-Control': `public, max-age=${ttl}` }
          });
        }

        if (url.pathname === '/api/shinyboard/sync' && request.method === 'GET') {
          const data = await cached('SB_SYNC_IM', async () => {
            const [summary, members, shinies] = await Promise.all([
              fetchSb('summary'),
              fetchAllPages('members'),
              fetchAllPages('shinies')
            ]);
            return { summary, members, shinies, syncedAt: new Date().toISOString() };
          });
          return Response.json(data, { headers: { 'Cache-Control': `public, max-age=${ttl}` } });
        }

        if (url.pathname === '/api/shinyboard/refresh' && request.method === 'POST') {
          if (env.WINTER_KV) {
            await Promise.all([
              env.WINTER_KV.delete('SB_SUMMARY_IM'),
              env.WINTER_KV.delete('SB_MEMBERS_IM'),
              env.WINTER_KV.delete('SB_SHINIES_IM'),
              env.WINTER_KV.delete('SB_SYNC_IM')
            ]);
          }
          return Response.json({ ok: true, cleared: true });
        }

        return Response.json({ error: 'Unknown ShinyBoard route.' }, { status: 404 });
      } catch (error) {
        return Response.json({ error: error.message || 'ShinyBoard proxy error.' }, { status: 502 });
      }
    }

    // Static assets fallback.
    return env.ASSETS.fetch(request);
  }
};
