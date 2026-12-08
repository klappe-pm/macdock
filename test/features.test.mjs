import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { main } from '../scripts/dock.mjs';
import { dockTiles, readConfig, loadConfig, launchApplication, syncLoginItems, spacerTile, openWorkspace } from '../scripts/core.mjs';
import { validateWorkspace, validateLinks, resolvePage, planWorkspace, pageCommand, frameFor, displays, pageAddress } from '../scripts/workspace.mjs';
import { lucideShapes, lucideIconSvg, iconOptions, searchCatalog, letterIconSvg, makeProjectIcon } from '../scripts/icons.mjs';
import { detectProject, freePort, githubRepository } from '../scripts/detect.mjs';
import { startLoadingPage } from '../scripts/loading.mjs';
import { executeSteps, drain } from '../scripts/place.mjs';
import { createUiServer, publicMessage } from '../scripts/ui.mjs';
import { editProject, addProject, reorder, setSettings, renameProject } from '../scripts/dock.mjs';

function fixture(t, extra = {}) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'dock-features-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const root = path.join(parent, 'manager'), checkout = path.join(parent, 'project');
  fs.mkdirSync(path.join(root, 'config'), { recursive: true, mode: 0o755 }); fs.mkdirSync(path.join(root, 'resources'), { recursive: true }); fs.mkdirSync(checkout);
  fs.chmodSync(path.join(root, 'config'), 0o755);
  fs.writeFileSync(path.join(root, 'resources/default.icns'), 'icon'); fs.writeFileSync(path.join(checkout, 'server.mjs'), ''); fs.writeFileSync(path.join(checkout, 'index.html'), '<p>x</p>');
  const app = (id, more = {}) => ({ id, name: id.toUpperCase(), enabled: true, dock: true, checkout: '../project', icon: 'resources/default.icns', launch: { kind: 'process', command: 'node', args: ['server.mjs'], port: 4700 + id.length, route: '/' }, ...more });
  const config = { schemaVersion: 1, settings: { projectRoots: [parent], loadingPage: false }, applications: [app('one'), app('two', { launch: { kind: 'file', file: 'index.html' } })], ...extra };
  const write = () => { fs.writeFileSync(path.join(root, 'config/projects.json'), JSON.stringify(config)); fs.chmodSync(path.join(root, 'config/projects.json'), 0o600); };
  write();
  return { parent, root, checkout, config, write, app };
}

test('workspace pages accept https anywhere, http only on this machine, and presets only with their link', () => {
  assert.equal(pageAddress('https://vercel.com/acme/web'), 'https://vercel.com/acme/web');
  assert.equal(pageAddress('http://localhost:54323/'), 'http://localhost:54323/');
  for (const bad of ['http://example.com/', 'javascript:alert(1)', 'file:///etc/passwd', 'https://user:pw@example.com/', 'ftp://x/']) assert.throws(() => pageAddress(bad), /https/, bad);
  assert.equal(resolvePage('github:drafts', { github: 'acme/web' }), 'https://github.com/acme/web/pulls?q=is%3Apr+is%3Aopen+draft%3Atrue');
  assert.equal(resolvePage('vercel:logs', { vercel: 'acme/web' }), 'https://vercel.com/acme/web/logs');
  assert.equal(resolvePage('supabase:sql', { supabase: 'abcdefghijklmnopqrst' }), 'https://supabase.com/dashboard/project/abcdefghijklmnopqrst/sql/new');
  assert.throws(() => resolvePage('github:bugs', {}), /links.github/);
  for (const [links, message] of [[{ github: 'not a repo' }, /owner\/repository/], [{ vercel: '../x' }, /team\/project/], [{ supabase: 'x' }, /reference/], [{ gitlab: 'a/b' }, /Unknown link/]]) assert.throws(() => validateLinks(links), message);
});

test('workspace items are one of page, terminal, editor or app, with a known position', () => {
  const app = { links: { github: 'acme/web' } };
  validateWorkspace({ browser: 'Google Chrome', profile: 'Profile 1', display: 2, open: [{ page: 'app', position: 'left' }, { page: 'github:drafts', position: 'right' }, { terminal: 'Ghostty', position: 'bottom-right' }, { editor: 'Cursor' }, { app: 'Docker' }] }, app);
  const cases = [
    [{ open: [{ page: 'app', terminal: 'Terminal' }] }, /exactly one/], [{ open: [{ page: 'app', position: 'diagonal' }] }, /position/],
    [{ open: [{ page: 'app' }, { page: 'app' }] }, /once/], [{ open: [] }, /1 to 12/], [{ open: [{ app: 'Evil"; do shell script' }] }, /application name/],
    [{ browser: 'Safari', profile: 'Work' }, /Chromium/], [{ display: 9 }, /display/], [{ open: [{ page: 'github:drafts' }] }, /links.github/, {}], [{ shell: 'x' }, /Unknown workspace/],
  ];
  for (const [workspace, message, links] of cases) assert.throws(() => validateWorkspace(workspace, links ? { links } : app), message, JSON.stringify(workspace));
});

