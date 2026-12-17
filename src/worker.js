export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 1. Existing /api/data endpoint backed by WINTER_KV ('WINTER_DATA_JSON')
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

    // 2. ShinyBoard proxy routes for Team Winter [Im]
    if (url.pathname.startsWith('/api/shinyboard/')) {
      const apiKey = (env.SHINYBOARD_API_KEY || '').trim();
      if (!apiKey) {
        return Response.json(
          { error: 'Missing SHINYBOARD_API_KEY secret in Worker Settings -> Variables and Secrets.' },
          500
        );
      }

      const base = 'https://shinyboard.net/api/v1/manage/teams/IM';
      const ttl = 60;

      async function fetchSb(endpoint) {
        const res = await fetch(`${base}/${endpoint}`, {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: 'application/json'
          }
        });
        if (!res.ok) {
          const body = await res.text().catch(() => '');
          throw new Error(`ShinyBoard ${endpoint} failed (${res.status}): ${body}`);
        }
        return res.json();
      }

      async function fetchAllPages(endpoint, perPage = 200) {
        let page = 1;
        let all = [];
        while (page <= 25) {
          const json = await fetchSb(`${endpoint}?page=${page}&per_page=${perPage}`);
          const batch = Array.isArray(json?.data)
            ? json.data
            : Array.isArray(json)
              ? json
              : [];
          all = all.concat(batch);
          const lastPage = Number(json?.meta?.last_page ?? json?.last_page ?? 1);
          if (!batch.length || page >= lastPage) break;
          page += 1;
        }
        return all;
      }

      async function cached(key, fn) {
        if (env.WINTER_KV) {
          const hit = await env.WINTER_KV.get(key, { type: 'json' });
          if (hit) return hit;
        }
        const val = await fn();
        if (env.WINTER_KV) {
          await env.WINTER_KV.put(key, JSON.stringify(val), { expirationTtl: ttl });
        }
        return val;
      }

      try {
        if (url.pathname === '/api/shinyboard/summary') {
          const data = await cached('SB_SUMMARY_IM', () => fetchSb('summary'));
          return Response.json(data, { headers: { 'Cache-Control': `public, max-age=${ttl}` } });
        }

        if (url.pathname === '/api/shinyboard/shinies') {
          const shinies = await cached('SB_SHINIES_IM', () => fetchAllPages('shinies', 200));
          return Response.json({ shinies, count: shinies.length }, {
            headers: { 'Cache-Control': `public, max-age=${ttl}` }
          });
        }

        if (url.pathname === '/api/shinyboard/members') {
          const members = await cached('SB_MEMBERS_IM', () => fetchAllPages('members', 200));
          return Response.json({ members, count: members.length }, {
            headers: { 'Cache-Control': `public, max-age=${ttl}` }
          });
        }

        if (url.pathname === '/api/shinyboard/sync') {
          const data = await cached('SB_SYNC_IM', async () => {
            const [summary, members, shinies] = await Promise.all([
              fetchSb('summary').catch(() => null),
              fetchAllPages('members', 200),
              fetchAllPages('shinies', 200)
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

        return Response.json({ error: 'Unknown ShinyBoard route.' }, 404);
      } catch (err) {
        return Response.json({ error: err.message || 'ShinyBoard proxy error.' }, { status: 502 });
      }
    }

    // 3. Static assets fallback
    return env.ASSETS.fetch(request);
  }
};
