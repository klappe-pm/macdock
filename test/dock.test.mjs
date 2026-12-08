import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { main } from '../scripts/dock.mjs';
import { parsePlist, plistValue } from '../scripts/plist.mjs';
import { safeEnvironment, shellQuote, dockTiles, ownsPort, probe, acquireLock, launchApplication, loadConfig, loadSettings, readConfig, setDock, installApp, setAside, alertArguments, bundleId, updateDock, withSettingsLock, resolveNode, serviceState, stopService, exposedAddresses, isAttached } from '../scripts/core.mjs';

const scripts = fileURLToPath(new URL('../scripts/', import.meta.url));
function fixture(t) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'dock-fixture-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const root = path.join(parent, "manager's folder"), checkout = path.join(parent, "project's folder");
  fs.mkdirSync(path.join(root, 'config'), { recursive: true }); fs.mkdirSync(path.join(root, 'assets'), { recursive: true }); fs.mkdirSync(checkout);
  fs.writeFileSync(path.join(root, 'assets/icon.icns'), 'test icon'); fs.writeFileSync(path.join(checkout, 'index.html'), '<p>fixture</p>'); fs.writeFileSync(path.join(checkout, 'server.mjs'), '');
  const app = { id: 'fixture', name: "Project's App", enabled: true, dock: true, checkout: "../project's folder", icon: 'assets/icon.icns', launch: { kind: 'process', command: 'node', args: ['server.mjs'], port: 4567, route: '/', env: { PORT: '4567', APP_CONFIG: '{checkout}/local/dev/config.json' } } };
  const config = { schemaVersion: 1, settings: { projectRoots: [parent], loadingPage: false }, applications: [app], preserved: { value: true } };
  const write = () => fs.writeFileSync(path.join(root, 'config/projects.json'), JSON.stringify(config)); write();
  return { parent, root, checkout, app, config, write, resolved: () => loadConfig(root).applications[0] };
}

test('plan has no process, Dock, installation, or launch side effects and no command/environment fields', t => {
  const f = fixture(t), before = fs.readdirSync(f.root);
  const result = main(['plan'], { root: f.root, run: () => assert.fail('external process executed') });
  assert.equal(result.applications[0].checkout, f.checkout);
  assert.equal('launch' in result.applications[0], false);
  assert.deepEqual(fs.readdirSync(f.root), before);
});

test('config constrains traversal and symlinks, unique identities and environment declarations', t => {
  const f = fixture(t);
  for (const change of [{ icon: '../outside.icns' }, { checkout: '../../' }, { name: '../bad' }, { launch: { ...f.app.launch, env: { OPENAI_API_KEY: 'not-a-secret' } } }]) {
    f.config.applications = [{ ...f.app, ...change }]; f.write(); assert.throws(() => loadConfig(f.root));
  }
  f.config.applications = [f.app, { ...f.app }]; f.write(); assert.throws(() => loadConfig(f.root), /Duplicate/);
  f.config.applications = [f.app]; f.write();
  fs.symlinkSync(os.tmpdir(), path.join(f.root, 'escape'));
  f.app.icon = 'escape/icon.icns'; f.write(); assert.throws(() => loadConfig(f.root), /outside/);
});

test('shell quoting preserves apostrophes and spaces without shell expansion', () => {
  const value = "a'b c $(echo unwanted) `echo unwanted`";
  const actual = spawnSync('/bin/sh', ['-c', 'printf %s ' + shellQuote(value)], { encoding: 'utf8' });
  assert.equal(actual.status, 0); assert.equal(actual.stdout, value);
});

test('service environment strips inherited credentials and interpolates checkout', () => {
  const previous = process.env.OPENAI_API_KEY; process.env.OPENAI_API_KEY = 'fixture';
  try {
    const env = safeEnvironment({ APP_CONFIG: '{checkout}/local/dev/config.json' }, "/a'b c", '/test-home', '/fixture/bin/node');
    assert.deepEqual(env, { HOME: '/test-home', PATH: '/fixture/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin', APP_CONFIG: "/a'b c/local/dev/config.json" });
  } finally { if (previous === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous; }
  // Keys that change how code loads, and keys named like credentials, are refused; ordinary settings are not.
  for (const key of ['NODE_OPTIONS', 'NODE_PATH', 'PATH', 'HOME', 'DYLD_INSERT_LIBRARIES', 'LD_PRELOAD', 'BASH_ENV', 'OPENAI_API_KEY', 'GITHUB_TOKEN', 'DB_PASSWORD', 'client_secret', 'BAD-NAME', '1ST']) assert.throws(() => safeEnvironment({ [key]: 'value' }, '/tmp'), /not permitted/, key);
  for (const key of ['HOST', 'PORT', 'NODE_ENV', 'DATABASE_URL', 'LOG_LEVEL', 'MONKEY_MODE']) assert.doesNotThrow(() => safeEnvironment({ [key]: 'value' }, '/tmp'), key);
  assert.throws(() => safeEnvironment({ PORT: 'a\nb' }, '/tmp'), /not permitted/);
});

test('set atomically changes only the selected dock flag and honors shared settings lock', t => {
  const f = fixture(t), initial = structuredClone(f.config);
  setDock(f.root, f.app.id, false);
  const after = JSON.parse(fs.readFileSync(path.join(f.root, 'config/projects.json')));
  initial.applications[0].dock = false; assert.deepEqual(after, initial);
  assert.deepEqual(fs.readdirSync(path.join(f.root, 'config')), ['projects.json']);
  withSettingsLock(f.root, () => assert.throws(() => setDock(f.root, f.app.id, true), /busy/));
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.root, 'config/projects.json'))).applications[0].dock, false);
  assert.throws(() => main(['set', '--project', 'fixture', '--dock', 'maybe'], { root: f.root }), /Usage/);
});

test('Dock updates preserve unrelated order and other launchers, remove only opted-out owned tiles, and deduplicate', () => {
  const tile = id => ({ 'tile-data': { 'bundle-identifier': id, untouched: true }, GUID: id });
  const apps = [{ id: 'one', name: "One's App", dock: true, enabled: true }, { id: 'two', name: 'Two', dock: false, enabled: true }];
  const other = tile('local.other-launcher'), safari = tile('com.apple.Safari');
  const input = [other, tile('local.mac-osx-dock.one'), safari, tile('local.mac-osx-dock.one'), tile('local.mac-osx-dock.two')];
  const result = dockTiles(input, apps, '/Apps');
  assert.deepEqual(result.map(x => x['tile-data']['bundle-identifier']), ['local.other-launcher', 'local.mac-osx-dock.one', 'com.apple.Safari']);
  assert.equal(result[0], other); assert.equal(result[2], safari);
  assert.deepEqual(dockTiles(result, apps, '/Apps'), result);
  assert.equal(input.length, 5);
});

test('Dock preferences are read immediately before a targeted write and unrelated preferences survive', () => {
  const calls = [], preferences = { 'persistent-apps': [], 'persistent-others': [{ keep: true }], tilesize: 48 };
  const execute = (command, args, options) => {
    calls.push([command, args, options]);
    if (command.endsWith('defaults') && args[0] === 'export') return 'xml';
    if (command.endsWith('plutil')) { assert.deepEqual(args.slice(0, 3), ['-extract', 'persistent-apps', 'xml1']); return '<plist version="1.0"><array/></plist>'; }
    return '';
  };
  assert.equal(updateDock([{ id: 'one', name: 'One', enabled: true, dock: true }], '/Apps', execute), true);
  assert.deepEqual(calls.map(x => x[1][0]), ['export', '-extract', 'write', 'Dock']);
  assert.deepEqual(calls[2][1].slice(0, 4), ['write', 'com.apple.dock', 'persistent-apps', '-array']);
});

