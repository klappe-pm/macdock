// The Mac Dock control panel. Everything goes through the local API; nothing leaves this machine
// except Lucide icon lookups, which the server makes when you search.
'use strict';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
function h(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') element.className = value;
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (key === 'dataset') Object.assign(element.dataset, value);
    else element.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) element.append(child instanceof Node ? child : String(child));
  return element;
}

async function api(method, url, body) {
  const response = await fetch(url, { method, headers: method === 'POST' ? { 'Content-Type': 'application/json', 'X-Macdock': '1' } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json().catch(() => ({ error: 'The control panel stopped. Run macdock ui again.' }));
  if (!response.ok) throw new Error(data.error ?? 'Something went wrong');
  return data;
}

let toastTimer;
function toast(message, { bad = false, ms = 4200 } = {}) {
  const element = $('#toast');
  element.textContent = message; element.className = 'toast' + (bad ? ' bad' : ''); element.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { element.hidden = true; }, ms);
}
const fail = error => toast(error.message ?? String(error), { bad: true, ms: 9000 });

// ---------- State ----------
let state = null, services = {}, failures = {}, filter = 'all', iconStamp = Date.now();
const dirtyKey = 'macdock-dirty';
const isDirty = () => sessionStorage.getItem(dirtyKey) === '1';
const markDirty = (value = true) => { if (value) sessionStorage.setItem(dirtyKey, '1'); else sessionStorage.removeItem(dirtyKey); renderPending(); };

async function load() {
  state = await api('GET', '/api/state');
  render();
}
async function pollServices() {
  if (document.hidden || !state) return;
  try { const result = await api('GET', '/api/services'); services = result.states; failures = result.failures; renderStates(); } catch {}
}
setInterval(pollServices, 3000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) pollServices(); });

const kindLabel = { process: 'Node service', compose: 'Docker Compose', file: 'HTML file', url: 'Web address' };
const isService = entry => ['process', 'compose'].includes(entry?.launch?.kind);
const projectById = id => state.projects.find(project => project.entry?.id === id);

function iconFor(project, size = 48) {
  if (project.hasIcon) return h('img', { src: `/icon/${encodeURIComponent(project.entry.id)}?v=${iconStamp}`, alt: '', width: size, height: size });
  const letter = h('div', { class: 'letter', 'aria-hidden': 'true' }, (String(project.entry?.name ?? '?').match(/[A-Za-z0-9]/)?.[0] ?? '?').toUpperCase());
  letter.style.background = project.color;
  return letter;
}

function render() {
  renderPending(); renderFilters(); renderDock(); renderBlocked(); renderList(); renderStates();
}

function renderPending() {
  if (!state) return;
  const missing = state.projects.filter(project => project.entry?.enabled && !project.problem && !project.installed).length;
  const pending = isDirty() || missing > 0;
  $('#pending').hidden = !pending;
  $('#pending-text').textContent = missing && !isDirty() ? `${missing} app${missing === 1 ? '' : 's'} not built yet` : 'Changes not in the Dock yet';
  $('#apply').classList.toggle('attention', pending);
}

function renderFilters() {
  const box = $('#filters');
  box.replaceChildren();
  if (!state.groups.length) return;
  for (const name of ['all', ...state.groups]) box.append(h('button', { type: 'button', class: 'chip', 'aria-pressed': String(filter === name), onclick: () => { filter = name; renderFilters(); renderList(); renderStates(); } }, name === 'all' ? 'All' : name));
}

// ---------- Dock preview: order and spacers ----------
let dragId = null;
function renderDock() {
  const dock = $('#dock');
  dock.replaceChildren();
  const shown = state.projects.filter(project => project.entry?.dock && project.entry?.enabled && !project.hiddenByGroup && !project.problem);
  if (!shown.length) { dock.append(h('li', { class: 'dock-empty' }, 'Apps you pin appear here.')); return; }
  for (const project of shown) {
    const entry = project.entry, size = entry.spacerBefore ?? '';
    const next = { '': 'small', small: 'large', large: '' }[size];
    dock.append(h('li', {},
      h('button', { type: 'button', class: `gap ${size}`, title: size ? `${size === 'small' ? 'Small' : 'Large'} space. Click to ${next ? 'make it ' + next : 'remove it'}.` : 'Add a space before this icon', 'aria-label': size ? `${size} space before ${entry.name}; change` : `Add a space before ${entry.name}`, onclick: () => setSpacer(entry.id, next) }, size ? '' : '+'),
      tile(project)));
  }
}

function tile(project) {
  const entry = project.entry;
  const element = h('div', { class: 'tile', tabindex: '0', draggable: 'true', dataset: { id: entry.id }, role: 'button', 'aria-label': `${entry.name}. Press Enter to edit. Use the arrow keys to move it.`,
    onclick: () => openEditor(entry), onkeydown: event => {
      if (event.key === 'Enter') openEditor(entry);
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); nudge(entry.id, event.key === 'ArrowLeft' ? -1 : 1); }
    } },
  iconFor(project, 64), h('span', { class: 'dot' }), h('span', { class: 'label' }, entry.name));
  dragHandlers(element, entry.id);
  return element;
}

