#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readConfig, loadConfig, setDock, installApp, updateDock, readDock, bundleId, plistRead, withSettingsLock, setAside, atomicJson, validateApplication, serviceState, stopService, isAttached, logEvent, PREFIX } from './core.mjs';

const scripts = path.dirname(fileURLToPath(import.meta.url));
const USAGE = `Usage: dock.mjs <command>
  init                       create config/projects.json from the example
  plan                       check the configuration and list what would be installed
  apply                      build the apps and update the Dock (alias: install)
  status                     show what is installed, pinned and running
  doctor                     check this machine and every project, in plain words
  add --id ID --name NAME --checkout PATH (--script FILE --port N | --file FILE | --compose FILE --port N)
      [--route /] [--icon PATH] [--no-dock]
  set --project ID --dock true|false
  logs [ID] [--lines N]      show a project's service log, or launcher activity
  stop --project ID          stop a project's service
  uninstall [--project ID] [--stop] [--purge]`;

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

// Synchronous, except that stopping a service returns a promise.
export function main(args = process.argv.slice(2), options = {}) {
  const root = options.root ?? path.dirname(scripts);
  // A pasted trailing comment reaches us as arguments in shells that do not treat # as a comment (zsh by default).
  if (args.some(arg => arg === '#' || arg.startsWith('#'))) args = args.slice(0, args.findIndex(arg => arg.startsWith('#')));
  const [command = 'plan', ...rest] = args;
  const manifestFile = path.join(root, 'config/projects.json');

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
  if (command === 'add') {
    const { flags, rest: extra } = parseFlags(rest, ['id', 'name', 'checkout', 'script', 'file', 'compose', 'port', 'route', 'icon'], ['no-dock']);
    const kinds = ['script', 'file', 'compose'].filter(name => flags[name] !== undefined);
    if (extra.length || !flags.id || !flags.name || !flags.checkout || kinds.length !== 1) throw new Error(USAGE);
    const port = Number(flags.port), route = flags.route ?? '/';
    const launch = kinds[0] === 'file' ? { kind: 'file', file: flags.file }
      : kinds[0] === 'compose' ? { kind: 'compose', file: flags.compose, port, route }
      : { kind: 'process', command: 'node', args: [flags.script], port, route, env: { HOST: '127.0.0.1', PORT: String(port) } };
    const entry = { id: flags.id, name: flags.name, enabled: true, dock: !flags['no-dock'], checkout: flags.checkout, icon: flags.icon ?? 'resources/default.icns', launch };
    return withSettingsLock(root, () => {
      const { config, settings } = readConfig(root);
      if (config.applications.some(app => app?.id === entry.id || String(app?.name).toLowerCase() === entry.name.toLowerCase())) throw new Error(`A project with that id or name already exists: ${entry.id}`);
      validateApplication(entry, root, settings);
      config.applications.push(entry);
      atomicJson(manifestFile, config);
      return { added: entry, next: 'node scripts/dock.mjs apply' };
    });
  }
  if (command === 'logs') {
    const { flags, rest: ids } = parseFlags(rest, ['lines']);
    const lines = Number(flags.lines ?? 40);
    if (ids.length > 1 || !Number.isInteger(lines) || lines < 1 || lines > 5000) throw new Error(USAGE);
    if (ids[0] !== undefined && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(ids[0])) throw new Error(`Unknown project: ${ids[0]}`);
    const file = path.join(root, 'local/logs', ids[0] ? ids[0] + '.log' : 'launcher.jsonl');
    return { file, text: tail(file, lines) || 'Nothing has been logged yet.' };
  }

  const known = ['plan', 'status', 'install', 'apply', 'uninstall', 'doctor', 'stop'];
  if (!known.includes(command)) throw new Error(USAGE);
  const { flags, rest: extra } = parseFlags(rest, ['uninstall', 'stop'].includes(command) ? ['project'] : [], command === 'uninstall' ? ['stop', 'purge'] : []);
  if (extra.length || (command === 'stop' && !flags.project)) throw new Error(USAGE);

  const { applications, problems, settings } = readConfig(root);
  const applicationsDir = options.applicationsDir ?? settings.applicationsDir;
  const bundleOf = app => path.join(applicationsDir, app.name + '.app');
  const summarize = list => list.map(app => ({ id: app.id, name: app.name, kind: app.launch.kind, enabled: app.enabled, dock: app.dock, checkout: app.checkout, icon: app.icon, iconExists: fs.existsSync(app.icon), bundle: bundleOf(app) }));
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
      return { ...summary, installed: fs.existsSync(summary.bundle) && owned(summary.bundle) === bundleId(app), pinned: count > 0, dockTiles: count, ...(app.launch.kind === 'file' ? {} : { port: app.launch.port, lifecycle: isAttached(app) ? 'attached' : 'detached', service: state(app) }) };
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
    for (const problem of problems) check(false, `Project ${problem.id}`, problem.error);
    for (const app of applications) {
      const issues = [];
      if (app.enabled && !fs.existsSync(app.icon)) issues.push(`icon is missing: ${app.icon}`);
      if (app.enabled && !(fs.existsSync(bundleOf(app)) && owned(bundleOf(app)) === bundleId(app))) issues.push('not installed yet; run apply');
      const service = app.launch.kind === 'file' ? null : state(app);
      if (service === 'blocked') issues.push(`port ${app.launch.port} is held by another program or is open to the network`);
      check(!issues.length, `Project ${app.id}${service ? ` (${service})` : ''}`, issues.join('; '));
    }
    if (fs.existsSync(applicationsDir)) {
      const names = new Set(applications.map(app => app.name + '.app'));
      const orphans = fs.readdirSync(applicationsDir).filter(name => name.endsWith('.app') && !names.has(name) && owned(path.join(applicationsDir, name)).startsWith(PREFIX));
      check(!orphans.length, 'No leftover launcher apps', orphans.length ? `${orphans.join(', ')}; remove with: node scripts/dock.mjs uninstall` : '');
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

  if ((options.platform ?? process.platform) !== 'darwin') throw new Error('Installing Dock apps requires macOS');
  (options.checkTools ?? (() => {
    for (const file of [settings.node, '/usr/bin/osacompile', '/usr/bin/plutil', '/usr/bin/codesign', '/usr/bin/defaults', '/usr/bin/killall', '/usr/bin/open', '/usr/sbin/lsof']) fs.accessSync(file, fs.constants.X_OK);
  }))();

  if (command === 'uninstall') {
    if (flags.purge && flags.project) throw new Error('--purge removes all local logs and backups, so it cannot be combined with --project');
    // Purging deletes folders, so it only ever follows a real local/ folder inside this checkout.
    const local = path.join(root, 'local');
    if (flags.purge && fs.lstatSync(local, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('local is a symbolic link; --purge only deletes folders inside this checkout');
    const targets = flags.project ? [selected(flags.project)] : applications;
    const result = { removed: [] };
    // Services are stopped before the lock is taken, so a slow stop never blocks other commands.
    const stopAll = async () => {
      result.stopped = [];
      for (const app of targets) { try { if ((await (options.stopService ?? stopService)(app, { run: options.run })).stopped) result.stopped.push(app.id); } catch {} }
    };
    const finish = () => withSettingsLock(root, () => {
      // Only bundles this tool built are touched, and they are moved to local/backups rather than deleted.
      const remove = (id, bundle) => { setAside(root, id, bundle); result.removed.push(bundle); logEvent(root, id, 'uninstalled', { bundle }); };
      for (const app of targets) if (fs.existsSync(bundleOf(app)) && owned(bundleOf(app)) === bundleId(app)) remove(app.id, bundleOf(app));
      if (!flags.project && fs.existsSync(applicationsDir)) {
        // A full uninstall also clears launchers left behind by renamed or deleted projects.
        for (const name of fs.readdirSync(applicationsDir).filter(name => name.endsWith('.app'))) {
          const identifier = owned(path.join(applicationsDir, name));
          if (identifier.startsWith(PREFIX)) remove(identifier.slice(PREFIX.length).replace(/[^a-z0-9-]/g, '') || 'unknown', path.join(applicationsDir, name));
        }
      }
      const desired = applications.map(app => targets.includes(app) ? { ...app, dock: false } : app);
      result.dockChanged = (options.updateDock ?? updateDock)(desired, applicationsDir, options.run, { removeOrphans: !flags.project });
      if (flags.purge) {
        result.purged = ['backups', 'logs', 'locks', 'run'].map(name => path.join(local, name)).filter(folder => fs.lstatSync(folder, { throwIfNoEntry: false }));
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
    const dockChanged = (options.updateDock ?? updateDock)(current.applications, applicationsDir, options.run);
    return found.length ? { applications: summarize(current.applications), installed, dockChanged, problems: found } : { applications: summarize(current.applications), installed, dockChanged };
  });
}

function print(command, result) {
  if (command === 'logs') return console.log(result.text);
  if (command === 'doctor') {
    for (const item of result.checks) console.log(`${item.ok ? 'ok  ' : 'FIX '} ${item.name}${!item.ok && item.detail ? `: ${item.detail}` : ''}`);
    return console.log(result.ok ? '\nEverything looks good.' : '\nSome items need attention.');
  }
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await main();
    print(process.argv[2], result);
    if (result?.problems?.length || result?.ok === false) process.exitCode = 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
