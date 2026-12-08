<p align="center">
  <img src="site/assets/marina.svg" width="100%" alt="A marina: a dinghy, sailboats, a wooden runabout and a yacht moored along a dock, one boat per project">
</p>

<h1 align="center">Mac Dock</h1>

<p align="center">
  Turn your local development projects into real macOS Dock apps.
</p>

<p align="center">
  <a href="https://github.com/klappe-pm/macdock/actions/workflows/test.yml"><img src="https://img.shields.io/github/actions/workflow/status/klappe-pm/macdock/test.yml?branch=main&style=flat-square&label=tests&labelColor=162233" alt="Test status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/klappe-pm/macdock?style=flat-square&color=5aa9ff&labelColor=162233&label=license" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/platform-macOS-5aa9ff?style=flat-square&labelColor=162233" alt="Platform: macOS">
  <img src="https://img.shields.io/badge/node-%3E%3D22.13-3ddc84?style=flat-square&labelColor=162233" alt="Node.js 22.13 or newer">
  <img src="https://img.shields.io/badge/dependencies-none-3ddc84?style=flat-square&labelColor=162233" alt="No dependencies">
</p>

<p align="center">
  <a href="#installation">Installation</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#how-it-works">How It Works</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#contributing">Contributing</a> ·
  <a href="#security">Security</a>
</p>

---

You have a handful of local web apps: a dashboard, a side project, a tool that runs in Docker. Opening one means finding its folder, remembering the start command, waiting, then typing a port number into the browser.

Mac Dock replaces that with a Dock icon per project. Pick a project folder in the control panel, or describe your projects in one JSON file, and each project becomes a small signed app in `~/Applications/Projects/` with its own icon, pinned to your Dock in the order you choose. Click an icon and the project's service starts, a loading page shows its progress, and your workspace opens: the app, its draft pull requests, a terminal in the repository, your editor, each window where you want it.

## Why Mac Dock?

| Without Mac Dock | With Mac Dock |
| --- | --- |
| Each project needs its folder found, its start command remembered and its port typed in | Each project is one Dock icon that starts its own service and opens the page |
| A start script runs in a terminal you may have closed, and nothing shows that it is running | An attached app stays in the Dock with a running dot while its service runs, and Quit stops it |
| Your shell environment, with its secrets, leaks into every process you start | A service starts with only the variables its project declares |
| A service listening on your whole network goes unnoticed | A service that listens beyond your Mac is refused unless the project allows it |
| Every window of your workflow is opened and arranged by hand | A workspace opens the browser pages, terminal, editor and apps for a project, each in its place |

## Who This Is For

- Developers who run several local web apps, Node services or Compose projects, and want to start each with one click.
- People who would rather click than type. The control panel does everything the command line does.
- Teams that want the same launchers on each machine, from one configuration file that stays on the machine.

## Highlights