function dragHandlers(element, id) {
  element.addEventListener('dragstart', event => { dragId = id; element.classList.add('dragging'); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', id); });
  element.addEventListener('dragend', () => { dragId = null; element.classList.remove('dragging'); $$('.drop-before').forEach(item => item.classList.remove('drop-before')); });
  element.addEventListener('dragover', event => { if (!dragId || dragId === id) return; event.preventDefault(); $$('.drop-before').forEach(item => item.classList.remove('drop-before')); element.classList.add('drop-before'); });
  element.addEventListener('drop', event => { event.preventDefault(); if (dragId && dragId !== id) move(dragId, id); });
}

const order = () => state.projects.map(project => project.entry?.id).filter(Boolean);
async function saveOrder(ids) {
  try { await api('POST', '/api/order', { ids }); markDirty(); await load(); } catch (error) { fail(error); }
}
function move(id, beforeId) {
  const ids = order().filter(item => item !== id);
  ids.splice(ids.indexOf(beforeId), 0, id);
  return saveOrder(ids);
}
async function nudge(id, step) {
  const ids = order(), index = ids.indexOf(id), target = index + step;
  if (target < 0 || target >= ids.length) return;
  [ids[index], ids[target]] = [ids[target], ids[index]];
  await saveOrder(ids);
  document.querySelector(`.tile[data-id="${CSS.escape(id)}"]`)?.focus();
}
async function setSpacer(id, size) {
  try { await api('POST', '/api/spacer', { id, size: size || null }); markDirty(); await load(); } catch (error) { fail(error); }
}

// ---------- Project list ----------
function renderBlocked() {
  const box = $('#blocked');
  box.replaceChildren(...(state.blockedFolders ?? []).map(({ folder, names }) => h('div', { class: 'notice' },
    h('div', {}, h('strong', {}, `${names.length} app${names.length === 1 ? ' is' : 's are'} in ${folder}, which Mac Dock may not open yet.`),
      h('p', {}, `${names.join(', ')}. Allowing the folder lets Mac Dock start apps inside it. Your home folder itself can never be allowed.`)),
    h('button', { type: 'button', class: 'primary', onclick: async event => {
      event.currentTarget.disabled = true;
      try { await api('POST', '/api/allow-folder', { folder }); toast(`${folder} is allowed. Apply to Dock to build the apps.`); markDirty(); await load(); }
      catch (error) { event.currentTarget.disabled = false; fail(error); }
    } }, `Allow ${folder}`))));
}

function renderList() {
  const list = $('#projects');
  list.replaceChildren();
  $('#empty').hidden = state.projects.length > 0;
  for (const project of state.projects) {
    const entry = project.entry ?? {};
    if (filter !== 'all' && entry.group !== filter) continue;
    const launch = entry.launch ?? {};
    const where = launch.kind === 'url' ? launch.url : launch.kind === 'file' ? launch.file : Number.isInteger(launch.port) ? `127.0.0.1:${launch.port}${launch.route ?? '/'}` : '';
    const tags = [
      entry.group && h('span', { class: 'tag' }, entry.group),
      project.problem && h('span', { class: 'tag bad', title: project.problem }, project.blockedFolder ? 'Folder not allowed' : 'Needs a fix'),
      !project.problem && entry.enabled && !project.installed && h('span', { class: 'tag warn' }, 'Not built yet'),
      entry.enabled === false && h('span', { class: 'tag' }, 'Disabled'),
      project.hiddenByGroup && h('span', { class: 'tag' }, 'Group hidden'),
      entry.dock === false && h('span', { class: 'tag' }, 'Not pinned'),
      entry.workspace?.open?.length > 1 && h('span', { class: 'tag' }, `${entry.workspace.open.length} windows`),
    ];
    const row = h('li', { class: 'row' + (entry.enabled === false ? ' disabled' : ''), draggable: 'true', dataset: { id: entry.id } },
      h('span', { class: 'handle', title: 'Drag to reorder', 'aria-hidden': 'true' }, '⋮⋮'),
      h('div', { class: 'row-icon' }, iconFor(project)),
      h('div', { class: 'row-main' },
        h('div', { class: 'row-title' }, h('strong', {}, entry.name ?? entry.id ?? 'App'), ...tags),
        h('div', { class: 'row-meta', title: project.problem ?? project.checkout ?? '' }, project.blockedFolder ? `Allow ${project.blockedFolder} above to use this app.` : project.problem ?? [kindLabel[launch.kind] ?? 'Unknown', where && ' · ', where && h('code', {}, where), project.checkout && ' · ', project.checkout ?? ''])),
      h('span', { class: 'state', dataset: { state: entry.id } }, isService(entry) ? '' : ''),
      h('div', { class: 'row-actions' },
        h('button', { type: 'button', class: 'ghost', disabled: Boolean(project.problem) || entry.enabled === false, onclick: () => runAction(entry.id, 'open') }, 'Open'),
        isService(entry) && !project.problem && h('button', { type: 'button', class: 'ghost', dataset: { stop: entry.id }, onclick: () => runAction(entry.id, services[entry.id] === 'running' ? 'stop' : 'start') }, 'Start'),
        h('button', { type: 'button', class: 'icon-button', 'aria-label': `More for ${entry.name}`, 'aria-haspopup': 'menu', onclick: event => rowMenu(event.currentTarget, project) }, '⋯')));
    dragHandlers(row, entry.id);
    list.append(row);
  }
}

function renderStates() {
  for (const element of $$('[data-state]')) {
    const id = element.dataset.state, entry = projectById(id)?.entry;
    if (!isService(entry)) { element.textContent = ''; element.className = 'state none'; continue; }
    const value = failures[id] ? 'failed' : services[id] ?? 'stopped';
    element.className = `state ${value}`;
    element.textContent = { running: 'Running', starting: 'Starting', stopped: 'Stopped', blocked: 'Port busy', unknown: 'Docker?', failed: 'Failed' }[value] ?? value;
    element.title = failures[id] ?? '';
  }
  for (const button of $$('[data-stop]')) button.textContent = services[button.dataset.stop] === 'running' ? 'Stop' : 'Start';
  for (const element of $$('.tile')) element.classList.toggle('running', services[element.dataset.id] === 'running');
}

async function runAction(id, action) {
  try {
    if (action !== 'stop') { services[id] = 'starting'; delete failures[id]; renderStates(); }
    await api('POST', '/api/run', { id, action });
    if (action === 'stop') toast('Stopped.');
    setTimeout(pollServices, 600);
  } catch (error) { fail(error); }
}

function rowMenu(anchor, project) {
  const menu = $('#row-menu'), entry = project.entry;
  const item = (label, action, className) => h('button', { type: 'button', role: 'menuitem', class: className, onclick: () => { closeMenu(); action(); } }, label);
  menu.replaceChildren(
    item('Edit…', () => openEditor(entry)),
    item('Show log', () => showLogs(entry.id)),
    isService(entry) && item('Restart', () => runAction(entry.id, 'restart')),
    item(entry.dock ? 'Unpin from the Dock' : 'Pin to the Dock', () => quickSave(entry, next => { next.dock = !entry.dock; })),
    item(entry.enabled ? 'Disable' : 'Enable', () => quickSave(entry, next => { next.enabled = !entry.enabled; })),
    item('Remove…', () => removeProject(entry), 'bad'));
  const box = anchor.getBoundingClientRect();
  menu.hidden = false;
  menu.style.top = `${Math.min(box.bottom + 4, innerHeight - menu.offsetHeight - 8)}px`;
  menu.style.left = `${Math.max(8, box.right - menu.offsetWidth)}px`;
  menu.querySelector('button')?.focus();
}
function closeMenu() { $('#row-menu').hidden = true; }
document.addEventListener('click', event => { if (!event.target.closest('#row-menu') && !event.target.closest('[aria-haspopup="menu"]')) closeMenu(); });

async function quickSave(entry, change) {
  const next = structuredClone(entry); change(next);
  try { await api('POST', '/api/projects', { original: entry.id, entry: next }); markDirty(); await load(); } catch (error) { fail(error); }
}

async function removeProject(entry) {
  if (!confirm(`Remove ${entry.name}? Its service is stopped, its Dock icon removed, and its app moved to local/backups. Its code folder is not touched.`)) return;
  try { await api('POST', '/api/projects/remove', { id: entry.id, stop: true }); closeEditor(); toast(`Removed ${entry.name}.`); await load(); } catch (error) { fail(error); }
}

// ---------- Editor ----------
const form = $('#editor');
let editing = null; // { original, entry, items }

function openEditor(entry, { original = entry.id, notes = [] } = {}) {
  editing = { original: original ?? null, entry: structuredClone(entry), items: structuredClone(entry.workspace?.open ?? [{ page: 'app' }]), icon: { lucide: null, letter: false } };
  const project = original ? projectById(original) : null;
  $('#drawer-title').textContent = original ? entry.name : 'New app';
  $('#drawer-sub').textContent = original ? kindLabel[entry.launch?.kind] ?? '' : 'Check the details, then save.';
  $('#drawer-icon').replaceChildren(iconFor(project ?? { entry, color: '#14324a', hasIcon: false }, 52));
  $('#drawer-notes').hidden = !notes.length;
  $('#drawer-notes').replaceChildren(h('ul', { class: 'muted' }, notes.map(note => h('li', {}, note))));
  $('#remove').hidden = !original;
  fillForm(entry);
  selectTab('general');
  $('#scrim').hidden = false; $('#drawer').hidden = false;
  form.elements.name.focus();
}
function closeEditor() { editing = null; $('#drawer').hidden = true; $('#scrim').hidden = true; closePopover(); }
$('#drawer-close').addEventListener('click', closeEditor);
$('#cancel').addEventListener('click', closeEditor);
$('#scrim').addEventListener('click', closeEditor);
$('#remove').addEventListener('click', () => editing?.original && removeProject(projectById(editing.original).entry));
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (!$('#position-popover').hidden) return closePopover();
  if (!$('#row-menu').hidden) return closeMenu();
  if (!$('#drawer').hidden && !document.querySelector('dialog[open]')) closeEditor();
});