test('a workspace plan opens new windows for placed pages, passes the profile, and a reopen shows only the page', () => {
  const app = { checkout: '/code/web', links: { github: 'acme/web' }, workspace: { browser: 'Google Chrome', profile: 'Profile 2', open: [{ page: 'app', position: 'left' }, { page: 'github:drafts' }, { terminal: 'Terminal', position: 'bottom-right' }, { editor: 'Zed' }] } };
  const steps = planWorkspace(app, 'http://127.0.0.1:3000/');
  assert.deepEqual(steps.map(step => [step.kind, step.command, step.args]), [
    ['page', '/usr/bin/open', ['-na', 'Google Chrome', '--args', '--profile-directory=Profile 2', '--new-window', 'http://127.0.0.1:3000/']],
    ['page', '/usr/bin/open', ['-na', 'Google Chrome', '--args', '--profile-directory=Profile 2', 'https://github.com/acme/web/pulls?q=is%3Apr+is%3Aopen+draft%3Atrue']],
    ['terminal', '/usr/bin/open', ['-a', 'Terminal', '/code/web']], ['editor', '/usr/bin/open', ['-a', 'Zed', '/code/web']]]);
  assert.deepEqual(planWorkspace(app, 'http://127.0.0.1:3000/', { full: false }).map(step => step.target), ['http://127.0.0.1:3000/']);
  // Without a workspace a click does what it always did.
  assert.deepEqual(planWorkspace({ checkout: '/x' }, 'http://127.0.0.1:1/').map(step => [step.command, step.args]), [['/usr/bin/open', ['http://127.0.0.1:1/']]]);
  // A page passes to Safari as an argument, never as script source; a file becomes a file address.
  assert.deepEqual(pageCommand('https://a.example/"&quit', { browser: 'Safari', newWindow: true }).at(1).slice(-2), ['--', 'https://a.example/"&quit']);
  assert.deepEqual(pageCommand('/code/web/index.html', { browser: 'Firefox', newWindow: true })[1].at(-1), 'file:///code/web/index.html');
});

test('positions divide the visible area of the chosen display, below the menu bar', () => {
  const [main1, side] = displays([{ frame: [0, 0, 1728, 1117], visible: [0, 0, 1728, 1084] }, { frame: [1728, 0, 1920, 1080], visible: [1728, 0, 1920, 1055] }]);
  assert.deepEqual(main1, { x: 0, y: 33, width: 1728, height: 1084 });
  assert.deepEqual(frameFor('right-third', main1), [1152, 33, 576, 1084]);
  assert.deepEqual(frameFor('bottom-left', main1), [0, 575, 864, 542]);
  assert.deepEqual(frameFor('left', side), [1728, 62, 960, 1055]);
  assert.throws(() => frameFor('nowhere', main1), /Unknown position/);
});

test('the Dock keeps launchers in configuration order as one block, with marked spacers, and leaves other tiles alone', () => {
  const tile = id => ({ 'tile-data': { 'bundle-identifier': id } });
  const apps = [{ id: 'b', name: 'B', dock: true, enabled: true, spacerBefore: 'large' }, { id: 'a', name: 'A', dock: true, enabled: true, spacerBefore: 'small' }, { id: 'c', name: 'C', dock: true, enabled: true }];
  const safari = tile('com.apple.Safari'), mail = tile('com.apple.mail'), userSpacer = { 'tile-data': {}, 'tile-type': 'spacer-tile' };
  const input = [safari, userSpacer, tile('local.mac-osx-dock.a'), { 'tile-data': {}, 'tile-type': 'small-spacer-tile' }, tile('local.mac-osx-dock.c'), mail, tile('local.mac-osx-dock.b')];
  const result = dockTiles(input, apps, '/Apps');
  const describe = list => list.map(item => item['tile-data']['bundle-identifier'] ?? item['tile-type'] + (item['tile-data']['macdock-spacer'] ? '*' : ''));
  // The user's spacer before the block stays; the spacer between two launchers belongs to the block and is rebuilt.
  assert.deepEqual(describe(result), ['com.apple.Safari', 'spacer-tile', 'spacer-tile*', 'local.mac-osx-dock.b', 'small-spacer-tile*', 'local.mac-osx-dock.a', 'local.mac-osx-dock.c', 'com.apple.mail']);
  assert.equal(result[0], safari); assert.equal(result[1], userSpacer); assert.equal(result.at(-1), mail);
  // Applying twice changes nothing, and removing the spacer setting removes the marked spacer.
  assert.deepEqual(dockTiles(result, apps, '/Apps'), result);
  assert.deepEqual(describe(dockTiles(result, apps.map(app => ({ ...app, spacerBefore: undefined })), '/Apps')), ['com.apple.Safari', 'spacer-tile', 'local.mac-osx-dock.b', 'local.mac-osx-dock.a', 'local.mac-osx-dock.c', 'com.apple.mail']);
  assert.deepEqual(spacerTile('small'), { 'tile-data': { 'file-label': '', 'macdock-spacer': 'small' }, 'tile-type': 'small-spacer-tile' });
});

