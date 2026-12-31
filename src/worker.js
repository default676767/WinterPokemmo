export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    // ---------------------------------------------------------
    // 1. Protect Admin routes & sensitive API endpoints
    // ---------------------------------------------------------
    const isProtected =
      path === "/admin" ||
      path === "/admin.html" ||
      path.startsWith("/admin/") ||
      (path.startsWith("/api/") && request.method !== "GET");

    if (isProtected) {
      const authHeader = request.headers.get("Authorization") || "";
      const expectedUser = env.ADMIN_USER || "admin";
      const expectedPass = env.ADMIN_PASS || "";

      let authorized = false;

      if (authHeader.startsWith("Basic ") && expectedPass) {
        try {
          const decoded = atob(authHeader.slice(6));
          const colonIdx = decoded.indexOf(":");
          if (colonIdx !== -1) {
            const user = decoded.slice(0, colonIdx);
            const pass = decoded.slice(colonIdx + 1);
            if (user === expectedUser && pass === expectedPass) {
              authorized = true;
            }
          }
        } catch {
          authorized = false;
        }
      }

      if (!authorized) {
        return new Response(getLoginPageHtml(), {
          status: 401,
          headers: {
            "WWW-Authenticate": 'Basic realm="Team Winter Admin", charset="UTF-8"',
            "Content-Type": "text/html; charset=UTF-8",
            "Cache-Control": "no-store, no-cache, must-revalidate",
          },
        });
      }
    }

    // ---------------------------------------------------------
    // 2. API Endpoints (if KV / Assets are attached)
    // ---------------------------------------------------------
    if (path === "/api/data" && request.method === "GET") {
      try {
        if (env.WINTER_KV) {
          const data = await env.WINTER_KV.get("winter_data");
          if (data) {
            return new Response(data, {
              headers: {
                "Content-Type": "application/json; charset=UTF-8",
                "Cache-Control": "no-store",
              },
            });
          }
        }
      } catch {}
    }

    if (path === "/api/data" && (request.method === "POST" || request.method === "PUT")) {
      try {
        if (env.WINTER_KV) {
          const body = await request.text();
          JSON.parse(body); // validate JSON
          await env.WINTER_KV.put("winter_data", body);
          return new Response(JSON.stringify({ ok: true }), {
            headers: { "Content-Type": "application/json; charset=UTF-8" },
          });
        }
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err.message }), {
          status: 400,
          headers: { "Content-Type": "application/json; charset=UTF-8" },
        });
      }
    }

    // ---------------------------------------------------------
    // 3. Pass through to static assets (index.html, admin.html, etc.)
    // ---------------------------------------------------------
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("Not Found", { status: 404 });
  },
};

function getLoginPageHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Team Winter — Admin Access</title>
<link rel="icon" type="image/png" href="logo.png" />
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Cinzel:wght@500;600;700&family=Cormorant+Garamond:ital,wght@0,500;0,600;0,700;1,500&family=Fraunces:ital,opsz,wght@0,9..144,500;0,9..144,600;1,9..144,500;1,9..144,600&family=IM+Fell+Double+Pica:ital@0;1&family=JetBrains+Mono:wght@400;500&family=Michroma&family=Monsieur+La+Doulaise&family=Plus+Jakarta+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<style>
  @font-face {
    font-family: "NewYorkLocal";
    src: url("./font/NewYork.woff2") format("woff2"), url("./font/NewYork.otf") format("opentype"), url("newyork.woff2") format("woff2");
    font-weight: 400;
    font-style: normal;
    font-display: swap;
  }
  @font-face {
    font-family: "SackersGothicLocal";
    src: url("./font/SackersGothicLocal.otf") format("opentype"), url("font/SackersGothicLocal.otf") format("opentype"), url("./font/SackersGothic.woff2") format("woff2"), url("./font/SackersGothic.otf") format("opentype"), url("./font/SackersGothic.ttf") format("truetype");
    font-weight: 100 900;
    font-style: normal;
    font-display: swap;
  }

  :root {
    --bg: #070d14;
    --ink: #f4f9ff;
    --muted: rgba(214, 238, 255, 0.56);
    --line: rgba(214, 240, 255, 0.16);
    --surface: rgba(244, 249, 255, 0.045);
    --glow-rgb: 175, 228, 255;
    --bg-grad: radial-gradient(ellipse at 50% 0%, #101e2e 0%, #070d14 62%, #04070b 100%);
  }

  body[data-theme="peach-lofi"] {
    --bg: #fdf3ec;
    --ink: #3c261c;
    --muted: #6f4e40;
    --line: rgba(60, 38, 28, 0.18);
    --surface: rgba(255, 250, 245, 0.72);
    --glow-rgb: 107, 71, 56;
    --bg-grad: radial-gradient(ellipse at 20% 20%, #ffe6d5 0%, #fdf3ec 55%, #f9e1d9 100%);
  }

  body[data-theme="matcha-cream"] {
    --bg: #f2f7ef;
    --ink: #1e2f1d;
    --muted: #4b6148;
    --line: rgba(30, 47, 29, 0.18);
    --surface: rgba(246, 251, 244, 0.72);
    --glow-rgb: 61, 87, 58;
    --bg-grad: radial-gradient(ellipse at 80% 15%, #e3f2df 0%, #f2f7ef 55%, #e8f0e2 100%);
  }

  body[data-theme="lavender-milk"] {
    --bg: #f5f0fb;
    --ink: #2a1e3c;
    --muted: #5a4876;
    --line: rgba(42, 30, 60, 0.18);
    --surface: rgba(250, 246, 255, 0.72);
    --glow-rgb: 77, 58, 104;
    --bg-grad: radial-gradient(ellipse at 50% 10%, #efe6fc 0%, #f5f0fb 55%, #e8dff7 100%);
  }

  * {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }

  html, body {
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--bg);
    color: var(--ink);
    font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
    -webkit-font-smoothing: antialiased;
  }

  .bg-layer {
    position: fixed;
    inset: 0;
    background-image: var(--bg-grad);
    z-index: 0;
    transition: background-image 0.5s ease;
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

  .login-stage {
    position: relative;
    z-index: 2;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 24px;
    text-align: center;
  }

  .tw-bg-im {
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -44%);
    font-family: "Monsieur La Doulaise", cursive;
    font-weight: 400;
    font-size: clamp(14rem, 34vw, 30rem);
    line-height: 0.8;
    color: color-mix(in srgb, var(--ink) 4.5%, transparent);
    pointer-events: none;
    user-select: none;
    z-index: 1;
    white-space: nowrap;
  }

  .login-card {
    position: relative;
    z-index: 3;
    width: min(100%, 460px);
    padding: 44px 36px 38px;
    border-radius: 18px;
    background: color-mix(in srgb, var(--ink) 4.5%, transparent);
    border: 1px solid color-mix(in srgb, var(--ink) 12%, transparent);
    backdrop-filter: blur(18px) saturate(1.15);
    -webkit-backdrop-filter: blur(18px) saturate(1.15);
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.35);
    display: flex;
    flex-direction: column;
    align-items: center;
    animation: twCardEnter 0.65s cubic-bezier(0.22, 1, 0.36, 1) both;
  }

  body[data-theme="peach-lofi"] .login-card,
  body[data-theme="matcha-cream"] .login-card,
  body[data-theme="lavender-milk"] .login-card {
    background: var(--surface);
    border-color: var(--line);
    box-shadow: 0 18px 48px color-mix(in srgb, var(--ink) 12%, transparent);
  }

  @keyframes twCardEnter {
    from { opacity: 0; transform: translateY(16px) scale(0.97); filter: blur(4px); }
    to { opacity: 1; transform: translateY(0) scale(1); filter: blur(0); }
  }

  .login-flake {
    width: 38px;
    height: 38px;
    color: var(--ink);
    filter: drop-shadow(0 0 14px rgba(var(--glow-rgb), 0.7));
    margin-bottom: 16px;
    animation: flakeSpin 18s linear infinite;
  }

  body[data-theme="peach-lofi"] .login-flake,
  body[data-theme="matcha-cream"] .login-flake,
  body[data-theme="lavender-milk"] .login-flake {
    filter: none;
  }

  @keyframes flakeSpin {
    to { transform: rotate(360deg); }
  }

  .login-kicker {
    font-family: "JetBrains Mono", monospace;
    font-size: 0.68rem;
    letter-spacing: 0.28em;
    text-transform: uppercase;
    color: var(--muted);
    margin-bottom: 10px;
  }

  .login-heading {
    margin: 0;
    font-family: "NewYorkLocal", "Fraunces", "Cormorant Garamond", Georgia, serif;
    font-weight: 400;
    font-size: clamp(2.1rem, 5vw, 2.85rem);
    line-height: 1.05;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--ink);
    text-shadow: 0 0 22px rgba(var(--glow-rgb), 0.42), 0 0 48px rgba(var(--glow-rgb), 0.18);
  }

  body[data-theme="peach-lofi"] .login-heading,
  body[data-theme="matcha-cream"] .login-heading,
  body[data-theme="lavender-milk"] .login-heading {
    text-shadow: none;
  }

  .login-divider {
    width: min(220px, 68%);
    height: 1px;
    margin: 18px auto 16px;
    background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--ink) 48%, transparent), transparent);
  }

  .login-sub {
    font-family: "IM Fell Double Pica", Georgia, serif;
    font-style: italic;
    font-size: 1.06rem;
    line-height: 1.65;
    color: color-mix(in srgb, var(--ink) 78%, transparent);
    margin-bottom: 24px;
    max-width: 34ch;
  }

  .login-form {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .login-field {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
    width: 100%;
  }

  .login-label {
    font-family: "SackersGothicLocal", "Plus Jakarta Sans", sans-serif;
    font-size: 0.64rem;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: var(--muted);
    padding-left: 2px;
  }

  .login-input {
    width: 100%;
    padding: 12px 14px;
    border-radius: 10px;
    border: 1px solid color-mix(in srgb, var(--ink) 16%, transparent);
    background: color-mix(in srgb, var(--ink) 4.5%, transparent);
    color: var(--ink);
    font-family: "JetBrains Mono", monospace;
    font-size: 0.88rem;
    letter-spacing: 0.04em;
    outline: none;
    transition: border-color 0.25s ease, box-shadow 0.25s ease, background-color 0.25s ease;
  }

  .login-input::placeholder {
    color: color-mix(in srgb, var(--ink) 32%, transparent);
  }

  .login-input:focus {
    border-color: color-mix(in srgb, var(--ink) 48%, transparent);
    background: color-mix(in srgb, var(--ink) 7%, transparent);
    box-shadow: 0 0 16px rgba(var(--glow-rgb), 0.18);
  }

  .login-btn {
    position: relative;
    overflow: hidden;
    margin-top: 8px;
    width: 100%;
    padding: 13px 22px;
    border-radius: 10px;
    border: 1px solid color-mix(in srgb, var(--ink) 28%, transparent);
    background: color-mix(in srgb, var(--ink) 10%, transparent);
    color: var(--ink);
    font-family: "Cinzel", "Cormorant Garamond", Georgia, serif;
    font-weight: 600;
    font-size: 0.9rem;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    cursor: pointer;
    transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), background-color 0.24s ease, box-shadow 0.24s ease, border-color 0.24s ease;
  }

  .login-btn:hover,
  .login-btn:focus-visible {
    transform: translateY(-2px);
    background: color-mix(in srgb, var(--ink) 18%, transparent);
    border-color: color-mix(in srgb, var(--ink) 56%, transparent);
    box-shadow: 0 0 22px rgba(var(--glow-rgb), 0.28);
    outline: none;
  }

  .login-btn:active {
    transform: translateY(0) scale(0.99);
  }

  .login-status {
    min-height: 18px;
    margin-top: 10px;
    font-family: "JetBrains Mono", monospace;
    font-size: 0.68rem;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: #ff8e9b;
  }

  .login-footer {
    position: fixed;
    bottom: 20px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 3;
    display: flex;
    align-items: center;
    gap: 14px;
    font-family: "JetBrains Mono", monospace;
    font-size: 0.66rem;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: var(--muted);
    white-space: nowrap;
  }

  .login-footer a {
    color: var(--ink);
    text-decoration: none;
    opacity: 0.72;
    transition: opacity 0.2s ease;
  }

  .login-footer a:hover {
    opacity: 1;
  }

  .theme-pill {
    position: fixed;
    top: 20px;
    right: 22px;
    z-index: 4;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 6px 12px;
    border-radius: 999px;
    border: 1px solid color-mix(in srgb, var(--ink) 16%, transparent);
    background: color-mix(in srgb, var(--ink) 5%, transparent);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    color: var(--ink);
    font-family: "JetBrains Mono", monospace;
    font-size: 0.64rem;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    cursor: pointer;
    transition: border-color 0.2s ease, background-color 0.2s ease;
  }

  .theme-pill:hover {
    border-color: color-mix(in srgb, var(--ink) 38%, transparent);
    background: color-mix(in srgb, var(--ink) 10%, transparent);
  }

  .theme-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ink);
    opacity: 0.8;
  }

  .brand-home {
    position: fixed;
    top: 20px;
    left: 24px;
    z-index: 4;
    font-family: "Cormorant Garamond", Georgia, serif;
    font-size: 1.05rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    color: var(--ink);
    text-decoration: none;
    opacity: 0.85;
    transition: opacity 0.2s ease;
  }

  .brand-home:hover {
    opacity: 1;
  }