function selectTab(name) {
  for (const tab of $$('[data-tab]')) tab.setAttribute('aria-selected', String(tab.dataset.tab === name));
  for (const panel of $$('[data-panel]')) panel.hidden = panel.dataset.panel !== name;
  if (name === 'icon') { iconControls(); if (!$('#glyphs').children.length) searchIcons($('#icon-query').value); }
  if (name === 'workspace') renderItems();
  if (name === 'links') renderQuick();
}
for (const tab of $$('[data-tab]')) tab.addEventListener('click', () => selectTab(tab.dataset.tab));

function fillForm(entry) {
  const f = form.elements, launch = entry.launch ?? { kind: 'process' };
  f.name.value = entry.name ?? ''; f.id.value = entry.id ?? ''; f.id.readOnly = Boolean(editing.original);
  f.checkout.value = entry.checkout ?? '';
  for (const radio of $$('input[name="kind"]')) radio.checked = radio.value === launch.kind;
  f.script.value = launch.kind === 'process' ? launch.args?.[0] ?? '' : '';
  f.args.value = launch.kind === 'process' ? (launch.args ?? []).slice(1).join(' ') : '';
  f.env.value = Object.entries(launch.env ?? {}).map(([key, value]) => `${key}=${value}`).join('\n');
  f.allowNetwork.checked = launch.allowNetwork === true;
  f.composeFile.value = launch.kind === 'compose' ? launch.file ?? '' : '';
  f.services.value = (launch.services ?? []).join(', ');
  f.open.value = launch.open ?? ''; f.create.checked = launch.create === true;
  f.port.value = launch.port ?? ''; f.route.value = launch.route ?? '/';
  for (const radio of $$('input[name="lifecycle"]')) radio.checked = radio.value === (launch.lifecycle ?? 'attached');
  f.startAtLogin.checked = entry.startAtLogin === true;
  f.file.value = launch.kind === 'file' ? launch.file ?? '' : '';
  f.url.value = launch.url ?? '';
  f.group.value = entry.group ?? ''; f.spacerBefore.value = entry.spacerBefore ?? '';
  f.dock.checked = entry.dock !== false; f.enabled.checked = entry.enabled !== false;
  $('#group-list').replaceChildren(...state.groups.map(group => h('option', { value: group })));
  // Workspace
  const browser = $('#browser');
  const fallback = state.choices.defaultBrowser ? `Default browser (${state.choices.defaultBrowser})` : 'Default browser';
  const browsers = [...new Set([...state.choices.browsers, ...(entry.workspace?.browser ? [entry.workspace.browser] : [])])];
  browser.replaceChildren(h('option', { value: '' }, fallback), ...browsers.map(name => h('option', { value: name }, name)));
  browser.value = entry.workspace?.browser ?? '';
  f.display.value = entry.workspace?.display ? String(entry.workspace.display) : '';
  loadProfiles(entry.workspace?.profile ?? '');
  // Links
  f.github.value = entry.links?.github ?? ''; f.vercel.value = entry.links?.vercel ?? ''; f.supabase.value = entry.links?.supabase ?? '';
  // Icon: start from the style the current icon was made with, when Mac Dock made it.
  const style = (editing.original && projectById(editing.original)?.iconStyle) || {};
  editing.icon = { lucide: style.lucide ?? null };
  f.iconBackground.value = style.background ?? project0Color(entry);
  f.iconForeground.value = style.foreground ?? '#ffffff';
  f.iconScale.value = style.scale ?? 0.56; f.iconStroke.value = style.stroke ?? 2; f.iconGradient.checked = style.gradient !== false;
  $('#glyphs').replaceChildren(); $('#icon-query').value = style.lucide ?? '';
  showKind(); portNote();
}
const project0Color = entry => (editing.original && projectById(editing.original)?.color) || state.choices.palette[0];

function showKind() {
  const kind = $('input[name="kind"]:checked')?.value ?? 'process';
  for (const block of $$('[data-kind]')) block.hidden = !block.dataset.kind.split(' ').includes(kind);
}
for (const radio of $$('input[name="kind"]')) radio.addEventListener('change', () => {
  showKind();
  const f = form.elements;
  if (['process', 'compose'].includes(radio.value) && !f.port.value) suggestPort();
});