test('order, spacers and groups are saved to the configuration, and a hidden group is installed but not pinned', t => {
  const f = fixture(t);
  assert.deepEqual(main(['order', 'two', 'one'], { root: f.root }).order, ['two', 'one']);
  assert.throws(() => main(['order', 'missing'], { root: f.root }), /Unknown project/);
  main(['spacer', '--project', 'one', '--before', 'large'], { root: f.root });
  assert.equal(readConfig(f.root).config.applications[1].spacerBefore, 'large');
  main(['spacer', '--project', 'one', '--before', 'none'], { root: f.root });
  assert.equal('spacerBefore' in readConfig(f.root).config.applications[1], false);
  main(['group', '--project', 'one', '--name', 'work'], { root: f.root });
  assert.deepEqual(main(['groups', 'personal'], { root: f.root }).shown, ['personal']);
  const one = readConfig(f.root).applications.find(app => app.id === 'one');
  assert.equal(one.dock, false); assert.equal(one.hiddenByGroup, true);
  assert.equal(readConfig(f.root).applications.find(app => app.id === 'two').dock, true);
  main(['groups', 'all'], { root: f.root });
  assert.equal(readConfig(f.root).applications.find(app => app.id === 'one').dock, true);
  assert.throws(() => main(['group', '--project', 'one', '--name', 'bad/group'], { root: f.root }), /group/);
});

test('remove takes a project out of the configuration and the Dock, and rename sets its old app aside', async t => {
  const f = fixture(t), apps = path.join(f.parent, 'Apps'), docks = [], resets = [], registered = [];
  const make = (name, id) => { const bundle = path.join(apps, name + '.app'); fs.mkdirSync(path.join(bundle, 'Contents'), { recursive: true }); fs.writeFileSync(path.join(bundle, 'Contents/Info.plist'), JSON.stringify({ CFBundleIdentifier: id })); return bundle; };
  const options = { root: f.root, applicationsDir: apps, platform: 'darwin', checkTools: () => {}, syncLoginItems: () => [], run: (_command, args) => fs.readFileSync(args.at(-1), 'utf8'), updateDock: applications => { docks.push(applications.map(app => [app.id, app.dock])); return true; }, installApp: app => path.join(apps, app.name + '.app'), stopService: async () => ({ stopped: true }), registerApp: (bundle, on) => registered.push([path.basename(bundle), on]), resetPermissions: id => resets.push([id, fs.existsSync(path.join(apps, 'First.app')) || fs.existsSync(path.join(apps, 'Mac Dock Helper.app'))]) };
  const old = make('ONE', 'local.mac-osx-dock.one');
  const renamed = main(['rename', '--project', 'one', '--name', 'First'], options);
  assert.deepEqual(renamed.removed, [old]); assert.equal(fs.existsSync(old), false);
  assert.equal(readConfig(f.root).config.applications[0].name, 'First');
  make('First', 'local.mac-osx-dock.one');
  const removed = await main(['remove', '--project', 'one', '--stop'], options);
  assert.deepEqual(removed.stopped, ['one']); assert.equal(removed.project, 'one');
  assert.deepEqual(readConfig(f.root).config.applications.map(app => app.id), ['two']);
  assert.deepEqual(docks.at(-1), [['one', false], ['two', true]]);
  assert.throws(() => main(['remove', '--project', 'ghost'], options), /Unknown project/);
  // Privacy permissions are cleared while the app still exists, and a full uninstall clears the helper's too.
  assert.deepEqual(removed.permissionsReset, ['local.mac-osx-dock.one']);
  make('Mac Dock Helper', 'local.mac-osx-dock-helper');
  const uninstalled = await main(['uninstall'], options);
  assert.deepEqual(uninstalled.permissionsReset, ['local.mac-osx-dock-helper']);
  assert.deepEqual(resets, [['local.mac-osx-dock.one', true], ['local.mac-osx-dock-helper', true]]);
  assert.equal(fs.existsSync(path.join(apps, 'Mac Dock Helper.app')), false);
  assert.deepEqual(registered, [['First.app', true], ['Mac Dock Helper.app', true]]);
  assert.ok(fs.readdirSync(path.join(f.root, 'local/backups')).every(name => /^[a-z0-9-]+-\d+(-\d+)?\.app\.zip$/.test(name)));
});

test('a color given to an option is not mistaken for a pasted shell comment', async t => {
  const f = fixture(t);
  // The color reaches the icon builder, which refuses it as a color rather than as a usage mistake.
  await assert.rejects(Promise.resolve().then(() => main(['icon', '--project', 'one', '--letter', '--background', '#zzzzzz'], { root: f.root })), /Colors must look like/);
  assert.equal(main(['plan', '#', 'note'], { root: f.root }).applications.length, 2);
});

test('ports lists each project port and the next free one, and doctor flags a shared port', t => {
  const f = fixture(t);
  f.config.applications.push(f.app('six', { launch: { kind: 'process', command: 'node', args: ['server.mjs'], port: 4703, route: '/' } })); f.write();
  const result = main(['ports'], { root: f.root, inUse: port => port === 3000 });
  assert.deepEqual(result.ports.map(item => [item.id, item.port, item.shared]), [['one', 4703, true], ['six', 4703, true]]);
  assert.equal(result.nextFree, 3001);
  const report = main(['doctor'], { root: f.root, platform: 'darwin', serviceState: () => 'stopped' });
  assert.ok(report.checks.some(check => !check.ok && check.name === 'Port 4703'));
});

