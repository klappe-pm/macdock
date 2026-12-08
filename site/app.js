// Demo Dock: mirrors what a real launcher does on a first click, on later clicks, and on Quit.
// A service launcher is attached: its app stays open while the service runs, so its tile shows a dot.
const apps = {
  server: {
    name: 'Hello Server',
    address: 'http://127.0.0.1:4810/',
    title: 'Hello from a Dock launcher',
    text: 'This page is served by examples/hello-server/server.mjs on port 4810.',
    first: 'Hello Server was not running. The launcher started it, waited for port 4810 to answer, then opened the browser. The app stays open while the service runs.',
    again: 'Hello Server is still running, so this click only reopened its page. Nothing was started twice. Quit the app to stop the service.',
    quit: 'You chose Quit from the Dock. The launcher stopped Hello Server, and only Hello Server. Click the icon to start it again.',
    service: true,
  },
  page: {
    name: 'Hello Page',
    address: 'file:///…/examples/hello-page/index.html',
    title: 'Hello from a file launcher',
    text: 'A file launcher opens one HTML file from a project. No service is started.',
    first: 'Hello Page is a static file. The launcher opened it and exited. Nothing was started, so there is nothing to quit.',
    again: 'Still just a file. The launcher opened it again and exited.',
    service: false,
  },
  compose: {
    name: 'Hello Compose',
    address: 'http://127.0.0.1:4812/',
    title: 'Hello from a Compose launcher',
    text: 'This page is served by the nginx container declared in examples/hello-compose/compose.yml.',
    first: 'The Hello Compose containers were stopped. The launcher started them, checked that they publish port 4812, then opened the browser. The app stays open while they run.',
    again: 'The Hello Compose containers are still running and publishing port 4812, so this click only reopened the page. Quit the app to stop them.',
    quit: 'You chose Quit from the Dock. The launcher stopped the Hello Compose containers. They are stopped, not removed, so the next click starts them again.',
    service: true,
  },
};

const view = document.getElementById('demo-window');
const address = document.getElementById('demo-address');
const title = document.getElementById('demo-title');
const text = document.getElementById('demo-text');
const narration = document.getElementById('demo-narration');
const quit = document.getElementById('demo-quit');
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const tiles = [...document.querySelectorAll('.app')];
const tileOf = id => tiles.find(tile => tile.dataset.app === id);
const opened = new Set(['server']);  // the page loads with Hello Server already open
const running = new Set(['server']); // and therefore running, with its dot showing
let current = 'server', pending;

// The Quit control applies to the app in front, and only while its service runs.
function showQuit() {
  const active = running.has(current);
  quit.hidden = !active;
  if (active) quit.textContent = `Quit ${apps[current].name}`;
}

for (const tile of tiles) {
  tile.addEventListener('click', () => {
    const id = tile.dataset.app, app = apps[id];
    const repeat = app.service ? running.has(id) : opened.has(id);
    clearTimeout(pending);
    for (const other of tiles) other.classList.remove('is-bouncing');
    void tile.offsetWidth; // restart the bounce on a repeated click
    if (!still) tile.classList.add('is-bouncing');
    // A running service is reused at once; a first start takes a moment.
    pending = setTimeout(() => {
      tile.classList.remove('is-bouncing');
      address.textContent = app.address;
      title.textContent = app.title;
      text.textContent = app.text;
      view.hidden = true;
      void view.offsetWidth;
      view.hidden = false;
      narration.textContent = repeat ? app.again : app.first;
      opened.add(id);
      if (app.service) { running.add(id); tile.classList.add('is-running'); }
      current = id;
      showQuit();
    }, still ? 0 : repeat ? 350 : 900);
  });
}

quit.addEventListener('click', () => {
  if (!running.has(current)) return;
  running.delete(current);
  tileOf(current).classList.remove('is-running');
  narration.textContent = apps[current].quit;
  showQuit();
});
showQuit();

// Example tabs, with arrow-key navigation.
const tabs = [...document.querySelectorAll('[role="tab"]')];
function select(tab) {
  for (const other of tabs) {
    const active = other === tab;
    other.setAttribute('aria-selected', String(active));
    other.tabIndex = active ? 0 : -1;
    document.getElementById(other.getAttribute('aria-controls')).hidden = !active;
  }
}
tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => select(tab));
  tab.addEventListener('keydown', event => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = tabs[(index + step + tabs.length) % tabs.length];
    select(next); next.focus();
  });
});

// Copy buttons on code blocks.
if (navigator.clipboard) {
  for (const block of document.querySelectorAll('pre.code')) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'copy'; button.textContent = 'Copy';
    button.addEventListener('click', async () => {
      const code = block.querySelector('code').textContent.split('\n').map(line => line.replace(/\s+#.*$/, '')).join('\n');
      try { await navigator.clipboard.writeText(code); button.textContent = 'Copied'; }
      catch { button.textContent = 'Copy Failed'; }
      setTimeout(() => { button.textContent = 'Copy'; }, 1600);
    });
    block.append(button);
  }
}

// Examples illustration: the two commands run, then the new app lands in the Dock.
const runit = document.getElementById('runit');
if (runit) {
  const term = document.getElementById('runit-term'), caption = document.getElementById('runit-caption'), play = document.getElementById('runit-play');
  const steps = [
    ['$', ' macdock add --from ~/code/storefront\n', 'Reading the folder: how it starts, a free port, its GitHub repository.'],
    ['', 'Added Storefront (storefront).\n\nNext: macdock apply\n', 'Saved. Nothing on your Mac has changed yet.'],
    ['$', ' macdock icon --project storefront --lucide shopping-bag\n', 'Drawing a Dock icon from the Lucide shopping bag.'],
    ['', 'Icon saved to assets/storefront/icon.icns.\n', 'The icon follows the macOS grid, so it sits in the Dock like any other app.'],
    ['$', ' macdock apply\n', 'Building Storefront.app with its icon and signing it.'],
    ['', 'Built 1 app. The Dock was updated.', 'Storefront is in the Dock. Click it to start the service, watch it load, and open your workspace.'],
  ];
  let timers = [];
  play.addEventListener('click', () => {
    timers.forEach(clearTimeout); timers = [];
    term.textContent = ''; runit.classList.remove('is-done');
    steps.forEach(([prompt, text, note], index) => {
      timers.push(setTimeout(() => {
        if (prompt) { const mark = document.createElement('span'); mark.className = 'prompt'; mark.textContent = prompt; term.append(mark); }
        term.append(text); caption.textContent = note;
        if (index === steps.length - 1) { runit.classList.add('is-done'); play.textContent = 'Run It Again'; }
      }, still ? 0 : index * 1100));
    });
  });
}
