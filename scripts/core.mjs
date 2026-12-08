import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { parsePlist, plistValue } from './plist.mjs';
import { validateWorkspace, validateLinks, pageAddress, planWorkspace, hasPlacement, defaultBrowser } from './workspace.mjs';
import { startLoadingPage } from './loading.mjs';

export const PREFIX = 'local.mac-osx-dock.';
const CONTROL = /[\0-\x1f\x7f]/;
const SYSTEM_PATH = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
const NODE_ALIASES = ['/opt/homebrew/bin/node', '/usr/local/bin/node'];
const DOCKER_LOCATIONS = ['/usr/local/bin/docker', '/opt/homebrew/bin/docker', '~/.docker/bin/docker', '/Applications/Docker.app/Contents/Resources/bin/docker'];
const SETTINGS = ['node', 'docker', 'projectRoots', 'applicationsDir', 'dockGroups', 'loadingPage'];
const GROUP = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/;
export const HELPER_ID = 'local.mac-osx-dock-helper', SETTINGS_ID = 'local.mac-osx-dock-settings';
export const HELPER_NAME = 'Mac Dock Helper', SETTINGS_NAME = 'Mac Dock';
// Files every launcher bundle carries. The helper also carries place.mjs.
export const BUNDLED = ['core.mjs', 'launch.mjs', 'plist.mjs', 'workspace.mjs', 'loading.mjs'];
const executable = file => { try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; } };
const searchPath = first => [...new Set([path.dirname(first), ...SYSTEM_PATH])].join(':');
export const expandHome = (value, home = os.homedir()) => value === '~' ? home : value.startsWith('~/') ? path.join(home, value.slice(2)) : value;
export const run = (command, args, options = {}) => execFileSync(command, args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...options });
export const bundleId = app => PREFIX + app.id;
export const shellQuote = value => "'" + value.replaceAll("'", "'\\''") + "'";

export function inside(base, target) {
  const relative = path.relative(base, target);
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}

function toolPath(value, label) {
  if (typeof value !== 'string' || !value || CONTROL.test(value)) throw new Error(`Invalid settings.${label}`);
  const file = expandHome(value);
  if (!path.isAbsolute(file) || !executable(file)) throw new Error(`settings.${label} must be an absolute path to an executable file`);
  return file;
}

// Without an explicit setting, use the Node that is running now. When that Node is also reachable
// through a stable Homebrew alias, record the alias, so a version upgrade does not strand launchers.
export function resolveNode(settings = {}) {
  if (settings.node !== undefined) return toolPath(settings.node, 'node');
  let current;
  try { current = fs.realpathSync(process.execPath); } catch { return process.execPath; }
  for (const alias of NODE_ALIASES) { try { if (fs.realpathSync(alias) === current) return alias; } catch {} }
  return process.execPath;
}

// Docker is optional: only Compose launchers need it, so a missing Docker is reported at launch.
export function resolveDocker(settings = {}) {
  if (settings.docker !== undefined) return toolPath(settings.docker, 'docker');
  return DOCKER_LOCATIONS.map(file => expandHome(file)).find(executable) ?? null;
}

export function loadSettings(config, root, home = os.homedir()) {
  const settings = config?.settings ?? {};
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('Invalid settings');
  for (const key of Object.keys(settings)) if (!SETTINGS.includes(key)) throw new Error(`Unknown setting: ${key}`);
  const directory = (value, label) => {
    if (typeof value !== 'string' || !value || CONTROL.test(value)) throw new Error(`Invalid settings.${label}`);
    const resolved = path.resolve(expandHome(value, home));
    if (!path.isAbsolute(expandHome(value, home))) throw new Error(`settings.${label} must be an absolute path or start with ~/`);
    return resolved;
  };
  // Least privilege: only this checkout (for the bundled examples) is allowed implicitly.
  // Every other project folder is an explicit opt-in, and never the whole home folder.
  const projectRoots = [root];
  if (settings.projectRoots !== undefined) {
    if (!Array.isArray(settings.projectRoots)) throw new Error('Invalid settings.projectRoots');
    for (const value of settings.projectRoots) {
      const resolved = directory(value, 'projectRoots');
      if (resolved === path.parse(resolved).root || !fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) throw new Error(`settings.projectRoots entry is not a usable directory: ${value}`);
      // A folder that contains the home folder, directly or through a link, grants at least as much.
      const real = file => { try { return fs.realpathSync(file); } catch { return file; } };
      if (inside(resolved, home) || inside(real(resolved), real(home))) throw new Error('settings.projectRoots cannot be your whole home folder or a folder that contains it; list the folder that holds your projects');
      projectRoots.push(resolved);
    }
  }
  let applicationsDir = path.join(home, 'Applications/Projects');
  if (settings.applicationsDir !== undefined) {
    applicationsDir = directory(settings.applicationsDir, 'applicationsDir');
    if (applicationsDir === home || !inside(home, applicationsDir)) throw new Error('settings.applicationsDir must be a folder inside your home directory');
  }
  // Which groups are pinned. Without the setting, every group is.
  let dockGroups = null;
  if (settings.dockGroups !== undefined) {
    if (!Array.isArray(settings.dockGroups) || settings.dockGroups.some(group => typeof group !== 'string' || !GROUP.test(group))) throw new Error('settings.dockGroups must be a list of group names');
    dockGroups = settings.dockGroups;
  }
  if (settings.loadingPage !== undefined && typeof settings.loadingPage !== 'boolean') throw new Error('settings.loadingPage must be true or false');
  return { node: resolveNode(settings), docker: resolveDocker(settings), projectRoots, applicationsDir, dockGroups, loadingPage: settings.loadingPage !== false };
}

function checkoutPath(root, value, projectRoots) {
  if (typeof value !== 'string' || !value || CONTROL.test(value)) throw new Error('Invalid checkout');
  const resolved = path.resolve(root, expandHome(value));
  if (!fs.existsSync(resolved)) throw new Error(`checkout does not exist: ${resolved}`);
  const real = fs.realpathSync(resolved);
  if (!projectRoots.some(base => inside(base, resolved) && inside(fs.realpathSync(base), real))) throw new Error(`checkout escapes its allowed directory; add the folder that holds it to settings.projectRoots: ${resolved}`);
  return resolved;
}