test('add --from detects the project and refuses one that is already listed', t => {
  const f = fixture(t), web = path.join(f.parent, 'web-app');
  fs.mkdirSync(path.join(web, 'node_modules/next/dist/bin'), { recursive: true }); fs.writeFileSync(path.join(web, 'node_modules/next/dist/bin/next'), '');
  fs.writeFileSync(path.join(web, 'package.json'), JSON.stringify({ name: 'web-app', dependencies: { next: '15' } }));
  fs.mkdirSync(path.join(web, '.git')); fs.writeFileSync(path.join(web, '.git/config'), '[remote "origin"]\n\turl = git@github.com:acme/web-app.git\n');
  const added = main(['add', '--from', web, '--group', 'work'], { root: f.root, inUse: () => false }).added;
  assert.equal(added.name, 'Web App'); assert.equal(added.launch.args[0], 'node_modules/next/dist/bin/next');
  assert.deepEqual(added.launch.args.slice(1), ['dev', '-H', '127.0.0.1', '-p', '3000']);
  assert.deepEqual(added.links, { github: 'acme/web-app' }); assert.equal(added.group, 'work');
  assert.throws(() => main(['add', '--from', web], { root: f.root, inUse: () => false }), /already exists/);
});

test('detection recognizes Compose, plain Node servers, static pages and linked Supabase projects', t => {
  const f = fixture(t), make = (name, files) => { const dir = path.join(f.parent, name); fs.mkdirSync(dir, { recursive: true }); for (const [file, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); } return dir; };
  assert.deepEqual(detectProject(make('stack', { 'compose.yml': 'services:\n  web:\n    ports: ["127.0.0.1:8088:80"]\n' })).entry.launch, { kind: 'compose', file: 'compose.yml', port: 8088, route: '/' });
  const node = detectProject(make('api', { 'server.js': '', 'package.json': '{"scripts":{"start":"node server.js --port 4555"}}' }), { taken: new Set([4555]) }).entry.launch;
  assert.deepEqual([node.args, node.port], [['server.js'], 4556]);
  assert.equal(detectProject(make('site', { 'dist/index.html': '' })).entry.launch.file, 'dist/index.html');
  assert.equal(detectProject(make('db', { 'index.html': '', 'supabase/.temp/project-ref': 'abcdefghijklmnopqrst\n' })).entry.links.supabase, 'abcdefghijklmnopqrst');
  assert.equal(githubRepository(make('https', { '.git/config': '[remote "origin"]\n\turl = https://github.com/acme/site.git\n' })), 'acme/site');
  assert.equal(freePort(3000, new Set([3000, 3001]), port => port === 3002), 3003);
});

test('Lucide icons keep only plain shapes, and icon options are checked', () => {
  const svg = '<!-- @license lucide-static --><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 15v5" /><circle cx="12" cy="12" r="3"/></svg>';
  assert.deepEqual(lucideShapes(svg), [['path', { d: 'M12 15v5' }], ['circle', { cx: '12', cy: '12', r: '3' }]]);
  for (const bad of ['<svg><script>alert(1)</script></svg>', '<svg><path d="M0" onload="x()"/><image href="x"/></svg>', '<html></html>', '<svg><path d="url(javascript:x)"/></svg>']) assert.throws(() => lucideShapes(bad), /Unsupported|Not a Lucide|no shapes/, bad);
  const out = lucideIconSvg(lucideShapes(svg), { background: '#123456', scale: 0.5 });
  assert.match(out, /<rect x="100" y="100" width="824" height="824" rx="185"/); assert.match(out, /stroke="#ffffff"/); assert.match(out, /<circle cx="12" cy="12" r="3"\/>/);
  assert.match(letterIconSvg('my app', {}), />M<\/text>/);
  assert.equal(iconOptions({ background: '0F766E' }).background, '#0f766e');
  for (const [option, message] of [[{ background: 'red' }, /Colors/], [{ scale: 2 }, /size/], [{ stroke: 9 }, /Stroke/]]) assert.throws(() => iconOptions(option), message);
  const catalog = { icons: [['rocket', ['launch']], ['git-branch', ['code']], ['badge', ['rocket']]] };
  assert.deepEqual(searchCatalog(catalog, 'rocket'), ['rocket', 'badge']);
  assert.deepEqual(searchCatalog(catalog, 'code branch'), ['git-branch']);
});

