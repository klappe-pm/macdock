#!/usr/bin/env node
// Opens a project's workspace and places its windows. Run by the Mac Dock Helper app, so that macOS
// asks once, for that one app, before windows can be moved (Privacy & Security > Accessibility).
// Requests are small JSON files in local/place/, written by a launcher: { id, target, full }.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readConfig, logEvent, run } from './core.mjs';
import { planWorkspace, displays, frameFor, findApplication, defaultBrowser } from './workspace.mjs';

const COUNT = ['on run argv', 'tell application "System Events"', 'set found to (every process whose bundle identifier is (item 1 of argv))', 'if found is {} then return 0', 'return count of windows of (item 1 of found)', 'end tell', 'end run'];
// Waits for the window the open command made, then moves and sizes the front window of the application.
const PLACE = ['on run argv', 'set bundleId to item 1 of argv', 'set priorCount to (item 2 of argv) as integer',
  'set {x, y, w, h} to {(item 3 of argv) as integer, (item 4 of argv) as integer, (item 5 of argv) as integer, (item 6 of argv) as integer}',
  'tell application "System Events"', 'repeat 100 times', 'set found to (every process whose bundle identifier is bundleId)',
  'if found is not {} then', 'if (count of windows of (item 1 of found)) > priorCount then exit repeat', 'end if', 'delay 0.1', 'end repeat',
  'set found to (every process whose bundle identifier is bundleId)', 'if found is {} then return "missing"',
  'if (count of windows of (item 1 of found)) is 0 then return "no window"',
  'tell window 1 of (item 1 of found)', 'set position to {x, y}', 'set size to {w, h}', 'end tell', 'end tell', 'return "placed"', 'end run'];
const SCREENS = 'ObjC.import("AppKit"); const all = $.NSScreen.screens, out = []; for (let i = 0; i < all.count; i++) { const s = all.objectAtIndex(i), f = s.frame, v = s.visibleFrame; out.push({ frame: [f.origin.x, f.origin.y, f.size.width, f.size.height], visible: [v.origin.x, v.origin.y, v.size.width, v.size.height] }); } JSON.stringify(out)';
const PROMPT = 'ObjC.import("ApplicationServices"); $.AXIsProcessTrustedWithOptions($({ AXTrustedCheckOptionPrompt: true })); ""';
const script = lines => lines.flatMap(line => ['-e', line]);
const permissionError = error => /assistive|-1719|-25211|not allowed/i.test(String(error?.stderr ?? error?.message ?? ''));

// Runs every step. Placement is attempted only when `place` is true; without permission, windows
// still open where the application puts them, and the launch never fails because of placement.
export function executeSteps(steps, { execute = run, place = true, root, id } = {}) {
  let areas = null, allowed = place;
  const bundleOf = name => { const file = findApplication(name); if (!file) return null; try { return execute('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', path.join(file, 'Contents/Info.plist')]).trim(); } catch { return null; } };
  const outcome = [];
  for (const step of steps) {
    const bundle = allowed && step.position && step.application ? bundleOf(step.application) : null;
    let before = 0;
    if (bundle) { try { before = Number(execute('/usr/bin/osascript', [...script(COUNT), '--', bundle])) || 0; } catch (error) { if (permissionError(error)) { allowed = false; permissionNeeded(execute, root, id); } } }
    try { execute(step.command, step.args); } catch { outcome.push({ ...step, opened: false }); continue; }
    if (!bundle || !allowed) { outcome.push({ ...step, opened: true }); continue; }
    try {
      areas ??= displays(JSON.parse(execute('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCREENS])));
      const area = areas[(step.display ?? 1) - 1] ?? areas[0];
      const [x, y, w, h] = frameFor(step.position, area);
      const placed = String(execute('/usr/bin/osascript', [...script(PLACE), '--', bundle, String(before), String(x), String(y), String(w), String(h)])).trim();
      outcome.push({ ...step, opened: true, placed: placed === 'placed' });
    } catch (error) {
      if (permissionError(error)) { allowed = false; permissionNeeded(execute, root, id); }
      outcome.push({ ...step, opened: true, placed: false });
    }
  }
  return outcome;
}

// The system prompt is shown once. After that, the helper only records that it was not allowed.
function permissionNeeded(execute, root, id) {
  if (!root) return;
  logEvent(root, id, 'placement-not-allowed', { fix: 'System Settings > Privacy & Security > Accessibility: allow Mac Dock Helper' });
  const marker = path.join(root, 'local/place/.prompted');
  if (fs.existsSync(marker)) return;
  try { fs.writeFileSync(marker, new Date().toISOString(), { mode: 0o600 }); execute('/usr/bin/osascript', ['-l', 'JavaScript', '-e', PROMPT]); } catch {}
}

// Drains the request folder. Each request is re-checked against the current configuration.
export function drain(root, execute = run) {
  const folder = path.join(root, 'local/place');
  const handled = [];
  for (let round = 0; round < 20; round++) {
    let files = [];
    try { files = fs.readdirSync(folder).filter(name => name.endsWith('.json')).sort(); } catch { return handled; }
    if (!files.length) return handled;
    for (const name of files) {
      const file = path.join(folder, name);
      let request;
      try { const stat = fs.lstatSync(file); if (!stat.isFile() || stat.uid !== process.getuid?.()) throw new Error(); request = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
      fs.rmSync(file, { force: true });
      if (!request || typeof request.id !== 'string') continue;
      try {
        const app = readConfig(root).applications.find(item => item.id === request.id);
        if (!app?.enabled) continue;
        const steps = planWorkspace(app, appTarget(app, request.target), { full: request.full !== false, browser: defaultBrowser(execute) });
        executeSteps(steps, { execute, root, id: app.id });
        handled.push(app.id);
      } catch (error) { logEvent(root, request.id, 'failed', { error: String(error.message).slice(0, 300) }); }
    }
  }
  return handled;
}

// The page a request may open as the project's own: its loading page or service on this machine,
// its local HTTPS address, its file, or its configured address. Nothing else.
function appTarget(app, target) {
  if (typeof target !== 'string') return null;
  if (app.launch.kind === 'file') return target === path.join(app.checkout, app.launch.file) ? target : null;
  if (app.launch.kind === 'url') return target === app.launch.url ? target : null;
  let url;
  try { url = new URL(target); } catch { return null; }
  if (app.launch.kind === 'compose' && app.launch.open && url.href === new URL(app.launch.open).href) return url.href;
  return url.protocol === 'http:' && url.hostname === '127.0.0.1' && !url.username && !url.password ? url.href : null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const helper = JSON.parse(fs.readFileSync(new URL('./helper.json', import.meta.url), 'utf8'));
    drain(helper.managerRoot);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