function relativePath(base, value, boundary, label, mustExist = true) {
  if (typeof value !== 'string' || !value || path.isAbsolute(value) || CONTROL.test(value)) throw new Error(`Invalid ${label}`);
  const resolved = path.resolve(base, value);
  if (!inside(boundary, resolved)) throw new Error(`${label} escapes its allowed directory`);
  if (mustExist && !fs.existsSync(resolved)) throw new Error(`${label} does not exist: ${resolved}`);
  // Check the closest existing ancestor, including symlinks on not-yet-created asset paths.
  let ancestor = resolved;
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
  if (!inside(fs.realpathSync(boundary), fs.realpathSync(ancestor))) throw new Error(`${label} resolves outside its allowed directory`);
  return resolved;
}

export function validateApplication(app, root, settings = loadSettings({}, root)) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(app?.id ?? '') || typeof app.name !== 'string' || !app.name.trim() || app.name.length > 100 || /[\/:]/.test(app.name) || CONTROL.test(app.name) || app.name === '.' || app.name === '..') throw new Error('Invalid application identity');
  if (typeof app.enabled !== 'boolean' || typeof app.dock !== 'boolean') throw new Error(`Invalid flags for ${app.id}`);
  const checkout = checkoutPath(root, app.checkout, settings.projectRoots);
  if (!fs.statSync(checkout).isDirectory()) throw new Error('Checkout is not a directory');
  const icon = relativePath(root, app.icon, root, 'icon', false);
  if (path.extname(icon) !== '.icns') throw new Error('Icon must be ICNS');
  const launch = app.launch;
  if (launch?.kind === 'file') {
    const file = relativePath(checkout, launch.file, checkout, 'launch file');
    if (path.extname(file).toLowerCase() !== '.html' || !fs.statSync(file).isFile()) throw new Error('File launcher requires an HTML file');
  } else if (launch?.kind === 'process') {
    if (!['node', settings.node].includes(launch.command) || !Array.isArray(launch.args) || !launch.args.length || launch.args.some(x => typeof x !== 'string' || CONTROL.test(x))) throw new Error('Invalid process command');
    // The first argument is the script, inside the checkout. Node options such as -e or --require are not accepted.
    if (launch.args[0].startsWith('-')) throw new Error('Process launcher must name a script before any option');
    if (!fs.statSync(relativePath(checkout, launch.args[0], checkout, 'launch script')).isFile()) throw new Error('Launch script is not a file');
    validEndpoint(launch);
    safeEnvironment(launch.env, checkout, os.homedir(), settings.node);
    if (launch.allowNetwork !== undefined && typeof launch.allowNetwork !== 'boolean') throw new Error('allowNetwork must be true or false');
  } else if (launch?.kind === 'compose') {
    const file = relativePath(checkout, launch.file, checkout, 'compose file');
    if (!/\.ya?ml$/i.test(file) || !fs.statSync(file).isFile()) throw new Error('Compose launcher requires a Compose file');
    validEndpoint(launch);
    if (launch.open !== undefined) openTarget(launch.open);
    if (launch.services !== undefined && (!Array.isArray(launch.services) || !launch.services.length || launch.services.some(x => typeof x !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(x)))) throw new Error('services must be a list of Compose service names');
    if (launch.create !== undefined && typeof launch.create !== 'boolean') throw new Error('create must be true or false');
  } else if (launch?.kind === 'url') {
    // A project with no local service: a click opens its address and its workspace.
    launch.url = pageAddress(launch.url);
  } else throw new Error('Unknown launcher kind');
  const service = ['process', 'compose'].includes(launch.kind);
  if (launch.lifecycle !== undefined && (!service || !['attached', 'detached'].includes(launch.lifecycle))) throw new Error('lifecycle must be "attached" or "detached", and applies only to services');
  if (app.group !== undefined && (typeof app.group !== 'string' || !GROUP.test(app.group))) throw new Error('group must be a short name of letters, digits, spaces, hyphens or underscores');
  if (app.spacerBefore !== undefined && !['small', 'large'].includes(app.spacerBefore)) throw new Error('spacerBefore must be "small" or "large"');
  if (app.startAtLogin !== undefined && (typeof app.startAtLogin !== 'boolean' || (app.startAtLogin && !service))) throw new Error('startAtLogin must be true or false, and applies only to services');
  validateLinks(app.links);
  validateWorkspace(app.workspace, app);
  return { ...app, checkout, icon, managerRoot: root, applicationsDir: settings.applicationsDir, loadingPage: settings.loadingPage, tools: { node: settings.node, docker: settings.docker } };
}

function validEndpoint(launch) {
  if (!Number.isInteger(launch.port) || launch.port < 1024 || launch.port > 65535 || typeof launch.route !== 'string' || !launch.route.startsWith('/') || launch.route.startsWith('//') || launch.route.includes('\\') || CONTROL.test(launch.route)) throw new Error('Invalid service endpoint');
}

// A Compose app may sit behind its own local HTTPS proxy. The address must be loopback or a single
// .local name, and the launcher opens it only while the project's own containers publish its port.
export function openTarget(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Invalid open address'); }
  const local = ['localhost', '127.0.0.1'].includes(url.hostname) || /^[a-z0-9-]+\.local$/.test(url.hostname);
  const port = Number(url.port || 443);
  if (typeof value !== 'string' || url.protocol !== 'https:' || !local || (port !== 443 && port < 1024) || url.username || url.password || url.search || url.hash) throw new Error('Open address must be a local HTTPS address');
  return url.href;
}