test('Dock XML roundtrip preserves opaque bookmark data, dates, real types and large integers', () => {
  const tile = '<dict><key>tile-data</key><dict><key>bundle-identifier</key><string>local.other-launcher</string><key>book</key><data>AAECAwQ=</data><key>modified</key><date>2026-11-19T12:00:00Z</date><key>scale</key><real>1.0</real><key>identity</key><integer>9223372036854775807</integer><key>label</key><string>Tom &amp; Jo&apos;s &lt;App&gt;</string></dict></dict>';
  const original = parsePlist('<plist version="1.0"><array>' + tile + '</array></plist>');
  const encoded = plistValue(original);
  for (const value of ['<data>AAECAwQ=</data>', '<date>2026-11-19T12:00:00Z</date>', '<real>1.0</real>', '<integer>9223372036854775807</integer>']) assert.ok(encoded.includes(value));
  assert.deepEqual(parsePlist('<plist version="1.0">' + encoded + '</plist>'), original);
  const calls = [];
  updateDock([{ id: 'fixture', name: 'Fixture', enabled: true, dock: true }], '/Apps', (command, args) => {
    calls.push([command, args]);
    if (command.endsWith('defaults') && args[0] === 'export') return '<plist><dict><key>unrelated-date</key><date>2026-11-19T00:00:00Z</date></dict></plist>';
    if (command.endsWith('plutil')) { assert.deepEqual(args.slice(0, 3), ['-extract', 'persistent-apps', 'xml1']); return '<plist><array>' + tile + '</array></plist>'; }
    return '';
  });
  const written = calls.find(x => x[0].endsWith('defaults') && x[1][0] === 'write')[1];
  assert.equal(written[4], tile);
  assert.equal(written.join('').includes('unrelated-date'), false);
});

test('port inspection rejects unrelated and uninspectable listeners, accepts real descendant checkout', t => {
  const f = fixture(t); fs.mkdirSync(path.join(f.checkout, 'nested'));
  const execute = cwd => (_command, args) => args.includes('-t') ? '123\n' : 'p123\nn' + cwd + '\n';
  assert.equal(ownsPort(4567, f.checkout, execute(path.join(f.checkout, 'nested'))), true);
  assert.throws(() => ownsPort(4567, f.checkout, execute(f.root)), /another application/);
  assert.throws(() => ownsPort(4567, f.checkout, () => { throw new Error('denied'); }), /Cannot inspect/);
  assert.equal(ownsPort(4567, f.checkout, () => { throw Object.assign(new Error('empty'), { status: 1, stdout: '', stderr: '' }); }), false);
});

