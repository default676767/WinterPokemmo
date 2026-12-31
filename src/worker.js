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
      if (!provided) return false;

      // Preferred: JSON map in Worker Secret ADMIN_TOKENS
      // Example: {"Anuj":"tw_anuj_xxx","Woken":"tw_woken_yyy","Jayden":"tw_jayden_zzz"}
      if (env.ADMIN_TOKENS) {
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
        if (provided && provided === String(env.ADMIN_SECRET).trim()) {
          return true;
        }
      }

      // If no secret is configured or token didn't match, deny admin access by default
      return false;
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
  <link rel="icon" type="image/png" href="logo.png" />
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@500;600;700&family=Cormorant+Garamond:ital,wght@0,500;0,600;0,700;1,500&family=Fraunces:ital,opsz,wght@0,9..144,500;0,9..144,600&family=IM+Fell+Double+Pica:ital@0;1&family=JetBrains+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@400;500;600&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="styles.css" />
  <style>
    :root {
      --bg: #0b1118;
      --surface: rgba(34, 54, 78, 0.78);
      --surface-hi: rgba(48, 76, 108, 0.88);
      --ink: #eef6ff;
      --muted: #6b859e;
      --ease: cubic-bezier(0.22, 1, 0.36, 1);
      --font-small: 'Lower_case', 'JetBrains Mono', 'Plus Jakarta Sans', sans-serif;
    }

    *, *::before, *::after {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }

    html, body {
      min-height: 100vh;
      width: 100%;
      overflow: hidden;
      background-color: var(--bg);
      color: var(--ink);
      font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
    }

    body {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      position: relative;
      background:
        radial-gradient(ellipse 72% 54% at 50% 42%, rgba(30, 56, 86, 0.42) 0%, rgba(11, 20, 31, 0.88) 62%, #070d14 100%);
    }

    #snow {
      position: fixed;
      inset: 0;
      display: block;
      width: 100%;
      height: 100%;
      pointer-events: none;
      z-index: 1;
      will-change: transform;
      transform: translateZ(0);
    }

    .gate-wrap {
      position: relative;
      z-index: 10;
      width: min(92vw, 410px);
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      animation: gateEnter 0.55s var(--ease) both;
    }

    @keyframes gateEnter {
      0% { opacity: 0; transform: translateY(14px) scale(0.98); filter: blur(4px); }
      100% { opacity: 1; transform: translateY(0) scale(1); filter: blur(0); }
    }

    .gate-flake {
      width: 34px;
      height: 34px;
      color: var(--ink);
      filter: drop-shadow(0 0 14px rgba(175, 228, 255, 0.72));
      margin-bottom: 14px;
      animation: flakeSpin 18s linear infinite;
    }

    @keyframes flakeSpin {
      to { transform: rotate(360deg); }
    }

    .gate-kicker {
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.68rem;
      letter-spacing: 0.28em;
      text-transform: uppercase;
      color: color-mix(in srgb, var(--ink) 62%, transparent);
      margin-bottom: 10px;
    }

    .gate-card {
      position: relative;
      width: 100%;
      padding: 36px 32px 30px;
      border-radius: 6px;
      background: linear-gradient(180deg, color-mix(in srgb, var(--surface) 44%, transparent) 0%, color-mix(in srgb, var(--bg) 56%, transparent) 100%);
      border: 1px solid color-mix(in srgb, var(--ink) 11%, transparent);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.44), inset 0 1px 0 color-mix(in srgb, var(--ink) 14%, transparent);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      text-align: center;
    }

    .bounty-corner {
      position: absolute;
      width: 13px;
      height: 13px;
      border-color: color-mix(in srgb, var(--ink) 28%, rgba(139, 224, 255, 0.48));
      pointer-events: none;
    }
    .bounty-corner.tl { top: 10px; left: 10px; border-top: 1px solid; border-left: 1px solid; }
    .bounty-corner.tr { top: 10px; right: 10px; border-top: 1px solid; border-right: 1px solid; }
    .bounty-corner.bl { bottom: 10px; left: 10px; border-bottom: 1px solid; border-left: 1px solid; }
    .bounty-corner.br { bottom: 10px; right: 10px; border-bottom: 1px solid; border-right: 1px solid; }

    h1 {
      font-family: 'ShinyShowcaseTitle', 'Fraunces', 'Cormorant Garamond', Georgia, serif;
      font-size: clamp(2rem, 4.5vw, 2.55rem);
      font-weight: 400;
      letter-spacing: 0.03em;
      line-height: 1.06;
      color: var(--ink);
      text-shadow: 0 0 18px rgba(184, 242, 255, 0.36), 0 4px 20px rgba(139, 224, 255, 0.14);
      margin: 0;
    }

    .gate-line {
      height: 1px;
      width: 68%;
      margin: 12px auto 14px;
      background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--ink) 38%, rgba(139, 224, 255, 0.45)) 50%, transparent);
    }

    .gate-sub {
      font-family: 'IM Fell Double Pica', Georgia, serif;
      font-style: italic;
      font-size: 0.96rem;
      letter-spacing: 0.02em;
      color: var(--muted);
      margin-bottom: 22px;
    }

    input {
      width: 100%;
      box-sizing: border-box;
      padding: 11px 14px;
      border-radius: 4px;
      border: 1px solid color-mix(in srgb, var(--ink) 16%, transparent);
      background: color-mix(in srgb, var(--bg) 72%, rgba(0, 0, 0, 0.35));
      color: var(--ink);
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.84rem;
      letter-spacing: 0.06em;
      text-align: center;
      margin-bottom: 14px;
      outline: none;
      transition: border-color 0.25s var(--ease), box-shadow 0.25s var(--ease), background-color 0.25s var(--ease);
    }

    input::placeholder {
      color: var(--muted);
      letter-spacing: 0.04em;
    }

    input:focus {
      border-color: rgba(184, 242, 255, 0.58);
      box-shadow: 0 0 18px rgba(139, 224, 255, 0.16);
      background: color-mix(in srgb, var(--bg) 88%, rgba(0, 0, 0, 0.45));
    }

    button {
      width: 100%;
      padding: 11px 18px;
      border-radius: 4px;
      border: 1px solid color-mix(in srgb, var(--ink) 18%, rgba(139, 224, 255, 0.36));
      background: color-mix(in srgb, var(--surface) 78%, transparent);
      color: var(--ink);
      font-family: var(--font-small);
      font-size: 0.72rem;
      font-weight: 500;
      letter-spacing: 0.18em;
      text-transform: uppercase;
      cursor: pointer;
      transition: background-color 0.25s var(--ease), border-color 0.25s var(--ease), box-shadow 0.25s var(--ease), transform 0.2s var(--ease);
    }

    button:hover {
      background: var(--surface-hi);
      border-color: rgba(184, 242, 255, 0.65);
      box-shadow: 0 0 18px rgba(139, 224, 255, 0.24);
      transform: translateY(-1px);
    }

    button:active {
      transform: translateY(0);
    }

    .err {
      font-family: 'JetBrains Mono', monospace;
      color: #fca5a5;
      font-size: 0.74rem;
      letter-spacing: 0.04em;
      margin-top: 12px;
      min-height: 18px;
      text-shadow: 0 0 10px rgba(252, 165, 165, 0.35);
    }

    .gate-back {
      margin-top: 18px;
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.65rem;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--muted);
      text-decoration: none;
      opacity: 0.72;
      transition: opacity 0.25s ease, color 0.25s ease;
    }

    .gate-back:hover {
      opacity: 1;
      color: var(--ink);
    }

    @media (prefers-reduced-motion: reduce) {
      .gate-flake, .gate-wrap { animation: none !important; }
      #snow { display: none; }
    }
  </style>
