#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { plistValue } from './plist.mjs';
import { readConfig, loadSettings, setDock, installApp, installHelper, installSettingsApp, syncLoginItems, updateDock, readDock, bundleId, plistRead, withSettingsLock, setAside, atomicJson, validateApplication, serviceState, stopService, launchApplication, listenerPids, isAttached, logEvent, run, PREFIX, HELPER_NAME, HELPER_ID, SETTINGS_NAME, SETTINGS_ID } from './core.mjs';
import { hasPlacement } from './workspace.mjs';
import { detectProject, freePort } from './detect.mjs';

const scripts = path.dirname(fileURLToPath(import.meta.url));
export const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
const USAGE = `Usage: macdock <command>   (or: node scripts/dock.mjs <command>)

Set up
  init                       create config/projects.json from the example
  ui [--no-open] [--install] open the control panel and first-run setup; --install adds a Mac Dock app
  detect PATH                suggest an entry for a project folder, without saving it
  add --from PATH [--id ID] [--name NAME] [--group NAME] [--icon PATH] [--github ...] [--no-dock]
  add --id ID --name NAME --checkout PATH (--script FILE --port N | --file FILE | --compose FILE --port N | --url URL)
      [--route /] [--icon PATH] [--group NAME] [--github OWNER/REPO] [--vercel TEAM/PROJECT] [--supabase REF] [--no-dock]
  remove --project ID [--stop]           take a project out of the configuration and the Dock
  rename --project ID --name NAME        rename a project and rebuild its app

Install
  plan                       check the configuration and list what would be installed
  apply                      build the apps and update the Dock (alias: install)
  order ID [ID ...]          put these projects first, in this order, in the configuration and the Dock
  spacer --project ID --before small|large|none
  set --project ID --dock true|false
  group --project ID --name NAME|none
  groups [all | NAME[,NAME...]]          show the groups, or choose which ones are pinned
  icon --project ID (--lucide NAME | --letter) [--background #hex] [--foreground #hex] [--scale 0.3-0.85] [--stroke 1-3] [--flat]
  icons [QUERY]              search Lucide icons by name or tag

Run
  open ID                    do what a Dock click does
  start ID | restart ID      start a service without opening anything, or stop and start it
  stop --project ID          stop a project's service
  status                     show what is installed, pinned and running
  ports                      list the ports projects use, and the next free one
  logs [ID] [--lines N]      show a project's service log, or launcher activity
  doctor                     check this machine and every project, in plain words
  uninstall [--project ID] [--stop] [--purge]   remove apps, Dock icons and permissions (npm run uninstall)

Add --json to any command for machine-readable output.`;

// Flags are "--name value", or bare for the names listed in `switches`. A flag is given once,
// and its value is never another flag, so a forgotten value cannot swallow the next option.
function parseFlags(args, allowed, switches = []) {
  const flags = {}, rest = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (!arg.startsWith('--')) { rest.push(arg); continue; }
    const name = arg.slice(2);
    if (Object.hasOwn(flags, name)) throw new Error(USAGE);
    if (switches.includes(name)) flags[name] = true;
    else if (allowed.includes(name) && index + 1 < args.length && !args[index + 1].startsWith('--')) flags[name] = args[++index];
    else throw new Error(USAGE);
  }
  return { flags, rest };
}

