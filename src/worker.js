export default {
  async fetch(request, env) {
    const url = new URL(request.url);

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