function manifest(root) {
  const file = path.join(root, 'config/projects.json');
  if (!fs.existsSync(file)) throw new Error('config/projects.json was not found; create it with: node scripts/dock.mjs init');
  const folder = fs.lstatSync(path.dirname(file)), entry = fs.lstatSync(file);
  if (folder.isSymbolicLink() || entry.isSymbolicLink() || !entry.isFile() || entry.size > 1024 * 1024) throw new Error('Project manifest must be a bounded local file');
  // The manifest decides what a Dock click runs, so only its owner may be able to change it.
  const uid = process.getuid?.();
  for (const [stat, label] of [[entry, 'config/projects.json'], [folder, 'config']]) {
    if (uid !== undefined && stat.uid !== uid) throw new Error(`${label} must be owned by you`);
    if (stat.mode & 0o022) throw new Error(`${label} is writable by other users; run: chmod go-w ${label}`);
  }
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (config?.schemaVersion !== 1 || !Array.isArray(config.applications)) throw new Error('Unsupported project manifest');
  return config;
}

// Each project is validated on its own: a broken entry is reported and skipped, and the rest keep working.
export function readConfig(root) {
  const config = manifest(root), settings = loadSettings(config, root);
  const ids = new Set(), names = new Set(), applications = [], problems = [];
  config.applications.forEach((app, index) => {
    try {
      const validated = validateApplication(app, root, settings);
      const name = app.name.toLowerCase();
      if (ids.has(app.id) || names.has(name)) throw new Error('Duplicate application identity');
      ids.add(app.id); names.add(name);
      // A project in a group that is not shown is installed but not pinned.
      const shown = !settings.dockGroups || !validated.group || settings.dockGroups.includes(validated.group);
      applications.push(shown ? validated : { ...validated, dock: false, hiddenByGroup: true });
    } catch (error) { problems.push({ id: typeof app?.id === 'string' && app.id ? app.id : `#${index + 1}`, error: error.message }); }
  });
  return { config, applications, problems, settings };
}

// Strict form: the first problem is an error.
export function loadConfig(root) {
  const result = readConfig(root);
  if (result.problems.length) throw new Error(result.problems[0].error);
  return result;
}

// A service starts with HOME, PATH and the declared keys only; nothing is inherited from the shell.
// Keys that change how a process loads code, and keys named like credentials, are refused.
export function permittedEnvironmentKey(key) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || key.length > 100) return false;
  const name = key.toUpperCase();
  if (['PATH', 'HOME', 'ENV', 'BASH_ENV', 'SHELL', 'IFS'].includes(name) || /^(DYLD_|LD_)/.test(name) || (name.startsWith('NODE_') && name !== 'NODE_ENV')) return false;
  return !/(^|_)(KEY|KEYS|TOKEN|TOKENS|SECRET|SECRETS|PASSWORD|PASSWD|PASSPHRASE|CREDENTIAL|CREDENTIALS|AUTH)(_|$)/.test(name);
}

export function safeEnvironment(declared = {}, checkout, home = os.homedir(), node = resolveNode()) {
  if (!declared || typeof declared !== 'object' || Array.isArray(declared)) throw new Error('Invalid launch environment');
  const env = { HOME: home, PATH: searchPath(node) };
  for (const [key, value] of Object.entries(declared)) {
    if (!permittedEnvironmentKey(key) || typeof value !== 'string' || CONTROL.test(value)) throw new Error(`Environment key is not permitted: ${key}`);
    env[key] = value.replaceAll('{checkout}', checkout);
  }
  return env;
}

export function atomicJson(file, value) {
  const temporary = file + `.tmp-${process.pid}-${Date.now()}`;
  try {
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(value, null, 2) + '\n'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, { force: true }); }
}

export function withSettingsLock(root, callback) {
  const lock = path.join(root, 'config/.dock-apps-settings.lock');
  try { fs.mkdirSync(lock, { mode: 0o700 }); }
  catch (error) { if (error.code === 'EEXIST') throw new Error('Dock settings are busy: config/.dock-apps-settings.lock exists'); throw error; }
  try { return callback(); } finally { fs.rmdirSync(lock); }
}

export function setDock(root, id, dock) {
  return withSettingsLock(root, () => {
  const { config } = readConfig(root);
  const app = config.applications.find(item => item?.id === id);
  if (!app) throw new Error(`Unknown project: ${id}`);
  app.dock = dock;
  atomicJson(path.join(root, 'config/projects.json'), config);
  });
}

// The launchers form one block in the Dock, in the order of config/projects.json, with any spacers
// the projects ask for. The block sits where the first launcher already is, or at the end. Every other
// tile keeps its order. A spacer belongs to the block when it carries this tool's marker, or when it
// sits between two launchers.
const SPACER_TYPES = { small: 'small-spacer-tile', large: 'spacer-tile' };
const isSpacer = tile => ['spacer-tile', 'small-spacer-tile', 'flex-spacer-tile'].includes(tile?.['tile-type']);
export const spacerTile = size => ({ 'tile-data': { 'file-label': '', 'macdock-spacer': size }, 'tile-type': SPACER_TYPES[size] });

export function dockTiles(existing, applications, applicationsDir, { removeOrphans = false } = {}) {
  const byId = new Map(applications.map(app => [bundleId(app), app]));
  const idOf = tile => tile?.['tile-data']?.['bundle-identifier'];
  const configured = tile => byId.has(idOf(tile));
  // Launchers, plus the Mac Dock app and the helper, which have identifiers of their own.
  const ours = tile => typeof idOf(tile) === 'string' && (idOf(tile).startsWith(PREFIX) || idOf(tile) === HELPER_ID || idOf(tile) === SETTINGS_ID);
  // Spacers between two launchers, or marked as ours, are rebuilt with the block.
  const managed = new Set();
  existing.forEach((tile, index) => {
    if (!isSpacer(tile)) return;
    if (tile['tile-data']?.['macdock-spacer']) { managed.add(index); return; }
    let before = index - 1, after = index + 1;
    while (before >= 0 && isSpacer(existing[before])) before--;
    while (after < existing.length && isSpacer(existing[after])) after++;
    if (ours(existing[before]) && ours(existing[after])) managed.add(index);
  });
  const old = new Map(), rest = [];
  let anchor = -1;
  existing.forEach((tile, index) => {
    if (configured(tile)) { if (anchor < 0) anchor = rest.length; if (!old.has(idOf(tile))) old.set(idOf(tile), tile); return; }
    if (managed.has(index)) { if (anchor < 0) anchor = rest.length; return; }
    if (removeOrphans && ours(tile)) return;
    rest.push(tile);
  });
  const block = [];
  for (const app of applications) {
    if (!app.dock) continue;
    const previous = old.get(bundleId(app));
    // A disabled project keeps a tile it already has, but is never added.
    if (!app.enabled && !previous) continue;
    if (app.spacerBefore) block.push(spacerTile(app.spacerBefore));
    block.push(app.enabled ? makeTile(app, applicationsDir, previous) : previous);
  }
  if (anchor < 0) anchor = rest.length;
  return [...rest.slice(0, anchor), ...block, ...rest.slice(anchor)];
}

