export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Helper: validate per-admin Bearer token (or fallback legacy X-Admin-Key / ADMIN_SECRET)
    function isAuthorizedAdmin(req) {
      const authHeader = req.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : '';
      const legacyKey = (req.headers.get('X-Admin-Key') || '').trim();
      const provided = bearerToken || legacyKey;

      let hasConfiguredAuth = false;

      // Preferred: JSON map in Worker Secret ADMIN_TOKENS
      // Example: {"Anuj":"tw_anuj_xxx","Woken":"tw_woken_yyy","Jayden":"tw_jayden_zzz"}
      if (env.ADMIN_TOKENS) {
        hasConfiguredAuth = true;
        try {
          const validTokens = JSON.parse(env.ADMIN_TOKENS);
          if (validTokens && typeof validTokens === 'object') {
            for (const token of Object.values(validTokens)) {
              if (token && String(token).trim() === provided) {
                return true;
              }
            }
          }
        } catch (_) {
          // Malformed ADMIN_TOKENS JSON
        }
      }

      // Optional backwards compatibility with single ADMIN_SECRET
      if (env.ADMIN_SECRET) {
        hasConfiguredAuth = true;
        if (provided && provided === String(env.ADMIN_SECRET).trim()) {
          return true;
        }
      }

      // If no secret is configured at all, deny admin access by default for safety
      return hasConfiguredAuth ? false : false;
    }

    // 1. Protect /admin.html (and any /admin* path) at the edge
    const isAdminPage = url.pathname === '/admin.html' || url.pathname === '/admin' || url.pathname.startsWith('/admin/');
    if (isAdminPage) {
      if (!isAuthorizedAdmin(request)) {
        return new Response(ADMIN_LOGIN_HTML, {
          status: 401,
          headers: {
            'Content-Type': 'text/html; charset=UTF-8',
            'Cache-Control': 'no-store'
          }
        });
      }
      // Serve admin.html from static assets once authorized
      const assetRes = await env.ASSETS.fetch(request);
      const headers = new Headers(assetRes.headers);
      headers.set('Cache-Control', 'no-store');
      return new Response(assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers
      });
    }

    // 2. Existing website data API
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
        if (!isAuthorizedAdmin(request)) {
          return Response.json({ error: 'Unauthorized' }, {
            status: 401,
            headers: { 'Cache-Control': 'no-store' }
          });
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

    // 3. ShinyBoard proxy: the API token is read only from a Worker secret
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
          if (!isAuthorizedAdmin(request)) {
            return Response.json({ error: 'Unauthorized' }, {
              status: 401,
              headers: { 'Cache-Control': 'no-store' }
            });
          }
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

    // Static assets fallback
    return env.ASSETS.fetch(request);
  }
};

const ADMIN_LOGIN_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Winter — Admin Gate</title>
  <style>
    body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center;
      background:#0b1118; color:#f4f9ff; font-family:system-ui,-apple-system,sans-serif; }
    .card { width:min(90vw,360px); padding:28px; border-radius:16px;
      background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.12);
      text-align:center; }
    h1 { font-size:1.1rem; letter-spacing:0.14em; text-transform:uppercase; margin:0 0 18px; }
    input { width:100%; box-sizing:border-box; padding:10px 12px; border-radius:10px;
      border:1px solid rgba(255,255,255,0.18); background:rgba(0,0,0,0.35);
      color:#fff; font-size:0.9rem; margin-bottom:14px; outline:none; }
    button { width:100%; padding:10px; border-radius:999px; border:1px solid rgba(139,224,255,0.5);
      background:rgba(92,200,255,0.14); color:#bceaff; font-weight:600;
      letter-spacing:0.12em; text-transform:uppercase; cursor:pointer; }
    .err { color:#fca5a5; font-size:0.8rem; margin-top:10px; min-height:18px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Winter Admin</h1>
    <input id="tok" type="password" placeholder="Enter your admin token" autocomplete="off" />
    <button id="go">Unlock</button>
    <div class="err" id="err"></div>
  </div>
  <script>
    const go = async () => {
      const token = document.getElementById('tok').value.trim();
      if (!token) return;
      const res = await fetch('/admin.html', {
        headers: { Authorization: 'Bearer ' + token },
        cache: 'no-store'
      });
      if (!res.ok) {
        document.getElementById('err').textContent = 'Invalid or revoked token';
        return;
      }
      sessionStorage.setItem('WINTER_ADMIN_TOKEN', token);
      document.open();
      document.write(await res.text());
      document.close();
    };
    document.getElementById('go').addEventListener('click', go);
    document.getElementById('tok').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  </script>
</body>
</html>`;
