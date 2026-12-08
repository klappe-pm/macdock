<p align="center">
  <img src="site/assets/marina.svg" width="100%" alt="A marina: a dinghy, sailboats, a wooden runabout and a yacht moored along a dock, one boat per project">
</p>

<h1 align="center">Mac Dock</h1>

<p align="center">
  <a href="https://macdock.dev">macdock.dev</a>
</p>

<p align="center">
  <img src="examples/hello-server/icon.png" width="112" alt="Example server launcher icon">
  <img src="examples/hello-page/icon.png" width="112" alt="Example page launcher icon">
  <img src="examples/hello-compose/icon.png" width="112" alt="Example Compose launcher icon">
</p>

<p align="center">
  Turn your local development projects into real macOS Dock apps.<br>
  Click an icon: the project's service starts if it is not already running, and your browser opens to it.<br>
  The app stays open while the service runs. Quit it to stop the service.
</p>

<p align="center">
  <a href="https://github.com/klappe-pm/macdock/actions/workflows/test.yml"><img src="https://github.com/klappe-pm/macdock/actions/workflows/test.yml/badge.svg" alt="Test status"></a>
  <img src="https://img.shields.io/badge/platform-macOS-lightgrey" alt="Platform: macOS">
  <img src="https://img.shields.io/badge/node-%3E%3D22.13-brightgreen" alt="Node.js 22.13 or newer">
  <img src="https://img.shields.io/badge/dependencies-none-blue" alt="No dependencies">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

---

You have a handful of local web apps: a dashboard, a side project, a tool that runs in Docker. Opening one means finding its folder, remembering the start command, waiting, then typing a port number into the browser.