test('icon builds the artwork from a cached Lucide icon and points the project at it', async t => {
  const f = fixture(t), cache = path.join(f.root, 'local/cache/lucide');
  fs.mkdirSync(path.join(cache, '1.0.0'), { recursive: true });
  fs.writeFileSync(path.join(cache, 'catalog.json'), JSON.stringify({ version: '1.0.0', fetched: Date.now(), icons: [['rocket', []]] }));
  fs.writeFileSync(path.join(cache, '1.0.0/rocket.svg'), '<svg><path d="M1 1"/></svg>');
  const rendered = [];
  const result = await main(['icon', '--project', 'one', '--lucide', 'rocket', '--background', '#0f766e', '--scale', '0.6'], { root: f.root, fetch: () => assert.fail('fetched'), renderIcon: (folder, icns, options) => { rendered.push([folder, icns, options]); fs.writeFileSync(icns, 'icns'); } });
  assert.equal(result.icon, 'assets/one/icon.icns');
  assert.equal(readConfig(f.root).config.applications[0].icon, 'assets/one/icon.icns');
  assert.match(fs.readFileSync(path.join(f.root, 'assets/one/source.svg'), 'utf8'), /#[0-9a-f]{6}/);
  assert.deepEqual(rendered[0][2], { fitted: true });
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.root, 'assets/one/manifest.json'), 'utf8')).generator.lucide, 'rocket');
  await assert.rejects(makeProjectIcon(f.root, { id: 'one', name: 'One' }, { lucide: '../etc' }), /Lucide icon names/);
});

test('the loading page answers only to its own address and moves on when the service is ready', async () => {
  const page = await startLoadingPage({ name: 'Web <App>', icon: '/nowhere/icon.icns' });
  const port = new URL(page.url).port;
  const get = (url, host = `127.0.0.1:${port}`) => new Promise(resolve => http.get(url, { headers: { host } }, response => { let body = ''; response.on('data', chunk => { body += chunk; }); response.on('end', () => resolve({ status: response.statusCode, body, headers: response.headers })); }));
  const home = await get(page.url);
  assert.equal(home.status, 200); assert.match(home.body, /Starting Web &lt;App&gt;/); assert.match(home.headers['content-security-policy'], /default-src 'none'/);
  assert.equal((await get(page.url, `localhost:${port}`)).status, 403);
  assert.deepEqual(JSON.parse((await get(page.url + 'status')).body), { state: 'starting' });
  page.ready('http://127.0.0.1:3000/');
  assert.deepEqual(JSON.parse((await get(page.url + 'status')).body), { state: 'ready', target: 'http://127.0.0.1:3000/' });
  await page.settle(100); page.close();
});

test('a launch shows the loading page at once, and start and reopen modes open less', async t => {
  const f = fixture(t), opened = [];
  const app = loadConfig(f.root).applications[0];
  const spawn = () => { const child = new EventEmitter(); child.pid = 999999; child.unref = () => {}; return child; };
  const loading = async () => ({ url: 'http://127.0.0.1:1/', ready: target => opened.push(['ready', target]), fail: () => {}, settle: async () => {}, close: () => {} });
  let checks = 0;
  await launchApplication(app, { ownsPort: () => ++checks > 1, probe: async () => true, run: () => '', spawn, loading, openWorkspace: (_app, target, options) => opened.push([target, options.full]) });
  assert.deepEqual(opened, [['http://127.0.0.1:1/', true], ['ready', 'http://127.0.0.1:4703/']]);
  opened.length = 0;
  await launchApplication(app, { mode: 'start', ownsPort: () => true, probe: async () => true, run: () => '', loading, openWorkspace: () => assert.fail('opened') });
  await launchApplication(app, { mode: 'reopen', ownsPort: () => true, probe: async () => true, run: () => '', loading, openWorkspace: (_app, target, options) => opened.push([target, options.full]) });
  assert.deepEqual(opened, [['http://127.0.0.1:4703/', false]]);
  f.config.applications[0].launch = { kind: 'url', url: 'https://example.com/' }; f.write();
  const result = await launchApplication(loadConfig(f.root).applications[0], { run: () => assert.fail('ran'), openWorkspace: () => {} });
  assert.equal(result.opened, 'https://example.com/');
});

test('a placed workspace goes to the helper as a request; without the helper the launcher opens it itself', t => {
  const f = fixture(t), calls = [];
  f.config.applications[0].workspace = { open: [{ page: 'app', position: 'left' }, { app: 'Docker' }] }; f.write();
  const app = loadConfig(f.root).applications[0];
  openWorkspace({ ...app, applicationsDir: path.join(f.parent, 'Apps') }, 'http://127.0.0.1:4703/', { execute: (command, args) => calls.push([command, args]) });
  assert.deepEqual(calls.map(call => call[1].at(-1)), ['http://127.0.0.1:4703/', 'Docker']);
  fs.mkdirSync(path.join(f.parent, 'Apps/Mac Dock Helper.app'), { recursive: true }); calls.length = 0;
  openWorkspace({ ...app, applicationsDir: path.join(f.parent, 'Apps') }, 'http://127.0.0.1:4703/', { execute: (command, args) => calls.push([command, args]) });
  assert.deepEqual(calls, [['/usr/bin/open', ['-g', path.join(f.parent, 'Apps/Mac Dock Helper.app')]]]);
  const [request] = fs.readdirSync(path.join(f.root, 'local/place'));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.root, 'local/place', request), 'utf8')), { id: 'one', target: 'http://127.0.0.1:4703/', full: true });
  assert.equal(fs.statSync(path.join(f.root, 'local/place', request)).mode & 0o777, 0o600);
});