function tail(file, lines) {
  if (!fs.existsSync(file)) return '';
  const size = fs.statSync(file).size, length = Math.min(size, 256 * 1024), buffer = Buffer.alloc(length);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try { fs.readSync(fd, buffer, 0, length, size - length); } finally { fs.closeSync(fd); }
  let text = buffer.toString('utf8');
  if (size > length) text = text.slice(text.indexOf('\n') + 1);
  // A service writes what it likes to its log. Escape sequences and control characters are not replayed into the terminal.
  return text.replace(/\x1b\[[0-?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g, '').replace(/[\0-\x08\x0b-\x1f\x7f-\x9f]/g, '').split('\n').filter(Boolean).slice(-lines).join('\n');
}

const manifestPath = root => path.join(root, 'config/projects.json');

// Changes one project's entry under the settings lock. The changed entry is validated before saving.
export function editProject(root, id, change) {
  return withSettingsLock(root, () => {
    const { config, settings } = readConfig(root);
    const index = config.applications.findIndex(app => app?.id === id);
    if (index < 0) throw new Error(`Unknown project: ${id}`);
    const next = structuredClone(config.applications[index]);
    change(next, config);
    validateApplication(structuredClone(next), root, settings);
    if (config.applications.some((app, other) => other !== index && (app?.id === next.id || String(app?.name).toLowerCase() === next.name.toLowerCase()))) throw new Error(`A project with that id or name already exists: ${next.id}`);
    config.applications[index] = next;
    atomicJson(manifestPath(root), config);
    return next;
  });
}

// The app is stored by name: renaming sets the old bundle aside, and the next apply builds the new one.
export function renameProject(root, id, name, options = {}) {
  const before = readConfig(root).applications.find(app => app.id === id);
  editProject(root, id, app => { app.name = name; });
  const applicationsDir = options.applicationsDir ?? readConfig(root).settings.applicationsDir, removed = [];
  if (before && before.name !== name) {
    const old = path.join(applicationsDir, before.name + '.app');
    let identifier = '';
    try { identifier = plistRead(path.join(old, 'Contents/Info.plist'), options.run)?.CFBundleIdentifier; } catch {}
    if (identifier === bundleId(before)) { setAside(root, before.id, old); removed.push(old); }
  }
  return { removed };
}

export function addProject(root, entry) {
  return withSettingsLock(root, () => {
    const { config, settings } = readConfig(root);
    if (config.applications.some(app => app?.id === entry.id || String(app?.name).toLowerCase() === String(entry.name).toLowerCase())) throw new Error(`A project with that id or name already exists: ${entry.id}`);
    validateApplication(structuredClone(entry), root, settings);
    config.applications.push(entry);
    atomicJson(manifestPath(root), config);
    return entry;
  });
}

// Projects named first, in the order given; the rest keep their order after them.
export function reorder(root, ids) {
  return withSettingsLock(root, () => {
    const { config } = readConfig(root);
    const known = new Set(config.applications.map(app => app?.id));
    for (const id of ids) if (!known.has(id)) throw new Error(`Unknown project: ${id}`);
    if (new Set(ids).size !== ids.length) throw new Error('Each project may be listed once');
    const first = ids.map(id => config.applications.find(app => app?.id === id));
    config.applications = [...first, ...config.applications.filter(app => !ids.includes(app?.id))];
    atomicJson(manifestPath(root), config);
    return config.applications.map(app => app?.id);
  });
}

export function setSettings(root, change) {
  return withSettingsLock(root, () => {
    const { config } = readConfig(root);
    config.settings = { ...config.settings };
    change(config.settings);
    for (const key of Object.keys(config.settings)) if (config.settings[key] === undefined) delete config.settings[key];
    // Checked before saving: a mistake here would stop every launcher.
    loadSettings(config, root);
    atomicJson(manifestPath(root), config);
    return config.settings;
  });
}

// Groups and the ports projects use.
const groupsOf = (config, settings) => {
  const names = [...new Set(config.applications.map(app => app?.group).filter(group => typeof group === 'string'))].sort();
  return { groups: names, shown: settings.dockGroups ?? 'all' };
};

function portsInUse(execute) { return port => { try { return listenerPids(port, execute).length > 0; } catch { return true; } }; }

// Synchronous, except that commands which stop, start or download return a promise.
export function main(args = process.argv.slice(2), options = {}) {
  const root = options.root ?? path.dirname(scripts);
  // A pasted trailing comment reaches us as arguments in shells that do not treat # as a comment (zsh by default).
  // A value given to an option, such as a color, is not a comment.
  const comment = args.findIndex((arg, index) => arg.startsWith('#') && !(index > 0 && args[index - 1].startsWith('--')));
  if (comment >= 0) args = args.slice(0, comment);
  const [command = 'plan', ...rest] = args;
  const manifestFile = manifestPath(root);
  const execute = options.run ?? run;

  if (command === 'help' || command === '--help') return { usage: USAGE };
  if (command === 'init' && !rest.length) {
    // Never overwrites: an existing manifest is the user's saved configuration.
    try { fs.copyFileSync(path.join(root, 'config/projects.example.json'), manifestFile, fs.constants.COPYFILE_EXCL); }
    catch (error) { if (error.code === 'EEXIST') throw new Error('config/projects.json already exists; edit it directly'); throw error; }
    return { created: manifestFile };
  }
  if (command === 'set') {
    if (rest.length !== 4 || rest[0] !== '--project' || rest[2] !== '--dock' || !['true', 'false'].includes(rest[3])) throw new Error('Usage: dock.mjs set --project ID --dock true|false');
    setDock(root, rest[1], rest[3] === 'true');
    return { project: rest[1], dock: rest[3] === 'true' };
  }
  if (command === 'detect') {
    if (rest.length !== 1) throw new Error(USAGE);
    const { config } = readConfig(root);
    const taken = new Set(config.applications.map(app => app?.launch?.port).filter(Number.isInteger));
    return detectProject(path.resolve(rest[0].replace(/^~(?=\/|$)/, process.env.HOME ?? '')), { taken, inUse: options.inUse ?? portsInUse(execute) });
  }
  if (command === 'add') {
    const { flags, rest: extra } = parseFlags(rest, ['id', 'name', 'checkout', 'script', 'file', 'compose', 'url', 'port', 'route', 'icon', 'group', 'github', 'vercel', 'supabase', 'from'], ['no-dock']);
    let entry;
    if (flags.from !== undefined) {
      if (extra.length || ['checkout', 'script', 'file', 'compose', 'url', 'port'].some(name => flags[name] !== undefined)) throw new Error(USAGE);
      const detected = main(['detect', flags.from], options);
      if (!detected.entry.launch) throw new Error(detected.notes.at(-1));
      entry = { ...detected.entry, ...(flags.id ? { id: flags.id } : {}), ...(flags.name ? { name: flags.name } : {}) };
    } else {
      const kinds = ['script', 'file', 'compose', 'url'].filter(name => flags[name] !== undefined);
      if (extra.length || !flags.id || !flags.name || !flags.checkout || kinds.length !== 1) throw new Error(USAGE);
      const port = Number(flags.port), route = flags.route ?? '/';
      const launch = kinds[0] === 'file' ? { kind: 'file', file: flags.file }
        : kinds[0] === 'url' ? { kind: 'url', url: flags.url }
        : kinds[0] === 'compose' ? { kind: 'compose', file: flags.compose, port, route }
        : { kind: 'process', command: 'node', args: [flags.script], port, route, env: { HOST: '127.0.0.1', PORT: String(port) } };
      entry = { id: flags.id, name: flags.name, enabled: true, dock: true, checkout: flags.checkout, icon: 'resources/default.icns', launch };
    }
    if (flags['no-dock']) entry.dock = false;
    if (flags.icon) entry.icon = flags.icon;
    if (flags.group) entry.group = flags.group;
    const links = { ...entry.links, ...Object.fromEntries(['github', 'vercel', 'supabase'].filter(name => flags[name]).map(name => [name, flags[name]])) };
    if (Object.keys(links).length) entry.links = links;
    addProject(root, entry);
    return { added: entry, next: 'macdock apply' };
  }
  if (command === 'logs') {
    const { flags, rest: ids } = parseFlags(rest, ['lines']);
    const lines = Number(flags.lines ?? 40);
    if (ids.length > 1 || !Number.isInteger(lines) || lines < 1 || lines > 5000) throw new Error(USAGE);
    if (ids[0] !== undefined && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(ids[0])) throw new Error(`Unknown project: ${ids[0]}`);
    const file = path.join(root, 'local/logs', ids[0] ? ids[0] + '.log' : 'launcher.jsonl');
    return { file, text: tail(file, lines) || 'Nothing has been logged yet.' };
  }
  if (command === 'order') {
    if (!rest.length) throw new Error(USAGE);
    return { order: reorder(root, rest), next: 'macdock apply' };
  }
  if (command === 'spacer') {
    const { flags, rest: extra } = parseFlags(rest, ['project', 'before']);
    if (extra.length || !flags.project || !['small', 'large', 'none'].includes(flags.before)) throw new Error(USAGE);
    editProject(root, flags.project, app => { if (flags.before === 'none') delete app.spacerBefore; else app.spacerBefore = flags.before; });
    return { project: flags.project, spacerBefore: flags.before, next: 'macdock apply' };
  }
  if (command === 'group') {
    const { flags, rest: extra } = parseFlags(rest, ['project', 'name']);
    if (extra.length || !flags.project || !flags.name) throw new Error(USAGE);
    editProject(root, flags.project, app => { if (flags.name === 'none') delete app.group; else app.group = flags.name; });
    return { project: flags.project, group: flags.name === 'none' ? null : flags.name };
  }
  if (command === 'groups') {
    if (rest.length > 1) throw new Error(USAGE);
    if (rest.length) {
      const chosen = rest[0] === 'all' ? undefined : rest[0].split(',').map(name => name.trim()).filter(Boolean);
      withSettingsLock(root, () => {
        const { config } = readConfig(root);
        config.settings = { ...config.settings, dockGroups: chosen };
        if (!chosen) delete config.settings.dockGroups;
        atomicJson(manifestFile, config);
      });
    }
    const { config, settings } = readConfig(root);
    return { ...groupsOf(config, settings), ...(rest.length ? { next: 'macdock apply' } : {}) };
  }
  if (command === 'rename') {
    const { flags, rest: extra } = parseFlags(rest, ['project', 'name']);
    if (extra.length || !flags.project || !flags.name) throw new Error(USAGE);
    const { removed } = renameProject(root, flags.project, flags.name, options);
    return { project: flags.project, name: flags.name, removed, ...main(['apply'], options) };
  }
  if (command === 'ports') {
    const { applications } = readConfig(root);
    const inUse = options.inUse ?? portsInUse(execute), taken = new Set(applications.map(app => app.launch.port).filter(Number.isInteger));
    const used = applications.filter(app => Number.isInteger(app.launch.port)).map(app => ({ id: app.id, port: app.launch.port, listening: inUse(app.launch.port) }));
    const counts = used.reduce((map, item) => map.set(item.port, (map.get(item.port) ?? 0) + 1), new Map());
    return { ports: used.map(item => ({ ...item, shared: counts.get(item.port) > 1 })), nextFree: freePort(3000, taken, inUse) };
  }
  if (command === 'icons') {
    if (rest.length > 1) throw new Error(USAGE);
    return import('./icons.mjs').then(async ({ lucideCatalog, searchCatalog }) => ({ query: rest[0] ?? '', icons: searchCatalog(await lucideCatalog(root, { fetcher: options.fetch }), rest[0] ?? '', 60) }));
  }
  if (command === 'icon') {
    const { flags, rest: extra } = parseFlags(rest, ['project', 'lucide', 'background', 'foreground', 'scale', 'stroke'], ['letter', 'flat']);
    if (extra.length || !flags.project || Boolean(flags.lucide) === Boolean(flags.letter)) throw new Error(USAGE);
    const app = readConfig(root).config.applications.find(item => item?.id === flags.project);
    if (!app) throw new Error(`Unknown project: ${flags.project}`);
    return import('./icons.mjs').then(async ({ makeProjectIcon }) => {
      const made = await makeProjectIcon(root, app, { lucide: flags.lucide, letter: flags.letter, background: flags.background, foreground: flags.foreground, scale: flags.scale, stroke: flags.stroke, gradient: !flags.flat, fetcher: options.fetch, render: options.renderIcon });
      editProject(root, app.id, entry => { entry.icon = made.icon; });
      return { project: app.id, icon: made.icon, next: 'macdock apply' };
    });
  }
  if (command === 'ui') {
    const { flags, rest: extra } = parseFlags(rest, [], ['open', 'install', 'no-open']);
    if (extra.length) throw new Error(USAGE);
    if (flags.install) {
      const { settings } = readConfig(root);
      const built = (options.installSettingsApp ?? installSettingsApp)(root, settings.applicationsDir, scripts, settings.node, options.run);
      const pinned = pinApp(settings.applicationsDir, SETTINGS_NAME, SETTINGS_ID, options);
      return { installed: built.bundle, pinned };
    }
    // The control panel is the way in for people who would rather not use a terminal, so it starts from
    // the example configuration when there is none yet, as init would. First-run setup takes it from there.
    if (!fs.existsSync(manifestFile)) fs.copyFileSync(path.join(root, 'config/projects.example.json'), manifestFile, fs.constants.COPYFILE_EXCL);
    return import('./ui.mjs').then(({ startUi }) => startUi(root, { open: !flags['no-open'], ...options, cli: { main, editProject, addProject, reorder, setSettings, renameProject } }));
  }

  const known = ['plan', 'status', 'install', 'apply', 'uninstall', 'doctor', 'stop', 'open', 'start', 'restart', 'remove'];
  if (!known.includes(command)) throw new Error(USAGE);
  const positional = ['open', 'start', 'restart'].includes(command);
  const { flags, rest: extra } = parseFlags(rest, ['uninstall', 'stop', 'remove'].includes(command) ? ['project'] : [], command === 'uninstall' ? ['stop', 'purge'] : command === 'remove' ? ['stop'] : []);
  if ((positional ? extra.length !== 1 : extra.length) || (['stop', 'remove'].includes(command) && !flags.project)) throw new Error(USAGE);

  const { applications, problems, settings } = readConfig(root);
  const applicationsDir = options.applicationsDir ?? settings.applicationsDir;
  const bundleOf = app => path.join(applicationsDir, app.name + '.app');
  const summarize = list => list.map(app => ({ id: app.id, name: app.name, kind: app.launch.kind, enabled: app.enabled, dock: app.dock, checkout: app.checkout, icon: app.icon, iconExists: fs.existsSync(app.icon), bundle: bundleOf(app), ...(app.group ? { group: app.group } : {}), ...(app.hiddenByGroup ? { hiddenByGroup: true } : {}), ...(app.spacerBefore ? { spacerBefore: app.spacerBefore } : {}) }));
  const owned = bundle => { try { return String(plistRead(path.join(bundle, 'Contents/Info.plist'), options.run).CFBundleIdentifier ?? ''); } catch { return ''; } };
  const state = app => (options.serviceState ?? serviceState)(app, { run: options.run });
  const selected = id => { const app = applications.find(item => item.id === id); if (!app) throw new Error(`Unknown project: ${id}`); return app; };
  const withProblems = result => problems.length ? { ...result, problems } : result;

  if (command === 'plan') return withProblems({ applications: summarize(applications) });
  if (command === 'status') {
    const dock = (options.readDock ?? readDock)(options.run)['persistent-apps'] ?? [];
    return withProblems({ applications: summarize(applications).map((summary, index) => {
      const app = applications[index];
      const count = dock.filter(tile => tile?.['tile-data']?.['bundle-identifier'] === bundleId(app)).length;
      return { ...summary, installed: fs.existsSync(summary.bundle) && owned(summary.bundle) === bundleId(app), pinned: count > 0, dockTiles: count, ...(['file', 'url'].includes(app.launch.kind) ? {} : { port: app.launch.port, lifecycle: isAttached(app) ? 'attached' : 'detached', service: state(app) }) };
    }) });
  }
  if (command === 'doctor') {
    const checks = [], check = (ok, name, detail = '') => checks.push({ ok, name, detail });
    const [major, minor] = process.versions.node.split('.').map(Number);
    check(major > 22 || (major === 22 && minor >= 13), `Node.js ${process.versions.node}`, 'Node.js 22.13 or newer is required');
    check((options.platform ?? process.platform) === 'darwin', 'Running on macOS', 'Installing Dock apps requires macOS');
    for (const tool of ['/usr/bin/osacompile', '/usr/bin/plutil', '/usr/bin/codesign', '/usr/bin/defaults', '/usr/sbin/lsof']) check(fs.existsSync(tool), `Found ${tool}`, 'This macOS tool is missing');
    check(true, `Launchers will use ${settings.node}`);
    check(true, `Projects may live in: ${settings.projectRoots.join(', ')}`);
    if (applications.some(app => app.enabled && app.launch.kind === 'compose')) check(Boolean(settings.docker), settings.docker ? `Found Docker at ${settings.docker}` : 'Docker was not found', 'Install Docker Desktop or set settings.docker');
    if (applications.some(app => app.enabled && hasPlacement(app))) check(fs.existsSync(path.join(applicationsDir, HELPER_NAME + '.app')), `${HELPER_NAME} is installed, for window positions`, 'Run apply. Then allow Mac Dock Helper in System Settings > Privacy & Security > Accessibility');
    for (const problem of problems) check(false, `Project ${problem.id}`, problem.error);
    const ports = new Map();
    for (const app of applications) if (app.enabled && Number.isInteger(app.launch.port)) ports.set(app.launch.port, [...(ports.get(app.launch.port) ?? []), app.id]);
    for (const [port, ids] of ports) if (ids.length > 1) check(false, `Port ${port}`, `used by ${ids.join(' and ')}; give each project its own port (macdock ports shows a free one)`);
    for (const app of applications) {
      const issues = [];
      if (app.enabled && !fs.existsSync(app.icon)) issues.push(`icon is missing: ${app.icon}`);
      if (app.enabled && !(fs.existsSync(bundleOf(app)) && owned(bundleOf(app)) === bundleId(app))) issues.push('not installed yet; run apply');
      const service = ['file', 'url'].includes(app.launch.kind) ? null : state(app);
      if (service === 'blocked') issues.push(`port ${app.launch.port} is held by another program or is open to the network`);
      check(!issues.length, `Project ${app.id}${service ? ` (${service})` : ''}`, issues.join('; '));
    }
    if (fs.existsSync(applicationsDir)) {
      const names = new Set(applications.map(app => app.name + '.app'));
      const orphans = fs.readdirSync(applicationsDir).filter(name => name.endsWith('.app') && !names.has(name) && owned(path.join(applicationsDir, name)).startsWith(PREFIX));
      check(!orphans.length, 'No leftover launcher apps', orphans.length ? `${orphans.join(', ')}; remove with: macdock uninstall` : '');
    }
    const locks = path.join(root, 'local/locks');
    const stale = fs.existsSync(locks) ? fs.readdirSync(locks).filter(name => { try { return Date.now() - fs.statSync(path.join(locks, name)).mtimeMs > 5 * 60 * 1000; } catch { return false; } }) : [];
    check(!stale.length && !fs.existsSync(path.join(root, 'config/.dock-apps-settings.lock')), 'No stale locks', 'Remove leftover folders in local/locks/ and config/.dock-apps-settings.lock');
    return { ok: checks.every(item => item.ok), checks };
  }
  if (command === 'stop') {
    const app = selected(flags.project);
    return Promise.resolve((options.stopService ?? stopService)(app, { run: options.run })).then(outcome => ({ project: app.id, ...outcome }));
  }
  if (positional) {
    const app = selected(extra[0]);
    if (!app.enabled) throw new Error('This project is disabled');
    const launch = options.launchApplication ?? launchApplication;
    const go = () => launch(app, { run: options.run, mode: command === 'open' ? 'open' : 'start' }).then(outcome => ({ project: app.id, ...outcome }));
    if (command !== 'restart') return go();
    return Promise.resolve((options.stopService ?? stopService)(app, { run: options.run })).then(go);
  }

  if ((options.platform ?? process.platform) !== 'darwin') throw new Error('Installing Dock apps requires macOS');
  (options.checkTools ?? (() => {
    for (const file of [settings.node, '/usr/bin/osacompile', '/usr/bin/plutil', '/usr/bin/codesign', '/usr/bin/defaults', '/usr/bin/killall', '/usr/bin/open', '/usr/sbin/lsof']) fs.accessSync(file, fs.constants.X_OK);
  }))();
  const loginItems = options.syncLoginItems ?? syncLoginItems;

  if (command === 'uninstall' || command === 'remove') {
    if (flags.purge && flags.project) throw new Error('--purge removes all local logs and backups, so it cannot be combined with --project');
    // Purging deletes folders, so it only ever follows a real local/ folder inside this checkout.
    const local = path.join(root, 'local');
    if (flags.purge && fs.lstatSync(local, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('local is a symbolic link; --purge only deletes folders inside this checkout');
    // `remove` also takes the project out of the configuration, even when the entry has a problem.
    const listed = flags.project && applications.find(item => item.id === flags.project);
    if (command === 'remove' && !listed && !problems.some(problem => problem.id === flags.project)) throw new Error(`Unknown project: ${flags.project}`);
    const targets = flags.project ? (listed ? [listed] : []) : applications;
    const result = { removed: [] };
    // Services are stopped before the lock is taken, so a slow stop never blocks other commands.
    const stopAll = async () => {
      result.stopped = [];
      for (const app of targets) { try { if ((await (options.stopService ?? stopService)(app, { run: options.run })).stopped) result.stopped.push(app.id); } catch {} }
    };
    const finish = () => withSettingsLock(root, () => {
      // Only bundles this tool built are touched, and they are moved to local/backups rather than deleted.
      // Privacy permissions (Accessibility, Automation and the rest) are cleared first: macOS finds an app
      // by its bundle identifier only while the app is still there, so after the move it would be too late.
      // tccutil finds an app through LaunchServices, which knows an app only once it has been opened or
      // registered, so each bundle is registered first. Its backup is a zip archive, which macOS does not register.
      const register = options.registerApp ?? ((bundle, on) => (options.run ?? run)(LSREGISTER, [on ? '-f' : '-u', bundle]));
      const reset = options.resetPermissions ?? (identifier => (options.run ?? run)('/usr/bin/tccutil', ['reset', 'All', identifier]));
      const remove = (id, bundle) => {
        const identifier = owned(bundle);
        if (identifier) {
          try { register(bundle, true); } catch {}
          try { reset(identifier); (result.permissionsReset ??= []).push(identifier); } catch { (result.permissionsNotReset ??= []).push(identifier); }
        }
        setAside(root, id, bundle); result.removed.push(bundle); logEvent(root, id, 'uninstalled', { bundle });
      };
      for (const app of targets) if (fs.existsSync(bundleOf(app)) && owned(bundleOf(app)) === bundleId(app)) remove(app.id, bundleOf(app));
      if (!flags.project && fs.existsSync(applicationsDir)) {
        // A full uninstall also clears launchers left behind by renamed or deleted projects, and the helper and settings apps.
        for (const name of fs.readdirSync(applicationsDir).filter(name => name.endsWith('.app'))) {
          const identifier = owned(path.join(applicationsDir, name));
          if (identifier.startsWith(PREFIX)) remove(identifier.slice(PREFIX.length).replace(/[^a-z0-9-]/g, '') || 'unknown', path.join(applicationsDir, name));
          else if (identifier === HELPER_ID || identifier === SETTINGS_ID) remove(identifier === HELPER_ID ? 'helper' : 'settings', path.join(applicationsDir, name));
        }
      }
      // A full uninstall also closes a running control panel, which would otherwise keep serving.
      if (!flags.project) {
        const record = path.join(local, 'ui.json');
        try {
          const { pid } = JSON.parse(fs.readFileSync(record, 'utf8'));
          const command = String((options.run ?? run)('/bin/ps', ['-o', 'command=', '-p', String(pid)]));
          if (Number.isInteger(pid) && pid > 1 && /dock\.mjs ui\b/.test(command)) { (options.kill ?? process.kill)(pid, 'SIGTERM'); result.panelClosed = true; }
        } catch {}
        fs.rmSync(record, { force: true });
      }
      const desired = applications.map(app => targets.includes(app) ? { ...app, dock: false } : app);
      result.dockChanged = (options.updateDock ?? updateDock)(desired, applicationsDir, options.run, { removeOrphans: !flags.project });
      const remaining = applications.filter(app => !targets.includes(app));
      const items = loginItems(remaining, applicationsDir);
      if (items.length) result.loginItems = items;
      if (command === 'remove') {
        const { config } = readConfig(root);
        config.applications = config.applications.filter(app => app?.id !== flags.project);
        atomicJson(manifestFile, config);
        result.project = flags.project;
      }
      if (flags.purge) {
        result.purged = ['backups', 'logs', 'locks', 'run', 'place', 'cache', 'setup-done'].map(name => path.join(local, name)).filter(folder => fs.lstatSync(folder, { throwIfNoEntry: false }));
        for (const folder of result.purged) fs.rmSync(folder, { recursive: true, force: true });
      }
      return result;
    });
    return flags.stop ? stopAll().then(finish) : finish();
  }

  return withSettingsLock(root, () => {
    const current = readConfig(root), found = [...current.problems];
    // Preflight every icon before modifying any installed bundle. A project without one is reported and skipped.
    const enabled = current.applications.filter(app => {
      if (!app.enabled) return false;
      try { fs.accessSync(app.icon, fs.constants.R_OK); return true; } catch { found.push({ id: app.id, error: `icon is missing: ${app.icon}` }); return false; }
    });
    const installed = enabled.map(app => (options.installApp ?? installApp)(app, applicationsDir, scripts, options.run));
    const result = { applications: summarize(current.applications), installed };
    // The helper is built only when a project places its windows.
    if (enabled.some(hasPlacement)) result.helper = (options.installHelper ?? installHelper)(root, applicationsDir, scripts, current.settings.node, options.run).bundle;
    // A Mac Dock app that is already installed is refreshed too, so it picks up a new icon or Node path.
    // Its fingerprint makes this a no-op when nothing changed.
    if (owned(path.join(applicationsDir, SETTINGS_NAME + '.app')) === SETTINGS_ID) (options.installSettingsApp ?? installSettingsApp)(root, applicationsDir, scripts, current.settings.node, options.run);
    result.dockChanged = (options.updateDock ?? updateDock)(current.applications, applicationsDir, options.run);
    const items = loginItems(current.applications, applicationsDir);
    if (items.length) result.loginItems = items;
    return found.length ? { ...result, problems: found } : result;
  });
}

// Adds an app that is not a project launcher, such as the Mac Dock control panel, to the end of the Dock.
export function pinApp(applicationsDir, name, identifier, options = {}) {
  const execute = options.run ?? run;
  const dock = (options.readDock ?? readDock)(execute)['persistent-apps'] ?? [];
  if (dock.some(tile => tile?.['tile-data']?.['bundle-identifier'] === identifier)) return false;
  const file = path.join(applicationsDir, name + '.app');
  const tile = { 'tile-type': 'file-tile', 'tile-data': { 'bundle-identifier': identifier, 'file-label': name, 'file-type': 41, 'file-data': { _CFURLString: new URL('file://' + file.split('/').map(encodeURIComponent).join('/')).href + '/', _CFURLStringType: 15 } } };
  // Same targeted write as updateDock: this one preference key, then a Dock restart.
  execute('/usr/bin/defaults', ['write', 'com.apple.dock', 'persistent-apps', '-array', ...[...dock, tile].map(plistValue)]);
  execute('/usr/bin/killall', ['Dock']);
  return true;
}

// Plain text for people. --json prints the result as it is.
const pad = (text, width) => String(text).padEnd(width);
function table(rows, columns) {
  const widths = columns.map(([label, get]) => Math.max(label.length, ...rows.map(row => String(get(row) ?? '').length)));
  return [columns.map(([label], index) => pad(label, widths[index])).join('  '), ...rows.map(row => columns.map(([, get], index) => pad(get(row) ?? '', widths[index])).join('  '))].join('\n').replace(/ +$/gm, '');
}

export function format(command, result) {
  if (command === 'logs') return result.text;
  if (command === 'help' || command === '--help') return result.usage;
  if (command === 'doctor') return result.checks.map(item => `${item.ok ? 'ok  ' : 'FIX '} ${item.name}${!item.ok && item.detail ? `: ${item.detail}` : ''}`).join('\n') + (result.ok ? '\n\nEverything looks good.' : '\n\nSome items need attention.');
  const lines = [];
  if (result.applications) {
    const columns = [['PROJECT', app => app.id], ['NAME', app => app.name], ['KIND', app => app.kind], ['DOCK', app => app.hiddenByGroup ? 'hidden (group)' : app.dock ? (app.pinned === false ? 'not pinned' : 'yes') : 'no']];
    if (result.applications.some(app => app.group)) columns.push(['GROUP', app => app.group ?? '']);
    if (result.applications.some(app => 'service' in app)) columns.push(['PORT', app => app.port ?? ''], ['SERVICE', app => app.service ?? '']);
    if (result.applications.some(app => 'installed' in app)) columns.push(['INSTALLED', app => app.installed ? 'yes' : 'no']);
    if (!result.applications.length) lines.push('No projects yet. Add one with: macdock add --from ~/code/my-project');
    else lines.push(table(result.applications.map(app => ({ ...app, kind: app.enabled ? app.kind : `${app.kind} (disabled)` })), columns));
    if (command === 'apply' || command === 'install' || command === 'rename') {
      lines.push('', `Built ${result.installed.length} app${result.installed.length === 1 ? '' : 's'}${result.helper ? ' and the helper' : ''}. ${result.dockChanged ? 'The Dock was updated.' : 'The Dock already matched.'}`);
    }
  }
  if (result.problems?.length) lines.push('', 'Problems (these projects were skipped):', ...result.problems.map(problem => `  ${problem.id}: ${problem.error}`));
  if (result.ports) lines.push(table(result.ports, [['PROJECT', item => item.id], ['PORT', item => item.port], ['LISTENING', item => item.listening ? 'yes' : 'no'], ['NOTE', item => item.shared ? 'shared with another project' : '']]), '', `Next free port: ${result.nextFree}`);
  if (result.groups) lines.push(result.groups.length ? `Groups: ${result.groups.join(', ')}` : 'No groups yet. Set one with: macdock group --project ID --name work', `Pinned: ${Array.isArray(result.shown) ? result.shown.join(', ') : 'all groups'}`);
  if (result.icons) lines.push(result.icons.length ? result.icons.join('  ') : 'No icons match.', '', 'Preview them at https://lucide.dev/icons');
  if (result.entry) lines.push(JSON.stringify(result.entry, null, 2), '', ...result.notes.map(note => `- ${note}`), '', 'Save it with: macdock add --from ' + result.entry.checkout);
  if (result.added) lines.push(`Added ${result.added.name} (${result.added.id}).`);
  if (result.order) lines.push(`Order: ${result.order.join(', ')}`);
  if (result.project && command === 'remove') lines.push(`Removed ${result.project} from config/projects.json.`);
  if (result.panelClosed) lines.push('Closed the control panel.');
  if (result.permissionsReset?.length) lines.push(`Cleared macOS privacy permissions for ${result.permissionsReset.length} app${result.permissionsReset.length === 1 ? '' : 's'}.`);
  if (result.permissionsNotReset?.length) lines.push(`Could not clear privacy permissions for ${result.permissionsNotReset.join(', ')}. Remove them in System Settings > Privacy & Security.`);
  if (result.removed && command !== 'rename') lines.push(result.removed.length ? `Set aside ${result.removed.length} app${result.removed.length === 1 ? '' : 's'} in local/backups.` : command === 'remove' ? 'It had no app installed.' : 'No apps to remove.');
  if (result.opened) lines.push(`Opened ${result.opened}`);
  if (result.ready) lines.push(`Running at ${result.ready}`);
  if (result.alreadyLaunching) lines.push('A launch is already in progress.');
  if (result.stopped === true) lines.push('Stopped.'); else if (result.stopped === false) lines.push('Nothing was running.');
  if (result.icon) lines.push(`Icon saved to ${result.icon}.`);
  if (result.url) lines.push(`Mac Dock is open at ${result.url}`, 'Press Control-C to stop it.');
  if (result.installed && typeof result.installed === 'string') lines.push(`Installed ${result.installed}${result.pinned ? ' and pinned it to the Dock' : ''}.`);
  if (result.created) lines.push(`Created ${result.created}`);
  if (result.next) lines.push('', `Next: ${result.next}`);
  return lines.length ? lines.join('\n') : JSON.stringify(result, null, 2);
}

const invoked = () => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (process.argv[1] && invoked()) {
  const argv = process.argv.slice(2), json = argv.includes('--json'), args = argv.filter(arg => arg !== '--json');
  try {
    const result = await main(args);
    if (result?.server) { if (!json) console.log(format(args[0], result)); else console.log(JSON.stringify({ url: result.url })); }
    else console.log(json ? JSON.stringify(result, null, 2) : format(args[0] ?? 'plan', result));
    if (result?.problems?.length || result?.ok === false) process.exitCode = 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