- **One click to a running app.** A launcher starts only its own service, waits until it answers, then opens the browser. If the service is already running, it is reused.
- **A loading page, at once.** While a service starts, the browser window opens straight away and shows its progress, then becomes the app the moment it answers.
- **A whole workspace per project.** One click can open the app, any web page, GitHub draft pull requests, open bugs, the Vercel deployment log, the Supabase dashboard, a terminal already in the repository, your editor and other apps such as Docker. Each window can go to a half, third or corner of the screen you pick.
- **A control panel for people who prefer clicking.** A first-run setup finds the apps in your code folder and puts them in the Dock. After that, add more by picking a folder, drag icons into order, add small or large spaces between them, design icons and lay out workspaces, all in your browser. Nothing leaves your Mac.
- **Icons from Lucide.** Pick any of the 1,600+ icons on [lucide.dev](https://lucide.dev/icons), choose its colors and size, and get a proper macOS-shaped Dock icon. Or use the project's initial.
- **Your Dock, in your order.** Launchers sit together in the order you set, with small or large spaces where you want them. Groups let you pin, for example, only your work projects.
- **Four kinds of launcher.** Start a Node service, start a Docker Compose project, open a static HTML file, or open a web address.
- **Knows your projects.** Point it at a folder and it recognizes Next.js, Vite, Astro, Nuxt, plain Node servers, Compose projects and static sites, picks a free port, and links the GitHub repository and Supabase project it finds.
- **A real running dot.** A service launcher stays open while its service runs, so the Dock shows which projects are up. Click the icon again to reopen the page. Choose Quit from the Dock to stop the service.
- **Or leave services running.** Set `"lifecycle": "detached"` and the app exits at once while the service keeps running. Nothing depends on a terminal window staying open either way.
- **Careful with your Dock.** Only tiles this tool owns are added or removed. Everything else in your Dock keeps its place and its data.
- **Careful with your ports.** If something unrelated is listening on a project's port, you get a clear message instead of the wrong page. A service that listens beyond your own machine is refused unless you allow it.
- **Explicit project folders.** Only folders you list can hold projects. Your whole home folder cannot be listed.
- **Clean environment.** Services start with only the variables you declare. Shell secrets are not inherited.
- **Easy to check on.** `doctor` explains what is wrong in plain words, `status` shows what is installed, pinned and running, `ports` shows which ports are taken, and `logs` shows what each launcher did.
- **Starts at login, if you like.** A service can start in the background when you log in, without opening anything.
- **One broken project does not break the rest.** A project with a mistake is reported and skipped. The others keep working.
- **No dependencies.** Node's standard library plus tools that ship with macOS. Nothing to `npm install`.
- **Rebuilds only what changed.** An app is rebuilt only when its name, icon or launcher changes, so the permissions macOS gave it stay put.
- **Reversible.** Replaced and uninstalled apps are kept as zip archives in a local backup folder, and `uninstall` clears every permission macOS gave them.

## Installation

| Requirement | Notes |
|---|---|
| macOS | Uses `osacompile`, `codesign`, `defaults`, `plutil`, `lsof`, `sips`, `iconutil`, `ditto` and `tccutil`, all of which ship with macOS. |
| Node.js 22.13 or newer | Any install works: Homebrew, the official installer, or a version manager. |
| Docker Desktop | Optional. Only needed for `compose` launchers. |

No administrator rights are needed.

```sh
git clone https://github.com/klappe-pm/macdock.git
cd macdock
npm test
```

There is nothing to build and no packages to download. Keep the checkout somewhere permanent: installed launchers read their settings from this folder every time you click them.

To use the shorter `macdock` command from any folder, link it once:

```sh
npm link
```

The examples below use `macdock`. Without the link, use `node scripts/dock.mjs` from the checkout instead; everything else is the same.

Project folders are explicit. Out of the box, only this checkout is allowed to hold projects, which is enough for the bundled examples. The control panel's setup allows your code folder for you; from the command line, list it in [`settings.projectRoots`](#settings) before adding a project of your own.

### Uninstall

```sh
macdock uninstall --stop
```

Or `npm run uninstall`, which does the same. (Plain `npm uninstall` is npm's own command for removing packages and does nothing here.)

This removes the Dock tiles, including the Mac Dock icon, the spaces this tool added and its login items. It clears any macOS privacy permissions its apps were given (Accessibility for Mac Dock Helper, Automation and the rest, through `tccutil`), closes a running control panel, and keeps each app as a zip archive in `local/backups/`. Archives are not apps, so macOS forgets the apps completely. It also removes launchers left behind by renamed or deleted projects, and the helper and Mac Dock apps. It does not touch your projects or your configuration, so `npm run apply` brings everything back.

| Option | What it does |
|---|---|
| `--project ID` | Uninstall only this project. Leftover launchers from other projects are left alone. |
| `--stop` | Stop the services of the projects being uninstalled first. Without it, running services keep running. |
| `--purge` | Also delete `local/backups/`, `local/logs/`, `local/locks/`, `local/run/`, `local/place/`, `local/cache/` and `local/setup-done`, so setup runs again next time. This includes the archives the uninstall just made. Cannot be combined with `--project`, and is refused when `local` is a symbolic link. |

To remove everything:

```sh
macdock uninstall --stop --purge
```

Then, if you ran `npm link`, run `npm unlink -g macdock`. Delete the checkout and, if it is empty, `~/Applications/Projects/`.

## Quick Start

The repository includes three small example projects so you can see a launcher work before writing any configuration.

<p align="center">
  <img src="examples/hello-server/icon.png" width="112" alt="Example server launcher icon">
  <img src="examples/hello-page/icon.png" width="112" alt="Example page launcher icon">
  <img src="examples/hello-compose/icon.png" width="112" alt="Example Compose launcher icon">
</p>

**If you prefer clicking**, run one command and do everything else in the control panel that opens in your browser:

```sh
npm run ui
```

A short setup asks where your code lives, lists the apps it finds there, and puts the ones you tick in the Dock, together with a Mac Dock icon that opens the panel from then on. See [Control panel](#control-panel).

**From the command line:**

```sh
npm run init
npm run plan
npm run apply
```

`init` creates `config/projects.json` from the example. `plan` shows what would be installed and changes nothing. `apply` builds the apps and pins them to the Dock.

Two new icons appear in your Dock. Click **Hello Server**: a small Node service starts and its page opens in your browser. The app stays open, so the Dock shows a running dot under its icon. Click the icon again and the page reopens. Right-click the icon and choose **Quit** to stop the service.

**Hello Page** opens a static file. It starts nothing, so it exits at once and shows no dot. The third example, Hello Compose, ships disabled because it needs Docker.

When you have seen enough, remove the examples:

```sh
npm run uninstall
```

Then add your own projects. Open `config/projects.json`, list the folder that holds your projects, and remove the example entries:

```json
"settings": { "projectRoots": ["~/code"] }
```

Add a project by pointing at its folder, check it, and install it:

```sh
macdock add --from ~/code/my-dashboard
npm run plan
npm run apply
```

`add --from` reads the folder and fills in the entry: how it starts, a free port, and its GitHub repository and Supabase project when it finds them. Run `macdock detect ~/code/my-dashboard` first to see what it would save. You can also write every option yourself; see [Everyday use](#everyday-use).

Your `config/projects.json` is ignored by git, so pulling updates never conflicts with it.

### Control panel

```sh
macdock ui
```

The control panel opens in your browser. The first time, a short setup walks you through it: choose the folder that holds your code, tick the apps you want from what Mac Dock finds there, and put them in the Dock. Run it again any time from **Settings > Run setup again**.

After that, the panel does everything the command line does:

- **Your Dock** at the top shows the launchers in their Dock order. Drag an icon to move it. Click the gap before an icon to add a small space, again for a large one, and again to remove it. Arrow keys move a focused icon.
- **Your Mac Dock apps** lists every app with its state. **Open** does what a Dock click does. **Start** and **Stop** control the service without opening anything. The **⋯** menu edits, shows the log, restarts, pins, disables or removes an app. An app that cannot run says why, and offers neither Open nor Start.
- If some apps sit in a folder Mac Dock may not open yet, a banner offers to allow that folder in one click.
- **Add app** asks for a folder, through the macOS folder picker if you like, and fills in the details it can work out. If the folder is outside your code folders, it offers to allow the folder that holds it.
- The app editor has four tabs. **General** covers how the app starts, its port, its group and the space before it. **Workspace** sets the browser, profile and display, and lists what opens and where, with ready-made layouts. **Links** connects GitHub, Vercel and Supabase and adds their pages to the workspace in one click. **Icon** searches Lucide, previews the icon live and builds it.
- **Apply to Dock** builds what changed and updates the Dock. The amber dot in the top bar tells you when something has not been applied yet.
- **Settings** lists your code folders (`settings.projectRoots`), chooses which groups are pinned, turns the loading page on or off, adds a Mac Dock icon to your Dock, and runs setup again.
- **Check setup** runs `doctor`.

If `config/projects.json` does not exist yet, `macdock ui` creates it from the example first, as `init` would.

The panel listens only on `127.0.0.1`, needs the one-time address that `macdock ui` opens, and stops by itself after 30 minutes without use. Running `macdock ui` again, or clicking the Mac Dock icon, reuses a panel that is already open. See [Security](#security).

## How It Works

Each project has an app in `~/Applications/Projects/`. Clicking the app runs a launcher, which reads the project's entry from `config/projects.json`, starts the service if it is needed and opens the workspace.

```mermaid
flowchart LR
  click["Click the Dock icon"] --> launcher["Launcher runs launch.mjs"]
  launcher --> kind{"launch.kind"}
  kind -->|"process or compose"| service["Service starts in the background"]
  service --> loading["Loading page until the route answers"]
  loading --> workspace["Workspace: page, terminal, editor, apps"]
  kind -->|"file or url"| workspace
  workspace --> app["Attached app stays in the Dock"]
  quit["Quit from the Dock"] --> stop["Service stops"]
```

### What happens when you click

1. The launcher reloads `config/projects.json` and checks the project's entry again.
2. If the project's service is already running from the project folder, it is reused.
3. If the port is free, the service is started in the background, and the loading page opens at once.
4. If something else holds the port, an alert says so and nothing is opened.
5. If the service listens on an address that other devices can reach, it is refused. A service that this click started is stopped again. See [`allowNetwork`](#process-start-a-node-service).
6. The launcher waits up to 90 seconds for the service to answer. The loading page then becomes the app, in the same window. Without a loading page, the browser opens now.
7. The rest of the [workspace](#workspaces) opens: other pages, a terminal, an editor, apps. Windows that have a position are moved there.

The loading page is served by the launcher itself on `127.0.0.1`, only while the service starts. If the service fails, the page says why. Turn it off with [`settings.loadingPage`](#settings).

What happens next depends on the launcher's `lifecycle`:

- **Attached**, the default for `process` and `compose` launchers. The app stays open while the service runs, so the Dock shows its running dot. Clicking the icon again reopens only the project's page, not the whole workspace. Choosing Quit always stops the service. The app checks on the service every few seconds. Once 20 seconds have passed since the last click, two checks in a row that find the service neither running nor starting make the app close by itself. If a blocked port or an unreachable Docker caused that, only the Dock app closes and the service is left alone.
- **Detached**, when the project sets `"lifecycle": "detached"`. The app exits at once and shows no dot. The service keeps running until you stop it with `stop --project ID`.

A `file` or `url` launcher has no service and no lifecycle. It opens its page and workspace and exits.

### What apply builds

`apply` builds each app in a temporary folder with `osacompile`, copies in the launcher scripts and the icon, signs the bundle ad hoc with `codesign`, and moves it into place. An existing app is replaced only when its bundle identifier, `local.mac-osx-dock.<id>`, shows that this tool built it. The previous copy is kept as a zip archive in `local/backups/`. Each app records a fingerprint of what it was built from: its applet, scripts, icon and name. An app whose fingerprint still matches is left alone, so its signature, and any permission macOS has given it, stay the same. Settings such as ports and workspaces are read at every click, so changing them needs no rebuild.

The Dock is updated by reading its current list of apps immediately before writing. The launchers are placed together, in configuration order, where the first of them already is, with the spaces the projects ask for. Spaces this tool adds carry a marker, and a space between two launchers counts as part of the block. Every other tile keeps its order and is written back unchanged, including data that JSON cannot represent. Only the single `persistent-apps` preference is written, and the Dock restarts only when something changed.

When a project positions its windows, `apply` also builds Mac Dock Helper (`local.mac-osx-dock-helper`), a background app with no Dock icon. A launcher hands it a small request in `local/place/`; the helper re-reads the configuration, opens the workspace, and moves each window with System Events. `macdock ui --install` builds Mac Dock (`local.mac-osx-dock-settings`), which opens the control panel. A service with `startAtLogin` gets a login item in `~/Library/LaunchAgents/local.mac-osx-dock.<id>.plist` that runs its launcher with `start`.

Each app is a thin wrapper around its own copy of the launcher script, `launch.mjs`. The script loads `config/projects.json` from this checkout, validates the entry again, and runs the steps described in [What happens when you click](#what-happens-when-you-click).

An attached app is a small stay-open applet. It runs the launcher when you open it and again each time you click its Dock icon. Every few seconds it asks the launcher for the service's state. After a 20 second grace period, two checks in a row that find the service neither running nor starting make the app close. When you quit the app, it asks the launcher to stop the service first. An app that closes by itself does that only when the state was definitely `stopped`, so a busy Docker or a port conflict never takes a healthy service down. A detached app, a `file` app and a `url` app run the launcher once in the background and exit.

Files the tool creates:

| Location | Contents |
|---|---|
| `~/Applications/Projects/<Name>.app` | The launcher apps. |
| `config/projects.json` | Your configuration. Ignored by git. |
| `local/logs/<id>.log` | Output of a `process` launcher's service, with a timestamped marker line at each start. |
| `local/logs/launcher.jsonl` | Launcher activity, one JSON object per line. |
| `local/run/<id>.json` | The process a `process` launcher last started, so that it can be stopped. |
| `local/locks/` | Short-lived locks that stop a double click from starting a service twice. |
| `local/backups/` | Replaced and uninstalled apps, as zip archives. Double-click one to get the app back. Safe to delete. |
| `local/setup-done` | Records that first-run setup was completed or skipped. |
| `local/place/` | Requests from launchers to the helper, removed as soon as they are handled. |
| `local/cache/lucide/` | Lucide icons and their index, kept for a week. Safe to delete. |
| `local/ui.json` | The address of a running control panel, so it is reused. Readable only by you. |
| `assets/<id>/` | Icons made with `icon` or the control panel. Ignored by git. |
| `~/Applications/Projects/Mac Dock Helper.app` | The helper that places windows, when a project uses positions. |
| `~/Applications/Projects/Mac Dock.app` | Opens the control panel, after `macdock ui --install` or setup. |
| `~/Library/LaunchAgents/local.mac-osx-dock.<id>.plist` | Login items for services with `startAtLogin`. |

Log files are readable only by you. When a log grows past 5 MB it is renamed with a `.1` suffix, replacing the previous `.1` file, and a new log is started.

## Commands

Run commands from the checkout, or from anywhere after `npm link`. Commands print plain text tables and messages; add `--json` to any command for the full result as JSON. A command exits with a nonzero status when it fails, when a project has a problem, or when `doctor` finds something to fix.

| Command | npm shortcut | What it does |
|---|---|---|
| `macdock init` | `npm run init` | Creates `config/projects.json` from the example. Never overwrites an existing file. |
| `macdock ui [--no-open] [--install]` | `npm run ui` | Opens the [control panel](#control-panel), creating the configuration first if there is none. `--install` builds a Mac Dock app that opens it, and pins it to the Dock. |
| `macdock detect PATH` | | Shows the entry `add --from` would save for a folder. Changes nothing. |
| `macdock add --from PATH` | | Adds a project from its folder. `--id`, `--name`, `--group`, `--icon`, `--github`, `--vercel`, `--supabase` and `--no-dock` adjust the result. |
| `macdock add --id ID --name NAME ...` | | Adds a project from options. See [Everyday use](#everyday-use). |
| `macdock remove --project ID [--stop]` | | Removes a project from the configuration, its Dock tile and its app. `--stop` stops its service first. |
| `macdock rename --project ID --name NAME` | | Renames a project, sets its old app aside and runs `apply`. |
| `macdock plan` | `npm run plan` | Validates the configuration and lists what would be installed. Projects with a mistake are listed under problems. Changes nothing. |
| `macdock apply` | `npm run apply` | Builds an app for every enabled project whose app is missing or out of date, refreshes the helper and an installed Mac Dock app, and updates the Dock to match. `install` is an alias. |
| `macdock order ID [ID ...]` | | Puts these projects first, in this order. The Dock follows at the next `apply`. |
| `macdock spacer --project ID --before small\|large\|none` | | Adds or removes a space before a project's Dock icon. |
| `macdock set --project ID --dock true\|false` | | Saves whether a project should be pinned. Takes effect at the next `apply`. |
| `macdock group --project ID --name NAME\|none` | | Puts a project in a group, or takes it out. |
| `macdock groups [all \| NAME,NAME]` | | Lists the groups, or chooses which groups are pinned. Projects without a group are always pinned. |
| `macdock icon --project ID --lucide NAME` | | Builds a Dock icon from a Lucide icon. See [Icons](#icons). |
| `macdock icons [QUERY]` | | Searches Lucide icons by name and tag. |
| `macdock open ID` | | Does what a Dock click does. |
| `macdock start ID` | | Starts a service in the background without opening anything. |
| `macdock restart ID` | | Stops a service and starts it again. |
| `macdock stop --project ID` | | Stops a project's service. |
| `macdock status` | `npm run status` | Shows each project's kind, group, whether its app is installed and pinned, and for services the port and the state: running, starting, stopped, blocked when the port is held by something else or is open to the network, or unknown when Docker cannot be asked. |
| `macdock ports` | `npm run ports` | Lists the ports projects use, whether something listens on them, and the next free port. |
| `macdock logs [ID] [--lines N]` | `npm run logs` | With an ID, shows the end of that project's service log. Without one, shows recent launcher activity. Shows 40 lines unless you pass `--lines`. |
| `macdock doctor` | `npm run doctor` | Checks this machine and every project and prints one line per check, marked `ok` or `FIX`. |
| `macdock uninstall [--project ID] [--stop] [--purge]` | `npm run uninstall` | Removes this tool's apps, Dock tiles and permissions, and closes the control panel. Your configuration is kept. The npm shortcut adds `--stop`. See [Uninstall](#uninstall). |
| `node scripts/render-icons.mjs [ID]` | `npm run icons` | Builds Dock icons from your own source artwork. See [Icons](#icons). |

To pass options through an npm shortcut, put them after `--`, for example `npm run logs -- hello-server --lines 100`.

### Everyday use

**Add a project.** First make sure the folder that holds the project is listed in [`settings.projectRoots`](#settings). The quickest way is `add --from`, which works out the details:

```sh
macdock add --from ~/code/my-dashboard
```

It recognizes Next.js, Astro, Nuxt and Vite projects (their development server must be installed with `npm install`), a Node server such as `server.js` or `index.js`, a Compose file, or an `index.html`. It picks a port no other project uses and nothing is listening on, and reads the GitHub repository from `.git/config` and the Supabase project from `supabase/.temp/project-ref`.

To write the entry yourself, use `add` with exactly one of `--script`, `--file`, `--compose` or `--url`:

```sh
# A Node service: runs server.js in the project and opens http://127.0.0.1:3000/
macdock add --id my-dashboard --name "My Dashboard" --checkout ~/code/my-dashboard --script server.js --port 3000

# A static page
macdock add --id handbook --name Handbook --checkout ~/code/handbook --file dist/index.html

# A Docker Compose project
macdock add --id notes --name Notes --checkout ~/code/notes --compose docker-compose.yml --port 8080

# A web address, with links to the project's GitHub and Vercel pages
macdock add --id shop --name Shop --checkout ~/code/shop --url https://shop.example.com/ --github acme/shop --vercel acme/shop
```

| Option | Description |
|---|---|
| `--id ID` | Required. The project's unique identifier. |
| `--name NAME` | Required. The name shown under the Dock icon. |
| `--checkout PATH` | Required. The project folder. A relative path starts from the Mac Dock checkout, not from the folder your shell is in, so an absolute path or `~/` is the safe choice. |
| `--script FILE --port N` | Add a `process` launcher that runs this Node script. It is given `HOST=127.0.0.1` and `PORT=N` in its environment. |
| `--file FILE` | Add a `file` launcher that opens this HTML file. |
| `--compose FILE --port N` | Add a `compose` launcher for this Compose file. |
| `--url URL` | Add a `url` launcher that opens this address. |
| `--group NAME` | Put the project in a group. |
| `--github OWNER/REPO`, `--vercel TEAM/PROJECT`, `--supabase REF` | Link the project's pages. See [Workspaces](#workspaces). |
| `--route /path` | The path to open. Defaults to `/`. |
| `--icon PATH` | An `.icns` file inside this checkout. Defaults to `resources/default.icns`. |
| `--no-dock` | Install the app without pinning it to the Dock. |

`add` checks the entry with the same rules as `plan` before saving it, and refuses an id or name that is already used. As with every command, an option may be given only once, and its value cannot start with `--`. Run `npm run apply` afterward to install the app. For anything `add` does not cover, such as extra arguments, environment variables or the options described under [Configuration](#configuration), edit the entry in `config/projects.json`. You can also write entries by hand from the start.

**Check that everything is healthy.**

```sh
npm run doctor
```

`doctor` checks the Node.js version, the macOS tools it needs, which Node launchers will use, which folders may hold projects, Docker if an enabled project needs it, every project, leftover launcher apps and stale locks. Lines marked `FIX` say what to do.

**Take a project out of the Dock but keep its app.**

```sh
macdock set --project hello-page --dock false
npm run apply
```

The app stays in `~/Applications/Projects/`, where you can open it from Finder or Spotlight.

**Change how a project launches.** Edit its `launch` section. Launchers reload the configuration on every click, so changes to arguments, ports and environment take effect immediately. Run `npm run apply` after changing a `name`, an `icon`, a `lifecycle`, a launcher `kind`, or which projects are enabled.

**Disable a project.** Set `enabled` to `false` and run `npm run apply`. An installed launcher for a disabled project shows a message instead of starting anything.

**Rename a project.** Run `macdock rename --project ID --name "New Name"`, or change the name in the control panel and apply. Apps are stored by name, so the old app is kept as a zip archive in `local/backups/`. If you edit the name in `config/projects.json` by hand instead, `doctor` reports the app left behind, and a full `uninstall` removes it.

**Arrange the Dock.** Launchers sit together in the Dock, in the order of `config/projects.json`. Change the order with `macdock order` or by dragging in the control panel, add spaces with `macdock spacer`, then `apply`. The block of launchers stays where its first icon already is; your other Dock icons keep their places.

**Pin one group at a time.** Give projects a group, then choose which groups are pinned:

```sh
macdock group --project my-dashboard --name work
macdock groups work
macdock apply
```

Projects in other groups stay installed in `~/Applications/Projects/` and open from Spotlight. `macdock groups all` pins every group again.

**Stop a service.** For an attached launcher, right-click its Dock icon and choose **Quit**. From the terminal, for any service launcher:

```sh
macdock stop --project hello-server
```

Stopping only touches what belongs to the project. For a `process` launcher, that is the processes whose working directory is inside the project folder. For a `compose` launcher, it runs `docker compose stop` for the project. A program outside the project is never signalled.

**See what happened.**

```sh
macdock logs hello-server
macdock logs
```

With a project id, `logs` shows that service's own output. Without one, it shows launcher activity for every project.

Each `process` launcher appends its service's output to `local/logs/<id>.log`, with a timestamped marker line at each start. Launcher activity is recorded in `local/logs/launcher.jsonl`, one JSON object per line, with the events `installed`, `started`, `reused`, `opened`, `failed`, `stopped` and `uninstalled`. `logs` removes escape sequences and control characters before printing, so a service's colors are not shown.

**Update Mac Dock.** After pulling a new version, run `npm run apply`. Each installed app carries its own copy of the launcher script and keeps using the old one until then. `apply` also refreshes Mac Dock Helper and the Mac Dock app, for example to pick up a new icon.

## Configuration

Everything lives in `config/projects.json`. See [`config/projects.example.json`](config/projects.example.json) for a complete working file.

```json
{
  "schemaVersion": 1,
  "settings": {
    "projectRoots": ["~/code"]
  },
  "applications": [
    {
      "id": "my-dashboard",
      "name": "My Dashboard",
      "enabled": true,
      "dock": true,
      "checkout": "~/code/my-dashboard",
      "icon": "resources/default.icns",
      "launch": {
        "kind": "process",
        "command": "node",
        "args": ["server.js"],
        "port": 3000,
        "route": "/",
        "env": { "HOST": "127.0.0.1", "PORT": "3000" }
      }
    }
  ]
}
```

Each project is checked on its own. A project with a mistake is listed under `problems` in the output of `plan`, `apply` and `status`, and is skipped. The other projects keep working.

The file decides what a Dock click runs, so the tool refuses to read it unless it and the `config` folder are owned by you and are not writable by your group or by other users.

### Application fields

| Field | Required | Description |
|---|---|---|
| `id` | yes | Unique identifier: lowercase letters, digits and single hyphens, such as `my-dashboard`. Used in the bundle identifier and file names. |
| `name` | yes | The name shown under the Dock icon. Must be unique. Cannot contain `/` or `:`. |
| `enabled` | yes | `true` to install this project's app. `false` to skip it and make an already installed launcher refuse to start. |
| `dock` | yes | `true` to pin the app to the Dock. `false` to install it without a Dock tile. |
| `checkout` | yes | The project folder. Relative paths start from this checkout. Absolute paths and `~/` are accepted. Must be inside this checkout or inside a folder listed in [`settings.projectRoots`](#settings). |
| `icon` | yes | Path to an `.icns` file inside this checkout, relative to it. `resources/default.icns` is a ready-made icon. |
| `launch` | yes | How the project is opened. See [Launcher kinds](#launcher-kinds). |
| `group` | no | A short group name, such as `work`. See [`settings.dockGroups`](#settings). |
| `spacerBefore` | no | `"small"` or `"large"`: a space before this project's Dock icon. |
| `startAtLogin` | no | `true` to start the service in the background when you log in. Services only. |
| `links` | no | `github`, `vercel` and `supabase` addresses for [workspace presets](#workspaces). |
| `workspace` | no | What a click opens and where. See [Workspaces](#workspaces). |

The order of `applications` is the order of the launchers in the Dock.

### Launcher kinds

#### `process`: start a Node service

```json
"launch": {
  "kind": "process",
  "command": "node",
  "args": ["server.js", "--verbose"],
  "port": 3000,
  "route": "/dashboard",
  "env": { "HOST": "127.0.0.1", "PORT": "3000", "CONFIG": "{checkout}/config.json" }
}
```

| Field | Required | Description |
|---|---|---|
| `command` | yes | Must be `"node"`. The full path of the Node.js binary that launchers use, as shown by `doctor`, is also accepted. |
| `args` | yes | The first item is the script to run, relative to the project and inside it. Later items are passed to your script. Node options before the script, such as `-e` or `--require`, are refused. |
| `port` | yes | The port your service listens on, from 1024 to 65535. |
| `route` | yes | The path to open, starting with `/`. The browser opens `http://127.0.0.1:<port><route>`. |
| `env` | no | Environment variables for the service. See the rules below. |
| `lifecycle` | no | `"attached"` (the default) or `"detached"`. See [What happens when you click](#what-happens-when-you-click). |
| `allowNetwork` | no | `true` to accept a service that listens on addresses other devices can reach. Defaults to `false`. |

The service runs with the project folder as its working directory. It is treated as ready when `http://127.0.0.1:<port><route>` answers with a 2xx or 3xx status.

**Network exposure.** A development server that listens on `0.0.0.0` can be reached by every device on your network. The launcher checks which addresses the service listens on. Anything beyond `127.0.0.1` and `::1` is refused with a message, and a service the launcher just started is stopped again. Bind the service to `127.0.0.1`, or set `"allowNetwork": true` if you want it reachable, for example to test on a phone.

**Environment rules.** A service receives `HOME`, a standard `PATH`, and the keys you list. Nothing is inherited from your shell. All values are strings. The placeholder `{checkout}` is replaced with the project's full path. Two groups of keys are refused:

- Keys that change how programs load code: `PATH`, `HOME`, `SHELL`, `NODE_OPTIONS` and other `NODE_*` keys except `NODE_ENV`, and anything starting with `DYLD_` or `LD_`.
- Keys named like credentials, such as `API_KEY`, `GITHUB_TOKEN` or `DB_PASSWORD`. Let your project load its own secrets, for example from a `.env` file that it reads itself.

#### `file`: open a static page

```json
"launch": { "kind": "file", "file": "dist/index.html" }
```

| Field | Required | Description |
|---|---|---|
| `file` | yes | An existing `.html` file inside the project, relative to it. |

No service is started. The file opens in the workspace browser, or your default browser, and the app exits. A `file` launcher does not accept `lifecycle`.

#### `compose`: start a Docker Compose project

```json
"launch": {
  "kind": "compose",
  "file": "docker-compose.yml",
  "port": 8080,
  "route": "/",
  "services": ["web", "db"],
  "create": true,
  "open": "https://localhost:8443/"
}
```

| Field | Required | Description |
|---|---|---|
| `file` | yes | An existing `.yml` or `.yaml` Compose file inside the project. |
| `port` | yes | A port published by the project's containers, from 1024 to 65535. Used for the readiness check. |
| `route` | yes | The path used for the readiness check and, without `open`, the page that opens. |
| `services` | no | A list of Compose service names. Only these services are started, checked and stopped. Without it, the whole project is used. |
| `create` | no | `true` to let the launcher create containers when none exist yet. Defaults to `false`. |
| `open` | no | A local HTTPS address to open instead, for projects behind their own HTTPS proxy. The host must be `localhost`, `127.0.0.1` or a single `.local` name. The port must be 443 or at least 1024. No credentials, query string or fragment. |
| `lifecycle` | no | `"attached"` (the default) or `"detached"`. See [What happens when you click](#what-happens-when-you-click). |

By default a Compose launcher only starts containers that already exist, with `docker compose start`. It does not create or recreate them, so your containers stay exactly as you left them. Create them once yourself:

```sh
docker compose -f path/to/docker-compose.yml up -d
```

With `"create": true`, a launcher that finds no containers creates them with `docker compose up -d --no-build --pull never`. Even then nothing is built and nothing is pulled, so the images must already be on your machine.

The launcher opens the browser only while the project's own running containers publish every port it needs. If Docker Desktop is not running, or the containers have not been created, an alert says so.

Quitting an attached Compose launcher, `stop --project ID` and `uninstall --stop` all run `docker compose stop`, limited to `services` when you list them. Containers are stopped, never removed.

Compose launchers are not checked for network exposure, and `allowNetwork` does not apply to them. A Compose project controls its own published addresses, so bind published ports to `127.0.0.1` in your Compose file, for example `"127.0.0.1:8080:80"`.

#### `url`: open a web address

```json
"launch": { "kind": "url", "url": "https://dashboard.example.com/" }
```

| Field | Required | Description |
|---|---|---|
| `url` | yes | An HTTPS address, or an `http` address on this machine. |

Nothing is started. Useful for a deployed app, a staging site or a dashboard, together with a [workspace](#workspaces) that opens the repository and a terminal.

### Settings

The optional top-level `settings` object adapts the tool to your machine.

```json
"settings": {
  "projectRoots": ["~/code", "/Volumes/Code/projects"],
  "applicationsDir": "~/Applications/Dev",
  "node": "/usr/local/bin/node",
  "docker": "/usr/local/bin/docker"
}
```

| Setting | Default | Description |
|---|---|---|
| `projectRoots` | this checkout only | Folders that may hold projects, in addition to this checkout. A project can sit anywhere inside a listed folder. Each entry is an existing folder, absolute or starting with `~/`. Your whole home folder, any folder that contains it, and `/` are refused: list the folder that holds your projects. |
| `applicationsDir` | `~/Applications/Projects` | Where app bundles are built. Must be inside your home folder. |
| `node` | detected | Absolute path of the Node.js binary that launchers and services use. By default the Node that runs `apply` is used. When that is Homebrew's Node, its stable path is recorded, so launchers keep working after an upgrade. |
| `docker` | detected | Absolute path of the Docker command. By default the usual Docker Desktop and Homebrew locations are searched. |
| `dockGroups` | every group | A list of group names to pin. Projects in other groups are installed but not pinned. Projects without a group are always pinned. |
| `loadingPage` | `true` | `false` to open the browser only when the service is ready, without a loading page. |

If you use a version manager such as nvm or fnm, launchers are tied to the Node version that ran `apply`. After removing that version, run `npm run apply` again, or set `settings.node` to a path that stays put.

### Workspaces

A project's `workspace` lists what a click opens and where each window goes. Without one, a click opens the project's page in your default browser, as before.

```json
"links": { "github": "acme/dashboard", "vercel": "acme/dashboard", "supabase": "abcdefghijklmnopqrst" },
"workspace": {
  "browser": "Google Chrome",
  "profile": "Profile 1",
  "open": [
    { "editor": "Cursor", "position": "left" },
    { "page": "app", "position": "top-right" },
    { "terminal": "Ghostty", "position": "bottom-right" },
    { "page": "github:drafts" },
    { "page": "vercel:deployments" },
    { "app": "Docker" }
  ]
}
```

| Item | What it opens |
|---|---|
| `{ "page": "app" }` | The project's own page: its service, file or address. Listed at most once. |
| `{ "page": "https://..." }` | Any HTTPS address, or an `http` address on this machine. |
| `{ "page": "github:drafts" }` | A page from the project's `links`. See the presets below. |
| `{ "terminal": "Terminal" }` | A terminal window already in the project folder: Terminal, iTerm, Ghostty, Warp or another terminal that opens folders. |
| `{ "editor": "Visual Studio Code" }` | The project folder in an editor: Cursor, Visual Studio Code, Zed, Sublime Text and so on. |
| `{ "app": "Docker" }` | Any other app, as it is, for example Docker, OrbStack, TablePlus or Linear. |

Each item may have a `position` and a `display`. Positions are `full`, `center`, `left`, `right`, `top`, `bottom`, `left-third`, `center-third`, `right-third`, `left-two-thirds`, `right-two-thirds`, `top-left`, `top-right`, `bottom-left` and `bottom-right`. `display` is `1` for the main display, `2` for the next, and can also be set once for the whole workspace. Pages with a position open in a window of their own; pages without one open as tabs.

| Workspace setting | Description |
|---|---|
| `browser` | The browser for every page. Defaults to your default browser. |
| `profile` | A Chrome, Brave, Edge, Vivaldi or Chromium profile folder, such as `Default` or `Profile 1`. The control panel lists your profiles by name. |
| `display` | The display for every positioned window, unless an item says otherwise. |
| `open` | The items, in the order they open. From 1 to 12. |

**Links and presets.** `links` holds `github` (`owner/repository`), `vercel` (`team/project`, as in the dashboard address) and `supabase` (the project reference). They unlock these pages:

| Preset | Page |
|---|---|
| `github` | The repository |
| `github:pulls`, `github:drafts`, `github:mine`, `github:reviews` | Open pull requests, draft pull requests, your pull requests, reviews requested from you |
| `github:issues`, `github:bugs` | Open issues, open issues labeled `bug` |
| `github:actions`, `github:releases` | Workflow runs, releases |
| `vercel`, `vercel:deployments`, `vercel:logs`, `vercel:analytics`, `vercel:settings` | The Vercel project and its pages |
| `supabase`, `supabase:editor`, `supabase:sql`, `supabase:auth`, `supabase:storage`, `supabase:functions`, `supabase:logs` | The Supabase project and its pages |
| `supabase:local` | Supabase Studio from `supabase start`, at `http://127.0.0.1:54323/`. Needs no link. |

**Window positions need one permission.** Windows are moved by a small helper app, Mac Dock Helper, which `apply` builds when a project uses positions. The first time it moves a window, macOS asks you to allow it in **System Settings > Privacy & Security > Accessibility**. Until you do, everything still opens, just where each app puts it. Because one helper does the moving, you allow it once rather than once per project, and the helper is rebuilt only when Mac Dock itself changes.

macOS does not let apps choose which desktop Space a window opens on, so positions apply to a display, not a Space.

**What a second click opens.** The first click on a project opens its whole workspace. A click on an attached app that is already open reopens only the project's page. A detached, `file` or `url` launcher opens the whole workspace on every click.

If anything fails, an alert explains what happened. Its **Show Log** button opens the project's log.

### Icons

Every project needs an `.icns` file somewhere inside this checkout. `resources/default.icns` is a ready-made icon, and `add` uses it when you do not pass `--icon`. The `assets/` folder is ignored by git and is a good home for your own artwork.

**From Lucide.** Find an icon on [lucide.dev/icons](https://lucide.dev/icons), or search from the terminal, then build it:

```sh
macdock icons database
macdock icon --project my-dashboard --lucide database --background '#0f766e' --scale 0.6
macdock apply
```

| Option | Default | Description |
|---|---|---|
| `--lucide NAME` | | The Lucide icon, such as `rocket` or `chart-line`. |
| `--letter` | | Instead of an icon, the project's initial. |
| `--background #hex` | a color picked from the project id | The tile color. |
| `--foreground #hex` | `#ffffff` | The symbol color. |
| `--scale N` | `0.56` | The symbol's size, from 0.3 to 0.85 of the tile. |
| `--stroke N` | `2` | The symbol's line weight, from 1 to 3. |
| `--flat` | | A flat tile instead of a soft gradient. |

The icon follows Apple's icon grid, so it sits in the Dock at the same size as other apps. It is written to `assets/<id>/` with a `manifest.json` recording how it was made, and the project's `icon` is pointed at it. The control panel does the same with a live preview. Lucide icons are downloaded from `unpkg.com` only when you search or pick one, and kept in `local/cache/lucide/`. Lucide is under the ISC license.

**From your own artwork:**

1. Put a square `source.svg` or `source.png` (1024 pixels or larger works best) in the folder where the icon should live, for example `assets/my-dashboard/`.
2. Point the project's `icon` at `assets/my-dashboard/icon.icns`.
3. Run `node scripts/render-icons.mjs my-dashboard`.

The script writes a 1024 pixel `icon.png` with a small transparent margin, a complete `icon.icns` with sizes from 16 to 1024 pixels, and a `manifest.json` recording the source file's checksum. It uses the image tools built into macOS. If an SVG with complex features does not render the way you expect, export it as a PNG and use that as the source.

`npm run icons` builds the icon of every project that has source artwork beside its icon, and skips the others with a message. Projects that use `resources/default.icns` or another ready-made file are skipped, which is what you want. Asking for one project by name, as in the single-project form above, is an error when that project has no source artwork.

Already have an `.icns` file? Point `icon` at it and skip this step.

Run `npm run apply` after changing an icon. If the Dock keeps showing the old picture, run `killall Dock`.

## Troubleshooting

Start with `npm run doctor`. It checks the machine and every project and says what to fix. `macdock logs` shows what the launchers did, including failures.

| Message or symptom | What to do |
|---|---|
| `config/projects.json was not found` | Run `npm run init`. |
| `checkout escapes its allowed directory`, or **Folder not allowed** in the panel | The project is outside this checkout and outside every listed folder. Click **Allow** on the banner in the control panel, or add the folder that holds it to `settings.projectRoots`. |
| `settings.projectRoots cannot be your whole home folder` | List the folder that holds your projects, such as `~/code`, not `~` or a folder above it. |
| `settings.projectRoots entry is not a usable directory` | The entry does not exist, is not a folder, or is `/`. |
| `must be owned by you`, `is writable by other users` | The configuration file or the `config` folder can be changed by someone else. Run the `chmod go-w` command shown in the message. |
| A project appears under `problems` | That entry has a mistake and is skipped. The message says what is wrong. Other projects are not affected. |
| `checkout does not exist`, `launch script does not exist` | Check the path. Relative `checkout` paths start from this checkout. Script and file paths start from the project. |
| `Environment key is not permitted` | The key is on the refused list. See the [environment rules](#process-start-a-node-service). |
| `lifecycle must be "attached" or "detached"` | Check the spelling, and remove `lifecycle` from `file` launchers. |
| `Port N belongs to another application` | Another program is listening on that port. Stop it, or give the project a different port. |
| `Port N is open to other devices on your network` | The service listens beyond your own machine. Bind it to `127.0.0.1`, or set `"allowNetwork": true` for the project. |
| `Cannot verify listener on port N` | The launcher could not inspect the process on that port, so it could not confirm that the port belongs to the project and is not open to the network. Try again. If it persists, stop the service and let the launcher start it. |
| `exited before it was ready` | The service crashed on startup. Run `macdock logs ID`, or use **Show Log** in the alert. |
| `did not become ready before the startup timeout` | The service started but did not answer at `route` within 90 seconds. Check the port, the route and the log. |
| `needs Docker, which was not found` | Install Docker Desktop, or set `settings.docker`. |
| `could not reach Docker`, `could not be started` | Start Docker Desktop and try again. |
| `has no containers yet` | Create them once with `docker compose up -d` in the project, or set `"create": true`. |
| `This project launcher is disabled` | The project has `"enabled": false`. Set it to `true` to use the launcher again. |
| `Dock settings are busy` | Another command is running. If one was interrupted, remove the empty folder `config/.dock-apps-settings.lock`. |
| `Refusing to replace unrelated app` | An app with that name already exists in the applications folder and was not built by this tool. Rename your project or move the other app. |
| `apply` reports `icon is missing` under `problems` | That project was skipped; the others were installed. Fix its `icon` path or build the icon, then run `apply` again. |
| The app opens and then quits by itself | The service stopped, never became ready, or could not be checked, so the attached app closed. Check `macdock logs ID`. |
| There is no dot under the icon | Only attached service launchers stay open. `file` launchers and launchers with `"lifecycle": "detached"` exit at once. Run `npm run apply` after changing `lifecycle`. |
| Clicking the icon does nothing | A previous launch may still be waiting. Try again after a moment. If it persists after an interrupted launch, remove leftover folders in `local/locks/`. `doctor` reports stale locks. |
| `doctor` reports leftover launcher apps | A project was renamed or deleted while its app was installed. Run `macdock uninstall`, then `npm run apply`. |
| The launcher stopped working after moving this checkout | Launchers remember where this checkout lives. Run `npm run apply` from the new location. |
| The launcher stopped working after a Node upgrade | Run `npm run apply` again, or set `settings.node`. |
| The Dock shows a question mark | The app is missing. Run `npm run apply`. |
| Windows open but are not moved | Allow Mac Dock Helper in System Settings > Privacy & Security > Accessibility, then click the project again. `logs` shows `placement-not-allowed` until you do. |
| A page opens in a tab instead of its own window | Only pages with a `position` get a window of their own. Safari may still open a tab, depending on its settings. |
| `Page github:drafts needs links.github` | Add the project's repository under `links`, or on the Links tab of the control panel. |
| `workspace.profile needs a Chromium browser` | Profiles work with Chrome, Brave, Edge, Vivaldi and Chromium. Set `workspace.browser` to one of them. |
| The loading page says the launcher has finished | The launcher stopped before the service was ready, usually after an error alert. Check `macdock logs ID`. |
| `Could not reach unpkg.com` | Lucide icons are downloaded when you pick one. Check your connection, or use `--letter`. |
| The control panel says the link has expired, or asks you to open it with `macdock ui` | Run `macdock ui` again, or click the Mac Dock icon. Each panel has its own address. |
| The Mac Dock icon shows a plain default picture | Run `npm run apply` or `macdock ui --install` to rebuild it with the current icon. If the Dock still shows the old one, run `killall Dock`. |
| Setup does not appear | It runs until it is completed or skipped once. Open it from **Settings > Run setup again**. |
| `add --from` says a framework is not installed yet | Run `npm install` in the project, then add it again. The development server must exist in `node_modules`. |

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first; it covers setup, the tests and the guidelines. Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

```sh
npm test
```

The tests replace every system command with a fake, so they never touch your Dock, your Applications folder, Docker or macOS privacy settings. See [CONTRIBUTING.md](CONTRIBUTING.md) for which commands change your machine.

### Source layout

```
config/projects.example.json   example configuration
examples/                      three small projects used by the example
resources/default.icns         the icon used when a project has none of its own
resources/macdock.svg, .icns   the Mac Dock app icon, a boat bow at the dock, and its source
scripts/dock.mjs               command line entry point (the macdock command)
scripts/core.mjs               validation, installation, Dock updates, launching, stopping, logging
scripts/launch.mjs             the script each Dock app runs
scripts/workspace.mjs          workspaces: pages, presets, positions, browsers
scripts/place.mjs              the script Mac Dock Helper runs to open and place windows
scripts/loading.mjs            the loading page
scripts/icons.mjs              Lucide and letter icons, and the icon renderer
scripts/detect.mjs             project detection for add --from
scripts/ui.mjs, scripts/ui/    the control panel server, page and first-run setup
scripts/plist.mjs              property list reading and writing
scripts/render-icons.mjs       builds icons from your own artwork
site/                          the macdock.dev page
test/                          test suites
```

## Security

The tool runs as you, needs no administrator rights and sends nothing about you anywhere. Its network traffic is readiness checks against `127.0.0.1`, the loading page and control panel on `127.0.0.1`, and, only when you search for or pick a Lucide icon, downloads from `unpkg.com`.

Your `config/projects.json` decides what a Dock click runs, so treat it like any file that leads to code running as you. The tool limits what a mistaken or tampered configuration can do: the configuration is refused if anyone else could change it, projects are confined to folders you list, only Node scripts inside a project can be started, services get a clean environment, a service open to your network is refused unless you allow it, only local addresses are opened, stopping a service only touches the project's own processes, and the Dock and Applications folder are changed only where this tool owns the item.

The control panel can change that file, so it is locked to you: it listens only on `127.0.0.1`, requires a session cookie that only the one-time address from `macdock ui` sets, answers only requests addressed to `127.0.0.1` (which defeats DNS rebinding), and accepts changes only from its own page. Everything it saves passes the same checks as `add`.

The full list of protections, their limits, and how to report a vulnerability are in [SECURITY.md](SECURITY.md). Report a suspected vulnerability privately through [GitHub security advisories](https://github.com/klappe-pm/macdock/security/advisories/new).

## License

[MIT](LICENSE)