function portNote() {
  const port = Number(form.elements.port.value), note = $('#port-note');
  const clash = state.projects.find(project => project.entry?.id !== editing?.original && project.entry?.launch?.port === port);
  note.textContent = port && clash ? `${clash.entry.name} also uses this port.` : '';
  form.elements.port.setAttribute('aria-invalid', String(Boolean(port && clash)));
}
form.elements.port.addEventListener('input', portNote);
function suggestPort() {
  const taken = new Set(state.projects.filter(project => project.entry?.id !== editing?.original).map(project => project.entry?.launch?.port));
  let port = 3000; while (taken.has(port)) port++;
  form.elements.port.value = port; portNote();
  const env = form.elements.env;
  if ($('input[name="kind"]:checked')?.value === 'process') env.value = env.value.replace(/^PORT=.*$/m, `PORT=${port}`) || `HOST=127.0.0.1\nPORT=${port}`;
}
$('#free-port').addEventListener('click', suggestPort);

async function chooseFolder() {
  const { path } = await api('POST', '/api/choose-folder');
  return path;
}
$('#choose-checkout').addEventListener('click', async () => { try { const path = await chooseFolder(); if (path) form.elements.checkout.value = path; } catch (error) { fail(error); } });

const parseEnv = text => Object.fromEntries(text.split('\n').map(line => line.trim()).filter(Boolean).map(line => { const index = line.indexOf('='); if (index < 1) throw new Error(`Environment lines look like KEY=value: ${line}`); return [line.slice(0, index).trim(), line.slice(index + 1)]; }));