function makeTile(app, applicationsDir, old = {}) {
  const file = path.join(applicationsDir, app.name + '.app');
  return { ...old, 'tile-type': 'file-tile', 'tile-data': { ...old['tile-data'], 'bundle-identifier': bundleId(app), 'file-label': app.name, 'file-type': 41, 'file-data': { _CFURLString: new URL('file://' + file.split('/').map(encodeURIComponent).join('/')).href + '/', _CFURLStringType: 15 } } };
}

export function readDock(execute = run) {
  const xml = execute('/usr/bin/defaults', ['export', 'com.apple.dock', '-']);
  const array = execute('/usr/bin/plutil', ['-extract', 'persistent-apps', 'xml1', '-o', '-', '-'], { input: xml });
  const tiles = parsePlist(array);
  if (!Array.isArray(tiles)) throw new Error('Dock applications preference is not an array');
  return { 'persistent-apps': tiles };
}

export function updateDock(applications, applicationsDir, execute = run, options = {}) {
  // This read intentionally happens after installation, immediately before our write.
  const preferences = readDock(execute);
  const tiles = dockTiles(preferences['persistent-apps'] ?? [], applications, applicationsDir, options);
  if (plistValue(tiles) === plistValue(preferences['persistent-apps'])) return false;
  const values = tiles.map(plistValue);
  // Write this one preference key; unrelated Dock settings remain untouched.
  execute('/usr/bin/defaults', ['write', 'com.apple.dock', 'persistent-apps', '-array', ...values]);
  execute('/usr/bin/killall', ['Dock']);
  return true;
}

// A service launcher is "attached" unless it opts out: its Dock app stays open while the service
// runs, shows the running dot, reopens the page on another click, and stops the service on Quit.
export const isAttached = app => app.launch.kind !== 'file' && app.launch.lifecycle !== 'detached';

function appletSource(invoke, attached, idleSeconds) {
  const shell = command => `do shell script ${JSON.stringify(command)}`;
  const open = shell(`exec ${invoke} >/dev/null 2>&1 &`), reopen = shell(`exec ${invoke} reopen >/dev/null 2>&1 &`);
  if (!attached) return open;
  return [
    'property startedAt : 0', 'property misses : 0', 'property stopOnQuit : true',
    // The first click opens the whole workspace. A click on the open app reopens only the project's page.
    'on openProject(command)', '  set startedAt to (current date)', '  set misses to 0', '  set stopOnQuit to true', '  if command is "reopen" then', '    ' + reopen, '  else', '    ' + open, '  end if', 'end openProject',
    'on run', '  openProject("open")', 'end run',
    'on reopen', '  openProject("reopen")', 'end reopen',
    // The grace period covers the moment between the click and the launcher taking its lock.
    // One failed check never closes the app, and the app closing by itself stops the service only
    // after a definite "stopped": a busy Docker or a port conflict must not take a healthy service down.
    'on idle', '  set serviceState to "unknown"', '  try', `    set serviceState to ${shell(`${invoke} state 2>/dev/null`)}`, '  end try',
    '  if serviceState is "running" or serviceState is "starting" then', '    set misses to 0',
    '  else if ((current date) - startedAt) > 20 then', '    set misses to misses + 1',
    '    if misses >= 2 then', '      set stopOnQuit to (serviceState is "stopped")', '      quit', '    end if',
    '  end if', `  return ${idleSeconds}`, 'end idle',
    'on quit', '  if stopOnQuit then', '    try', '      ' + shell(`${invoke} stop >/dev/null 2>&1`), '    end try', '  end if', '  continue quit', 'end quit',
  ].join('\n');
}