test('the helper re-checks each request, refuses foreign pages, and opens without placing when not allowed', t => {
  const f = fixture(t), calls = [];
  f.config.applications[0].workspace = { browser: 'Safari', open: [{ page: 'app', position: 'left' }] }; f.write();
  const folder = path.join(f.root, 'local/place');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, '1.json'), JSON.stringify({ id: 'one', target: 'https://evil.example/' }));
  fs.writeFileSync(path.join(folder, '2.json'), JSON.stringify({ id: 'one', target: 'http://127.0.0.1:4703/' }));
  const execute = (command, args) => { calls.push([command, args]); if (command === '/usr/bin/osascript' && args.includes('System Events')) { const error = new Error('not allowed'); error.stderr = 'osascript is not allowed assistive access (-1719)'; throw error; } return ''; };
  drain(f.root, execute);
  const pages = calls.filter(([command, args]) => command === '/usr/bin/osascript' && args.includes('make new document with properties {URL:(item 1 of argv)}')).map(([, args]) => args.at(-1));
  assert.deepEqual(pages, ['http://127.0.0.1:4703/']);
  assert.deepEqual(fs.readdirSync(folder).filter(name => name.endsWith('.json')), []);
  // Without permission, steps still open and report that they were not placed.
  const outcome = executeSteps([{ command: '/usr/bin/open', args: ['x'], application: 'Safari', position: 'left' }], { execute: (command, args) => { if (command === '/usr/bin/osascript') { const error = new Error('x'); error.stderr = 'not allowed assistive access'; throw error; } return command.endsWith('plutil') ? 'com.apple.Safari' : ''; } });
  assert.equal(outcome[0].opened, true); assert.notEqual(outcome[0].placed, true);
});

test('services can start at login, and login items are removed when no longer wanted', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dock-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const app = { id: 'web', name: 'Web', enabled: true, startAtLogin: true, tools: { node: '/usr/local/bin/node' } };
  assert.deepEqual(syncLoginItems([app], '/Apps', home), [{ written: 'local.mac-osx-dock.web.plist' }]);
  const plist = fs.readFileSync(path.join(home, 'Library/LaunchAgents/local.mac-osx-dock.web.plist'), 'utf8');
  assert.match(plist, /<string>\/Apps\/Web.app\/Contents\/Resources\/launch.mjs<\/string><string>start<\/string>/);
  assert.deepEqual(syncLoginItems([app], '/Apps', home), []);
  fs.writeFileSync(path.join(home, 'Library/LaunchAgents/com.other.plist'), 'keep');
  assert.deepEqual(syncLoginItems([{ ...app, startAtLogin: false }], '/Apps', home), [{ removed: 'local.mac-osx-dock.web.plist' }]);
  assert.ok(fs.existsSync(path.join(home, 'Library/LaunchAgents/com.other.plist')));
});

test('new project fields are checked: url launchers, spacers, groups and start at login', t => {
  const f = fixture(t);
  const check = (change, message) => { const entry = { ...f.app('x'), ...change }; f.config.applications = [entry]; f.write(); const { problems } = readConfig(f.root); if (message) assert.match(problems[0]?.error ?? '', message, JSON.stringify(change)); else assert.deepEqual(problems, []); };
  check({ launch: { kind: 'url', url: 'https://example.com/' } });
  check({ launch: { kind: 'url', url: 'http://example.com/' } }, /https/);
  check({ spacerBefore: 'huge' }, /spacerBefore/);
  check({ startAtLogin: true });
  check({ startAtLogin: true, launch: { kind: 'file', file: 'index.html' } }, /startAtLogin/);
  check({ launch: { kind: 'url', url: 'https://example.com/', lifecycle: 'detached' } }, /lifecycle/);
  check({ workspace: { open: [{ page: 'vercel:logs' }] }, links: { vercel: 'acme/web' } });
  f.config.settings.dockGroups = 'work'; f.config.applications = [f.app('x')]; f.write();
  assert.throws(() => readConfig(f.root), /dockGroups/);
});

