# Security

## Reporting a problem

Please report a suspected vulnerability privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue for it. Include the macOS version, the Node.js version, the relevant part of your manifest with anything private removed, and the steps that show the problem.

Only the latest commit on `main` is supported.

## What this tool is trusted to do

Mac Dock runs entirely on your Mac, as you. It needs no administrator rights, makes no network requests except readiness checks against `127.0.0.1`, and collects nothing.

`config/projects.json` is the trust boundary. Anyone who can edit that file can decide which of your projects a Dock icon starts, so protect it like any other file that leads to code running as you. The checks below limit what an edited or mistaken manifest can do. They do not make an untrusted manifest safe to install.

## Protections

- **The manifest must be yours alone.** `config/projects.json` and the `config` folder must be owned by you and must not be writable by your group or by other users. Otherwise the manifest is refused, so nothing is installed and no launcher starts anything. It must also be a regular file, not a symbolic link, and no larger than 1 MB.
- **Project folders are explicit.** Only the Mac Dock checkout itself, which holds the bundled examples, is allowed implicitly. Any other project must sit inside a folder listed in `settings.projectRoots`. Your whole home folder, any folder that contains it, symbolic links to either, and `/` cannot be listed.
- **Paths are contained.** Icons must be inside this checkout. Launch scripts, HTML files and Compose files must be inside their project. Symbolic links that lead outside are refused.
- **Only Node scripts are started.** A `process` launcher runs `node` with a script from the project. Node options ahead of the script, such as `-e` or `--require`, are refused. Nothing a project declares is passed through a shell.
- **Services get a clean environment.** A started service receives `HOME`, a fixed `PATH` and the keys you declare. It inherits nothing from your shell. Keys that change how code is loaded (`NODE_OPTIONS`, `DYLD_*`, `LD_*`, `PATH` and similar) and keys named like credentials (`*_KEY`, `*_TOKEN`, `*_SECRET`, `*_PASSWORD` and similar) are refused, so secrets do not end up in the manifest or in app bundles.
- **A port is opened only when it belongs to the project.** Before the browser opens, the listener's working directory must be inside the project, or for Compose the project's own running containers must publish the port. An unrelated program on the same port is reported, not opened.
- **Network exposure is refused by default.** A `process` service that listens on any address beyond `127.0.0.1` and `::1` is not opened. If the launcher started it, the launcher stops it again. If the check itself cannot be completed, the launch fails. A project opts in with `"allowNetwork": true`.
- **Only local addresses are opened.** Launchers open `http://127.0.0.1:<port>` or, for Compose, an HTTPS address on `localhost`, `127.0.0.1` or a single `.local` name, without credentials, query strings or fragments.
- **Stopping is narrow.** Quit, `stop` and `uninstall --stop` signal only processes whose working directory is inside the project folder: the listeners on the project's port and the process group the launcher started. The recorded process is signalled only if its start time still matches, so a reused process id is never hit. For Compose they run `docker compose stop` for the project, limited to `services` when listed. Containers are stopped, never removed.
- **The Dock is edited narrowly.** Only the `persistent-apps` preference is rewritten, and only tiles with this tool's bundle identifier prefix are added, moved or removed. Other tiles keep their data byte for byte.
- **Other apps are never replaced.** An existing bundle is replaced or uninstalled only when its bundle identifier shows this tool built it. Replaced and uninstalled bundles are moved to `local/backups/`.
- **Docker is used conservatively.** A Compose launcher starts existing containers. It creates missing containers only when the project sets `"create": true`, and then with `up -d --no-build --pull never`. It never builds and never pulls. Every Docker call has a timeout and runs with only `HOME` and a fixed `PATH`.
- **One broken project is isolated.** A project that fails validation is reported under `problems` and skipped. Its launcher shows the reason instead of starting anything. Other projects are unaffected.
- **Activity is logged locally and privately.** `local/logs/launcher.jsonl` records each `installed`, `started`, `reused`, `opened`, `failed`, `stopped` and `uninstalled` event as one JSON line. Service output goes to `local/logs/<id>.log` with a timestamped marker at each start. Logs, locks and run records are created with owner-only permissions, and a log is rotated once to `.1` when it passes 5 MB. Error dialogs never include service output or environment values.

## Limits worth knowing

- App bundles are signed ad hoc for local use. They are not notarized and are not meant to be copied to another Mac.
- A service has the same access to your files as any program you run. With the default attached lifecycle it runs until you quit its Dock app or stop it. A Dock app that closes by itself stops the service only when the service was definitely stopped already; after a blocked port or an unreachable Docker it closes without stopping anything. With `"lifecycle": "detached"`, or if the Dock app is force quit, it keeps running until you run `stop --project ID`.
- Compose launchers are not checked for network exposure. `allowNetwork` and the exposure check apply only to `process` launchers. A Compose project controls its own published addresses in its Compose file, so bind published ports to `127.0.0.1` there.
- `"allowNetwork": true` makes the service reachable by other devices on your network. The launcher adds no authentication of its own.
- Service logs under `local/logs/` contain whatever your service prints. The launcher log contains project ids, local paths and error messages. Keep that in mind before sharing them.
- `uninstall --purge` deletes local logs, backups, locks and run records for good, including the bundles that the same uninstall set aside. It is refused when `local` is a symbolic link.
- An installed app carries its own copy of the launcher script. After updating Mac Dock, run `apply` so installed apps stop using the old copy.
- `logs` removes escape sequences and control characters before printing. The log files themselves hold the raw output.
