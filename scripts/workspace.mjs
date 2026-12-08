// A project's workspace: the pages, terminal, editor and apps a Dock click opens, and where each
// window goes on the screen. This module only validates and plans. Opening and placing windows
// happens in place.mjs, run by the Mac Dock Helper app, so one app holds the macOS permission.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CONTROL = /[\0-\x1f\x7f]/;
export const APP_NAME = /^[A-Za-z0-9][A-Za-z0-9 .+&()_-]{0,63}$/;
const PROFILE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/;
export const POSITIONS = ['full', 'center', 'left', 'right', 'top', 'bottom', 'left-third', 'center-third', 'right-third', 'left-two-thirds', 'right-two-thirds', 'top-left', 'top-right', 'bottom-left', 'bottom-right'];

// Browsers that accept a profile and a new-window flag on the command line.
export const CHROMIUM = {
  'Google Chrome': 'Google/Chrome', 'Google Chrome Canary': 'Google/Chrome Canary', 'Brave Browser': 'BraveSoftware/Brave-Browser',
  'Microsoft Edge': 'Microsoft Edge', Vivaldi: 'Vivaldi', Chromium: 'Chromium', Opera: 'com.operasoftware.Opera',
};
const FIREFOX = ['Firefox', 'Firefox Developer Edition', 'Firefox Nightly', 'Zen', 'Zen Browser', 'LibreWolf', 'Waterfox'];
const BROWSER_IDS = {
  'com.apple.safari': 'Safari', 'com.google.chrome': 'Google Chrome', 'com.google.chrome.canary': 'Google Chrome Canary', 'com.brave.browser': 'Brave Browser',
  'com.microsoft.edgemac': 'Microsoft Edge', 'com.vivaldi.vivaldi': 'Vivaldi', 'org.chromium.chromium': 'Chromium', 'com.operasoftware.opera': 'Opera',
  'org.mozilla.firefox': 'Firefox', 'org.mozilla.firefoxdeveloperedition': 'Firefox Developer Edition', 'org.mozilla.nightly': 'Firefox Nightly',
  'company.thebrowser.browser': 'Arc', 'app.zen-browser.zen': 'Zen', 'com.kagi.kagimacos': 'Orion',
};

// Shortcuts to the project's pages on services it uses. Each needs the matching entry in `links`.
export const PRESETS = {
  github: ['github', ''], 'github:pulls': ['github', '/pulls'], 'github:drafts': ['github', '/pulls?q=is%3Apr+is%3Aopen+draft%3Atrue'],
  'github:mine': ['github', '/pulls?q=is%3Apr+is%3Aopen+author%3A%40me'], 'github:reviews': ['github', '/pulls?q=is%3Apr+is%3Aopen+review-requested%3A%40me'],
  'github:issues': ['github', '/issues'], 'github:bugs': ['github', '/issues?q=is%3Aissue+is%3Aopen+label%3Abug'],
  'github:actions': ['github', '/actions'], 'github:releases': ['github', '/releases'],
  vercel: ['vercel', ''], 'vercel:deployments': ['vercel', '/deployments'], 'vercel:logs': ['vercel', '/logs'],
  'vercel:analytics': ['vercel', '/analytics'], 'vercel:settings': ['vercel', '/settings'],
  supabase: ['supabase', ''], 'supabase:editor': ['supabase', '/editor'], 'supabase:sql': ['supabase', '/sql/new'],
  'supabase:auth': ['supabase', '/auth/users'], 'supabase:storage': ['supabase', '/storage/buckets'],
  'supabase:functions': ['supabase', '/functions'], 'supabase:logs': ['supabase', '/logs/explorer'],
};
const LINK_BASE = { github: value => `https://github.com/${value}`, vercel: value => `https://vercel.com/${value}`, supabase: value => `https://supabase.com/dashboard/project/${value}` };
const LINK_FORMAT = { github: /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/, vercel: /^[a-z0-9][a-z0-9-]{0,47}\/[a-z0-9][a-z0-9._-]{0,99}$/, supabase: /^[a-z0-9]{10,40}$/ };
const LINK_HINT = { github: 'owner/repository', vercel: 'team/project', supabase: 'a project reference' };

// Pages may be any HTTPS address, or plain HTTP on this machine only.
export function pageAddress(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error(`Invalid page address: ${String(value).slice(0, 80)}`); }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (typeof value !== 'string' || CONTROL.test(value) || value.length > 2000 || url.username || url.password || !(url.protocol === 'https:' || (url.protocol === 'http:' && loopback))) throw new Error(`Page addresses must use https, or http on this machine: ${String(value).slice(0, 80)}`);
  return url.href;
}