</head>
<body data-theme="frost">
  <svg xmlns="http://www.w3.org/2000/svg" style="display:none" aria-hidden="true">
    <symbol id="snowflake-icon" viewBox="0 0 24 24">
      <g fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">
        <line x1="12" y1="2" x2="12" y2="22" />
        <line x1="3.34" y1="7" x2="20.66" y2="17" />
        <line x1="3.34" y1="17" x2="20.66" y2="7" />
        <polyline points="9.2 4.8 12 7.6 14.8 4.8" />
        <polyline points="9.2 19.2 12 16.4 14.8 19.2" />
        <polyline points="4.4 9.7 8.2 10.7 7.2 6.9" />
        <polyline points="16.8 17.1 15.8 13.3 19.6 14.3" />
        <polyline points="7.2 17.1 8.2 13.3 4.4 14.3" />
        <polyline points="19.6 9.7 15.8 10.7 16.8 6.9" />
      </g>
    </symbol>
  </svg>
  <canvas id="snow" aria-hidden="true"></canvas>

  <main class="gate-wrap">
    <svg class="gate-flake" aria-hidden="true"><use href="#snowflake-icon"/></svg>
    <p class="gate-kicker">[IM] &middot; Team Winter</p>
    <div class="gate-card">
      <span class="bounty-corner tl" aria-hidden="true"></span>
      <span class="bounty-corner tr" aria-hidden="true"></span>
      <span class="bounty-corner bl" aria-hidden="true"></span>
      <span class="bounty-corner br" aria-hidden="true"></span>
      <h1>Winter Admin</h1>
      <div class="gate-line" aria-hidden="true"></div>
      <p class="gate-sub">Authorized officers only</p>
      <input id="tok" type="password" placeholder="Enter your admin token" autocomplete="off" />
      <button id="go">Unlock</button>
      <div class="err" id="err"></div>
    </div>
    <a href="/" class="gate-back">&larr; Return to Team Winter</a>
  </main>

  <script>
    (() => {
      const SNOW_GLOW_BLUR = 20;
      const SNOW_GLOW_COLOR = 'rgba(210, 240, 255, 0.9)';
      const SNOW_FALL_MIN = 0.4;
      const SNOW_FALL_RANGE = 0.7;
      const SNOW_DRIFT_SPEED = 0.01;
      const SNOW_COUNT = 130;
      const canvas = document.getElementById('snow');
      const ctx = canvas.getContext('2d', { alpha: true });
      let viewW = 0, viewH = 0, flakes = [], running = true, rafId = 0;
      const SPRITE_PAD = SNOW_GLOW_BLUR + 4;
      const SIZE_BUCKETS = 12;
      const R_MIN = 1, R_MAX = 4.5;
      const sprites = [];
      for (let i = 0; i < SIZE_BUCKETS; i++) {
        const t = i / (SIZE_BUCKETS - 1);
        const r = R_MIN + t * (R_MAX - R_MIN);
        const dim = Math.ceil((r + SPRITE_PAD) * 2);
        const off = document.createElement('canvas');
        off.width = dim;
        off.height = dim;
        const octx = off.getContext('2d');
        const cx = dim * 0.5;
        octx.fillStyle = '#fff';
        octx.shadowBlur = SNOW_GLOW_BLUR;
        octx.shadowColor = SNOW_GLOW_COLOR;
        octx.beginPath();
        octx.arc(cx, cx, r, 0, Math.PI * 2);
        octx.fill();
        sprites.push({ canvas: off, half: cx });
      }
      function resize() {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        viewW = window.innerWidth;
        viewH = window.innerHeight;
        canvas.width = Math.round(viewW * dpr);
        canvas.height = Math.round(viewH * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      function init() {
        resize();
        flakes = Array.from({ length: SNOW_COUNT }, () => ({
          x: Math.random() * viewW,
          y: Math.random() * viewH,
          vy: SNOW_FALL_MIN + Math.random() * SNOW_FALL_RANGE,
          drift: Math.random() * Math.PI * 2,
          alpha: 0.25 + Math.random() * 0.75,
          sprite: sprites[Math.floor(Math.random() * SIZE_BUCKETS)]
        }));
      }
      function tick() {
        if (!running) { rafId = 0; return; }
        ctx.clearRect(0, 0, viewW, viewH);
        for (let i = 0; i < flakes.length; i++) {
          const f = flakes[i];
          f.y += f.vy;
          f.drift += SNOW_DRIFT_SPEED;
          f.x += Math.sin(f.drift) * 0.5;
          if (f.y > viewH + 10) {
            f.y = -10;
            f.x = Math.random() * viewW;
          }
          ctx.globalAlpha = f.alpha;
          const sp = f.sprite;
          ctx.drawImage(sp.canvas, f.x - sp.half, f.y - sp.half);
        }
        ctx.globalAlpha = 1;
        rafId = requestAnimationFrame(tick);
      }
      let resizeTimer = 0;
      window.addEventListener('resize', () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(resize, 100);
      }, { passive: true });
      document.addEventListener('visibilitychange', () => {
        running = !document.hidden;
        if (running && !rafId) rafId = requestAnimationFrame(tick);
      });
      init();
      rafId = requestAnimationFrame(tick);
    })();
  </script>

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
