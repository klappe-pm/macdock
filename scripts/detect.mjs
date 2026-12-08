// Looks at a project folder and suggests a configuration entry: its name, how it starts, a free port,
// and links to its GitHub repository and Supabase project. Reads files only; runs nothing.
import fs from 'node:fs';
import path from 'node:path';
import { findApplication } from './workspace.mjs';

const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const json = file => { try { return JSON.parse(read(file)); } catch { return null; } };
export const slug = text => String(text).toLowerCase().replace(/^@[^/]+\//, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'project';
export const titleCase = text => String(text).replace(/^@[^/]+\//, '').split(/[-_\s.]+/).filter(Boolean).map(word => word[0].toUpperCase() + word.slice(1)).join(' ').slice(0, 100) || 'Project';

// Frameworks whose development server is a Node script inside node_modules. Each one is told to
// listen on 127.0.0.1 and on the chosen port.
const FRAMEWORKS = [
  { name: 'Next.js', dependency: 'next', script: 'node_modules/next/dist/bin/next', args: port => ['dev', '-H', '127.0.0.1', '-p', String(port)], port: 3000 },
  { name: 'Astro', dependency: 'astro', script: 'node_modules/astro/astro.js', args: port => ['dev', '--host', '127.0.0.1', '--port', String(port)], port: 4321 },
  { name: 'Nuxt', dependency: 'nuxt', script: 'node_modules/nuxi/bin/nuxi.mjs', args: port => ['dev', '--host', '127.0.0.1', '--port', String(port)], port: 3000 },
  { name: 'Vite', dependency: 'vite', script: 'node_modules/vite/bin/vite.js', args: port => ['--host', '127.0.0.1', '--port', String(port), '--strictPort'], port: 5173 },
];
const COMPOSE_FILES = ['compose.yml', 'compose.yaml', 'docker-compose.yml', 'docker-compose.yaml'];
const SERVER_FILES = ['server.mjs', 'server.js', 'index.mjs', 'index.js', 'app.js', 'src/server.js', 'src/index.js'];

export function githubRepository(folder) {
  const config = read(path.join(folder, '.git/config'));
  const url = config?.match(/\[remote "origin"\][^[]*?url\s*=\s*(\S+)/)?.[1];
  const match = url?.match(/github\.com[:/]([A-Za-z0-9-]+\/[A-Za-z0-9._-]+?)(?:\.git)?\/?$/);
  return match?.[1] ?? null;
}

export function supabaseProject(folder) {
  const ref = read(path.join(folder, 'supabase/.temp/project-ref'))?.trim();
  return ref && /^[a-z0-9]{10,40}$/.test(ref) ? ref : null;
}

// The first free port at or after `preferred`, skipping ports other projects use and ports in use now.
export function freePort(preferred, taken = new Set(), inUse = () => false) {
  for (let port = Math.max(1024, preferred); port <= 65535; port++) if (!taken.has(port) && !inUse(port)) return port;
  throw new Error('No free port was found');
}

export function detectProject(folder, { taken = new Set(), inUse = () => false } = {}) {
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) throw new Error(`Not a folder: ${folder}`);
  const pkg = json(path.join(folder, 'package.json'));
  const base = path.basename(folder), notes = [];
  const entry = { id: slug(base), name: titleCase(pkg?.name && !pkg.name.startsWith('@') ? pkg.name : base), enabled: true, dock: true, checkout: folder, icon: 'resources/default.icns' };
  const dependencies = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const scriptPort = Number(Object.values(pkg?.scripts ?? {}).join(' ').match(/(?:--port|-p)[ =](\d{4,5})/)?.[1]) || null;
  const framework = FRAMEWORKS.find(item => dependencies[item.dependency]);
  const compose = COMPOSE_FILES.find(file => fs.existsSync(path.join(folder, file)));
  if (framework) {
    const port = freePort(scriptPort ?? framework.port, taken, inUse);
    entry.launch = { kind: 'process', command: 'node', args: [framework.script, ...framework.args(port)], port, route: '/', env: { HOST: '127.0.0.1', PORT: String(port), NODE_ENV: 'development' } };
    if (!fs.existsSync(path.join(folder, framework.script))) notes.push(`${framework.name} is not installed yet: run npm install in ${folder}`);
    notes.push(`Detected ${framework.name}`);
  } else if (compose) {
    const text = read(path.join(folder, compose)) ?? '';
    const published = Number(text.match(/["']?(?:127\.0\.0\.1:)?(\d{4,5}):\d+["']?/)?.[1]) || 8080;
    entry.launch = { kind: 'compose', file: compose, port: published, route: '/' };
    notes.push(`Detected Docker Compose (${compose}); create the containers once with docker compose up -d`);
  } else {
    const main = [pkg?.main, ...SERVER_FILES].find(file => typeof file === 'string' && /\.(c|m)?js$/.test(file) && fs.existsSync(path.join(folder, file)));
    const page = ['index.html', 'dist/index.html', 'public/index.html', 'build/index.html'].find(file => fs.existsSync(path.join(folder, file)));
    if (main) {
      const port = freePort(scriptPort ?? 3000, taken, inUse);
      entry.launch = { kind: 'process', command: 'node', args: [main], port, route: '/', env: { HOST: '127.0.0.1', PORT: String(port) } };
      notes.push(`Detected a Node server (${main}); it should listen on process.env.PORT and process.env.HOST`);
    } else if (page) {
      entry.launch = { kind: 'file', file: page };
      notes.push(`Detected a static page (${page})`);
    } else notes.push('Could not tell how this project starts; choose a launcher kind');
  }
  const links = {}, github = githubRepository(folder), supabase = supabaseProject(folder);
  if (github) links.github = github;
  if (supabase) links.supabase = supabase;
  if (Object.keys(links).length) entry.links = links;
  return { entry, notes };
}

// Applications this Mac has, for the workspace pickers.
export function installedApplications() {
  const pick = names => names.filter(name => findApplication(name));
  return {
    browsers: pick(['Safari', 'Google Chrome', 'Firefox', 'Arc', 'Brave Browser', 'Microsoft Edge', 'Vivaldi', 'Zen', 'Orion', 'Chromium', 'Firefox Developer Edition', 'Google Chrome Canary']),
    terminals: pick(['Terminal', 'iTerm', 'Ghostty', 'Warp', 'WezTerm', 'Alacritty', 'kitty', 'Hyper']),
    editors: pick(['Cursor', 'Visual Studio Code', 'Zed', 'Windsurf', 'Sublime Text', 'Nova', 'WebStorm', 'Xcode', 'BBEdit']),
    apps: pick(['Docker', 'OrbStack', 'Orchard', 'TablePlus', 'Postico 2', 'Linear', 'Slack', 'Figma', 'Notion', 'Claude', 'GitHub Desktop', 'Tower', 'Fork', 'Postman', 'Bruno', 'Insomnia']),
  };
}