export function validateLinks(links) {
  if (links === undefined) return;
  if (!links || typeof links !== 'object' || Array.isArray(links)) throw new Error('links must be an object');
  for (const [key, value] of Object.entries(links)) {
    if (!LINK_FORMAT[key]) throw new Error(`Unknown link: ${key}; use github, vercel or supabase`);
    if (typeof value !== 'string' || !LINK_FORMAT[key].test(value)) throw new Error(`links.${key} must be ${LINK_HINT[key]}`);
  }
}

// "app" is the project's own page. A preset expands from the project's links. Anything else is an address.
export function resolvePage(page, links = {}, appTarget = null) {
  if (page === 'app') return appTarget;
  if (page === 'supabase:local') return 'http://127.0.0.1:54323/';
  if (Object.hasOwn(PRESETS, page)) {
    const [service, suffix] = PRESETS[page];
    if (!links[service]) throw new Error(`Page ${page} needs links.${service}`);
    return LINK_BASE[service](links[service]) + suffix;
  }
  return pageAddress(page);
}

const kindOf = item => ['page', 'terminal', 'editor', 'app'].filter(key => item[key] !== undefined);

export function validateWorkspace(workspace, app) {
  if (workspace === undefined) return;
  if (!workspace || typeof workspace !== 'object' || Array.isArray(workspace)) throw new Error('workspace must be an object');
  for (const key of Object.keys(workspace)) if (!['browser', 'profile', 'display', 'open'].includes(key)) throw new Error(`Unknown workspace setting: ${key}`);
  if (workspace.browser !== undefined && (typeof workspace.browser !== 'string' || !APP_NAME.test(workspace.browser))) throw new Error('workspace.browser must be an application name, such as Safari or Google Chrome');
  if (workspace.profile !== undefined) {
    if (typeof workspace.profile !== 'string' || !PROFILE.test(workspace.profile)) throw new Error('Invalid workspace.profile');
    if (!Object.hasOwn(CHROMIUM, workspace.browser ?? '')) throw new Error('workspace.profile needs a Chromium browser, such as Google Chrome, Brave Browser or Microsoft Edge');
  }
  const display = value => { if (value !== undefined && (!Number.isInteger(value) || value < 1 || value > 8)) throw new Error('display must be a number from 1 to 8'); };
  display(workspace.display);
  if (workspace.open === undefined) return;
  if (!Array.isArray(workspace.open) || !workspace.open.length || workspace.open.length > 12) throw new Error('workspace.open must list from 1 to 12 items');
  let appPages = 0;
  for (const item of workspace.open) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Each workspace item must be an object');
    const kinds = kindOf(item);
    if (kinds.length !== 1) throw new Error('Each workspace item needs exactly one of page, terminal, editor or app');
    for (const key of Object.keys(item)) if (![kinds[0], 'position', 'display'].includes(key)) throw new Error(`Unknown workspace item setting: ${key}`);
    if (item.position !== undefined && !POSITIONS.includes(item.position)) throw new Error(`position must be one of: ${POSITIONS.join(', ')}`);
    display(item.display);
    if (kinds[0] === 'page') {
      if (typeof item.page !== 'string') throw new Error('Invalid page');
      if (item.page === 'app') appPages++;
      else resolvePage(item.page, app.links ?? {});
    } else if (typeof item[kinds[0]] !== 'string' || !APP_NAME.test(item[kinds[0]])) throw new Error(`${kinds[0]} must be an application name`);
  }
  if (appPages > 1) throw new Error('workspace.open may list the "app" page once');
}

// Without a workspace, a click opens the project's page, as it always has.
export const workspaceItems = app => app.workspace?.open ?? [{ page: 'app' }];
export const hasPlacement = app => workspaceItems(app).some(item => item.position);

// Window frames in AppleScript's coordinates: origin at the top left of the main display.
export function displays(screens) {
  const main = screens[0];
  if (!main) return [];
  const height = main.frame[3];
  return screens.map(({ visible: [x, y, width, tall] }) => ({ x, y: height - (y + tall), width, height: tall }));
}