// Launcher activity is recorded as one JSON object per line. Logs are private to the owner and
// are rotated once, at 5 MB, so they cannot grow without bound.
const LOG_LIMIT = 5 * 1024 * 1024;
export function openLog(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try { if (fs.lstatSync(file).size > LOG_LIMIT) fs.renameSync(file, file + '.1'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
  fs.fchmodSync(fd, 0o600);
  return fd;
}

export function logEvent(root, id, event, detail = {}) {
  // Logging never blocks or fails a launch.
  try {
    const fd = openLog(path.join(root, 'local/logs/launcher.jsonl'));
    try { fs.writeSync(fd, JSON.stringify({ time: new Date().toISOString(), project: id, event, ...detail }) + '\n'); } finally { fs.closeSync(fd); }
  } catch {}
}

// The alert text travels as an argument, never as AppleScript source, so no message can change the script.
export function alertArguments(message, showLog = false) {
  const text = String(message).replace(/[\0-\x1f\x7f-\x9f]/g, ' ').slice(0, 300).toWellFormed();
  return ['-e', 'on run argv', '-e', `display alert "Unable to open project" message (item 1 of argv) as warning buttons {${showLog ? '"Show Log", ' : ''}"OK"} default button "OK"`, '-e', 'end run', '--', text];
}

export function plistRead(file, execute = run) {
  return JSON.parse(execute('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file]));
}

// A bundle is rebuilt only when what it is made of changes: its applet, the scripts it carries, its
// icon or its identity. Settings are read from config/projects.json at every click, so changing a
// workspace, a port or a group needs no rebuild. An unchanged bundle keeps its signature, and so
// keeps any permission macOS has given it.
function fingerprint(parts) {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(typeof part === 'string' ? part : JSON.stringify(part)).update('\0');
  return hash.digest('hex');
}

function buildBundle({ name, identifier, managerRoot, logId, applicationsDir, source, stayOpen, background, icon, scriptsDir, scripts, data, execute, force = false }) {
  const destination = path.join(applicationsDir, name + '.app');
  const print = fingerprint([source, stayOpen, background, identifier, name, data, ...scripts.map(file => fs.readFileSync(path.join(scriptsDir, file))), fs.readFileSync(icon)]);
  if (fs.existsSync(destination)) {
    // Anything without a readable identity of ours is unrelated, including a folder that is not a bundle.
    let identifier_;
    try { identifier_ = plistRead(path.join(destination, 'Contents/Info.plist'), execute)?.CFBundleIdentifier; } catch {}
    if (identifier_ !== identifier) throw new Error(`Refusing to replace unrelated app: ${destination}`);
    let built;
    try { built = fs.readFileSync(path.join(destination, 'Contents/Resources/build.txt'), 'utf8').trim(); } catch {}
    if (!force && built === print) return { bundle: destination, changed: false };
  }
  fs.mkdirSync(applicationsDir, { recursive: true });
  const staging = fs.mkdtempSync(path.join(applicationsDir, '.dock-build-'));
  const bundle = path.join(staging, name + '.app');
  try {
    execute('/usr/bin/osacompile', ['-o', bundle, '-e', source, ...(stayOpen ? ['-s'] : [])]);
    const resources = path.join(bundle, 'Contents/Resources');
    fs.mkdirSync(resources, { recursive: true });
    for (const script of scripts) fs.copyFileSync(path.join(scriptsDir, script), path.join(resources, script));
    const iconFile = (data.id ?? 'app') + '.icns';
    fs.copyFileSync(icon, path.join(resources, iconFile));
    for (const [file, value] of Object.entries(data.files ?? {})) atomicJson(path.join(resources, file), value);
    fs.writeFileSync(path.join(resources, 'build.txt'), print + '\n');
    const plist = path.join(bundle, 'Contents/Info.plist');
    const info = plistRead(plist, execute);
    delete info.CFBundleIconName;
    Object.assign(info, { CFBundleIdentifier: identifier, CFBundleName: name, CFBundleDisplayName: name, CFBundleIconFile: iconFile, LSUIElement: background });
    fs.writeFileSync(plist, execute('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', '-'], { input: JSON.stringify(info) }));
    execute('/usr/bin/codesign', ['--force', '--sign', '-', bundle]);
    if (fs.existsSync(destination)) setAside(managerRoot, logId, destination);
    logEvent(managerRoot, logId, 'installed', { bundle: destination });
    fs.renameSync(bundle, destination);
    return { bundle: destination, changed: true };
  } finally { fs.rmSync(staging, { recursive: true, force: true }); }
}

export function installApp(app, applicationsDir, scriptsDir, execute = run, { force = false } = {}) {
  if (!fs.existsSync(app.icon)) throw new Error(`Missing icon: ${app.icon}`);
  const destination = path.join(applicationsDir, app.name + '.app');
  const launcher = path.join(destination, 'Contents/Resources/launch.mjs');
  const invoke = `${shellQuote(app.tools.node)} ${shellQuote(launcher)}`;
  const attached = isAttached(app);
  // The bundle carries only what it needs to find its project again.
  const identity = { id: app.id, name: app.name, managerRoot: app.managerRoot };
  buildBundle({ name: app.name, identifier: bundleId(app), managerRoot: app.managerRoot, logId: app.id, applicationsDir, source: appletSource(invoke, attached, app.launch.kind === 'compose' ? 10 : 4), stayOpen: attached, background: !attached, icon: app.icon, scriptsDir, scripts: BUNDLED, data: { id: app.id, node: app.tools.node, files: { 'app.json': identity } }, execute, force });
  return destination;
}

// The helper opens workspaces and places windows for every launcher, so that macOS asks for
// permission to move windows once, for this one app, and never for each project.
export function installHelper(root, applicationsDir, scriptsDir, node, execute = run) {
  const place = path.join(applicationsDir, HELPER_NAME + '.app', 'Contents/Resources/place.mjs');
  const source = `do shell script ${JSON.stringify(`${shellQuote(node)} ${shellQuote(place)} >/dev/null 2>&1`)}`;
  return buildBundle({ name: HELPER_NAME, identifier: HELPER_ID, managerRoot: root, logId: 'helper', applicationsDir, source, stayOpen: false, background: true, icon: [path.join(root, 'resources/macdock.icns'), path.join(root, 'resources/default.icns')].find(file => fs.existsSync(file)), scriptsDir, scripts: [...BUNDLED, 'place.mjs'], data: { id: 'helper', node, files: { 'helper.json': { managerRoot: root } } }, execute });
}

// The settings app opens the Mac Dock control panel in the browser.
export function installSettingsApp(root, applicationsDir, scriptsDir, node, execute = run) {
  const command = `${shellQuote(node)} ${shellQuote(path.join(scriptsDir, 'dock.mjs'))} ui --open >/dev/null 2>&1 &`;
  const icon = [path.join(root, 'resources/macdock.icns'), path.join(root, 'resources/default.icns')].find(file => fs.existsSync(file));
  return buildBundle({ name: SETTINGS_NAME, identifier: SETTINGS_ID, managerRoot: root, logId: 'settings', applicationsDir, source: `do shell script ${JSON.stringify(command)}`, stayOpen: false, background: false, icon, scriptsDir, scripts: [], data: { id: 'macdock', node, files: {} }, execute });
}

// A service with startAtLogin gets a login item that starts it without opening anything.
export function syncLoginItems(applications, applicationsDir, home = os.homedir()) {
  const folder = path.join(home, 'Library/LaunchAgents'), changed = [];
  const wanted = new Map(applications.filter(app => app.enabled && app.startAtLogin).map(app => [bundleId(app) + '.plist', app]));
  if (fs.existsSync(folder)) for (const name of fs.readdirSync(folder)) {
    if (name.startsWith(PREFIX) && name.endsWith('.plist') && !wanted.has(name)) { fs.rmSync(path.join(folder, name), { force: true }); changed.push({ removed: name }); }
  }
  for (const [name, app] of wanted) {
    const launcher = path.join(applicationsDir, app.name + '.app', 'Contents/Resources/launch.mjs');
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">'
      + plistValue({ Label: bundleId(app), ProgramArguments: [app.tools.node, launcher, 'start'], RunAtLoad: true, ProcessType: 'Background' }) + '</plist>\n';
    const file = path.join(folder, name);
    let current = null;
    try { current = fs.readFileSync(file, 'utf8'); } catch {}
    if (current !== xml) { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(file, xml, { mode: 0o644 }); changed.push({ written: name }); }
  }
  return changed;
}

// Replaced and uninstalled bundles are kept under local/backups rather than deleted.
export function setAside(root, id, bundle) {
  const backups = path.join(root, 'local/backups');
  fs.mkdirSync(backups, { recursive: true, mode: 0o700 });
  // Two bundles set aside in the same millisecond must not collide: a rename onto an existing backup fails or replaces it.
  let backup, attempt = 0;
  // A backup is a zip archive, not an app: macOS registers any app bundle it finds, so a bundle kept
  // here could be opened by accident and would keep its identifier, and its privacy permissions, alive.
  // Double-click the archive to get the app back.
  do backup = path.join(backups, `${id}-${Date.now()}${attempt++ ? '-' + attempt : ''}.app.zip`); while (fs.existsSync(backup));
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', bundle, backup], { stdio: 'ignore' });
  fs.chmodSync(backup, 0o600);
  fs.rmSync(bundle, { recursive: true, force: true });
  return backup;
}

export function listenerPids(port, execute = run) {
  try { return [...new Set(execute('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']).trim().split(/\s+/).filter(Boolean))]; }
  catch (error) { if (error.status === 1 && !String(error.stdout ?? '').trim() && !String(error.stderr ?? '').trim()) return []; throw new Error('Cannot inspect the service port'); }
}

// Addresses a process listens on for this port that other machines can reach.
export function exposedAddresses(port, pid, execute = run) {
  let output;
  try { output = String(execute('/usr/sbin/lsof', ['-nP', '-a', '-p', pid, `-iTCP:${port}`, '-sTCP:LISTEN', '-Fn'])); }
  catch (error) {
    // Only "nothing matched" means not exposed. Any other failure is unknown, and unknown is not safe.
    if (error.status === 1 && !String(error.stdout ?? '').trim() && !String(error.stderr ?? '').trim()) return [];
    throw new Error(`Cannot verify listener on port ${port}`);
  }
  return output.split('\n').filter(line => line.startsWith('n') && /:\d+$/.test(line)).map(line => line.slice(1).replace(/:\d+$/, ''))
    .filter(host => !(/^127\./.test(host) || host === '[::1]' || host === 'localhost'));
}

export function ownsPort(port, checkout, execute = run, { allowNetwork = false } = {}) {
  const pids = listenerPids(port, execute);
  if (!pids.length) return false;
  const root = fs.realpathSync(checkout);
  for (const pid of pids) {
    if (!/^\d+$/.test(pid)) throw new Error('Invalid listener process');
    let cwd;
    try { cwd = execute('/usr/sbin/lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn']).split('\n').find(line => line.startsWith('n'))?.slice(1); }
    catch { throw new Error(`Cannot verify listener on port ${port}`); }
    let real;
    try { real = cwd && fs.realpathSync(cwd); } catch {}
    if (!real || !inside(root, real)) throw new Error(`Port ${port} belongs to another application`);
  }
  if (!allowNetwork && pids.some(pid => exposedAddresses(port, pid, execute).length)) throw new Error(`Port ${port} is open to other devices on your network; bind the service to 127.0.0.1, or set "allowNetwork": true for this project`);
  return true;
}

export function probe(url, timeout = 1500) {
  return new Promise(resolve => {
    const request = http.get(url, { timeout }, response => { response.resume(); resolve(response.statusCode >= 200 && response.statusCode < 400); });
    request.once('error', () => resolve(false));
    request.once('timeout', () => { request.destroy(); resolve(false); });
  });
}

const processAlive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; } };