</style>
</head>
<body data-theme="dark">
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

  <div class="bg-layer"></div>
  <canvas id="snow"></canvas>
  <div class="tw-bg-im" aria-hidden="true">IM</div>

  <a href="/" class="brand-home">[Im] Winter</a>

  <button type="button" class="theme-pill" id="themeBtn" aria-label="Switch Theme">
    <span class="theme-dot"></span>
    <span id="themeName">Dark</span>
  </button>

  <main class="login-stage">
    <section class="login-card" aria-label="Admin Authentication">
      <svg class="login-flake" aria-hidden="true"><use href="#snowflake-icon"/></svg>
      <p class="login-kicker">[IM] &middot; Restricted</p>
      <h1 class="login-heading">Team Winter</h1>
      <div class="login-divider" aria-hidden="true"></div>
      <p class="login-sub">Authorized council access only. Enter your credentials to continue.</p>

      <form class="login-form" id="loginForm" autocomplete="off">
        <div class="login-field">
          <label class="login-label" for="loginUser">Username</label>
          <input class="login-input" id="loginUser" type="text" placeholder="admin" required autofocus />
        </div>
        <div class="login-field">
          <label class="login-label" for="loginPass">Password</label>
          <input class="login-input" id="loginPass" type="password" placeholder="••••••••" required />
        </div>
        <button type="submit" class="login-btn" id="loginSubmit">Enter Panel</button>
      </form>
      <p class="login-status" id="loginStatus" role="alert"></p>
    </section>
  </main>

  <footer class="login-footer">
    <a href="/">Return Home</a>
    <span>&middot;</span>
    <span>Team Winter [IM]</span>
  </footer>

  <script>
    // 1. Theme Sync (matches index.html themes)
    (() => {
      const THEMES = [
        { id: "dark", label: "Dark" },
        { id: "peach-lofi", label: "Peach Lofi" },
        { id: "matcha-cream", label: "Matcha Cream" },
        { id: "lavender-milk", label: "Lavender Milk" },
      ];
      let idx = 0;
      const saved = (() => {
        try { return localStorage.getItem("winter_theme") || ""; } catch { return ""; }
      })();
      const found = THEMES.findIndex((t) => t.id === saved);
      if (found >= 0) idx = found;

      const applyTheme = (i) => {
        idx = i % THEMES.length;
        const t = THEMES[idx];
        document.body.dataset.theme = t.id;
        const nameEl = document.getElementById("themeName");
        if (nameEl) nameEl.textContent = t.label;
        try { localStorage.setItem("winter_theme", t.id); } catch {}
      };
      applyTheme(idx);

      document.getElementById("themeBtn")?.addEventListener("click", () => applyTheme(idx + 1));
    })();

    // 2. Canvas Falling Snow (1-1 with index.html)
    (() => {
      const SNOW_GLOW_BLUR = 20;
      const SNOW_GLOW_COLOR = "rgba(210, 240, 255, 0.9)";
      const SNOW_FALL_MIN = 0.4;
      const SNOW_FALL_RANGE = 0.7;
      const SNOW_DRIFT_SPEED = 0.01;
      const SNOW_COUNT = 150;
      const canvas = document.getElementById("snow");
      const ctx = canvas.getContext("2d", { alpha: true });
      let viewW = 0, viewH = 0, flakes = [], running = true, rafId = 0;

      const SPRITE_PAD = SNOW_GLOW_BLUR + 4;
      const SIZE_BUCKETS = 12;
      const R_MIN = 1, R_MAX = 4.5;
      const sprites = [];

      for (let i = 0; i < SIZE_BUCKETS; i++) {
        const t = i / (SIZE_BUCKETS - 1);
        const r = R_MIN + t * (R_MAX - R_MIN);
        const dim = Math.ceil((r + SPRITE_PAD) * 2);
        const off = document.createElement("canvas");
        off.width = dim;
        off.height = dim;
        const octx = off.getContext("2d");
        const cx = dim * 0.5;
        octx.fillStyle = "#fff";
        octx.shadowBlur = SNOW_GLOW_BLUR;
        octx.shadowColor = SNOW_GLOW_COLOR;
        octx.beginPath();
        octx.arc(cx, cx, r, 0, Math.PI * 2);
        octx.fill();
        sprites.push({ canvas: off, half: cx, r });
      }

      const resize = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        viewW = window.innerWidth;
        viewH = window.innerHeight;
        canvas.width = Math.round(viewW * dpr);
        canvas.height = Math.round(viewH * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      };

      const init = () => {
        resize();
        flakes = Array.from({ length: SNOW_COUNT }, () => ({
          x: Math.random() * viewW,
          y: Math.random() * viewH,
          vy: SNOW_FALL_MIN + Math.random() * SNOW_FALL_RANGE,
          drift: Math.random() * Math.PI * 2,
          alpha: 0.25 + Math.random() * 0.75,
          sprite: sprites[Math.floor(Math.random() * SIZE_BUCKETS)],
        }));
      };

      const tick = () => {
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
      };

      let resizeTimer = 0;
      window.addEventListener("resize", () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(resize, 100);
      }, { passive: true });
      document.addEventListener("visibilitychange", () => {
        running = !document.hidden;
        if (running && !rafId) rafId = requestAnimationFrame(tick);
      });

      init();
      rafId = requestAnimationFrame(tick);
    })();

    // 3. Submit Basic Auth credentials seamlessly
    document.getElementById("loginForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const user = document.getElementById("loginUser").value.trim();
      const pass = document.getElementById("loginPass").value;
      const status = document.getElementById("loginStatus");
      const btn = document.getElementById("loginSubmit");
      status.textContent = "";
      btn.textContent = "Verifying...";
      btn.disabled = true;

      try {
        const token = btoa(user + ":" + pass);
        const res = await fetch(window.location.href, {
          headers: { Authorization: "Basic " + token },
          cache: "no-store",
        });
        if (res.ok) {
          const html = await res.text();
          document.open();
          document.write(html);
          document.close();
        } else {
          status.textContent = "Invalid credentials.";
          btn.textContent = "Enter Panel";
          btn.disabled = false;
        }
      } catch {
        status.textContent = "Connection error. Please try again.";
        btn.textContent = "Enter Panel";
        btn.disabled = false;
      }
    });
  </script>
</body>
</html>`;
}
