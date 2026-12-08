// The Mac Dock control panel: a local web page for everything the command line does.
// It listens on 127.0.0.1 only. Every request must carry the session cookie, which is set only by
// visiting the one-time address this command opens, and must be addressed to 127.0.0.1 by name, so
// other web pages and other machines cannot use it. Changes also need a same-origin request header.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readConfig, readDock, validateApplication, bundleId, serviceState, run, plistRead, HELPER_NAME } from './core.mjs';
import { detectProject, installedApplications } from './detect.mjs';
import { PRESETS, POSITIONS, CHROMIUM, browserProfiles, defaultBrowser, findApplication } from './workspace.mjs';
import { lucideCatalog, searchCatalog, lucideSvg, lucideShapes, lucideIconSvg, letterIconSvg, iconOptions, PALETTE, colorFor } from './icons.mjs';

const STATIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
const IDLE = 30 * 60 * 1000;
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };

const same = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cookieOf = request => (request.headers.cookie ?? '').split(/;\s*/).map(part => part.split('=')).find(([name]) => name === 'macdock')?.[1];

function readBody(request, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    request.on('data', chunk => { size += chunk.length; if (size > limit) { reject(new Error('Request too large')); request.destroy(); } else chunks.push(chunk); });
    request.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('Invalid JSON')); } });
    request.on('error', reject);
  });
}

// The state the page draws from. Each project carries its raw entry, so the page edits exactly what is saved.
export function uiState(root, options = {}) {
  const execute = options.run ?? run;
  const { config, applications, problems, settings } = readConfig(root);
  let dock = [];
  try { dock = (options.readDock ?? readDock)(execute)['persistent-apps'] ?? []; } catch {}
  const pinned = new Set(dock.map(tile => tile?.['tile-data']?.['bundle-identifier']));
  const owned = bundle => { try { return plistRead(path.join(bundle, 'Contents/Info.plist'), execute)?.CFBundleIdentifier; } catch { return null; } };
  const projects = config.applications.map(entry => {
    const app = applications.find(item => item.id === entry?.id);
    const problem = problems.find(item => item.id === entry?.id)?.error ?? null;
    const iconPng = app && path.join(path.dirname(app.icon), 'icon.png');
    let iconStyle = null;
    try { iconStyle = JSON.parse(fs.readFileSync(path.join(path.dirname(app.icon), 'manifest.json'), 'utf8')).generator ?? null; } catch {}
    return {
      entry, problem, checkout: app?.checkout ?? null,
      installed: app ? owned(path.join(settings.applicationsDir, app.name + '.app')) === bundleId(app) : false,
      pinned: app ? pinned.has(bundleId(app)) : false, hiddenByGroup: Boolean(app?.hiddenByGroup),
      hasIcon: Boolean(iconPng && fs.existsSync(iconPng)), iconStyle, color: iconStyle?.background ?? colorFor(entry?.id ?? ''),
    };
  });
  const groups = [...new Set(config.applications.map(app => app?.group).filter(Boolean))].sort();
  const helper = fs.existsSync(path.join(settings.applicationsDir, HELPER_NAME + '.app'));
  return {
    projects, groups, helper,
    settings: { resolvedRoots: settings.projectRoots, projectRoots: config.settings?.projectRoots ?? [], dockGroups: config.settings?.dockGroups ?? null, loadingPage: config.settings?.loadingPage !== false, applicationsDir: settings.applicationsDir },
    choices: { positions: POSITIONS, presets: Object.keys(PRESETS).concat('supabase:local'), palette: PALETTE, chromium: Object.keys(CHROMIUM), ...(options.applications ?? installedApplications()), defaultBrowser: defaultBrowser(execute) },
  };
}

export function serviceStates(root, options = {}) {
  const { applications } = readConfig(root);
  return Object.fromEntries(applications.filter(app => ['process', 'compose'].includes(app.launch.kind)).map(app => [app.id, app.enabled ? (options.serviceState ?? serviceState)(app, { run: options.run }) : 'stopped']));
}