export function frameFor(position, area) {
  const { x, y, width: w, height: h } = area, half = w / 2, third = w / 3, mid = h / 2;
  const frames = {
    full: [x, y, w, h], center: [x + w / 6, y + h / 8, w * 2 / 3, h * 3 / 4],
    left: [x, y, half, h], right: [x + half, y, half, h], top: [x, y, w, mid], bottom: [x, y + mid, w, mid],
    'left-third': [x, y, third, h], 'center-third': [x + third, y, third, h], 'right-third': [x + 2 * third, y, third, h],
    'left-two-thirds': [x, y, 2 * third, h], 'right-two-thirds': [x + third, y, 2 * third, h],
    'top-left': [x, y, half, mid], 'top-right': [x + half, y, half, mid], 'bottom-left': [x, y + mid, half, mid], 'bottom-right': [x + half, y + mid, half, mid],
  };
  if (!frames[position]) throw new Error(`Unknown position: ${position}`);
  return frames[position].map(Math.round);
}

const APP_FOLDERS = ['/Applications', '/System/Applications', '/System/Applications/Utilities', '/Applications/Utilities', '~/Applications', '/System/Volumes/Preboot/Cryptexes/App/System/Applications'];
export function findApplication(name, home = os.homedir()) {
  if (!APP_NAME.test(name)) return null;
  for (const folder of APP_FOLDERS) {
    const candidate = path.join(folder.replace(/^~/, home), name + '.app');
    if (fs.existsSync(path.join(candidate, 'Contents/Info.plist'))) return candidate;
  }
  return null;
}

// The browser that opens web links when none is configured.
export function defaultBrowser(execute, home = os.homedir()) {
  try {
    const file = path.join(home, 'Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist');
    const handlers = JSON.parse(execute('/usr/bin/plutil', ['-extract', 'LSHandlers', 'json', '-o', '-', file]));
    const id = handlers.find(item => item?.LSHandlerURLScheme === 'https')?.LSHandlerRoleAll?.toLowerCase();
    return BROWSER_IDS[id] ?? null;
  } catch { return null; }
}

// Chromium profiles, from the browser's own Local State file: [{ directory, name }].
export function browserProfiles(browser, home = os.homedir()) {
  const folder = CHROMIUM[browser];
  if (!folder) return [];
  try {
    const state = JSON.parse(fs.readFileSync(path.join(home, 'Library/Application Support', folder, 'Local State'), 'utf8'));
    return Object.entries(state?.profile?.info_cache ?? {}).map(([directory, info]) => ({ directory, name: String(info?.name ?? directory) }));
  } catch { return []; }
}

// The arguments that open one page. A page with a position gets a window of its own.
export function pageCommand(url, { browser, profile, newWindow }) {
  if (!browser) return ['/usr/bin/open', [url]];
  // A named browser is handed an address, so a project's HTML file becomes a file:// address.
  if (url.startsWith('/')) url = pathToFileURL(url).href;
  if (Object.hasOwn(CHROMIUM, browser) && (newWindow || profile)) return ['/usr/bin/open', ['-na', browser, '--args', ...(profile ? [`--profile-directory=${profile}`] : []), ...(newWindow ? ['--new-window'] : []), url]];
  if (FIREFOX.includes(browser) && newWindow) return ['/usr/bin/open', ['-na', browser, '--args', '-new-window', url]];
  if (browser === 'Safari' && newWindow) return ['/usr/bin/osascript', ['-e', 'on run argv', '-e', 'tell application id "com.apple.Safari"', '-e', 'make new document with properties {URL:(item 1 of argv)}', '-e', 'activate', '-e', 'end tell', '-e', 'end run', '--', url]];
  return ['/usr/bin/open', ['-a', browser, url]];
}

// One plan per click: what to open, with which command, and where its window goes.
// `appTarget` is the project's own page (or its loading page); `full` is false on a click that reuses
// a running service, which reopens only the project's page.
export function planWorkspace(app, appTarget, { full = true, browser: fallback = null } = {}) {
  const workspace = app.workspace ?? {}, links = app.links ?? {}, steps = [];
  const browser = workspace.browser ?? (hasPlacement(app) ? fallback : null);
  for (const item of workspaceItems(app)) {
    if (!full && item.page !== 'app') continue;
    const position = item.position, display = item.display ?? workspace.display ?? 1;
    if (item.page !== undefined) {
      const url = resolvePage(item.page, links, appTarget);
      if (!url) continue;
      const [command, args] = pageCommand(url, { browser, profile: workspace.profile, newWindow: Boolean(position) });
      steps.push({ kind: 'page', target: url, application: browser, command, args, position, display });
    } else {
      const name = item.terminal ?? item.editor ?? item.app, kind = item.terminal ? 'terminal' : item.editor ? 'editor' : 'app';
      // Terminals and editors open at the project folder. Other apps open as they are.
      steps.push({ kind, target: name, application: name, command: '/usr/bin/open', args: ['-a', name, ...(kind === 'app' ? [] : [app.checkout])], position, display });
    }
  }
  return steps;
}