// A lock left by a launcher that died is not a launch in progress.
function lockHeld(root, id, { alive = processAlive, now = Date.now } = {}) {
  const directory = path.join(root, 'local/locks', id + '.lock');
  let owner;
  try { owner = JSON.parse(fs.readFileSync(path.join(directory, 'owner.json'), 'utf8')); } catch {}
  try { return Number.isInteger(owner?.pid) && owner.pid > 0 ? alive(owner.pid) : now() - fs.statSync(directory).mtimeMs < 30000; } catch { return false; }
}

export function acquireLock(root, id, { alive = processAlive, now = Date.now } = {}) {
  const directory = path.join(root, 'local/locks', id + '.lock');
  fs.mkdirSync(path.dirname(directory), { recursive: true, mode: 0o700 });
  // Serialize the short acquire/recovery operation separately from the long startup.
  // If interrupted here, preserve this guard for explicit inspection rather than guessing.
  const acquiring = directory + '.acquiring';
  try { fs.mkdirSync(acquiring, { mode: 0o700 }); }
  catch (error) { if (error.code === 'EEXIST') return null; throw error; }
  try {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.mkdirSync(directory, { mode: 0o700 });
      fs.writeFileSync(path.join(directory, 'owner.json'), JSON.stringify({ pid: process.pid }), { mode: 0o600, flag: 'wx' });
      return () => fs.rmSync(directory, { recursive: true, force: true });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let owner;
      try { owner = JSON.parse(fs.readFileSync(path.join(directory, 'owner.json'), 'utf8')); } catch {}
      if (Number.isInteger(owner?.pid) && owner.pid > 0 ? alive(owner.pid) : now() - fs.statSync(directory).mtimeMs < 30000) return null;
      // All acquisition attempts hold the same short guard, including stale recovery.
      try { const stale = directory + `.stale-${process.pid}-${now()}`; fs.renameSync(directory, stale); fs.rmSync(stale, { recursive: true, force: true }); }
      catch (failure) { if (failure.code !== 'ENOENT') throw failure; }
    }
  }
  return null;
  } finally { fs.rmdirSync(acquiring); }
}