// Routes. Each returns a value to send as JSON, or throws an error whose message the page shows.
const failures = new Map();
// The command line's functions arrive from dock.mjs, which starts this server, so the two modules
// never import each other.
function routes(root, options) {
  const { main, editProject, addProject, reorder, setSettings, renameProject } = options.cli;
  const project = id => { const entry = readConfig(root).config.applications.find(app => app?.id === id); if (!entry) throw new Error(`Unknown project: ${id}`); return entry; };
  const iconSvg = body => {
    const style = { background: body.background, foreground: body.foreground, scale: body.scale, stroke: body.stroke, gradient: body.gradient };
    for (const key of Object.keys(style)) if (style[key] === undefined || style[key] === null || style[key] === '') delete style[key];
    const resolved = iconOptions({ background: colorFor(body.id ?? ''), ...style });
    return body.lucide ? lucideSvg(root, body.lucide, { fetcher: options.fetch }).then(svg => lucideIconSvg(lucideShapes(svg), resolved)) : Promise.resolve(letterIconSvg(body.name ?? body.id ?? '?', resolved));
  };
  return {
    'GET /api/state': () => uiState(root, options),
    'GET /api/services': () => ({ states: serviceStates(root, options), failures: Object.fromEntries(failures) }),
    'POST /api/projects': async body => {
      if (!body?.entry || typeof body.entry !== 'object') throw new Error('Missing project');
      if (body.original) {
        if (body.original !== body.entry.id) throw new Error('A project id cannot change; remove the project and add it again');
        const before = project(body.original);
        validateApplication(structuredClone(body.entry), root, readConfig(root).settings);
        // The app is stored by name. A renamed project's old app is set aside now, and apply builds the new one.
        if (typeof body.entry.name === 'string' && before.name !== body.entry.name) renameProject(root, body.original, body.entry.name, options);
        const saved = editProject(root, body.original, entry => { for (const key of Object.keys(entry)) delete entry[key]; Object.assign(entry, body.entry); });
        return { saved };
      }
      return { saved: addProject(root, body.entry) };
    },
    'POST /api/projects/remove': body => main(['remove', '--project', String(body.id), ...(body.stop ? ['--stop'] : [])], { ...options, root }),
    'POST /api/order': body => { if (!Array.isArray(body.ids)) throw new Error('Missing order'); return { order: reorder(root, body.ids.map(String)) }; },
    'POST /api/spacer': body => editProject(root, String(body.id), entry => { if (!body.size) delete entry.spacerBefore; else entry.spacerBefore = body.size; }),
    'POST /api/settings': body => setSettings(root, settings => {
      if ('projectRoots' in body) settings.projectRoots = Array.isArray(body.projectRoots) && body.projectRoots.length ? body.projectRoots.map(String) : undefined;
      if ('dockGroups' in body) settings.dockGroups = Array.isArray(body.dockGroups) ? body.dockGroups.map(String) : undefined;
      if ('loadingPage' in body) settings.loadingPage = body.loadingPage === false ? false : undefined;
    }),
    'POST /api/apply': () => main(['apply'], { ...options, root }),
    'GET /api/doctor': () => main(['doctor'], { ...options, root }),
    'POST /api/run': body => {
      if (!['open', 'stop', 'restart', 'start'].includes(body.action)) throw new Error('Unknown action');
      const args = body.action === 'stop' ? ['stop', '--project', String(body.id)] : [body.action, String(body.id)];
      // A launch can take a while. The page follows it through the service states.
      failures.delete(String(body.id));
      const pending = Promise.resolve().then(() => main(args, { ...options, root }));
      pending.catch(error => failures.set(String(body.id), String(error.message).slice(0, 300)));
      return body.action === 'stop' ? pending : { started: true };
    },
    'GET /api/logs': query => main(['logs', ...(query.get('id') ? [query.get('id')] : []), '--lines', '200'], { ...options, root }),
    'GET /api/detect': query => {
      const { config } = readConfig(root);
      const taken = new Set(config.applications.map(app => app?.launch?.port).filter(Number.isInteger));
      return detectProject(String(query.get('path') ?? ''), { taken, inUse: options.inUse });
    },
    'POST /api/choose-folder': () => {
      // The native folder chooser. Cancelling returns no path.
      try { return { path: (options.run ?? run)('/usr/bin/osascript', ['-e', 'POSIX path of (choose folder with prompt "Choose a project folder")']).trim().replace(/\/$/, '') }; }
      catch { return { path: null }; }
    },
    'GET /api/icons': async query => { const catalog = await lucideCatalog(root, { fetcher: options.fetch }); return { version: catalog.version, icons: searchCatalog(catalog, query.get('q') ?? '', 96) }; },
    'GET /api/icons/glyph': async query => {
      const shapes = lucideShapes(await lucideSvg(root, String(query.get('name')), { fetcher: options.fetch }));
      return { raw: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${shapes.map(([tag, attributes]) => `<${tag} ${Object.entries(attributes).map(([key, value]) => `${key}="${value}"`).join(' ')}/>`).join('')}</svg>` };
    },
    'POST /api/icons/preview': async body => ({ svg: await iconSvg(body) }),
    'POST /api/icons/apply': body => main(['icon', '--project', String(body.id), ...(body.lucide ? ['--lucide', String(body.lucide)] : ['--letter']), ...['background', 'foreground', 'scale', 'stroke'].flatMap(key => body[key] !== undefined && body[key] !== '' ? [`--${key}`, String(body[key])] : []), ...(body.flat ? ['--flat'] : [])], { ...options, root }),
    'GET /api/profiles': query => ({ profiles: browserProfiles(String(query.get('browser'))), installed: Boolean(findApplication(String(query.get('browser')))) }),
    'POST /api/install-app': () => main(['ui', '--install'], { ...options, root }),
  };
}

// Serves the project's icon picture, when it has one, for the list and the Dock preview.
function iconPicture(root, id) {
  const { applications } = readConfig(root);
  const app = applications.find(item => item.id === id);
  const file = app && path.join(path.dirname(app.icon), 'icon.png');
  return file && fs.existsSync(file) ? file : null;
}

export function createUiServer(root, options = {}) {
  const token = options.token ?? randomBytes(24).toString('base64url');
  const table = routes(root, options);
  let port, lastSeen = Date.now();
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const send = (status, body, type = 'application/json') => { response.writeHead(status, { ...headers, 'Content-Type': type }); response.end(type === 'application/json' ? JSON.stringify(body) : body); };
    // Addressed by name to this server only: a page served from another name cannot reach it.
    if (request.headers.host !== `127.0.0.1:${port}`) return send(403, { error: 'Forbidden' });
    if (url.pathname === '/' && url.searchParams.has('t')) {
      if (!same(url.searchParams.get('t'), token)) return send(403, { error: 'This link has expired. Run macdock ui again.' });
      response.writeHead(303, { ...headers, Location: '/', 'Set-Cookie': `macdock=${token}; HttpOnly; SameSite=Strict; Path=/` });
      return response.end();
    }
    if (!same(cookieOf(request), token)) return send(403, '<!DOCTYPE html><title>Mac Dock</title><p style="font:16px system-ui;margin:3rem">Open the control panel with <code>macdock ui</code>, or from the Mac Dock app.</p>', 'text/html; charset=utf-8');
    lastSeen = Date.now();
    try {
      if (!url.pathname.startsWith('/api/')) {
        if (url.pathname.startsWith('/icon/')) {
          const file = iconPicture(root, decodeURIComponent(url.pathname.slice(6)));
          if (!file) return send(404, { error: 'No icon' });
          response.writeHead(200, { ...headers, 'Content-Type': 'image/png' });
          return fs.createReadStream(file).pipe(response);
        }
        const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
        if (!/^[a-z0-9-]+\.(html|js|css|svg|png)$/.test(name) || !fs.existsSync(path.join(STATIC, name))) return send(404, { error: 'Not found' });
        return send(200, fs.readFileSync(path.join(STATIC, name)), TYPES[path.extname(name)]);
      }
      const handler = table[`${request.method} ${url.pathname}`];
      if (!handler) return send(404, { error: 'Not found' });
      let input = url.searchParams;
      if (request.method === 'POST') {
        // Changes come only from this page: same origin, and a header a plain form or link cannot add.
        if (request.headers.origin !== `http://127.0.0.1:${port}` || request.headers['x-macdock'] !== '1') return send(403, { error: 'Forbidden' });
        input = await readBody(request);
      }
      send(200, await handler(input) ?? {});
    } catch (error) { send(400, { error: String(error?.message ?? error).slice(0, 2000) }); }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, '127.0.0.1', () => {
      port = server.address().port;
      // With nobody using it for a while, the control panel stops by itself.
      const idle = setInterval(() => { if (Date.now() - lastSeen > (options.idleMs ?? IDLE)) { clearInterval(idle); server.close(); fs.rmSync(path.join(root, 'local/ui.json'), { force: true }); } }, 30000);
      idle.unref();
      resolve({ server, port, token, url: `http://127.0.0.1:${port}/?t=${token}` });
    });
  });
}