// Builds the entry to save from the form. Fields the form does not show are kept as they were.
function collect() {
  const f = form.elements, base = structuredClone(editing.entry), kind = $('input[name="kind"]:checked')?.value;
  if (!kind) throw new Error('Choose what the app opens');
  const entry = { ...base, id: f.id.value.trim(), name: f.name.value.trim(), enabled: f.enabled.checked, dock: f.dock.checked, checkout: f.checkout.value.trim(), icon: base.icon ?? 'resources/default.icns' };
  const port = Number(f.port.value), route = f.route.value.trim() || '/';
  const lifecycle = $('input[name="lifecycle"]:checked')?.value;
  if (kind === 'process') {
    entry.launch = { kind, command: base.launch?.kind === 'process' ? base.launch.command : 'node', args: [f.script.value.trim(), ...f.args.value.trim().split(/\s+/).filter(Boolean)], port, route };
    const env = parseEnv(f.env.value);
    if (Object.keys(env).length) entry.launch.env = env;
    if (f.allowNetwork.checked) entry.launch.allowNetwork = true;
  } else if (kind === 'compose') {
    entry.launch = { kind, file: f.composeFile.value.trim(), port, route };
    const servicesList = f.services.value.split(',').map(item => item.trim()).filter(Boolean);
    if (servicesList.length) entry.launch.services = servicesList;
    if (f.open.value.trim()) entry.launch.open = f.open.value.trim();
    if (f.create.checked) entry.launch.create = true;
  } else if (kind === 'file') entry.launch = { kind, file: f.file.value.trim() };
  else entry.launch = { kind, url: f.url.value.trim() };
  if (['process', 'compose'].includes(kind) && lifecycle === 'detached') entry.launch.lifecycle = 'detached';
  if (['process', 'compose'].includes(kind) && f.startAtLogin.checked) entry.startAtLogin = true; else delete entry.startAtLogin;
  const group = f.group.value.trim();
  if (group) entry.group = group; else delete entry.group;
  if (f.spacerBefore.value) entry.spacerBefore = f.spacerBefore.value; else delete entry.spacerBefore;
  const links = Object.fromEntries(['github', 'vercel', 'supabase'].map(key => [key, f[key].value.trim().replace(/^https?:\/\/(www\.)?github\.com\//, '').replace(/^https?:\/\/vercel\.com\//, '').replace(/\/+$/, '')]).filter(([, value]) => value));
  if (Object.keys(links).length) entry.links = links; else delete entry.links;
  const workspace = {};
  if (f.browser.value) workspace.browser = f.browser.value;
  if (f.profile.value && !f.profile.disabled) workspace.profile = f.profile.value;
  if (f.display.value) workspace.display = Number(f.display.value);
  const items = editing.items.filter(item => Object.values(item).some(value => value !== '' && value !== undefined));
  const plain = items.length === 1 && items[0].page === 'app' && !items[0].position;
  if (items.length && !plain) workspace.open = items;
  if (Object.keys(workspace).length) entry.workspace = workspace; else delete entry.workspace;
  return entry;
}

// A change to anything but the workspace or links needs apply to reach the Dock.
const needsApply = (before, after) => {
  const strip = entry => { const copy = structuredClone(entry ?? {}); delete copy.workspace; delete copy.links; if (copy.launch) { delete copy.launch.env; delete copy.launch.args; delete copy.launch.port; delete copy.launch.route; delete copy.launch.url; delete copy.launch.file; delete copy.launch.open; delete copy.launch.services; delete copy.launch.create; delete copy.launch.allowNetwork; } return JSON.stringify(copy); };
  return strip(before) !== strip(after);
};

$('#save').addEventListener('click', async () => {
  try {
    const entry = collect();
    const result = await api('POST', '/api/projects', { original: editing.original, entry });
    if (!editing.original || needsApply(editing.entry, result.saved)) markDirty();
    toast(editing.original ? `Saved ${entry.name}.` : `Added ${entry.name}. Apply to put it in the Dock.`);
    closeEditor(); await load();
  } catch (error) { fail(error); }
});

// ---------- Workspace items ----------
const POSITION_LABEL = { full: 'Full screen', center: 'Centered', left: 'Left half', right: 'Right half', top: 'Top half', bottom: 'Bottom half', 'left-third': 'Left third', 'center-third': 'Middle third', 'right-third': 'Right third', 'left-two-thirds': 'Left two thirds', 'right-two-thirds': 'Right two thirds', 'top-left': 'Top left', 'top-right': 'Top right', 'bottom-left': 'Bottom left', 'bottom-right': 'Bottom right' };
const FRAMES = { full: [0, 0, 1, 1], center: [1 / 6, 1 / 8, 2 / 3, 3 / 4], left: [0, 0, 0.5, 1], right: [0.5, 0, 0.5, 1], top: [0, 0, 1, 0.5], bottom: [0, 0.5, 1, 0.5], 'left-third': [0, 0, 1 / 3, 1], 'center-third': [1 / 3, 0, 1 / 3, 1], 'right-third': [2 / 3, 0, 1 / 3, 1], 'left-two-thirds': [0, 0, 2 / 3, 1], 'right-two-thirds': [1 / 3, 0, 2 / 3, 1], 'top-left': [0, 0, 0.5, 0.5], 'top-right': [0.5, 0, 0.5, 0.5], 'bottom-left': [0, 0.5, 0.5, 0.5], 'bottom-right': [0.5, 0.5, 0.5, 0.5] };
const PRESET_LABEL = { github: 'GitHub repository', 'github:pulls': 'Pull requests', 'github:drafts': 'Draft pull requests', 'github:mine': 'My open pull requests', 'github:reviews': 'Reviews requested from me', 'github:issues': 'Issues', 'github:bugs': 'Bugs (label: bug)', 'github:actions': 'Actions', 'github:releases': 'Releases', vercel: 'Vercel project', 'vercel:deployments': 'Vercel deployments', 'vercel:logs': 'Vercel logs', 'vercel:analytics': 'Vercel analytics', 'vercel:settings': 'Vercel settings', supabase: 'Supabase project', 'supabase:editor': 'Supabase table editor', 'supabase:sql': 'Supabase SQL editor', 'supabase:auth': 'Supabase users', 'supabase:storage': 'Supabase storage', 'supabase:functions': 'Supabase functions', 'supabase:logs': 'Supabase logs', 'supabase:local': 'Local Supabase Studio' };

function screen(position, className = '') {
  const box = h('span', { class: `screen ${position ? '' : 'none'} ${className}`, 'aria-hidden': 'true' }, h('i'));
  if (position) { const [x, y, w, hgt] = FRAMES[position]; Object.assign(box.firstChild.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${hgt * 100}%` }); }
  return box;
}

const currentLinks = () => Object.fromEntries(['github', 'vercel', 'supabase'].map(key => [key, form.elements[key].value.trim()]).filter(([, value]) => value));
const typeOf = item => ['page', 'terminal', 'editor', 'app'].find(key => item[key] !== undefined) ?? 'page';

function choiceSelect(list, value, label, onchange) {
  const options = [...new Set([...list, ...(value ? [value] : [])])];
  const select = h('select', { 'aria-label': label, onchange: event => onchange(event.target.value) }, options.map(name => h('option', { value: name }, name)), h('option', { value: '__other' }, 'Other…'));
  select.value = value || options[0] || '__other';
  return select;
}

function renderItems() {
  const list = $('#items');
  list.replaceChildren();
  const links = currentLinks();
  editing.items.forEach((item, index) => {
    const type = typeOf(item);
    const typeSelect = h('select', { 'aria-label': 'Kind of item', onchange: event => { const name = event.target.value; editing.items[index] = { [name]: name === 'page' ? 'app' : defaultFor(name), ...(item.position ? { position: item.position } : {}) }; renderItems(); } },
      h('option', { value: 'page' }, 'Page'), h('option', { value: 'terminal' }, 'Terminal'), h('option', { value: 'editor' }, 'Editor'), h('option', { value: 'app' }, 'App'));
    typeSelect.value = type;
    const value = h('div', { class: 'value' });
    if (type === 'page') {
      const known = item.page === 'app' || Object.hasOwn(PRESET_LABEL, item.page);
      const select = h('select', { 'aria-label': 'Page', onchange: event => { editing.items[index].page = event.target.value === '__custom' ? 'https://' : event.target.value; renderItems(); } },
        h('option', { value: 'app' }, "This app's page"),
        ...['github', 'vercel', 'supabase'].map(service => h('optgroup', { label: service === 'github' ? 'GitHub' : service === 'vercel' ? 'Vercel' : 'Supabase' },
          state.choices.presets.filter(name => name.split(':')[0] === service).map(name => h('option', { value: name, disabled: name !== 'supabase:local' && !links[service] }, PRESET_LABEL[name] + (name !== 'supabase:local' && !links[service] ? ' (add the link first)' : ''))))),
        h('option', { value: '__custom' }, 'Another address…'));
      select.value = known ? item.page : '__custom';
      value.append(select);
      if (!known) value.append(h('input', { value: item.page, 'aria-label': 'Address', spellcheck: 'false', placeholder: 'https://', oninput: event => { editing.items[index].page = event.target.value.trim(); } }));
    } else {
      const list = state.choices[type === 'terminal' ? 'terminals' : type === 'editor' ? 'editors' : 'apps'];
      const other = !list.includes(item[type]);
      value.append(choiceSelect(list, other ? '' : item[type], type, choice => { editing.items[index][type] = choice === '__other' ? '' : choice; renderItems(); }));
      if (other || !list.length) value.firstChild.value = '__other';
      if (other || !list.length) value.append(h('input', { value: item[type] ?? '', 'aria-label': 'Application name', placeholder: 'Application name', oninput: event => { editing.items[index][type] = event.target.value.trim(); } }));
    }
    const position = h('button', { type: 'button', class: 'position-button', 'aria-haspopup': 'dialog', onclick: event => openPopover(event.currentTarget, index) }, screen(item.position), item.position ? POSITION_LABEL[item.position] : "Don't move");
    list.append(h('li', { class: 'item' }, typeSelect, value, position, h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Remove this item', onclick: () => { editing.items.splice(index, 1); renderItems(); } }, '✕')));
  });
  $('#helper-note').hidden = !editing.items.some(item => item.position) || state.helper;
}

const defaultFor = type => (type === 'terminal' ? state.choices.terminals[0] ?? 'Terminal' : type === 'editor' ? state.choices.editors[0] ?? '' : state.choices.apps[0] ?? '');
for (const button of $$('[data-add]')) button.addEventListener('click', () => { const type = button.dataset.add; editing.items.push({ [type]: type === 'page' ? 'https://' : defaultFor(type) }); renderItems(); });

const LAYOUTS = {
  preview: () => [{ page: 'app' }],
  code: () => [{ editor: defaultFor('editor') || 'Visual Studio Code', position: 'left-two-thirds' }, { page: 'app', position: 'right-third' }],
  review: () => [{ page: 'app', position: 'left' }, { page: 'github:drafts', position: 'right' }],
  full: () => [{ editor: defaultFor('editor') || 'Visual Studio Code', position: 'left' }, { page: 'app', position: 'top-right' }, { terminal: defaultFor('terminal'), position: 'bottom-right' }, ...(currentLinks().github ? [{ page: 'github:drafts' }] : [])],
};
for (const button of $$('[data-layout]')) button.addEventListener('click', () => {
  editing.items = LAYOUTS[button.dataset.layout]();
  if (button.dataset.layout === 'review' && !currentLinks().github) toast('Add the GitHub repository on the Links tab for the draft pull requests page.');
  renderItems();
});

function openPopover(anchor, index) {
  const popover = $('#position-popover');
  const pick = position => { if (position) editing.items[index].position = position; else delete editing.items[index].position; closePopover(); renderItems(); };
  popover.replaceChildren(
    h('button', { type: 'button', 'aria-pressed': String(!editing.items[index].position), onclick: () => pick(null) }, screen(null), "Don't move"),
    ...state.choices.positions.map(position => h('button', { type: 'button', 'aria-pressed': String(editing.items[index].position === position), onclick: () => pick(position) }, screen(position), POSITION_LABEL[position])));
  popover.hidden = false;
  const box = anchor.getBoundingClientRect();
  popover.style.top = `${Math.max(8, Math.min(box.bottom + 6, innerHeight - popover.offsetHeight - 8))}px`;
  popover.style.left = `${Math.max(8, Math.min(box.left, innerWidth - popover.offsetWidth - 8))}px`;
  popover.querySelector('[aria-pressed="true"]')?.focus();
}
function closePopover() { $('#position-popover').hidden = true; }
document.addEventListener('click', event => { if (!event.target.closest('#position-popover') && !event.target.closest('.position-button')) closePopover(); });

async function loadProfiles(selected) {
  const browser = form.elements.browser.value, select = $('#profile');
  select.replaceChildren(h('option', { value: '' }, 'Default profile'));
  select.disabled = !state.choices.chromium.includes(browser);
  if (select.disabled) return;
  try {
    const { profiles } = await api('GET', `/api/profiles?browser=${encodeURIComponent(browser)}`);
    select.append(...profiles.map(profile => h('option', { value: profile.directory }, `${profile.name} (${profile.directory})`)));
    if (selected && !profiles.some(profile => profile.directory === selected)) select.append(h('option', { value: selected }, selected));
    select.value = selected;
  } catch {}
}
form.elements.browser.addEventListener('change', () => loadProfiles(''));

// ---------- Links ----------
const QUICK = { github: ['github:drafts', 'github:mine', 'github:reviews', 'github:issues', 'github:bugs', 'github:actions'], vercel: ['vercel:deployments', 'vercel:logs', 'vercel:analytics'], supabase: ['supabase', 'supabase:editor', 'supabase:sql', 'supabase:logs', 'supabase:local'] };
function renderQuick() {
  for (const box of $$('.quick')) {
    const service = box.dataset.service, linked = Boolean(form.elements[service].value.trim());
    box.replaceChildren(...QUICK[service].filter(name => linked || name === 'supabase:local').map(name => {
      const added = editing.items.some(item => item.page === name);
      return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(added), onclick: () => { if (added) editing.items = editing.items.filter(item => item.page !== name); else editing.items.push({ page: name }); renderQuick(); toast(added ? `Removed ${PRESET_LABEL[name]} from the workspace.` : `${PRESET_LABEL[name]} opens with the project.`, { ms: 2200 }); } }, (added ? '✓ ' : '+ ') + PRESET_LABEL[name]);
    }));
  }
}
for (const key of ['github', 'vercel', 'supabase']) form.elements[key].addEventListener('input', renderQuick);

// ---------- Icon ----------
let previewTimer;
function iconControls() {
  const box = $('#background-swatches'), f = form.elements;
  box.replaceChildren(...state.choices.palette.map(color => {
    const swatch = h('button', { type: 'button', class: 'swatch', role: 'radio', 'aria-checked': String(f.iconBackground.value.toLowerCase() === color), 'aria-label': color, onclick: () => { f.iconBackground.value = color; iconControls(); preview(); } });
    swatch.style.background = color;
    return swatch;
  }));
  $('#icon-save').disabled = !editing.original;
  $('#icon-save').textContent = editing.original ? 'Use this icon' : 'Save the app first';
  preview();
}
const iconBody = () => {
  const f = form.elements;
  return { id: f.id.value, name: f.name.value, lucide: editing.icon.lucide, letter: !editing.icon.lucide, background: f.iconBackground.value, foreground: f.iconForeground.value, scale: Number(f.iconScale.value), stroke: Number(f.iconStroke.value), gradient: f.iconGradient.checked };
};
function preview() {
  const f = form.elements;
  $('#scale-out').textContent = `${Math.round(f.iconScale.value * 100)}%`;
  $('#stroke-out').textContent = f.iconStroke.value;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(async () => {
    try {
      const { svg } = await api('POST', '/api/icons/preview', iconBody());
      const image = h('img', { alt: 'Icon preview', src: 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg))) });
      $('#icon-preview').replaceChildren(image);
      $('#icon-caption').textContent = editing.icon.lucide ? `Lucide: ${editing.icon.lucide}` : 'The app initial';
    } catch (error) { fail(error); }
  }, 120);
}
for (const name of ['iconBackground', 'iconForeground', 'iconScale', 'iconStroke', 'iconGradient']) form.elements[name].addEventListener('input', () => { iconControls(); });

let searchTimer, searchToken = 0;
$('#icon-query').addEventListener('input', event => { clearTimeout(searchTimer); searchTimer = setTimeout(() => searchIcons(event.target.value), 220); });
async function searchIcons(query) {
  const token = ++searchToken, list = $('#glyphs');
  try {
    const { icons } = await api('GET', `/api/icons?q=${encodeURIComponent(query)}`);
    if (token !== searchToken) return;
    list.replaceChildren(...icons.map(name => h('li', {}, h('button', { type: 'button', 'aria-pressed': String(editing.icon.lucide === name), title: name, onclick: () => { editing.icon.lucide = name; $$('#glyphs button').forEach(button => button.setAttribute('aria-pressed', String(button.title === name))); preview(); } }, h('span', { class: 'glyph-box', dataset: { glyph: name } }), h('span', { class: 'name' }, name)))));
    if (!icons.length) list.append(h('li', { class: 'muted' }, 'No icons match.'));
    loadGlyphs(token);
  } catch (error) { list.replaceChildren(h('li', { class: 'error' }, `Could not load Lucide icons: ${error.message}`)); }
}
// Draws the visible glyphs a few at a time.
async function loadGlyphs(token) {
  const boxes = $$('[data-glyph]'), queue = [...boxes];
  const worker = async () => {
    while (queue.length && token === searchToken) {
      const box = queue.shift();
      try { const { raw } = await api('GET', `/api/icons/glyph?name=${encodeURIComponent(box.dataset.glyph)}`); if (token === searchToken) box.innerHTML = raw; } catch {}
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}
$('#use-letter').addEventListener('click', () => { editing.icon.lucide = null; $$('#glyphs button').forEach(button => button.setAttribute('aria-pressed', 'false')); preview(); });
$('#icon-save').addEventListener('click', async () => {
  if (!editing.original) return;
  const body = iconBody();
  try {
    $('#icon-save').disabled = true; $('#icon-save').textContent = 'Building…';
    await api('POST', '/api/icons/apply', { id: editing.original, lucide: body.lucide, background: body.background, foreground: body.foreground, scale: body.scale, stroke: body.stroke, flat: !body.gradient });
    iconStamp = Date.now(); markDirty(); await load();
    $('#drawer-icon').replaceChildren(iconFor(projectById(editing.original), 52));
    editing.entry.icon = projectById(editing.original).entry.icon;
    toast('Icon saved. Apply to see it in the Dock.');
  } catch (error) { fail(error); } finally { iconControls(); }
});

// ---------- Add project ----------
const addDialog = $('#add-dialog');
const openAdd = () => { $('#add-error').hidden = true; $('#add-path').value = ''; addDialog.showModal(); $('#add-path').focus(); };
$('#open-add').addEventListener('click', openAdd);
$('#empty-add').addEventListener('click', openAdd);
$('#add-choose').addEventListener('click', async () => { try { const path = await chooseFolder(); if (path) { $('#add-path').value = path; detect(); } } catch (error) { fail(error); } });
$('#add-detect').addEventListener('click', detect);
$('#add-path').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); detect(); } });
async function detect() {
  const path = $('#add-path').value.trim(), error = $('#add-error');
  if (!path) return;
  try {
    const result = await api('GET', `/api/detect?path=${encodeURIComponent(path)}`);
    const inside = state.settings.resolvedRoots.some(root => result.entry.checkout === root || result.entry.checkout.startsWith(root + '/'));
    if (!inside) {
      const parent = result.entry.checkout.replace(/\/[^/]+$/, '');
      if (!confirm(`${result.entry.checkout} is outside the folders Mac Dock may use.\n\nAdd ${parent} to your code folders?`)) return;
      await api('POST', '/api/settings', { projectRoots: [...state.settings.projectRoots, parent] });
      await load();
    }
    addDialog.close();
    openEditor(result.entry, { original: null, notes: result.notes });
  } catch (problem) { error.textContent = problem.message; error.hidden = false; }
}

// ---------- Settings ----------
const settingsDialog = $('#settings-dialog');
let roots = [];
$('#open-settings').addEventListener('click', () => {
  roots = [...state.settings.projectRoots];
  renderRoots();
  const box = $('#group-choice'), shown = state.settings.dockGroups;
  box.replaceChildren(...(state.groups.length ? state.groups.map(group => h('label', { class: 'check' }, h('input', { type: 'checkbox', value: group, checked: !shown || shown.includes(group) }), h('span', {}, group))) : [h('p', { class: 'muted' }, 'No groups yet. Give apps a group in their General tab.')]));
  $('#loading-page').checked = state.settings.loadingPage;
  $('#settings-error').hidden = true;
  settingsDialog.showModal();
});
function renderRoots() {
  $('#roots').replaceChildren(...roots.map((root, index) => h('li', {}, h('span', {}, root), h('button', { type: 'button', class: 'icon-button', 'aria-label': `Remove ${root}`, onclick: () => { roots.splice(index, 1); renderRoots(); } }, '✕'))));
  if (!roots.length) $('#roots').append(h('li', {}, h('span', {}, 'Only the Mac Dock folder (for the examples)')));
}
$('#add-root').addEventListener('click', async () => { try { const path = await chooseFolder(); if (path && !roots.includes(path)) { roots.push(path); renderRoots(); } } catch (error) { fail(error); } });
$('#settings-save').addEventListener('click', async () => {
  const boxes = $$('#group-choice input'), chosen = boxes.filter(box => box.checked).map(box => box.value);
  const dockGroups = !boxes.length || chosen.length === boxes.length ? null : chosen;
  try {
    await api('POST', '/api/settings', { projectRoots: roots, dockGroups, loadingPage: $('#loading-page').checked });
    if (JSON.stringify(dockGroups) !== JSON.stringify(state.settings.dockGroups)) markDirty();
    settingsDialog.close(); toast('Settings saved.'); await load();
  } catch (error) { $('#settings-error').textContent = error.message; $('#settings-error').hidden = false; }
});
$('#install-app').addEventListener('click', async () => {
  try { const result = await api('POST', '/api/install-app'); toast(result.pinned ? 'Mac Dock is in your Dock.' : 'Mac Dock is installed in your Applications folder for projects.'); } catch (error) { fail(error); }
});

// ---------- Apply, doctor, logs ----------
$('#apply').addEventListener('click', async () => {
  const button = $('#apply');
  button.disabled = true; button.textContent = 'Applying…';
  try {
    const result = await api('POST', '/api/apply');
    markDirty(false);
    const problems = result.problems?.length ? `\n${result.problems.length} app${result.problems.length === 1 ? '' : 's'} skipped: ${result.problems.map(problem => `${problem.id} (${problem.error})`).join('; ')}` : '';
    toast(`${result.dockChanged ? 'The Dock is up to date.' : 'Everything was already in the Dock.'}${result.helper && !state.helper ? '\nmacOS will ask to let Mac Dock Helper move windows the first time a workspace opens.' : ''}${problems}`, { bad: Boolean(problems), ms: problems ? 12000 : 5000 });
    iconStamp = Date.now(); await load();
  } catch (error) { fail(error); } finally { button.disabled = false; button.textContent = 'Apply to Dock'; }
});

$('#open-doctor').addEventListener('click', async () => {
  const dialog = $('#doctor-dialog'), list = $('#checks');
  list.replaceChildren(h('li', {}, h('span'), 'Checking…'));
  dialog.showModal();
  try {
    const report = await api('GET', '/api/doctor');
    list.replaceChildren(...report.checks.map(check => h('li', { class: check.ok ? 'ok' : 'fix' }, h('span', { class: 'mark', 'aria-label': check.ok ? 'OK' : 'Needs a fix' }, check.ok ? '✓' : '!'), h('div', {}, check.name, !check.ok && check.detail && h('small', {}, check.detail)))));
  } catch (error) { list.replaceChildren(h('li', { class: 'fix' }, h('span', { class: 'mark' }, '!'), error.message)); }
});

let logId = null;
async function showLogs(id) {
  logId = id;
  $('#logs-title').textContent = id ? `Log: ${projectById(id)?.entry.name ?? id}` : 'Launcher activity';
  $('#log-text').textContent = 'Loading…';
  if (!$('#logs-dialog').open) $('#logs-dialog').showModal();
  try { const { text } = await api('GET', `/api/logs${id ? `?id=${encodeURIComponent(id)}` : ''}`); $('#log-text').textContent = text; $('#log-text').scrollTop = 1e9; } catch (error) { $('#log-text').textContent = error.message; }
}
$('#logs-refresh').addEventListener('click', () => showLogs(logId));

// ---------- First-run setup ----------
const setupDialog = $('#setup-dialog');
let setupStep = 1, setupFolder = null, setupFound = [];
const kindWord = { process: 'Node service', compose: 'Docker Compose', file: 'HTML page', url: 'Web address' };

function showSetupStep(step) {
  setupStep = step;
  $$('#setup-dialog section').forEach(section => { section.hidden = Number(section.dataset.step) !== step; });
  $$('.setup-steps li').forEach(item => { item.classList.toggle('current', Number(item.dataset.step) === step); item.classList.toggle('done', Number(item.dataset.step) < step); });
  $('#setup-back').hidden = step === 1;
  $('#setup-next').textContent = { 1: 'Get started', 2: 'Continue', 3: 'Add selected apps', 4: 'Put them in the Dock' }[step];
  $('#setup-error').hidden = true;
}

function openSetup() {
  const box = $('#setup-folders');
  const folders = state.suggestedFolders ?? [];
  const preferred = state.blockedFolders?.[0]?.folder ?? folders[0] ?? null;
  box.replaceChildren(...folders.map(folder => h('label', { class: 'folder-choice' }, h('input', { type: 'radio', name: 'setup-folder', value: folder, checked: folder === preferred, onchange: () => { $('#setup-folder').value = ''; } }), h('code', {}, folder))));
  if (!folders.length) box.append(h('p', { class: 'muted' }, 'No usual code folders found. Choose one below.'));
  $('#setup-folder').value = '';
  showSetupStep(1);
  if (!setupDialog.open) setupDialog.showModal();
}

const chosenFolder = () => $('#setup-folder').value.trim() || $('input[name="setup-folder"]:checked')?.value || '';

async function scanFolder() {
  const folder = chosenFolder();
  if (!folder) throw new Error('Choose the folder that holds your code');
  if ((await api('POST', '/api/allow-folder', { folder })).added) await load();
  setupFolder = folder;
  showSetupStep(3);
  $('#setup-list').replaceChildren(); $('#setup-scan-note').textContent = `Looking inside ${folder}…`;
  const { found } = await api('GET', `/api/scan?folder=${encodeURIComponent(folder)}`);
  setupFound = found;
  const ready = found.filter(item => item.recognized).length, added = found.filter(item => item.added).length;
  $('#setup-scan-note').textContent = found.length ? `${ready} app${ready === 1 ? '' : 's'} ready to add in ${folder}${added ? `, ${added} already added` : ''}. Folders Mac Dock can't start yet are listed last; add them later from Add app.` : `${folder} has no folders inside it.`;
  const order = item => item.added ? 1 : item.recognized ? 0 : 2;
  $('#setup-list').replaceChildren(...[...found].sort((a, b) => order(a) - order(b)).map(item => {
    const launch = item.entry?.launch;
    const detail = item.added ? 'Already added' : item.recognized ? [kindWord[launch.kind], launch.port && ` · port ${launch.port}`, item.entry.links?.github && ` · ${item.entry.links.github}`].filter(Boolean).join('') : "Can't tell how this starts";
    return h('li', { class: 'setup-item' + (item.recognized ? '' : ' muted-item') },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', value: item.folder, checked: Boolean(item.recognized), disabled: !item.recognized }),
        h('span', { class: 'setup-name' }, h('strong', {}, item.entry?.name ?? item.name), h('small', {}, detail))));
  }));
}

async function addChosen() {
  const chosen = $$('#setup-list input:checked').map(input => setupFound.find(item => item.folder === input.value)).filter(Boolean);
  const failed = [];
  for (const item of chosen) {
    try { await api('POST', '/api/projects', { original: null, entry: item.entry }); }
    catch (error) { failed.push(`${item.entry.name}: ${error.message}`); }
  }
  await load();
  const count = chosen.length - failed.length;
  const total = state.projects.filter(project => !project.problem && project.entry?.enabled).length;
  $('#setup-summary').textContent = `${count ? `Added ${count} app${count === 1 ? '' : 's'}. ` : ''}${total} app${total === 1 ? ' is' : 's are'} ready. Mac Dock builds each one with its own icon and pins it to the Dock, in the order you can change afterwards by dragging.`;
  if (failed.length) { $('#setup-error').textContent = `Some apps were not added:\n${failed.join('\n')}`; $('#setup-error').hidden = false; }
  showSetupStep(4);
  if (failed.length) $('#setup-error').hidden = false;
}

async function finishSetup() {
  const result = await api('POST', '/api/apply');
  if ($('#setup-app').checked) await api('POST', '/api/install-app').catch(() => null);
  await api('POST', '/api/setup-done');
  markDirty(false); setupDialog.close(); await load();
  toast(`${result.installed?.length ? `Built ${result.installed.length} app${result.installed.length === 1 ? '' : 's'}. ` : ''}Your apps are in the Dock. Click one to start it.`, { ms: 7000 });
}

$('#setup-next').addEventListener('click', async event => {
  const button = event.currentTarget; button.disabled = true;
  try {
    if (setupStep === 1) showSetupStep(2);
    else if (setupStep === 2) await scanFolder();
    else if (setupStep === 3) await addChosen();
    else await finishSetup();
  } catch (error) { $('#setup-error').textContent = error.message; $('#setup-error').hidden = false; }
  finally { button.disabled = false; }
});
$('#setup-back').addEventListener('click', () => showSetupStep(Math.max(1, setupStep - 1)));
$('#setup-skip').addEventListener('click', async () => { await api('POST', '/api/setup-done').catch(() => null); setupDialog.close(); await load(); });
$('#setup-all').addEventListener('click', () => $$('#setup-list input:not(:disabled)').forEach(input => { input.checked = true; }));
$('#setup-none').addEventListener('click', () => $$('#setup-list input').forEach(input => { input.checked = false; }));
$('#setup-choose').addEventListener('click', async () => {
  const { path: chosen } = await api('POST', '/api/choose-folder');
  if (chosen) { $('#setup-folder').value = chosen; $$('input[name="setup-folder"]').forEach(input => { input.checked = false; }); }
});
$('#rerun-setup').addEventListener('click', () => { $('#settings-dialog').close(); openSetup(); });

load().then(() => { if (!state.setupDone) openSetup(); }).then(pollServices).catch(fail);