const PORTS_FORMAT = '{{range .Publishers}}{{.PublishedPort}} {{end}}';
const composeServices = app => app.launch.services ?? [];
const neededPorts = app => [app.launch.port, ...(app.launch.open === undefined ? [] : [Number(new URL(openTarget(app.launch.open)).port || 443)])];

// Every Docker call is credential-free and bounded by a timeout.
function composeCommand(app, execute, timeoutFor = () => 60000) {
  const file = relativePath(app.checkout, app.launch.file, app.checkout, 'compose file');
  const dockerPath = app.tools.docker;
  if (!dockerPath) throw new Error(`${app.name} needs Docker, which was not found; install Docker Desktop or set settings.docker`);
  return (...args) => execute(dockerPath, ['compose', '--project-directory', app.checkout, '-f', file, ...args], { env: { HOME: os.homedir(), PATH: searchPath(dockerPath) }, timeout: timeoutFor() });
}

// Identity: this project's own running containers must publish every port the launcher uses.
function composePublished(app, compose) {
  const ports = new Set(String(compose('ps', '--status', 'running', '--format', PORTS_FORMAT, ...composeServices(app))).split(/\s+/).filter(Boolean).map(Number));
  return neededPorts(app).every(port => ports.has(port));
}

const runRecord = app => path.join(app.managerRoot, 'local/run', app.id + '.json');
// A process id can be reused. The start time recorded with it tells the two processes apart.
const processStart = (pid, execute) => { try { const text = execute('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { env: { LC_ALL: 'C', TZ: 'UTC' } }); return typeof text === 'string' ? text.trim() : ''; } catch { return ''; } };

// "starting" while a live launch holds the project lock, "running" while the project serves its port,
// "blocked" when the port is held by something else or is exposed, "unknown" when Docker cannot be
// asked, otherwise "stopped".
export function serviceState(app, dependencies = {}) {
  const execute = dependencies.run ?? run;
  if (app.launch.kind === 'file') return 'stopped';
  if (lockHeld(app.managerRoot, app.id, dependencies)) return 'starting';
  if (app.launch.kind === 'compose') {
    try { return composePublished(app, composeCommand(app, execute, () => 15000)) ? 'running' : 'stopped'; } catch { return 'unknown'; }
  }
  try { return (dependencies.ownsPort ?? ownsPort)(app.launch.port, app.checkout, execute, { allowNetwork: app.launch.allowNetwork === true }) ? 'running' : 'stopped'; }
  catch { return 'blocked'; }
}

// Stops only what belongs to the project: its Compose services, or processes whose working
// directory is inside the checkout. A process outside the project is never signalled.
export async function stopService(app, dependencies = {}) {
  const execute = dependencies.run ?? run, kill = dependencies.kill ?? ((pid, signal) => process.kill(pid, signal));
  if (app.launch.kind === 'file') return { stopped: false };
  if (app.launch.kind === 'compose') {
    composeCommand(app, execute)('stop', ...composeServices(app));
    logEvent(app.managerRoot, app.id, 'stopped');
    return { stopped: true };
  }
  const root = fs.realpathSync(app.checkout), targets = new Set();
  const belongs = pid => {
    try { const cwd = String(execute('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'])).split('\n').find(line => line.startsWith('n'))?.slice(1); return Boolean(cwd) && inside(root, fs.realpathSync(cwd)); }
    catch { return false; }
  };
  let listeners = [];
  try { listeners = listenerPids(app.launch.port, execute); } catch {}
  // Never 0 or 1: signalling 0 would reach this process's own group.
  for (const pid of listeners) if (/^\d+$/.test(pid) && Number(pid) > 1 && belongs(pid)) targets.add(Number(pid));
  // The recorded process leads its own group, so signalling the group also reaches its children.
  // It must still be the process this tool started: same start time, and still inside the checkout.
  try {
    const { pid, started } = JSON.parse(fs.readFileSync(runRecord(app), 'utf8'));
    if (Number.isSafeInteger(pid) && pid > 1 && typeof started === 'string' && started && processStart(pid, execute) === started && belongs(pid)) targets.add(-pid);
  } catch {}
  for (const pid of targets) { try { kill(pid, 'SIGTERM'); } catch {} }
  const deadline = Date.now() + (dependencies.timeoutMs ?? 5000);
  const remaining = () => { try { return listenerPids(app.launch.port, execute).filter(pid => targets.has(Number(pid))); } catch { return []; } };
  while (targets.size && remaining().length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, dependencies.pollMs ?? 200));
  for (const pid of remaining()) { try { kill(Number(pid), 'SIGKILL'); } catch {} }
  fs.rmSync(runRecord(app), { force: true });
  if (targets.size) logEvent(app.managerRoot, app.id, 'stopped', { processes: targets.size });
  return { stopped: targets.size > 0 };
}

// Opens the project's page and the rest of its workspace. When windows need placing, and the helper
// app is installed, the helper does the opening and placing; otherwise the launcher opens everything
// itself, and windows appear where their applications put them.
export function openWorkspace(app, target, { full = true, execute = run } = {}) {
  const helper = app.applicationsDir && path.join(app.applicationsDir, HELPER_NAME + '.app');
  if (hasPlacement(app) && helper && fs.existsSync(helper)) {
    const folder = path.join(app.managerRoot, 'local/place');
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const file = path.join(folder, `${Date.now()}-${process.pid}-${app.id}.json`);
    fs.writeFileSync(file, JSON.stringify({ id: app.id, target, full }), { mode: 0o600, flag: 'wx' });
    execute('/usr/bin/open', ['-g', helper]);
    return { helper: true };
  }
  const steps = planWorkspace(app, target, { full, browser: app.workspace?.browser ?? null });
  for (const step of steps) { try { execute(step.command, step.args); } catch (error) { if (step.kind === 'page' && step.target === target) throw error; } }
  return { helper: false, steps: steps.length };
}

// mode "open" is a click that launches the app, "reopen" a click on an app that is already open (only
// the project's page opens again), and "start" starts the service without opening anything.
export async function launchApplication(app, dependencies = {}) {
  const execute = dependencies.run ?? run, mode = dependencies.mode ?? 'open';
  const show = (target, full = mode === 'open') => (dependencies.openWorkspace ?? openWorkspace)(app, target, { full, execute });
  const release = acquireLock(app.managerRoot, app.id);
  if (!release) return { alreadyLaunching: true };
  const cleanup = () => { release(); process.exit(1); };
  process.once('SIGTERM', cleanup); process.once('SIGINT', cleanup);
  const note = (event, detail) => logEvent(app.managerRoot, app.id, event, detail);
  // The loading page opens at once, in the window the project's page will use.
  const loadingFactory = dependencies.loading === undefined ? (app.loadingPage === false ? null : startLoadingPage) : dependencies.loading;
  let child, loading = null;
  const beginLoading = async () => {
    if (mode === 'start' || !loadingFactory) return;
    try { loading = await loadingFactory(app); show(loading.url); } catch { loading?.close(); loading = null; }
  };
  const finish = async target => {
    if (mode === 'start') { note('started-in-background'); return { ready: target }; }
    if (loading) { loading.ready(target); await loading.settle(); }
    else show(target);
    note('opened', { target }); return { opened: target };
  };
  try {
    if (app.launch.kind === 'file') {
      const file = relativePath(app.checkout, app.launch.file, app.checkout, 'launch file');
      show(file); note('opened', { target: file }); return { opened: file };
    }
    if (app.launch.kind === 'url') { show(app.launch.url); note('opened', { target: app.launch.url }); return { opened: app.launch.url }; }
    const launch = app.launch, url = `http://127.0.0.1:${launch.port}${launch.route}`;
    if (launch.kind === 'compose') {
      const healthy = dependencies.probe ?? probe, target = launch.open === undefined ? url : openTarget(launch.open);
      // One deadline covers every Docker call and the wait, so a hung Docker cannot hold the launcher lock for minutes.
      const deadline = Date.now() + (dependencies.timeoutMs ?? 90000);
      const late = new Error(`${app.name} did not become ready before the startup timeout`);
      const compose = composeCommand(app, execute, () => { const left = deadline - Date.now(); if (left <= 0) throw late; return Math.min(60000, left); });
      const docker = (...args) => { try { return String(compose(...args)); } catch (error) { if (error === late) throw error; throw new Error(`${app.name} could not reach Docker; open Docker Desktop and retry`); } };
      const published = () => composePublished(app, docker);
      if (published()) note('reused');
      else {
        const exists = docker('ps', '-a', '-q', ...composeServices(app)).trim();
        if (!exists && !launch.create) throw new Error(`${app.name} has no containers yet; create them with Docker Compose and retry`);
        // Existing containers are only started. Creating them is an explicit opt-in, and even then nothing is built or pulled.
        const action = exists ? ['start'] : ['up', '-d', '--no-build', '--pull', 'never'];
        try { compose(...action, ...composeServices(app)); } catch (error) { if (error === late) throw error; throw new Error(`${app.name} could not be started; check Docker Desktop and retry`); }
        note('started', { containers: exists ? 'existing' : 'created' });
        await beginLoading();
      }
      while (Date.now() < deadline) {
        if (published() && await healthy(url)) return await finish(target);
        await new Promise(resolve => setTimeout(resolve, dependencies.pollMs ?? 350));
      }
      throw late;
    }
    const inspect = dependencies.ownsPort ?? ownsPort, healthy = dependencies.probe ?? probe;
    const checkPort = () => inspect(launch.port, app.checkout, execute, { allowNetwork: launch.allowNetwork === true });
    let failure, exited = false;
    if (checkPort()) note('reused');
    else {
      const fd = openLog(path.join(app.managerRoot, 'local/logs', app.id + '.log'));
      try {
        fs.writeSync(fd, `\n--- ${new Date().toISOString()} starting ${app.name}\n`);
        child = (dependencies.spawn ?? spawn)(app.tools.node, launch.args, { cwd: app.checkout, env: safeEnvironment(launch.env, app.checkout, os.homedir(), app.tools.node), detached: true, stdio: ['ignore', fd, fd] });
        child.once('error', () => { failure = true; }); child.once('exit', () => { exited = true; }); child.unref();
      } finally { fs.closeSync(fd); }
      if (child.pid) {
        try { fs.mkdirSync(path.dirname(runRecord(app)), { recursive: true, mode: 0o700 }); fs.writeFileSync(runRecord(app), JSON.stringify({ pid: child.pid, started: processStart(child.pid, execute), startedAt: new Date().toISOString() }), { mode: 0o600 }); } catch {}
      }
      note('started', { pid: child.pid });
      await beginLoading();
    }
    const deadline = Date.now() + (dependencies.timeoutMs ?? 90000);
    while (Date.now() < deadline) {
      if (failure || exited) throw new Error(`${app.name} exited before it was ready; inspect its local log`);
      if (checkPort() && await healthy(url)) {
        if (failure || exited) throw new Error(`${app.name} exited before it was ready`);
        if (!checkPort()) throw new Error(`${app.name} stopped before it could be opened`);
        return { ...(await finish(url)), pid: child?.pid };
      }
      await new Promise(resolve => setTimeout(resolve, dependencies.pollMs ?? 350));
    }
    throw new Error(`${app.name} did not become ready before the startup timeout; inspect its local log`);
  } catch (error) {
    // A service this launch started is not left behind half-ready or exposed.
    if (child?.pid && !dependencies.spawn) { try { process.kill(-child.pid, 'SIGTERM'); } catch {} }
    // Its record goes too, so a later stop cannot act on a process id that has since been reused.
    if (child) fs.rmSync(runRecord(app), { force: true });
    note('failed', { error: String(error.message).slice(0, 300) });
    if (loading) { loading.fail(error.message); await loading.settle(2000); }
    throw error;
  } finally { process.removeListener('SIGTERM', cleanup); process.removeListener('SIGINT', cleanup); release(); }
}