// Reuses a control panel that is already running, so the Mac Dock app never starts a second one.
export async function startUi(root, options = {}) {
  const record = path.join(root, 'local/ui.json');
  const execute = options.run ?? run;
  try {
    const existing = JSON.parse(fs.readFileSync(record, 'utf8'));
    process.kill(existing.pid, 0);
    const alive = await new Promise(resolve => { const request = http.get({ host: '127.0.0.1', port: existing.port, path: '/api/state', headers: { host: `127.0.0.1:${existing.port}` }, timeout: 1500 }, response => { response.resume(); resolve(response.statusCode === 403); }); request.on('error', () => resolve(false)); request.on('timeout', () => { request.destroy(); resolve(false); }); });
    if (alive) {
      const url = `http://127.0.0.1:${existing.port}/?t=${existing.token}`;
      if (options.open !== false) execute('/usr/bin/open', [url]);
      return { url, reused: true };
    }
  } catch {}
  const started = await createUiServer(root, options);
  fs.mkdirSync(path.dirname(record), { recursive: true, mode: 0o700 });
  fs.writeFileSync(record, JSON.stringify({ pid: process.pid, port: started.port, token: started.token }), { mode: 0o600 });
  const forget = () => { try { if (JSON.parse(fs.readFileSync(record, 'utf8')).pid === process.pid) fs.rmSync(record, { force: true }); } catch {} };
  process.once('exit', forget);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { forget(); process.exit(0); });
  if (options.open !== false) execute('/usr/bin/open', [started.url]);
  return { url: started.url, server: true };
}