Mac Dock replaces that with a Dock icon per project. You describe your projects in one JSON file, run one command, and each project becomes a small signed app in `~/Applications/Projects/` with its own icon, pinned to your Dock.

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Install](#install)
- [Quick start](#quick-start)
- [User guide](#user-guide)
- [Configuration](#configuration)
- [Icons](#icons)
- [How it works](#how-it-works)
- [Security](#security)
- [Troubleshooting](#troubleshooting)
- [Uninstall](#uninstall)
- [Development](#development)
- [License](#license)

## Features

- **One click to a running app.** A launcher starts only its own service, waits until it answers, then opens the browser. If the service is already running, it is reused.
- **Three kinds of launcher.** Start a Node service, open a static HTML file, or start a Docker Compose project.
- **A real running dot.** A service launcher stays open while its service runs, so the Dock shows which projects are up. Click the icon again to reopen the page. Choose Quit from the Dock to stop the service.
- **Or leave services running.** Set `"lifecycle": "detached"` and the app exits at once while the service keeps running. Nothing depends on a terminal window staying open either way.
- **Careful with your Dock.** Only tiles this tool owns are added or removed. Everything else in your Dock keeps its place and its data.
- **Careful with your ports.** If something unrelated is listening on a project's port, you get a clear message instead of the wrong page. A service that listens beyond your own machine is refused unless you allow it.
- **Explicit project folders.** Only folders you list can hold projects. Your whole home folder cannot be listed.
- **Clean environment.** Services start with only the variables you declare. Shell secrets are not inherited.
- **Easy to check on.** `doctor` explains what is wrong in plain words, `status` shows what is installed, pinned and running, and `logs` shows what each launcher did.
- **One broken project does not break the rest.** A project with a mistake is reported and skipped. The others keep working.
- **No dependencies.** Node's standard library plus tools that ship with macOS. Nothing to `npm install`.
- **Reversible.** Replaced and uninstalled app bundles are kept in a local backup folder.

## Requirements

| Requirement | Notes |
|---|---|
| macOS | Uses `osacompile`, `codesign`, `defaults`, `plutil`, `lsof`, `sips` and `iconutil`, all of which ship with macOS. |
| Node.js 22.13 or newer | Any install works: Homebrew, the official installer, or a version manager. |
| Docker Desktop | Optional. Only needed for `compose` launchers. |

No administrator rights are needed.

## Install

```sh
git clone https://github.com/klappe-pm/macdock.git
cd macdock
npm test
```

There is nothing to build and no packages to download. Keep the checkout somewhere permanent: installed launchers read their settings from this folder every time you click them.

Project folders are explicit. Out of the box, only this checkout is allowed to hold projects, which is enough for the bundled examples. Before you add a project of your own, list the folder that holds it in [`settings.projectRoots`](#settings).

## Quick start

The repository includes three small example projects so you can see a launcher work before writing any configuration.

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
node scripts/dock.mjs uninstall --stop
```

Then add your own projects. Open `config/projects.json`, list the folder that holds your projects, and remove the example entries:

```json
"settings": { "projectRoots": ["~/code"] }
```

Add a project with one command, check it, and install it:

```sh
node scripts/dock.mjs add --id my-dashboard --name "My Dashboard" --checkout ~/code/my-dashboard --script server.js --port 3000
npm run plan
npm run apply
```

Your `config/projects.json` is ignored by git, so pulling updates never conflicts with it.

## User guide

Run every command from the checkout. Commands print JSON, except `doctor` and `logs`, which print plain text. A command exits with a nonzero status when it fails, when a project has a problem, or when `doctor` finds something to fix.

| Command | npm shortcut | What it does |
|---|---|---|
| `node scripts/dock.mjs init` | `npm run init` | Creates `config/projects.json` from the example. Never overwrites an existing file. |
| `node scripts/dock.mjs plan` | `npm run plan` | Validates the configuration and lists what would be installed. Projects with a mistake are listed under `problems`. Changes nothing. |
| `node scripts/dock.mjs apply` | `npm run apply` | Builds an app for every enabled project and updates the Dock to match. `install` is an alias. |
| `node scripts/dock.mjs status` | `npm run status` | Shows, for each project, its `kind`, whether its app is installed and whether it is pinned. For services it also shows `port`, `lifecycle` and `service`: `running`, `starting`, `stopped`, `blocked` when the port is held by something else or is open to the network, or `unknown` when Docker cannot be asked. |
| `node scripts/dock.mjs doctor` | `npm run doctor` | Checks this machine and every project and prints one line per check, marked `ok` or `FIX`. |
| `node scripts/dock.mjs add ...` | | Adds a project to `config/projects.json`. See [Add a project](#everyday-use). |
| `node scripts/dock.mjs set --project ID --dock true\|false` | | Saves whether a project should be pinned. Takes effect at the next `apply`. |
| `node scripts/dock.mjs logs [ID] [--lines N]` | `npm run logs` | With an ID, shows the end of that project's service log. Without one, shows recent launcher activity. Shows 40 lines unless you pass `--lines`. |
| `node scripts/dock.mjs stop --project ID` | | Stops a project's service. |
| `node scripts/dock.mjs uninstall [--project ID] [--stop] [--purge]` | | Removes this tool's apps and Dock tiles. Your configuration is kept. See [Uninstall](#uninstall). |
| `node scripts/render-icons.mjs [ID]` | `npm run icons` | Builds Dock icons from source artwork. See [Icons](#icons). |

To pass options through an npm shortcut, put them after `--`, for example `npm run logs -- hello-server --lines 100`.

### Everyday use

**Add a project.** First make sure the folder that holds the project is listed in [`settings.projectRoots`](#settings). Then use `add` with exactly one of `--script`, `--file` or `--compose`:

```sh
# A Node service: runs server.js in the project and opens http://127.0.0.1:3000/
node scripts/dock.mjs add --id my-dashboard --name "My Dashboard" --checkout ~/code/my-dashboard --script server.js --port 3000

# A static page
node scripts/dock.mjs add --id handbook --name Handbook --checkout ~/code/handbook --file dist/index.html

# A Docker Compose project
node scripts/dock.mjs add --id notes --name Notes --checkout ~/code/notes --compose docker-compose.yml --port 8080
```

| Option | Description |
|---|---|
| `--id ID` | Required. The project's unique identifier. |
| `--name NAME` | Required. The name shown under the Dock icon. |
| `--checkout PATH` | Required. The project folder. A relative path starts from the Mac Dock checkout, not from the folder your shell is in, so an absolute path or `~/` is the safe choice. |
| `--script FILE --port N` | Add a `process` launcher that runs this Node script. It is given `HOST=127.0.0.1` and `PORT=N` in its environment. |
| `--file FILE` | Add a `file` launcher that opens this HTML file. |
| `--compose FILE --port N` | Add a `compose` launcher for this Compose file. |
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
node scripts/dock.mjs set --project hello-page --dock false
npm run apply
```

The app stays in `~/Applications/Projects/`, where you can open it from Finder or Spotlight.

**Change how a project launches.** Edit its `launch` section. Launchers reload the configuration on every click, so changes to arguments, ports and environment take effect immediately. Run `npm run apply` after changing a `name`, an `icon`, a `lifecycle`, a launcher `kind`, or which projects are enabled.

**Disable a project.** Set `enabled` to `false` and run `npm run apply`. An installed launcher for a disabled project shows a message instead of starting anything.

**Rename a project.** Run `node scripts/dock.mjs uninstall --project ID`, change the `name`, then run `npm run apply`. Apps are stored by name, so renaming without uninstalling leaves the old app behind. `doctor` reports leftover apps, and a full `uninstall` removes them.

**Stop a service.** For an attached launcher, right-click its Dock icon and choose **Quit**. From the terminal, for any service launcher:

```sh
node scripts/dock.mjs stop --project hello-server
```

Stopping only touches what belongs to the project. For a `process` launcher, that is the processes whose working directory is inside the project folder. For a `compose` launcher, it runs `docker compose stop` for the project. A program outside the project is never signalled.

**See what happened.**

```sh
node scripts/dock.mjs logs hello-server
node scripts/dock.mjs logs
```

With a project id, `logs` shows that service's own output. Without one, it shows launcher activity for every project.

Each `process` launcher appends its service's output to `local/logs/<id>.log`, with a timestamped marker line at each start. Launcher activity is recorded in `local/logs/launcher.jsonl`, one JSON object per line, with the events `installed`, `started`, `reused`, `opened`, `failed`, `stopped` and `uninstalled`. `logs` removes escape sequences and control characters before printing, so a service's colors are not shown.

**Update Mac Dock.** After pulling a new version, run `npm run apply`. Each installed app carries its own copy of the launcher script and keeps using the old one until then.

### What happens when you click

1. The launcher reloads `config/projects.json` and checks the project's entry again.
2. If the project's service is already running from the project folder, it is reused.
3. If the port is free, the service is started in the background.
4. If something else holds the port, an alert says so and nothing is opened.
5. If the service listens on an address that other devices can reach, it is refused. A service that this click started is stopped again. See [`allowNetwork`](#process-start-a-node-service).
6. The launcher waits up to 90 seconds for the service to answer, then opens your default browser.

What happens next depends on the launcher's `lifecycle`:

- **Attached**, the default for `process` and `compose` launchers. The app stays open while the service runs, so the Dock shows its running dot. Clicking the icon again reopens the page. Choosing Quit always stops the service. The app checks on the service every few seconds. Once 20 seconds have passed since the last click, two checks in a row that find the service neither running nor starting make the app close by itself. If a blocked port or an unreachable Docker caused that, only the Dock app closes and the service is left alone.
- **Detached**, when the project sets `"lifecycle": "detached"`. The app exits at once and shows no dot. The service keeps running until you stop it with `stop --project ID`.

A `file` launcher has no service and no lifecycle. It opens the file and exits.

If anything fails, an alert explains what happened. Its **Show Log** button opens the project's log.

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
| `launch` | yes | How the project is opened. See below. |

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

No service is started. The file opens in your default browser and the app exits. A `file` launcher does not accept `lifecycle`.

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

If you use a version manager such as nvm or fnm, launchers are tied to the Node version that ran `apply`. After removing that version, run `npm run apply` again, or set `settings.node` to a path that stays put.

## Icons

Every project needs an `.icns` file somewhere inside this checkout. `resources/default.icns` is a ready-made icon, and `add` uses it when you do not pass `--icon`. The `assets/` folder is ignored by git and is a good home for your own artwork.

To build an icon from artwork:

1. Put a square `source.svg` or `source.png` (1024 pixels or larger works best) in the folder where the icon should live, for example `assets/my-dashboard/`.
2. Point the project's `icon` at `assets/my-dashboard/icon.icns`.
3. Run `node scripts/render-icons.mjs my-dashboard`.

The script writes a 1024 pixel `icon.png` with a small transparent margin, a complete `icon.icns` with sizes from 16 to 1024 pixels, and a `manifest.json` recording the source file's checksum. It uses the image tools built into macOS. If an SVG with complex features does not render the way you expect, export it as a PNG and use that as the source.

`npm run icons` builds every project's icon in one go. It expects source artwork beside every project's icon, so use the single-project form when some projects use `resources/default.icns` or another ready-made file.

Already have an `.icns` file? Point `icon` at it and skip this step.

Run `npm run apply` after changing an icon. If the Dock keeps showing the old picture, run `killall Dock`.

## How it works

`apply` builds each app in a temporary folder with `osacompile`, copies in the launcher scripts and the icon, signs the bundle ad hoc with `codesign`, and moves it into place. An existing app is replaced only when its bundle identifier, `local.mac-osx-dock.<id>`, shows that this tool built it. The previous copy is moved to `local/backups/`.

The Dock is updated by reading its current list of apps immediately before writing, changing only the tiles with this tool's bundle identifier prefix, and writing back the single `persistent-apps` preference. Every other tile is written back unchanged, including data that JSON cannot represent. The Dock restarts only when something changed.

Each app is a thin wrapper around its own copy of the launcher script, `launch.mjs`. The script loads `config/projects.json` from this checkout, validates the entry again, and runs the steps described in [What happens when you click](#what-happens-when-you-click).

An attached app is a small stay-open applet. It runs the launcher when you open it and again each time you click its Dock icon. Every few seconds it asks the launcher for the service's state. After a 20 second grace period, two checks in a row that find the service neither running nor starting make the app close. When you quit the app, it asks the launcher to stop the service first. An app that closes by itself does that only when the state was definitely `stopped`, so a busy Docker or a port conflict never takes a healthy service down. A detached app and a `file` app run the launcher once in the background and exit.

Files the tool creates:

| Location | Contents |
|---|---|
| `~/Applications/Projects/<Name>.app` | The launcher apps. |
| `config/projects.json` | Your configuration. Ignored by git. |
| `local/logs/<id>.log` | Output of a `process` launcher's service, with a timestamped marker line at each start. |
| `local/logs/launcher.jsonl` | Launcher activity, one JSON object per line. |
| `local/run/<id>.json` | The process a `process` launcher last started, so that it can be stopped. |
| `local/locks/` | Short-lived locks that stop a double click from starting a service twice. |
| `local/backups/` | Replaced and uninstalled app bundles. Safe to delete. |

Log files are readable only by you. When a log grows past 5 MB it is renamed with a `.1` suffix, replacing the previous `.1` file, and a new log is started.

## Security

The tool runs as you, needs no administrator rights and sends nothing anywhere. Its only network traffic is readiness checks against `127.0.0.1`.

Your `config/projects.json` decides what a Dock click runs, so treat it like any file that leads to code running as you. The tool limits what a mistaken or tampered configuration can do: the configuration is refused if anyone else could change it, projects are confined to folders you list, only Node scripts inside a project can be started, services get a clean environment, a service open to your network is refused unless you allow it, only local addresses are opened, stopping a service only touches the project's own processes, and the Dock and Applications folder are changed only where this tool owns the item.

The full list of protections, their limits, and how to report a vulnerability are in [SECURITY.md](SECURITY.md).

## Troubleshooting

Start with `npm run doctor`. It checks the machine and every project and says what to fix. `node scripts/dock.mjs logs` shows what the launchers did, including failures.

| Message or symptom | What to do |
|---|---|
| `config/projects.json was not found` | Run `npm run init`. |
| `checkout escapes its allowed directory` | The project is outside this checkout and outside every listed folder. Add the folder that holds it to `settings.projectRoots`. |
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
| `exited before it was ready` | The service crashed on startup. Run `node scripts/dock.mjs logs ID`, or use **Show Log** in the alert. |
| `did not become ready before the startup timeout` | The service started but did not answer at `route` within 90 seconds. Check the port, the route and the log. |
| `needs Docker, which was not found` | Install Docker Desktop, or set `settings.docker`. |
| `could not reach Docker`, `could not be started` | Start Docker Desktop and try again. |
| `has no containers yet` | Create them once with `docker compose up -d` in the project, or set `"create": true`. |
| `This project launcher is disabled` | The project has `"enabled": false`. Set it to `true` to use the launcher again. |
| `Dock settings are busy` | Another command is running. If one was interrupted, remove the empty folder `config/.dock-apps-settings.lock`. |
| `Refusing to replace unrelated app` | An app with that name already exists in the applications folder and was not built by this tool. Rename your project or move the other app. |
| `apply` reports `icon is missing` under `problems` | That project was skipped; the others were installed. Fix its `icon` path or build the icon, then run `apply` again. |
| The app opens and then quits by itself | The service stopped, never became ready, or could not be checked, so the attached app closed. Check `node scripts/dock.mjs logs ID`. |
| There is no dot under the icon | Only attached service launchers stay open. `file` launchers and launchers with `"lifecycle": "detached"` exit at once. Run `npm run apply` after changing `lifecycle`. |
| Clicking the icon does nothing | A previous launch may still be waiting. Try again after a moment. If it persists after an interrupted launch, remove leftover folders in `local/locks/`. `doctor` reports stale locks. |
| `doctor` reports leftover launcher apps | A project was renamed or deleted while its app was installed. Run `node scripts/dock.mjs uninstall`, then `npm run apply`. |
| The launcher stopped working after moving this checkout | Launchers remember where this checkout lives. Run `npm run apply` from the new location. |
| The launcher stopped working after a Node upgrade | Run `npm run apply` again, or set `settings.node`. |
| The Dock shows a question mark | The app is missing. Run `npm run apply`. |

## Uninstall

```sh
node scripts/dock.mjs uninstall
```

This removes the Dock tiles and moves the app bundles into `local/backups/`. It also removes launchers left behind by renamed or deleted projects. It does not touch your projects or your configuration, so `npm run apply` brings everything back.

| Option | What it does |
|---|---|
| `--project ID` | Uninstall only this project. Leftover launchers from other projects are left alone. |
| `--stop` | Stop the services of the projects being uninstalled first. Without it, running services keep running. |
| `--purge` | Also delete `local/backups/`, `local/logs/`, `local/locks/` and `local/run/`. This includes the bundles the uninstall just set aside. Cannot be combined with `--project`, and is refused when `local` is a symbolic link. |

To remove everything:

```sh
node scripts/dock.mjs uninstall --stop --purge
```

Then delete the checkout and, if it is empty, `~/Applications/Projects/`.

## Development

```sh
npm test
```

The tests replace every system command with a fake, so they never touch your Dock, your Applications folder or Docker. See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

```
config/projects.example.json   example configuration
examples/                      three small projects used by the example
resources/default.icns         the icon used when a project has none of its own
scripts/dock.mjs               command line entry point
scripts/core.mjs               validation, installation, Dock updates, launching, stopping, logging
scripts/launch.mjs             the script each Dock app runs
scripts/plist.mjs              property list reading and writing
scripts/render-icons.mjs       icon builder
site/                          the macdock.dev page
test/dock.test.mjs             test suite
```

## License

[MIT](LICENSE)