test('HTTP readiness accepts only 2xx and 3xx, rejecting 500 and connection errors', async t => {
  let status = 500;
  const server = http.createServer((_request, response) => { response.statusCode = status; response.end(); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/`;
  assert.equal(await probe(url), false); status = 200; assert.equal(await probe(url), true); status = 302; assert.equal(await probe(url), true);
});

test('per-app lock blocks overlap, reclaims dead owners, and preserves live owners', t => {
  const f = fixture(t), release = acquireLock(f.root, 'fixture');
  assert.equal(acquireLock(f.root, 'fixture'), null); release();
  const lock = path.join(f.root, 'local/locks/fixture.lock');
  fs.mkdirSync(lock); fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: 999999 }));
  assert.equal(acquireLock(f.root, 'fixture', { alive: () => true }), null);
  const recovered = acquireLock(f.root, 'fixture', { alive: () => false }); assert.equal(typeof recovered, 'function'); recovered();
});

test('launcher reuses owned ready service without spawn, rejects collision before opening', async t => {
  const f = fixture(t), calls = [];
  await launchApplication(f.resolved(), { ownsPort: () => true, probe: async () => true, run: (...args) => calls.push(args), spawn: () => assert.fail('unexpected service startup') });
  assert.equal(calls[0][0], '/usr/bin/open');
  assert.deepEqual(calls[0][1], ['http://127.0.0.1:4567/']);
  await assert.rejects(launchApplication(f.resolved(), { ownsPort: () => { throw new Error('Port belongs to another application'); }, run: () => assert.fail('opened collision') }), /another application/);
});

test('launcher starts one detached process with safe environment and mode 0600 log, then opens ready URL', async t => {
  const f = fixture(t); let checks = 0, spawned = 0;
  await launchApplication(f.resolved(), { ownsPort: () => ++checks > 1, probe: async () => true, run: () => {}, spawn: (command, args, options) => {
    spawned++; assert.equal(command, resolveNode()); assert.equal(options.detached, true); assert.equal(options.cwd, f.checkout); assert.equal(options.stdio[0], 'ignore'); assert.equal(options.env.OPENAI_API_KEY, undefined);
    assert.equal(fs.fstatSync(options.stdio[1]).mode & 0o777, 0o600);
    const child = new EventEmitter(); child.pid = 999999; child.unref = () => {}; return child;
  } });
  assert.equal(spawned, 1);
});

test('launcher reports early exit and timeout without service log content, and releases locks', async t => {
  const f = fixture(t);
  const fakeSpawn = () => { const child = new EventEmitter(); child.unref = () => {}; queueMicrotask(() => child.emit('exit', 1)); return child; };
  await assert.rejects(launchApplication(f.resolved(), { ownsPort: () => false, spawn: fakeSpawn, timeoutMs: 100, pollMs: 1 }), /exited before/);
  await assert.rejects(launchApplication(f.resolved(), { ownsPort: () => true, probe: async () => false, timeoutMs: 5, pollMs: 1 }), /startup timeout/);
  const lock = acquireLock(f.root, 'fixture'); assert.equal(typeof lock, 'function'); lock();
});

test('file launcher safely opens one existing file without spawning services', async t => {
  const f = fixture(t); f.app.launch = { kind: 'file', file: 'index.html' }; f.write();
  const calls = [];
  await launchApplication(f.resolved(), { run: (...args) => calls.push(args), spawn: () => assert.fail('service spawned') });
  assert.deepEqual(calls, [['/usr/bin/open', [path.join(f.checkout, 'index.html')]]]);
  f.app.launch.file = '../outside.html'; f.write(); assert.throws(() => loadConfig(f.root), /escapes/);
});

function composeFixture(t, launch = {}) {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.checkout, 'docker-compose.yml'), 'services: {}\n');
  f.app.launch = { kind: 'compose', file: 'docker-compose.yml', port: 4567, route: '/', ...launch };
  // Any executable stands in for Docker: every call goes through the injected runner.
  f.config.settings = { ...f.config.settings, docker: '/usr/bin/true' }; f.write();
  return f;
}

// Fake Docker: `ports` is what the project's running containers publish, `containers` what `ps -a -q` lists.
function fakeCompose({ ports, containers = 'abc123\n', fail = [], calls = [], onStart = () => {} }) {
  return (command, args, options) => {
    const kind = command === '/usr/bin/open' ? 'open' : args.includes('start') ? 'start' : args.includes('-a') ? 'all' : args.includes('--format') ? 'ports' : 'other';
    calls.push({ kind, command, args, options });
    if (fail.includes(kind)) throw new Error('fixture-private-output');
    if (kind === 'start') onStart();
    return kind === 'ports' ? ports() : kind === 'all' ? containers : '';
  };
}

test('compose config requires a Compose file inside the checkout and a local HTTPS open address', t => {
  const f = composeFixture(t, { open: 'https://fixture-mac.local:8443/' });
  assert.equal(loadConfig(f.root).applications[0].launch.open, 'https://fixture-mac.local:8443/');
  fs.writeFileSync(path.join(f.parent, 'outside.yml'), 'services: {}\n');
  fs.symlinkSync(path.join(f.parent, 'outside.yml'), path.join(f.checkout, 'linked.yml'));
  const cases = [
    [{ file: '../outside.yml' }, /escapes/], [{ file: 'linked.yml' }, /outside/], [{ file: 'index.html' }, /Compose file/], [{ file: 'missing.yml' }, /does not exist/],
    [{ port: 80 }, /service endpoint/], [{ route: '//elsewhere' }, /service endpoint/],
    [{ open: 'http://localhost:8443/' }, /local HTTPS/], [{ open: 'https://example.com/' }, /local HTTPS/], [{ open: 'https://a.b.local/' }, /local HTTPS/], [{ open: 'https://fixture.local.example.com/' }, /local HTTPS/],
    [{ open: 'https://user:secret@localhost/' }, /local HTTPS/], [{ open: 'https://localhost/?next=elsewhere' }, /local HTTPS/], [{ open: 'https://localhost/#elsewhere' }, /local HTTPS/], [{ open: 'https://localhost:22/' }, /local HTTPS/],
    [{ open: 5 }, /open address/i],
  ];
  for (const [change, message] of cases) {
    f.app.launch = { kind: 'compose', file: 'docker-compose.yml', port: 4567, route: '/', ...change }; f.write(); assert.throws(() => loadConfig(f.root), message, JSON.stringify(change));
  }
});

test('compose launcher opens a running project without starting it and uses a bounded, credential-free call', async t => {
  const f = composeFixture(t, { open: 'HTTPS://Fixture-Mac.LOCAL:8443' }), calls = [];
  const previous = process.env.OPENAI_API_KEY; process.env.OPENAI_API_KEY = 'fixture';
  try {
    const result = await launchApplication(f.resolved(), { probe: async url => { assert.equal(url, 'http://127.0.0.1:4567/'); return true; }, run: fakeCompose({ calls, ports: () => '4567 4567 \n8443 \n' }), spawn: () => assert.fail('service spawned') });
    assert.equal(result.opened, 'https://fixture-mac.local:8443/');
  } finally { if (previous === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous; }
  const base = ['compose', '--project-directory', f.checkout, '-f', path.join(f.checkout, 'docker-compose.yml')];
  const ports = ['/usr/bin/true', [...base, 'ps', '--status', 'running', '--format', '{{range .Publishers}}{{.PublishedPort}} {{end}}']];
  assert.deepEqual(calls.map(call => [call.command, call.args]), [ports, ports, ['/usr/bin/open', ['https://fixture-mac.local:8443/']]]);
  assert.deepEqual(Object.keys(calls[0].options.env).sort(), ['HOME', 'PATH']);
  assert.equal(calls[0].options.timeout, 60000);
  assert.equal(calls[0].options.env.PATH, '/usr/bin:/opt/homebrew/bin:/usr/local/bin:/bin:/usr/sbin:/sbin');
});

test('compose launcher caps each Docker call to the time left and defaults a portless address to 443', async t => {
  const f = composeFixture(t, { open: 'https://localhost/' }), calls = [];
  const result = await launchApplication(f.resolved(), { probe: async () => true, timeoutMs: 5000, run: fakeCompose({ calls, ports: () => '4567 \n443 \n' }) });
  assert.equal(result.opened, 'https://localhost/');
  assert.ok(calls[0].options.timeout > 0 && calls[0].options.timeout <= 5000);
  // The same project without 443 published is never opened, and an expired deadline makes no further Docker call.
  const later = [];
  await assert.rejects(launchApplication(f.resolved(), { probe: async () => true, timeoutMs: 20, pollMs: 1, run: fakeCompose({ calls: later, ports: () => '4567 \n8443 \n', fail: ['open'] }) }), /startup timeout/);
  assert.ok(later.every(call => call.options.timeout > 0 && call.options.timeout <= 20));
  for (const [open, accepted] of [['https://127.0.0.1:8443/', true], ['https://10.0.0.5:8443/', false], ['https://192.168.1.69:8443/', false]]) {
    f.app.launch = { kind: 'compose', file: 'docker-compose.yml', port: 4567, route: '/', open }; f.write();
    if (accepted) assert.doesNotThrow(() => loadConfig(f.root)); else assert.throws(() => loadConfig(f.root), /local HTTPS/);
  }
});

test('compose launcher starts existing containers when a needed port is unpublished, never creating or pulling', async t => {
  // The app is up but its HTTPS proxy is stopped: opening now would reach nothing.
  const f = composeFixture(t, { open: 'https://localhost:8443/' }), calls = []; let started = false;
  const result = await launchApplication(f.resolved(), { probe: async () => true, pollMs: 1, run: fakeCompose({ calls, ports: () => started ? '4567 \n8443 \n' : '4567 \n', onStart: () => { started = true; } }) });
  assert.equal(result.opened, 'https://localhost:8443/');
  assert.deepEqual(calls.map(call => call.kind), ['ports', 'all', 'start', 'ports', 'open']);
  assert.deepEqual(calls[2].args.slice(-1), ['start']);
  assert.equal(calls.some(call => call.args.some(arg => ['up', 'pull', 'create', 'run', 'restart'].includes(arg))), false);
});

test('compose launcher never opens an unhealthy app or a port published by something else', async t => {
  const f = composeFixture(t), refuseOpen = calls => fakeCompose({ calls, ports: () => '4567 \n', fail: ['open'] });
  await assert.rejects(launchApplication(f.resolved(), { probe: async () => false, timeoutMs: 20, pollMs: 1, run: refuseOpen([]) }), /startup timeout/);
  // Something answers on the port, but this project's containers do not publish it.
  const calls = [];
  await assert.rejects(launchApplication(f.resolved(), { probe: async () => true, timeoutMs: 20, pollMs: 1, run: fakeCompose({ calls, ports: () => '9999 \n', fail: ['open'] }) }), /startup timeout/);
  assert.equal(calls.some(call => call.kind === 'open'), false);
});

test('compose launcher reports unreachable Docker, missing containers and failed start without opening, and releases locks', async t => {
  const f = composeFixture(t), safe = pattern => error => pattern.test(error.message) && !error.message.includes('fixture-private');
  await assert.rejects(launchApplication(f.resolved(), { run: fakeCompose({ ports: () => '', fail: ['ports', 'open'] }) }), safe(/could not reach Docker/));
  const calls = [];
  await assert.rejects(launchApplication(f.resolved(), { run: fakeCompose({ calls, ports: () => '', containers: '\n', fail: ['open'] }) }), safe(/no containers yet/));
  assert.equal(calls.some(call => call.kind === 'start'), false);
  await assert.rejects(launchApplication(f.resolved(), { run: fakeCompose({ ports: () => '', fail: ['start', 'open'] }) }), safe(/could not be started/));
  // Docker goes away after the start: the wait reports it instead of spinning until the timeout.
  let checks = 0;
  await assert.rejects(launchApplication(f.resolved(), { pollMs: 1, run: fakeCompose({ ports: () => { if (++checks > 1) throw new Error('fixture-private-output'); return ''; }, fail: ['open'] }) }), safe(/could not reach Docker/));
  const lock = acquireLock(f.root, 'fixture'); assert.equal(typeof lock, 'function'); lock();
});

function fakeBuild(calls) {
  return (command, args, options) => {
    calls.push([command, args, options]);
    if (command.endsWith('osacompile')) { const bundle = args[1]; fs.mkdirSync(path.join(bundle, 'Contents/Resources'), { recursive: true }); fs.writeFileSync(path.join(bundle, 'Contents/Info.plist'), JSON.stringify({ CFBundleIconName: 'applet', CFBundleIconFile: 'applet' })); return ''; }
    if (command.endsWith('plutil')) return args.at(-1) === '-' ? options.input : fs.readFileSync(args.at(-1), 'utf8');
    if (command.endsWith('codesign')) return '';
    assert.fail(`Unexpected native command ${command}`);
  };
}

test('installation builds quoted wrapper and unique icon, signs, backs up owned apps, never launches', t => {
  const f = fixture(t), calls = [], apps = path.join(f.parent, 'Apps'), app = f.resolved();
  const execute = fakeBuild(calls);
  const destination = installApp(app, apps, scripts, execute);
  const info = JSON.parse(fs.readFileSync(path.join(destination, 'Contents/Info.plist')));
  assert.equal(info.CFBundleIdentifier, bundleId(app)); assert.equal(info.CFBundleIconFile, 'fixture.icns'); assert.equal('CFBundleIconName' in info, false);
  const embedded = JSON.parse(fs.readFileSync(path.join(destination, 'Contents/Resources/app.json')));
  // The bundle carries only what finds the project again; everything else is read at each click.
  assert.deepEqual(embedded, { id: 'fixture', name: "Project's App", managerRoot: f.root });
  const source = calls.find(x => x[0].endsWith('osacompile'))[1][3];
  assert.ok(source.includes('launch.mjs')); assert.ok(source.includes('do shell script')); assert.ok(source.includes('>/dev/null 2>&1 &'));
  // An unchanged bundle is left alone, so it keeps its signature and any permission macOS gave it.
  installApp(app, apps, scripts, execute);
  assert.equal(calls.filter(x => x[0].endsWith('codesign')).length, 1);
  assert.equal(fs.existsSync(path.join(f.root, 'local/backups')), false);
  installApp({ ...app, launch: { ...app.launch, port: 4999 } }, apps, scripts, execute);
  assert.equal(calls.filter(x => x[0].endsWith('codesign')).length, 1);
  installApp(app, apps, scripts, execute, { force: true });
  assert.equal(fs.readdirSync(path.join(f.root, 'local/backups')).length, 1);
  assert.equal(calls.filter(x => x[0].endsWith('codesign')).length, 2);
});

test('installation refuses unrelated app before compiling or replacing it', t => {
  const f = fixture(t), apps = path.join(f.parent, 'Apps'), bundle = path.join(apps, f.app.name + '.app');
  fs.mkdirSync(path.join(bundle, 'Contents'), { recursive: true }); fs.writeFileSync(path.join(bundle, 'Contents/Info.plist'), JSON.stringify({ CFBundleIdentifier: 'com.unrelated.app' }));
  assert.throws(() => installApp(f.resolved(), apps, scripts, fakeBuild([])), /unrelated app/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(bundle, 'Contents/Info.plist'))).CFBundleIdentifier, 'com.unrelated.app');
});

test('apply installs enabled apps and updates membership without executing a launcher', t => {
  const f = fixture(t), calls = [];
  const result = main(['apply'], { root: f.root, platform: 'darwin', checkTools: () => {}, syncLoginItems: () => [], installApp: app => { calls.push(['install', app.id]); return '/fixture.app'; }, updateDock: apps => { calls.push(['dock', apps[0].dock]); return true; }, run: () => assert.fail('service command executed') });
  assert.deepEqual(calls, [['install', 'fixture'], ['dock', true]]); assert.equal(result.dockChanged, true);
  assert.equal('launch' in result.applications[0], false);
  withSettingsLock(f.root, () => assert.throws(() => main(['apply'], { root: f.root, platform: 'darwin', checkTools: () => {}, syncLoginItems: () => [] }), /busy/));
});

test('status exposes installed and pinned booleans with safe fields only', t => {
  const f = fixture(t);
  const result = main(['status'], { root: f.root, readDock: () => ({ 'persistent-apps': [{ 'tile-data': { 'bundle-identifier': 'local.mac-osx-dock.fixture' } }] }) });
  assert.equal(result.applications[0].installed, false); assert.equal(result.applications[0].pinned, true);
  assert.equal(JSON.stringify(result).includes('APP_CONFIG'), false);
});

test('process launcher runs only a script inside the checkout, never a Node option', t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.parent, 'outside.mjs'), '');
  for (const [args, message] of [[['-e', 'process.exit()'], /before any option/], [['--require', './x.js', 'server.mjs'], /before any option/], [['../outside.mjs'], /escapes/], [['missing.mjs'], /does not exist/], [[], /process command/], [['server.mjs', 'a\tb'], /process command/]]) {
    f.app.launch = { ...f.app.launch, args }; f.write(); assert.throws(() => loadConfig(f.root), message, JSON.stringify(args));
  }
  f.app.launch = { ...f.app.launch, args: ['server.mjs', '--port', '4567'] }; f.write(); assert.doesNotThrow(() => loadConfig(f.root));
  f.app.launch = { ...f.app.launch, command: '/bin/sh' }; f.write(); assert.throws(() => loadConfig(f.root), /process command/);
});

test('settings opt in to other project folders and tool paths, and reject anything unknown or unusable', t => {
  const f = fixture(t), elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'dock-elsewhere-'));
  t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
  fs.writeFileSync(path.join(elsewhere, 'server.mjs'), '');
  f.app.checkout = elsewhere; f.write(); assert.throws(() => loadConfig(f.root), /settings\.projectRoots/);
  f.config.settings = { projectRoots: [os.homedir()] }; f.write(); assert.throws(() => loadConfig(f.root), /whole home folder/);
  f.config.settings = { projectRoots: [path.dirname(elsewhere)], node: process.execPath, applicationsDir: '~/Applications/Fixture' }; f.write();
  const loaded = loadConfig(f.root);
  assert.equal(loaded.applications[0].checkout, elsewhere);
  assert.equal(loaded.applications[0].tools.node, process.execPath);
  assert.equal(loaded.settings.applicationsDir, path.join(os.homedir(), 'Applications/Fixture'));
  assert.equal(main(['plan'], { root: f.root }).applications[0].bundle, path.join(os.homedir(), "Applications/Fixture/Project's App.app"));
  for (const settings of [{ unknown: true }, { node: 'node' }, { node: '/nonexistent/node' }, { docker: os.tmpdir() }, { projectRoots: 'x' }, { projectRoots: ['relative'] }, { projectRoots: ['/'] }, { projectRoots: ['/nonexistent-folder'] }, { applicationsDir: '/Applications' }, { applicationsDir: '~' }, []]) {
    f.config.settings = settings; f.write(); assert.throws(() => loadConfig(f.root), /setting/i, JSON.stringify(settings));
  }
});

test('compose launcher reports a missing Docker instead of guessing', async t => {
  const f = composeFixture(t), app = f.resolved();
  await assert.rejects(launchApplication({ ...app, tools: { ...app.tools, docker: null } }, { run: () => assert.fail('command executed') }), /needs Docker/);
});

test('init copies the example manifest once and never overwrites', t => {
  const f = fixture(t), file = path.join(f.root, 'config/projects.json');
  fs.rmSync(file);
  assert.throws(() => main(['plan'], { root: f.root }), /dock\.mjs init/);
  fs.copyFileSync(fileURLToPath(new URL('../config/projects.example.json', import.meta.url)), path.join(f.root, 'config/projects.example.json'));
  assert.deepEqual(main(['init'], { root: f.root }), { created: file });
  fs.writeFileSync(file, 'mine');
  assert.throws(() => main(['init'], { root: f.root }), /already exists/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'mine');
});

test('the shipped example manifest is valid against the shipped example projects', () => {
  const repo = fileURLToPath(new URL('..', import.meta.url)), parent = fs.mkdtempSync(path.join(os.tmpdir(), 'dock-example-')), root = path.join(parent, 'manager');
  try {
    fs.mkdirSync(path.join(root, 'config'), { recursive: true });
    fs.cpSync(path.join(repo, 'examples'), path.join(root, 'examples'), { recursive: true });
    fs.copyFileSync(path.join(repo, 'config/projects.example.json'), path.join(root, 'config/projects.json'));
    const plan = main(['plan'], { root }).applications;
    assert.deepEqual(plan.map(app => app.id), ['hello-server', 'hello-page', 'hello-compose']);
    assert.ok(plan.every(app => app.iconExists));
  } finally { fs.rmSync(parent, { recursive: true, force: true }); }
});

test('uninstall sets aside only bundles this tool built and unpins every managed tile', t => {
  const f = fixture(t), apps = path.join(f.parent, 'Apps'), bundle = path.join(apps, f.app.name + '.app'), seen = [];
  const options = { root: f.root, applicationsDir: apps, platform: 'darwin', checkTools: () => {}, syncLoginItems: () => [], run: (_command, args) => fs.readFileSync(args.at(-1), 'utf8'), registerApp: () => {}, resetPermissions: () => {}, updateDock: applications => { seen.push(applications.map(app => app.dock)); return true; } };
  const write = id => { fs.mkdirSync(path.join(bundle, 'Contents'), { recursive: true }); fs.writeFileSync(path.join(bundle, 'Contents/Info.plist'), JSON.stringify({ CFBundleIdentifier: id })); };
  write('com.unrelated.app');
  assert.deepEqual(main(['uninstall'], options).removed, []); assert.ok(fs.existsSync(bundle));
  write(bundleId(f.app));
  assert.deepEqual(main(['uninstall'], options), { removed: [bundle], permissionsReset: [bundleId(f.app)], dockChanged: true });
  assert.equal(fs.existsSync(bundle), false);
  assert.equal(fs.readdirSync(path.join(f.root, 'local/backups')).length, 1);
  assert.deepEqual(seen, [[false], [false]]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.root, 'config/projects.json'))).applications[0].dock, true);
});

test('one broken project is reported and skipped while the others keep working', t => {
  const f = fixture(t), good = { ...f.app, id: 'good', name: 'Good' }, bad = { ...f.app, id: 'bad', name: 'Bad', checkout: '../missing-folder' };
  f.config.applications = [bad, good, { ...good }]; f.write();
  const loaded = readConfig(f.root);
  assert.deepEqual(loaded.applications.map(app => app.id), ['good']);
  assert.deepEqual(loaded.problems.map(problem => problem.id), ['bad', 'good']);
  assert.match(loaded.problems[0].error, /does not exist/); assert.match(loaded.problems[1].error, /Duplicate/);
  assert.throws(() => loadConfig(f.root), /does not exist/);
  const plan = main(['plan'], { root: f.root });
  assert.deepEqual(plan.applications.map(app => app.id), ['good']); assert.equal(plan.problems.length, 2);
  const calls = [];
  const applied = main(['apply'], { root: f.root, platform: 'darwin', checkTools: () => {}, syncLoginItems: () => [], installApp: app => { calls.push(app.id); return '/x.app'; }, updateDock: () => false });
  assert.deepEqual(calls, ['good']); assert.equal(applied.problems.length, 2);
});

test('a manifest that other users can change is refused', t => {
  const f = fixture(t), file = path.join(f.root, 'config/projects.json');
  fs.chmodSync(file, 0o664); assert.throws(() => readConfig(f.root), /writable by other users/);
  fs.chmodSync(file, 0o644); fs.chmodSync(path.dirname(file), 0o777); assert.throws(() => readConfig(f.root), /writable by other users/);
  fs.chmodSync(path.dirname(file), 0o755); assert.doesNotThrow(() => readConfig(f.root));
});

test('a service open to the network is refused unless the project allows it', t => {
  const f = fixture(t);
  const lsof = address => (_command, args) => args.includes('-t') ? '123\n' : args.includes('-d') ? 'p123\nn' + f.checkout + '\n' : `p123\nf12\nn${address}\n`;
  assert.deepEqual(exposedAddresses(4567, '123', lsof('*:4567')), ['*']);
  assert.deepEqual(exposedAddresses(4567, '123', lsof('192.168.1.20:4567')), ['192.168.1.20']);
  for (const local of ['127.0.0.1:4567', '[::1]:4567']) assert.equal(ownsPort(4567, f.checkout, lsof(local)), true, local);
  assert.throws(() => ownsPort(4567, f.checkout, lsof('*:4567')), /open to other devices/);
  assert.equal(ownsPort(4567, f.checkout, lsof('*:4567'), { allowNetwork: true }), true);
  f.app.launch.allowNetwork = 'yes'; f.write(); assert.throws(() => loadConfig(f.root), /allowNetwork/);
});

test('launches are recorded in a private event log, and service logs are marked and rotated', async t => {
  const f = fixture(t), logs = path.join(f.root, 'local/logs');
  fs.mkdirSync(logs, { recursive: true }); fs.writeFileSync(path.join(logs, 'fixture.log'), Buffer.alloc(5 * 1024 * 1024 + 1, 'x'));
  let checks = 0;
  await launchApplication(f.resolved(), { ownsPort: () => ++checks > 1, probe: async () => true, run: () => {}, spawn: () => { const child = new EventEmitter(); child.pid = 999999; child.unref = () => {}; return child; } });
  await assert.rejects(launchApplication(f.resolved(), { ownsPort: () => { throw new Error('Port 4567 belongs to another application'); }, run: () => {} }));
  const events = fs.readFileSync(path.join(logs, 'launcher.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(events.map(event => event.event), ['started', 'opened', 'failed']);
  assert.ok(events.every(event => event.project === 'fixture' && !Number.isNaN(Date.parse(event.time))));
  assert.equal(events[0].pid, 999999); assert.match(events[2].error, /another application/);
  assert.equal(fs.statSync(path.join(logs, 'launcher.jsonl')).mode & 0o777, 0o600);
  assert.ok(fs.existsSync(path.join(logs, 'fixture.log.1')));
  assert.match(fs.readFileSync(path.join(logs, 'fixture.log'), 'utf8'), /^\n--- \d{4}-.* starting Project's App\n$/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.root, 'local/run/fixture.json'))).pid, 999999);
  const shown = main(['logs'], { root: f.root }); assert.equal(shown.text.split('\n').length, 3);
  assert.match(main(['logs', 'fixture', '--lines', '1'], { root: f.root }).text, /starting/);
  assert.throws(() => main(['logs', '../escape'], { root: f.root }), /Unknown project/);
});

test('service state follows the lock and the port, and stop signals only processes inside the project', async t => {
  const f = fixture(t), app = f.resolved();
  assert.equal(serviceState(app, { ownsPort: () => false }), 'stopped');
  assert.equal(serviceState(app, { ownsPort: () => true }), 'running');
  assert.equal(serviceState(app, { ownsPort: () => { throw new Error('conflict'); } }), 'blocked');
  const release = acquireLock(f.root, 'fixture'); assert.equal(serviceState(app, { ownsPort: () => false }), 'starting'); release();
  const record = path.join(f.root, 'local/run/fixture.json'), born = 'Tue Dec  8 08:00:00 2026';
  fs.mkdirSync(path.dirname(record), { recursive: true }); fs.writeFileSync(record, JSON.stringify({ pid: 4242, started: born }));
  const cwd = { 123: f.checkout, 456: f.root, 4242: f.checkout }, killed = []; let listening = true;
  const execute = (command, args) => command === '/bin/ps' ? born + '\n' : args.includes('-t') ? (listening ? '123\n456\n' : '') : 'n' + cwd[args[args.indexOf('-p') + 1]] + '\n';
  const outcome = await stopService(app, { run: execute, kill: (pid, signal) => { killed.push([pid, signal]); listening = false; }, pollMs: 1 });
  assert.deepEqual(outcome, { stopped: true });
  assert.deepEqual(killed, [[123, 'SIGTERM'], [-4242, 'SIGTERM']]);
  assert.equal(fs.existsSync(path.join(f.root, 'local/run/fixture.json')), false);
  assert.deepEqual(await main(['stop', '--project', 'fixture'], { root: f.root, stopService: async () => ({ stopped: true }) }), { project: 'fixture', stopped: true });
});

test('attached launchers stay open with run, reopen, idle and quit handlers; detached and file launchers do not', t => {
  const f = fixture(t), apps = path.join(f.parent, 'Apps'), build = () => { const calls = []; const bundle = installApp(f.resolved(), apps, scripts, fakeBuild(calls)); const args = calls.find(x => x[0].endsWith('osacompile'))[1]; return { args, info: JSON.parse(fs.readFileSync(path.join(bundle, 'Contents/Info.plist'))) }; };
  let built = build();
  assert.equal(isAttached(f.resolved()), true); assert.ok(built.args.includes('-s')); assert.equal(built.info.LSUIElement, false);
  for (const part of ['on run', 'on reopen', 'on idle', 'on quit', 'continue quit', 'launch.mjs', ' state 2>/dev/null', ' stop >/dev/null']) assert.ok(built.args[3].includes(part), part);
  f.app.launch.lifecycle = 'detached'; f.write(); built = build();
  assert.equal(built.args.includes('-s'), false); assert.equal(built.info.LSUIElement, true); assert.equal(built.args[3].includes('on idle'), false);
  f.app.launch.lifecycle = 'forever'; f.write(); assert.throws(() => loadConfig(f.root), /lifecycle/);
  f.app.launch = { kind: 'file', file: 'index.html', lifecycle: 'attached' }; f.write(); assert.throws(() => loadConfig(f.root), /lifecycle/);
});

test('compose options select services and allow opt-in creation without building or pulling', async t => {
  const f = composeFixture(t, { services: ['web', 'db'], create: true }), calls = []; let up = false;
  const result = await launchApplication(f.resolved(), { probe: async () => true, pollMs: 1, run: (command, args, options) => {
    calls.push(args);
    if (command === '/usr/bin/open') return '';
    if (args.includes('up')) { up = true; return ''; }
    return args.includes('-a') ? '' : args.includes('--format') ? (up ? '4567 \n' : '') : '';
  } });
  assert.equal(result.opened, 'http://127.0.0.1:4567/');
  const created = calls.find(args => args.includes('up'));
  assert.deepEqual(created.slice(-7), ['up', '-d', '--no-build', '--pull', 'never', 'web', 'db']);
  assert.deepEqual(calls[0].slice(-2), ['web', 'db']);
  const stops = [];
  await stopService(f.resolved(), { run: (_command, args) => { stops.push(args); return ''; } });
  assert.deepEqual(stops[0].slice(-3), ['stop', 'web', 'db']);
  for (const [change, message] of [[{ services: [] }, /services/], [{ services: ['--volumes'] }, /services/], [{ create: 'yes' }, /create/]]) {
    f.app.launch = { kind: 'compose', file: 'docker-compose.yml', port: 4567, route: '/', ...change }; f.write(); assert.throws(() => loadConfig(f.root), message);
  }
});

test('add appends a validated project and refuses duplicates and bad input', t => {
  const f = fixture(t);
  const added = main(['add', '--id', 'second', '--name', 'Second', '--checkout', "../project's folder", '--script', 'server.mjs', '--port', '4600', '--no-dock'], { root: f.root });
  assert.equal(added.added.dock, false); assert.deepEqual(added.added.launch.env, { HOST: '127.0.0.1', PORT: '4600' });
  assert.deepEqual(readConfig(f.root).applications.map(app => app.id), ['fixture', 'second']);
  assert.throws(() => main(['add', '--id', 'second', '--name', 'Other', '--checkout', "../project's folder", '--file', 'index.html'], { root: f.root }), /already exists/);
  assert.throws(() => main(['add', '--id', 'third', '--name', 'Third', '--checkout', "../project's folder", '--script', 'missing.mjs', '--port', '4601'], { root: f.root }), /does not exist/);
  assert.throws(() => main(['add', '--id', 'third', '--name', 'Third', '--checkout', "../project's folder"], { root: f.root }), /Usage/);
  assert.equal(readConfig(f.root).applications.length, 2);
  assert.equal(main(['add', '--id', 'page', '--name', 'Page', '--checkout', "../project's folder", '--file', 'index.html'], { root: f.root }).added.launch.kind, 'file');
});

test('doctor reports broken projects and what is not installed, in plain checks', t => {
  const f = fixture(t);
  f.config.applications = [f.app, { ...f.app, id: 'bad', name: 'Bad', checkout: '../missing-folder' }]; f.write();
  const report = main(['doctor'], { root: f.root, applicationsDir: path.join(f.parent, 'Apps'), platform: 'darwin', serviceState: () => 'stopped' });
  assert.equal(report.ok, false);
  assert.ok(report.checks.some(check => !check.ok && check.name === 'Project bad' && /does not exist/.test(check.detail)));
  assert.ok(report.checks.some(check => !check.ok && check.name === 'Project fixture (stopped)' && /icon is missing|not installed/.test(check.detail) === true));
});

test('uninstall can target one project, stop services, clear leftovers and purge local data', async t => {
  const f = fixture(t), apps = path.join(f.parent, 'Apps'), dock = [];
  f.config.applications = [f.app, { ...f.app, id: 'other', name: 'Other' }]; f.write();
  const make = (name, id) => { const bundle = path.join(apps, name + '.app'); fs.mkdirSync(path.join(bundle, 'Contents'), { recursive: true }); fs.writeFileSync(path.join(bundle, 'Contents/Info.plist'), JSON.stringify({ CFBundleIdentifier: id })); return bundle; };
  const mine = make(f.app.name, 'local.mac-osx-dock.fixture'), other = make('Other', 'local.mac-osx-dock.other'), orphan = make('Renamed Long Ago', 'local.mac-osx-dock.old-name'), foreign = make('Someone Else', 'com.unrelated.app');
  const options = { root: f.root, applicationsDir: apps, platform: 'darwin', checkTools: () => {}, syncLoginItems: () => [], run: (_command, args) => fs.readFileSync(args.at(-1), 'utf8'), updateDock: (applications, _dir, _run, extra) => { dock.push([applications.map(app => app.dock), extra]); return true; }, stopService: async app => ({ stopped: app.id === 'other' }) };
  assert.deepEqual(main(['uninstall', '--project', 'fixture'], options).removed, [mine]);
  assert.deepEqual(dock[0], [[false, true], { removeOrphans: false }]);
  assert.ok(fs.existsSync(other) && fs.existsSync(orphan));
  assert.throws(() => main(['uninstall', '--project', 'fixture', '--purge'], options), /cannot be combined/);
  const all = await main(['uninstall', '--stop', '--purge'], options);
  assert.deepEqual(all.removed.sort(), [other, orphan].sort()); assert.deepEqual(all.stopped, ['other']);
  assert.deepEqual(dock[1], [[false, false], { removeOrphans: true }]);
  assert.ok(fs.existsSync(foreign)); assert.equal(fs.existsSync(path.join(f.root, 'local/backups')), false); assert.ok(all.purged.length >= 1);
  const tile = id => ({ 'tile-data': { 'bundle-identifier': id } });
  assert.deepEqual(dockTiles([tile('local.mac-osx-dock.old-name'), tile('com.apple.Safari')], [], '/Apps', { removeOrphans: true }).map(x => x['tile-data']['bundle-identifier']), ['com.apple.Safari']);
});

test('stop never signals a reused process id, an unrecorded start time, or process 0 and 1', async t => {
  const f = fixture(t), app = f.resolved(), record = path.join(f.root, 'local/run/fixture.json'), born = 'Tue Dec  8 08:00:00 2026';
  fs.mkdirSync(path.dirname(record), { recursive: true });
  // Every process here sits inside the checkout, as an editor or shell opened in the project would.
  const stop = async (saved, now, listeners = '') => {
    fs.writeFileSync(record, JSON.stringify(saved)); const killed = [];
    const execute = (command, args, options) => { if (command === '/bin/ps') { assert.deepEqual(options.env, { LC_ALL: 'C', TZ: 'UTC' }); return now + '\n'; } return args.includes('-t') ? listeners : 'n' + f.checkout + '\n'; };
    const outcome = await stopService(app, { run: execute, kill: (pid, signal) => killed.push([pid, signal]), pollMs: 1, timeoutMs: 5 });
    assert.equal(fs.existsSync(record), false);
    return { killed, outcome };
  };
  assert.deepEqual((await stop({ pid: 4242, started: born }, born)).killed, [[-4242, 'SIGTERM']]);
  assert.deepEqual(await stop({ pid: 4242, started: born }, 'Wed Dec  9 09:30:00 2026'), { killed: [], outcome: { stopped: false } });
  for (const saved of [{ pid: 4242 }, { pid: 4242, started: '' }, { pid: 1, started: born }, { pid: -5, started: born }, { pid: '4242', started: born }]) assert.deepEqual((await stop(saved, born)).killed, [], JSON.stringify(saved));
  assert.deepEqual((await stop({}, born, '0\n1\n')).killed, []);
});

test('a failed launch leaves no run record, and a started service records when it was born', async t => {
  const f = fixture(t), record = path.join(f.root, 'local/run/fixture.json'), born = 'Tue Dec  8 08:00:00 2026';
  const child = () => { const item = new EventEmitter(); item.pid = 999999; item.unref = () => {}; return item; };
  let checks = 0;
  await launchApplication(f.resolved(), { ownsPort: () => ++checks > 1, probe: async () => true, run: command => command === '/bin/ps' ? born + '\n' : '', spawn: child });
  assert.equal(JSON.parse(fs.readFileSync(record)).started, born);
  await assert.rejects(launchApplication(f.resolved(), { ownsPort: () => false, run: () => '', spawn: child, timeoutMs: 5, pollMs: 1 }), /startup timeout/);
  assert.equal(fs.existsSync(record), false);
});

test('a lock left by a dead launcher is not a launch in progress, and an unreachable Docker is unknown', t => {
  const f = fixture(t), app = f.resolved(), lock = path.join(f.root, 'local/locks/fixture.lock');
  fs.mkdirSync(lock, { recursive: true }); fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: 999999 }));
  assert.equal(serviceState(app, { ownsPort: () => false, alive: () => true }), 'starting');
  assert.equal(serviceState(app, { ownsPort: () => false, alive: () => false }), 'stopped');
  assert.equal(serviceState(app, { ownsPort: () => true, alive: () => false }), 'running');
  // A lock without an owner counts only while it is fresh.
  fs.rmSync(path.join(lock, 'owner.json'));
  assert.equal(serviceState(app, { ownsPort: () => false }), 'starting');
  assert.equal(serviceState(app, { ownsPort: () => false, now: () => Date.now() + 60000 }), 'stopped');
  fs.rmSync(lock, { recursive: true });
  const c = composeFixture(t);
  assert.equal(serviceState(c.resolved(), { run: () => { throw new Error('docker is busy'); } }), 'unknown');
  assert.equal(serviceState(c.resolved(), { run: () => '9999 \n' }), 'stopped');
  assert.equal(serviceState(c.resolved(), { run: () => '4567 \n' }), 'running');
});

test('the attached app needs two failed checks to close, and stops the service only on Quit or a definite stop', t => {
  const f = fixture(t), calls = [];
  installApp(f.resolved(), path.join(f.parent, 'Apps'), scripts, fakeBuild(calls));
  const source = calls.find(x => x[0].endsWith('osacompile'))[1][3];
  for (const part of ['property stopOnQuit : true', 'set serviceState to "unknown"', 'if serviceState is "running" or serviceState is "starting" then\n    set misses to 0', 'if misses >= 2 then\n      set stopOnQuit to (serviceState is "stopped")\n      quit', 'on quit\n  if stopOnQuit then\n    try']) assert.ok(source.includes(part), part);
  assert.ok(source.indexOf('if stopOnQuit then') < source.indexOf(' stop >/dev/null') && source.indexOf(' stop >/dev/null') < source.indexOf('continue quit'));
});

test('an exposure check that cannot be completed is a refusal, not a pass', t => {
  const f = fixture(t);
  const lsof = failure => (_command, args) => { if (args.includes('-t')) return '123\n'; if (args.includes('-d')) return 'p123\nn' + f.checkout + '\n'; throw failure; };
  assert.throws(() => ownsPort(4567, f.checkout, lsof(Object.assign(new Error('denied'), { status: 1, stdout: '', stderr: 'lsof: permission denied' }))), /Cannot verify listener/);
  assert.throws(() => ownsPort(4567, f.checkout, lsof(new Error('timed out'))), /Cannot verify listener/);
  assert.equal(ownsPort(4567, f.checkout, lsof(Object.assign(new Error('gone'), { status: 1, stdout: '', stderr: '' }))), true);
  assert.equal(ownsPort(4567, f.checkout, lsof(new Error('timed out')), { allowNetwork: true }), true);
  // A listener whose working directory no longer exists is not this project's.
  assert.throws(() => ownsPort(4567, f.checkout, (_command, args) => args.includes('-t') ? '123\n' : 'n' + path.join(f.checkout, 'deleted') + '\n'), /another application/);
});

test('project roots cannot be the home folder, a folder that contains it, or a link to either', t => {
  const f = fixture(t), home = path.join(f.parent, 'home'), projects = path.join(home, 'projects');
  fs.mkdirSync(projects, { recursive: true }); fs.symlinkSync(f.parent, path.join(projects, 'up')); fs.symlinkSync(home, path.join(projects, 'same'));
  for (const entry of [home, f.parent, path.join(projects, 'up'), path.join(projects, 'same')]) assert.throws(() => loadSettings({ settings: { projectRoots: [entry] } }, f.root, home), /whole home folder/, entry);
  assert.deepEqual(loadSettings({ settings: { projectRoots: [projects] } }, f.root, home).projectRoots, [f.root, projects]);
});

test('bundles set aside in the same millisecond get separate backups', t => {
  const f = fixture(t), apps = path.join(f.parent, 'Apps');
  t.mock.method(Date, 'now', () => 1765180800000);
  const backups = ['One', 'Two', 'Three'].map(name => { const bundle = path.join(apps, name + '.app'); fs.mkdirSync(bundle, { recursive: true }); fs.writeFileSync(path.join(bundle, 'marker'), name); return setAside(f.root, 'same', bundle); });
  assert.equal(new Set(backups).size, 3);
  // Each backup is a zip archive that opens back into the bundle it came from.
  const restored = backups.map((backup, index) => { const out = path.join(f.parent, `restored-${index}`); execFileSync('/usr/bin/ditto', ['-x', '-k', backup, out]); return fs.readFileSync(path.join(out, ['One', 'Two', 'Three'][index] + '.app', 'marker'), 'utf8'); });
  assert.deepEqual(restored, ['One', 'Two', 'Three']);
  assert.ok(backups.every(backup => backup.endsWith('.app.zip') && (fs.statSync(backup).mode & 0o777) === 0o600));
  assert.deepEqual(fs.readdirSync(apps), []);
});

test('the failure alert carries its message as an argument, never as script source', () => {
  const hostile = 'x" & (do shell script "id") & "\\ \u0007\u009b[31m' + 'y'.repeat(400);
  const args = alertArguments(hostile, true), text = args.at(-1), source = args.slice(0, -2);
  assert.equal(args.at(-2), '--'); assert.equal(text.length, 300);
  assert.ok(text.startsWith('x" & (do shell script "id") & "\\ ')); assert.equal(/[\0-\x1f\x7f-\x9f]/.test(text), false);
  assert.equal(source.join(' ').includes('do shell script'), false);
  assert.deepEqual(source, alertArguments('anything else', true).slice(0, -2));
  assert.ok(source[3].includes('"Show Log"')); assert.equal(alertArguments('m').join(' ').includes('Show Log'), false);
  // A message cut inside a character stays valid text, and one that looks like an option stays a message.
  assert.equal(alertArguments('a'.repeat(299) + '\u{1F600}').at(-1).isWellFormed(), true);
  assert.deepEqual(alertArguments('-e quit').slice(-2), ['--', '-e quit']);
});

test('the launcher script refuses unknown commands instead of launching', () => {
  for (const args of [['bogus'], ['--help'], ['state', 'extra']]) {
    const actual = spawnSync(process.execPath, [path.join(scripts, 'launch.mjs'), ...args], { encoding: 'utf8' });
    assert.equal(actual.status, 1, args.join(' ')); assert.match(args[0] === 'state' ? actual.stdout : actual.stderr, args[0] === 'state' ? /^stopped\n$/ : /Usage: launch\.mjs/);
  }
});

test('purge refuses a linked local folder, and unlinks rather than follows a linked subfolder', t => {
  const f = fixture(t), outside = path.join(f.parent, 'outside'), keep = path.join(outside, 'logs/keep.txt');
  fs.mkdirSync(path.dirname(keep), { recursive: true }); fs.writeFileSync(keep, 'keep');
  const options = { root: f.root, applicationsDir: path.join(f.parent, 'Apps'), platform: 'darwin', checkTools: () => {}, syncLoginItems: () => [], run: () => assert.fail('command executed'), updateDock: () => false };
  fs.symlinkSync(outside, path.join(f.root, 'local'));
  assert.throws(() => main(['uninstall', '--purge'], { ...options, updateDock: () => assert.fail('Dock changed') }), /symbolic link/);
  assert.ok(fs.existsSync(keep));
  fs.rmSync(path.join(f.root, 'local')); fs.mkdirSync(path.join(f.root, 'local/backups'), { recursive: true }); fs.writeFileSync(path.join(f.root, 'local/note.txt'), 'mine');
  fs.symlinkSync(path.join(outside, 'logs'), path.join(f.root, 'local/logs'));
  const result = main(['uninstall', '--purge'], options);
  assert.deepEqual(result.purged.map(folder => path.basename(folder)), ['backups', 'logs']);
  assert.ok(fs.existsSync(keep)); assert.deepEqual(fs.readdirSync(path.join(f.root, 'local')), ['note.txt']);
});

test('flags need a value that is not another flag and may be given once', t => {
  const f = fixture(t), base = ['add', '--id', 'second', '--checkout', "../project's folder", '--file', 'index.html'];
  assert.throws(() => main([...base, '--name', '--no-dock'], { root: f.root }), /Usage/);
  assert.throws(() => main([...base, '--name', 'Second', '--name', 'Third'], { root: f.root }), /Usage/);
  assert.throws(() => main([...base, '--name', 'Second', '--no-dock', '--no-dock'], { root: f.root }), /Usage/);
  assert.throws(() => main(['uninstall', '--project', '--purge'], { root: f.root, platform: 'darwin', checkTools: () => {}, syncLoginItems: () => [] }), /Usage/);
  assert.throws(() => main(['uninstall', '--project'], { root: f.root }), /Usage/);
  assert.throws(() => main(['logs', '--lines'], { root: f.root }), /Usage/);
  assert.equal(readConfig(f.root).applications.length, 1);
});

test('shown logs drop terminal escape sequences and a first line cut in half', t => {
  const f = fixture(t), logs = path.join(f.root, 'local/logs');
  fs.mkdirSync(logs, { recursive: true });
  fs.writeFileSync(path.join(logs, 'fixture.log'), 'plain\n\x1b[31mred\x1b[0m\ttab\n\x1b]0;window title\x07titled\x1b]52;c;ZXZpbA==\x1b\\\nbell\x07 back\x08 c1\u009b2J\r\n');
  assert.equal(main(['logs', 'fixture'], { root: f.root }).text, 'plain\nred\ttab\ntitled\nbell back c12J');
  fs.writeFileSync(path.join(logs, 'fixture.log'), 'x'.repeat(300 * 1024) + '\nwhole line\n');
  assert.equal(main(['logs', 'fixture'], { root: f.root }).text, 'whole line');
});

test('installation refuses a folder that is in the way and is not a bundle of ours', t => {
  const f = fixture(t), apps = path.join(f.parent, 'Apps'), folder = path.join(apps, f.app.name + '.app');
  fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(path.join(folder, 'notes.txt'), 'mine');
  assert.throws(() => installApp(f.resolved(), apps, scripts, fakeBuild([])), /unrelated app/);
  assert.equal(fs.readFileSync(path.join(folder, 'notes.txt'), 'utf8'), 'mine');
});

test('apply skips and reports a project whose icon is missing instead of stopping', t => {
  const f = fixture(t), calls = [];
  f.config.applications = [f.app, { ...f.app, id: 'no-icon', name: 'No Icon', icon: 'assets/missing.icns' }]; f.write();
  const result = main(['apply'], { root: f.root, platform: 'darwin', checkTools: () => {}, syncLoginItems: () => [], installApp: app => { calls.push(app.id); return '/x.app'; }, updateDock: () => false });
  assert.deepEqual(calls, ['fixture']);
  assert.deepEqual(result.problems.map(problem => problem.id), ['no-icon']); assert.match(result.problems[0].error, /icon is missing/);
});

test('a pasted trailing shell comment is ignored rather than treated as arguments', t => {
  const f = fixture(t);
  const plan = main(['plan', '#', 'shows', 'what', 'would', 'be', 'installed,', 'changes', 'nothing'], { root: f.root });
  assert.equal(plan.applications[0].id, 'fixture');
  assert.deepEqual(main(['set', '--project', 'fixture', '--dock', 'false', '#note'], { root: f.root }), { project: 'fixture', dock: false });
  assert.throws(() => main(['plan', 'extra'], { root: f.root }), /Usage/);
});