test('the control panel needs its session cookie, its own address and a same-origin header to change anything', async t => {
  const f = fixture(t);
  const ui = await createUiServer(f.root, { run: () => { throw new Error('no native commands'); }, readDock: () => ({ 'persistent-apps': [] }), applications: { browsers: [], terminals: [], editors: [], apps: [] }, cli: { main, editProject, addProject, reorder, setSettings, renameProject } });
  t.after(() => ui.server.close());
  const base = `http://127.0.0.1:${ui.port}`;
  const request = (pathname, { method = 'GET', headers = {}, body } = {}) => new Promise(resolve => {
    const call = http.request(base + pathname, { method, headers: { host: `127.0.0.1:${ui.port}`, ...headers } }, response => { let text = ''; response.on('data', chunk => { text += chunk; }); response.on('end', () => resolve({ status: response.statusCode, text, headers: response.headers })); });
    call.end(body);
  });
  assert.equal((await request('/api/state')).status, 403);
  assert.equal((await request('/?t=wrong')).status, 403);
  const login = await request(`/?t=${ui.token}`);
  assert.equal(login.status, 303);
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  assert.match(login.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
  const state = JSON.parse((await request('/api/state', { headers: { cookie } })).text);
  assert.deepEqual(state.projects.map(project => project.entry.id), ['one', 'two']);
  assert.equal((await request('/api/state', { headers: { cookie, host: `evil.example:${ui.port}` } })).status, 403);
  const order = body => request('/api/order', { method: 'POST', body: JSON.stringify(body), headers: { cookie, 'content-type': 'application/json', origin: base, 'x-macdock': '1' } });
  assert.equal((await request('/api/order', { method: 'POST', body: '{"ids":["two"]}', headers: { cookie, origin: 'https://evil.example' } })).status, 403);
  assert.equal((await request('/api/order', { method: 'POST', body: '{"ids":["two"]}', headers: { cookie, origin: base } })).status, 403);
  assert.deepEqual(JSON.parse((await order({ ids: ['two'] })).text).order, ['two', 'one']);
  assert.equal((await request('/../config/projects.json', { headers: { cookie } })).status, 404);
  const saved = await request('/api/projects', { method: 'POST', body: JSON.stringify({ original: 'one', entry: { ...f.app('one'), name: 'Renamed', workspace: { open: [{ page: 'app', position: 'left' }] } } }), headers: { cookie, 'content-type': 'application/json', origin: base, 'x-macdock': '1' } });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(readConfig(f.root).config.applications.find(app => app.id === 'one').name, 'Renamed');
  const refused = await request('/api/projects', { method: 'POST', body: JSON.stringify({ original: 'one', entry: { ...f.app('one'), launch: { kind: 'url', url: 'http://example.com/' } } }), headers: { cookie, 'content-type': 'application/json', origin: base, 'x-macdock': '1' } });
  assert.equal(refused.status, 400); assert.match(JSON.parse(refused.text).error, /https/);
});

test('a full uninstall takes the Mac Dock app off the Dock and closes a running control panel', async t => {
  const f = fixture(t), apps = path.join(f.parent, 'Apps'), killed = [];
  const tile = id => ({ 'tile-data': { 'bundle-identifier': id } });
  const kept = dockTiles([tile('com.apple.Safari'), tile('local.mac-osx-dock-settings'), tile('local.mac-osx-dock.gone')], [], '/Apps', { removeOrphans: true });
  assert.deepEqual(kept.map(item => item['tile-data']['bundle-identifier']), ['com.apple.Safari']);
  // apply leaves the Mac Dock tile where it is.
  assert.equal(dockTiles([tile('local.mac-osx-dock-settings')], [], '/Apps').length, 1);
  fs.mkdirSync(path.join(f.root, 'local'), { recursive: true });
  fs.writeFileSync(path.join(f.root, 'local/ui.json'), JSON.stringify({ pid: 4242, port: 1, token: 'x' }));
  const options = { root: f.root, applicationsDir: apps, platform: 'darwin', checkTools: () => {}, syncLoginItems: () => [], updateDock: () => true, kill: (pid, signal) => killed.push([pid, signal]),
    run: (command, args) => command === '/bin/ps' ? '/opt/homebrew/bin/node /x/scripts/dock.mjs ui --open\n' : fs.readFileSync(args.at(-1), 'utf8') };
  const result = await main(['uninstall'], options);
  assert.equal(result.panelClosed, true); assert.deepEqual(killed, [[4242, 'SIGTERM']]);
  assert.equal(fs.existsSync(path.join(f.root, 'local/ui.json')), false);
  // A recorded process that is not the panel is never signalled.
  fs.writeFileSync(path.join(f.root, 'local/ui.json'), JSON.stringify({ pid: 4243 }));
  await main(['uninstall'], { ...options, run: (command, args) => command === '/bin/ps' ? '/usr/bin/vim notes\n' : fs.readFileSync(args.at(-1), 'utf8') });
  assert.deepEqual(killed, [[4242, 'SIGTERM']]);
});

test('first-run setup allows a code folder once, finds the apps in it, and remembers that it ran', async t => {
  const f = fixture(t), code = fs.mkdtempSync(path.join(os.tmpdir(), 'dock-code-'));
  t.after(() => fs.rmSync(code, { recursive: true, force: true }));
  fs.mkdirSync(path.join(code, 'api')); fs.writeFileSync(path.join(code, 'api/server.js'), '');
  fs.mkdirSync(path.join(code, 'site')); fs.writeFileSync(path.join(code, 'site/index.html'), '');
  fs.mkdirSync(path.join(code, 'notes')); fs.mkdirSync(path.join(code, '.hidden'));
  f.config.applications.push(f.app('outside', { checkout: path.join(code, 'api') })); f.write();
  const ui = await createUiServer(f.root, { run: () => { throw new Error('no native commands'); }, readDock: () => ({ 'persistent-apps': [] }), inUse: () => false, applications: { browsers: [], terminals: [], editors: [], apps: [] }, cli: { main, editProject, addProject, reorder, setSettings, renameProject } });
  t.after(() => ui.server.close());
  const base = `http://127.0.0.1:${ui.port}`;
  const request = (pathname, { method = 'GET', body } = {}) => new Promise(resolve => {
    const call = http.request(base + pathname, { method, headers: { host: `127.0.0.1:${ui.port}`, cookie: `macdock=${ui.token}`, origin: base, 'x-macdock': '1', 'content-type': 'application/json' } }, response => { let text = ''; response.on('data', chunk => { text += chunk; }); response.on('end', () => resolve({ status: response.statusCode, json: JSON.parse(text || '{}') })); });
    call.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const login = await new Promise(resolve => http.get(`${base}/?t=${ui.token}`, { headers: { host: `127.0.0.1:${ui.port}` } }, resolve));
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  assert.match(cookie, /=/);
  let state = (await request('/api/state')).json;
  assert.equal(state.setupDone, false);
  const real = fs.realpathSync.native(code);
  assert.deepEqual(state.blockedFolders.map(item => [item.folder, item.names]), [[real, ['OUTSIDE']]]);
  assert.equal(state.projects.find(project => project.entry.id === 'outside').blockedFolder, real);
  assert.equal(state.suggestedFolders[0], real);
  assert.deepEqual((await request('/api/allow-folder', { method: 'POST', body: { folder: code } })).json, { allowed: true, added: true });
  assert.deepEqual((await request('/api/allow-folder', { method: 'POST', body: { folder: path.join(code, 'api') } })).json, { allowed: true, added: false });
  state = (await request('/api/state')).json;
  assert.deepEqual(state.blockedFolders, []);
  const { found } = (await request(`/api/scan?folder=${encodeURIComponent(code)}`)).json;
  assert.deepEqual(found.map(item => [item.name, Boolean(item.added), Boolean(item.recognized)]), [['api', true, false], ['notes', false, false], ['site', false, true]]);
  assert.equal(found[2].entry.launch.kind, 'file');
  assert.equal((await request('/api/scan?folder=%2Fno%2Fsuch')).status, 400);
  assert.equal((await request('/api/setup-done', { method: 'POST', body: {} })).status, 200);
  assert.equal((await request('/api/state')).json.setupDone, true);
});

test('the control panel starts from the example configuration, apply refreshes an installed Mac Dock app, and purge forgets setup', async t => {
  const f = fixture(t), apps = path.join(f.parent, 'Apps'), refreshed = [];
  fs.copyFileSync(path.join(f.root, 'config/projects.json'), path.join(f.root, 'config/projects.example.json'));
  fs.rmSync(path.join(f.root, 'config/projects.json'));
  const panel = await main(['ui', '--no-open'], { root: f.root, run: () => { throw new Error('no native commands'); }, readDock: () => ({ 'persistent-apps': [] }), applications: { browsers: [], terminals: [], editors: [], apps: [] } });
  t.after(() => panel.server.close());
  assert.ok(fs.existsSync(path.join(f.root, 'config/projects.json')));
  fs.chmodSync(path.join(f.root, 'config/projects.json'), 0o600);
  const options = { root: f.root, applicationsDir: apps, platform: 'darwin', checkTools: () => {}, syncLoginItems: () => [], updateDock: () => false, installApp: app => path.join(apps, app.name + '.app'),
    installSettingsApp: (...args) => { refreshed.push(args[1]); return { bundle: path.join(apps, 'Mac Dock.app') }; }, run: (_command, args) => fs.readFileSync(args.at(-1), 'utf8') };
  main(['apply'], options);
  assert.deepEqual(refreshed, []);
  fs.mkdirSync(path.join(apps, 'Mac Dock.app/Contents'), { recursive: true });
  fs.writeFileSync(path.join(apps, 'Mac Dock.app/Contents/Info.plist'), JSON.stringify({ CFBundleIdentifier: 'local.mac-osx-dock-settings' }));
  main(['apply'], options);
  assert.deepEqual(refreshed, [apps]);
  fs.mkdirSync(path.join(f.root, 'local'), { recursive: true }); fs.writeFileSync(path.join(f.root, 'local/setup-done'), 'x');
  await main(['uninstall', '--purge'], { ...options, resetPermissions: () => {}, registerApp: () => {} });
  assert.equal(fs.existsSync(path.join(f.root, 'local/setup-done')), false);
});

test('the control panel shows why a change was refused, but never the details of an unexpected failure', t => {
  t.mock.method(console, 'error', () => {});
  assert.equal(publicMessage(new Error('Colors must look like #0f766e\n    at iconOptions (icons.mjs:40:11)')), 'Colors must look like #0f766e');
  const generic = /^Something went wrong/;
  assert.match(publicMessage(new TypeError("Cannot read properties of undefined (reading 'launch')")), generic);
  assert.match(publicMessage(Object.assign(new Error("ENOENT: no such file or directory, open '/Users/me/x'"), { code: 'ENOENT' })), generic);
  assert.match(publicMessage('a thrown string'), generic);
  assert.equal(console.error.mock.callCount(), 3);
});
