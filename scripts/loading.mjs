// The loading page. While a launcher starts a service, it serves a small page on this machine that
// shows progress and moves on to the project's page the moment the service is ready. The browser
// window opens at once, in its place, and the same window becomes the app.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const escapeHtml = text => String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

export function loadingHtml(name, hasIcon) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Starting ${escapeHtml(name)}</title>
<style>
:root { color-scheme: light dark; --ink: #0f172a; --muted: #64748b; --bg: #f8fafc; --ring: #2563eb; --bad: #b91c1c; }
@media (prefers-color-scheme: dark) { :root { --ink: #e2e8f0; --muted: #94a3b8; --bg: #0b1120; --ring: #60a5fa; --bad: #f87171; } }
* { box-sizing: border-box; } html, body { height: 100%; margin: 0; }
body { display: grid; place-items: center; background: var(--bg); color: var(--ink); font: 15px/1.5 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif; }
main { text-align: center; padding: 32px; max-width: 520px; }
.mark { position: relative; width: 112px; height: 112px; margin: 0 auto 24px; }
.mark img, .mark .letter { position: absolute; inset: 16px; width: 80px; height: 80px; border-radius: 18px; }
.mark .letter { display: grid; place-items: center; background: var(--ring); color: white; font-size: 36px; font-weight: 600; }
.ring { position: absolute; inset: 0; border-radius: 50%; border: 3px solid color-mix(in srgb, var(--ring) 18%, transparent); border-top-color: var(--ring); animation: spin 0.9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .ring { animation-duration: 3s; } }
h1 { font-size: 22px; font-weight: 600; margin: 0 0 6px; letter-spacing: -0.01em; }
p { margin: 0; color: var(--muted); }
.failed .ring { animation: none; border-color: var(--bad); }
.failed #status { color: var(--bad); }
</style></head>
<body><main id="main">
<div class="mark"><div class="ring"></div>${hasIcon ? '<img src="/icon.png" alt="">' : `<div class="letter">${escapeHtml(name.trim()[0]?.toUpperCase() ?? '?')}</div>`}</div>
<h1>Starting ${escapeHtml(name)}</h1>
<p id="status" role="status" aria-live="polite">Waiting for the service to answer…</p>
</main>
<script src="/loading.js"></script>
</body></html>`;
}

const SCRIPT = `const started = Date.now(), status = document.getElementById('status');
async function poll() {
  try {
    const state = await (await fetch('/status', { cache: 'no-store' })).json();
    if (state.state === 'ready') { status.textContent = 'Ready. Opening…'; location.replace(state.target); return; }
    if (state.state === 'failed') { document.getElementById('main').className = 'failed'; document.querySelector('h1').textContent = 'Could not start'; status.textContent = state.message; return; }
    const seconds = Math.round((Date.now() - started) / 1000);
    status.textContent = seconds < 3 ? 'Waiting for the service to answer…' : 'Still starting, ' + seconds + ' seconds so far…';
  } catch { status.textContent = 'The launcher has finished. You can close this tab.'; return; }
  setTimeout(poll, 300);
}
poll();`;

// Resolves with { url, ready(target), fail(message), close() }. The server listens on 127.0.0.1 only,
// answers only requests addressed to it by that name, and offers nothing but the page and its state.
export function startLoadingPage(app) {
  const icon = path.join(path.dirname(app.icon), 'icon.png');
  const hasIcon = fs.existsSync(icon);
  let state = { state: 'starting' }, port, closing = null, delivered;
  const seen = new Promise(resolve => { delivered = resolve; });
  const server = http.createServer((request, response) => {
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'" };
    if (request.headers.host !== `127.0.0.1:${port}` || request.method !== 'GET') { response.writeHead(403, headers); return response.end(); }
    if (request.url === '/') { response.writeHead(200, { ...headers, 'Content-Type': 'text/html; charset=utf-8' }); return response.end(loadingHtml(app.name, hasIcon)); }
    if (request.url === '/loading.js') { response.writeHead(200, { ...headers, 'Content-Type': 'text/javascript; charset=utf-8' }); return response.end(SCRIPT); }
    if (request.url === '/status') { response.writeHead(200, { ...headers, 'Content-Type': 'application/json' }); response.end(JSON.stringify(state)); if (state.state !== 'starting') delivered(); return; }
    if (request.url === '/icon.png' && hasIcon) { response.writeHead(200, { ...headers, 'Content-Type': 'image/png' }); return fs.createReadStream(icon).pipe(response); }
    response.writeHead(404, headers); response.end();
  });
  // The page keeps polling for a few seconds after the outcome, then the server goes away with the launcher.
  const finish = (next, linger) => { state = next; clearTimeout(closing); closing = setTimeout(() => server.close(), linger); closing.unref?.(); };
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      server.unref();
      resolve({
        url: `http://127.0.0.1:${port}/`,
        ready: target => finish({ state: 'ready', target }, 4000),
        fail: message => finish({ state: 'failed', message: String(message).slice(0, 300) }, 15000),
        close: () => server.close(),
        // Waits until the page has collected the outcome, or a few seconds, so the launcher does not exit first.
        settle: (limit = 5000) => Promise.race([seen, new Promise(done => setTimeout(done, limit))]).then(() => new Promise(done => setTimeout(done, 150))),
      });
    });
  });
}
